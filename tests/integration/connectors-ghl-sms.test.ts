// Texting through the client's own GoHighLevel account, end to end against the local Supabase and the GHL mock (engine Task 70): turning it
// on (the read check, the switch, the client's texts through GoHighLevel), the owner's A2P confirmation (gate 5), "Send text" from the engine
// with no sender handed in (the client's own, as production), the contact's GoHighLevel id, GoHighLevel's do-not-disturb (EN133), a lost
// answer, a refused key, and replies and STOP read by the poll (EN131). Nothing reaches GoHighLevel: GHL_BASE_URL points at the mock for
// the whole file. The actions run as the signed-in member (createServerSupabase is that member's client here).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { confirmGhlA2p, disableGhlTexting, enableGhlTexting, saveSendingRules } from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { ghlSmsInboundPoll } from "@/lib/connectors/ghl-sms/inbound";
import { scopedDb } from "@/lib/sync/scoped-db";
import { GHL_MOCK_URL, type MockGhl, startMockGhl } from "../e2e/mock-ghl";
import { Fixture, localAdmin, type Member, ok, type TestClient } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const PHONE = "+12125550166";
const TEXT = "Your visit is confirmed.";
let fx: Fixture;
let owner: Member;
let staff: Member;
let ghl: MockGhl;
let logged: unknown[][] = [];
const tokens: string[] = [];

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const openZone = () => {
  const zone = ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
};

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};

// A client with its core GHL connection (token in Vault, Fixture.client), not texting through GoHighLevel yet.
async function ghlClient(label: string, pack: string | null = null): Promise<TestClient> {
  const client = await fx.client(`${label.replaceAll(" ", "-")}-${randomUUID().slice(0, 6)}`);
  tokens.push(client.token);
  if (pack) ok(await admin.from("clients").update({ pack_key: pack }).eq("id", client.id).select("id"), "set the pack");
  return client;
}
// ...texting through it, its own campaign confirmed by the owner.
async function textingClient(label: string): Promise<TestClient> {
  const client = await ghlClient(label);
  expect(await as(owner, () => enableGhlTexting({ client_id: client.id }))).toEqual({ ok: true, data: { client_id: client.id } });
  expect(await as(owner, () => confirmGhlA2p({ client_id: client.id, approved: true }))).toEqual({ ok: true, data: { approved: true } });
  return client;
}

const flow = (nodes: WorkflowNode[], settings: Partial<WorkflowDefinition["settings"]> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false, ...settings },
  goals: [],
  nodes,
});
const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: TEXT }, purpose: "transactional" };
const pause: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };

async function contact(clientId: number, values: { email?: string } = {}): Promise<number> {
  const id = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: PHONE, timezone: openZone(), ...values }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: id, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  return id;
}
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, node_id, wait").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const messagesOf = async (clientId: number) =>
  ok(await admin.from("messages").select("channel, direction, status, provider, provider_id, error_code").eq("client_id", clientId).order("id"), "read the messages");
const textingOf = async (clientId: number) =>
  (await admin.from("connections").select("status, account_ref, last_error_code, vault_secret_name, poll_cursor").eq("client_id", clientId).eq("provider", "ghl").maybeSingle()).data;
const settingsOf = async (clientId: number) => (await admin.from("messaging_settings").select("sms_provider, a2p_status, a2p_provider").eq("client_id", clientId).maybeSingle()).data;
const pollNow = async (clientId: number) =>
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).eq("provider", "ghl").select("id"), "make the poll due");
const sendCalls = () => ghl.calls.filter((c) => c.method === "POST" && c.path === "/conversations/messages");
const inbound = (body: string, id = `in-${randomUUID().slice(0, 8)}`, at = new Date()) =>
  ghl.texts.push({ id, contactId: "unknown", body, direction: "inbound", dateAdded: at.toISOString(), from: PHONE, to: "+13125550100" });
const cursorFrom = async (clientId: number, at: Date) =>
  ok(await admin.from("connections").update({ poll_cursor: at.toISOString() }).eq("client_id", clientId).eq("provider", "ghl").select("id"), "move the cursor");
const pollError = async (clientId: number) => (await textingOf(clientId))?.last_error_code;

