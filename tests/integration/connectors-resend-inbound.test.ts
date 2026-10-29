// Replies to email sent through the client's own Resend account (Task R6d-3, EN428 C27): Connect adds a reply subdomain (reply.<domain>,
// receiving only) and the webhook hears email.received; once its MX record is found, the client's email carries a Reply-To on it that names
// the contact; a reply posts email.received (signed, Standard Webhooks), the app reads the email through Resend's Receiving API and stores it
// as an inbound email of the contact found by the sender's address, else by the reply address, else of a new contact, and queues
// message.replied once (a win-back sequence set to stop on a reply ends). Nothing reaches Resend: RESEND_BASE_URL points at the mock.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as resendRoute } from "@/app/api/hooks/resend/[publicId]/route";
import { checkResendDomain, connectResend, disconnectProvider } from "@/lib/actions/connections";
import { sendContactMessage } from "@/lib/actions/messages";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import { replyAddress } from "@/lib/connectors/resend/reply-address";
import { REPLIES_ELSEWHERE, REPLIES_REFUSED, REPLIES_UNREACHED, repliesLine } from "@/lib/connectors/resend/spec";
import { dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const admin = localAdmin();
const APP = "http://app.example.test";
const SECRET = "r6d3-integration-link-secret-0123456789";
let fx: Fixture;
let owner: Member;
let resend: ResendMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
async function client(name: string): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/New_York" }).select("id").single(), "make a client").id;
}
const endpointOf = async (clientId: number) =>
  ok(await admin.from("webhook_endpoints").select("id, public_id").eq("client_id", clientId).eq("preset", "resend").single(), "read the Resend endpoint");
const domainOf = (account: MockResendAccount, name: string) => account.domains.find((d) => d.name === name)!;

// A client whose own Resend account sends from a verified domain; `replies`: the owner also added the reply subdomain's MX record.
async function resendClient(name: string, replies = true) {
  const clientId = await client(name);
  const account = resend.addAccount();
  const domain = `mail-${randomUUID().slice(0, 8)}.example.test`;
  expect(await as(owner, () => connectResend({ client_id: clientId, api_key: account.key, domain, from_email: `hello@${domain}` }))).toMatchObject({ ok: true });
  domainOf(account, domain).dnsAdded = true;
  if (replies) domainOf(account, `reply.${domain}`).dnsAdded = true;
  expect(await as(owner, () => checkResendDomain({ client_id: clientId }))).toMatchObject({ ok: true, data: { sendable: true } });
  const { public_id: publicId } = await endpointOf(clientId);
  return { clientId, account, domain, replyDomain: `reply.${domain}`, publicId: publicId!, secret: account.webhooks[0]!.signing_secret };
}
type Made = Awaited<ReturnType<typeof resendClient>>;

