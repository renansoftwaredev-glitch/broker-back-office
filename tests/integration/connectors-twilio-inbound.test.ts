// Inbound texts through the client's own Twilio account, end to end against the local Supabase and the Twilio mock (engine Task 28): the
// signed inbound route, STOP and plain-language opt-outs (suppression, revoked consents, one confirmation), START, 21610, replies that
// make contacts and events, and every text Twilio may send twice handled once. Nothing reaches Twilio: TWILIO_BASE_URL points at the mock.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as inboundRoute } from "@/app/api/hooks/twilio/inbound/route";
import { attachTwilioNumbers, connectTwilio } from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, trackTestTrigger, webhookFailures } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const INBOUND = `${APP}/api/hooks/twilio/inbound`;
const PHONE = "+12125550166";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
function zoneWhere(from: number, to: number): string {
  const zone = ZONES.find((z) => hourIn(z) >= from && hourIn(z) <= to);
  if (!zone) throw new Error(`no zone is between ${from}:00 and ${to}:59 now`);
  return zone;
}
const openZone = () => zoneWhere(12, 18);
const nightZone = () => zoneWhere(0, 6);

type Texting = { clientId: number; name: string; account: MockAccount; service: string; number: string };

// A client texting through its own connected Twilio account with one number on its service, A2P approved through Twilio.
async function textingClient(label: string): Promise<Texting> {
  const name = `${label} ${randomUUID().slice(0, 6)}`;
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  session.client = owner.client;
  expect(await connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token })).toEqual({ ok: true, data: { client_id: clientId } });
  expect((await attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] })).ok).toBe(true);
  const settings = ok(
    await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("messaging_service_sid").single(),
    "approve A2P",
  );
  return { clientId, name, account, service: settings.messaging_service_sid!, number: number.phone_number };
}

const flow = (nodes: WorkflowNode[], settings: Partial<WorkflowDefinition["settings"]> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, ...settings },
  goals: [],
  nodes,
});
const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Your visit is confirmed." }, purpose: "transactional" };
const pause: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };

async function contact(clientId: number, timezone = openZone(), phone = PHONE): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone, timezone }).select("id").single(), "make a contact").id;
}
async function consent(clientId: number, contactId: number, purpose = "transactional", source = "form") {
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose, status: "granted", source, captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
}
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, node_id").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const blocked = async (runId: number) =>
  ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", runId).eq("kind", "blocked"), "read the run log").map((e) => e.reason_code);
const due = async (workflowId: number) =>
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("workflow_id", workflowId).select("id"), "make the run due");
const messages = async (clientId: number) =>
  ok(await admin.from("messages").select("contact_id, direction, status, provider, provider_id, purpose, body").eq("client_id", clientId).order("id"), "read messages");
// Task 102: each inbound text's one line on the contact's timeline, as an outbound one is written ({"message_id": n})
async function expectTimelineLines(clientId: number, count: number) {
  const texts = ok(await admin.from("messages").select("id, contact_id").eq("client_id", clientId).eq("direction", "in").order("id"), "read the texts");
  const lines = ok(await admin.from("activities").select("contact_id, body").eq("client_id", clientId).eq("type", "sms").order("id"), "read the timeline");
  expect(texts).toHaveLength(count);
  expect(lines).toEqual(texts.map((t) => ({ contact_id: t.contact_id, body: { message_id: t.id } })));
}
const consents = async (contactId: number) =>
  ok(await admin.from("consents").select("purpose, status, source, evidence").eq("contact_id", contactId).order("id"), "read consents");

