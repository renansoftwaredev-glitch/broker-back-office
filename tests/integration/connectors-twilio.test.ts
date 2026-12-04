// Texting through the client's own Twilio account, end to end against the local Supabase and a mock of Twilio (engine Task 27): Connect
// (two values and one button, the Auth Token to Vault, one Messaging Service per client), the account's numbers (tick and use, or find
// and buy with a price confirm), "Send text" from the engine with no sender handed in (the client's own, as production), signed status
// callbacks, the daily account check, Check again and Disconnect. Nothing reaches Twilio: TWILIO_BASE_URL points at the mock for the
// whole file. The actions run as the signed-in member (createServerSupabase is that member's client here).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
// Task 89 (re-review I2-a): one test makes the status route's database step fail after a good signature; every other test runs the real one
const failApply = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/connectors/twilio/sms", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/twilio/sms")>();
  return {
    ...real,
    applyTwilioStatus: async (...args: Parameters<typeof real.applyTwilioStatus>) => {
      if (failApply.on) throw new Error("the database step failed");
      return real.applyTwilioStatus(...args);
    },
  };
});

import { POST as statusRoute } from "@/app/api/hooks/twilio/status/route";
import {
  attachTwilioNumbers,
  buyTwilioNumber,
  checkTwilio,
  connectTwilio,
  disconnectProvider,
  findTwilioNumbers,
  listTwilioNumbers,
} from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import type { TablesInsert } from "@/lib/database.types";
import { queueClientMessage } from "@/lib/funding/templates";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger, webhookFailures } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
let fx: Fixture;
let owner: Member;
let staff: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

// A zone where the hour now is between `from` and `to`, from a list whose neighbours are at most 4 hours apart (demo.test.ts's helper).
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
function zoneWhere(from: number, to: number): string {
  const zone = ZONES.find((z) => hourIn(z) >= from && hourIn(z) <= to);
  if (!zone) throw new Error(`no zone is between ${from}:00 and ${to}:59 now`);
  return zone;
}
const openZone = () => zoneWhere(12, 18);
const nightZone = () => zoneWhere(0, 6);

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, ...values }).select("id").single(), "make a client").id;
}
const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const connect = (clientId: number, account: Pick<MockAccount, "sid" | "token">, member = owner) =>
  as(member, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }));
const settingsOf = async (clientId: number) =>
  (await admin.from("messaging_settings").select("twilio_account_sid, messaging_service_sid, a2p_status").eq("client_id", clientId).maybeSingle()).data;
const connectionOf = async (clientId: number) =>
  (await admin.from("connections").select("status, account_ref, last_error_code, vault_secret_name, next_poll_at").eq("client_id", clientId).eq("provider", "twilio").maybeSingle()).data;
async function vaultOf(clientId: number): Promise<string | null> {
  const { data, error } = await admin.rpc("connection_secret_read", { p_client_id: clientId, p_name: `conn_twilio_${clientId}` });
  if (error) throw new Error(`could not read Vault: ${error.code}`);
  return data;
}
const numbersOf = async (clientId: number) => ok(await admin.from("phone_numbers").select("e164, provider_ref, bought_in_app").eq("client_id", clientId).order("id"), "read the numbers");
const sends = (account: MockAccount) => twilio.requests.filter((r) => r.method === "POST" && r.account === account.sid && /\/Messages\.json$/.test(r.path));

// A client texting through its own connected Twilio account with one number on its service, A2P approved through Twilio.
async function textingClient(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<{ clientId: number; account: MockAccount }> {
  const clientId = await client(name, values);
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await connect(clientId, account)).toEqual({ ok: true, data: { client_id: clientId } });
  expect(await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).toEqual({ ok: true, data: { attached: [number.phone_number], elsewhere: [] } });
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("client_id"), "approve A2P");
  return { clientId, account };
}

const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Your visit is confirmed." }, purpose: "transactional" };

// A workflow that texts every new contact, then a contact (consented to texts) that starts it.
async function textContact(clientId: number, timezone = openZone(), phone = "+12125550166"): Promise<{ workflowId: number; contactId: number }> {
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, flow([text]));
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone, timezone }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  return { workflowId, contactId };
}
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, node_id, next_run_at, wait").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const messageOf = async (clientId: number) =>
  ok(await admin.from("messages").select("id, status, provider, provider_id, error_code, body").eq("client_id", clientId).order("id").limit(1).single(), "read the message");
const stepOf = async (workflowId: number) =>
  ok(await admin.from("step_runs").select("status, error_code").eq("enrollment_id", (await runOf(workflowId)).id).order("id").limit(1).single(), "read the step");
const due = async (workflowId: number) =>
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("workflow_id", workflowId).select("id"), "make the run due");