// Resend's post for an event, signed as Resend signs it (svix-id, svix-timestamp, svix-signature), to the client's own address.
async function post(c: Made, event: unknown, opts: { id?: string; timestamp?: number; secret?: string } = {}) {
  const raw = JSON.stringify(event);
  const id = opts.id ?? `msg_${randomUUID().replace(/-/g, "")}`;
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const request = new Request(`${APP}/api/hooks/resend/${c.publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": String(timestamp), "svix-signature": signStandardWebhook(opts.secret ?? c.secret, id, timestamp, raw) },
    body: raw,
  });
  return (await resendRoute(request, { params: Promise.resolve({ publicId: c.publicId }) })).status;
}
const contactIn = async (clientId: number, email = "ana@example.test", first = "Ana") =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, email }).select("id").single(), "make a contact").id;
const inbound = async (clientId: number) =>
  ok(
    await admin.from("messages").select("contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id").eq("client_id", clientId).eq("direction", "in").order("id"),
    "read the inbound messages",
  );
const replied = (clientId: number) => fx.automationEventRows({ id: clientId }).filter((e) => e.kind === "message.replied");
const reads = (account: MockResendAccount) => resend.requests.filter((r) => r.key === account.key && r.path.startsWith("/emails/receiving/"));
const repliesOf = async (clientId: number) =>
  ok(await admin.from("connections").select("scopes, last_error_code").eq("client_id", clientId).eq("provider", "resend").single(), "read the connection");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
  resend = await startResendMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
beforeEach(() => {
  logged = [];
  resend.failReceive = [];
  resend.failNext = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line holds a key, a signing secret or an address in clear (codes and ids only)
  const text = JSON.stringify(logged);
  for (const account of resend.accounts.values()) {
    expect(text).not.toContain(account.key);
    for (const webhook of account.webhooks) expect(text).not.toContain(webhook.signing_secret);
  }
  expect(text).not.toMatch(/@example\.test/);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await resend.close();
  vi.unstubAllEnvs();
});

test("connect adds the reply subdomain for receiving and the webhook hears email.received; its MX record found, replies are on", async () => {
  const c = await client("Inbound setup");
  const account = resend.addAccount();
  const domain = `mail-${randomUUID().slice(0, 8)}.example.test`;
  const result = await as(owner, () => connectResend({ client_id: c, api_key: account.key, domain, from_email: `hello@${domain}` }));
  // the reply subdomain is added for receiving only, and the card lists its record with the domain's own
  expect(domainOf(account, `reply.${domain}`).capabilities).toEqual({ sending: "disabled", receiving: "enabled" });
  expect(result).toMatchObject({
    ok: true,
    data: { replies: { domain: `reply.${domain}`, receiving: false, words: "Waiting for your DNS record", records: [expect.objectContaining({ type: "MX", priority: 10 })] } },
  });
  expect(account.webhooks[0]!.events).toContain("email.received");
  expect((await admin.from("connections").select("scopes").eq("client_id", c).eq("provider", "resend").single()).data).toEqual({ scopes: [] });
  // Check again with the domain's records there but not the MX: sending works, replies still wait
  domainOf(account, domain).dnsAdded = true;
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: null, words: "Waiting for your DNS record" } } });
  domainOf(account, `reply.${domain}`).dnsAdded = true;
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({ ok: true, data: { replies: { receiving: true, words: "Replies arrive in Conversations" } } });
  expect((await admin.from("connections").select("scopes").eq("client_id", c).eq("provider", "resend").single()).data).toEqual({ scopes: ["receiving"] });
  // connecting again keeps the one webhook and adds email.received to one made before it (a webhook from an earlier release)
  account.webhooks[0]!.events = ["email.delivered"];
  expect(await as(owner, () => connectResend({ client_id: c, api_key: account.key, domain, from_email: `hello@${domain}` }))).toMatchObject({ ok: true });
  expect(account.webhooks).toHaveLength(1);
  expect(account.webhooks[0]!.events).toContain("email.received");
  expect(account.domains.map((d) => d.name).sort()).toEqual([domain, `reply.${domain}`].sort());
});

test("the client's email carries the contact's reply address once replies are on; an owner's own Reply-To stays", async () => {
  const mail: WorkflowNode = { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "We miss you", body: "Come back soon." }, purpose: "transactional" };
  const flow = (settings: Partial<WorkflowDefinition["settings"]> = {}): WorkflowDefinition => ({
    schema: 1,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, ...settings },
    goals: [],
    nodes: [mail],
  });
  // replies not on yet (no MX record): no Reply-To, so a reply cannot bounce off an address that receives nothing
  const off = await resendClient("Inbound off", false);
  await publishWorkflow(fx, { id: off.clientId }, flow());
  await contactIn(off.clientId);
  await tick();
  expect(off.account.emails).toHaveLength(1);
  expect(off.account.emails[0]!.reply_to).toBeUndefined();

  const on = await resendClient("Inbound on");
  await publishWorkflow(fx, { id: on.clientId }, flow());
  const ana = await contactIn(on.clientId);
  await tick();
  expect(on.account.emails[0]!.reply_to).toBe(replyAddress(on.clientId, ana, on.replyDomain, SECRET));
  expect(on.account.emails[0]!.reply_to).toMatch(new RegExp(`^r-[0-9a-z]+-[0-9a-f]{20}@${on.replyDomain.replace(/\./g, "\\.")}$`));
  // a message from Conversations to her carries it too (EN477 M7: the composer names the contact it writes to)
  expect(await as(owner, () => sendContactMessage({ contact_id: ana, channel: "email", subject: "Visit", body: "See you Friday.", request_id: randomUUID() }))).toMatchObject({ ok: true });
  expect(on.account.emails.at(-1)).toMatchObject({ subject: "Visit", reply_to: replyAddress(on.clientId, ana, on.replyDomain, SECRET) });
  // a workflow whose owner set its own Reply-To keeps it (Task 81)
  const own = await resendClient("Inbound own");
  await publishWorkflow(fx, { id: own.clientId }, flow({ sender: { reply_to: "office@own.example.test" } }));
  await contactIn(own.clientId);
  await tick();
  expect(own.account.emails[0]!.reply_to).toBe("office@own.example.test");
});

// EN477 M7: only mail to a contact carries that contact's reply address, because the step names the contact; the daily "Workflow failing"
// alert from a client on Resend, to an owner whose address is also one of that client's contacts (owners add themselves to test), goes with
// no Reply-To, so the owner's answer never lands in that contact's thread
test("an alert to an owner who is also a contact carries no reply address", async () => {
  const c = await resendClient("Inbound alerts");
  expect((await owner.client.rpc("agency_set_alert_client", { p_client_id: c.clientId })).error).toBeNull();
  const addressOf = async (id: string) => (await admin.auth.admin.getUserById(id)).data.user!.email!;
  await contactIn(c.clientId, await addressOf(owner.id), "Owner");
  const failing = await client("Inbound failing");
  const tag: WorkflowNode = { id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "x" } };
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [tag],
  };
  const { workflowId, versionId } = await publishWorkflow(fx, { id: failing }, def);
  const zed = await contactIn(failing, "zed@example.test", "Zed");
  ok(
    await admin.from("enrollments").insert({ client_id: failing, workflow_id: workflowId, version_id: versionId, subject_type: "contact", subject_id: zed, contact_id: zed, status: "failed", error_code: "NOT_BUILT" }).select("id"),
    "a failed run",
  );
  await tick({ alertEmails: (ids) => Promise.all(ids.map(addressOf)) });
  const alerts = c.account.emails.filter((m) => m.subject.startsWith("Workflow failing"));
  expect(alerts.flatMap((m) => m.to)).toContain(await addressOf(owner.id));
  for (const alert of alerts) expect(alert.reply_to, alert.to.join()).toBeUndefined();
  ok(await admin.from("agencies").update({ alert_client_id: null }).eq("id", fx.agencyId).select("id"), "no alert client");
});

test("a signed reply is read and stored once as the contact's inbound email, and its message.replied ends a win-back sequence", async () => {
  const c = await resendClient("Inbound reply");
  const pause: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 4_320 }, max_days: 10 };
  const winBack: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false },
    goals: [],
    nodes: [pause],
  };
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, winBack);
  const ana = await contactIn(c.clientId, "Ana@Example.test");
  await tick();
  const run = async () => ok(await admin.from("enrollments").select("status, error_code").eq("workflow_id", workflowId).single(), "read the run");
  expect((await run()).status).toBe("active");

  const { email, event } = resend.receive(c.account, { from: "ana@example.test", name: "Ana Lopez", to: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!], subject: "Re: We miss you", text: "Yes, book me in for Friday." });
  expect(await post(c, event, { id: "msg_reply000001" })).toBe(200);
  // the body came from Resend's Receiving API, read with the client's own key (the event holds metadata only)
  expect(reads(c.account).map((r) => r.path)).toEqual([`/emails/receiving/${email.id}`]);
  expect(await inbound(c.clientId)).toEqual([
    { contact_id: ana, channel: "email", direction: "in", status: "received", provider: "resend", provider_id: email.id, subject: "Re: We miss you", body: "Yes, book me in for Friday.", mailbox_id: null },
  ]);
  expect(replied(c.clientId)).toEqual([{ kind: "message.replied", source: "resend", external_id: email.id, payload: { match: { channel: "email" } } }]);
  // the conversation shows it, unread
  expect((await admin.from("conversations").select("contact_id, unread, last_direction, last_channel").eq("client_id", c.clientId)).data).toEqual([
    { contact_id: ana, unread: 1, last_direction: "in", last_channel: "email" },
  ]);
  await tick();
  expect(await run()).toMatchObject({ status: "exited", error_code: "REPLIED" });

  // Resend posts it again (the same svix-id), and again as a new event for the same email: nothing is written twice
  expect(await post(c, event, { id: "msg_reply000001" })).toBe(200);
  expect(await post(c, event, { id: "msg_reply000002" })).toBe(200);
  expect(await inbound(c.clientId)).toHaveLength(1);
  expect(replied(c.clientId)).toHaveLength(1);
  expect((await admin.from("conversations").select("unread").eq("client_id", c.clientId).single()).data).toEqual({ unread: 1 });
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toHaveLength(1);
  // a delivery that failed after the email was stored (its event never queued) is put right by Resend's retry: the event, once
  superuserExec(`delete from private.automation_events where client_id = ${c.clientId} and kind = 'message.replied'`);
  expect(await post(c, event, { id: "msg_reply000003" })).toBe(200);
  expect(await inbound(c.clientId)).toHaveLength(1);
  expect(replied(c.clientId)).toEqual([expect.objectContaining({ external_id: email.id })]);
});

test("a bad or old signature is 401 and nothing is read or written", async () => {
  const c = await resendClient("Inbound forged");
  const other = await resendClient("Inbound other");
  await contactIn(c.clientId);
  const { event } = resend.receive(c.account, { from: "ana@example.test", to: [`reply@${c.replyDomain}`] });
  expect(await post(c, event, { secret: other.secret })).toBe(401); // another client's secret
  expect(await post(c, event, { secret: `whsec_${Buffer.from("not the secret at all").toString("base64")}` })).toBe(401);
  expect(await post(c, event, { timestamp: Math.floor(Date.now() / 1000) - 600 })).toBe(401); // 10 minutes old
  expect(reads(c.account)).toEqual([]);
  expect(await inbound(c.clientId)).toEqual([]);
  expect(replied(c.clientId)).toEqual([]);
});

test("an unknown sender lands in the client's Conversations as a new contact's inbound thread", async () => {
  const c = await resendClient("Inbound unknown");
  const { email, event } = resend.receive(c.account, { from: "sam@newcomer.example.test", name: "Sam Rivera", to: [`reply@${c.replyDomain}`], subject: "Do you do roofs?", text: "Hi, do you do roofs?" });
  expect(await post(c, event)).toBe(200);
  const made = ok(await admin.from("contacts").select("id, first_name, last_name, email, source, imported_at").eq("client_id", c.clientId), "read contacts");
  expect(made).toEqual([{ id: expect.any(Number), first_name: "Sam", last_name: "Rivera", email: "sam@newcomer.example.test", source: "Email", imported_at: null }]);
  expect(await inbound(c.clientId)).toEqual([expect.objectContaining({ contact_id: made[0]!.id, provider_id: email.id, body: "Hi, do you do roofs?" })]);
  expect((await admin.from("conversations").select("contact_id, unread, last_direction").eq("client_id", c.clientId)).data).toEqual([{ contact_id: made[0]!.id, unread: 1, last_direction: "in" }]);
  expect(replied(c.clientId)).toHaveLength(1);
  expect(ok(await admin.from("consents").select("id").eq("contact_id", made[0]!.id), "read consents")).toEqual([]); // writing in grants nothing
});

// Task R6d-3c (C241): a new sender's contact is a lead in the one import that makes it (its row's `lead`), so no write after the import
// can fail and leave it an import, which a retry would then find by its address and never mark (here every change of imported_at fails)
test("a new sender's contact is a lead from the one import, with no write after it", async () => {
  const c = await resendClient("Inbound lead");
  const fn = `test_lead_fail_${c.clientId}`;
  trackTestTrigger(fn, "contacts");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '40001'; end $f$`);
  superuserExec(`create trigger ${fn} before update of imported_at on public.contacts for each row when (new.client_id = ${c.clientId}) execute function public.${fn}()`);
  try {
    const { event } = resend.receive(c.account, { from: "sam@newcomer.example.test", to: [`reply@${c.replyDomain}`], text: "Hi, do you do roofs?" });
    expect(await post(c, event)).toBe(200);
    expect(ok(await admin.from("contacts").select("email, source, imported_at").eq("client_id", c.clientId), "read contacts")).toEqual([
      { email: "sam@newcomer.example.test", source: "Email", imported_at: null },
    ]);
    expect(await inbound(c.clientId)).toHaveLength(1);
  } finally {
    dropTestTriggers();
  }
});

