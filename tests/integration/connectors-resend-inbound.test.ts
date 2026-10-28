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
import { checkResendDomain, connectResend } from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import { replyAddress } from "@/lib/connectors/resend/reply-address";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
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
  expect(await as(owner, () => checkResendDomain({ client_id: c }))).toMatchObject({ ok: true, data: { sendable: true, replies: { receiving: false } } });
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
  // a workflow whose owner set its own Reply-To keeps it (Task 81)
  const own = await resendClient("Inbound own");
  await publishWorkflow(fx, { id: own.clientId }, flow({ sender: { reply_to: "office@own.example.test" } }));
  await contactIn(own.clientId);
  await tick();
  expect(own.account.emails[0]!.reply_to).toBe("office@own.example.test");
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

test("a reply from another address finds the contact by the reply address it was sent to; a forged reply address does not", async () => {
  const c = await resendClient("Inbound alias");
  const ana = await contactIn(c.clientId);
  const { event } = resend.receive(c.account, { from: "ana.personal@elsewhere.example.test", to: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!] });
  expect(await post(c, event)).toBe(200);
  expect((await inbound(c.clientId)).map((m) => m.contact_id)).toEqual([ana]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toHaveLength(1);
  // a reply address with another tag, or another client's, names nobody: the sender is a new contact
  const other = await resendClient("Inbound alias other");
  const forged = replyAddress(c.clientId, ana, c.replyDomain, SECRET)!.replace(/-([0-9a-f]{20})@/, (_, tag: string) => `-${tag.startsWith("0") ? "1" : "0"}${tag.slice(1)}@`);
  const elsewhere = replyAddress(other.clientId, ana, c.replyDomain, SECRET)!;
  for (const [i, to] of [forged, elsewhere].entries()) {
    const { event: e } = resend.receive(c.account, { from: `stranger${i}@elsewhere.example.test`, to: [to] });
    expect(await post(c, e)).toBe(200);
  }
  // a well-signed reply address of a contact this client does not have names nobody either
  const { event: gone } = resend.receive(c.account, { from: "stranger2@elsewhere.example.test", to: [replyAddress(c.clientId, 2_000_000_000, c.replyDomain, SECRET)!] });
  expect(await post(c, gone)).toBe(200);
  const contacts = ok(await admin.from("contacts").select("id, email").eq("client_id", c.clientId).order("id"), "read contacts");
  expect(contacts.map((k) => k.email)).toEqual(["ana@example.test", "stranger0@elsewhere.example.test", "stranger1@elsewhere.example.test", "stranger2@elsewhere.example.test"]);
  expect((await inbound(c.clientId)).map((m) => m.contact_id)).toEqual(contacts.map((k) => k.id));
  // the sender's own address comes first: Bea writes to Ana's reply address, and it is Bea's
  const bea = await contactIn(c.clientId, "bea@example.test", "Bea");
  const { event: forwarded } = resend.receive(c.account, { from: "bea@example.test", to: [replyAddress(c.clientId, ana, c.replyDomain, SECRET)!] });
  expect(await post(c, forwarded)).toBe(200);
  expect((await inbound(c.clientId)).at(-1)!.contact_id).toBe(bea);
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