beforeAll(async () => {
  ghl = await startMockGhl();
  vi.stubEnv("GHL_BASE_URL", GHL_MOCK_URL);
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
  ghl.fail.length = 0;
  ghl.calls.length = 0;
  ghl.hits.length = 0;
  ghl.texts.length = 0;
  ghl.sent.length = 0;
  ghl.contacts.clear();
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line carries the token, the phone or the text (codes and ids only)
  const lines = JSON.stringify(logged);
  for (const token of tokens) expect(lines).not.toContain(token);
  expect(lines).not.toContain(PHONE);
  expect(lines).not.toContain(TEXT);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await ghl.close();
  vi.unstubAllEnvs();
});

test("a client set to GHL sends the text through GHL and nothing through Twilio", async () => {
  const c = await textingClient("GHL send");
  const { workflowId } = await publishWorkflow(fx, c, flow([text]));
  await contact(c.id);
  await tick();
  expect(ghl.sent).toEqual([{ messageId: expect.any(String), contactId: expect.any(String), message: expect.stringContaining(TEXT), toNumber: PHONE }]);
  expect(await messagesOf(c.id)).toEqual([{ channel: "sms", direction: "out", status: "sent", provider: "ghl", provider_id: ghl.sent[0]!.messageId, error_code: null }]);
  expect((await runOf(workflowId)).status).toBe("completed");
  // every call carried the client's own token and the location; the body is the v3 shape (EN132)
  expect(ghl.hits.every((h) => h.authorization === `Bearer ${c.token}`)).toBe(true);
  expect(sendCalls()[0]!.body).toEqual({ type: "SMS", contactId: ghl.sent[0]!.contactId, message: expect.any(String), status: "pending", toNumber: PHONE });
  // the switch: the location as its account, no secret of its own; the requests count against the client's daily GHL budget
  expect(await textingOf(c.id)).toMatchObject({ status: "connected", account_ref: c.locationId, vault_secret_name: null });
  expect((await fx.connectionRow(c)).requests_today).toBeGreaterThan(0);
  const audit = ok(await admin.from("audit_log").select("action, actor_user_id, after").eq("client_id", c.id).eq("action", "connection.connected"), "read the audit");
  expect(audit).toEqual([{ action: "connection.connected", actor_user_id: owner.id, after: { provider: "ghl" } }]);
});