const sid = (prefix: string) => `${prefix}${randomBytes(16).toString("hex")}`;
// A text to the client's number as Twilio posts it (task-28-verify.md row 21), signed with `token` over the inbound address.
function inbound(c: Texting, body: string, opts: { from?: string; messageSid?: string; token?: string | null; extra?: Record<string, string>; drop?: string[] } = {}) {
  const messageSid = opts.messageSid ?? sid("SM");
  const fields: Record<string, string> = {
    ToCountry: "US",
    SmsMessageSid: messageSid,
    NumMedia: "0",
    SmsSid: messageSid,
    SmsStatus: "received",
    Body: body,
    To: c.number,
    NumSegments: "1",
    MessageSid: messageSid,
    AccountSid: c.account.sid,
    MessagingServiceSid: c.service,
    From: opts.from ?? PHONE,
    ApiVersion: "2010-04-01",
    ...opts.extra,
  };
  for (const name of opts.drop ?? []) delete fields[name];
  const token = opts.token === undefined ? c.account.token : opts.token;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, INBOUND, fields);
  return inboundRoute(new Request(INBOUND, { method: "POST", headers, body: new URLSearchParams(fields).toString() }));
}
// The answer Twilio must get for a handled or ignored text (rows 23, 24): 200, TwiML that sends nothing.
async function expectTwiml(answer: Response | Promise<Response>) {
  const response = await answer;
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/^text\/xml/);
  expect(await response.text()).toBe("<Response/>");
}
const confirmation = (name: string) => `${name}: you will not get any more texts from us. Reply START to get them again.`;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  logged = [];
  twilio.failSend = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  // no log line holds an Auth Token, a phone number or a text (carry 4, secrets and privacy)
  const lines = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(lines).not.toContain(account.token);
  expect(lines).not.toContain(PHONE);
  expect(lines).not.toMatch(/stop texting|Please|roofs/i);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("STOP blocks a queued SMS", async () => {
  const c = await textingClient("Inbound STOP");
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, flow([text]));
  const contactId = await contact(c.clientId, nightZone());
  await consent(c.clientId, contactId);
  await tick();
  expect(await runOf(workflowId)).toMatchObject({ status: "active", error_code: "QUIET_HOURS" });

  await expectTwiml(inbound(c, "STOP"));
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "stop", lifted: false }]);
  expect((await consents(contactId)).filter((x) => x.status === "revoked")).toEqual([
    { purpose: "marketing", status: "revoked", source: "sms_stop", evidence: "Inbound opt-out" },
    { purpose: "transactional", status: "revoked", source: "sms_stop", evidence: "Inbound opt-out" },
  ]);
  // and the texts Do not disturb, as theirs (Task 28b)
  expect(ok(await admin.from("contact_dnd").select("channel, source").eq("contact_id", contactId), "read the switches")).toEqual([{ channel: "sms", source: "sms_stop" }]);
  // the open slot comes: the gate blocks (Do not disturb first, Task 28b), nothing goes
  ok(await admin.from("contacts").update({ timezone: openZone() }).eq("id", contactId).select("id"), "move the contact's clock");
  await due(workflowId);
  await tick();
  const run = await runOf(workflowId);
  expect(await blocked(run.id)).toEqual(["DND"]);
  expect(c.account.messages).toEqual([]); // nothing sent, no confirmation either (Twilio answered STOP)
  // the STOP itself is on the contact's timeline, with no event for workflows
  expect(await messages(c.clientId)).toEqual([{ contact_id: contactId, direction: "in", status: "received", provider: "twilio", provider_id: expect.stringMatching(/^SM/), purpose: null, body: "STOP" }]);
  await expectTimelineLines(c.clientId, 1); // staff see the opt-out as it came (Task 102)
  expect(fx.automationEvents({ id: c.clientId }, "message.replied")).toBe(0);
});

test("a plain-language opt-out is honoured and confirmed once", async () => {
  const c = await textingClient("Inbound phrase");
  const contactId = await contact(c.clientId);
  await consent(c.clientId, contactId);
  await expectTwiml(inbound(c, "Please stop texting me."));
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "opt_out_phrase", lifted: false }]);
  expect((await consents(contactId)).filter((x) => x.status === "revoked").map((x) => x.purpose)).toEqual(["marketing", "transactional"]);
  expect(c.account.messages).toHaveLength(1);
  expect(c.account.messages[0]).toMatchObject({ to: PHONE, body: confirmation(c.name), messaging_service_sid: c.service });
  // the confirmation is on the timeline as a transactional text, tracked by Twilio's status callback
  const out = (await messages(c.clientId)).filter((m) => m.direction === "out");
  expect(out).toEqual([{ contact_id: contactId, direction: "out", status: "sent", provider: "twilio", provider_id: c.account.messages[0]!.sid, purpose: "transactional", body: confirmation(c.name) }]);
  // another opt-out from the same person: no second confirmation (CTIA 5.1.3: nothing after the one)
  await expectTwiml(inbound(c, "remove me"));
  await expectTwiml(inbound(c, "STOP"));
  expect(c.account.messages).toHaveLength(1);
  expect(fx.automationEvents({ id: c.clientId }, "message.replied")).toBe(0);
});

