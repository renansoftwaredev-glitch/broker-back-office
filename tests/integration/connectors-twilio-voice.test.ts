// Calls on the client's own Twilio numbers (engine Task 83), end to end against the local Supabase and the Twilio mock: an owner switches
// calls on for a number (its voice address set in the client's own account, the earlier one kept and put back when switched off, EN143);
// Twilio's signed voice requests (in, after, recorded, recording, status) build one call row by its CallSid whichever arrives (EN144),
// with its timeline line, its voicemail's RE id from the recording callback (EN142) and call.missed once; the missed-call template makes an
// alert in the app and a call-back task and sends no text (lawyer question 1 parked); the voicemail route streams the recording from the
// client's account through the member's access. Nothing reaches Twilio: TWILIO_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { GET as voicemailRoute } from "@/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route";
import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { attachTwilioNumbers, connectTwilio, disconnectProvider, saveNumberCalls } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { loadAllPacks } from "@/lib/packs/load";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, trackTestTrigger, webhookFailures } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockAccount, type MockNumber, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CALLER = "+12125550177";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const hex = () => randomUUID().replaceAll("-", "");
const callSid = () => `CA${hex()}`;

// A client with its own connected Twilio account and one number texting through Trifecta, calls switched on with `forward` numbers.
async function callingClient(name: string, forward: string[] = []): Promise<{ clientId: number; account: MockAccount; number: MockNumber; numberId: number }> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: clientId } });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  expect(await save(clientId, numberId, { voice_on: true, forward_to: forward })).toEqual({ ok: true, data: { voice_on: true } });
  return { clientId, account, number, numberId };
}
const save = (
  clientId: number,
  numberId: number,
  change: { voice_on: boolean; forward_to?: string[]; voicemail_greeting?: string | null; record_calls?: boolean; record_notice?: string },
  member = owner,
) => as(member, () => saveNumberCalls({ client_id: clientId, phone_number_id: numberId, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: false, record_notice: "", ...change }));

// Twilio's request to one voice step, signed with `token` (the client's own, unless a test says otherwise) over the address and every field.
async function voice(step: string, fields: Record<string, string>, token: string | null) {
  const url = `${APP}/api/hooks/twilio/voice/${step}`;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, url, fields);
  const response = await voiceRoute(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) });
  return { status: response.status, type: response.headers.get("content-type"), body: await response.text() };
}
const callFields = (account: MockAccount, number: MockNumber, sid: string, extra: Record<string, string> = {}) => ({
  AccountSid: account.sid,
  CallSid: sid,
  From: CALLER,
  To: number.phone_number,
  Direction: "inbound",
  CallStatus: "ringing",
  ApiVersion: "2010-04-01",
  ...extra,
});
// Twilio's recordingStatusCallback: only the fields task-83-verify.md row 27 lists (no To, no From)
const recordingFields = (account: MockAccount, sid: string, recording: string, seconds: string) => ({
  AccountSid: account.sid,
  CallSid: sid,
  RecordingSid: recording,
  RecordingUrl: `https://api.twilio.com/2010-04-01/Accounts/${account.sid}/Recordings/${recording}`,
  RecordingStatus: "completed",
  RecordingDuration: seconds,
  RecordingChannels: "1",
  RecordingSource: "RecordVerb",
});
// The forwarded leg's status callback for "answered" (<Number statusCallbackEvent="answered">): the child call's own CallSid, its parent's
// as ParentCallSid, and To the forward number (the NUM page: every TwiML request parameter plus CallSid, ParentCallSid, CallStatus ...)
const legFields = (account: MockAccount, parent: string, forward: string) => ({
  AccountSid: account.sid,
  CallSid: callSid(),
  ParentCallSid: parent,
  CallStatus: "in-progress",
  From: CALLER,
  To: forward,
  Direction: "outbound-dial",
  ApiVersion: "2010-04-01",
  CallbackSource: "call-progress-events",
  SequenceNumber: "0",
});
const callOf = async (sid: string) =>
  (await admin.from("calls").select("client_id, contact_id, phone_number_id, direction, answered, duration_seconds, voicemail_ref, voicemail_seconds").eq("provider_call_id", sid).maybeSingle()).data;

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
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  // no log line holds an Auth Token, a caller's number or a recording address (carry 4): codes and ids only
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(text).not.toContain(account.token);
  expect(text).not.toContain(CALLER);
  expect(text).not.toMatch(/Recordings|\.mp3/);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
// a zone where texts may go now (the quiet window is 09:00-20:00, Sundays from 12:00)
const zoneWhere = (from: number, to: number) => {
  const zone = ZONES.find((z) => hourIn(z) >= from && hourIn(z) <= to);
  if (!zone) throw new Error(`no zone is between ${from}:00 and ${to}:59 now`);
  return zone;
};
const openZone = () => zoneWhere(12, 18);
const nightZone = () => zoneWhere(0, 6); // inside the quiet window, so a text waits

const missedCount = async (clientId: number) => fx.missedCalls(clientId);