// Twilio's status callback for a message, signed with `token` over the address the app gave Twilio and every field sent.
function callback(messageId: number | string, fields: Record<string, string>, token: string | null, query = `m=${messageId}`, signedUrl?: string) {
  const url = `${APP}/api/hooks/twilio/status?${query}`;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, signedUrl ?? url, fields);
  return statusRoute(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }));
}
async function sentText(name: string) {
  const { clientId, account } = await textingClient(name);
  const { workflowId, contactId } = await textContact(clientId);
  await tick();
  const message = await messageOf(clientId);
  expect(message.status).toBe("sent");
  return { clientId, account, workflowId, contactId, message };
}
const fieldsFor = (account: MockAccount, providerId: string, status: string, extra: Record<string, string> = {}) => ({
  AccountSid: account.sid,
  MessageSid: providerId,
  SmsSid: providerId,
  MessageStatus: status,
  SmsStatus: status,
  To: "+12125550166",
  From: account.numbers[0]!.phone_number,
  ApiVersion: "2010-04-01",
  ...extra,
});

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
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
  twilio.failSend = [];
  twilio.failBuy = [];
  twilio.failService = [];
  twilio.pricingStatus = null;
  twilio.localPrice = "1.15";
  twilio.available = [{ phone_number: "+13125550142", friendly_name: "(312) 555-0142", address_requirements: "none" }];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  // no log line holds an Auth Token (carry 5): codes and ids only
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(text).not.toContain(account.token);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("connect refuses a trial or suspended Twilio account and stores nothing", async () => {
  const c = await client("Twilio refused");
  const trial = twilio.addAccount({ type: "Trial" });
  expect(await connect(c, trial)).toEqual({ ok: false, error: "Upgrade your Twilio account first: trial accounts cannot register for business texting." });
  const suspended = twilio.addAccount({ status: "suspended" });
  expect(await connect(c, suspended)).toEqual({ ok: false, error: "This Twilio account is suspended. Fix it in Twilio first." });
  const good = twilio.addAccount();
  expect(await connect(c, { sid: good.sid, token: "0".repeat(32) })).toEqual({
    ok: false,
    error: "Twilio did not accept these two values. Copy them again from your Twilio Console home page.",
  });
  // the shape is checked before anything is sent
  const before = twilio.requests.length;
  expect(await connect(c, { sid: "AC123", token: good.token })).toMatchObject({ ok: false, fieldErrors: { account_sid: expect.any(String) } });
  expect(twilio.requests.length).toBe(before);
  // staff cannot connect
  expect(await connect(c, good, staff)).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await connectionOf(c)).toBeNull();
  expect(await vaultOf(c)).toBeNull();
  expect(await settingsOf(c)).toBeNull();
  expect(trial.services).toEqual([]);
});

test("the auth token is stored in Vault and never returned or logged", async () => {
  const c = await client("Twilio token");
  const account = twilio.addAccount();
  const result = await connect(c, account);
  expect(result).toEqual({ ok: true, data: { client_id: c } });
  expect(JSON.stringify(result)).not.toContain(account.token);
  expect(await vaultOf(c)).toBe(account.token);
  expect(await connectionOf(c)).toMatchObject({ status: "connected", account_ref: account.sid, last_error_code: null, vault_secret_name: `conn_twilio_${c}` });
  expect((await connectionOf(c))!.next_poll_at).not.toBeNull(); // the daily account check is scheduled
  const audits = ok(await admin.from("audit_log").select("action, actor_user_id, after").eq("client_id", c).order("id"), "read the audit");
  expect(audits.filter((a) => a.action === "connection.connected")).toEqual([{ action: "connection.connected", actor_user_id: owner.id, after: { provider: "twilio" } }]);
  expect(JSON.stringify(audits)).not.toContain(account.token);
  // the token is read only by Twilio's own calls, as the password of Basic auth
  for (const r of twilio.requests) expect(JSON.stringify(r.form)).not.toContain(account.token);
});

test("connect makes one Messaging Service in the client's account, even when pressed twice", async () => {
  const c = await client("Twilio twice");
  const account = twilio.addAccount();
  expect((await connect(c, account)).ok).toBe(true);
  // someone turned the number's own webhook back on in Twilio: connecting again turns it off (task-27-verify.md row 24)
  account.services[0]!.use_inbound_webhook_on_number = true;
  expect((await connect(c, account)).ok).toBe(true);
  expect(account.services).toEqual([
    { sid: expect.stringMatching(/^MG[0-9a-f]{32}$/), friendly_name: `Funding desk ${c}`, inbound_request_url: `${APP}/api/hooks/twilio/inbound`, use_inbound_webhook_on_number: false, numbers: [] },
  ]);
  expect(await settingsOf(c)).toEqual({ twilio_account_sid: account.sid, messaging_service_sid: account.services[0]!.sid, a2p_status: "not_started" });
});

test("two clients on one Twilio account get one Messaging Service each", async () => {
  const account = twilio.addAccount();
  const [c1, c2] = [await client("Shared one"), await client("Shared two")];
  expect((await connect(c1, account)).ok).toBe(true);
  expect((await connect(c2, account)).ok).toBe(true);
  expect(account.services.map((s) => s.friendly_name)).toEqual([`Funding desk ${c1}`, `Funding desk ${c2}`]);
  expect((await settingsOf(c1))!.messaging_service_sid).toBe(account.services[0]!.sid);
  expect((await settingsOf(c2))!.messaging_service_sid).toBe(account.services[1]!.sid);
});