test("a keyword opt-out gets no second confirmation when Twilio replies itself", async () => {
  const c = await textingClient("Inbound keyword");
  await contact(c.clientId);
  // the default (EN119): Twilio's own free reply is the confirmation
  await expectTwiml(inbound(c, "Stop."));
  expect(c.account.messages).toEqual([]);
  // even with the setting on, a text Twilio marks as handled (OptOutType, Advanced Opt-Out) gets none from us
  ok(await admin.from("messaging_settings").update({ stop_confirmation: true }).eq("client_id", c.clientId).select("client_id"), "turn confirmations on");
  await expectTwiml(inbound(c, "START", { extra: { OptOutType: "START" } }));
  await expectTwiml(inbound(c, "arrêter", { extra: { OptOutType: "STOP" } }));
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "stop", lifted: false }]);
  expect(c.account.messages).toEqual([]);
  // with the setting on and no sign that Twilio answered (its keyword handling turned off by Twilio Support), we confirm once
  await expectTwiml(inbound(c, "START"));
  await expectTwiml(inbound(c, "QUIT"));
  expect(c.account.messages.map((m) => m.body)).toEqual([confirmation(c.name)]);
});

test("21610 on a send suppresses the number", async () => {
  const c = await textingClient("Inbound 21610");
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, flow([text]));
  const contactId = await contact(c.clientId);
  await consent(c.clientId, contactId);
  twilio.failSend = [{ status: 400, body: { code: 21610, message: "Attempt to send to unsubscribed recipient", status: 400 } }];
  await tick();
  expect(ok(await admin.from("step_runs").select("status, error_code").eq("enrollment_id", (await runOf(workflowId)).id).single(), "read the step")).toEqual({
    status: "failed",
    error_code: "TWILIO_21610",
  });
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "21610", lifted: false }]);
  expect((await consents(contactId)).filter((x) => x.status === "revoked").map((x) => [x.purpose, x.source])).toEqual([
    ["marketing", "carrier_opt_out"],
    ["transactional", "carrier_opt_out"],
  ]);
});

