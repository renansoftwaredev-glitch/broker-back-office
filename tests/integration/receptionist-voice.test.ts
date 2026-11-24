// Task RXa-3a (spec rx-receptionist-spec.md revision 2.2, §6, §7.5 rule 9, §9.1, §9.2, §9.6, §10.10, §14; NC1, NI1, NI2, Nm1, I8, M8; C286,
// C287, C291, C292): the receptionist's HTTP side through the voice route, end to end against the local Supabase and the Twilio mock, with
// today's route harness (signed requests to each step). Who answers first by the number's mode; the backup screen; the notice before any
// key window, recording or stream; the key, screen and relay steps with their refusals and fallbacks; the reconnect; the recording mapping and
// the transcript skip. Nothing reaches Twilio, and no socket opens: the socket's claim (RXa-3b's call) is made here through scopedDb.
// Fixtures write the receptionist's tables as the superuser (C296).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { SupabaseClient } from "@supabase/supabase-js";
import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { attachTwilioNumbers, connectTwilio, saveNumberCalls } from "@/lib/actions/connections";
import { FALLBACK_WORDS, NOT_TAKING_CALLS } from "@/lib/connectors/twilio/voice";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { LINES } from "@/lib/receptionist/lines";
import { scopedDb } from "@/lib/sync/scoped-db";
import { clearWebhookFailures, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type MockAccount, type MockNumber, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CALLER = "+12125550177";
const FORWARD = "+13125550100";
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
const xmlText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&apos;");

type Rx = { clientId: number; account: MockAccount; number: MockNumber; numberId: number; business: string };
// A client with its own Twilio account, one number with calls on (forward numbers as given) and the receptionist in `mode`; Starter (AI Plus:
// the receptionist and 300 minutes); a live receptionist (go-live is RXc-3's, so the superuser sets it, C296)
async function receptionist(name: string, o: { forward?: string[]; mode?: string; template?: string | null; record?: boolean; recordCalls?: boolean; zone?: string } = {}): Promise<Rx> {
  const business = `${name} ${randomUUID().slice(0, 6)}`;
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: business, timezone: o.zone ?? "America/Chicago" }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toMatchObject({ ok: true });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  expect(
    await as(owner, () =>
      saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: o.forward ?? [], record_calls: o.recordCalls ?? false, record_notice: "This call may be recorded." }),
    ),
  ).toMatchObject({ ok: true });
  ok(await admin.from("client_plans").insert({ client_id: clientId, plan_key: "starter" }).select("client_id").single(), "Starter");
  superuserExec(`update public.phone_numbers set receptionist_mode = '${o.mode ?? "always"}', transcribe_calls = true where id = ${numberId}`);
  const record = o.record ?? false;
  superuserExec(
    `insert into public.receptionist_settings (client_id, status, record, retention, template_key) values (${clientId}, 'live', ${record}, ${record ? "'90_days'" : "null"}, ${o.template ? `'${o.template}'` : "null"})`,
  );
  return { clientId, account, number, numberId, business };
}

// Twilio's request to one voice step (with its address's query, if any), signed with `token` over the address and every field
async function voice(step: string, fields: Record<string, string>, token: string | null, query = "", signedQuery = query) {
  const url = `${APP}/api/hooks/twilio/voice/${step}${query}`;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, `${APP}/api/hooks/twilio/voice/${step}${signedQuery}`, fields);
  const response = await voiceRoute(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) });
  return { status: response.status, body: await response.text() };
}
const fields = (rx: Rx, sid: string, extra: Record<string, string> = {}) => ({
  AccountSid: rx.account.sid,
  CallSid: sid,
  From: CALLER,
  To: rx.number.phone_number,
  Direction: "inbound",
  CallStatus: "in-progress",
  ApiVersion: "2010-04-01",
  ...extra,
});
// the screen runs on the forward phone's own leg: its CallSid, the caller's call as ParentCallSid, To the forward number
const screenFields = (rx: Rx, parent: string, extra: Record<string, string> = {}) => ({
  AccountSid: rx.account.sid,
  CallSid: callSid(),
  ParentCallSid: parent,
  From: CALLER,
  To: FORWARD,
  Direction: "outbound-dial",
  CallStatus: "in-progress",
  ApiVersion: "2010-04-01",
  ...extra,
});
const recordingFields = (rx: Rx, sid: string, recording: string, source: string) => ({
  AccountSid: rx.account.sid,
  CallSid: sid,
  RecordingSid: recording,
  RecordingStatus: "completed",
  RecordingDuration: "40",
  RecordingChannels: "2",
  RecordingSource: source,
});

const streamOf = (body: string) => {
  const m = body.match(/<Connect action="[^"]*relay\?gen=(\d+)"><Stream url="ws:\/\/app\.example\.test\/api\/hooks\/twilio\/receptionist\/([0-9a-f-]{36})"><Parameter name="k" value="([0-9a-f]{64})"\/>/);
  return m ? { gen: Number(m[1]), session: m[2]!, key: m[3]! } : null;
};
const callOf = async (sid: string) =>
  (await admin.from("calls").select("id, contact_id, answered, handled_by, caller_verified, duration_seconds, voicemail_ref, recording_ref").eq("provider_call_id", sid).maybeSingle()).data;
const sessionOf = async (sid: string) => {
  const call = await callOf(sid);
  if (!call) return null;
  return (await admin.from("receptionist_sessions").select("id, socket_gen, reconnects, key_used_at, notice_sent_at, minutes_taken, caller_sha256").eq("call_id", call.id).maybeSingle()).data;
};
const minutes = async (clientId: number) => (await admin.from("usage_counters").select("used").eq("client_id", clientId).eq("metric", "ai_voice_minutes").maybeSingle()).data?.used ?? 0;
const claim = async (rx: Rx, sid: string, s: { session: string; key: string }) =>
  (await scopedDb(admin, rx.clientId).rpc("receptionist_socket_claim", { p_session: s.session, p_key: s.key, p_call_sid: sid, p_account_sid: rx.account.sid })).data;