test("turning on GHL texting opens no text until this client's own GHL campaign is confirmed", async () => {
  const c = await ghlClient("GHL A2P");
  // Trifecta's own (or an earlier Twilio) approval never covers it
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, a2p_status: "approved", a2p_provider: "twilio" }).select("client_id"), "a Twilio approval");
  expect(await as(staff, () => enableGhlTexting({ client_id: c.id }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => enableGhlTexting({ client_id: c.id }))).toEqual({ ok: true, data: { client_id: c.id } });
  expect(await settingsOf(c.id)).toEqual({ sms_provider: "ghl", a2p_status: "approved", a2p_provider: "twilio" });
  const { workflowId } = await publishWorkflow(fx, c, flow([text]));
  await contact(c.id);
  await tick();
  expect(ghl.sent).toEqual([]);
  expect(await messagesOf(c.id)).toEqual([]);
  const history = ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", (await runOf(workflowId)).id), "read the history");
  expect(history.map((h) => h.reason_code)).toContain("A2P_NOT_APPROVED");

  expect(await as(staff, () => confirmGhlA2p({ client_id: c.id, approved: true }))).toMatchObject({ ok: false });
  expect(await as(owner, () => confirmGhlA2p({ client_id: c.id, approved: true }))).toEqual({ ok: true, data: { approved: true } });
  expect(await settingsOf(c.id)).toEqual({ sms_provider: "ghl", a2p_status: "approved", a2p_provider: "ghl" });
  ok(await admin.from("contacts").insert({ client_id: c.id, first_name: "Bo", phone: "+12125550177", timezone: openZone() }).select("id"), "a second contact");
  ok(await admin.from("consents").insert({ client_id: c.id, contact_id: (await admin.from("contacts").select("id").eq("client_id", c.id).eq("first_name", "Bo").single()).data!.id, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"), "consent");
  await tick();
  expect(ghl.sent.map((s) => s.toNumber)).toEqual(["+12125550177"]);
});

test("a contact with no GHL id is upserted once, mapped, then texted", async () => {
  const c = await textingClient("GHL map");
  const tagged = { ...flow([text]), triggers: [{ id: "t_tag00001", kind: "contact.tag_added", params: { tag: "again" } }] };
  await publishWorkflow(fx, c, flow([text]));
  await publishWorkflow(fx, c, tagged);
  const contactId = await contact(c.id);
  await tick();
  const upserts = ghl.calls.filter((call) => call.path === "/contacts/upsert");
  expect(upserts).toHaveLength(1);
  expect(upserts[0]!.body).toEqual({ phone: PHONE, firstName: "Ana", locationId: c.locationId }); // never a do-not-disturb field
  const map = ok(await admin.from("sync_map").select("record_type, local_id, ghl_id").eq("client_id", c.id), "read the map");
  expect(map).toEqual([{ record_type: "contact", local_id: contactId, ghl_id: ghl.sent[0]!.contactId }]);
  ok(await admin.from("contacts").update({ tags: ["again"] }).eq("id", contactId).select("id"), "start the second workflow");
  await tick();
  expect(ghl.sent).toHaveLength(2);
  expect(ghl.calls.filter((call) => call.path === "/contacts/upsert")).toHaveLength(1); // the map is used
  expect(new Set(ghl.sent.map((s) => s.contactId)).size).toBe(1);
});

test("a contact on SMS DND in GHL is not texted, gets GoHighLevel's switch, and the step falls back to email", async () => {
  const c = await textingClient("GHL DND");
  ok(await admin.from("messaging_settings").update({ email_provider: "gmail" }).eq("client_id", c.id).select("client_id"), "set the email provider");
  ghl.contacts.set("gc-dnd", { id: "gc-dnd", phone: PHONE, tags: [], dndSettings: { SMS: { status: "permanent" } } });
  const fallback = { ...text, params: { body: TEXT, email_fallback: { subject: "Your visit", body: "Hi {{contact.first_name}}, your visit is confirmed." } } };
  const { workflowId } = await publishWorkflow(fx, c, flow([fallback]));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  await tick({ providers: { email: mail.sender } });
  expect(ghl.sent).toEqual([]);
  expect(mail.sent).toEqual([{ to: "ana@example.test", subject: "Your visit", body: "Hi Ana, your visit is confirmed." }]);
  expect((await runOf(workflowId)).status).toBe("completed");
  expect((await messagesOf(c.id)).map((m) => [m.channel, m.status, m.error_code])).toEqual([
    ["sms", "failed", "GHL_DND"],
    ["email", "sent", null],
  ]);
  // the switch is GoHighLevel's; no opt-out is recorded (EN133: GHL also sets do-not-disturb after delivery errors)
  expect(ok(await admin.from("contact_dnd").select("channel, source").eq("contact_id", contactId), "read the switches")).toEqual([{ channel: "sms", source: "ghl" }]);
  expect(fx.suppressions(c.id, PHONE)).toEqual([]);
  expect(ok(await admin.from("consents").select("status").eq("contact_id", contactId).eq("status", "revoked"), "read the consents")).toEqual([]);
});

test("a lost send outcome is unknown and never re-sent", async () => {
  const c = await textingClient("GHL lost");
  const { workflowId } = await publishWorkflow(fx, c, flow([text, pause]));
  await contact(c.id);
  ghl.fail.push({ match: /^POST \/conversations\/messages$/, status: "drop" });
  await tick();
  await tick();
  expect(sendCalls()).toHaveLength(1);
  const step = ok(await admin.from("step_runs").select("status, error_code").eq("enrollment_id", (await runOf(workflowId)).id).order("id").limit(1).single(), "read the step");
  expect(step).toEqual({ status: "unknown", error_code: "GHL_TIMEOUT" });
  expect((await runOf(workflowId)).node_id).toBe("n_wait0001"); // the run goes on
});

test("a read that fails before the send is tried again later, never an unknown outcome", async () => {
  const c = await textingClient("GHL read lost");
  const { workflowId } = await publishWorkflow(fx, c, flow([text]));
  await contact(c.id);
  // a read is tried 4 times by the client (3 retries): GoHighLevel answers 503 to every one
  for (let i = 0; i < 4; i++) ghl.fail.push({ match: /^GET \/contacts\/[^/]+$/, status: 503 });
  await tick({ random: () => 0.999 }); // the ladder's first wait is then about a minute, past this tick
  expect(sendCalls()).toHaveLength(0);
  expect(await runOf(workflowId)).toMatchObject({ status: "active", error_code: "TRANSIENT", node_id: "n_text0001" });
  expect((await messagesOf(c.id)).map((m) => [m.status, m.error_code])).toEqual([["failed", "TRANSIENT"]]); // freed: the next try makes a new one
  expect(ok(await admin.from("step_runs").select("id").eq("enrollment_id", (await runOf(workflowId)).id), "read the steps")).toEqual([]);
});

test("a 401 marks GHL texting invalid and holds the step; turning it on again resumes it", async () => {
  const c = await textingClient("GHL 401");
  const { workflowId } = await publishWorkflow(fx, c, flow([text]));
  await contact(c.id);
  ghl.fail.push({ match: /^POST \/conversations\/messages$/, status: 401, body: { message: "The token is not authorized for this scope" } });
  await tick();
  expect(await textingOf(c.id)).toMatchObject({ status: "invalid", last_error_code: "GHL_HTTP_401" });
  expect(await runOf(workflowId)).toMatchObject({ status: "active", error_code: "CONNECTION_INVALID", wait: { provider: "ghl" } });
  expect(ghl.sent).toEqual([]);
  // the core sync connection is not touched
  expect((await fx.connectionRow(c)).status).toBe("connected");
  expect(await as(owner, () => enableGhlTexting({ client_id: c.id }))).toEqual({ ok: true, data: { client_id: c.id } });
  await tick();
  expect(ghl.sent).toHaveLength(1);
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("an inbound STOP read by the GHL poll suppresses the number and blocks the queued text", async () => {
  const c = await textingClient("GHL STOP");
  await publishWorkflow(fx, c, flow([text]));
  const contactId = await contact(c.id);
  inbound("STOP");
  await pollNow(c.id);
  await tick(); // the run starts, the poll reads the STOP, then the run's text meets the gate
  expect(fx.suppressions(c.id, PHONE)).toEqual([{ source: "stop", lifted: false }]);
  expect(ghl.sent).toEqual([]);
  expect(ok(await admin.from("contact_dnd").select("source").eq("contact_id", contactId), "read the switch")).toEqual([{ source: "sms_stop" }]);
  const stored = await messagesOf(c.id);
  expect(stored).toEqual([{ channel: "sms", direction: "in", status: "received", provider: "ghl", provider_id: ghl.texts[0]!.id, error_code: null }]);
  // the poll keeps where it got to; read again, the same text is a duplicate
  const cursor = (await textingOf(c.id))!.poll_cursor!;
  expect(Date.parse(cursor)).toBe(Date.parse(ghl.texts[0]!.dateAdded));
  await pollNow(c.id);
  await tick();
  expect((await messagesOf(c.id)).filter((m) => m.direction === "in")).toHaveLength(1);
  // Task 102: the STOP is one line on the contact's timeline, as an outbound text's ({"message_id": n}); the second read adds none
  const [stop] = ok(await admin.from("messages").select("id").eq("client_id", c.id).eq("direction", "in"), "read the text");
  expect(ok(await admin.from("activities").select("contact_id, type, body").eq("client_id", c.id), "read the timeline")).toEqual([
    { contact_id: contactId, type: "sms", body: { message_id: stop!.id } },
  ]);
});

test("a reply read by the GHL poll ends a run set to stop on reply", async () => {
  const c = await textingClient("GHL reply");
  const { workflowId } = await publishWorkflow(fx, c, flow([pause], { stop_on_reply: true }));
  await contact(c.id);
  await tick();
  expect((await runOf(workflowId)).status).toBe("active");
  ghl.texts.push({ id: "out-1", contactId: "x", body: "an outbound text", direction: "outbound", dateAdded: new Date().toISOString(), from: "+13125550100", to: PHONE });
  inbound("Yes please, see you Tuesday");
  await pollNow(c.id);
  await tick();
  expect(await runOf(workflowId)).toMatchObject({ status: "exited", error_code: "REPLIED" });
  expect((await messagesOf(c.id)).map((m) => m.direction)).toEqual(["in"]); // outbound texts in the export are not replies
});

test("the poll reads every page up to its bound and goes on from where it stopped", async () => {
  const c = await textingClient("GHL pages");
  const start = Date.now();
  for (let i = 0; i < 1_005; i++) {
    ghl.texts.push({ id: `p-${i}`, contactId: "x", body: `note ${i}`, direction: "inbound", dateAdded: new Date(start + i).toISOString(), from: PHONE, to: "+13125550100" });
  }
  await pollNow(c.id);
  // C346: a tick's polls stop about 24 s in (its 35 s budget less the after-loop share), and under CPU load a page of 100 texts takes 3-4
  // s, so the deadline, not the bound, stopped this poll at 6 or 9 pages. A budget past this test's own timeout leaves only the bound.
  await tick({ budgetMs: 180_000 });
  const stored = async () => (await admin.from("messages").select("id", { count: "exact", head: true }).eq("client_id", c.id)).count;
  expect(await stored()).toBe(1_000); // 10 pages of 100
  await pollNow(c.id);
  await tick();
  expect(await stored()).toBe(1_005);
  // fix round 2: the next poll's 2-minute overlap re-reads the burst's first 1,000 and cannot move; it drops the overlap once (a "more"
  // cursor at the same time), never fails, and the poll after it reads the text newer than the burst
  const last = new Date(start + 1_004).toISOString();
  inbound("a reply after the burst", "after-burst", new Date(start + 5_000));
  await pollNow(c.id);
  await tick();
  expect(await textingOf(c.id)).toMatchObject({ last_error_code: null, poll_cursor: JSON.stringify({ at: last, more: true }) });
  await pollNow(c.id);
  await tick();
  expect(await stored()).toBe(1_006);
  expect((await textingOf(c.id))?.last_error_code).toBeNull();
}, 180_000);

test("a key that may not read messages is refused and nothing is written", async () => {
  const c = await ghlClient("GHL refused");
  ghl.fail.push({ match: /^GET \/conversations\/messages\/export$/, status: 401, body: { message: "scope" } });
  expect(await as(owner, () => enableGhlTexting({ client_id: c.id }))).toEqual({
    ok: false,
    error: "GoHighLevel did not let this key read messages. Add the Conversations permissions (send and read) to the GoHighLevel key, then press Turn on again.",
  });
  expect(await textingOf(c.id)).toBeNull();
  expect(await settingsOf(c.id)).toBeNull();
  // and a client with no GHL connection is told where to connect it
  const bare = await fx.client(`GHL-none-${randomUUID().slice(0, 6)}`, { connect: false });
  expect(await as(owner, () => enableGhlTexting({ client_id: bare.id }))).toEqual({ ok: false, error: "Connect GoHighLevel first, in Settings → GoHighLevel." });
});

test("turning GHL texting off leaves the GHL sync token in Vault", async () => {
  const c = await textingClient("GHL off");
  expect(await as(owner, () => disableGhlTexting({ client_id: c.id }))).toEqual({
    ok: true,
    data: { message: "GoHighLevel texting is off. The GoHighLevel connection in Settings → GoHighLevel stays as it is." },
  });
  expect(await textingOf(c.id)).toBeNull();
  expect((await admin.rpc("ghl_token_read", { p_client_id: c.id })).data).toBe(c.token);
  expect((await fx.connectionRow(c)).status).toBe("connected");
  const audit = ok(await admin.from("audit_log").select("action, after").eq("client_id", c.id).eq("action", "connection.disconnected"), "read the audit");
  expect(audit).toEqual([{ action: "connection.disconnected", after: { provider: "ghl" } }]);
});

// Ruling EN962 (F2-N): a funding account may text through Twilio or GoHighLevel; credit repair through GoHighLevel only
test("a credit-repair client's Text through offers GoHighLevel only; a funding client's Twilio too", async () => {
  const c = await ghlClient("GHL credit", "credit-repair");
  const rules = { client_id: c.id, quiet_start: "09:00", quiet_end: "20:00", sunday_start: "12:00", marketing_sms_per_day: 3, sms_per_day: 5, hold_all: false, held_workflow_ids: [] };
  expect(await as(owner, () => saveSendingRules({ ...rules, sms_provider: "twilio" }))).toEqual({
    ok: false,
    error: expect.any(String),
    fieldErrors: { sms_provider: "This client texts through GoHighLevel only." },
  });
  expect(await as(owner, () => saveSendingRules({ ...rules, sms_provider: "ghl" }))).toEqual({ ok: true, data: { client_id: c.id } });
  expect((await settingsOf(c.id))?.sms_provider).toBe("ghl");
  const f = await ghlClient("GHL funding", "funding");
  for (const provider of ["twilio", "ghl"]) {
    expect(await as(owner, () => saveSendingRules({ ...rules, client_id: f.id, sms_provider: provider })), provider).toEqual({ ok: true, data: { client_id: f.id } });
    expect((await settingsOf(f.id))?.sms_provider).toBe(provider);
  }
});

// ---------------------------------------------------------------- fix round 1 (review I1, M3, M5)

test("an opt-out the poll reads more than 5 minutes after it came records the suppression and sends nothing (review I1)", async () => {
  const c = await textingClient("GHL late opt-out");
  await cursorFrom(c.id, new Date(Date.now() - 30 * 60_000)); // the poll catches up on half an hour
  inbound("please stop texting me", "late-1", new Date(Date.now() - 6 * 60_000));
  await pollNow(c.id);
  await tick();
  expect(fx.suppressions(c.id, PHONE)).toEqual([{ source: "opt_out_phrase", lifted: false }]);
  expect(ghl.sent).toEqual([]); // no confirmation hours or days late
  expect(JSON.stringify(logged)).toContain("CONFIRM_TOO_LATE");
});

test("a fresh opt-out read by the poll still gets exactly one confirmation (review I1)", async () => {
  const c = await textingClient("GHL fresh opt-out");
  inbound("please stop texting me", "fresh-1");
  await pollNow(c.id);
  await tick();
  expect(fx.suppressions(c.id, PHONE)).toEqual([{ source: "opt_out_phrase", lifted: false }]);
  expect(ghl.sent).toHaveLength(1);
  expect(ghl.sent[0]!.message).toContain("you will not get any more texts from us");
});

test("a page with no readable time fails the poll and keeps its cursor (review M3)", async () => {
  const c = await textingClient("GHL no time");
  const before = (await textingOf(c.id))!.poll_cursor;
  ghl.fail.push({ match: /^GET \/conversations\/messages\/export$/, status: 200, body: { messages: [{ id: "bad-1", direction: "outbound", body: "hi" }], nextCursor: null, total: 1 } });
  await pollNow(c.id);
  await tick();
  expect(await pollError(c.id)).toBe("GHL_ANSWER_INVALID");
  expect((await textingOf(c.id))!.poll_cursor).toBe(before);
});

test("a poll that stopped at its bound and reads the same time again fails instead of looping (review M3)", async () => {
  const c = await textingClient("GHL stuck");
  const at = new Date().toISOString();
  for (let i = 0; i < 1_005; i++) ghl.texts.push({ id: `s-${i}`, contactId: "x", body: `note ${i}`, direction: "outbound", dateAdded: at, from: "+13125550100", to: PHONE });
  await pollNow(c.id);
  await tick();
  expect(JSON.parse((await textingOf(c.id))!.poll_cursor!)).toEqual({ at, more: true });
  await pollNow(c.id);
  await tick();
  expect(await pollError(c.id)).toBe("GHL_ANSWER_INVALID");
  expect(JSON.parse((await textingOf(c.id))!.poll_cursor!)).toEqual({ at, more: true }); // kept
}, 120_000);

test("a poll with no time left reads nothing and returns its cursor unchanged (review M3)", async () => {
  const c = await textingClient("GHL no time left");
  await cursorFrom(c.id, new Date(Date.now() - 60_000));
  const connection = ok(await admin.from("connections").select("*").eq("client_id", c.id).eq("provider", "ghl").single(), "read the connection");
  inbound("hello");
  ghl.calls.length = 0; // Turn on's own read check
  const result = await ghlSmsInboundPoll.run({ db: scopedDb(admin, c.id), connection, now: Date.now(), providers: {}, deadline: Date.now(), clientName: async () => "Biz" });
  expect(result).toEqual({ cursor: connection.poll_cursor });
  expect(ghl.calls.filter((call) => call.path.startsWith("/conversations/messages/export"))).toEqual([]);
});

test("confirming the campaign checks the member before the database is asked (review M5)", async () => {
  expect(await as(owner, () => confirmGhlA2p({ client_id: 2_000_000_000, approved: true }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  const c = await ghlClient("GHL confirm staff");
  expect(await as(staff, () => confirmGhlA2p({ client_id: c.id, approved: true }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
});
