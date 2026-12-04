// Task F2-O (Rulings EN963, EN964), end to end against the local Supabase and the Twilio mock: the connected account's numbers with their
// state in words; a number given to a team member (owners and admins only), whose calls and texts go out from it first and whose calls in
// ring them first and texts in reach them; an existing registered Messaging Service shared with GoHighLevel, chosen without changing its
// own inbound settings, its A2P status read from Twilio; a number moved from GoHighLevel to the CRM and back, its own settings stored and
// put back exactly; the warning for a service that sends every text to one address; credit repair and demo agencies refused. Nothing
// reaches Twilio: TWILIO_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here
vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => undefined }));

import { POST as inboundRoute } from "@/app/api/hooks/twilio/inbound/route";
import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { saveMyCalls, startCall } from "@/lib/actions/calls";
import {
  attachTwilioNumbers,
  buyTwilioNumber,
  connectTwilio,
  disconnectProvider,
  listTwilioNumbers,
  listTwilioServices,
  moveTwilioNumber,
  moveTwilioNumberBack,
  saveNumberCalls,
  setA2pStatusByHand,
  chooseTwilioService,
} from "@/lib/actions/connections";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { scheduleMessage, sendContactMessage } from "@/lib/actions/messages";
import { setNumberMember } from "@/lib/actions/phone-numbers";
import { voiceIdentity } from "@/lib/calls/token";
import { twilioAccountPoll } from "@/lib/connectors/twilio/account";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { drainScheduled } from "@/lib/conversations/drain";
import type { TablesInsert } from "@/lib/database.types";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { scopedDb } from "@/lib/sync/scoped-db";
import { isoToWallClock } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockAccount, type MockNumber, type MockService, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const INBOUND = `${APP}/api/hooks/twilio/inbound`;
const GHL = "https://ghl.example.test";
const CELL = "+13125550190";
const STAFF_CELL = "+13125550191";
const CALLER = "+12125550177";
const NOT_FOR_PACK = "This client texts through GoHighLevel, so Twilio is not used here.";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const hex = () => randomUUID().replaceAll("-", "");
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const openZone = () => ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17)!;

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: openZone(), ...values }).select("id").single(), "make a client").id;
}
const connect = (clientId: number, account: MockAccount) =>
  as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }));
const settingsOf = async (clientId: number) =>
  (await admin.from("messaging_settings").select("messaging_service_sid, twilio_service_shared, a2p_status, a2p_provider").eq("client_id", clientId).maybeSingle()).data;
const numbersOf = async (clientId: number) =>
  ok(await admin.from("phone_numbers").select("id, e164, provider_ref, voice_on, member_user_id").eq("client_id", clientId).order("id"), "read the numbers");
const contact = async (clientId: number, first: string, phone: string) => {
  const id = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, phone, timezone: openZone() }).select("id").single(), "add a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: id, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  return id;
};
const approve = async (clientId: number) =>
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("client_id"), "approve A2P");
const typed = (member: Member, contactId: number, body: string, from?: string) =>
  as(member, () => sendContactMessage({ contact_id: contactId, channel: "sms", subject: "", body, request_id: randomUUID(), ...(from && { from }) }));

// A client on its own connected account with numbers attached (the CRM's own service), in the order given.
async function ownClient(name: string, count: number) {
  const clientId = await client(name);
  const account = twilio.addAccount();
  const numbers = Array.from({ length: count }, (_, i) => twilio.addNumber(account, `+1312555${String(4000 + i + Math.floor(Math.random() * 500) * 10)}`));
  expect((await connect(clientId, account)).ok).toBe(true);
  for (const n of numbers) expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [n.sid] }))).ok).toBe(true);
  const rows = await numbersOf(clientId);
  return { clientId, account, numbers, ids: numbers.map((n) => rows.find((r) => r.provider_ref === n.sid)!.id) };
}

// An account whose registered Messaging Service GoHighLevel uses: two of its numbers on it with GoHighLevel's own addresses, and one free.
async function ghlAccount(perNumber = true, campaign = "VERIFIED") {
  const account = twilio.addAccount();
  const ghl = {
    sms_url: `${GHL}/sms`,
    sms_method: "POST",
    sms_fallback_url: `${GHL}/sms-fallback`,
    sms_fallback_method: "GET",
    voice_url: `${GHL}/voice`,
    voice_method: "GET",
    voice_fallback_url: `${GHL}/voice-fallback`,
    status_callback: `${GHL}/status`,
  };
  const one = twilio.addNumber(account, "+13125550301", { ...ghl, friendly_name: "Main line" });
  const two = twilio.addNumber(account, "+13125550302", ghl);
  const free = twilio.addNumber(account, "+13125550303");
  const service: MockService = {
    sid: `MG${hex()}`,
    friendly_name: "GoHighLevel",
    inbound_request_url: perNumber ? null : `${GHL}/all`,
    use_inbound_webhook_on_number: perNumber,
    numbers: [one.sid, two.sid],
  };
  account.services.push(service);
  twilio.addCampaign(account, service.sid, { campaign_status: campaign });
  return { account, one, two, free, service };
}
const snapshot = <T>(value: T): T => structuredClone(value);
const writesTo = (account: MockAccount, since: number) => twilio.requests.slice(since).filter((r) => r.account === account.sid && r.method !== "GET");
const move = (clientId: number, n: MockNumber) => as(owner, () => moveTwilioNumber({ client_id: clientId, provider_ref: n.sid }));
const back = (clientId: number, n: MockNumber) => as(owner, () => moveTwilioNumberBack({ client_id: clientId, provider_ref: n.sid }));

async function signed(route: (request: Request, context: never) => Promise<Response>, url: string, fields: Record<string, string>, token: string, step?: string) {
  const headers = { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(token, url, fields) };
  const response = await route(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) } as never);
  return { status: response.status, body: await response.text() };
}
const voice = (account: MockAccount, step: string, fields: Record<string, string>, query = "") =>
  signed(voiceRoute as never, `${APP}/api/hooks/twilio/voice/${step}${query}`, { AccountSid: account.sid, Direction: "inbound", ApiVersion: "2010-04-01", ...fields }, account.token, step);