test("attaching ticked numbers adds only those numbers to the client's service", async () => {
  const c = await client("Twilio numbers");
  const account = twilio.addAccount();
  const [one, two] = [twilio.addNumber(account, "+13125550201"), twilio.addNumber(account, "+13125550202", { sms_url: "https://old.example.test/sms" })];
  const other = twilio.addNumber(account, "+13125550203");
  account.services.push({ sid: `MG${"e".repeat(32)}`, friendly_name: "Old app", inbound_request_url: "https://old.example.test", use_inbound_webhook_on_number: true, numbers: [other.sid] });
  expect((await connect(c, account)).ok).toBe(true);
  const listed = await as(owner, () => listTwilioNumbers({ client_id: c }));
  // F2-O (EN963): each with where it is used and what one press does, and the service texts go through
  const own = account.services.find((s) => s.friendly_name === `Funding desk ${c}`)!;
  expect(listed).toEqual({
    ok: true,
    data: {
      service: { sid: own.sid, name: `Funding desk ${c}`, shared: false, oneAddress: null },
      gone: [],
      numbers: [
        { provider_ref: one.sid, e164: "+13125550201", name: "+13125550201", state: "free", where: null, action: "use" },
        { provider_ref: two.sid, e164: "+13125550202", name: "+13125550202", state: "elsewhere", where: "texts go to old.example.test", action: "use" }, // its own SMS address
        { provider_ref: other.sid, e164: "+13125550203", name: "+13125550203", state: "elsewhere", where: "on the Messaging Service Old app", action: null }, // on another Messaging Service
      ],
    },
  });
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [one.sid] }))).toEqual({ ok: true, data: { attached: ["+13125550201"], elsewhere: [] } });
  const ours = account.services.find((s) => s.friendly_name === `Funding desk ${c}`)!;
  expect(ours.numbers).toEqual([one.sid]);
  expect(await numbersOf(c)).toEqual([{ e164: "+13125550201", provider_ref: one.sid, bought_in_app: false }]);
  // a number on another service stays where it is (21712); the same number again is already ours (21710)
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [other.sid, one.sid] }))).toEqual({
    ok: true,
    data: { attached: ["+13125550201"], elsewhere: ["+13125550203"] },
  });
  expect(ours.numbers).toEqual([one.sid]);
  expect(await numbersOf(c)).toHaveLength(1);
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: one.sid, state: "ours" }, {}, {}] } });
  expect(await as(staff, () => attachTwilioNumbers({ client_id: c, provider_refs: [two.sid] }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [] }))).toMatchObject({ ok: false });
});

test("buying a number needs an explicit confirm, and a changed price buys nothing", async () => {
  const c = await client("Twilio buy");
  const account = twilio.addAccount();
  expect((await connect(c, account)).ok).toBe(true);
  const buys = () => twilio.requests.filter((r) => r.method === "POST" && r.account === account.sid && /IncomingPhoneNumbers\.json$/.test(r.path)).length;

  const found = await as(owner, () => findTwilioNumbers({ client_id: c, area_code: "312" }));
  expect(found).toEqual({ ok: true, data: { numbers: [{ e164: "+13125550142", place: null }], monthly_price: "1.15" } });
  expect(twilio.requests.find((r) => r.path.endsWith("/AvailablePhoneNumbers/US/Local.json"))).toBeDefined();
  expect(buys()).toBe(0); // finding buys nothing

  twilio.localPrice = "1.25";
  expect(await as(owner, () => buyTwilioNumber({ client_id: c, e164: "+13125550142", monthly_price: "1.15" }))).toEqual({ ok: false, error: "The price changed: check it again" });
  expect(buys()).toBe(0);
  expect(await as(staff, () => buyTwilioNumber({ client_id: c, e164: "+13125550142", monthly_price: "1.25" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });

  expect(await as(owner, () => buyTwilioNumber({ client_id: c, e164: "+13125550142", monthly_price: "1.25" }))).toEqual({ ok: true, data: { e164: "+13125550142" } });
  expect(buys()).toBe(1);
  const bought = account.numbers.find((n) => n.phone_number === "+13125550142")!;
  expect(account.services[0]!.numbers).toEqual([bought.sid]); // in the client's own account, on its service
  expect(await numbersOf(c)).toEqual([{ e164: "+13125550142", provider_ref: bought.sid, bought_in_app: true }]);
  const audit = ok(await admin.from("audit_log").select("action, actor_user_id, object_type, after").eq("client_id", c).eq("action", "messaging.number_bought"), "read the audit");
  expect(audit).toEqual([{ action: "messaging.number_bought", actor_user_id: owner.id, object_type: "phone_number", after: null }]);
});

test("a number that needs an address, an unreadable price, or a lost buy answer buys nothing more", async () => {
  const c = await client("Twilio buy refusals");
  const account = twilio.addAccount();
  expect((await connect(c, account)).ok).toBe(true);
  // the search leaves out numbers that need an address; one that still says it needs one is refused (EN114)
  twilio.available = [{ phone_number: "+13125550143", friendly_name: "(312) 555-0143", address_requirements: "local" }];
  expect(await as(owner, () => findTwilioNumbers({ client_id: c, area_code: "312" }))).toEqual({
    ok: false,
    error: "Twilio needs an address on file for the numbers in area code 312. Try another area code.",
  });
  twilio.available = [];
  expect(await as(owner, () => findTwilioNumbers({ client_id: c, area_code: "312" }))).toEqual({ ok: false, error: "Twilio has no number in area code 312 right now. Try another area code." });
  twilio.available = [{ phone_number: "+13125550144", friendly_name: "(312) 555-0144", address_requirements: "none" }];
  twilio.pricingStatus = 401;
  expect(await as(owner, () => findTwilioNumbers({ client_id: c, area_code: "312" }))).toEqual({ ok: false, error: "We could not read Twilio's price. Check it in your Twilio Console." });
  expect(await as(owner, () => buyTwilioNumber({ client_id: c, e164: "+13125550144", monthly_price: "1.15" }))).toEqual({ ok: false, error: "We could not read Twilio's price. Check it in your Twilio Console." });
  twilio.pricingStatus = null;
  // the buy's answer is lost: never retried; the owner is told to press Buy again, which looks in the account first (Task R4b-4)
  twilio.failBuy = [{ status: 500 }];
  expect(await as(owner, () => buyTwilioNumber({ client_id: c, e164: "+13125550144", monthly_price: "1.15" }))).toEqual({
    ok: false,
    error: "Not sure it was bought. Choose the number and press Yes, buy it again: it looks in your Twilio account first and never buys a number twice.",
  });
  expect(twilio.requests.filter((r) => r.method === "POST" && r.account === account.sid && /IncomingPhoneNumbers\.json$/.test(r.path))).toHaveLength(1);
  expect(await numbersOf(c)).toEqual([]);
});

test("a text goes out through the client's messaging service with only our message id in the callback URL", async () => {
  const { clientId, account, message } = await sentText("Twilio send");
  expect(account.messages).toHaveLength(1);
  const sent = account.messages[0]!;
  expect(sent).toMatchObject({ to: "+12125550166", messaging_service_sid: (await settingsOf(clientId))!.messaging_service_sid, status_callback: `${APP}/api/hooks/twilio/status?m=${message.id}` });
  expect(sent.body).toContain("Your visit is confirmed.");
  expect(message).toMatchObject({ status: "sent", provider: "twilio", provider_id: sent.sid });
  // Basic auth with the client's own account; the form never carries the token
  const request = sends(account)[0]!;
  expect(request.account).toBe(account.sid);
  expect(Object.keys(request.form).sort()).toEqual(["Body", "MessagingServiceSid", "StatusCallback", "To"]);
});

// Ruling EN962 (F2-N): a funding account connects its own Twilio, and a status update about the client's file goes out through its
// Messaging Service (the client's own sender, as production); gate 2a's content rules stay (funding_f2_n.test.sql holds them)
test("a funding account connects Twilio and its status update goes out through it (EN962)", async () => {
  const { clientId, account } = await textingClient("Funding Twilio", { pack_key: "funding" });
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: "+12125550166", timezone: openZone() }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "files", name: "Files" }).select("id").single(), "make a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new", name: "New" }).select("id").single(), "make a stage").id;
  const dealId = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contactId, name: "File" }).select("id").single(), "make a deal").id;
  await queueClientMessage(owner.client as never, { client_id: clientId, contact_id: contactId, opportunity_id: dealId, template: "status_update", values: {}, due_at: new Date().toISOString(), assignee_user_id: owner.id });
  await tick();
  expect(account.messages).toHaveLength(1);
  expect(account.messages[0]!.body).toContain("has an update on your file.");
  expect(await messageOf(clientId)).toMatchObject({ status: "sent", provider: "twilio", provider_id: account.messages[0]!.sid });
});