test("switching calls on sets the number's voice address in the client's account, and off clears it", async () => {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Calls on ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, "+13125550160");
  number.voice_url = "https://handler.twilio.com/twiml/EHbefore";
  number.voice_method = "GET";
  await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }));
  await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }));
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;

  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["+13125550100", " +13125550101 "], voicemail_greeting: "Thanks for calling." })).toEqual({ ok: true, data: { voice_on: true } });
  expect(number).toMatchObject({
    voice_url: `${APP}/api/hooks/twilio/voice/in`,
    voice_method: "POST",
    status_callback: `${APP}/api/hooks/twilio/voice/status`,
    status_callback_method: "POST",
    // EN145: the inbound step's own fallback, a plain apology
    voice_fallback_url: `${APP}/api/hooks/twilio/voice/fallback`,
  });
  expect(ok(await admin.from("phone_numbers").select("voice_on, forward_to, ring_seconds, voicemail_greeting").eq("id", numberId).single(), "read")).toEqual({
    voice_on: true,
    forward_to: ["+13125550100", "+13125550101"],
    ring_seconds: 20,
    voicemail_greeting: "Thanks for calling.",
  });
  // a second save keeps the address that answered before Trifecta, not Trifecta's own
  expect(await save(clientId, numberId, { voice_on: true })).toEqual({ ok: true, data: { voice_on: true } });
  const audits = ok(await admin.from("audit_log").select("action, object_id, after").eq("client_id", clientId).eq("action", "messaging.number_calls_set"), "read the audit");
  expect(audits).toEqual([
    { action: "messaging.number_calls_set", object_id: String(numberId), after: null },
    { action: "messaging.number_calls_set", object_id: String(numberId), after: null },
  ]);

  expect(await save(clientId, numberId, { voice_on: false })).toEqual({ ok: true, data: { voice_on: false } });
  // EN143: switched off, the number answers as it did before, never blank
  expect(number).toMatchObject({ voice_url: "https://handler.twilio.com/twiml/EHbefore", voice_method: "GET", status_callback: "", voice_fallback_url: "" });

  // a forward number that is not E.164, a fourth one, a ring time out of range: refused in words, nothing sent to Twilio
  const before = twilio.requests.length;
  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["3125550100"] })).toMatchObject({ ok: false, fieldErrors: { "forward_to.0": expect.stringContaining("+") } });
  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["+13125550100", "+13125550101", "+13125550102", "+13125550103"] })).toMatchObject({ ok: false });
  expect(await as(owner, () => saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, forward_to: [], ring_seconds: 5, voicemail_greeting: null, record_calls: false, record_notice: "" }))).toMatchObject({
    ok: false,
    fieldErrors: { ring_seconds: "Ring for 10 to 60 seconds." },
  });
  expect(twilio.requests.length).toBe(before);
  // staff cannot change call settings
  const staff = await fx.member("staff", [clientId]);
  expect(await save(clientId, numberId, { voice_on: true }, staff)).toMatchObject({ ok: false });
});

// Task C174 (C169, the R4b-4 re-review's n4): a forward number is a call too. On save it passes the call rule with the client's "Allow calls
// to other countries" (refused in words, before Twilio is asked); one the switch no longer allows stays stored and is not rung.
test("a forward number abroad is refused on save unless calls to other countries are allowed, and is not rung once they are not", async () => {
  const { clientId, account, number, numberId } = await callingClient("Forward abroad", ["+13125550100"]);
  const before = twilio.requests.length;
  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["+13125550100", "+442079460958"] })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { "forward_to.1": "Calls go to US and Canada numbers only. An owner can allow calls to other countries on this page." },
  });
  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["+19005550100"] })).toMatchObject({
    ok: false,
    fieldErrors: { "forward_to.0": "Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called." },
  });
  expect(twilio.requests.length).toBe(before);
  superuserExec(`update public.messaging_settings set calls_abroad = true where client_id = ${clientId}`); // the owner's switch (phone-numbers.test.ts)
  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["+13125550100", "+442079460958"] })).toEqual({ ok: true, data: { voice_on: true } });
  const dialled = (body: string) => [...body.matchAll(/<Number [^>]*>([^<]+)<\/Number>/g)].map((m) => m[1]);
  expect(dialled((await voice("in", callFields(account, number, callSid()), account.token)).body)).toEqual(["+13125550100", "+442079460958"]);
  superuserExec(`update public.messaging_settings set calls_abroad = false where client_id = ${clientId}`);
  expect(ok(await admin.from("phone_numbers").select("forward_to").eq("id", numberId).single(), "read the number").forward_to).toEqual(["+13125550100", "+442079460958"]);
  expect(dialled((await voice("in", callFields(account, number, callSid()), account.token)).body)).toEqual(["+13125550100"]);
});

test("a switch-on the database cannot save puts the number's earlier call setup back in Twilio (EN143)", async () => {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Calls refused ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, "+13125550163", { voice_url: "https://handler.twilio.com/twiml/EHkeep" });
  await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }));
  await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }));
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  const allow = fx.refuseNumberChanges(clientId);
  try {
    expect(await save(clientId, numberId, { voice_on: true })).toMatchObject({ ok: false });
  } finally {
    allow();
  }
  expect(number.voice_url).toBe("https://handler.twilio.com/twiml/EHkeep");
  expect(ok(await admin.from("phone_numbers").select("voice_on").eq("id", numberId).single(), "read").voice_on).toBe(false);
});