// EN536 (M1): the plain fallback is the trouble line and the voicemail, never FALLBACK_WORDS; "the voicemail" alone is the greeting's
const fallbackOf = (body: string) =>
  body.includes(`>${xmlText(LINES.trouble)}</Say>`) && body.includes("<Record ") && !body.includes(FALLBACK_WORDS) && !body.includes("<Connect") && !body.includes("<Start>");
const voicemailOnly = (body: string) => body.includes("<Record ") && !body.includes(xmlText(LINES.trouble)) && !body.includes(FALLBACK_WORDS) && !body.includes("<Connect");
// EN536 (I1): one database call fails with a connection error (not a class 22/23 one, which a retry would repeat)
const failRpc = (name: string) => {
  const rpc = SupabaseClient.prototype.rpc;
  return vi.spyOn(SupabaseClient.prototype, "rpc").mockImplementation(function (this: SupabaseClient, fn: string, ...rest: unknown[]) {
    if (fn === name) return Promise.resolve({ data: null, error: { code: "08006", message: "connection failure", details: "", hint: "" } }) as never;
    return (rpc as (...a: unknown[]) => unknown).call(this, fn, ...rest) as never;
  });
};
// the failures Health counts (webhook_failure_record: app_errors, one row per provider, code and hour)
const failuresOf = (code?: string) =>
  Number(
    (superuserQuery(`select coalesce(sum(count), 0) as n from public.app_errors where kind = 'webhook' and route = '/api/hooks/twilio'${code ? ` and code = '${code}'` : ""}`)[0] as { n: number }).n,
  );
const noticeOf = (rx: Rx, o: { record?: boolean; emergencies?: boolean } = {}) =>
  `>${xmlText(LINES.notice(rx.business, { record: o.record ?? false, emergencies: o.emergencies ?? false, lawFirm: false }))}</Say>`;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line holds an Auth Token, a caller's number, a session key or a recording address: codes and ids only
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(text).not.toContain(account.token);
  expect(text).not.toContain(CALLER);
  expect(text).not.toMatch(/[0-9a-f]{64}|Recordings/);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------- who answers first (§6 steps 1-3, §9.1)

test("always: the receptionist answers at once with the notice, then the stream; begin marks nothing answered (Nm1)", async () => {
  const rx = await receptionist("Always");
  const sid = callSid();
  const answer = await voice("in", fields(rx, sid, { StirVerstat: "TN-Validation-Passed-A" }), rx.account.token);
  expect(answer.status).toBe(200);
  expect(answer.body).toContain(noticeOf(rx));
  expect(answer.body).not.toContain("<Dial");
  expect(answer.body).not.toContain("<Gather"); // emergencies off: no key window
  expect(answer.body).not.toContain("<Start>"); // recording off
  const stream = streamOf(answer.body);
  expect(stream).toMatchObject({ gen: 0 });
  expect(answer.body.indexOf("<Say")).toBeLessThan(answer.body.indexOf("<Connect"));
  const call = await callOf(sid);
  expect(call).toMatchObject({ answered: null, handled_by: null, caller_verified: true });
  expect(call?.contact_id).toEqual(expect.any(Number));
  expect(await sessionOf(sid)).toMatchObject({ id: stream!.session, socket_gen: 0, minutes_taken: 0, notice_sent_at: expect.any(String) });
  // AIO-1 B8: the caller is saved as a contact (source "Phone call") before the receptionist answers anything, and the session is theirs
  expect((await admin.from("contacts").select("source, phone").eq("id", call!.contact_id!).single()).data).toMatchObject({ source: "Phone call", phone: expect.stringMatching(/^\+1/) });
  expect((await admin.from("receptionist_sessions").select("contact_id").eq("id", stream!.session).single()).data?.contact_id).toBe(call!.contact_id);
  expect(await minutes(rx.clientId)).toBe(0);
});

test("the caller is verified only on exactly TN-Validation-Passed-A (NI2): -Diverted, -Passthrough, B and none are not", async () => {
  const rx = await receptionist("Verstat");
  for (const [value, verified] of [["TN-Validation-Passed-A", true], ["TN-Validation-Passed-A-Diverted", false], ["TN-Validation-Passed-A-Passthrough", false], ["TN-Validation-Passed-B", false], [null, false]] as const) {
    const sid = callSid();
    await voice("in", fields(rx, sid, value === null ? {} : { StirVerstat: value }), rx.account.token);
    expect((await callOf(sid))?.caller_verified, String(value)).toBe(verified);
  }
});

test("a withheld caller in Twilio's keypad digits makes no contact and shares the withheld bucket (C292)", async () => {
  const rx = await receptionist("Withheld");
  const buckets = new Set<string>();
  for (const from of ["+266696687", "+7378742833", "anonymous"]) {
    const sid = callSid();
    expect(streamOf((await voice("in", fields(rx, sid, { From: from }), rx.account.token)).body), from).not.toBeNull();
    expect((await callOf(sid))?.contact_id, from).toBeNull();
    buckets.add(String((await sessionOf(sid))?.caller_sha256));
  }
  expect(ok(await admin.from("contacts").select("id").eq("client_id", rx.clientId), "contacts")).toEqual([]);
  // the keypad digits are the withheld caller's bucket for the per-caller limit, the same as "anonymous" (mutant R2)
  expect(buckets.size).toBe(1);
});