test("a status callback with a bad signature is refused", async () => {
  const { clientId, account, message } = await sentText("Twilio bad signature");
  const fields = fieldsFor(account, message.provider_id!, "delivered");
  expect((await callback(message.id, fields, null)).status).toBe(403);
  expect((await callback(message.id, fields, "f".repeat(32))).status).toBe(403);
  // signed over another message's address
  expect((await callback(message.id, fields, account.token, `m=${message.id}`, `${APP}/api/hooks/twilio/status?m=${message.id + 1}`)).status).toBe(403);
  expect((await messageOf(clientId)).status).toBe("sent");
  // Task 89 (review I2): the two signed refusals count toward the health check; the unsigned post does not
  expect(await webhookFailures("twilio", String(clientId), 2)).toBe(2);
  expect((await callback(message.id, fields, account.token)).status).toBe(200);
  expect(await webhookFailures("twilio", String(clientId), 0)).toBe(0); // a real delivery clears the streak
});

test("five well-signed status callbacks that fail while being processed raise \"Twilio webhooks failed inside the app\" (Task 89, re-review I2-a)", async () => {
  const { clientId, account, message } = await sentText("Twilio app failure");
  const fields = fieldsFor(account, message.provider_id!, "delivered");
  const appFailures = async (want?: number) => webhookFailures("twilio", "app", want);
  expect((await callback(message.id, fields, account.token)).status).toBe(200); // a 2xx clears whatever an earlier run left
  expect(await appFailures(0)).toBe(0);
  failApply.on = true;
  try {
    for (let i = 0; i < 5; i++) expect((await callback(message.id, fields, account.token)).status).toBe(500);
  } finally {
    failApply.on = false;
  }
  expect(await appFailures(5)).toBe(5);
  expect(await webhookFailures("twilio", String(clientId))).toBe(0); // the signatures were good
  superuserQuery("select private.health_check()");
  expect(superuserQuery("select words from public.health_problems where key = 'webhook_failing:twilio.app' and resolved_at is null")).toEqual([
    { words: "Twilio webhooks failed inside the app 5 times in a row." },
  ]);
  expect((await callback(message.id, fields, account.token)).status).toBe(200);
  expect(await appFailures(0)).toBe(0);
  superuserQuery("select private.health_check()");
  superuserExec("delete from public.health_problems where key = 'webhook_failing:twilio.app'");
});