test("a number on a Twilio app or trunk is refused in words, and nothing changes there", async () => {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Calls app ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, "+13125550161");
  number.voice_application_sid = `AP${hex()}`;
  await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }));
  await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }));
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  expect(await save(clientId, numberId, { voice_on: true })).toEqual({
    ok: false,
    error: "This number's calls are set up elsewhere in Twilio (an app or a trunk). Clear that in Twilio first.",
  });
  expect(number.voice_url).toBe("");
  expect(ok(await admin.from("phone_numbers").select("voice_on").eq("id", numberId).single(), "read").voice_on).toBe(false);
});

test("an answered forwarded call is on the timeline and starts nothing", async () => {
  const { clientId, account, number, numberId } = await callingClient("Answered", ["+13125550100", "+13125550101"]);
  const known = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: CALLER }).select("id").single(), "make a contact").id;
  const sid = callSid();
  const answer = await voice("in", callFields(account, number, sid), account.token);
  expect(answer).toMatchObject({ status: 200, type: "text/xml" });
  expect(answer.body).toContain(`<Dial timeout="20" action="${APP}/api/hooks/twilio/voice/after"><Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">+13125550100</Number><Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">+13125550101</Number></Dial>`);
  expect((await voice("after", callFields(account, number, sid, { DialCallStatus: "completed", DialCallDuration: "170" }), account.token)).body).toContain("<Hangup/>");
  expect((await voice("status", callFields(account, number, sid, { CallStatus: "completed", CallDuration: "180" }), account.token)).status).toBe(200);
  expect(await callOf(sid)).toEqual({ client_id: clientId, contact_id: known, phone_number_id: numberId, direction: "in", answered: true, duration_seconds: 180, voicemail_ref: null, voicemail_seconds: null });
  const lines = ok(await admin.from("activities").select("type, body").eq("contact_id", known), "read the timeline");
  expect(lines).toEqual([{ type: "call", body: { call_id: expect.any(Number) } }]);
  expect(await missedCount(clientId)).toBe(0);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", clientId), "contacts")).toHaveLength(1); // the caller was found, not added
});

test("an unanswered call plays the greeting, keeps the voicemail id and emits call.missed once", async () => {
  const { clientId, account, number } = await callingClient("Voicemail", ["+13125550100"]);
  const known = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: CALLER }).select("id").single(), "make a contact").id;
  const sid = callSid();
  await voice("in", callFields(account, number, sid), account.token);
  const after = await voice("after", callFields(account, number, sid, { DialCallStatus: "no-answer" }), account.token);
  expect(after.body).toContain("Please leave a message after the tone.</Say>");
  expect(after.body).toContain(`<Record maxLength="120" playBeep="true" action="${APP}/api/hooks/twilio/voice/recorded" recordingStatusCallback="${APP}/api/hooks/twilio/voice/recording"/>`);
  expect(await missedCount(clientId)).toBe(1);
  // the Record action has no RecordingSid (task-83-verify.md row 25): nothing is read from it
  expect((await voice("recorded", callFields(account, number, sid, { RecordingUrl: "https://api.twilio.com/x", RecordingDuration: "44", Digits: "hangup" }), account.token)).body).toContain("<Hangup/>");
  expect((await callOf(sid))?.voicemail_ref).toBeNull();
  const recording = `RE${hex()}`;
  expect((await voice("recording", recordingFields(account, sid, recording, "42"), account.token)).status).toBe(200);
  // the end of the call, twice (a retry): still one missed call
  for (let i = 0; i < 2; i++) await voice("status", callFields(account, number, sid, { CallStatus: "completed", CallDuration: "61" }), account.token);
  expect(await callOf(sid)).toMatchObject({ contact_id: known, answered: false, duration_seconds: 61, voicemail_ref: recording, voicemail_seconds: 42 });
  expect(await missedCount(clientId)).toBe(1);
});

test("a recording request without To stores the RE id, and is refused when signed with another token; an unknown call changes nothing (C1)", async () => {
  const { account, number } = await callingClient("Recording only");
  const sid = callSid();
  await voice("in", callFields(account, number, sid), account.token);
  const recording = `RE${hex()}`;
  const other = twilio.addAccount();
  expect((await voice("recording", recordingFields(account, sid, recording, "30"), other.token)).status).toBe(403);
  // Ruling EN236: another account's request gets the one answer of an unknown call, never a refusal
  expect(await voice("recording", { ...recordingFields(account, sid, recording, "30"), AccountSid: other.sid }, account.token)).toEqual({
    status: 200,
    type: "text/xml",
    body: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
  });
  expect((await voice("recording", recordingFields(account, callSid(), recording, "30"), account.token)).status).toBe(200); // Task 92: as unknown
  expect((await callOf(sid))?.voicemail_ref).toBeNull();
  expect((await voice("recording", recordingFields(account, sid, recording, "30"), account.token)).status).toBe(200);
  expect(await callOf(sid)).toMatchObject({ voicemail_ref: recording, voicemail_seconds: 30 });
});