const text = (account: MockAccount, service: string, to: string, body: string, from = CALLER) => {
  const sid = `SM${hex()}`;
  return signed(inboundRoute as never, INBOUND, { MessageSid: sid, SmsSid: sid, AccountSid: account.sid, MessagingServiceSid: service, From: from, To: to, Body: body, NumMedia: "0", ApiVersion: "2010-04-01" }, account.token);
};

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  expect(await as(owner, () => saveMyCalls({ cell: "(312) 555-0190" }))).toEqual({ ok: true, data: { cell: CELL } });
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  twilio.failNumberUpdate = [];
  twilio.keepAppOnEmpty = false;
  twilio.servicePage = 1000;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  const said = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(said).not.toContain(account.token);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------- item 1: the account's numbers, each with its state

test("the account's numbers say where each one is used, and a free number is used with one press", async () => {
  const c = await client("F2-O list");
  const account = twilio.addAccount();
  const free = twilio.addNumber(account, "+13125550201");
  const ownAddress = twilio.addNumber(account, "+13125550202", { sms_url: "https://old.example.test/sms" });
  const app = twilio.addNumber(account, "+13125550204", { sms_application_sid: `AP${hex()}` });
  const other = twilio.addNumber(account, "+13125550203", { friendly_name: "Old line" });
  account.services.push({ sid: `MG${hex()}`, friendly_name: "Old app", inbound_request_url: "https://old.example.test", use_inbound_webhook_on_number: true, numbers: [other.sid] });
  expect((await connect(c, account)).ok).toBe(true);
  const ours = account.services.find((s) => s.friendly_name === `Funding desk ${c}`)!;
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toEqual({
    ok: true,
    data: {
      service: { sid: ours.sid, name: `Funding desk ${c}`, shared: false, oneAddress: null },
      gone: [],
      numbers: [
        { provider_ref: free.sid, e164: "+13125550201", name: "+13125550201", state: "free", where: null, action: "use" },
        { provider_ref: ownAddress.sid, e164: "+13125550202", name: "+13125550202", state: "elsewhere", where: "texts go to old.example.test", action: "use" },
        { provider_ref: app.sid, e164: "+13125550204", name: "+13125550204", state: "elsewhere", where: "texts go to a Twilio app", action: "use" },
        { provider_ref: other.sid, e164: "+13125550203", name: "Old line", state: "elsewhere", where: "on the Messaging Service Old app", action: null },
      ],
    },
  });
  // one press: the existing attach path, one number
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [free.sid] }))).toEqual({ ok: true, data: { attached: ["+13125550201"], elsewhere: [] } });
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: free.sid, state: "ours", where: null, action: null }, {}, {}, {}] } });
  const staff = await fx.member("staff", [c]);
  expect(await as(staff, () => listTwilioNumbers({ client_id: c }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
});

// ---------------------------------------------------------------- item 2: staff numbers

test("owners and admins give a number to a team member or leave it shared; staff and outsiders are refused", async () => {
  const { clientId: c, ids } = await ownClient("F2-O member", 1);
  const staff = await fx.member("staff", [c]);
  const elsewhere = await fx.member("staff", []); // on the agency, not assigned to this client
  const adminMember = await fx.member("admin");
  expect(await as(owner, () => setNumberMember({ phoneNumberId: ids[0]!, userId: staff.id }))).toEqual({ ok: true, data: { id: ids[0] } });
  expect((await numbersOf(c))[0]!.member_user_id).toBe(staff.id);
  expect(await as(staff, () => setNumberMember({ phoneNumberId: ids[0]!, userId: null }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => setNumberMember({ phoneNumberId: ids[0]!, userId: elsewhere.id }))).toEqual({ ok: false, error: "Choose someone on this business's team." });
  expect((await numbersOf(c))[0]!.member_user_id).toBe(staff.id);
  expect(await as(adminMember, () => setNumberMember({ phoneNumberId: ids[0]!, userId: null }))).toEqual({ ok: true, data: { id: ids[0] } });
  expect((await numbersOf(c))[0]!.member_user_id).toBeNull();
  const audits = ok(await admin.from("audit_log").select("action, actor_user_id, after").eq("client_id", c).eq("action", "messaging.number_member_set").order("id"), "read the audit");
  expect(audits).toEqual([
    { action: "messaging.number_member_set", actor_user_id: owner.id, after: { member_user_id: staff.id } },
    { action: "messaging.number_member_set", actor_user_id: adminMember.id, after: { member_user_id: null } },
  ]);
});

test("a member's calls and typed texts go out from their own number first, then the conversation's, then the default", async () => {
  const { clientId: c, account, numbers, ids } = await ownClient("F2-O out", 3);
  await approve(c);
  const staff = await fx.member("staff", [c]);
  expect(await as(staff, () => saveMyCalls({ cell: "(312) 555-0191" }))).toEqual({ ok: true, data: { cell: STAFF_CELL } });
  expect((await as(owner, () => setNumberMember({ phoneNumberId: ids[1]!, userId: staff.id }))).ok).toBe(true);
  const ann = await contact(c, "Ann", "+13125550111");
  const bo = await contact(c, "Bo", "+13125550112");
  // Ann last texted the business's third number
  ok(await admin.from("messages").insert({ client_id: c, contact_id: ann, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SM${hex()}`, body: "Hi", client_number: numbers[2]!.phone_number }).select("id"), "Ann's text");
  const lastCall = () => account.calls.at(-1)!;
  const calmDown = async () => ok(await admin.from("calls").update({ status: "not_connected" }).eq("client_id", c).select("id"), "end the ringing calls"); // one ringing call per person

  expect((await as(staff, () => startCall({ clientId: c, contactId: ann }))).ok).toBe(true);
  expect(lastCall()).toMatchObject({ to: STAFF_CELL, from: numbers[1]!.phone_number }); // their own number first
  await calmDown();
  expect((await as(owner, () => startCall({ clientId: c, contactId: ann }))).ok).toBe(true);
  expect(lastCall()).toMatchObject({ to: CELL, from: numbers[2]!.phone_number }); // no number of their own: the conversation's
  await calmDown();
  expect((await as(owner, () => startCall({ clientId: c, contactId: bo }))).ok).toBe(true);
  expect(lastCall()).toMatchObject({ to: CELL, from: numbers[0]!.phone_number }); // a contact who never texted: the default

  // a text typed with no number chosen (the contact page's Send a message) goes from the member's own number; anyone else's as before
  expect(await typed(staff, bo, "Your file is in review.")).toMatchObject({ ok: true });
  expect(account.messages.at(-1)).toMatchObject({ to: "+13125550112", from: numbers[1]!.phone_number });
  expect(await typed(owner, bo, "We got your statements.")).toMatchObject({ ok: true });
  expect(account.messages.at(-1)).toMatchObject({ to: "+13125550112", from: null }); // the service picks, as today
  // a number the person chose in the composer is still theirs to choose
  expect(await typed(staff, bo, "Calling you soon.", numbers[0]!.phone_number)).toMatchObject({ ok: true });
  expect(account.messages.at(-1)).toMatchObject({ from: numbers[0]!.phone_number });
});

test("a call to a member's number rings that member first, then the number's own way", async () => {
  const { clientId: c, account, numbers, ids } = await ownClient("F2-O ring", 1);
  const forward = "+13125550100";
  expect(
    await as(owner, () => saveNumberCalls({ client_id: c, phone_number_id: ids[0]!, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [forward], record_calls: false, record_notice: "" })),
  ).toEqual({ ok: true, data: { voice_on: true } });
  const staff = await fx.member("staff", [c]);
  expect((await as(staff, () => saveMyCalls({ cell: "(312) 555-0191" }))).ok).toBe(true);
  const to = numbers[0]!.phone_number;
  const leg = `${APP}/api/hooks/twilio/voice/leg`;

  // shared: today's ring, the forward number
  let sid = `CA${hex()}`;
  let answer = await voice(account, "in", { CallSid: sid, From: CALLER, To: to, CallStatus: "ringing" });
  expect(answer.body).toContain(`<Number statusCallbackEvent="answered" statusCallback="${leg}">${forward}</Number>`);
  expect(answer.body).not.toContain("ring=member");

  // given to staff (mode phone): their cell rings first, alone
  expect((await as(owner, () => setNumberMember({ phoneNumberId: ids[0]!, userId: staff.id }))).ok).toBe(true);
  sid = `CA${hex()}`;
  answer = await voice(account, "in", { CallSid: sid, From: CALLER, To: to, CallStatus: "ringing" });
  expect(answer.status).toBe(200);
  expect(answer.body).toContain(`<Dial timeout="20" action="${APP}/api/hooks/twilio/voice/after?ring=member">`);
  expect(answer.body).toContain(`<Number statusCallbackEvent="answered" statusCallback="${leg}">${STAFF_CELL}</Number>`);
  expect(answer.body).not.toContain(forward);
  // nobody answered: the number's own way (the forward number), as `in` gives it
  answer = await voice(account, "after", { CallSid: sid, From: CALLER, To: to, CallStatus: "in-progress", DialCallStatus: "no-answer" }, "?ring=member");
  expect(answer.body).toContain(`>${forward}</Number>`);
  expect(answer.body).toContain(`action="${APP}/api/hooks/twilio/voice/after"`);
  // answered: the call is theirs, and it ends there
  sid = `CA${hex()}`;
  await voice(account, "in", { CallSid: sid, From: CALLER, To: to, CallStatus: "ringing" });
  answer = await voice(account, "after", { CallSid: sid, From: CALLER, To: to, CallStatus: "in-progress", DialCallStatus: "completed" }, "?ring=member");
  expect(answer.body).toContain("<Hangup/>");
  expect(ok(await admin.from("calls").select("answered").eq("provider_call_id", sid).single(), "read the call").answered).toBe(true);
  // a person who takes calls in the browser rings there (with the caller's contact for the pop-up)
  ok(await admin.from("user_call_settings").update({ mode: "browser" }).eq("user_id", staff.id).select("user_id"), "staff takes calls in the browser");
  sid = `CA${hex()}`;
  answer = await voice(account, "in", { CallSid: sid, From: CALLER, To: to, CallStatus: "ringing" });
  expect(answer.body).toContain(`<Identity>${voiceIdentity(staff.id, c)}</Identity>`);
  expect(answer.body).not.toContain(STAFF_CELL);
  // the request for the member's step is signed over its own address: one signed over the plain `after` is refused
  const forged = await signed(voiceRoute as never, `${APP}/api/hooks/twilio/voice/after?ring=member`, { AccountSid: account.sid, CallSid: sid, To: to, DialCallStatus: "completed" }, "0".repeat(32), "after");
  expect(forged.status).toBe(403);
});

test("a text to a member's number reaches them: an unowned conversation becomes theirs, and they are told", async () => {
  const { clientId: c, account, numbers, ids } = await ownClient("F2-O text in", 2);
  const staff = await fx.member("staff", [c]);
  expect((await as(owner, () => setNumberMember({ phoneNumberId: ids[0]!, userId: staff.id }))).ok).toBe(true);
  const service = ok(await admin.from("messaging_settings").select("messaging_service_sid").eq("client_id", c).single(), "read the service").messaging_service_sid!;
  expect((await text(account, service, numbers[0]!.phone_number, "Is my file done?")).status).toBe(200);
  const made = ok(await admin.from("contacts").select("id, owner_user_id").eq("client_id", c).eq("phone", CALLER).single(), "read the contact");
  expect(made.owner_user_id).toBe(staff.id);
  const conversation = ok(await admin.from("conversations").select("id").eq("client_id", c).eq("contact_id", made.id).single(), "read the conversation");
  const alerts = ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", c).order("id"), "read the alerts");
  expect(alerts).toEqual([{ user_id: staff.id, text: `New text to your number ${numbers[0]!.phone_number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3")}.`, link: `/clients/${c}/conversations?c=${conversation.id}` }]);
  // a conversation someone already owns stays theirs; the member is still told
  ok(await admin.from("contacts").update({ owner_user_id: owner.id }).eq("id", made.id).select("id"), "the owner takes it");
  expect((await text(account, service, numbers[0]!.phone_number, "Hello again")).status).toBe(200);
  expect(ok(await admin.from("contacts").select("owner_user_id").eq("id", made.id).single(), "read the contact").owner_user_id).toBe(owner.id);
  // (the same words within 10 minutes count as one alert, twice: notification_add's rule)
  expect(ok(await admin.from("notifications").select("repeats").eq("client_id", c).eq("user_id", staff.id), "read the alerts")).toEqual([{ repeats: 2 }]);
  // a text to a shared number changes nobody's conversation
  ok(await admin.from("contacts").update({ owner_user_id: null }).eq("id", made.id).select("id"), "nobody owns it");
  expect((await text(account, service, numbers[1]!.phone_number, "Third")).status).toBe(200);
  expect(ok(await admin.from("contacts").select("owner_user_id").eq("id", made.id).single(), "read the contact").owner_user_id).toBeNull();
});

// ---------------------------------------------------------------- item 3: a registered Messaging Service shared with GoHighLevel

test("an existing registered service is chosen without changing it, and its A2P status is read from Twilio", async () => {
  const c = await client("F2-O shared");
  const g = await ghlAccount(true, "IN_PROGRESS");
  expect((await connect(c, g.account)).ok).toBe(true);
  const own = g.account.services.find((s) => s.friendly_name === `Funding desk ${c}`)!;
  const kept = snapshot(g.service);
  expect(await as(owner, () => listTwilioServices({ client_id: c }))).toEqual({
    ok: true,
    data: {
      services: [
        { sid: g.service.sid, name: "GoHighLevel", a2p: "submitted", numbers: 2, current: false },
        { sid: own.sid, name: `Funding desk ${c}`, a2p: "not_started", numbers: 0, current: true },
      ],
    },
  });
  const since = twilio.requests.length;
  expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).toEqual({ ok: true, data: { shared: true, a2p: "submitted" } });
  expect(writesTo(g.account, since)).toEqual([]); // read only: nothing is changed in the account
  expect(g.service).toEqual(kept);
  expect(await settingsOf(c)).toEqual({ messaging_service_sid: g.service.sid, twilio_service_shared: true, a2p_status: "submitted", a2p_provider: "twilio" });
  // the daily read follows Twilio's answer, never a hand
  g.account.campaigns.find((x) => x.service === g.service.sid)!.campaign_status = "VERIFIED";
  await twilioAccountPoll.run({ db: scopedDb(admin, c), now: Date.now(), deadline: Date.now() + 20_000 } as never);
  expect((await settingsOf(c))!.a2p_status).toBe("approved");
  expect(await as(owner, () => setA2pStatusByHand({ client_id: c, step: "campaign", status: "approved" }))).toEqual({
    ok: false,
    error: "This Messaging Service's A2P registration is read from Twilio. Change it where it was filed.",
  });
  // Connect again (the same account) keeps the shared service as it is
  const again = twilio.requests.length;
  expect((await connect(c, g.account)).ok).toBe(true);
  expect(writesTo(g.account, again).filter((r) => r.path.startsWith("/v1/Services"))).toEqual([]);
  expect(g.service).toEqual(kept);
  expect((await settingsOf(c))!.twilio_service_shared).toBe(true);
  // the numbers on it are GoHighLevel's until moved; the free one moves in with one press
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toEqual({
    ok: true,
    data: {
      service: { sid: g.service.sid, name: "GoHighLevel", shared: true, oneAddress: null },
      gone: [],
      numbers: [
        { provider_ref: g.one.sid, e164: "+13125550301", name: "Main line", state: "elsewhere", where: "texts and calls go to ghl.example.test", action: "move" },
        { provider_ref: g.two.sid, e164: "+13125550302", name: "+13125550302", state: "elsewhere", where: "texts and calls go to ghl.example.test", action: "move" },
        { provider_ref: g.free.sid, e164: "+13125550303", name: "+13125550303", state: "free", where: null, action: "move" },
      ],
    },
  });
  // the old attach path never adds a number to a shared service without its own address
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [g.free.sid] }))).toEqual({ ok: false, error: "On a shared Messaging Service, use Move here." });
  // back to the CRM's own service: no number moved, so it switches, and the shared one is still untouched
  expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: null }))).toEqual({ ok: true, data: { shared: false, a2p: "not_started" } });
  expect(await settingsOf(c)).toMatchObject({ messaging_service_sid: own.sid, twilio_service_shared: false });
  expect(g.service).toEqual(kept);
});