test("a callback signed with another client's token is refused", async () => {
  const first = await sentText("Twilio first");
  const second = await textingClient("Twilio second");
  // the second client's own account and token, naming the first client's message
  const forged = fieldsFor(second.account, first.message.provider_id!, "delivered", { AccountSid: first.account.sid });
  expect((await callback(first.message.id, forged, second.account.token)).status).toBe(403);
  expect((await messageOf(first.clientId)).status).toBe("sent");
  expect(await webhookFailures("twilio", String(first.clientId), 1)).toBe(1); // the first client's account, signed wrongly (Task 89)
});

// Ruling EN236: our message ids are sequential, so another AccountSid gets the 200 of an unknown message, not a refusal that says the
// message exists; nothing is written or counted
test("a callback whose AccountSid is not the message's client's account answers as for an unknown message", async () => {
  const first = await sentText("Twilio account mismatch");
  const other = twilio.addAccount();
  const fields = fieldsFor(first.account, first.message.provider_id!, "delivered", { AccountSid: other.sid });
  for (const token of [other.token, first.account.token, null]) {
    const live = await callback(first.message.id, fields, token);
    const unknown = await callback(999_999_999, fields, token);
    expect([live.status, [...live.headers.entries()].sort(), await live.text()]).toEqual([200, [...unknown.headers.entries()].sort(), await unknown.text()]);
  }
  expect((await messageOf(first.clientId)).status).toBe("sent");
  expect(await webhookFailures("twilio", String(first.clientId))).toBe(0); // anyone can send another AccountSid: never counted (Task 89)
});

test("a callback whose MessageSid does not match the message changes nothing", async () => {
  const { clientId, account, message } = await sentText("Twilio wrong sid");
  const response = await callback(message.id, fieldsFor(account, `SM${"0".repeat(32)}`, "delivered"), account.token);
  expect(response.status).toBe(200);
  expect((await messageOf(clientId)).status).toBe("sent");
});

test("a delivered callback marks the message delivered", async () => {
  const { clientId, account, message } = await sentText("Twilio delivered");
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "delivered"), account.token)).status).toBe(200);
  expect(await messageOf(clientId)).toMatchObject({ status: "delivered", error_code: null });
  // callbacks come out of order (EN115): a late "sent" never moves it back, and is answered 200
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "sent"), account.token)).status).toBe(200);
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "undelivered", { ErrorCode: "30003" }), account.token)).status).toBe(200);
  expect(await messageOf(clientId)).toMatchObject({ status: "delivered", error_code: null });
});

test("an undelivered callback records Twilio's reason, and 30034 says the number is not registered", async () => {
  const { clientId, account, message } = await sentText("Twilio undelivered");
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "undelivered", { ErrorCode: "30034" }), account.token)).status).toBe(200);
  expect(await messageOf(clientId)).toMatchObject({ status: "failed", error_code: "TWILIO_30034" });
});

test("a callback with Twilio's opt-out code 21610 records the revoked text consent", async () => {
  const { clientId, account, message, contactId } = await sentText("Twilio callback opt-out");
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "failed", { ErrorCode: "21610" }), account.token)).status).toBe(200);
  expect(await messageOf(clientId)).toMatchObject({ status: "failed", error_code: "TWILIO_21610" });
  const revoked = ok(await admin.from("consents").select("channel, purpose, status, source").eq("contact_id", contactId).eq("status", "revoked").order("purpose"), "read consents");
  expect(revoked).toEqual([
    { channel: "sms", purpose: "marketing", status: "revoked", source: "carrier_opt_out" },
    { channel: "sms", purpose: "transactional", status: "revoked", source: "carrier_opt_out" },
  ]);
  expect(fx.suppressions(clientId, "+12125550166")).toEqual([{ source: "21610", lifted: false }]); // Task 28: the number, for every contact
});

test("a 21610 callback suppresses the number the text went to, and with no number still revokes the contact's texts (Task 28 review M1)", async () => {
  const { clientId, account, message, contactId } = await sentText("Twilio 21610 number");
  // the contact's number changed after the send: the number Twilio refused is the one suppressed
  ok(await admin.from("contacts").update({ phone: "+12125550177" }).eq("id", contactId).select("id"), "change the number");
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "failed", { ErrorCode: "21610" }), account.token)).status).toBe(200);
  expect(fx.suppressions(clientId, "+12125550166")).toEqual([{ source: "21610", lifted: false }]);
  expect(fx.suppressions(clientId, "+12125550177")).toEqual([]);

  const second = await sentText("Twilio 21610 no number");
  ok(await admin.from("contacts").update({ phone: null }).eq("id", second.contactId).select("id"), "clear the number");
  const fields: Record<string, string> = fieldsFor(second.account, second.message.provider_id!, "failed", { ErrorCode: "21610" });
  delete fields.To;
  expect((await callback(second.message.id, fields, second.account.token)).status).toBe(200);
  const revoked = ok(await admin.from("consents").select("purpose, source").eq("contact_id", second.contactId).eq("status", "revoked").order("purpose"), "read consents");
  expect(revoked).toEqual([
    { purpose: "marketing", source: "carrier_opt_out" },
    { purpose: "transactional", source: "carrier_opt_out" },
  ]);
});

