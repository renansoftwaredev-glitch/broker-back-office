// Email through the client's own Resend account and domain, end to end against the local Supabase and a mock of Resend (engine Task 58):
// Connect (a Full access key to Vault, the domain added in the client's own account or reused, the webhook made by API with its signing
// secret in Vault, EN137, EN140), Check again until the domain is verified (EN138), "Send email" from the engine with no sender handed in
// (the client's own, as production, with the Idempotency-Key), the signed webhook (bounces and complaints, EN139), the sender select and
// Disconnect. Nothing reaches Resend: RESEND_BASE_URL points at the mock for the whole file. The actions run as the signed-in member.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as resendRoute } from "@/app/api/hooks/resend/[publicId]/route";
import { checkResendDomain, connectResend, disconnectProvider, setEmailProvider } from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import type { TablesInsert } from "@/lib/database.types";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, trackTestTrigger, webhookFailures } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const admin = localAdmin();
const APP = "http://app.example.test";
const EVENTS = ["email.delivered", "email.delivery_delayed", "email.bounced", "email.complained", "email.failed", "email.suppressed", "email.received"];
let fx: Fixture;
let owner: Member;
let staff: Member;
let resend: ResendMock;
let logged: unknown[][] = [];

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/New_York", ...values }).select("id").single(), "make a client").id;
}
const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const domainName = () => `mail-${randomUUID().slice(0, 8)}.example.test`;
const connect = (clientId: number, account: Pick<MockResendAccount, "key">, domain: string, from = `hello@${domain}`, member = owner) =>
  as(member, () => connectResend({ client_id: clientId, api_key: account.key, domain, from_email: from }));
const check = (clientId: number, member = owner) => as(member, () => checkResendDomain({ client_id: clientId }));
const connectionOf = async (clientId: number) =>
  (await admin.from("connections").select("status, account_ref, last_error_code, vault_secret_name").eq("client_id", clientId).eq("provider", "resend").maybeSingle()).data;
async function vaultOf(clientId: number, name = `conn_resend_${clientId}`): Promise<string | null> {
  const { data, error } = await admin.rpc("connection_secret_read", { p_client_id: clientId, p_name: name });
  if (error) throw new Error(`could not read Vault: ${error.code}`);
  return data;
}
const endpointOf = async (clientId: number) =>
  ok(await admin.from("webhook_endpoints").select("id, public_id, preset, direction").eq("client_id", clientId).eq("preset", "resend").single(), "read the Resend endpoint");
const settingsOf = async (clientId: number) => (await admin.from("messaging_settings").select("email_provider").eq("client_id", clientId).maybeSingle()).data;
const sends = (account: MockResendAccount) => resend.requests.filter((r) => r.method === "POST" && r.path === "/emails" && r.key === account.key);

// A client whose own Resend account has its domain verified: connect, the owner adds the records, Check again.
async function resendClient(name: string): Promise<{ clientId: number; account: MockResendAccount; domain: string }> {
  const clientId = await client(name);
  const account = resend.addAccount();
  const domain = domainName();
  expect(await connect(clientId, account, domain)).toMatchObject({ ok: true });
  account.domains[0]!.dnsAdded = true;
  expect(await check(clientId)).toMatchObject({ ok: true, data: { sendable: true } });
  return { clientId, account, domain };
}

const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const mail = (purpose: "marketing" | "transactional" = "transactional", subject = "Your visit"): WorkflowNode => ({
  id: "n_mail0001",
  type: "action",
  kind: "send_email",
  params: { subject, body: "See you soon." },
  purpose,
});
// A workflow that emails every new contact, then a contact (with marketing consent when asked) that starts it.
async function emailContact(clientId: number, purpose: "marketing" | "transactional" = "transactional", email = "ana@example.test") {
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, flow([mail(purpose)]));
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email }).select("id").single(), "make a contact").id;
  if (purpose === "marketing") {
    ok(
      await admin
        .from("consents")
        .insert({ client_id: clientId, contact_id: contactId, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
        .select("id"),
      "record consent",
    );
  }
  return { workflowId, contactId };
}
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, next_run_at, wait").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const messagesOf = async (clientId: number) =>
  ok(await admin.from("messages").select("id, status, provider, provider_id, error_code, purpose").eq("client_id", clientId).eq("channel", "email").order("id"), "read the messages");
const historyOf = async (workflowId: number, kind: string) =>
  ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", (await runOf(workflowId)).id).eq("kind", kind), "read the history");
const due = async (workflowId: number) =>
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("workflow_id", workflowId).select("id"), "make the run due");