test("a number moves from GoHighLevel to the CRM and back: its own settings are stored first and put back exactly", async () => {
  const c = await client("F2-O move");
  const g = await ghlAccount();
  expect((await connect(c, g.account)).ok).toBe(true);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  const [one, two, free, service] = [snapshot(g.one), snapshot(g.two), snapshot(g.free), snapshot(g.service)];

  expect(await move(c, g.one)).toEqual({ ok: true, data: { e164: "+13125550301" } });
  expect(g.one).toEqual({
    ...one,
    sms_url: INBOUND,
    sms_method: "POST",
    sms_fallback_url: "",
    sms_application_sid: "",
    voice_url: `${APP}/api/hooks/twilio/voice/in`,
    voice_method: "POST",
    voice_fallback_url: `${APP}/api/hooks/twilio/voice/fallback`,
    voice_fallback_method: "POST",
    voice_application_sid: "",
    status_callback: `${APP}/api/hooks/twilio/voice/status`,
    status_callback_method: "POST",
  });
  expect(g.two).toEqual(two); // GoHighLevel's other number is never touched
  expect(g.service).toEqual(service); // nor the service: the number was on it already
  expect(await numbersOf(c)).toEqual([{ id: expect.any(Number), e164: "+13125550301", provider_ref: g.one.sid, voice_on: true, member_user_id: null }]);
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: g.one.sid, state: "ours", where: null, action: "back" }, { action: "move" }, { action: "move" }] } });
  // a second press stores nothing new: what the CRM set is never taken for GoHighLevel's settings
  expect(await move(c, g.one)).toEqual({ ok: true, data: { e164: "+13125550301" } });

  // texts to the moved number come here, signed with the same Auth Token; texts from the business go from it, never from GoHighLevel's
  expect((await text(g.account, g.service.sid, g.one.phone_number, "Hi there")).status).toBe(200);
  const ana = ok(await admin.from("contacts").select("id").eq("client_id", c).eq("phone", CALLER).single(), "the texter").id;
  expect(ok(await admin.from("messages").select("direction, body, client_number").eq("contact_id", ana), "read the texts")).toEqual([{ direction: "in", body: "Hi there", client_number: "+13125550301" }]);
  await approve(c);
  ok(await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"), "consent");
  ok(await admin.from("contacts").update({ timezone: openZone() }).eq("id", ana).select("id"), "an open zone");
  expect(await typed(owner, ana, "Got it, thanks.")).toMatchObject({ ok: true });
  expect(g.account.messages.at(-1)).toMatchObject({ to: CALLER, from: "+13125550301", messaging_service_sid: g.service.sid });

  // back: exactly as before, and the number is no longer the CRM's
  expect(await back(c, g.one)).toEqual({ ok: true, data: { e164: "+13125550301" } });
  expect(g.one).toEqual(one);
  expect(g.service).toEqual(service);
  expect(await numbersOf(c)).toEqual([]);
  expect(await back(c, g.one)).toEqual({ ok: false, error: "This number was not moved here, so there is nothing to put back." });

  // a free number joins the service when it moves, and leaves it when it moves back
  expect((await move(c, g.free)).ok).toBe(true);
  expect(g.service.numbers).toEqual([g.one.sid, g.two.sid, g.free.sid]);
  expect(g.free.sms_url).toBe(INBOUND);
  expect((await back(c, g.free)).ok).toBe(true);
  expect(g.free).toEqual(free);
  expect(g.service).toEqual(service);
  const audits = ok(await admin.from("audit_log").select("action").eq("client_id", c).in("action", ["messaging.number_moved", "messaging.number_moved_back"]).order("id"), "read the audit");
  expect(audits.map((a) => a.action)).toEqual(["messaging.number_moved", "messaging.number_moved_back", "messaging.number_moved", "messaging.number_moved_back"]);

  // a number bought while texting through the shared service gets its own SMS address here; Move back takes it off the service again
  expect(await as(owner, () => buyTwilioNumber({ client_id: c, e164: "+13125550142", monthly_price: "1.15" }))).toEqual({ ok: true, data: { e164: "+13125550142" } });
  const bought = g.account.numbers.find((n) => n.phone_number === "+13125550142")!;
  expect(bought.sms_url).toBe(INBOUND);
  expect(g.service.numbers).toContain(bought.sid);
  expect((await back(c, bought)).ok).toBe(true);
  expect(bought.sms_url).toBe("");
  expect(g.service).toEqual(service);

  // a number on another service is refused, and a moved number is put back at Disconnect
  const elsewhere = twilio.addNumber(g.account, "+13125550304");
  g.account.services.push({ sid: `MG${hex()}`, friendly_name: "Old app", inbound_request_url: null, use_inbound_webhook_on_number: true, numbers: [elsewhere.sid] });
  expect(await move(c, elsewhere)).toEqual({ ok: false, error: "This number is on the Messaging Service Old app, so it cannot move here. Choose that service to use it." });
  expect((await move(c, g.two)).ok).toBe(true);
  expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: null }))).toEqual({ ok: false, error: "Move every number back first, then switch to the CRM's own service." });
  expect((await as(owner, () => disconnectProvider({ client_id: c, provider: "twilio" }))).ok).toBe(true);
  expect(g.two).toEqual(two);
  expect(g.service).toEqual(service);
});