test("a callback for no known message, with no AccountSid, or for a Deleted client answers 200 and writes nothing", async () => {
  const { clientId, account, message } = await sentText("Twilio ignored");
  const fields = fieldsFor(account, message.provider_id!, "delivered");
  expect((await callback(999_999_999, fields, account.token)).status).toBe(200);
  expect((await callback("abc", fields, account.token, "m=abc")).status).toBe(200);
  const noAccount: Record<string, string> = { ...fields };
  delete noAccount.AccountSid;
  expect((await callback(message.id, noAccount, account.token)).status).toBe(200);
  expect((await messageOf(clientId)).status).toBe("sent");
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", clientId).select("id"), "delete the client");
  expect((await callback(message.id, fields, account.token)).status).toBe(200);
  expect((await messageOf(clientId)).status).toBe("sent");
});

// Task 92 (no oracle): a message whose client has no Twilio account or no saved token (Disconnect clears both) gets the answer an unknown
// message gets (200, nothing written), whatever the post holds, and nothing is counted
test("a callback for a client with no Twilio account or token answers as for an unknown message", async () => {
  const noAccount = await sentText("Twilio one answer no account");
  ok(await admin.from("messaging_settings").update({ twilio_account_sid: null }).eq("client_id", noAccount.clientId).select("client_id"), "drop the account");
  const noToken = await sentText("Twilio one answer no token");
  ok(await admin.from("connections").update({ vault_secret_name: null }).eq("client_id", noToken.clientId).eq("provider", "twilio").select("id"), "drop the token");
  for (const s of [noAccount, noToken]) {
    const fields = fieldsFor(s.account, s.message.provider_id!, "delivered");
    for (const token of [s.account.token, "f".repeat(32), null]) {
      const answer = await callback(s.message.id, fields, token);
      expect([answer.status, await answer.text()]).toEqual([200, ""]);
    }
    expect((await messageOf(s.clientId)).status).toBe("sent");
    expect(await webhookFailures("twilio", String(s.clientId))).toBe(0);
  }
});

// Task 92 (C81): a callback that fails the same way on every retry (SQLSTATE class 22 or 23) answers 200 with its code logged, and still
// counts under "app"
test("a status callback that fails the same way on every retry answers 200 with a logged code", async () => {
  const { clientId, account, message } = await sentText("Twilio settled failure");
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  const fn = `test_twilio_fail_${clientId}`;
  trackTestTrigger(fn, "messages");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '23514'; end $f$`);
  superuserExec(`create trigger ${fn} before update on public.messages for each row when (new.client_id = ${clientId}) execute function public.${fn}()`);
  try {
    expect((await callback(message.id, fieldsFor(account, message.provider_id!, "delivered"), account.token)).status).toBe(200);
    expect(JSON.stringify(logged)).toContain("DB_23514");
    expect(await webhookFailures("twilio", "app", 1)).toBe(1);
    expect((await messageOf(clientId)).status).toBe("sent");
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.messages`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  }
});

// Fix round 3 (re-review R1-I1): the database requests (PostgREST, /rest/v1/) a step makes while `run` runs, counted at the fetch seam:
// supabase-js calls the global fetch for each request, so two paths that make the same number take the same work, whatever the clock says
async function restCalls(run: () => Promise<unknown>): Promise<number> {
  const spy = vi.spyOn(globalThis, "fetch");
  try {
    await run();
    return spy.mock.calls.filter(([input]) => String(input instanceof Request ? input.url : input).includes("/rest/v1/")).length;
  } finally {
    spy.mockRestore();
  }
}

// Fix round 3 (re-review R1-m1): a callback naming a live client's message with another AccountSid is answered after the same one lookup
// as a callback for a message that does not exist, so neither the answer nor the time it takes says which message ids exist
test("a callback with another AccountSid makes the same one database request as one for an unknown message", async () => {
  const { clientId, account, message } = await sentText("Twilio probe requests");
  const other = twilio.addAccount();
  const fields = fieldsFor(account, message.provider_id!, "delivered", { AccountSid: other.sid });
  const live = await restCalls(() => callback(message.id, fields, null));
  const unknown = await restCalls(() => callback(999_999_999, fields, null));
  expect([live, unknown]).toEqual([1, 1]);
  expect((await messageOf(clientId)).status).toBe("sent");
});

test("a lost send outcome is unknown and never re-sent", async () => {
  const { clientId, account } = await textingClient("Twilio lost");
  const { workflowId } = await textContact(clientId);
  twilio.failSend = [{ status: 500, body: { code: 20500, message: "Internal Server Error", status: 500 } }];
  await tick();
  expect(await stepOf(workflowId)).toEqual({ status: "unknown", error_code: "TWILIO_20500" });
  expect((await messageOf(clientId)).status).toBe("unknown");
  await due(workflowId);
  await tick();
  expect(sends(account)).toHaveLength(1);
});

test("Twilio's opt-out 21610 on send records the revoked text consent and fails the step", async () => {
  const { clientId } = await textingClient("Twilio send opt-out");
  const { workflowId, contactId } = await textContact(clientId);
  twilio.failSend = [{ status: 400, body: { code: 21610, message: "Attempt to send to unsubscribed recipient", status: 400 } }];
  await tick();
  expect(await stepOf(workflowId)).toEqual({ status: "failed", error_code: "TWILIO_21610" });
  const revoked = ok(await admin.from("consents").select("channel, purpose, source").eq("contact_id", contactId).eq("status", "revoked").order("purpose"), "read consents");
  expect(revoked).toEqual([
    { channel: "sms", purpose: "marketing", source: "carrier_opt_out" },
    { channel: "sms", purpose: "transactional", source: "carrier_opt_out" },
  ]);
});