test("each forward number reports its answer, so a caller who hangs up first is not a missed call (I1)", async () => {
  const { clientId, account, number } = await callingClient("Answered leg", ["+13125550100", "+13125550101"]);
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: CALLER }).select("id").single(), "make a contact");
  const sid = callSid();
  const answer = await voice("in", callFields(account, number, sid), account.token);
  expect(answer.body).toContain(`<Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">+13125550100</Number>`);
  // the forward phone picks up; the caller hangs up first: the end of the call comes, and no Dial action
  expect((await voice("leg", legFields(account, sid, "+13125550100"), account.token)).status).toBe(200);
  await voice("status", callFields(account, number, sid, { CallStatus: "completed", CallDuration: "95" }), account.token);
  expect(await callOf(sid)).toMatchObject({ answered: true, duration_seconds: 95 });
  expect(await missedCount(clientId)).toBe(0);
  // the end of the call before the Dial's action on an answered call: still not missed
  const second = callSid();
  await voice("in", callFields(account, number, second), account.token);
  await voice("leg", legFields(account, second, "+13125550101"), account.token);
  await voice("status", callFields(account, number, second, { CallStatus: "completed", CallDuration: "40" }), account.token);
  await voice("after", callFields(account, number, second, { DialCallStatus: "completed" }), account.token);
  expect(await callOf(second)).toMatchObject({ answered: true });
  expect(await missedCount(clientId)).toBe(0);
  // a leg signed with another token is refused; one for an unknown call gets the one answer (Task 92); neither changes anything
  const third = callSid();
  await voice("in", callFields(account, number, third), account.token);
  expect((await voice("leg", legFields(account, third, "+13125550100"), twilio.addAccount().token)).status).toBe(403);
  expect((await voice("leg", legFields(account, callSid(), "+13125550100"), account.token)).status).toBe(200); // Task 92: as unknown
  expect((await callOf(third))?.answered).toBeNull();
});

test("a call that ends at the greeting with no forward number is missed, from the end-of-call callback alone", async () => {
  const { clientId, account, number } = await callingClient("Greeting only");
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: CALLER }).select("id").single(), "make a contact");
  const sid = callSid();
  const answer = await voice("in", callFields(account, number, sid), account.token);
  expect(answer.body).not.toContain("<Dial");
  expect(answer.body).toContain("You&apos;ve reached");
  expect(await missedCount(clientId)).toBe(0);
  await voice("status", callFields(account, number, sid, { CallStatus: "completed", CallDuration: "4" }), account.token);
  expect(await callOf(sid)).toMatchObject({ answered: false, duration_seconds: 4, voicemail_ref: null });
  expect(await missedCount(clientId)).toBe(1);
});

test("a missed call from an unknown number creates a contact through prepareImportRows", async () => {
  const { clientId, account, number } = await callingClient("Unknown caller");
  const sid = callSid();
  await voice("in", callFields(account, number, sid), account.token);
  const made = ok(await admin.from("contacts").select("id, phone, source, imported_at, first_name").eq("client_id", clientId), "read contacts");
  expect(made).toEqual([{ id: expect.any(Number), phone: CALLER, source: "Phone call", imported_at: null, first_name: null }]);
  expect((await callOf(sid))?.contact_id).toBe(made[0]!.id);
  // the import emits nothing (EN35): a new caller starts no "Contact created" run, only the missed call does
  await voice("status", callFields(account, number, sid, { CallStatus: "no-answer", CallDuration: "0" }), account.token);
  expect(await missedCount(clientId)).toBe(1);
});

test("a withheld caller is logged and starts nothing", async () => {
  const { clientId, account, number } = await callingClient("Withheld", ["+13125550100"]);
  const sid = callSid();
  const answer = await voice("in", callFields(account, number, sid, { From: "anonymous" }), account.token);
  expect(answer.body).toContain("<Dial"); // the same answer
  await voice("after", callFields(account, number, sid, { From: "anonymous", DialCallStatus: "busy" }), account.token);
  await voice("status", callFields(account, number, sid, { From: "anonymous", CallStatus: "completed", CallDuration: "9" }), account.token);
  expect(await callOf(sid)).toMatchObject({ contact_id: null, answered: false });
  expect(ok(await admin.from("contacts").select("id").eq("client_id", clientId), "contacts")).toEqual([]);
  expect(await missedCount(clientId)).toBe(0);
});

test("a voice webhook signed with another client's token is refused", async () => {
  const { clientId, account, number } = await callingClient("Signed");
  const other = twilio.addAccount();
  const sid = callSid();
  expect((await voice("in", callFields(account, number, sid), other.token)).status).toBe(403);
  expect((await voice("in", callFields(account, number, sid), null)).status).toBe(403);
  // Ruling EN236: another account's AccountSid gets the plain answer of an unknown number before the signature is checked (a 403 would
  // tell anyone which public numbers are Trifecta clients); only the client's own AccountSid with a bad signature is refused
  expect((await voice("in", callFields(account, number, sid, { AccountSid: other.sid }), account.token)).status).toBe(200);
  expect(await callOf(sid)).toBeNull();
  expect(ok(await admin.from("contacts").select("id").eq("client_id", clientId), "contacts")).toEqual([]);
  expect(await webhookFailures("twilio", String(clientId), 1)).toBe(1); // Task 89 (review I2): the signed refusal only
});