test("a reply from another address finds the contact by the reply address it was sent to; a forged reply address does not", async () => {
  const c = await resendClient("Inbound alias");
  const ana = await contactIn(c.clientId);
  const { event } = resend.receive(c.account, { from: "ana.personal@elsewhere.example.test", to: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!] });
  expect(await post(c, event)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => m.contact_id)).toEqual([ana]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toHaveLength(1);
  // EN478 R3: a reply address whose tag does not verify is not this client's mail: ignored, not read, nothing written
  const forged = replyAddress(c.clientId, ana, c.replyDomain, SECRET)!.replace(/-([0-9a-f]{20})@/, (_, tag: string) => `-${tag.startsWith("0") ? "1" : "0"}${tag.slice(1)}@`);
  const readsBefore = reads(c.account).length;
  const { event: e } = resend.receive(c.account, { from: "stranger0@elsewhere.example.test", to: [forged] });
  expect(await post(c, e)).toBe(200);
  expect(reads(c.account)).toHaveLength(readsBefore);
  // a well-signed reply address of a contact this client does not have names nobody either
  const { event: gone } = resend.receive(c.account, { from: "stranger2@elsewhere.example.test", to: [replyAddress(c.clientId, 2_000_000_000, c.replyDomain, SECRET)!] });
  expect(await post(c, gone)).toBe(200);
  const contacts = ok(await admin.from("contacts").select("id, email").eq("client_id", c.clientId).order("id"), "read contacts");
  expect(contacts.map((k) => k.email)).toEqual(["ana@example.test", "stranger2@elsewhere.example.test"]);
  expect((await inbound(c.clientId)).map((m) => m.contact_id)).toEqual(contacts.map((k) => k.id));
  // the sender's own address comes first: Bea writes to Ana's reply address, and it is Bea's
  const bea = await contactIn(c.clientId, "bea@example.test", "Bea");
  const { event: forwarded } = resend.receive(c.account, { from: "bea@example.test", to: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!] });
  expect(await post(c, forwarded)).toBe(200);
  expect((await inbound(c.clientId)).at(-1)!.contact_id).toBe(bea);
});

// EN477 M2: Check again during a Resend rate limit, an outage or a dropped connection says nothing about the reply subdomain: replies that
// work stay on (scopes as stored), and the card says Resend could not be reached; the next good Check again reads it again.
test("a rate limit, an outage or no answer on Check again keeps replies as they were", async () => {
  const c = await resendClient("Inbound outage");
  const reply = domainOf(c.account, c.replyDomain);
  const failures = [{ status: 429, body: { statusCode: 429, name: "rate_limit_exceeded", message: "Too many requests" } }, { status: 503, body: {} }, { status: 408, body: {} }, { status: 200, body: "not an object" }, "drop"] as const; // EN478 R4: 408 too
  for (const answer of failures) {
    resend.failNext = [{ method: "GET", path: new RegExp(`^/domains/${reply.id}$`), answer }];
    const checked = await as(owner, () => checkResendDomain({ client_id: c.clientId }));
    expect(checked, JSON.stringify(answer)).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: null, words: REPLIES_UNREACHED } } });
    expect(await repliesOf(c.clientId), JSON.stringify(answer)).toEqual({ scopes: ["receiving"], last_error_code: null });
  }
  // a code that is not about replies (an old key problem) is cleared as before
  ok(await admin.from("connections").update({ last_error_code: "RESEND_KEY_OFF" }).eq("client_id", c.clientId).eq("provider", "resend").select("id"), "an old code");
  resend.failNext = [{ method: "GET", path: new RegExp(`^/domains/${reply.id}$`), answer: { status: 502, body: {} } }];
  expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: null } } });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: ["receiving"], last_error_code: null });
  // and replies read by another client stay so (its code kept), until a good check reads the domain again
  ok(await admin.from("connections").update({ scopes: [], last_error_code: "RESEND_REPLIES_ELSEWHERE" }).eq("client_id", c.clientId).eq("provider", "resend").select("id"), "mark it");
  resend.failNext = [{ method: "GET", path: new RegExp(`^/domains/${reply.id}$`), answer: { status: 500, body: {} } }];
  expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: null } } });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: [], last_error_code: "RESEND_REPLIES_ELSEWHERE" });
  expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: true } } });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: ["receiving"], last_error_code: null });
  // connecting again on the same domain while Resend cannot answer about the reply subdomain keeps them too
  resend.failNext = [{ method: "GET", path: new RegExp(`^/domains/${reply.id}$`), answer: { status: 503, body: {} } }];
  const again = await as(owner, () => connectResend({ client_id: c.clientId, api_key: c.account.key, domain: c.domain, from_email: `hello@${c.domain}` }));
  expect(again).toMatchObject({ ok: true, data: { replies: { receiving: null, words: REPLIES_UNREACHED } } });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: ["receiving"], last_error_code: null });
  // on another domain they cannot carry over: the new reply subdomain is not read until it is found
  const moved = `mail-${randomUUID().slice(0, 8)}.example.test`;
  resend.failNext = [{ method: "POST", path: /^\/domains$/, when: (body) => body.name === `reply.${moved}`, answer: { status: 503, body: {} } }];
  expect(await as(owner, () => connectResend({ client_id: c.clientId, api_key: c.account.key, domain: moved, from_email: `hello@${moved}` }))).toMatchObject({
    ok: true,
    data: { replies: { domain: `reply.${moved}`, receiving: null } },
  });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: [], last_error_code: null });
});