test("a shared service that sends every text to one address is named plainly, and left as it is", async () => {
  const c = await client("F2-O one address");
  const g = await ghlAccount(false);
  expect((await connect(c, g.account)).ok).toBe(true);
  const kept = snapshot(g.service);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { service: { sid: g.service.sid, shared: true, oneAddress: "ghl.example.test" } } });
  expect(g.service).toEqual(kept);
  // fix round 1 (review m4): Move here waits while the service would keep every text, and says why
  const listed = await as(owner, () => listTwilioNumbers({ client_id: c }));
  expect(listed.ok && listed.data.numbers.map((n) => n.action)).toEqual([null, null, null]);
  const one = snapshot(g.one);
  expect(await move(c, g.one)).toMatchObject({ ok: false, error: expect.stringContaining("GoHighLevel sends every text it gets to ghl.example.test") });
  expect(g.one).toEqual(one);
  // fix round 2 (re-review N4): so is buying a number there, before any price or purchase
  const buys = () => twilio.requests.filter((r) => r.method === "POST" && r.account === g.account.sid && /IncomingPhoneNumbers\.json$/.test(r.path)).length;
  expect(await as(owner, () => buyTwilioNumber({ client_id: c, e164: "+13125550142", monthly_price: "1.15" }))).toMatchObject({
    ok: false,
    error: expect.stringContaining("GoHighLevel sends every text it gets to ghl.example.test"),
  });
  expect(buys()).toBe(0);
});