test("mode off, or a receptionist that may not answer, takes today's path unchanged", async () => {
  const off = await receptionist("Off", { forward: [FORWARD], mode: "off" });
  const sid = callSid();
  const answer = await voice("in", fields(off, sid), off.account.token);
  expect(answer.body).toContain(`<Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">${FORWARD}</Number>`);
  expect(answer.body).toContain(`action="${APP}/api/hooks/twilio/voice/after"`);
  expect(await sessionOf(sid)).toBeNull();
  // no minute left (RC005): the `in` check reads it and today's path rings, unscreened
  const spent = await receptionist("Spent", { forward: [FORWARD], mode: "backup" });
  superuserExec(`insert into public.usage_counters (client_id, metric, month, used) values (${spent.clientId}, 'ai_voice_minutes', private.usage_month(${spent.clientId}), 300)`);
  const second = callSid();
  const today = await voice("in", fields(spent, second), spent.account.token);
  expect(today.body).toContain("statusCallbackEvent=\"answered\"");
  expect(today.body).not.toContain("voice/screen");
  expect(await sessionOf(second)).toBeNull();
  // a paused receptionist in always mode: the voicemail at once, as today with no forward number
  const paused = await receptionist("Paused");
  superuserExec(`update public.receptionist_settings set status = 'paused', paused_reason = 'owner' where client_id = ${paused.clientId}`);
  const third = callSid();
  expect((await voice("in", fields(paused, third), paused.account.token)).body).toContain("<Record ");
  expect(await sessionOf(third)).toBeNull();
});

// Task AIO-1 Part A (B3): an owner or admin turned all AI off for the client: a call to an always-on receptionist takes today's path (its
// forward phone rings), no session begins and nothing reaches the model
test("with AI turned off for the client the receptionist never answers: today's path rings, and no session begins", async () => {
  const rx = await receptionist("AI off", { forward: [FORWARD], mode: "always" });
  superuserExec(`insert into public.client_ai_off (client_id) values (${rx.clientId})`);
  const sid = callSid();
  const answer = await voice("in", fields(rx, sid), rx.account.token);
  expect(answer.body).toContain(`<Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">${FORWARD}</Number>`);
  expect(answer.body).not.toContain("<Connect");
  expect(await sessionOf(sid)).toBeNull();
  expect((await callOf(sid))?.contact_id).toEqual(expect.any(Number)); // B8: the caller is still saved as a contact
  superuserExec(`delete from public.client_ai_off where client_id = ${rx.clientId}`);
});

test("a blocked number hears 'not taking calls' and nothing is written (§9.6)", async () => {
  const rx = await receptionist("Blocked", { forward: [FORWARD], mode: "backup" });
  superuserExec(`insert into private.blocked_callers (client_id, number_sha256, last4) values (${rx.clientId}, private.phone_hash('${CALLER}'), '0177')`);
  const sid = callSid();
  const answer = await voice("in", fields(rx, sid), rx.account.token);
  expect(answer.body).toBe(`<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna" language="en-US">${NOT_TAKING_CALLS}</Say></Response>`);
  expect(await callOf(sid)).toBeNull();
  expect(ok(await admin.from("contacts").select("id").eq("client_id", rx.clientId), "contacts")).toEqual([]);
  // another caller is screened as usual
  expect((await voice("in", fields(rx, callSid(), { From: "+12125550178" }), rx.account.token)).body).toContain("voice/screen");
  // EN536 (M2): the block holds whenever the number's receptionist is not off: paused, or with no minute left
  const blocked = `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna" language="en-US">${NOT_TAKING_CALLS}</Say></Response>`;
  superuserExec(`update public.receptionist_settings set status = 'paused', paused_reason = 'owner' where client_id = ${rx.clientId}`);
  const paused = callSid();
  expect((await voice("in", fields(rx, paused), rx.account.token)).body, "paused").toBe(blocked);
  superuserExec(`update public.receptionist_settings set status = 'live', paused_reason = null where client_id = ${rx.clientId}`);
  superuserExec(`insert into public.usage_counters (client_id, metric, month, used) values (${rx.clientId}, 'ai_voice_minutes', private.usage_month(${rx.clientId}), 300)`);
  const spent = callSid();
  expect((await voice("in", fields(rx, spent), rx.account.token)).body, "no minute left").toBe(blocked);
  expect(await callOf(paused)).toBeNull();
  expect(await callOf(spent)).toBeNull();
});

// ---------------------------------------------------------------- backup mode: the screen (§9.1, I8) and `after` (C286)

test("backup: the team rings with the screen; nobody presses 1; `after` writes nothing before the receptionist takes the call (C286)", async () => {
  const rx = await receptionist("Backup", { forward: [FORWARD], mode: "backup", recordCalls: true });
  ok(await admin.from("contacts").insert({ client_id: rx.clientId, first_name: "Ana", phone: CALLER }).select("id").single(), "a known caller");
  const sid = callSid();
  const ring = await voice("in", fields(rx, sid), rx.account.token);
  expect(ring.body).toContain(`<Dial timeout="20" action="${APP}/api/hooks/twilio/voice/after?ring=screen" record="record-from-answer-dual"`);
  expect(ring.body).toContain(`<Number url="${APP}/api/hooks/twilio/voice/screen?rec=1">${FORWARD}</Number>`);
  expect(ring.body).not.toContain("<Connect");
  // the forward phone answers: the screen (the number records calls, so it says so)
  const screen = await voice("screen", screenFields(rx, sid), rx.account.token, "?rec=1");
  expect(screen.body).toContain(`>Call for ${xmlText(rx.business)}. This call is recorded. Press 1 to take it.</Say></Gather><Hangup/>`);
  // a key other than 1 ends that leg and marks nothing
  expect((await voice("screen", screenFields(rx, sid, { Digits: "2" }), rx.account.token, "?rec=1")).body).toContain("<Hangup/>");
  expect((await callOf(sid))?.answered).toBeNull();
  // the Dial ends (a forward phone's voicemail picked up and hung up: "completed"); nobody pressed 1, so the receptionist takes it
  const after = await voice("after", fields(rx, sid, { DialCallStatus: "completed" }), rx.account.token, "?ring=screen");
  expect(after.body).toContain(noticeOf(rx));
  expect(streamOf(after.body)).toMatchObject({ gen: 0 });
  expect(await callOf(sid)).toMatchObject({ answered: null });
  expect(await fx.missedCalls(rx.clientId)).toBe(0);
  // the caller hangs up during the notice: the end of the call makes it a missed call (Nm1)
  await voice("status", fields(rx, sid, { CallStatus: "completed", CallDuration: "30" }), rx.account.token);
  expect(await callOf(sid)).toMatchObject({ answered: false, handled_by: null });
  expect(await fx.missedCalls(rx.clientId)).toBe(1);
});