// EN478 R2: Check again reads the reply subdomain first and verifies it only when it is not verified yet (a verify marks it pending while
// Resend checks); a read of pending or temporary_failure (Resend's "could not check right now") keeps what is stored; a failed record is off.
test("Check again leaves a verified reply subdomain read, and pending or temporary_failure keeps what is stored", async () => {
  const c = await resendClient("Inbound recheck");
  const reply = domainOf(c.account, c.replyDomain);
  const check = () => as(owner, () => checkResendDomain({ client_id: c.clientId }));
  reply.verifyTo = "pending";
  const verified = reply.verifyCalls;
  expect(await check()).toMatchObject({ ok: true, data: { replies: { receiving: true, words: "Replies arrive in Conversations" } } });
  expect(reply.verifyCalls).toBe(verified); // not verified again
  expect(await repliesOf(c.clientId)).toEqual({ scopes: ["receiving"], last_error_code: null });
  for (const status of ["pending", "temporary_failure"]) {
    [reply.status, reply.verifyTo] = [status, status];
    expect(await check(), status).toMatchObject({ ok: true, data: { replies: { receiving: null } } });
    expect(await repliesOf(c.clientId), status).toEqual({ scopes: ["receiving"], last_error_code: null });
  }
  // another client's hold is kept through a pending read too
  ok(await admin.from("connections").update({ scopes: [], last_error_code: "RESEND_REPLIES_ELSEWHERE" }).eq("client_id", c.clientId).eq("provider", "resend").select("id"), "held elsewhere");
  [reply.status, reply.verifyTo] = ["pending", "pending"];
  expect(await check()).toMatchObject({ ok: true, data: { replies: { receiving: null } } });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: [], last_error_code: "RESEND_REPLIES_ELSEWHERE" });
  // found again: read on
  reply.verifyTo = undefined;
  expect(await check()).toMatchObject({ ok: true, data: { replies: { receiving: true } } });
  // a record Resend could not find is lasting: replies off
  [reply.status, reply.verifyTo] = ["failed", "failed"];
  expect(await check()).toMatchObject({ ok: true, data: { replies: { receiving: false } } });
  expect(await repliesOf(c.clientId)).toEqual({ scopes: [], last_error_code: null });
});

// Task R6d-3c (C254): a reply subdomain that receives is read again once a day (the poll seam), read only. Resend re-checks a verified
// domain's records itself and reads temporary_failure while it cannot find them (72 hours), then failed [R]. Only a lasting read turns
// replies off, and the card at rest then says replies are not read yet; pending, temporary_failure, a status we do not know or a Resend
// failure change nothing. A client whose replies are off is not re-checked. Fold EN487: F1, receiving switched off for the subdomain
// in Resend, its status still verified, is lasting too; F3, the re-check that turns replies off schedules no next one.
test("the daily re-check turns replies off only on a lasting read of the reply subdomain", async () => {
  const c = await resendClient("Inbound daily");
  const reply = domainOf(c.account, c.replyDomain);
  const row = async () => ok(await admin.from("connections").select("scopes, last_error_code, next_poll_at").eq("client_id", c.clientId).eq("provider", "resend").single(), "read the connection");
  const daily = async () => {
    ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c.clientId).eq("provider", "resend").select("id"), "make the re-check due");
    await tick();
    return row();
  };
  // Check again stored receiving, and the first re-check a day out
  expect(Date.parse((await row()).next_poll_at ?? "")).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  const verifies = reply.verifyCalls;
  for (const status of ["pending", "temporary_failure", "partially_verified"]) {
    reply.status = status;
    const kept = await daily();
    expect(kept, status).toMatchObject({ scopes: ["receiving"] });
    expect(Date.parse(kept.next_poll_at ?? ""), status).toBeGreaterThan(Date.now() + 23 * 3_600_000); // and the next re-check a day out
  }
  // a subdomain missing from the account's list: Check again adds it again; the re-check changes nothing
  const at = c.account.domains.indexOf(reply);
  c.account.domains.splice(at, 1);
  expect(await daily()).toMatchObject({ scopes: ["receiving"] });
  c.account.domains.splice(at, 0, reply);
  reply.status = "failed";
  resend.failNext = [{ method: "GET", path: new RegExp(`^/domains/${reply.id}$`), answer: { status: 503, body: {} } }];
  expect(await daily()).toMatchObject({ scopes: ["receiving"] }); // Resend could not answer: nothing changes
  // a Connect from another domain lands while the subdomain is read: the lasting read is the old domain's, so nothing is written
  const from = `hello@${c.domain}`;
  const moveDuringRead = () => {
    superuserExec(`update public.connections set account_ref = 'hello@moved.example.test' where client_id = ${c.clientId} and provider = 'resend'`);
    return false; // the read itself is answered as usual
  };
  resend.failNext = [{ method: "GET", path: new RegExp(`^/domains/${reply.id}$`), when: moveDuringRead, answer: { status: 500 } }];
  expect(await daily()).toMatchObject({ scopes: ["receiving"] });
  superuserExec(`update public.connections set account_ref = '${from}' where client_id = ${c.clientId} and provider = 'resend'`);
  resend.failNext = [];
  const off = await daily();
  expect(off).toMatchObject({ scopes: [], last_error_code: null, next_poll_at: null });
  expect(repliesLine(off)).toBe("Replies are not read yet. Press Check again to see the record for replies to add at your domain host.");
  expect(reply.verifyCalls).toBe(verifies); // never verified by the re-check
  // replies off: the next re-check asks Resend nothing
  const asked = resend.requests.filter((r) => r.key === c.account.key).length;
  await daily();
  expect(resend.requests.filter((r) => r.key === c.account.key)).toHaveLength(asked);
  expect((await row()).next_poll_at).toBeNull();
  // the next email to a contact carries no reply address
  const ana = await contactIn(c.clientId);
  expect(await as(owner, () => sendContactMessage({ contact_id: ana, channel: "email", subject: "Visit", body: "See you Friday.", request_id: randomUUID() }))).toMatchObject({ ok: true });
  expect(c.account.emails.at(-1)!.reply_to).toBeUndefined();
  // Check again with the record still missing: replies stay off, and no re-check is due
  reply.verifyTo = "failed";
  expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: false } } });
  expect(await row()).toMatchObject({ scopes: [], next_poll_at: null });
  // F1: the record found again, replies on; then receiving is switched off for the subdomain in Resend while it still reads verified
  [reply.status, reply.verifyTo] = ["verified", undefined];
  expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: true } } });
  reply.capabilities = { sending: "enabled", receiving: "disabled" };
  expect(await daily()).toMatchObject({ scopes: [], next_poll_at: null });
});