// ---------------------------------------------------------------- fix round 1 (review task-f2-o-review.md)

// A client texting through GoHighLevel's shared service with two numbers moved here, A2P approved, and a contact who agreed to texts.
async function sharedClient(name: string) {
  const c = await client(name);
  const g = await ghlAccount();
  expect((await connect(c, g.account)).ok).toBe(true);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  const before = { one: snapshot(g.one), two: snapshot(g.two), service: snapshot(g.service) };
  expect((await move(c, g.one)).ok).toBe(true);
  expect((await move(c, g.two)).ok).toBe(true);
  await approve(c);
  return { c, g, before };
}

test("I1: a scheduled text whose number moved back goes from one of the client's own numbers, never from GoHighLevel's", async () => {
  const { c, g } = await sharedClient("F2-O scheduled");
  const ann = await contact(c, "Ann", "+13125550111");
  expect((await text(g.account, g.service.sid, g.two.phone_number, "Any news?", "+13125550111")).status).toBe(200); // the conversation
  const at = isoToWallClock(new Date(Date.now() + 120_000).toISOString(), openZone());
  const scheduled = await as(owner, () => scheduleMessage({ contact_id: ann, channel: "sms", subject: "", body: "Your file is in review.", from: g.one.phone_number, at }));
  expect(scheduled).toEqual({ ok: true, data: { id: expect.any(Number) } });
  expect((await back(c, g.one)).ok).toBe(true); // the number goes back to GoHighLevel before the text's time
  ok(await admin.from("scheduled_messages").update({ send_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c).select("id"), "make it due");
  expect(await drainScheduled(admin, { providers: {}, deadline: Date.now() + 20_000, log: console })).toBe(1);
  expect(g.account.messages.at(-1)).toMatchObject({ to: "+13125550111", from: g.two.phone_number });
  expect(g.account.messages.some((m) => m.from === g.one.phone_number)).toBe(false);
  // fix round 2 (re-review N5): the stored text says the number it really went from
  expect(ok(await admin.from("messages").select("client_number").eq("contact_id", ann).eq("direction", "out"), "the sent text")).toEqual([{ client_number: g.two.phone_number }]);
});

test("N5: a scheduled text whose number moved back goes from the sender's own number before the conversation's and the default", async () => {
  const { c, g } = await sharedClient("F2-O own sender");
  expect((await move(c, g.free)).ok).toBe(true);
  const staff = await fx.member("staff", [c]);
  const three = (await numbersOf(c)).find((n) => n.provider_ref === g.free.sid)!;
  expect((await as(owner, () => setNumberMember({ phoneNumberId: three.id, userId: staff.id }))).ok).toBe(true);
  const ann = await contact(c, "Ann", "+13125550111");
  expect((await text(g.account, g.service.sid, g.two.phone_number, "Any news?", "+13125550111")).status).toBe(200); // the conversation's: two
  const at = isoToWallClock(new Date(Date.now() + 120_000).toISOString(), openZone());
  expect(await as(staff, () => scheduleMessage({ contact_id: ann, channel: "sms", subject: "", body: "Your file is in review.", from: g.one.phone_number, at }))).toMatchObject({ ok: true });
  expect((await back(c, g.one)).ok).toBe(true);
  ok(await admin.from("scheduled_messages").update({ send_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c).select("id"), "make it due");
  expect(await drainScheduled(admin, { providers: {}, deadline: Date.now() + 20_000, log: console })).toBe(1);
  expect(g.account.messages.at(-1)).toMatchObject({ to: "+13125550111", from: g.free.phone_number }); // the sender's own number first
});

test("N5: a workflow text on a shared service goes from the number the contact texted, never from the pool's pick", async () => {
  const { c, g } = await sharedClient("F2-O workflow");
  const flow: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_replied1", kind: "message.replied", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Thanks, we got your text." }, purpose: "transactional" }],
  };
  await publishWorkflow(fx, { id: c }, flow);
  expect((await text(g.account, g.service.sid, g.two.phone_number, "Hi, is this the office?", "+13125550112")).status).toBe(200); // a reply: the run
  const bo = ok(await admin.from("contacts").select("id").eq("client_id", c).eq("phone", "+13125550112").single(), "the texter").id;
  ok(await admin.from("contacts").update({ timezone: openZone() }).eq("id", bo).select("id"), "an open zone");
  ok(
    await admin.from("consents").insert({ client_id: c, contact_id: bo, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "consent",
  );
  await tick();
  expect(g.account.messages.at(-1)).toMatchObject({ to: "+13125550112", from: g.two.phone_number });
});