test("a 401 from Twilio holds the step and marks the connection invalid; a new token resumes it", async () => {
  const { clientId, account } = await textingClient("Twilio 401");
  const { workflowId } = await textContact(clientId);
  const old = account.token;
  account.token = "a".repeat(32); // the owner changed the Auth Token in Twilio
  await tick();
  expect(await runOf(workflowId)).toMatchObject({ status: "active", node_id: "n_text0001", error_code: "CONNECTION_INVALID", wait: { provider: "twilio" } });
  expect(await connectionOf(clientId)).toMatchObject({ status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" });
  expect(account.messages).toEqual([]);
  expect(old).not.toBe(account.token);
  // the owner connects again with the new token: the held step goes
  expect((await connect(clientId, account)).ok).toBe(true);
  await tick();
  expect(account.messages).toHaveLength(1);
  // the held attempt's message stays as it was (never sent); the new one went
  const messages = ok(await admin.from("messages").select("status, provider_id").eq("client_id", clientId).order("id"), "read the messages");
  expect(messages.at(-1)).toEqual({ status: "sent", provider_id: account.messages[0]!.sid });
  expect(messages.filter((m) => m.status === "sent")).toHaveLength(1);
});

test("an account Twilio stopped (20005) holds the step, and Check again resumes it", async () => {
  const { clientId, account } = await textingClient("Twilio inactive");
  const { workflowId } = await textContact(clientId);
  twilio.failSend = [{ status: 401, body: { code: 20005, message: "Account not active", status: 401 } }];
  await tick();
  expect(await runOf(workflowId)).toMatchObject({ error_code: "CONNECTION_INVALID", wait: { provider: "twilio" } });
  expect(await connectionOf(clientId)).toMatchObject({ status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" });
  // the account was fixed in Twilio
  expect(await as(staff, () => checkTwilio({ client_id: clientId }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => checkTwilio({ client_id: clientId }))).toEqual({ ok: true, data: { client_id: clientId } });
  expect(await connectionOf(clientId)).toMatchObject({ status: "connected", last_error_code: null });
  await tick();
  expect(account.messages).toHaveLength(1);
});

test("Twilio's 21608 (no approved business profile) holds the step and says what to finish", async () => {
  const { clientId } = await textingClient("Twilio 21608");
  const { workflowId } = await textContact(clientId);
  twilio.failSend = [{ status: 400, body: { code: 21608, message: "The number is unverified", status: 400 } }];
  await tick();
  expect(await runOf(workflowId)).toMatchObject({ error_code: "CONNECTION_INVALID", wait: { provider: "twilio" } });
  expect(await connectionOf(clientId)).toMatchObject({ status: "invalid", last_error_code: "TWILIO_21608" });
});

test("the daily check marks a suspended account invalid", async () => {
  const { clientId, account } = await textingClient("Twilio daily");
  // checked when connected; due again now
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).eq("provider", "twilio").select("id"), "make the check due");
  account.status = "suspended";
  await tick();
  expect(await connectionOf(clientId)).toMatchObject({ status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" });
  account.status = "active";
  expect(await as(owner, () => checkTwilio({ client_id: clientId }))).toEqual({ ok: true, data: { client_id: clientId } });
  account.status = "closed";
  expect(await as(owner, () => checkTwilio({ client_id: clientId }))).toEqual({ ok: false, error: "Twilio stopped this account. Fix it in your Twilio Console, then press Check again." });
  expect(await connectionOf(clientId)).toMatchObject({ status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" });
});

test("the daily check reads a text still at sent after a day, and moves it forward", async () => {
  const { clientId, account, message } = await sentText("Twilio stuck");
  ok(await admin.from("messages").update({ sent_at: new Date(Date.now() - 25 * 3_600_000).toISOString() }).eq("id", message.id).select("id"), "age the text");
  account.messages[0]!.status = "delivered";
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).eq("provider", "twilio").select("id"), "make the check due");
  await tick();
  expect((await messageOf(clientId)).status).toBe("delivered");
});

test("a held quiet-hours send goes at the open slot", async () => {
  const { clientId, account } = await textingClient("Twilio quiet");
  const night = nightZone();
  const { workflowId, contactId } = await textContact(clientId, night);
  await tick();
  const held = await runOf(workflowId);
  expect(held).toMatchObject({ status: "active", node_id: "n_text0001", error_code: "QUIET_HOURS" });
  // held to the window's opening in the contact's zone: 09:00, or 12:00 on a Sunday
  expect(["09:00", "12:00"]).toContain(new Intl.DateTimeFormat("en-US", { timeZone: night, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(held.next_run_at!)));
  expect(account.messages).toEqual([]);
  // the slot comes (the contact's local time is now inside the window): it goes once
  ok(await admin.from("contacts").update({ timezone: openZone() }).eq("id", contactId).select("id"), "move the contact's clock");
  await due(workflowId);
  await tick();
  await tick();
  expect(account.messages).toHaveLength(1);
});

test("disconnecting deletes the saved token and the numbers in Trifecta, and says what to change in Twilio", async () => {
  const { clientId, account } = await textingClient("Twilio disconnect");
  expect(await as(staff, () => disconnectProvider({ client_id: clientId, provider: "twilio" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => disconnectProvider({ client_id: clientId, provider: "twilio" }))).toEqual({
    ok: true,
    data: { message: "Disconnected. We deleted the saved Auth Token and asked Twilio to delete the key and app we made for calls in the browser. Change the Auth Token in your Twilio Console too." },
  });
  expect(await connectionOf(clientId)).toBeNull();
  expect(await vaultOf(clientId)).toBeNull();
  expect(await numbersOf(clientId)).toEqual([]);
  expect(await settingsOf(clientId)).toMatchObject({ twilio_account_sid: null, messaging_service_sid: null, a2p_status: "not_started" });
  // the service and the number stay in the client's own Twilio account
  expect(account.services).toHaveLength(1);
  expect(account.numbers).toHaveLength(1);
  expect(ok(await admin.from("audit_log").select("action, actor_user_id, after").eq("client_id", clientId).eq("action", "connection.disconnected"), "read the audit")).toEqual([
    { action: "connection.disconnected", actor_user_id: owner.id, after: { provider: "twilio" } },
  ]);
});

// ---------------------------------------------------------------- fix round 1 (review I1, M1, M2, M3)

test("connecting again after a Disconnect finds the client's own Messaging Service, so its numbers keep texting (review I1)", async () => {
  const { clientId, account } = await textingClient("Twilio reconnect");
  const number = account.numbers[0]!;
  expect((await as(owner, () => disconnectProvider({ client_id: clientId, provider: "twilio" }))).ok).toBe(true);
  expect(await numbersOf(clientId)).toEqual([]);
  expect((await connect(clientId, account)).ok).toBe(true);
  expect(account.services).toHaveLength(1); // the same "Trifecta <id>", not a second one
  expect(account.services[0]).toMatchObject({ friendly_name: `Funding desk ${clientId}`, use_inbound_webhook_on_number: false, numbers: [number.sid] });
  expect((await settingsOf(clientId))!.messaging_service_sid).toBe(account.services[0]!.sid);
  // the number on it is the client's again, in Trifecta and on the card
  expect(await numbersOf(clientId)).toEqual([{ e164: number.phone_number, provider_ref: number.sid, bought_in_app: false }]);
  expect(await as(owner, () => listTwilioNumbers({ client_id: clientId }))).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: number.sid, state: "ours" }] } });
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("client_id"), "approve A2P");
  await textContact(clientId);
  await tick();
  expect(account.messages).toHaveLength(1);
  expect(account.messages[0]!.messaging_service_sid).toBe(account.services[0]!.sid);
});

test("a Connect to another account that fails at Twilio leaves the previous connection as it was (review M1)", async () => {
  const { clientId, account } = await textingClient("Twilio failed switch");
  const before = { connection: await connectionOf(clientId), settings: await settingsOf(clientId), numbers: await numbersOf(clientId) };
  const other = twilio.addAccount();
  twilio.failService = [{ status: 500, body: { code: 20500, message: "Internal Server Error", status: 500 } }];
  expect(await connect(clientId, other)).toEqual({ ok: false, error: "Twilio did not answer. Try again in a minute." });
  expect(await connectionOf(clientId)).toEqual(before.connection);
  expect(await settingsOf(clientId)).toEqual(before.settings);
  expect(await numbersOf(clientId)).toEqual(before.numbers);
  expect(await vaultOf(clientId)).toBe(account.token);
});

test("one text Twilio no longer knows does not stop the daily re-check of the others (review M2)", async () => {
  const { clientId, account, message } = await sentText("Twilio stuck two");
  // an older text sent under another account: Twilio answers 404 for it in this one
  const lost = ok(
    await admin
      .from("messages")
      .insert({ client_id: clientId, channel: "sms", direction: "out", purpose: "transactional", status: "sent", provider: "twilio", provider_id: `SM${"9".repeat(32)}`, body: "Old" })
      .select("id")
      .single(),
    "add an old text",
  );
  const aged = new Date(Date.now() - 25 * 3_600_000).toISOString();
  ok(await admin.from("messages").update({ sent_at: aged }).in("id", [lost.id, message.id]).select("id"), "age the texts");
  account.messages[0]!.status = "delivered";
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).eq("provider", "twilio").select("id"), "make the check due");
  await tick();
  expect((await admin.from("messages").select("status").eq("id", message.id).single()).data!.status).toBe("delivered");
  expect((await admin.from("messages").select("status").eq("id", lost.id).single()).data!.status).toBe("sent");
  expect(await connectionOf(clientId)).toMatchObject({ status: "connected", last_error_code: null });
});

test("a 21610 callback whose opt-out cannot be recorded answers 500 and leaves the message for a retry (review M3)", async () => {
  const { clientId, account, message } = await sentText("Twilio opt-out first");
  const allow = fx.refuseConsents(clientId);
  try {
    expect((await callback(message.id, fieldsFor(account, message.provider_id!, "failed", { ErrorCode: "21610" }), account.token)).status).toBe(500);
    expect(await messageOf(clientId)).toMatchObject({ status: "sent", error_code: null });
  } finally {
    allow();
  }
  // the next callback (or the daily re-check) records both
  expect((await callback(message.id, fieldsFor(account, message.provider_id!, "failed", { ErrorCode: "21610" }), account.token)).status).toBe(200);
  expect(await messageOf(clientId)).toMatchObject({ status: "failed", error_code: "TWILIO_21610" });
});