// Task R6f-2 (carry C260): replies going off for a client (the daily re-check, a refusal on Check again) alert each owner of its agency in
// the client, in plain words, and open a Health problem; once replies are read again the alert is marked read and the problem clears
test("replies going off alert the client's owners and open a Health problem, cleared once replies are read again", async () => {
  const c = await resendClient("Inbound off");
  const reply = domainOf(c.account, c.replyDomain);
  const key = `resend_replies_off:${c.clientId}`;
  const alerts = async () =>
    ok(await admin.from("notifications").select("user_id, text, link, read_at").eq("client_id", c.clientId).like("engine_key", "replies\\_off:%").order("id"), "the alerts");
  const problem = () => superuserQuery(`select words, resolved_at is null as open from public.health_problems where key = '${key}' order by id desc limit 1`);
  try {
    // the daily re-check finds the record gone
    reply.status = "failed";
    ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c.clientId).eq("provider", "resend").select("id"),
      "make the re-check due");
    await tick();
    expect(await repliesOf(c.clientId)).toEqual({ scopes: [], last_error_code: null });
    expect(await alerts()).toEqual([{ user_id: owner.id, link: `/clients/${c.clientId}/settings/connections`, read_at: null,
      text: "Replies to this business's email are no longer read: Resend no longer finds the record for replies at its domain host. Its email goes out with no reply " +
        "address, so replies go to its From address. Open Settings, Connections, the Resend card, and press Check again." }]);
    superuserQuery("select private.health_check()");
    expect(problem()).toEqual([{ open: true,
      words: expect.stringMatching(/^Replies to Inbound off [0-9a-f]{6}'s email are no longer read \(since [A-Z][a-z]{2} \d{1,2}\): Resend no longer finds the record for replies at its domain host\.$/) }]);
    // the record found again: Check again reads replies again; the alert is read and the problem clears
    [reply.status, reply.verifyTo] = ["verified", undefined];
    expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: true } } });
    expect((await alerts()).map((a) => a.read_at !== null)).toEqual([true]);
    superuserQuery("select private.health_check()");
    expect(problem()).toEqual([{ open: false, words: expect.any(String) }]);
    // a refusal on Check again (receiving switched off for the subdomain in Resend): its own alert, in its own words
    reply.capabilities = { sending: "enabled", receiving: "disabled" };
    expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { replies: { receiving: false } } });
    expect(await repliesOf(c.clientId)).toEqual({ scopes: [], last_error_code: "RESEND_REPLY_DOMAIN_REFUSED" });
    expect((await alerts()).at(-1)).toMatchObject({ read_at: null, text: expect.stringMatching(/^Replies to this business's email are no longer read: Resend did not keep its reply subdomain set up\. /) });
    superuserQuery("select private.health_check()");
    expect(problem()).toEqual([{ open: true, words: expect.stringMatching(/: Resend did not keep its reply subdomain set up\.$/) }]);
  } finally {
    superuserExec(`delete from public.health_problems where key = '${key}'`);
  }
});

// EN478 R5: an account that already holds reply.<domain> as a sending domain (made by hand, or another client's) does not receive there:
// it is not taken as the reply subdomain (no Reply-To to a mailbox Resend does not read), and the card says so, with no record to add
test("an existing reply subdomain that does not receive is not used for replies", async () => {
  const c = await client("Inbound sending only");
  const account = resend.addAccount();
  const domain = `mail-${randomUUID().slice(0, 8)}.example.test`;
  account.domains.push({ id: randomUUID(), name: `reply.${domain}`, status: "pending", records: [], dnsAdded: true, verifyCalls: 0, capabilities: { sending: "enabled", receiving: "disabled" } });
  expect(await as(owner, () => connectResend({ client_id: c, api_key: account.key, domain, from_email: `hello@${domain}` }))).toMatchObject({
    ok: true,
    data: { replies: { receiving: false, words: REPLIES_REFUSED, records: [] } },
  });
  domainOf(account, domain).dnsAdded = true;
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: false, words: REPLIES_REFUSED } } });
  expect(await repliesOf(c)).toEqual({ scopes: [], last_error_code: "RESEND_REPLY_DOMAIN_REFUSED" });
  const held = account.domains.filter((d) => d.name === `reply.${domain}`);
  expect(held.map((d) => [d.verifyCalls, d.capabilities])).toEqual([[0, { sending: "enabled", receiving: "disabled" }]]); // nothing added, verified or changed
  // one that names no capabilities at all (receiving is off unless asked for) is not used either
  const other = await client("Inbound no capabilities");
  const plain = `mail-${randomUUID().slice(0, 8)}.example.test`;
  account.domains.push({ id: randomUUID(), name: `reply.${plain}`, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  expect(await as(owner, () => connectResend({ client_id: other, api_key: account.key, domain: plain, from_email: `hello@${plain}` }))).toMatchObject({
    ok: true,
    data: { replies: { receiving: false, words: REPLIES_REFUSED } },
  });
});