// EN536 (M5): the screen tells the team member about recording as the Dial's `record` was set at `in`, never on a fresh read
test("the screen's recording line follows the ring's own choice, even if recording changes while the team rings", async () => {
  const rx = await receptionist("Screen record", { forward: [FORWARD], mode: "backup", recordCalls: true });
  const sid = callSid();
  expect((await voice("in", fields(rx, sid), rx.account.token)).body).toContain("voice/screen?rec=1");
  superuserExec(`update public.phone_numbers set record_calls = false where id = ${rx.numberId}`);
  expect((await voice("screen", screenFields(rx, sid), rx.account.token, "?rec=1")).body).toContain(" This call is recorded. Press 1 to take it.");
  const quiet = callSid();
  expect((await voice("in", fields(rx, quiet), rx.account.token)).body).toContain("voice/screen?rec=0");
  superuserExec(`update public.phone_numbers set record_calls = true where id = ${rx.numberId}`);
  const screen = await voice("screen", screenFields(rx, quiet), rx.account.token, "?rec=0");
  expect(screen.body).toContain(`>Call for ${xmlText(rx.business)}. Press 1 to take it.</Say>`);
  expect(screen.body).not.toContain("recorded");
});

test("backup: a forward phone that presses 1 takes the call: answered, bridged, and the Dial's end hangs up with no receptionist", async () => {
  const rx = await receptionist("Pressed", { forward: [FORWARD], mode: "backup" });
  const sid = callSid();
  await voice("in", fields(rx, sid), rx.account.token);
  expect((await voice("screen", screenFields(rx, sid), rx.account.token, "?rec=0")).body).toContain(`>Call for ${xmlText(rx.business)}. Press 1 to take it.</Say>`);
  expect(await voice("screen", screenFields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=0")).toEqual({ status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>' });
  expect(await callOf(sid)).toMatchObject({ answered: true, handled_by: null });
  expect((await voice("after", fields(rx, sid, { DialCallStatus: "completed" }), rx.account.token, "?ring=screen")).body).toContain("<Hangup/>");
  expect(await sessionOf(sid)).toBeNull();
  await voice("status", fields(rx, sid, { CallStatus: "completed", CallDuration: "90" }), rx.account.token);
  expect(await fx.missedCalls(rx.clientId)).toBe(0);
});

test("backup with nobody to ring: the receptionist at once; a hand-off at `after` takes today's voicemail and is a missed call", async () => {
  const alone = await receptionist("Alone", { mode: "backup" });
  expect(streamOf((await voice("in", fields(alone, callSid()), alone.account.token)).body)).not.toBeNull();

  const rx = await receptionist("Handoff", { forward: [FORWARD], mode: "backup" });
  ok(await admin.from("contacts").insert({ client_id: rx.clientId, first_name: "Ana", phone: CALLER }).select("id").single(), "a known caller");
  const sid = callSid();
  await voice("in", fields(rx, sid), rx.account.token);
  // the last minute went to another call while the team rang: begin hands off
  superuserExec(`insert into public.usage_counters (client_id, metric, month, used) values (${rx.clientId}, 'ai_voice_minutes', private.usage_month(${rx.clientId}), 300)`);
  const after = await voice("after", fields(rx, sid, { DialCallStatus: "no-answer" }), rx.account.token, "?ring=screen");
  expect(voicemailOnly(after.body)).toBe(true);
  expect(await callOf(sid)).toMatchObject({ answered: false });
  expect(await sessionOf(sid)).toBeNull();
  expect(await fx.missedCalls(rx.clientId)).toBe(1);
  // a caller who hung up during the ring gets no session either
  const gone = callSid();
  await voice("in", fields(rx, gone), rx.account.token);
  superuserExec(`update public.usage_counters set used = 0 where client_id = ${rx.clientId} and metric = 'ai_voice_minutes'`);
  expect(streamOf((await voice("after", fields(rx, gone, { DialCallStatus: "no-answer", CallStatus: "completed" }), rx.account.token, "?ring=screen")).body)).toBeNull();
  expect(await sessionOf(gone)).toBeNull();
});

test("after hours: closed (or a closed day) answers at once; open rings the screened team; no hours saved runs as backup (M8)", async () => {
  // a zone where it is between 06:00 and 20:59 now, so a 00:00-23:59 day is open now
  const zone = ["America/Chicago", "Europe/London", "Asia/Kolkata", "Australia/Sydney", "Pacific/Honolulu"].find((z) => {
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: z, hour: "numeric", hourCycle: "h23" }).format(new Date()));
    return hour >= 6 && hour <= 20;
  })!;
  const rx = await receptionist("After hours", { forward: [FORWARD], mode: "after_hours", zone });
  expect((await voice("in", fields(rx, callSid()), rx.account.token)).body, "no hours: backup").toContain("voice/screen");
  superuserExec(`insert into public.client_business_hours (client_id, weekday, opens, closes) select ${rx.clientId}, d, '00:00', '23:59' from generate_series(0, 6) d`);
  expect((await voice("in", fields(rx, callSid()), rx.account.token)).body, "open").toContain("voice/screen");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
  superuserExec(`insert into public.client_closed_days (client_id, label, starts_on, ends_on) values (${rx.clientId}, 'Holiday', '${today}', '${today}')`);
  const closed = await voice("in", fields(rx, callSid()), rx.account.token);
  expect(streamOf(closed.body), "a closed day").not.toBeNull();
  expect(closed.body).not.toContain("<Dial");
});