test("I1: an opt-out to the second moved number is confirmed from that number", async () => {
  const { c, g } = await sharedClient("F2-O stop");
  expect((await text(g.account, g.service.sid, g.two.phone_number, "Please stop texting me")).status).toBe(200);
  expect(g.account.messages.at(-1)).toMatchObject({ to: CALLER, from: g.two.phone_number });
  expect(ok(await admin.from("messages").select("client_number").eq("client_id", c).eq("direction", "out"), "the confirmation")).toEqual([{ client_number: g.two.phone_number }]);
});

test("I3: a put-back that fails at Disconnect leaves Move back on the page, and it restores the number exactly", async () => {
  const { c, g, before } = await sharedClient("F2-O failed put-back");
  // fix round 2 (re-review R1): the token was rotated in Twilio, so every update answers 401 (Calls off and the put-back, both numbers)
  const rotated = { status: 401, body: { code: 20003, message: "Authenticate", status: 401 } };
  twilio.failNumberUpdate = [rotated, rotated, rotated, rotated];
  const left = await as(owner, () => disconnectProvider({ client_id: c, provider: "twilio" }));
  expect(left).toMatchObject({ ok: true, data: { message: expect.stringContaining("connect Twilio again and press Move back for +13125550301, +13125550302.") } });
  expect(left.ok && left.data.message).toContain("could not be put back, so their texts and calls reach neither app");
  expect(g.one.sms_url).toBe(INBOUND); // still pointed here
  expect((ok(await admin.rpc("twilio_number_moves_of", { p_client_id: c }), "the moves") as unknown[]).length).toBe(2); // kept, for Move back
  twilio.failNumberUpdate = [];
  expect((await connect(c, g.account)).ok).toBe(true); // the CRM's own service again (Disconnect forgot the shared one)
  expect(await settingsOf(c)).toMatchObject({ twilio_service_shared: false });
  const listed = await as(owner, () => listTwilioNumbers({ client_id: c }));
  expect(listed).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: g.one.sid, action: "back" }, { provider_ref: g.two.sid, action: "back" }, { provider_ref: g.free.sid }] } });
  expect((await back(c, g.one)).ok).toBe(true);
  expect((await back(c, g.two)).ok).toBe(true);
  expect(g.one).toEqual(before.one);
  expect(g.two).toEqual(before.two);
  expect(g.service).toEqual(before.service);
});