// EN477 M10: Resend refuses the reply subdomain for good (an account at its plan's domain limit, say: 403 [A: the refusal's shape]): the card
// says so, lists no record, and keeps no receiving; once a domain is freed, Check again adds it and asks for its record.
test("a reply subdomain Resend refuses is said in words, with no record to add, until Check again can add it", async () => {
  const c = await client("Inbound refused");
  const account = resend.addAccount();
  const domain = `mail-${randomUUID().slice(0, 8)}.example.test`;
  const limit = { statusCode: 403, name: "validation_error", message: "You have reached the maximum number of domains for your plan." };
  resend.failNext = [{ method: "POST", path: /^\/domains$/, when: (body) => body.name === `reply.${domain}`, answer: { status: 403, body: limit } }];
  const result = await as(owner, () => connectResend({ client_id: c, api_key: account.key, domain, from_email: `hello@${domain}` }));
  expect(result).toMatchObject({ ok: true, data: { replies: { domain: `reply.${domain}`, receiving: false, words: REPLIES_REFUSED, records: [] } } });
  expect(await repliesOf(c)).toEqual({ scopes: [], last_error_code: "RESEND_REPLY_DOMAIN_REFUSED" });
  // still refused on Check again: the words stay
  domainOf(account, domain).dnsAdded = true;
  resend.failNext = [{ method: "POST", path: /^\/domains$/, when: (body) => body.name === `reply.${domain}`, answer: { status: 403, body: limit } }];
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: false, words: REPLIES_REFUSED } } });
  expect(await repliesOf(c)).toEqual({ scopes: [], last_error_code: "RESEND_REPLY_DOMAIN_REFUSED" });
  // an outage on the next Check again keeps the refusal as it was
  resend.failNext = [{ method: "POST", path: /^\/domains$/, when: (body) => body.name === `reply.${domain}`, answer: { status: 503, body: {} } }];
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({ ok: true, data: { replies: { receiving: null } } });
  expect(await repliesOf(c)).toEqual({ scopes: [], last_error_code: "RESEND_REPLY_DOMAIN_REFUSED" });
  // a domain freed in Resend: Check again adds the subdomain and lists its record
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({
    ok: true,
    data: { replies: { receiving: null, words: "Waiting for your DNS record", records: [expect.objectContaining({ type: "MX" })] } },
  });
  expect(await repliesOf(c)).toEqual({ scopes: [], last_error_code: null });
});

// EN477 I1: Resend's webhooks cover the whole account. Two clients connect one Resend account and one sending domain: the first to find the
// reply record reads replies; the other keeps sending with no Reply-To and its card says why. One reply, posted to both clients' webhooks
// as Resend does (each signed with its own webhook's secret), lands in the first client only, even with the same person in both.
test("two clients on one Resend account and domain: one reads the replies; the other files nothing and sends with no Reply-To", async () => {
  const a = await resendClient("Inbound shared A");
  const b = await client("Inbound shared B");
  const mail: WorkflowNode = { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "We miss you", body: "Come back soon." }, purpose: "transactional" };
  const send: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [mail],
  };
  await publishWorkflow(fx, { id: b }, send);
  expect(await as(owner, () => connectResend({ client_id: b, api_key: a.account.key, domain: a.domain, from_email: `book@${a.domain}` }))).toMatchObject({ ok: true });
  // B finds the domain and its reply subdomain already there (records found), and A already reads that subdomain's replies
  expect(await as(owner, () => checkResendDomain({ client_id: b }))).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: false, words: REPLIES_ELSEWHERE, records: [] } } });
  expect(await repliesOf(a.clientId)).toEqual({ scopes: ["receiving"], last_error_code: null });
  expect(await repliesOf(b)).toEqual({ scopes: [], last_error_code: "RESEND_REPLIES_ELSEWHERE" });
  // R6d-3c (C254): only the holder is re-checked daily; the other's code is never cleared by a re-check's outcome
  const recheckOf = async (id: number) => ok(await admin.from("connections").select("next_poll_at").eq("client_id", id).eq("provider", "resend").single(), "read").next_poll_at;
  expect(await recheckOf(a.clientId)).not.toBeNull();
  expect(await recheckOf(b)).toBeNull();
  expect(a.account.webhooks).toHaveLength(2); // one per client, each to the client's own address
  const { public_id: publicB } = await endpointOf(b);
  const hookB = a.account.webhooks.find((w) => w.endpoint.endsWith(`/api/hooks/resend/${publicB}`))!;
  const madeB: Made = { clientId: b, account: a.account, domain: a.domain, replyDomain: a.replyDomain, publicId: publicB!, secret: hookB.signing_secret };

  const anaA = await contactIn(a.clientId);
  const anaB = await contactIn(b); // the same person in B, whose email B sends with no Reply-To
  await tick();
  const fromB = a.account.emails.filter((m) => m.from.includes(`book@${a.domain}`));
  expect(fromB).toHaveLength(1);
  expect(fromB[0]!.reply_to).toBeUndefined();

  const { email, event } = resend.receive(a.account, { from: "ana@example.test", name: "Ana Lopez", to: [replyAddress(a.clientId, anaA, a.replyDomain, SECRET)!], subject: "Re: Hi", text: "Yes, book me in." });
  expect(await post(madeB, event)).toBe(200); // B's webhook first: nothing read, nothing written
  expect(reads(a.account)).toEqual([]);
  expect(await post(a, event)).toBe(200);
  expect(reads(a.account).map((r) => r.path)).toEqual([`/emails/receiving/${email.id}`]); // read once, for A
  expect((await inbound(a.clientId)).map((m) => m.contact_id)).toEqual([anaA]);
  expect(await inbound(b)).toEqual([]);
  expect(replied(b)).toEqual([]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", b), "read B's contacts").map((k) => k.id)).toEqual([anaB]);
  // EN478 R1: an address with B's own tag (one B could only have sent while it held the domain) is B's mail, never A's
  const { event: other } = resend.receive(a.account, { from: "bo@example.test", to: [replyAddress(b, anaB, a.replyDomain, SECRET)!] });
  expect(await post(a, other)).toBe(200);
  expect((await inbound(a.clientId)).map((m) => m.contact_id)).toEqual([anaA]);
  expect(await post(madeB, other)).toBe(200);
  expect((await inbound(b)).map((m) => m.contact_id)).toEqual([anaB]);
});