// Task 92 (no oracle): a number Trifecta does not manage, one with calls switched off, one whose client has no Twilio account or token, and
// a call no step knows get what a Deleted client's number gets (the next test), whatever the request holds, and nothing is written or
// counted
test("a call to a number Trifecta does not manage, with calls off, or with no Twilio account or token gets the plain answer", async () => {
  const { account, number, clientId, numberId } = await callingClient("Unmanaged");
  const sid = callSid();
  const plain = { status: 200, type: "text/xml", body: '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna" language="en-US">This number is not taking calls right now.</Say></Response>' };
  const empty = { status: 200, type: "text/xml", body: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>' };
  const other = twilio.addAccount();
  for (const token of [account.token, other.token, null]) expect(await voice("in", callFields(account, number, sid, { To: "+13125559999" }), token)).toEqual(plain);
  // a number of the client with calls switched off takes none either
  expect(await save(clientId, numberId, { voice_on: false })).toMatchObject({ ok: true });
  for (const token of [account.token, other.token, null]) expect(await voice("in", callFields(account, number, sid), token)).toEqual(plain);
  // a recording or a forward leg for a call no step recorded
  expect(await voice("recording", recordingFields(account, callSid(), `RE${hex()}`, "30"), account.token)).toEqual(empty);
  expect(await voice("leg", legFields(account, callSid(), "+13125550100"), null)).toEqual(empty);
  expect(await callOf(sid)).toBeNull();
  // a client with no Twilio account (Disconnect clears it), or with no saved token
  const noAccount = await callingClient("Unmanaged no account");
  ok(await admin.from("messaging_settings").update({ twilio_account_sid: null }).eq("client_id", noAccount.clientId).select("client_id"), "drop the account");
  const noToken = await callingClient("Unmanaged no token");
  ok(await admin.from("connections").update({ vault_secret_name: null }).eq("client_id", noToken.clientId).eq("provider", "twilio").select("id"), "drop the token");
  for (const c of [noAccount, noToken]) {
    for (const token of [c.account.token, other.token, null]) {
      expect(await voice("in", callFields(c.account, c.number, sid), token)).toEqual(plain);
      expect(await voice("status", callFields(c.account, c.number, sid, { CallStatus: "completed", CallDuration: "9" }), token)).toEqual(empty);
    }
    expect(await webhookFailures("twilio", String(c.clientId))).toBe(0);
  }
  expect(await callOf(sid)).toBeNull();
  // the fallback answers a plain apology and reads nothing (EN145)
  const fallback = await voice("fallback", { CallSid: sid }, null);
  expect(fallback).toMatchObject({ status: 200, type: "text/xml" });
  expect(fallback.body).toContain("Sorry, we cannot take your call right now. Please try again later.");
});

// Task 92 (C81): a step that fails the same way on every retry (SQLSTATE class 22 or 23) answers 200 with the fallback's own words (what
// a 500 would have made Twilio fetch), its code logged, and still counts under "app"
test("a call step that fails the same way every time answers the fallback's words with a logged code", async () => {
  const { clientId, account, number } = await callingClient("Settled failure");
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  const fn = `test_voice_fail_${clientId}`;
  trackTestTrigger(fn, "calls");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '22001'; end $f$`);
  superuserExec(`create trigger ${fn} before insert on public.calls for each row when (new.client_id = ${clientId}) execute function public.${fn}()`);
  try {
    const sid = callSid();
    const answer = await voice("in", callFields(account, number, sid), account.token);
    expect(answer).toMatchObject({ status: 200, type: "text/xml" });
    expect(answer.body).toContain("Sorry, we cannot take your call right now. Please try again later.");
    expect(JSON.stringify(logged)).toContain("DB_22001");
    expect(await webhookFailures("twilio", "app", 1)).toBe(1);
    expect(await callOf(sid)).toBeNull();
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.calls`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  }
});

// Ruling EN236 (Task 92-1 review I1): a live client's number asked with another AccountSid, and a number Trifecta does not manage, get
// byte-identical answers (status, headers, body) on every step, signed or not, so a probe cannot tell which numbers are Trifecta clients
test("a live client's number with another AccountSid answers exactly as an unknown number does", async () => {
  const { clientId, account, number } = await callingClient("Probe");
  const other = twilio.addAccount();
  const raw = async (step: string, fields: Record<string, string>, token: string | null) => {
    const url = `${APP}/api/hooks/twilio/voice/${step}`;
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (token) headers["x-twilio-signature"] = twilioSignature(token, url, fields);
    const response = await voiceRoute(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) });
    return { status: response.status, headers: [...response.headers.entries()].sort(), body: await response.text() };
  };
  for (const step of ["in", "status", "after"]) {
    for (const token of [other.token, null]) {
      const sid = callSid();
      const live = await raw(step, callFields(account, number, sid, { AccountSid: other.sid, CallStatus: "completed" }), token);
      const unknown = await raw(step, callFields(other, number, sid, { AccountSid: other.sid, To: "+13125559999", CallStatus: "completed" }), token);
      expect(live, `${step} ${token ? "signed" : "unsigned"}`).toEqual(unknown);
      expect(live.status).toBe(200);
    }
  }
  expect(ok(await admin.from("calls").select("id").eq("client_id", clientId), "calls")).toEqual([]);
  expect(await webhookFailures("twilio", String(clientId))).toBe(0);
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