test("I3: a move Twilio fails half-way offers Move back; a stored move whose number left the account is listed and cleared", async () => {
  const c = await client("F2-O half move");
  const g = await ghlAccount();
  expect((await connect(c, g.account)).ok).toBe(true);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  const one = snapshot(g.one);
  twilio.failNumberUpdate = [{ status: 500 }];
  expect(await move(c, g.one)).toEqual({ ok: false, error: "Twilio did not answer. Try again in a minute." });
  const listed = await as(owner, () => listTwilioNumbers({ client_id: c }));
  expect(listed).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: g.one.sid, action: "back" }, {}, {}], gone: [] } });
  expect((await back(c, g.one)).ok).toBe(true);
  expect(g.one).toEqual(one);
  // a stored move whose number is no longer in this account (released, or another account's) is listed with a way to clear it
  expect((await move(c, g.two)).ok).toBe(true);
  g.account.numbers = g.account.numbers.filter((n) => n.sid !== g.two.sid);
  g.service.numbers = g.service.numbers.filter((n) => n !== g.two.sid);
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { gone: [{ provider_ref: g.two.sid, e164: "+13125550302", was: "ghl.example.test" }] } });
  expect(await back(c, g.two)).toEqual({ ok: true, data: { e164: "+13125550302" } });
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { gone: [] } });
  expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: null }))).toMatchObject({ ok: true, data: { shared: false } }); // nothing blocks it now
});

test("m7b: a number Twilio does not fully re-point is put back and the move refused; m5: one another business holds is put back too", async () => {
  const c = await client("F2-O read back");
  const g = await ghlAccount();
  const app = `AP${hex()}`;
  g.one.sms_application_sid = app;
  expect((await connect(c, g.account)).ok).toBe(true);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  const one = snapshot(g.one);
  twilio.keepAppOnEmpty = true; // Twilio keeps the app although the move asked it to go
  expect(await move(c, g.one)).toEqual({ ok: false, error: "Twilio did not take the new settings for this number, so it was put back as it was. Check it in your Twilio Console." });
  expect(g.one).toEqual(one);
  expect(await numbersOf(c)).toEqual([]);
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: g.one.sid, action: "move" }, {}, {}] } });
  // fix round 2 (re-review N1): when putting it back fails too, the words say so and Move back is offered
  twilio.failNumberUpdate = [null, { status: 500 }]; // the move's update goes (and keeps the app), the put-back fails
  expect(await move(c, g.one)).toEqual({ ok: false, error: "Twilio did not take the new settings for this number, and putting it back failed too. Press Move back for it." });
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { numbers: [{ provider_ref: g.one.sid, action: "back" }, {}, {}] } });
  twilio.keepAppOnEmpty = false;
  expect((await back(c, g.one)).ok).toBe(true);
  expect(g.one).toEqual(one);
  // another business here already holds the number (two clients on one account): put back, then refused
  const other = await client("F2-O other holder");
  ok(await admin.from("phone_numbers").insert({ client_id: other, provider: "twilio", e164: g.two.phone_number, provider_ref: g.two.sid }).select("id"), "the other business's number");
  const two = snapshot(g.two);
  expect(await move(c, g.two)).toEqual({ ok: false, error: "This number is used by another business here." });
  expect(g.two).toEqual(two);
  expect(await as(owner, () => listTwilioNumbers({ client_id: c }))).toMatchObject({ ok: true, data: { numbers: [{}, { provider_ref: g.two.sid, action: "move" }, {}] } });
  twilio.failNumberUpdate = [null, { status: 500 }];
  expect(await move(c, g.two)).toEqual({ ok: false, error: "This number is used by another business here, and putting it back failed. Press Move back for it." });
});

test("N3: two presses at once on a free number record it once, as added by the CRM, so Move back takes it off the service again", async () => {
  const c = await client("F2-O two presses");
  const g = await ghlAccount();
  expect((await connect(c, g.account)).ok).toBe(true);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  const [free, service] = [snapshot(g.free), snapshot(g.service)];
  const [first, second] = await Promise.all([move(c, g.free), move(c, g.free)]);
  expect([first.ok, second.ok]).toEqual([true, true]);
  expect((await numbersOf(c)).map((n) => n.provider_ref)).toEqual([g.free.sid]);
  expect((ok(await admin.rpc("twilio_number_moves_of", { p_client_id: c }), "the moves") as { service_sid: string | null }[]).map((m) => m.service_sid)).toEqual([g.service.sid]);
  expect((await back(c, g.free)).ok).toBe(true);
  expect(g.free).toEqual(free);
  expect(g.service).toEqual(service);
});

test("m3: a number already on the shared service past Twilio's first page is not taken off it by Move back", async () => {
  const c = await client("F2-O paged");
  const g = await ghlAccount();
  expect((await connect(c, g.account)).ok).toBe(true);
  expect((await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).ok).toBe(true);
  twilio.servicePage = 1; // the app reads one page, so two looks as if it were on no service
  const service = snapshot(g.service);
  expect((await move(c, g.two)).ok).toBe(true);
  expect((await back(c, g.two)).ok).toBe(true);
  expect(g.service).toEqual(service); // GoHighLevel's number is still on GoHighLevel's service
});