// Task R6d-3c (C241): the new texter's contact is a lead in the one import that makes it (its row's `lead`), so no write after the import can
// fail and leave it an import, which Twilio's retry would then find by its number and never mark (here every change of imported_at fails)
test("a new texter's contact is a lead from the one import, with no write after it", async () => {
  const c = await textingClient("Inbound lead");
  const fn = `test_lead_fail_${c.clientId}`;
  trackTestTrigger(fn, "contacts");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '40001'; end $f$`);
  superuserExec(`create trigger ${fn} before update of imported_at on public.contacts for each row when (new.client_id = ${c.clientId}) execute function public.${fn}()`);
  const from = "+13125550178";
  await expectTwiml(inbound(c, "Hi there", { from, messageSid: sid("SM") }));
  expect(ok(await admin.from("contacts").select("phone, source, imported_at").eq("client_id", c.clientId), "read contacts")).toEqual([
    { phone: from, source: "Text message", imported_at: null },
  ]);
});

test("a text from an unknown number creates a contact and a reply event", async () => {
  const c = await textingClient("Inbound new");
  const from = "+13125550177";
  const messageSid = sid("SM");
  await expectTwiml(inbound(c, "Hi, do you do roofs?", { from, messageSid }));
  const made = ok(await admin.from("contacts").select("id, phone, source, imported_at").eq("client_id", c.clientId), "read contacts");
  expect(made).toEqual([{ id: expect.any(Number), phone: from, source: "Text message", imported_at: null }]); // a new lead
  expect(await messages(c.clientId)).toEqual([
    { contact_id: made[0]!.id, direction: "in", status: "received", provider: "twilio", provider_id: messageSid, purpose: null, body: "Hi, do you do roofs?" },
  ]);
  expect(fx.automationEventRows({ id: c.clientId }).filter((e) => e.kind === "message.replied")).toEqual([
    { kind: "message.replied", source: "twilio", external_id: messageSid, payload: { match: { channel: "sms" } } },
  ]);
  await expectTimelineLines(c.clientId, 1); // the reply is on the new lead's timeline (Task 102)
  expect(await consents(made[0]!.id)).toEqual([]); // texting a business grants nothing
  expect(c.account.messages).toEqual([]);
});

test("a reply ends runs set to stop on reply", async () => {
  const c = await textingClient("Inbound reply");
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, flow([pause], { stop_on_reply: true }));
  const contactId = await contact(c.clientId);
  await tick();
  expect((await runOf(workflowId)).status).toBe("active");
  await expectTwiml(inbound(c, "Yes please, see you Tuesday"));
  await tick();
  expect(await runOf(workflowId)).toMatchObject({ status: "exited", error_code: "REPLIED" });
  expect((await messages(c.clientId)).map((m) => m.contact_id)).toEqual([contactId]); // the contact that has the number
});

test("START lifts the suppression and records a new grant", async () => {
  const c = await textingClient("Inbound START");
  const contactId = await contact(c.clientId);
  await consent(c.clientId, contactId);
  // YES with nothing to lift is an ordinary reply and grants nothing (EN120)
  await expectTwiml(inbound(c, "YES"));
  expect(fx.automationEvents({ id: c.clientId }, "message.replied")).toBe(1);
  await expectTwiml(inbound(c, "STOP"));
  await expectTwiml(inbound(c, "start"));
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "stop", lifted: true }]);
  expect((await consents(contactId)).map((x) => [x.purpose, x.status, x.source])).toEqual([
    ["transactional", "granted", "form"],
    ["marketing", "revoked", "sms_stop"],
    ["transactional", "revoked", "sms_stop"],
    ["transactional", "granted", "sms_start"], // only the kind the person had agreed to
  ]);
  expect(fx.automationEvents({ id: c.clientId }, "message.replied")).toBe(1);
  // texts go again
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, { ...flow([text]), triggers: [{ id: "t_gotag001", kind: "contact.tag_added", params: { tag: "go" } }] });
  ok(await admin.from("contacts").update({ tags: ["go"] }).eq("id", contactId).select("id"), "start the workflow");
  await tick();
  await tick();
  expect((await runOf(workflowId)).status).toBe("completed");
  expect(c.account.messages.map((m) => m.body)).toEqual([expect.stringContaining("Your visit is confirmed.")]);
});

test("a new form opt-in does not lift a STOP until counsel confirms", async () => {
  const c = await textingClient("Inbound form after STOP");
  await expectTwiml(inbound(c, "STOP")); // from a number the client does not know yet
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, flow([text]));
  // then a form lead with that number and SMS consent evidence (what webhook_delivery records)
  const contactId = await contact(c.clientId);
  await consent(c.clientId, contactId, "transactional", "webhook:Website form");
  await tick();
  expect(await blocked((await runOf(workflowId)).id)).toEqual(["OPTED_OUT"]);
  expect(c.account.messages).toEqual([]);
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "stop", lifted: false }]);
});

test("the same inbound message twice is handled once", async () => {
  const c = await textingClient("Inbound twice");
  await contact(c.clientId);
  const reply = sid("SM");
  await expectTwiml(inbound(c, "Is Tuesday ok?", { messageSid: reply }));
  await expectTwiml(inbound(c, "Is Tuesday ok?", { messageSid: reply }));
  const optOut = sid("SM");
  await expectTwiml(inbound(c, "please stop texting", { messageSid: optOut }));
  await expectTwiml(inbound(c, "please stop texting", { messageSid: optOut }));
  expect((await messages(c.clientId)).map((m) => m.direction)).toEqual(["in", "in", "out"]);
  await expectTimelineLines(c.clientId, 2); // one line a text, none for a repeat or the confirmation (Task 102)
  expect(fx.automationEvents({ id: c.clientId }, "message.replied")).toBe(1);
  expect(c.account.messages).toHaveLength(1); // one confirmation
});

test("a bad signature is refused", async () => {
  const c = await textingClient("Inbound bad signature");
  expect((await inbound(c, "STOP", { token: "0".repeat(32) })).status).toBe(403);
  expect((await inbound(c, "STOP", { token: null })).status).toBe(403);
  // an AccountSid that is not the client's account: the answer of a service no client owns (Ruling EN236), nothing written
  await expectTwiml(inbound(c, "STOP", { extra: { AccountSid: `AC${"1".repeat(32)}` } }));
  expect(await messages(c.clientId)).toEqual([]);
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toEqual([]);
  // Task 89 (review I2): only the signed refusal counts; the unsigned post and the other AccountSid do not
  expect(await webhookFailures("twilio", String(c.clientId), 1)).toBe(1);
});

test("a text signed with another client's token is refused", async () => {
  const c = await textingClient("Inbound victim");
  const other = await textingClient("Inbound other");
  expect((await inbound(c, "STOP", { token: other.account.token })).status).toBe(403);
  await expectTwiml(inbound(c, "STOP", { token: other.account.token, extra: { AccountSid: other.account.sid } })); // EN236: as no client's
  expect(await messages(c.clientId)).toEqual([]);
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([]);
});

test("a text for a Messaging Service no client owns is ignored", async () => {
  const c = await textingClient("Inbound not ours");
  await expectTwiml(inbound(c, "STOP", { extra: { MessagingServiceSid: `MG${"0".repeat(32)}` } }));
  // F2-O fix round 1 (review m7a): a text naming no service is found by the number it was sent to (twilio-numbers-f2-o.test.ts); one
  // to a number no client holds is someone else's
  await expectTwiml(inbound(c, "STOP", { drop: ["MessagingServiceSid"], extra: { To: "+13125550399" } }));
  // a body larger than any text Twilio sends is not read
  await expectTwiml(inbound(c, "x".repeat(70_000)));
  expect(await messages(c.clientId)).toEqual([]);
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([]);
});

test("a client in Deleted records an opt-out and nothing else", async () => {
  const c = await textingClient("Inbound deleted");
  const contactId = await contact(c.clientId);
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", c.clientId).select("id"), "delete the client");
  await expectTwiml(inbound(c, "Hello?"));
  await expectTwiml(inbound(c, "stop texting me", { from: "+13125550188" }));
  await expectTwiml(inbound(c, "STOP"));
  expect(fx.suppressions(c.clientId, "+13125550188")).toEqual([{ source: "opt_out_phrase", lifted: false }]);
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "stop", lifted: false }]);
  // the opt-out is on the contact's record too (EN109; review M6)
  expect((await consents(contactId)).map((x) => [x.purpose, x.status, x.source])).toEqual([
    ["marketing", "revoked", "sms_stop"],
    ["transactional", "revoked", "sms_stop"],
  ]);
  expect(await messages(c.clientId)).toEqual([]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toEqual([{ id: contactId }]);
  expect(fx.automationEvents({ id: c.clientId }, "message.replied")).toBe(0);
  expect(c.account.messages).toEqual([]); // no confirmation: nothing goes out for a Deleted client
});

// Task 92 (no oracle): a service whose client has no Twilio account or no saved token, and one of a client in Deleted, answer what a
// service no client owns gets (an empty TwiML 200), whatever the post holds (no signature, a wrong one, another AccountSid), and count
// nothing, and the "app" streak is not cleared (R2-1). A client in Deleted still records a signed opt-out (the test above).
test("one answer for a service with no Twilio account or token, or of a client in Deleted", async () => {
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  superuserExec("insert into private.webhook_health (provider, account, failures_in_row) values ('twilio', 'app', 1)");
  const noAccount = await textingClient("Inbound one answer no account");
  ok(await admin.from("messaging_settings").update({ twilio_account_sid: null }).eq("client_id", noAccount.clientId).select("client_id"), "drop the account");
  const noToken = await textingClient("Inbound one answer no token");
  superuserExec(`delete from vault.secrets where name = 'conn_twilio_${noToken.clientId}'`);
  const gone = await textingClient("Inbound one answer deleted");
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.clientId).select("id"), "delete the client");
  for (const c of [noAccount, noToken, gone]) {
    await expectTwiml(inbound(c, "STOP", { token: null }));
    await expectTwiml(inbound(c, "STOP", { token: "0".repeat(32) }));
    await expectTwiml(inbound(c, "STOP", { extra: { AccountSid: `AC${"1".repeat(32)}` } }));
    expect(await webhookFailures("twilio", String(c.clientId))).toBe(0);
    expect(fx.suppressions(c.clientId, PHONE)).toEqual([]);
    expect(await messages(c.clientId)).toEqual([]);
  }
  await expectTwiml(inbound(noAccount, "STOP"));
  await expectTwiml(inbound(noToken, "STOP"));
  expect(fx.suppressions(noAccount.clientId, PHONE)).toEqual([]);
  expect(fx.suppressions(noToken.clientId, PHONE)).toEqual([]);
  // review m5 (M19): none of these answers clears the "app" streak, the signed ones included
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await webhookFailures("twilio", "app")).toBe(1);
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
});

// Task 92 (C81): a text that fails the same way on every try (SQLSTATE class 22 or 23) answers the empty TwiML 200 with its code logged,
// and still counts under "app"
test("a text that fails the same way every time answers the empty TwiML with a logged code", async () => {
  const c = await textingClient("Inbound settled failure");
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  const fn = `test_inbound_fail_${c.clientId}`;
  trackTestTrigger(fn, "messages");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '23514'; end $f$`);
  superuserExec(`create trigger ${fn} before insert on public.messages for each row when (new.client_id = ${c.clientId}) execute function public.${fn}()`);
  try {
    await expectTwiml(inbound(c, "Is Tuesday ok?"));
    expect(JSON.stringify(logged)).toContain("DB_23514");
    expect(await webhookFailures("twilio", "app", 1)).toBe(1);
    expect(await messages(c.clientId)).toEqual([]);
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.messages`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  }
});

test("an opt-out from an unknown number makes a lead whose record shows the opt-out (review M2)", async () => {
  const c = await textingClient("Inbound new STOP");
  await expectTwiml(inbound(c, "STOP", { from: "+13125550199" }));
  const made = ok(await admin.from("contacts").select("id").eq("client_id", c.clientId).eq("phone", "+13125550199"), "read contacts");
  expect(made).toHaveLength(1);
  expect((await consents(made[0]!.id)).map((x) => [x.purpose, x.status, x.source])).toEqual([
    ["marketing", "revoked", "sms_stop"],
    ["transactional", "revoked", "sms_stop"],
  ]);
  expect(fx.suppressions(c.clientId, "+13125550199")).toEqual([{ source: "stop", lifted: false }]);
});

test("an opt-out from a number that does not read is honoured when it is E.164, and never claimed when it is not (review M3)", async () => {
  const c = await textingClient("Inbound odd number");
  // E.164 but not a number libphonenumber accepts: the raw number is suppressed
  await expectTwiml(inbound(c, "STOP", { from: "+99912345678" }));
  expect(fx.suppressions(c.clientId, "+99912345678")).toEqual([{ source: "stop", lifted: false }]);
  // a short code: nothing can be suppressed, and the log says so by code only
  await expectTwiml(inbound(c, "STOP", { from: "12345" }));
  expect(JSON.stringify(logged)).toContain("OPT_OUT_NO_NUMBER");
  // neither makes a contact without a number
  expect(ok(await admin.from("contacts").select("id").eq("client_id", c.clientId), "read contacts")).toEqual([]);
  expect((await messages(c.clientId)).map((m) => [m.contact_id, m.direction])).toEqual([
    [null, "in"],
    [null, "in"],
  ]);
});

test("a keyword spelt out letter by letter gets exactly one Trifecta confirmation (Twilio's matcher misses it)", async () => {
  const c = await textingClient("Inbound spelt out");
  await contact(c.clientId);
  await expectTwiml(inbound(c, "S.T.O.P"));
  expect(fx.suppressions(c.clientId, PHONE)).toEqual([{ source: "opt_out_phrase", lifted: false }]);
  await expectTwiml(inbound(c, "S.T.O.P"));
  expect(c.account.messages.map((m) => m.body)).toEqual([confirmation(c.name)]);
});