// One sent email: a verified client, a workflow and a contact, one tick.
async function sentEmail(name: string, purpose: "marketing" | "transactional" = "transactional") {
  const made = await resendClient(name);
  const { workflowId, contactId } = await emailContact(made.clientId, purpose);
  await tick();
  const [message] = await messagesOf(made.clientId);
  expect(message).toMatchObject({ status: "sent", provider: "resend" });
  return { ...made, workflowId, contactId, message: message! };
}

// Resend's webhook for an event, signed as Resend signs it (Svix: svix-id, svix-timestamp, svix-signature) with `secret`, posted to the
// client's own address (`publicId`).
async function postEvent(publicId: string, secret: string, event: unknown, opts: { id?: string; timestamp?: number; raw?: string } = {}) {
  const raw = opts.raw ?? JSON.stringify(event);
  const id = opts.id ?? `msg_${randomUUID().replace(/-/g, "")}`;
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const request = new Request(`${APP}/api/hooks/resend/${publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": String(timestamp), "svix-signature": signStandardWebhook(secret, id, timestamp, raw) },
    body: raw,
  });
  return resendRoute(request, { params: Promise.resolve({ publicId }) });
}
const secretOf = (account: MockResendAccount) => account.webhooks[0]!.signing_secret;
const event = (type: string, emailId: string, extra: Record<string, unknown> = {}) => ({
  type,
  created_at: new Date().toISOString(),
  data: { email_id: emailId, from: "hello@example.test", to: ["ana@example.test"], subject: "Your visit", created_at: new Date().toISOString(), ...extra },
});
// A run of `workflowId` for a contact who is already there, due now at the workflow's first step.
const startRun = async (clientId: number, workflow: { workflowId: number; versionId: number }, contactId: number) =>
  ok(
    await admin
      .from("enrollments")
      .insert({ client_id: clientId, workflow_id: workflow.workflowId, version_id: workflow.versionId, subject_type: "contact", subject_id: contactId, contact_id: contactId, status: "active", node_id: "n_mail0001", next_run_at: new Date(Date.now() - 1_000).toISOString() })
      .select("id"),
    "start the run",
  );

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  resend = await startResendMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  logged = [];
  resend.failSend = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  // no log line holds a key or a signing secret (carry 3): codes and ids only
  const text = JSON.stringify(logged);
  for (const account of resend.accounts.values()) {
    expect(text).not.toContain(account.key);
    for (const webhook of account.webhooks) expect(text).not.toContain(webhook.signing_secret);
  }
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await resend.close();
  vi.unstubAllEnvs();
});

test("connect stores the client's key in Vault and never returns or logs it", async () => {
  const c = await client("Resend key");
  const account = resend.addAccount();
  const domain = domainName();
  const result = await connect(c, account, domain);
  expect(result).toMatchObject({ ok: true, data: { domain, sendable: false, words: "Waiting for your DNS records" } });
  expect(JSON.stringify(result)).not.toContain(account.key);
  // the records exactly as Resend gave them, each one to copy (carry 6)
  const records = (result as { data: { records: unknown[] } }).data.records;
  expect(records).toEqual(account.domains[0]!.records.map(({ type, name, value, priority, ttl, status }) => ({ type, name, value, ttl, status, ...(priority !== undefined && { priority }) })));
  expect(await vaultOf(c)).toBe(account.key);
  // pending until the domain is verified; the From address is the connection's account
  expect(await connectionOf(c)).toEqual({ status: "pending", account_ref: `hello@${domain}`, last_error_code: null, vault_secret_name: `conn_resend_${c}` });
  // the webhook is made in the client's own account with its key, pointing at the client's own address, and its signing secret is in Vault
  const endpoint = await endpointOf(c);
  expect(endpoint).toMatchObject({ preset: "resend", direction: "in" });
  expect(account.webhooks).toEqual([expect.objectContaining({ endpoint: `${APP}/api/hooks/resend/${endpoint.public_id}`, events: EVENTS })]);
  expect(await vaultOf(c, `conn_hook_${endpoint.id}`)).toBe(secretOf(account));
  expect(JSON.stringify(result)).not.toContain(secretOf(account));
  // connecting again reuses the domain and the webhook in the client's account, and the address stays the same
  expect(await connect(c, account, domain)).toMatchObject({ ok: true });
  expect(account.domains.map((d) => d.name)).toEqual([domain, `reply.${domain}`]); // the domain and its reply subdomain (Task R6d-3), each once
  expect(account.webhooks).toHaveLength(1);
  expect((await endpointOf(c)).public_id).toBe(endpoint.public_id);
  // the audit row names the provider only (Task 20's trigger)
  const audit = ok(await admin.from("audit_log").select("action, after").eq("client_id", c).eq("action", "connection.connected"), "read the audit");
  expect(JSON.stringify(audit)).not.toContain(account.key);
});

test("a key that cannot add a domain is refused in words and nothing is stored (EN137)", async () => {
  const c = await client("Resend refused");
  const domain = domainName();
  const sendOnly = resend.addAccount({ permission: "sending_access" });
  expect(await connect(c, sendOnly, domain)).toEqual({ ok: false, error: "This key can only send. Make a Full access key." });
  const off = resend.addAccount({ active: false });
  expect(await connect(c, off, domain)).toEqual({ ok: false, error: "This key is turned off in Resend." });
  expect(await connect(c, { key: "re_not_a_real_key" }, domain)).toEqual({ ok: false, error: "Resend did not accept this key." });
  // a domain another Resend account holds
  const other = resend.addAccount();
  const taken = await client("Resend taken");
  expect(await connect(taken, other, domain)).toMatchObject({ ok: true });
  expect(await connect(c, resend.addAccount(), domain)).toEqual({
    ok: false,
    error: "This domain is already in another Resend account. Remove it there first, or use another domain.",
  });
  // the shape is checked before anything is sent: a From on another domain, an empty key, staff
  const before = resend.requests.length;
  expect(await connect(c, other, domain, "hello@elsewhere.example.test")).toMatchObject({ ok: false, fieldErrors: { from_email: expect.any(String) } });
  expect(await connect(c, { key: "" }, domain)).toMatchObject({ ok: false, fieldErrors: { api_key: expect.any(String) } });
  expect(await connect(c, other, "not a domain")).toMatchObject({ ok: false, fieldErrors: { domain: expect.any(String) } });
  expect(await connect(c, other, domain, undefined, staff)).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(resend.requests.length).toBe(before);
  expect(await connectionOf(c)).toBeNull();
  expect(await vaultOf(c)).toBeNull();
  expect(ok(await admin.from("webhook_endpoints").select("id").eq("client_id", c), "read endpoints")).toEqual([]);
});

test("a client's domain moves from pending to verified and then sends from it", async () => {
  const c = await client("Resend verify");
  const account = resend.addAccount();
  const domain = domainName();
  expect(await connect(c, account, domain)).toMatchObject({ ok: true });
  // a pending connection cannot be chosen as the sender yet
  expect(await as(owner, () => setEmailProvider({ client_id: c, provider: "resend" }))).toMatchObject({ ok: false, fieldErrors: { provider: expect.any(String) } });
  // Check again before the records are there: verify, then the domain read again (row 13); still waiting, in words
  expect(await check(c)).toMatchObject({ ok: true, data: { sendable: false, words: "Waiting for your DNS records" } });
  expect(account.domains[0]!.verifyCalls).toBe(1);
  expect((await connectionOf(c))!.status).toBe("pending");
  // the owner adds the records; Check again says Verified, the connection is connected and Resend becomes the email sender
  account.domains[0]!.dnsAdded = true;
  expect(await check(c)).toMatchObject({ ok: true, data: { sendable: true, words: "Verified", records: expect.arrayContaining([expect.objectContaining({ status: "verified" })]) } });
  expect((await connectionOf(c))!.status).toBe("connected");
  expect(await settingsOf(c)).toEqual({ email_provider: "resend" });
  // the usual first connect (Connect, then Check again until Verified) is audited once, provider only, with the member (review I1)
  const audit = ok(await admin.from("audit_log").select("action, actor_user_id, after").eq("client_id", c).eq("action", "connection.connected"), "read the audit");
  expect(audit).toEqual([{ action: "connection.connected", actor_user_id: owner.id, after: { provider: "resend" } }]);
  // checking a verified domain again writes no second row
  expect(await check(c)).toMatchObject({ ok: true, data: { sendable: true } });
  expect(ok(await admin.from("audit_log").select("id").eq("client_id", c).eq("action", "connection.connected"), "read the audit")).toHaveLength(1);

  // a workflow email goes out from the client's own domain, with the Idempotency-Key, and is recorded as sent
  const { workflowId } = await emailContact(c, "marketing");
  await tick();
  const [message] = await messagesOf(c);
  const [sent] = account.emails;
  expect(sent).toMatchObject({ from: `hello@${domain}`, to: ["ana@example.test"], subject: "Your visit" });
  expect(sent!.text).toMatch(/^See you soon\.\n\nUnsubscribe: http:\/\/app\.example\.test\/u\/\S+$/);
  expect(sent!.headers).toEqual({ "List-Unsubscribe": expect.stringMatching(/^<http:\/\/app\.example\.test\/u\/\S+>$/), "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  expect(sent!.key).toMatch(/^trifecta-step-\d+-n_mail0001-\d+$/);
  expect(message).toMatchObject({ status: "sent", provider: "resend", provider_id: sent!.id });
  expect((await runOf(workflowId)).status).toBe("completed");
  // a delivered event moves it forward
  expect((await postEvent((await endpointOf(c)).public_id!, secretOf(account), event("email.delivered", sent!.id))).status).toBe(200);
  expect((await messagesOf(c))[0]!.status).toBe("delivered");
});

// Task R6d-3c (C255): an account with more domains than one page of Resend's list holds: Connect and Check again find the client's domain,
// and its reply subdomain, on a later page, so neither is added again (Resend refuses a name it has as "registered already")
test("a domain on a later page of the account's domain list is found, never added again", async () => {
  const c = await client("Resend pages");
  const account = resend.addAccount();
  const domain = domainName();
  const other = (name: string) => ({ id: randomUUID(), name, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  for (let i = 0; i < 150; i++) account.domains.push(other(`other-${i}-${domain}`));
  account.domains.push({ ...other(domain), status: "not_started" }); // its records added: Check again verifies it
  for (let i = 150; i < 210; i++) account.domains.push(other(`other-${i}-${domain}`));
  resend.domainPage = 100;
  try {
    expect(await connect(c, account, domain)).toMatchObject({ ok: true, data: { domain } });
    expect(await check(c)).toMatchObject({ ok: true, data: { sendable: true, replies: { domain: `reply.${domain}` } } });
    const added = resend.requests.filter((r) => r.method === "POST" && r.path === "/domains" && r.key === account.key).map((r) => (r.body as { name: string }).name);
    expect(added).toEqual([`reply.${domain}`]); // the reply subdomain once, at Connect; found on the third page at Check again
    expect(account.domains.filter((d) => d.name === domain)).toHaveLength(1);
  } finally {
    resend.domainPage = undefined;
  }
});

// Task R6d-3c (C243, the rule EN478 R2 gave the reply subdomain): Check again reads the sending domain first and asks Resend to verify it
// only when it is not verified (a verify marks it pending while Resend checks, task-58-verify.md row 13); a pending or temporary_failure
// read says nothing lasting, so a connected client stays connected and keeps sending; a record Resend could not find is lasting.
// Fold EN487: F2, a status Resend has not documented keeps it too; F7, a kept client on a pending read is told Resend is checking again,
// not that it waits for its records
test("Check again leaves a verified sending domain read, and pending or temporary_failure keeps the connection as stored", async () => {
  const { clientId, account, domain } = await resendClient("Resend recheck");
  const sending = account.domains.find((d) => d.name === domain)!;
  const verified = sending.verifyCalls;
  sending.verifyTo = "pending";
  expect(await check(clientId)).toMatchObject({ ok: true, data: { sendable: true, words: "Verified" } });
  expect(sending.verifyCalls).toBe(verified); // not verified again
  expect((await connectionOf(clientId))!.status).toBe("connected");
  const kept: Record<string, string> = {
    pending: "Resend is checking the records again; the connection stays as it was meanwhile",
    temporary_failure: "Resend could not check right now; press Check again later",
    some_new_status: "Resend says: some new status",
  };
  for (const [status, words] of Object.entries(kept)) {
    [sending.status, sending.verifyTo] = [status, status];
    expect(await check(clientId), status).toMatchObject({ ok: true, data: { sendable: false, words } });
    expect((await connectionOf(clientId))!.status, status).toBe("connected");
  }
  // a connection still waiting stays pending on such a read (nothing is made connected by it)
  ok(await admin.from("connections").update({ status: "pending" }).eq("client_id", clientId).eq("provider", "resend").select("id"), "waiting");
  [sending.status, sending.verifyTo] = ["pending", "pending"];
  expect(await check(clientId)).toMatchObject({ ok: true, data: { sendable: false, words: "Waiting for your DNS records" } });
  expect((await connectionOf(clientId))!.status).toBe("pending");
  // and one marked invalid whose key answers again is no longer invalid: only a connected client is kept as it was
  ok(await admin.from("connections").update({ status: "invalid", last_error_code: "RESEND_HTTP_401" }).eq("client_id", clientId).eq("provider", "resend").select("id"), "invalid");
  expect(await check(clientId)).toMatchObject({ ok: true, data: { sendable: false } });
  expect((await connectionOf(clientId))!.status).toBe("pending");
  sending.verifyTo = undefined;
  expect(await check(clientId)).toMatchObject({ ok: true, data: { sendable: true } });
  expect((await connectionOf(clientId))!.status).toBe("connected");
  // a status that says something lasting (records not found, never checked, or verified for receiving only): the connection waits again
  for (const status of ["failed", "not_started", "partially_failed", "partially_verified"]) {
    ok(await admin.from("connections").update({ status: "connected" }).eq("client_id", clientId).eq("provider", "resend").select("id"), "connected");
    [sending.status, sending.verifyTo] = [status, status];
    expect(await check(clientId), status).toMatchObject({ ok: true, data: { sendable: false } });
    expect((await connectionOf(clientId))!.status, status).toBe("pending");
  }
});

test("email steps wait with nothing connected: there is no shared sender", async () => {
  const c = await client("Resend none");
  const { workflowId } = await emailContact(c);
  const before = resend.requests.length;
  await tick();
  expect(resend.requests.length).toBe(before); // nothing went anywhere
  expect(await messagesOf(c)).toEqual([]);
  expect((await historyOf(workflowId, "step_failed")).map((h) => h.reason_code)).toEqual(["CONNECTION_MISSING"]);
  // and no sender can be chosen that is not connected
  expect(await as(owner, () => setEmailProvider({ client_id: c, provider: "resend" }))).toMatchObject({ ok: false, fieldErrors: { provider: expect.any(String) } });
  expect(await as(owner, () => setEmailProvider({ client_id: c, provider: "gmail" }))).toMatchObject({ ok: false, fieldErrors: { provider: expect.any(String) } });
  expect(await settingsOf(c)).toBeNull();
});

test("a complaint revokes marketing email consent and the next marketing email is blocked", async () => {
  const { clientId, account, contactId, message } = await sentEmail("Resend complaint", "marketing");
  const publicId = (await endpointOf(clientId)).public_id!;
  const complaint = event("email.complained", message.provider_id!);
  expect((await postEvent(publicId, secretOf(account), complaint, { id: "msg_complaint0001" })).status).toBe(200);
  // Resend sends it again (retries, row 31): the same svix-id records nothing twice
  expect((await postEvent(publicId, secretOf(account), complaint, { id: "msg_complaint0001" })).status).toBe(200);
  const consents = ok(await admin.from("consents").select("status, source, purpose, channel").eq("contact_id", contactId).eq("channel", "email").order("id"), "read consents");
  expect(consents).toEqual([
    { status: "granted", source: "form", purpose: "marketing", channel: "email" },
    { status: "revoked", source: "complaint", purpose: "marketing", channel: "email" },
  ]);
  expect((await messagesOf(clientId))[0]).toMatchObject({ status: "sent", error_code: "RESEND_COMPLAINED" });
  // the next marketing email to them is blocked by the gate; nothing is sent
  const offer = await publishWorkflow(fx, { id: clientId }, { ...flow([mail("marketing", "Spring offer")]), triggers: [{ id: "t_manual01", kind: "manual", params: {} }] });
  await startRun(clientId, offer, contactId);
  const workflowId = offer.workflowId;
  const before = sends(account).length;
  await tick();
  expect(sends(account).length).toBe(before);
  expect((await historyOf(workflowId, "blocked")).map((h) => h.reason_code)).toEqual(["OPTED_OUT"]);
});

test("a bounce marks the message failed", async () => {
  const { clientId, account, contactId, message } = await sentEmail("Resend bounce");
  const publicId = (await endpointOf(clientId)).public_id!;
  // a temporary bounce: not delivered, nothing blocked (EN139)
  expect((await postEvent(publicId, secretOf(account), event("email.bounced", message.provider_id!, { bounce: { type: "Transient", subType: "MailboxFull", message: "full" } }))).status).toBe(200);
  expect((await messagesOf(clientId))[0]).toMatchObject({ status: "undelivered", error_code: "RESEND_BOUNCED_SOFT" });
  // a permanent bounce: failed, and the address is not emailed again by this client
  expect((await postEvent(publicId, secretOf(account), event("email.bounced", message.provider_id!, { bounce: { type: "Permanent", subType: "General", message: "no such user" } }))).status).toBe(200);
  expect((await messagesOf(clientId))[0]).toMatchObject({ status: "failed", error_code: "RESEND_BOUNCED" });
  // a late delivered never moves it back (forward only)
  expect((await postEvent(publicId, secretOf(account), event("email.delivered", message.provider_id!))).status).toBe(200);
  expect((await messagesOf(clientId))[0]!.status).toBe("failed");
  // the next email to that address is blocked; after the address changes it goes
  const again = await publishWorkflow(fx, { id: clientId }, { ...flow([mail("transactional", "Second")]), triggers: [{ id: "t_manual01", kind: "manual", params: {} }] });
  const workflowId = again.workflowId;
  await startRun(clientId, again, contactId);
  const before = sends(account).length;
  await tick();
  expect(sends(account).length).toBe(before);
  expect((await historyOf(workflowId, "blocked")).map((h) => h.reason_code)).toEqual(["EMAIL_BOUNCED"]);
  ok(await admin.from("contacts").update({ email: "ana.new@example.test" }).eq("id", contactId).select("id"), "change the address");
  ok(await admin.from("enrollments").delete().eq("workflow_id", workflowId).select("id"), "clear the run");
  await startRun(clientId, again, contactId);
  await tick();
  expect(sends(account).length).toBe(before + 1);
  expect(account.emails.at(-1)!.to).toEqual(["ana.new@example.test"]);
  // failed and suppressed fail a message too, suppressed with its own code
  const second = (await messagesOf(clientId)).at(-1)!;
  expect((await postEvent(publicId, secretOf(account), event("email.suppressed", second.provider_id!))).status).toBe(200);
  expect((await messagesOf(clientId)).at(-1)).toMatchObject({ status: "failed", error_code: "RESEND_SUPPRESSED" });
});

test("a bad webhook signature is refused", async () => {
  const { clientId, account, message } = await sentEmail("Resend signature");
  const publicId = (await endpointOf(clientId)).public_id!;
  const delivered = event("email.delivered", message.provider_id!);
  // a wrong secret, a stale time (5 minutes, our own tolerance [A]), no signature: 401 and nothing written
  expect((await postEvent(publicId, "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", delivered)).status).toBe(401);
  expect((await postEvent(publicId, secretOf(account), delivered, { timestamp: Math.floor(Date.now() / 1000) - 301 })).status).toBe(401);
  const unsigned = await resendRoute(new Request(`${APP}/api/hooks/resend/${publicId}`, { method: "POST", body: JSON.stringify(delivered) }), { params: Promise.resolve({ publicId }) });
  expect(unsigned.status).toBe(401);
  expect((await messagesOf(clientId))[0]!.status).toBe("sent");
  // Task 89 (review I2): the wrong secret counts toward the health check; the stale and the unsigned posts do not
  expect(await webhookFailures("resend", String(clientId), 1)).toBe(1);
  // a body over 64 KB is never read whole; an unknown address gets the one answer of an address that reaches nothing (Task 92: 200)
  const big = JSON.stringify({ ...delivered, pad: "x".repeat(70_000) });
  expect((await postEvent(publicId, secretOf(account), null, { raw: big })).status).toBe(413);
  expect((await postEvent("A".repeat(24), secretOf(account), delivered)).status).toBe(200);
  expect((await postEvent("bad id", secretOf(account), delivered)).status).toBe(200);
  // the answer is never cached
  expect((await postEvent(publicId, secretOf(account), delivered)).headers.get("cache-control")).toBe("no-store");
  expect((await messagesOf(clientId))[0]!.status).toBe("delivered");
});

test("an event signed with another client's secret is refused", async () => {
  const a = await sentEmail("Resend A");
  const b = await resendClient("Resend B");
  const aId = (await endpointOf(a.clientId)).public_id!;
  const bId = (await endpointOf(b.clientId)).public_id!;
  const bounce = event("email.bounced", a.message.provider_id!, { bounce: { type: "Permanent", subType: "General" } });
  // B's secret on A's address: refused
  expect((await postEvent(aId, secretOf(b.account), bounce)).status).toBe(401);
  // B's own address, signed by B, naming A's email: B has no such email, so nothing changes in A
  expect((await postEvent(bId, secretOf(b.account), bounce)).status).toBe(200);
  expect((await messagesOf(a.clientId))[0]!.status).toBe("sent");
});

test("a switched-off Resend endpoint answers 200 and writes nothing (review M4)", async () => {
  const { clientId, account, message } = await sentEmail("Resend off");
  const endpoint = await endpointOf(clientId);
  ok(await admin.from("webhook_endpoints").update({ enabled: false }).eq("id", endpoint.id).select("id"), "switch the endpoint off");
  expect((await postEvent(endpoint.public_id!, secretOf(account), event("email.bounced", message.provider_id!, { bounce: { type: "Permanent" } }))).status).toBe(200);
  expect((await messagesOf(clientId))[0]!.status).toBe("sent");
});

test("a Deleted client's events answer 200 and write nothing", async () => {
  const { clientId, account, message } = await sentEmail("Resend deleted");
  const publicId = (await endpointOf(clientId)).public_id!;
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", clientId).select("id"), "delete the client");
  expect((await postEvent(publicId, secretOf(account), event("email.bounced", message.provider_id!, { bounce: { type: "Permanent" } }))).status).toBe(200);
  expect((await messagesOf(clientId))[0]!.status).toBe("sent");
});

// Task 92 (no oracle): every address that reaches no live Resend endpoint gets the one answer a client in Deleted gets (200, EN100),
// whatever the post holds; nothing is read, written or counted, and the "app" streak is neither raised nor cleared (R2-1): an id of the
// wrong shape, an unknown id, another kind of endpoint's id, a switched-off endpoint, one whose secret is gone, and a client in Deleted.
test("one answer for an unknown, switched-off, keyless or deleted endpoint's address", async () => {
  superuserExec("delete from private.webhook_health where provider = 'resend' and account = 'app'");
  superuserExec("insert into private.webhook_health (provider, account, failures_in_row) values ('resend', 'app', 1)");
  const live = await sentEmail("Resend one answer");
  const bounce = event("email.bounced", live.message.provider_id!, { bounce: { type: "Permanent" } });
  const ids: string[] = ["bad id", "A".repeat(24)];
  const other = await resendClient("Resend one answer other kind");
  const otherEndpoint = await endpointOf(other.clientId);
  ok(await admin.from("webhook_endpoints").update({ preset: "zapier" }).eq("id", otherEndpoint.id).select("id"), "make it another kind");
  ids.push(otherEndpoint.public_id!);
  const off = await resendClient("Resend one answer off");
  const offEndpoint = await endpointOf(off.clientId);
  ok(await admin.from("webhook_endpoints").update({ enabled: false }).eq("id", offEndpoint.id).select("id"), "switch it off");
  ids.push(offEndpoint.public_id!);
  const keyless = await resendClient("Resend one answer keyless");
  const keylessEndpoint = await endpointOf(keyless.clientId);
  superuserExec(`delete from vault.secrets where name = 'conn_hook_${keylessEndpoint.id}'`);
  ids.push(keylessEndpoint.public_id!);
  const gone = await resendClient("Resend one answer deleted");
  ids.push((await endpointOf(gone.clientId)).public_id!);
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.clientId).select("id"), "delete the client");
  for (const id of ids) {
    for (const secret of [secretOf(live.account), "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"]) {
      const answer = await postEvent(id, secret, bounce);
      expect([answer.status, await answer.text(), answer.headers.get("cache-control")], id).toEqual([200, "", "no-store"]);
    }
    const unsigned = await resendRoute(new Request(`${APP}/api/hooks/resend/${id}`, { method: "POST", body: JSON.stringify(bounce) }), { params: Promise.resolve({ publicId: id }) });
    expect([unsigned.status, await unsigned.text()], id).toEqual([200, ""]);
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await webhookFailures("resend", "app")).toBe(1);
  for (const c of [other.clientId, off.clientId, keyless.clientId, gone.clientId]) expect(await webhookFailures("resend", String(c))).toBe(0);
  expect((await messagesOf(live.clientId))[0]!.status).toBe("sent");
  // the endpoint's own well-signed delivery clears it
  const livePublicId = (await endpointOf(live.clientId)).public_id!;
  expect((await postEvent(livePublicId, secretOf(live.account), bounce)).status).toBe(200);
  expect(await webhookFailures("resend", "app", 0)).toBe(0);
  expect((await messagesOf(live.clientId))[0]!.status).toBe("failed");
});

// Task 92 (C81; review m5): an event that fails the same way on every retry (SQLSTATE class 22 or 23) answers 200 with its code logged,
// so Resend does not retry it and switch the webhook off, and still counts under "app"; contention still answers 500
test("an event that fails the same way on every retry answers 200 with a logged code; contention answers 500", async () => {
  const { clientId, account, message } = await sentEmail("Resend settled failure");
  const publicId = (await endpointOf(clientId)).public_id!;
  const fn = `test_resend_fail_${clientId}`;
  trackTestTrigger(fn, "messages");
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before update on public.messages for each row when (new.client_id = ${clientId}) execute function public.${fn}()`);
  superuserExec("delete from private.webhook_health where provider = 'resend' and account = 'app'");
  try {
    const bounce = event("email.bounced", message.provider_id!, { bounce: { type: "Permanent" } });
    const id = `msg_${randomUUID().replace(/-/g, "")}`;
    expect((await postEvent(publicId, secretOf(account), bounce, { id })).status).toBe(500);
    fail("23514");
    expect((await postEvent(publicId, secretOf(account), bounce, { id })).status).toBe(200);
    expect(JSON.stringify(logged)).toContain("DB_23514");
    expect(await webhookFailures("resend", "app", 2)).toBe(2);
    expect((await messagesOf(clientId))[0]!.status).toBe("sent");
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.messages`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'resend' and account = 'app'");
  }
});

test("a send that may have gone is tried again with the same key, and Resend's daily limit holds it to the next day", async () => {
  const { clientId, account } = await resendClient("Resend retry");
  resend.failSend = [{ status: 500, body: { statusCode: 500, name: "internal_server_error", message: "boom" }, sent: true }];
  const { workflowId } = await emailContact(clientId);
  await tick();
  expect((await runOf(workflowId)).error_code).toBe("TRANSIENT");
  await due(workflowId);
  await tick();
  const tries = sends(account);
  expect(tries).toHaveLength(2);
  expect(tries[1]!.idempotencyKey).toBe(tries[0]!.idempotencyKey);
  expect(account.emails).toHaveLength(1); // Resend sent it once
  expect((await messagesOf(clientId)).at(-1)).toMatchObject({ status: "sent", provider_id: account.emails[0]!.id });

  // the daily quota (Free plan): held until the next midnight UTC, not a short retry (carry 11)
  resend.failSend = [{ status: 429, body: { statusCode: 429, name: "daily_quota_exceeded", message: "You have reached your daily email sending quota." } }];
  const bo = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Bo", email: "bo@example.test" }).select("id").single(), "make a contact").id;
  await tick();
  const runOfBo = async () => ok(await admin.from("enrollments").select("id, error_code, next_run_at, status").eq("contact_id", bo).single(), "read Bo's run");
  const held = await runOfBo();
  expect(held.error_code).toBe("RESEND_DAILY_QUOTA");
  const midnight = new Date();
  midnight.setUTCHours(24, 0, 0, 0);
  expect(Date.parse(held.next_run_at!)).toBeGreaterThanOrEqual(midnight.getTime());
  // the next day it goes: the refused try was freed, so the step begins again and sends (never "interrupted")
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", held.id).select("id"), "make it the next day");
  await tick();
  expect((await runOfBo()).status).toBe("completed");
  expect(account.emails.map((e) => e.to)).toEqual([["ana@example.test"], ["bo@example.test"]]);
});

test("disconnecting Resend deletes the key at once", async () => {
  const { clientId, account } = await resendClient("Resend disconnect");
  expect(await as(staff, () => disconnectProvider({ client_id: clientId, provider: "resend" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => disconnectProvider({ client_id: clientId, provider: "resend" }))).toEqual({
    ok: true,
    data: { message: "Disconnected. We deleted the saved key. Delete it in Resend too." },
  });
  expect(await vaultOf(clientId)).toBeNull();
  expect(await connectionOf(clientId)).toBeNull();
  // the next email waits for a connection; nothing is sent through anyone else
  const { workflowId } = await emailContact(clientId);
  const before = resend.requests.length;
  await tick();
  expect(resend.requests.length).toBe(before);
  expect((await runOf(workflowId)).error_code).toBe("CONNECTION_INVALID");
  expect(sends(account)).toHaveLength(0);
});