// Fix round 3 (re-review R1-I1): a live client's number asked with another AccountSid is answered after the same one lookup as a number
// Trifecta does not manage, on every step, so the time an answer takes cannot tell them apart either
test("a live number with another AccountSid makes the same one database request as an unknown number", async () => {
  const { account, number } = await callingClient("Probe requests");
  const other = twilio.addAccount();
  const sid = callSid();
  expect((await voice("in", callFields(account, number, sid), account.token)).status).toBe(200); // a call `in` recorded, for the by-call steps
  await new Promise((resolve) => setTimeout(resolve, 500)); // its health write (after the answer) is not counted below
  for (const step of ["in", "status", "after"]) {
    const live = await restCalls(() => voice(step, callFields(account, number, callSid(), { AccountSid: other.sid, CallStatus: "completed" }), null));
    const unknown = await restCalls(() => voice(step, callFields(other, number, callSid(), { AccountSid: other.sid, To: "+13125559999", CallStatus: "completed" }), null));
    expect([step, live, unknown]).toEqual([step, 1, 1]);
  }
  const liveCall = await restCalls(() => voice("recording", { ...recordingFields(account, sid, `RE${hex()}`, "30"), AccountSid: other.sid }, null));
  const unknownCall = await restCalls(() => voice("recording", { ...recordingFields(account, callSid(), `RE${hex()}`, "30"), AccountSid: other.sid }, null));
  expect([liveCall, unknownCall]).toEqual([1, 1]);
});

test("a call to a Deleted client's number gets a plain answer and nothing is written", async () => {
  const { clientId, account, number } = await callingClient("Deleted calls");
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString(), deleted_from_status: "active", status: "archived" }).eq("id", clientId).select("id"), "delete the client");
  const sid = callSid();
  const answer = await voice("in", callFields(account, number, sid), account.token);
  expect(answer.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna" language="en-US">This number is not taking calls right now.</Say></Response>');
  expect(await callOf(sid)).toBeNull();
  expect(ok(await admin.from("contacts").select("id").eq("client_id", clientId), "contacts")).toEqual([]);
});

test("the missed-call template makes one app alert and one call-back task, sends no text, and a second missed call within 20 minutes starts nothing", async () => {
  const { clientId, account, number } = await callingClient("Template");
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, hvac.workflows!.missed_call_text_back!.definition as WorkflowDefinition);
  const missed = async () => {
    const sid = callSid();
    await voice("in", callFields(account, number, sid), account.token);
    await voice("status", callFields(account, number, sid, { CallStatus: "completed", CallDuration: "3" }), account.token);
  };
  await missed();
  for (let i = 0; i < 3; i++) await tick();
  const alerts = ok(await admin.from("notifications").select("user_id, text").eq("client_id", clientId), "read the alerts");
  // nobody is assigned to a new caller, so the owners and admins are told
  expect(alerts).toEqual([{ user_id: owner.id, text: `Missed call from ${CALLER}. Call back within 5 minutes.` }]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", clientId), "read the tasks")).toEqual([{ title: `Call back ${CALLER}` }]);
  expect(ok(await admin.from("messages").select("id").eq("client_id", clientId), "read the messages")).toEqual([]);
  expect(twilio.requests.filter((r) => /Messages\.json$/.test(r.path))).toEqual([]);
  const run = ok(await admin.from("enrollments").select("status, node_id").eq("workflow_id", workflowId), "read the runs");
  expect(run).toEqual([{ status: "active", node_id: "n_quiet001" }]);

  await missed();
  for (let i = 0; i < 2; i++) await tick();
  expect(ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId), "read the runs")).toHaveLength(1);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", clientId), "read the tasks")).toHaveLength(1);
  expect(ok(await admin.from("notifications").select("repeats").eq("client_id", clientId), "read the alerts")).toEqual([{ repeats: 1 }]);
});