test("m7a: a text with no MessagingServiceSid is found by the account and the number it was sent to; m7e: a re-pointed number is marked", async () => {
  const { c, g } = await sharedClient("F2-O no service sid");
  const sid = `SM${hex()}`;
  const fields = { MessageSid: sid, SmsSid: sid, AccountSid: g.account.sid, From: CALLER, To: g.one.phone_number, Body: "Hello", NumMedia: "0", ApiVersion: "2010-04-01" };
  expect((await signed(inboundRoute as never, INBOUND, fields, g.account.token)).status).toBe(200);
  expect(ok(await admin.from("messages").select("body, client_number").eq("client_id", c).eq("direction", "in"), "the text")).toEqual([{ body: "Hello", client_number: "+13125550301" }]);
  // a forged one is refused, and a number no client of that account holds gets the plain answer with nothing written
  expect((await signed(inboundRoute as never, INBOUND, { ...fields, MessageSid: `SM${hex()}` }, "0".repeat(32))).status).toBe(403);
  expect((await signed(inboundRoute as never, INBOUND, { ...fields, MessageSid: `SM${hex()}`, To: "+13125550399" }, g.account.token)).status).toBe(200);
  expect(ok(await admin.from("messages").select("id").eq("client_id", c).eq("direction", "in"), "the texts")).toHaveLength(1);
  // fix round 2 (re-review N5): two numbers with that e164 (one released and bought again elsewhere): nobody's, nothing written
  const other = await client("F2-O same number");
  ok(await admin.from("phone_numbers").insert({ client_id: other, provider: "twilio", e164: g.one.phone_number, provider_ref: `PN${hex()}` }).select("id"), "the same e164 again");
  expect((await signed(inboundRoute as never, INBOUND, { ...fields, MessageSid: `SM${hex()}` }, g.account.token)).status).toBe(200);
  expect(ok(await admin.from("messages").select("id").eq("client_id", c).eq("direction", "in"), "the texts")).toHaveLength(1);
  ok(await admin.from("phone_numbers").delete().eq("client_id", other).select("id"), "gone again");
  // a client in Deleted reached by its number records nothing but an opt-out (EN100)
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", c).select("id"), "in Deleted");
  expect((await signed(inboundRoute as never, INBOUND, { ...fields, MessageSid: `SM${hex()}`, Body: "Still there?" }, g.account.token)).status).toBe(200);
  expect(ok(await admin.from("messages").select("id").eq("client_id", c).eq("direction", "in"), "the texts")).toHaveLength(1);
  ok(await admin.from("clients").update({ deleted_at: null }).eq("id", c).select("id"), "back from Deleted");

  // GoHighLevel points the first number at itself again: the daily check marks it for Health; pointed here again, the mark goes
  g.one.sms_url = `${GHL}/sms`;
  await twilioAccountPoll.run({ db: scopedDb(admin, c), now: Date.now(), deadline: Date.now() + 20_000 } as never);
  const moves = async () => ok(await admin.rpc("twilio_number_moves_of", { p_client_id: c }), "read the moves") as { provider_ref: string; repointed: boolean }[];
  expect((await moves()).map((m) => [m.provider_ref, m.repointed])).toEqual([[g.one.sid, true], [g.two.sid, false]]);
  expect((await move(c, g.one)).ok).toBe(true); // Move here again
  expect((await moves()).map((m) => m.repointed)).toEqual([false, false]);
  // fix round 2 (re-review N6): calls pointed elsewhere count too, while the number takes calls here; Calls off is the owner's own choice
  g.two.voice_url = `${GHL}/voice`;
  await twilioAccountPoll.run({ db: scopedDb(admin, c), now: Date.now(), deadline: Date.now() + 20_000 } as never);
  expect((await moves()).map((m) => m.repointed)).toEqual([false, true]);
  const twoId = (await numbersOf(c)).find((n) => n.provider_ref === g.two.sid)!.id;
  expect(
    await as(owner, () => saveNumberCalls({ client_id: c, phone_number_id: twoId, voice_on: false, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: false, record_notice: "" })),
  ).toMatchObject({ ok: true });
  await twilioAccountPoll.run({ db: scopedDb(admin, c), now: Date.now(), deadline: Date.now() + 20_000 } as never);
  expect((await moves()).map((m) => m.repointed)).toEqual([false, false]);
});

test("a business with numbers on the CRM's own service cannot switch services until they are off it", async () => {
  const { clientId: c, account } = await ownClient("F2-O has numbers", 1);
  const other: MockService = { sid: `MG${hex()}`, friendly_name: "Registered", inbound_request_url: null, use_inbound_webhook_on_number: true, numbers: [] };
  account.services.push(other);
  expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: other.sid }))).toEqual({
    ok: false,
    error: "Numbers already text from the CRM's own Messaging Service here. Take them off it in your Twilio Console first, then disconnect Twilio, connect again and choose this service.",
  });
  expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: `MG${hex()}` }))).toMatchObject({ ok: false });
  expect((await settingsOf(c))!.twilio_service_shared).toBe(false);
});

test("credit repair stays off Twilio, and a demo agency changes nothing in an account", async () => {
  const cr = await client("F2-O credit repair", { pack_key: "credit-repair" });
  for (const result of [
    await as(owner, () => listTwilioNumbers({ client_id: cr })),
    await as(owner, () => listTwilioServices({ client_id: cr })),
    await as(owner, () => chooseTwilioService({ client_id: cr, service_sid: `MG${hex()}` })),
    await as(owner, () => moveTwilioNumber({ client_id: cr, provider_ref: `PN${hex()}` })),
    await as(owner, () => moveTwilioNumberBack({ client_id: cr, provider_ref: `PN${hex()}` })),
  ])
    expect(result).toEqual({ ok: false, error: NOT_FOR_PACK });

  const c = await client("F2-O demo");
  const g = await ghlAccount();
  expect((await connect(c, g.account)).ok).toBe(true);
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    const since = twilio.requests.length;
    // a demo agency never changes an outside account (EN004, as Connect); a typed demo client is refused too (refuseDemo)
    expect(await as(owner, () => chooseTwilioService({ client_id: c, service_sid: g.service.sid }))).toEqual({ ok: false, error: CODE_MESSAGES.EN004 });
    expect(await move(c, g.one)).toEqual({ ok: false, error: CODE_MESSAGES.EN004 });
    expect(writesTo(g.account, since)).toEqual([]);
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is not a demo");
  }
});