// ---------------------------------------------------------------- the key step (§9.2, Nm1, C287, NC1)

test("a key in the window: the call is the receptionist's, the recording starts, and the stream opens at generation 1 with the key", async () => {
  const rx = await receptionist("Key", { template: "hvac", record: true });
  const sid = callSid();
  const answer = await voice("in", fields(rx, sid), rx.account.token);
  expect(answer.body).toContain(noticeOf(rx, { record: true, emergencies: true }));
  const at = (part: string) => answer.body.indexOf(part);
  expect(at("<Say")).toBeLessThan(at(`<Gather input="dtmf" numDigits="1" timeout="1" action="${APP}/api/hooks/twilio/voice/key?rec=1" method="POST"/>`));
  expect(at("<Gather")).toBeLessThan(at('<Start><Recording name="rx"'));
  expect(at("<Start>")).toBeLessThan(at("<Connect"));
  const first = streamOf(answer.body)!;

  const key = await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=1");
  expect(key.body).toMatch(/^<\?xml[^>]*><Response><Start><Recording name="rx"[^>]*\/><\/Start><Connect action="[^"]*relay\?gen=1">/);
  expect(key.body).toContain('<Parameter name="key" value="1"/>');
  const second = streamOf(key.body)!;
  expect(second.session).toBe(first.session);
  expect(second.key).not.toBe(first.key);
  expect(await callOf(sid)).toMatchObject({ answered: true, handled_by: "receptionist" });
  expect(await minutes(rx.clientId)).toBe(1);
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 1, reconnects: 0, minutes_taken: 1 });
  // a second key request before the new stream claims (generation 1, its key still unused): the plain fallback, no new key (mutant R17)
  expect(fallbackOf((await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=1")).body)).toBe(true);
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 1 });
  // the notice's key is dead; the key step's opens the socket at generation 1, taking no second minute
  expect(await claim(rx, sid, first)).toBeNull();
  expect(await claim(rx, sid, second)).toBe(1);
  expect(await minutes(rx.clientId)).toBe(1);
  // a second key request (generation 1, a socket open): the plain fallback, never a second stream
  expect(fallbackOf((await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=1")).body)).toBe(true);
});

// EN536 (I2): the key step records only when the notice said the call is recorded (the mark in its signed address), never on a fresh read
test("the key step starts a recording only when the notice announced one, even if recording was turned on during the notice", async () => {
  const rx = await receptionist("Key record", { template: "hvac" });
  const sid = callSid();
  const answer = await voice("in", fields(rx, sid), rx.account.token);
  expect(answer.body).toContain(noticeOf(rx, { record: false, emergencies: true }));
  expect(answer.body).toContain(`action="${APP}/api/hooks/twilio/voice/key?rec=0"`);
  // the owner turns recording on while the caller hears "This call is written down"
  superuserExec(`update public.receptionist_settings set record = true, retention = '90_days' where client_id = ${rx.clientId}`);
  const key = await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=0");
  expect(streamOf(key.body)).toMatchObject({ gen: 1 });
  expect(key.body).not.toContain("<Start>");
  expect(key.body).not.toContain("<Recording");
  // recording off throughout: the key step's stream records nothing either
  superuserExec(`update public.receptionist_settings set record = false where client_id = ${rx.clientId}`);
  const plainSid = callSid();
  expect((await voice("in", fields(rx, plainSid), rx.account.token)).body).toContain("voice/key?rec=0");
  const plainKey = await voice("key", fields(rx, plainSid, { Digits: "2" }), rx.account.token, "?rec=0");
  expect(streamOf(plainKey.body)).toMatchObject({ gen: 1 });
  expect(plainKey.body).not.toContain("<Start>");
});

test("the key step refuses without a session of its own: the plain fallback, never the receptionist (NC1)", async () => {
  const rx = await receptionist("Key refused", { template: "hvac", forward: [FORWARD], mode: "off" });
  const sid = callSid();
  await voice("in", fields(rx, sid), rx.account.token); // today's path: no session
  expect(fallbackOf((await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=0")).body)).toBe(true);
  expect(await callOf(sid)).toMatchObject({ answered: null });
  // a session whose socket already claimed its key
  superuserExec(`update public.phone_numbers set receptionist_mode = 'always' where id = ${rx.numberId}`);
  const claimed = callSid();
  const s = streamOf((await voice("in", fields(rx, claimed), rx.account.token)).body)!;
  expect(await claim(rx, claimed, s)).toBe(0);
  expect(fallbackOf((await voice("key", fields(rx, claimed, { Digits: "1" }), rx.account.token, "?rec=0")).body)).toBe(true);
  expect(await sessionOf(claimed)).toMatchObject({ socket_gen: 0 });
  // ... and still once that socket has closed (its key stays spent)
  expect((await scopedDb(admin, rx.clientId).rpc("receptionist_socket_close", { p_session: s.session, p_gen: 0 })).data).toBe(true);
  expect(fallbackOf((await voice("key", fields(rx, claimed, { Digits: "1" }), rx.account.token, "?rec=0")).body)).toBe(true);
  expect(await sessionOf(claimed)).toMatchObject({ socket_gen: 0 });
  // a session that has ended: the plain fallback, with no gas line (the caller's call is over)
  const ended = callSid();
  const e = streamOf((await voice("in", fields(rx, ended), rx.account.token)).body)!;
  superuserExec(`update public.receptionist_sessions set ended_at = now() where id = '${e.session}'`);
  const late = await voice("key", fields(rx, ended, { Digits: "1" }), rx.account.token, "?rec=0");
  expect(fallbackOf(late.body)).toBe(true);
  expect(late.body).not.toContain(LINES.gas.slice(0, 20));
  // a session whose notice was never sent
  const quiet = callSid();
  streamOf((await voice("in", fields(rx, quiet), rx.account.token)).body);
  superuserExec(`update public.receptionist_sessions set notice_sent_at = null where call_id = (select id from public.calls where provider_call_id = '${quiet}')`);
  const unsent = await voice("key", fields(rx, quiet, { Digits: "1" }), rx.account.token, "?rec=0");
  expect(fallbackOf(unsent.body)).toBe(true);
  expect(unsent.body).not.toContain(LINES.gas.slice(0, 20)); // refused before any mark is tried, never C287's path (mutant R19)
  expect(await callOf(quiet)).toMatchObject({ answered: null });
});

test("no minute left at the key step (C287): never silence; key 1 on a gas template hears the gas line first, then the fallback", async () => {
  for (const [template, gas] of [["hvac", true], ["roofing", false]] as const) {
    const rx = await receptionist(`No minute ${template}`, { template });
    const sid = callSid();
    await voice("in", fields(rx, sid), rx.account.token);
    superuserExec(`insert into public.usage_counters (client_id, metric, month, used) values (${rx.clientId}, 'ai_voice_minutes', private.usage_month(${rx.clientId}), 300)`);
    const key = await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=0");
    expect(fallbackOf(key.body), template).toBe(true);
    expect(key.body.includes(`>${xmlText(LINES.gas)}</Say>`), template).toBe(gas);
    if (gas) expect(key.body.indexOf(LINES.gas.slice(0, 20))).toBeLessThan(key.body.indexOf(xmlText(LINES.trouble))); // the gas line, then the fallback (M1)
    expect(await callOf(sid), template).toMatchObject({ answered: null, handled_by: null });
    // any other key on the gas template: the fallback alone
    if (gas) expect((await voice("key", fields(rx, sid, { Digits: "0" }), rx.account.token, "?rec=0")).body).not.toContain(LINES.gas.slice(0, 20));
  }
});

// ---------------------------------------------------------------- relay: the stream's end (§6 step 8, §7.5 rule 9, NI1)

test("relay follows the session's next: hang up, the voicemail, and (until RXa-4) a transfer goes to the voicemail", async () => {
  const rx = await receptionist("Relay next");
  // (a hang-up is the bare <Hangup/>: the voicemail's TwiML ends with one too, mutant R32)
  for (const [next, expected] of [["hang_up", "<Response><Hangup/></Response>"], ["voicemail", "<Record "], ["transfer", "<Record "]] as const) {
    const sid = callSid();
    const s = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
    expect(await claim(rx, sid, s)).toBe(0);
    superuserExec(`update public.receptionist_sessions set next = '{"kind": "${next}"}' where id = '${s.session}'`); // RXa-3b's write
    const relay = await voice("relay", fields(rx, sid), rx.account.token, "?gen=0");
    expect(relay.body, next).toContain(expected);
    expect(relay.body).not.toContain("<Connect");
    expect(relay.body).not.toContain(FALLBACK_WORDS);
  }
});

test("a socket that never opened (a refused upgrade): relay plays the plain fallback, with no reconnect (§6 step 4)", async () => {
  const rx = await receptionist("Relay refused");
  const sid = callSid();
  const s = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
  expect(fallbackOf((await voice("relay", fields(rx, sid), rx.account.token, "?gen=0")).body)).toBe(true);
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 0, reconnects: 0 });
  expect(s.gen).toBe(0);
});

test("a dropped socket reconnects once: a new key at the next generation; a second drop goes to the voicemail; an old generation gets the fallback", async () => {
  const rx = await receptionist("Relay drop", { record: true });
  const sid = callSid();
  const first = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
  expect(await claim(rx, sid, first)).toBe(0);
  const relay = await voice("relay", fields(rx, sid), rx.account.token, "?gen=0");
  expect(relay.body).not.toContain("<Start>"); // the first recording runs on
  expect(relay.body).not.toContain("<Say"); // the brain says the reconnect line (§7.5 rule 9)
  const second = streamOf(relay.body)!;
  expect(second).toMatchObject({ gen: 1, session: first.session });
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 1, reconnects: 1 });
  expect(await claim(rx, sid, first)).toBeNull(); // the old key is dead
  expect(await claim(rx, sid, second)).toBe(1);
  // a replay of the old generation's end, while the new socket holds its claim: the plain fallback, nothing rotated (mutant R26)
  expect(fallbackOf((await voice("relay", fields(rx, sid), rx.account.token, "?gen=0")).body)).toBe(true);
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 1, reconnects: 1 });
  // the second drop: the voicemail
  const again = await voice("relay", fields(rx, sid), rx.account.token, "?gen=1");
  expect(voicemailOnly(again.body)).toBe(true);
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 1, reconnects: 1 });
});