test("the voicemail address streams the recording from the client's account, says when it is still processed, and is 404 to anyone else", async () => {
  const { clientId, account, number } = await callingClient("Playback");
  const sid = callSid();
  await voice("in", callFields(account, number, sid), account.token);
  const recording = `RE${hex()}`;
  await voice("recording", recordingFields(account, sid, recording, "12"), account.token);
  const callId = ok(await admin.from("calls").select("id").eq("provider_call_id", sid).single(), "read the call").id;
  const play = (member: Member, client = clientId, call = callId) =>
    as(member, () => voicemailRoute(new Request(`${APP}/clients/${client}/calls/${call}/voicemail`), { params: Promise.resolve({ clientId: String(client), callId: String(call) }) }));

  // still being processed at Twilio (no media yet): words, not an error page
  const early = await play(owner);
  expect(early.status).toBe(503);
  expect(await early.text()).toBe("The voicemail is still being processed. Try again in a minute.");

  const audio = Buffer.from("ID3 fake mp3 bytes");
  twilio.recordings.set(recording, { account: account.sid, status: "completed", body: audio });
  const response = await play(owner);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("audio/mpeg");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(audio);
  // fetched with the client's own account, never sent to the browser as a Twilio address
  expect(twilio.requests.filter((r) => r.path.endsWith(`/Recordings/${recording}.mp3`)).map((r) => r.account)).toEqual([account.sid, account.sid]);

  // larger than the cap: never passed on
  twilio.recordings.set(recording, { account: account.sid, status: "completed", body: Buffer.alloc(10 * 1024 * 1024 + 1) });
  const large = await play(owner);
  expect(large.status).toBe(502);
  expect(await large.text()).toBe("This voicemail is too large to play here. Play it in your Twilio Console.");

  // a member of another agency, or another client's id in the address: 404, and Twilio is not asked
  const asked = twilio.requests.length;
  const outsider = await Fixture.create(admin);
  try {
    const stranger = await outsider.owner();
    expect((await play(stranger)).status).toBe(404);
  } finally {
    await outsider.cleanup();
  }
  const otherClient = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Other ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  expect((await play(owner, otherClient)).status).toBe(404);
  expect((await play(owner, clientId, 999_999_999)).status).toBe(404);
  expect(twilio.requests.length).toBe(asked);
});

test("after a number joins texting, a changed voice address is reported (EN143)", async () => {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Read back ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, "+13125550162");
  await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }));
  twilio.voiceOnAttach = "https://demo.twilio.com/welcome/voice/";
  try {
    expect(await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).toEqual({
      ok: true,
      data: { attached: ["+13125550162"], elsewhere: [], voice_changed: ["+13125550162"] },
    });
  } finally {
    twilio.voiceOnAttach = null;
  }
});

test("a refused disconnect changes nothing at Twilio (M6)", async () => {
  const { clientId, number } = await callingClient("Disconnect refused");
  const allow = fx.refuseDisconnect(clientId);
  try {
    expect(await as(owner, () => disconnectProvider({ client_id: clientId, provider: "twilio" }))).toMatchObject({ ok: false });
  } finally {
    allow();
  }
  expect(number).toMatchObject({ voice_url: `${APP}/api/hooks/twilio/voice/in`, status_callback: `${APP}/api/hooks/twilio/voice/status` });
});

test("disconnecting Twilio puts each number's calls back as they were", async () => {
  const { clientId, number } = await callingClient("Disconnect calls");
  expect(number.voice_url).toBe(`${APP}/api/hooks/twilio/voice/in`);
  expect(await as(owner, () => disconnectProvider({ client_id: clientId, provider: "twilio" }))).toMatchObject({ ok: true });
  expect(number).toMatchObject({ voice_url: "", status_callback: "", voice_fallback_url: "" });
});

// ---------------------------------------------------------------- Task 93: missed-call text-back and call recording

// The missed-call template switched on for a client that texts (A2P approved), and a missed call from CALLER, whose new contact is put in
// a zone where texts may go now (the caller's area code would pick New York, which may be in its quiet hours while the test runs).
async function textBackClient(name: string, zone = openZone) {
  const c = await callingClient(name);
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", c.clientId).select("client_id"), "approve A2P");
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  const { workflowId } = await publishWorkflow(fx, { id: c.clientId }, hvac.workflows!.missed_call_text_back!.definition as WorkflowDefinition);
  const missed = async () => {
    const sid = callSid();
    await voice("in", callFields(c.account, c.number, sid), c.account.token);
    ok(await admin.from("contacts").update({ timezone: zone() }).eq("client_id", c.clientId).eq("phone", CALLER).select("id"), "set the zone");
    await voice("status", callFields(c.account, c.number, sid, { CallStatus: "completed", CallDuration: "3" }), c.account.token);
  };
  const texts = () => twilio.requests.filter((r) => r.account === c.account.sid && /Messages\.json$/.test(r.path));
  return { ...c, workflowId, missed, texts };
}

test("a missed call gets the alert and the call-back task, then one text back through Twilio with one STOP line; a second missed call within 20 minutes gets none", async () => {
  const c = await textBackClient("Text back");
  await c.missed();
  for (let i = 0; i < 3; i++) await tick();
  expect(c.texts()).toHaveLength(1);
  const sent = ok(await admin.from("messages").select("channel, purpose, status, body").eq("client_id", c.clientId), "read the messages");
  expect(sent).toEqual([{ channel: "sms", purpose: "transactional", status: expect.any(String), body: expect.stringMatching(/^Sorry we missed your call at .+\. How can we help\? Reply STOP to opt out\.$/) }]);
  expect(sent[0]!.body?.match(/Reply STOP/g)).toHaveLength(1); // the template's own line; the send path does not add a second (review M2)
  expect(ok(await admin.from("consents").select("source, status").eq("client_id", c.clientId), "read the consents")).toEqual([{ source: "missed_call", status: "granted" }]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.clientId), "read the tasks")).toEqual([{ title: `Call back ${CALLER}` }]);

  await c.missed();
  for (let i = 0; i < 2; i++) await tick();
  expect(c.texts()).toHaveLength(1);
  expect(ok(await admin.from("enrollments").select("id").eq("workflow_id", c.workflowId), "read the runs")).toHaveLength(1);
});