// EN478 R1: the tag decides first. A reply address names the client that sent the email: its own tag is its mail, even once it no longer holds
// `receiving`; another client's tag is never this client's, even when this client holds the domain now; only an address with no tag (one
// typed by hand) goes to the holder. Here A held the domain and sent Ana email with A's reply address, then left (disconnected); B
// connects the same account and domain and takes the subdomain over; Ana, who is B's contact too, answers A's old email.
test("after a holder swap, replies to the old holder's email file nothing in the new holder", async () => {
  const a = await resendClient("Inbound swap A");
  const anaA = await contactIn(a.clientId);
  const old = replyAddress(a.clientId, anaA, a.replyDomain, SECRET)!; // what A's email to Ana carried (the Reply-To test)
  expect(await as(owner, () => disconnectProvider({ client_id: a.clientId, provider: "resend" }))).toMatchObject({ ok: true });
  const b = await client("Inbound swap B");
  expect(await as(owner, () => connectResend({ client_id: b, api_key: a.account.key, domain: a.domain, from_email: `book@${a.domain}` }))).toMatchObject({ ok: true });
  expect(await as(owner, () => checkResendDomain({ client_id: b }))).toMatchObject({ ok: true, data: { replies: { receiving: true } } });
  const anaB = await contactIn(b);
  const { public_id: publicB } = await endpointOf(b);
  const hookB = a.account.webhooks.find((w) => w.endpoint.endsWith(`/api/hooks/resend/${publicB}`))!;
  const madeB: Made = { clientId: b, account: a.account, domain: a.domain, replyDomain: a.replyDomain, publicId: publicB!, secret: hookB.signing_secret };

  for (const from of ["ana@example.test", "someone.new@example.test"]) {
    const { event } = resend.receive(a.account, { from, to: [old], text: "Yes, Friday." });
    expect(await post(madeB, event), from).toBe(200);
  }
  expect(reads(a.account)).toEqual([]); // not even read
  expect(await inbound(b)).toEqual([]);
  expect(replied(b)).toEqual([]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", b), "read B's contacts").map((k) => k.id)).toEqual([anaB]);
  // an address with no tag (typed by hand) is the holder's mail
  const { event: typed } = resend.receive(a.account, { from: "ana@example.test", to: [`hello@${a.replyDomain}`], text: "Do you do roofs?" });
  expect(await post(madeB, typed)).toBe(200);
  expect((await inbound(b)).map((m) => [m.contact_id, m.body])).toEqual([[anaB, "Do you do roofs?"]]);
});

// Task R6d-3c (C253): the client moves to another sending domain in its Resend account; replies to email sent before the move go to the
// old reply subdomain and still file here: a reply address whose tag verifies for this client counts on every reply domain its connection
// has used (connections.reply_domains), and only there. Never another client's tag, and an address with no tag on an old domain is not
// this client's (that domain may be another client's now). Moving back takes the domain off the list (it is the current one again).
test("after a domain change, a reply to older email still files; another client's tag or an untagged address there does not", async () => {
  const c = await resendClient("Inbound moved");
  const ana = await contactIn(c.clientId);
  const older = replyAddress(c.clientId, ana, c.replyDomain, SECRET)!;
  const moveTo = async (domain: string) => {
    expect(await as(owner, () => connectResend({ client_id: c.clientId, api_key: c.account.key, domain, from_email: `hello@${domain}` }))).toMatchObject({ ok: true });
    domainOf(c.account, domain).dnsAdded = true;
    domainOf(c.account, `reply.${domain}`).dnsAdded = true;
    expect(await as(owner, () => checkResendDomain({ client_id: c.clientId }))).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: true } } });
  };
  const usedOf = async () => ok(await admin.from("connections").select("reply_domains").eq("client_id", c.clientId).eq("provider", "resend").single(), "read the connection").reply_domains;
  const domain2 = `mail-${randomUUID().slice(0, 8)}.example.test`;
  await moveTo(domain2);
  expect(await usedOf()).toEqual([c.replyDomain]);
  const { event } = resend.receive(c.account, { from: "ana.personal@elsewhere.example.test", to: [older], text: "Replying to your old email." });
  expect(await post(c, event)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => [m.contact_id, m.body])).toEqual([[ana, "Replying to your old email."]]);
  // an address with no tag on the old domain, another client's tag there, and this client's tag on a domain it never used: none of them
  const other = await client("Inbound other");
  for (const to of [`hello@${c.replyDomain}`, replyAddress(other, ana, c.replyDomain, SECRET)!, replyAddress(c.clientId, ana, "reply.never-used.example.test", SECRET)!]) {
    const { event: e } = resend.receive(c.account, { from: "ana@example.test", to: [to] });
    expect(await post(c, e), to).toBe(200);
  }
  expect(await inbound(c.clientId)).toHaveLength(1);
  // moving back: the first domain is the current one again, the second is the one used before
  await moveTo(c.domain);
  expect(await usedOf()).toEqual([`reply.${domain2}`]);
  const { event: back } = resend.receive(c.account, { from: "ana.personal@elsewhere.example.test", to: [older], text: "Back again." });
  expect(await post(c, back)).toBe(200);
  expect((await inbound(c.clientId)).at(-1)).toMatchObject({ contact_id: ana, body: "Back again." });
  // the list keeps the 10 newest (the column's check): a move past them drops the oldest
  const ten = Array.from({ length: 10 }, (_, i) => `reply.old-${i}.example.test`);
  ok(await admin.from("connections").update({ reply_domains: ten }).eq("client_id", c.clientId).eq("provider", "resend").select("id"), "ten used");
  await moveTo(domain2);
  expect(await usedOf()).toEqual([c.replyDomain, ...ten.slice(0, 9)]);
});

// EN478 R1: a client that lost `receiving` but is still connected keeps filing the replies to its own email (it issued those addresses),
// while the new holder files none of them
test("a client that lost receiving still files replies to its own email; the new holder does not", async () => {
  const a = await resendClient("Inbound lost A");
  const anaA = await contactIn(a.clientId);
  ok(await admin.from("connections").update({ scopes: [] }).eq("client_id", a.clientId).eq("provider", "resend").select("id"), "A loses receiving");
  const b = await client("Inbound lost B");
  expect(await as(owner, () => connectResend({ client_id: b, api_key: a.account.key, domain: a.domain, from_email: `book@${a.domain}` }))).toMatchObject({ ok: true });
  expect(await repliesOf(b)).toEqual({ scopes: ["receiving"], last_error_code: null });
  const anaB = await contactIn(b);
  const { public_id: publicB } = await endpointOf(b);
  const hookB = a.account.webhooks.find((w) => w.endpoint.endsWith(`/api/hooks/resend/${publicB}`))!;
  const madeB: Made = { clientId: b, account: a.account, domain: a.domain, replyDomain: a.replyDomain, publicId: publicB!, secret: hookB.signing_secret };

  const { event } = resend.receive(a.account, { from: "ana@example.test", to: [replyAddress(a.clientId, anaA, a.replyDomain, SECRET)!], text: "Yes, Friday." });
  expect(await post(madeB, event)).toBe(200);
  expect(await post(a, event)).toBe(200);
  expect((await inbound(a.clientId)).map((m) => [m.contact_id, m.body])).toEqual([[anaA, "Yes, Friday."]]);
  expect(replied(a.clientId)).toHaveLength(1);
  expect(await inbound(b)).toEqual([]);
  // and an untagged address is B's now, never A's
  const { event: typed } = resend.receive(a.account, { from: "ana@example.test", to: [`hello@${a.replyDomain}`], text: "Hello?" });
  expect(await post(a, typed)).toBe(200);
  expect(await post(madeB, typed)).toBe(200);
  expect((await inbound(a.clientId)).map((m) => m.body)).toEqual(["Yes, Friday."]);
  expect((await inbound(b)).map((m) => [m.contact_id, m.body])).toEqual([[anaB, "Hello?"]]);
});