test("relay refuses a session that has ended or never sent its notice, whatever its next says (NC1)", async () => {
  const rx = await receptionist("Relay not live");
  for (const change of ["ended_at = now()", "notice_sent_at = null"]) {
    const sid = callSid();
    const s = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
    superuserExec(`update public.receptionist_sessions set next = '{"kind": "hang_up"}', ${change} where id = '${s.session}'`);
    expect(fallbackOf((await voice("relay", fields(rx, sid), rx.account.token, "?gen=0")).body), change).toBe(true);
  }
});

test("a drop after 11 minutes goes to the voicemail; relay after the caller hung up does nothing; a call with no session gets the fallback", async () => {
  const rx = await receptionist("Relay late");
  const sid = callSid();
  const s = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
  expect(await claim(rx, sid, s)).toBe(0);
  superuserExec(`update public.receptionist_sessions set started_at = now() - interval '11 minutes' where id = '${s.session}'`);
  expect(voicemailOnly((await voice("relay", fields(rx, sid), rx.account.token, "?gen=0")).body)).toBe(true);
  expect(await sessionOf(sid)).toMatchObject({ socket_gen: 0, reconnects: 0 });
  const ended = await voice("relay", fields(rx, sid, { CallStatus: "completed" }), rx.account.token, "?gen=0");
  expect(ended.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  expect(fallbackOf((await voice("relay", fields(rx, callSid()), rx.account.token, "?gen=0")).body)).toBe(true);
});

// ---------------------------------------------------------------- the recording step (§14 item 1)

test("on a receptionist call the voicemail stays the voicemail, any other recording is the call's, and no transcript is asked for", async () => {
  const rx = await receptionist("Recording", { record: true });
  const sid = callSid();
  const s = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
  expect(await claim(rx, sid, s)).toBe(0);
  const call = `RE${hex()}`;
  const message = `RE${hex()}`;
  await voice("recording", recordingFields(rx, sid, message, "RecordVerb"), rx.account.token);
  await voice("recording", recordingFields(rx, sid, call, "StartCallRecordingTwiML"), rx.account.token);
  expect(await callOf(sid)).toMatchObject({ voicemail_ref: message, recording_ref: call });
  const id = (await callOf(sid))!.id;
  expect(ok(await admin.from("call_transcripts").select("call_id").eq("call_id", id), "transcripts")).toEqual([]);

  // a session never claimed (the stream refused, then the voicemail): its recording is still the call's, never the voicemail
  const refused = callSid();
  streamOf((await voice("in", fields(rx, refused), rx.account.token)).body);
  const left = `RE${hex()}`;
  const whole = `RE${hex()}`;
  await voice("recording", recordingFields(rx, refused, left, "RecordVerb"), rx.account.token);
  await voice("recording", recordingFields(rx, refused, whole, "StartCallRecordingTwiML"), rx.account.token);
  expect(await callOf(refused)).toMatchObject({ voicemail_ref: left, recording_ref: whole, handled_by: null });

  // a call the receptionist never touched: any source but DialVerb is still its voicemail, as before
  superuserExec(`update public.phone_numbers set receptionist_mode = 'off' where id = ${rx.numberId}`);
  const today = callSid();
  await voice("in", fields(rx, today), rx.account.token);
  const other = `RE${hex()}`;
  await voice("recording", recordingFields(rx, today, other, "StartCallRecordingTwiML"), rx.account.token);
  expect(await callOf(today)).toMatchObject({ voicemail_ref: other, recording_ref: null });
});

// ---------------------------------------------------------------- a failure inside the app never drops the caller (EN536, I1)

test("a database failure at key, relay, screen, after or recorded answers 200: the trouble line and the voicemail, a hang-up on the screen", async () => {
  const rx = await receptionist("Failures", { template: "hvac", forward: [FORWARD], mode: "backup" });
  clearWebhookFailures();
  const before = failuresOf("DB_08006");
  const all = failuresOf();
  // the key step: an emergency key while the database drops the answered mark
  superuserExec(`update public.phone_numbers set receptionist_mode = 'always' where id = ${rx.numberId}`);
  const sid = callSid();
  const s = streamOf((await voice("in", fields(rx, sid), rx.account.token)).body)!;
  const keyFails = failRpc("receptionist_key_answered");
  const key = await voice("key", fields(rx, sid, { Digits: "1" }), rx.account.token, "?rec=0");
  keyFails.mockRestore();
  expect(key.status).toBe(200);
  expect(fallbackOf(key.body)).toBe(true);
  // relay: a dropped socket whose new key cannot be minted
  const dropped = callSid();
  const d = streamOf((await voice("in", fields(rx, dropped), rx.account.token)).body)!;
  expect(await claim(rx, dropped, d)).toBe(0);
  const relayFails = failRpc("receptionist_key_rotate");
  const relay = await voice("relay", fields(rx, dropped), rx.account.token, "?gen=0");
  relayFails.mockRestore();
  expect(relay.status).toBe(200);
  expect(fallbackOf(relay.body)).toBe(true);
  // the screen: a press of 1 whose answered mark cannot be written hangs that leg up, never bridges it
  superuserExec(`update public.phone_numbers set receptionist_mode = 'backup' where id = ${rx.numberId}`);
  const rung = callSid();
  await voice("in", fields(rx, rung), rx.account.token);
  const screenFails = failRpc("call_record");
  const screen = await voice("screen", screenFields(rx, rung, { Digits: "1" }), rx.account.token, "?rec=0");
  screenFails.mockRestore();
  expect(screen).toEqual({ status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>' });
  // the screened after: session begin fails, the caller can still leave a message (EN538)
  const afterFails = failRpc("receptionist_session_begin");
  const after = await voice("after", fields(rx, rung, { DialCallStatus: "no-answer" }), rx.account.token, "?ring=screen");
  afterFails.mockRestore();
  expect(after.status).toBe(200);
  expect(fallbackOf(after.body)).toBe(true);
  // the voicemail's end (the <Record action>): the Auth Token cannot be read; the message is saved, the call hangs up, never a 500 (EN539, n3)
  const recordedFails = failRpc("connection_secret_read");
  const recorded = await voice("recorded", fields(rx, rung, { RecordingUrl: "https://api.twilio.com/x", RecordingDuration: "12" }), rx.account.token);
  recordedFails.mockRestore();
  expect(recorded).toEqual({ status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>' });
  // each failure is logged by its code and counted for Health
  expect(logged.filter((line) => line[0] === "twilio voice failed").map((line) => (line[1] as { code: string; step: string }).step)).toEqual(["key", "relay", "screen", "after", "recorded"]);
  // written after the answer; the token read's failure reaches the route as the Twilio client's own code, not DB_08006
  await vi.waitFor(() => expect([failuresOf("DB_08006"), failuresOf()]).toEqual([before + 4, all + 5]), { timeout: 5_000 });
  expect(s.gen).toBe(0);
  clearWebhookFailures();
});

// ---------------------------------------------------------------- the checks stay as strict as today's on every new step (EN236)

test("the new steps refuse another token, answer another account plainly, and sign the address with its query", async () => {
  const rx = await receptionist("Signed", { forward: [FORWARD], mode: "backup" });
  const sid = callSid();
  await voice("in", fields(rx, sid), rx.account.token);
  const other = twilio.addAccount();
  for (const [step, f, query] of [["key", fields(rx, sid, { Digits: "1" }), "?rec=0"], ["relay", fields(rx, sid), "?gen=0"], ["screen", screenFields(rx, sid), "?rec=0"], ["after", fields(rx, sid), "?ring=screen"]] as const) {
    expect((await voice(step, f, other.token, query)).status, step).toBe(403);
    expect((await voice(step, f, null, query)).status, step).toBe(403);
    // EN236: another account's AccountSid gets the one plain answer, before the signature is read; the screen's is a hang-up, never a bridge
    expect((await voice(step, { ...f, AccountSid: other.sid }, rx.account.token, query)).body, step).toBe(
      `<?xml version="1.0" encoding="UTF-8"?><Response>${step === "screen" ? "<Hangup/>" : ""}</Response>`,
    );
  }
  // a generation or a ring mark not the one signed is refused; so is a relay with no generation
  expect((await voice("relay", fields(rx, sid), rx.account.token, "?gen=5", "?gen=0")).status).toBe(403);
  expect((await voice("after", fields(rx, sid), rx.account.token, "?ring=screen", "")).status).toBe(403);
  expect((await voice("relay", fields(rx, sid), rx.account.token, "")).status).toBe(403);
  expect((await voice("relay", fields(rx, sid), rx.account.token, "?gen=x")).status).toBe(403);
  // EN536 (I2, M5): the recording mark is 0 or 1, present, and the one signed
  for (const step of ["key", "screen"]) {
    const f = step === "key" ? fields(rx, sid, { Digits: "1" }) : screenFields(rx, sid);
    expect((await voice(step, f, rx.account.token, "?rec=1", "?rec=0")).status, step).toBe(403);
    expect((await voice(step, f, rx.account.token, "")).status, step).toBe(403);
    expect((await voice(step, f, rx.account.token, "?rec=2")).status, step).toBe(403);
    // a mark that is not 0 or 1 is refused before anything is read, even under a genuine rec=0 signature (mutant F11)
    expect((await voice(step, f, rx.account.token, "?rec=2", "?rec=0")).status, step).toBe(403);
    expect((await voice(step, f, rx.account.token, "", "?rec=0")).status, step).toBe(403);
  }
  expect(await callOf(sid)).toMatchObject({ answered: null });
});

// ---------------------------------------------------------------- F2-O fix round 1 (review I2): a number given to a team member

const STAFF_CELL = "+13125550191";
async function givenToStaff(rx: Rx) {
  const staff = await fx.member("staff", [rx.clientId]);
  ok(await admin.from("user_call_settings").insert({ user_id: staff.id, mode: "phone", cell_e164: STAFF_CELL }).select("user_id"), "the member's cell");
  superuserExec(`update public.phone_numbers set member_user_id = '${staff.id}' where id = ${rx.numberId}`);
  return staff;
}

test("backup: a member's number rings their cell first with the screen; their voicemail never takes the call, the team and then the receptionist do", async () => {
  const rx = await receptionist("Member backup", { forward: [FORWARD], mode: "backup" });
  await givenToStaff(rx);
  const sid = callSid();
  const ring = await voice("in", fields(rx, sid), rx.account.token);
  expect(ring.body).toContain(`<Dial timeout="20" action="${APP}/api/hooks/twilio/voice/after?ring=member&amp;screen=1">`);
  expect(ring.body).toContain(`<Number url="${APP}/api/hooks/twilio/voice/screen?rec=0">${STAFF_CELL}</Number>`);
  expect(ring.body).not.toContain(FORWARD);
  // the member's cell voicemail picks up and the Dial completes, but nobody pressed 1: the screened team rings next
  const after = await voice("after", fields(rx, sid, { DialCallStatus: "completed" }), rx.account.token, "?ring=member&screen=1");
  expect(after.body).toContain(`<Number url="${APP}/api/hooks/twilio/voice/screen?rec=0">${FORWARD}</Number>`);
  expect(after.body).toContain("after?ring=screen");
  expect(await callOf(sid)).toMatchObject({ answered: null });
  // nobody presses 1 there either: the receptionist takes it
  expect(streamOf((await voice("after", fields(rx, sid, { DialCallStatus: "completed" }), rx.account.token, "?ring=screen")).body)).toMatchObject({ gen: 0 });
  // the member who presses 1 takes the call, and it ends there
  const pressed = callSid();
  await voice("in", fields(rx, pressed), rx.account.token);
  await voice("screen", { ...screenFields(rx, pressed, { Digits: "1" }), To: STAFF_CELL }, rx.account.token, "?rec=0");
  expect(await callOf(pressed)).toMatchObject({ answered: true });
  expect((await voice("after", fields(rx, pressed, { DialCallStatus: "completed" }), rx.account.token, "?ring=member&screen=1")).body).toContain("<Hangup/>");
  // the plain member ring's end is signed over its own address: one with the screen mark taken off is refused
  expect((await voice("after", fields(rx, pressed, { DialCallStatus: "completed" }), rx.account.token, "?ring=member", "?ring=member&screen=1")).status).toBe(403);
});

test("always: the receptionist answers at once; a member's number does not ring the member first", async () => {
  const rx = await receptionist("Member always", { forward: [FORWARD], mode: "always" });
  await givenToStaff(rx);
  const ring = await voice("in", fields(rx, callSid()), rx.account.token);
  expect(streamOf(ring.body)).toMatchObject({ gen: 0 });
  expect(ring.body).not.toContain(STAFF_CELL);
});