test("a missed call in quiet hours gives the alert and the call-back task at once, and the text waits (review I1)", async () => {
  const c = await textBackClient("Text back quiet", nightZone);
  await c.missed();
  for (let i = 0; i < 3; i++) await tick();
  expect(ok(await admin.from("notifications").select("text").eq("client_id", c.clientId), "read the alerts")).toEqual([{ text: `Missed call from ${CALLER}. Call back within 5 minutes.` }]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.clientId), "read the tasks")).toEqual([{ title: `Call back ${CALLER}` }]);
  expect(c.texts()).toEqual([]);
  const run = ok(await admin.from("enrollments").select("status, node_id, error_code").eq("workflow_id", c.workflowId), "read the run");
  expect(run).toEqual([{ status: "active", node_id: "n_sorry001", error_code: "QUIET_HOURS" }]);
});

test("a caller who texted STOP gets no text back, and still gets the alert and the call-back task", async () => {
  const c = await textBackClient("Text back STOP");
  ok(await admin.rpc("sms_opt_out", { p_client_id: c.clientId, p_phone: CALLER, p_source: "stop" }), "the caller texted STOP");
  await c.missed();
  for (let i = 0; i < 3; i++) await tick();
  expect(c.texts()).toEqual([]);
  expect(ok(await admin.from("consents").select("source").eq("client_id", c.clientId).eq("source", "missed_call"), "read the consents")).toEqual([]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c.clientId), "read the tasks")).toEqual([{ title: `Call back ${CALLER}` }]);
});

test("recording on: the caller hears the notice first, the forwarded call is recorded, and the recording plays only through the member's route", async () => {
  const { clientId, account, number, numberId } = await callingClient("Recording", ["+13125550100"]);
  expect(await save(clientId, numberId, { voice_on: true, forward_to: ["+13125550100"], record_calls: true, record_notice: "This call may be recorded." })).toEqual({
    ok: true,
    data: { voice_on: true },
  });
  const sid = callSid();
  const answer = await voice("in", callFields(account, number, sid), account.token);
  expect(answer.body).toMatch(/^<\?xml[^>]*><Response><Say [^>]*>This call may be recorded\.<\/Say><Dial [^>]*record="record-from-answer-dual"/);
  expect(answer.body).toContain(`recordingStatusCallback="${APP}/api/hooks/twilio/voice/recording"`);

  const recording = `RE${hex()}`;
  await voice("recording", { ...recordingFields(account, sid, recording, "95"), RecordingSource: "DialVerb", RecordingChannels: "2" }, account.token);
  expect(await callOf(sid)).toMatchObject({ voicemail_ref: null });
  const callId = ok(await admin.from("calls").select("id, recording_ref, recording_seconds").eq("provider_call_id", sid).single(), "read the call");
  expect(callId).toMatchObject({ recording_ref: recording, recording_seconds: 95 });

  const audio = Buffer.from("ID3 recorded call");
  twilio.recordings.set(recording, { account: account.sid, status: "completed", body: audio });
  const play = (member: Member) =>
    as(member, () =>
      voicemailRoute(new Request(`${APP}/clients/${clientId}/calls/${callId.id}/voicemail?part=recording`), { params: Promise.resolve({ clientId: String(clientId), callId: String(callId.id) }) }),
    );
  const response = await play(owner);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(audio);
  const outsider = await Fixture.create(admin);
  try {
    expect((await play(await outsider.owner())).status).toBe(404);
  } finally {
    await outsider.cleanup();
  }

  // switched off: no notice, no recording
  expect((await save(clientId, numberId, { voice_on: true, forward_to: ["+13125550100"], record_calls: false })).ok).toBe(true);
  const off = await voice("in", callFields(account, number, callSid()), account.token);
  expect(off.body).not.toContain("recorded");
  expect(off.body).not.toContain("record=");
});

test("recording on with an empty notice is refused in words", async () => {
  const { clientId, numberId } = await callingClient("Recording empty");
  expect(await save(clientId, numberId, { voice_on: true, record_calls: true, record_notice: "  " })).toEqual({
    ok: false,
    error: expect.any(String),
    fieldErrors: { record_notice: "Write what callers hear first, or turn recording off." },
  });
});

test("a voice request handled to the end clears the Twilio \"failed inside the app\" streak (re-review 2 R2-1)", async () => {
  const { account, number } = await callingClient("App streak");
  superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  superuserExec("insert into private.webhook_health (provider, account, failures_in_row) values ('twilio', 'app', 3)");
  try {
    // signed, but with no call id: refused work, not a handled call
    expect((await voice("recorded", { ...callFields(account, number, ""), CallSid: "" }, account.token)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await webhookFailures("twilio", "app")).toBe(3);
    expect((await voice("recorded", callFields(account, number, callSid()), account.token)).status).toBe(200);
    expect(await webhookFailures("twilio", "app", 0)).toBe(0);
  } finally {
    superuserExec("delete from private.webhook_health where provider = 'twilio' and account = 'app'");
  }
});