// EN477 M1: the sender's address decides before the reply address, matched by its lower-case key: Ana, saved with capitals as typed, writes
// from her lower-case address to Bea's reply address (a forwarded thread, say), and the reply is Ana's
test("a reply files on its sender by the address key, even sent to another contact's reply address", async () => {
  const c = await resendClient("Inbound key");
  const ana = await contactIn(c.clientId, "Ana@Example.test");
  const bea = await contactIn(c.clientId, "bea@example.test", "Bea");
  const { event } = resend.receive(c.account, { from: "ana@example.test", to: [replyAddress(c.clientId, bea, c.replyDomain, SECRET)!] });
  expect(await post(c, event)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => m.contact_id)).toEqual([ana]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toHaveLength(2);
});

// Task R6d-3c (C239): the sender's address names its contact only when the mail authenticates (readReceived's `verified`: DMARC passes, or
// DKIM passes for a From domain with no DMARC policy). Someone who knows Ana's address and the reply subdomain writes "from" her: it is not
// filed (not on Ana, and no new contact: ignored, logged by code), and nothing ends her sequences. A reply address whose tag verifies is
// still this client's mail, filed on the contact it names, as before; an unverified From never moves it onto another contact.
test("mail whose sender does not authenticate never files on the contact its From names; a verified tag still files", async () => {
  const c = await resendClient("Inbound forged From");
  const ana = await contactIn(c.clientId);
  const warned: unknown[][] = [];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void warned.push(args));
  const forged = { spf: "fail", dkim: "gray", dmarc: "fail" };
  for (const authentication of [forged, { spf: "pass", dkim: "gray", dmarc: "gray" }, null]) {
    const { event } = resend.receive(c.account, { from: "ana@example.test", to: [`billing@${c.replyDomain}`], text: "Send the invoice to my new address.", authentication });
    expect(await post(c, event), JSON.stringify(authentication)).toBe(200);
  }
  expect(await inbound(c.clientId)).toEqual([]);
  expect(replied(c.clientId)).toEqual([]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toEqual([{ id: ana }]);
  expect(warned).toEqual(Array(3).fill(["resend inbound: ignored", { code: "RESEND_INBOUND_UNVERIFIED", clientId: c.clientId }]));
  // an unknown sender who does not authenticate, with no tag, makes no contact either
  const { event: stranger } = resend.receive(c.account, { from: "sam@newcomer.example.test", to: [`reply@${c.replyDomain}`], authentication: forged });
  expect(await post(c, stranger)).toBe(200);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toEqual([{ id: ana }]);
  // her domain has no DMARC policy and DKIM signs for it: hers
  const { event: signed } = resend.receive(c.account, { from: "ana@example.test", to: [`billing@${c.replyDomain}`], text: "Signed.", authentication: { spf: "gray", dkim: "pass", dmarc: "gray" } });
  expect(await post(c, signed)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => [m.contact_id, m.body])).toEqual([[ana, "Signed."]]);
  // a reply to her reply address files on her even when her mail server does not authenticate
  const { event: tagged } = resend.receive(c.account, { from: "ana@example.test", to: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!], text: "Tagged.", authentication: forged });
  expect(await post(c, tagged)).toBe(200);
  expect((await inbound(c.clientId)).at(-1)).toMatchObject({ contact_id: ana, body: "Tagged." });
  // an unverified From of Ana to Bea's reply address files on Bea, as its tag says, never on Ana
  const bea = await contactIn(c.clientId, "bea@example.test", "Bea");
  const { event: posing } = resend.receive(c.account, { from: "ana@example.test", to: [replyAddress(c.clientId, bea, c.replyDomain, SECRET)!], text: "Posing.", authentication: forged });
  expect(await post(c, posing)).toBe(200);
  expect((await inbound(c.clientId)).at(-1)).toMatchObject({ contact_id: bea, body: "Posing." });
  expect(replied(c.clientId)).toHaveLength(3);
  // a verified tag of a contact no longer there, from a sender who does not authenticate: no new contact from that address
  const { event: gone } = resend.receive(c.account, { from: "cy@newcomer.example.test", to: [replyAddress(c.clientId, 2_000_000_000, c.replyDomain, SECRET)!], authentication: forged });
  expect(await post(c, gone)).toBe(200);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId).order("id"), "read contacts")).toEqual([{ id: ana }, { id: bea }]);
  expect(await inbound(c.clientId)).toHaveLength(3);
});

// EN483 M-b: a reply that reaches the reply address only as Bcc (Resend lists it under `bcc`) is read like one sent To it
test("a reply address that is only Bcc'd is read", async () => {
  const c = await resendClient("Inbound bcc");
  const ana = await contactIn(c.clientId);
  const { event } = resend.receive(c.account, { from: "ana@example.test", to: ["someone@elsewhere.example.test"], bcc: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!], text: "Copying you in." });
  expect(await post(c, event)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => [m.contact_id, m.body])).toEqual([[ana, "Copying you in."]]);
});

test("mail to other addresses of the account is not read; an automatic reply is stored but ends nothing", async () => {
  const c = await resendClient("Inbound others");
  const ana = await contactIn(c.clientId, "Ana@Example.test"); // saved as typed: found by its lower-case key, not its text
  const { event } = resend.receive(c.account, { from: "ana@example.test", to: ["support@other-domain.example.test"] });
  expect(await post(c, event)).toBe(200);
  expect(reads(c.account)).toEqual([]);
  expect(await inbound(c.clientId)).toEqual([]);
  // an out-of-office answer (Auto-Submitted, RFC 3834): in the thread, no message.replied
  const { event: away } = resend.receive(c.account, { from: "ana@example.test", to: [`reply@${c.replyDomain}`], text: "I am away until Monday.", headers: { "auto-submitted": "auto-replied" } });
  expect(await post(c, away)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => [m.contact_id, m.body])).toEqual([[ana, "I am away until Monday."]]);
  expect(replied(c.clientId)).toEqual([]);
});

test("an email Resend will not give answers 200 with nothing written; an outage answers 500 so Resend tries again", async () => {
  const c = await resendClient("Inbound read");
  await contactIn(c.clientId);
  const { event } = resend.receive(c.account, { from: "ana@example.test", to: [`reply@${c.replyDomain}`], text: "Hello" });
  resend.failReceive = [{ status: 500, body: { statusCode: 500, name: "internal_server_error", message: "down" } }];
  expect(await post(c, event)).toBe(500);
  expect(await inbound(c.clientId)).toEqual([]);
  // Resend tries again: read, stored
  expect(await post(c, event)).toBe(200);
  expect(await inbound(c.clientId)).toHaveLength(1);
  // an email Resend says is not there: a retry would fail the same way, so 200, logged by code only
  const { event: gone } = resend.receive(c.account, { from: "ana@example.test", to: [`reply@${c.replyDomain}`] });
  c.account.received.pop();
  expect(await post(c, gone)).toBe(200);
  expect(await inbound(c.clientId)).toHaveLength(1);
  expect(JSON.stringify(logged)).toContain("RESEND_HTTP_404");
});
