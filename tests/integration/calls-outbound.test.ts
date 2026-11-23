// Calls out by ring-my-phone (Task R4b-1) end to end against the local Supabase and the Twilio mock: a person saves their cell (My calls);
// the Call button rings it from the business number through the client's own account with Twilio's Calls parameters; when they answer,
// voice/out checks the call's key and Twilio's signature, moves the call to connecting once and dials the contact (a replay never dials
// again); the status callback closes the call with its length, through Task 83's status step; an outcome fires an After a call workflow;
// a demo agency never reaches Twilio. Nothing reaches Twilio: TWILIO_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here
vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => undefined })); // the tests run the engine's tick themselves

import { POST as stepRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { POST as outRoute } from "@/app/api/hooks/twilio/voice/out/route";
import { saveMyCalls, setCallOutcome, startCall } from "@/lib/actions/calls";
import { attachTwilioNumbers, connectTwilio, saveNumberCalls } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { MY_CALLS_WORDS } from "@/lib/calls/words";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type MockAccount, type MockCall, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CELL = "+13125550190";
const ANN = "+13125550111";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
// a zone where it is afternoon now (no quiet-hours question), and one where it is night (EN313's question); one of the ten always is
const openZone = () => ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17)!;
const quietZone = () => ZONES.find((z) => hourIn(z) < 7 || hourIn(z) > 20)!;

// A client with its own connected Twilio account and one number (as the Connections page leaves it), and Ann with a phone, where it is
// afternoon now.
async function callingClient(name: string) {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(2000 + Math.random() * 7000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: clientId } });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  const ann = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", phone: ANN, timezone: openZone() }).select("id").single(), "add Ann").id;
  return { clientId, account, number, numberId, ann };
}

// Twilio's request to an address it was given (Calls create's Url or StatusCallback, or a <Number url>), signed with `token` over that
// address and every field
async function post(route: (request: Request, context: never) => Promise<Response>, url: string, fields: Record<string, string>, token: string | null, step?: string) {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, url, fields);
  const response = await route(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) } as never);
  return { status: response.status, body: await response.text() };
}
// the person answered their cell: Twilio asks the call's Url (Direction outbound-api; To is the cell, From the business number)
const answeredFields = (account: MockAccount, placed: MockCall) => ({
  AccountSid: account.sid,
  CallSid: placed.sid,
  From: placed.from,
  To: placed.to,
  Direction: "outbound-api",
  CallStatus: "in-progress",
  ApiVersion: "2010-04-01",
});
const callRow = async (id: number) => ok(await admin.from("calls").select("*").eq("id", id).single(), "read the call");
// Ruling EN310: the person's cell answered (the call's Url), then they pressed `digits` (the Gather's action, part=connect)
const PRESS_ONE = (connect: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Gather numDigits="1" timeout="8" action="${connect.replaceAll("&", "&amp;")}" method="POST"><Say voice="Polly.Joanna" language="en-US">Press 1 to call Ann.</Say></Gather><Hangup/></Response>`;
const pressed = (account: MockAccount, placed: MockCall, digits?: string) => ({ ...answeredFields(account, placed), ...(digits !== undefined && { Digits: digits }) });

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  expect(await as(owner, () => saveMyCalls({ cell: "(312) 555-0190" }))).toEqual({ ok: true, data: { cell: CELL } });
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line holds an Auth Token, the cell, the contact's number or a call's key: codes, ids and a masked cell only
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) {
    expect(text).not.toContain(account.token);
    for (const placed of account.calls) expect(text).not.toContain(new URL(placed.url).searchParams.get("k")!);
  }
  expect(text).not.toContain(CELL);
  expect(text).not.toContain(ANN);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("a cell the list refuses is never saved, and one saved before is refused at Call in words; nothing rings (R4b-4 fix round 2, I-2)", async () => {
  expect(await as(owner, () => saveMyCalls({ cell: "(900) 555-0190" }))).toEqual({ ok: false, error: expect.any(String), fieldErrors: { cell: MY_CALLS_WORDS.cellInvalid } });
  expect(await as(owner, () => saveMyCalls({ cell: "(876) 555-0190" }))).toMatchObject({ ok: false, fieldErrors: { cell: MY_CALLS_WORDS.cellInvalid } });
  const { clientId, account, ann } = await callingClient("Calls Refused Cell");
  ok(await admin.from("user_call_settings").update({ cell_e164: "+19005550190" }).eq("user_id", owner.id).select("user_id"), "a premium cell saved before");
  try {
    expect(await as(owner, () => startCall({ clientId, contactId: ann }))).toEqual({ ok: false, error: "Your cell number in My calls can't be called. Use a US or Canada mobile number." });
    expect(account.calls).toHaveLength(0);
    expect(ok(await admin.from("calls").select("id").eq("client_id", clientId), "read the calls")).toEqual([]);
  } finally {
    ok(await admin.from("user_call_settings").update({ cell_e164: CELL }).eq("user_id", owner.id).select("user_id"), "put the cell back");
  }
});

test("My calls keeps a person's own cell, as E.164, and refuses one that is not US or Canada", async () => {
  expect(await as(owner, () => saveMyCalls({ cell: "+44 20 7946 0958" }))).toEqual({ ok: false, error: expect.any(String), fieldErrors: { cell: MY_CALLS_WORDS.cellInvalid } });
  expect(ok(await owner.client.from("user_call_settings").select("mode, cell_e164").single(), "read the settings")).toEqual({ mode: "phone", cell_e164: CELL });
  const other = await fx.member("staff");
  expect(await as(other, () => saveMyCalls({ cell: "416-555-0191" }))).toEqual({ ok: true, data: { cell: "+14165550191" } });
  expect(ok(await other.client.from("user_call_settings").select("cell_e164"), "read theirs")).toEqual([{ cell_e164: "+14165550191" }]); // their own row only
});

test("Call rings the person's cell from the business number with the call's own addresses, and the answer dials the contact once", async () => {
  const { clientId, account, number, ann } = await callingClient("Calls Out");
  const started = await as(owner, () => startCall({ clientId, contactId: ann }));
  expect(started).toMatchObject({ ok: true, data: { demo: false, cellEnding: "0190" } });
  const callId = (started as { data: { callId: number } }).data.callId;

  // Twilio's Calls create, as its page lists the parameters
  expect(account.calls).toHaveLength(1);
  const placed = account.calls[0]!;
  const key = new URL(placed.url).searchParams.get("k")!;
  expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(placed).toEqual({
    sid: expect.stringMatching(/^CA[0-9a-f]{32}$/),
    to: CELL,
    from: number.phone_number,
    url: `${APP}/api/hooks/twilio/voice/out?call=${callId}&k=${key}`,
    method: "POST",
    status_callback: `${APP}/api/hooks/twilio/voice/status?call=${callId}&k=${key}`,
    status_callback_method: "POST",
    timeout: "25",
  });
  expect(twilio.requests.filter((r) => r.path.endsWith("/Calls.json")).map((r) => r.account)).toEqual([account.sid]); // the client's own account
  const row = await callRow(callId);
  expect(row).toMatchObject({ direction: "out", status: "ringing_agent", provider_call_id: placed.sid, contact_id: ann, placed_by: owner.id });
  expect(row.out_key_sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(row)).not.toContain(key); // only the key's hash is kept

  // the person answers: a request that is not Twilio's is refused, and nothing moves
  const fields = answeredFields(account, placed);
  expect((await post(outRoute, placed.url, fields, "0".repeat(32))).status).toBe(403);
  expect((await post(outRoute, placed.url, fields, null)).status).toBe(403);
  expect((await post(outRoute, placed.url.replace(key, "x".repeat(32)), fields, account.token)).status).toBe(404); // a wrong key
  expect((await post(outRoute, placed.url.replace(`call=${callId}`, "call=999999999"), fields, account.token)).status).toBe(404); // unknown
  expect((await post(outRoute, placed.url, { ...fields, AccountSid: `AC${"0".repeat(32)}` }, account.token)).status).toBe(404); // another account
  expect((await callRow(callId)).status).toBe("ringing_agent");

  // Twilio's own request: press 1 first (EN310); nothing is dialed or written, and asking again only asks again
  const connect = `${placed.url}&part=connect`;
  expect(await post(outRoute, placed.url, fields, account.token)).toEqual({ status: 200, body: PRESS_ONE(connect) });
  expect(await post(outRoute, placed.url, fields, account.token)).toEqual({ status: 200, body: PRESS_ONE(connect) });
  expect((await callRow(callId)).status).toBe("ringing_agent");
  // they pressed 1: who they are connected to, then the Dial from the business number to Ann
  expect((await post(outRoute, connect, pressed(account, placed, "1"), "0".repeat(32))).status).toBe(403);
  const answer = await post(outRoute, connect, pressed(account, placed, "1"), account.token);
  expect(answer.status).toBe(200);
  expect(answer.body).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna" language="en-US">Connecting you to Ann.</Say><Dial callerId="${number.phone_number}"><Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">${ANN}</Number></Dial></Response>`,
  );
  expect((await callRow(callId)).status).toBe("connecting");
  // a replay (the same signed request again) gets 404: never a second dial; nor is the question asked again
  expect((await post(outRoute, connect, pressed(account, placed, "1"), account.token)).status).toBe(404);
  expect((await post(outRoute, placed.url, fields, account.token)).status).toBe(404);
  expect((await callRow(callId)).status).toBe("connecting");

  // Ann answers (Task 83's leg step, by ParentCallSid), then the call ends: its length through the status step, and no missed call
  const leg = { AccountSid: account.sid, CallSid: `CA${randomUUID().replaceAll("-", "")}`, ParentCallSid: placed.sid, CallStatus: "in-progress", To: ANN, From: number.phone_number, Direction: "outbound-dial" };
  expect((await post(stepRoute, `${APP}/api/hooks/twilio/voice/leg`, leg, account.token, "leg")).status).toBe(200);
  const ended = { ...fields, CallStatus: "completed", CallDuration: "185" };
  expect((await post(stepRoute, placed.status_callback, ended, "0".repeat(32), "status")).status).toBe(403); // not signed by the account
  expect((await post(stepRoute, placed.status_callback, ended, account.token, "status")).status).toBe(200);
  expect(await callRow(callId)).toMatchObject({ status: "ended", answered: true, duration_seconds: 185 });
  expect(fx.automationEvents({ id: clientId }, "call.missed")).toBe(0);
  expect(ok(await admin.from("conversations").select("preview, last_direction, unread").eq("contact_id", ann).single(), "the conversation")).toEqual({
    preview: "Call, 4 min",
    last_direction: "out",
    unread: 0,
  });
});

test("a cell nobody answers: the call is not connected, the contact never dialed, and it is no missed call", async () => {
  const { clientId, account, ann } = await callingClient("Calls Unanswered");
  const started = await as(owner, () => startCall({ clientId, contactId: ann }));
  const callId = (started as { data: { callId: number } }).data.callId;
  const placed = account.calls[0]!;
  const fields = { ...answeredFields(account, placed), CallStatus: "no-answer", CallDuration: "0" };
  expect((await post(stepRoute, placed.status_callback, fields, account.token, "status")).status).toBe(200);
  expect(await callRow(callId)).toMatchObject({ status: "not_connected", answered: false });
  expect(fx.automationEvents({ id: clientId }, "call.missed")).toBe(0);
  // Twilio asks the Url after all (a late request): nothing is dialed
  expect((await post(outRoute, placed.url, answeredFields(account, placed), account.token)).status).toBe(404);
  expect((await post(outRoute, `${placed.url}&part=connect`, pressed(account, placed, "1"), account.token)).status).toBe(404);
});

test("a voicemail, a decline or another key never dials the contact: the call hangs up and ends not connected (EN310)", async () => {
  const { clientId, account, ann } = await callingClient("Calls Voicemail");
  const started = await as(owner, () => startCall({ clientId, contactId: ann }));
  const callId = (started as { data: { callId: number } }).data.callId;
  const placed = account.calls[0]!;
  const connect = `${placed.url}&part=connect`;
  // the cell's voicemail answers: it hears the question, presses nothing, and the Gather falls to the Hangup (no request to connect)
  expect((await post(outRoute, placed.url, answeredFields(account, placed), account.token)).body).toBe(PRESS_ONE(connect));
  // a key other than 1, or a connect request with no digit: hang up, nothing dialed or written
  const hangUp = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
  expect(await post(outRoute, connect, pressed(account, placed, "2"), account.token)).toEqual({ status: 200, body: hangUp });
  expect(await post(outRoute, connect, pressed(account, placed), account.token)).toEqual({ status: 200, body: hangUp });
  expect((await callRow(callId)).status).toBe("ringing_agent");
  // the end: completed (the voicemail did answer) but never connected
  expect((await post(stepRoute, placed.status_callback, { ...answeredFields(account, placed), CallStatus: "completed", CallDuration: "14" }, account.token, "status")).status).toBe(200);
  expect(await callRow(callId)).toMatchObject({ status: "not_connected", answered: false, duration_seconds: 14 });
  expect(fx.automationEvents({ id: clientId }, "call.missed")).toBe(0);
});

test("one ringing call per person: a second press while the first rings is refused (M-1)", async () => {
  const { clientId, account, ann } = await callingClient("Calls Twice");
  const bo = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Bo", phone: "+13125550112", timezone: openZone() }).select("id").single(), "add Bo").id;
  expect(await as(owner, () => startCall({ clientId, contactId: ann }))).toMatchObject({ ok: true });
  expect(await as(owner, () => startCall({ clientId, contactId: ann }))).toEqual({ ok: false, error: "You already have a call ringing. Finish it first." });
  expect(await as(owner, () => startCall({ clientId, contactId: bo }))).toEqual({ ok: false, error: "You already have a call ringing. Finish it first." });
  expect(account.calls).toHaveLength(1); // the cell rang once
});

test("a closed day and the contact's quiet hours ask first; Call anyway goes on, never through Do not disturb (EN312, EN313)", async () => {
  const { clientId, account, ann } = await callingClient("Calls Closed");
  const name = ok(await admin.from("clients").select("name").eq("id", clientId).single(), "the client").name;
  const today = new Date().toISOString().slice(0, 10);
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  ok(await admin.from("client_closed_days").insert({ client_id: clientId, label: "Closed", starts_on: day(-1), ends_on: day(1) }).select("id"), `closed around ${today}`);
  expect(await as(owner, () => startCall({ clientId, contactId: ann }))).toEqual({ ok: true, data: { ask: `${name} is closed today. Call anyway?` } });
  expect(account.calls).toHaveLength(0);
  expect(ok(await admin.from("calls").select("id").eq("client_id", clientId), "the calls")).toHaveLength(0); // asking writes nothing

  // their quiet hours too: their own time of day
  const zone = quietZone();
  ok(await admin.from("contacts").update({ timezone: zone }).eq("id", ann).select("id"), "Ann lives where it is night");
  const local = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date()).replace(/\u202f/g, " ");
  const asked = await as(owner, () => startCall({ clientId, contactId: ann }));
  expect(asked).toEqual({ ok: true, data: { ask: expect.stringMatching(new RegExp(`^${name} is closed today, and it's \\d{1,2}:\\d{2} [AP]M for Ann, (before calling hours|after calling hours|on a Sunday morning)\\. Call anyway\\?$`)) } });
  expect((asked as { data: { ask: string } }).data.ask).toContain(local.slice(0, local.indexOf(":"))); // their hour

  // Call anyway rings
  const started = await as(owner, () => startCall({ clientId, contactId: ann, anyway: true }));
  expect(started).toMatchObject({ ok: true, data: { demo: false, cellEnding: "0190" } });
  expect(account.calls).toHaveLength(1);

  // never through Do not disturb
  ok(await admin.from("calls").update({ status: "not_connected" }).eq("client_id", clientId).select("id"), "that call ended");
  ok(await admin.from("contact_dnd").insert({ client_id: clientId, contact_id: ann, channel: "voice", source: "manual" }).select("id"), "Do not disturb on calls");
  expect(await as(owner, () => startCall({ clientId, contactId: ann, anyway: true }))).toEqual({ ok: false, error: "Do not disturb is on for calls to this contact." });
  expect(account.calls).toHaveLength(1);
});

test("a number that records: both hear the notice, the contact on their end before the two are connected", async () => {
  const { clientId, account, number, numberId, ann } = await callingClient("Calls Recorded");
  expect(
    await as(owner, () =>
      saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: true, record_notice: "Calls are recorded." }),
    ),
  ).toMatchObject({ ok: true });
  await as(owner, () => startCall({ clientId, contactId: ann }));
  const placed = account.calls[0]!;
  const notice = `${placed.url}&part=notice`;
  // the notice is not answered before the person picked up
  expect((await post(outRoute, notice, { AccountSid: account.sid, CallSid: `CA${"1".repeat(32)}` }, account.token)).status).toBe(404);
  const answer = await post(outRoute, `${placed.url}&part=connect`, pressed(account, placed, "1"), account.token);
  expect(answer.body).toContain('<Say voice="Polly.Joanna" language="en-US">Connecting you to Ann.</Say><Say voice="Polly.Joanna" language="en-US">Calls are recorded.</Say>');
  expect(answer.body).toContain(`<Dial callerId="${number.phone_number}" record="record-from-answer-dual" recordingStatusCallback="${APP}/api/hooks/twilio/voice/recording"`);
  expect(answer.body).toContain(`url="${notice.replaceAll("&", "&amp;")}"`);
  // the contact answered: Twilio asks the notice (the child call's request)
  const child = { AccountSid: account.sid, CallSid: `CA${"2".repeat(32)}`, ParentCallSid: placed.sid, To: ANN, From: number.phone_number, Direction: "outbound-dial" };
  const said = await post(outRoute, notice, child, account.token);
  expect(said).toEqual({ status: 200, body: '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna" language="en-US">Calls are recorded.</Say></Response>' });
});

test("Twilio refuses the call: it is marked not connected and the person reads why; the voice gate refuses before Twilio", async () => {
  const { clientId, account, ann } = await callingClient("Calls Refused");
  twilio.failCall.push({ status: 400, body: { code: 21215, message: "Geo permissions", more_info: "", status: 400 } });
  expect(await as(owner, () => startCall({ clientId, contactId: ann }))).toEqual({ ok: false, error: MY_CALLS_WORDS.failed });
  expect(ok(await admin.from("calls").select("status, answered").eq("client_id", clientId).single(), "the call")).toEqual({ status: "not_connected", answered: false });
  expect(JSON.stringify(logged)).toContain("+1******0190"); // the log names the cell masked

  ok(await admin.from("contact_dnd").insert({ client_id: clientId, contact_id: ann, channel: "voice", source: "manual" }).select("id"), "Do not disturb on calls");
  const before = account.calls.length + twilio.failCall.length;
  expect(await as(owner, () => startCall({ clientId, contactId: ann }))).toEqual({ ok: false, error: "Do not disturb is on for calls to this contact." });
  expect(account.calls.length + twilio.failCall.length).toBe(before);
  expect(ok(await admin.from("calls").select("id").eq("client_id", clientId), "the calls")).toHaveLength(1); // nothing new written
});

// F2-N fix round 1 (review M4): a credit-repair client's Call is refused on the server too, here one whose Twilio account is still connected
// from before (C01); a funding account's Call rings as on any other pack (Ruling EN962)
test("a credit-repair client's Call is refused on the server and nothing rings; a funding client's rings", async () => {
  const credit = await callingClient("Calls Credit");
  ok(await admin.from("clients").update({ pack_key: "credit-repair" }).eq("id", credit.clientId).select("id"), "credit repair, its Twilio still connected");
  expect(await as(owner, () => startCall({ clientId: credit.clientId, contactId: credit.ann }))).toEqual({ ok: false, error: MY_CALLS_WORDS.notSetUp });
  expect(credit.account.calls).toHaveLength(0);
  expect(ok(await admin.from("calls").select("id").eq("client_id", credit.clientId), "the calls")).toEqual([]);
  const funding = await callingClient("Calls Funding");
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", funding.clientId).select("id"), "funding");
  expect(await as(owner, () => startCall({ clientId: funding.clientId, contactId: funding.ann }))).toMatchObject({ ok: true, data: { demo: false, cellEnding: "0190" } });
  expect(funding.account.calls).toHaveLength(1);
});

// F2-N fix round 2 (re-review M5): the demo exception of the credit-repair refusal: a demo agency's calls are recorded on any pack (EN283)
test("a demo agency's credit-repair client's Call is still recorded Demo", async () => {
  const demo = await fx.member("owner");
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Demo Credit ${randomUUID().slice(0, 6)}`, pack_key: "credit-repair" }).select("id").single(), "a demo credit-repair client").id;
    const ann = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", phone: ANN }).select("id").single(), "add Ann").id;
    expect(await as(demo, () => startCall({ clientId, contactId: ann }))).toMatchObject({ ok: true, data: { demo: true, cellEnding: null } });
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is no demo again");
  }
});

test("a demo agency's Call is recorded Demo and never reaches Twilio (EN283)", async () => {
  const demo = await fx.member("owner");
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Demo Calls ${randomUUID().slice(0, 6)}` }).select("id").single(), "a demo client").id;
    const ann = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", phone: ANN }).select("id").single(), "add Ann").id;
    const requests = twilio.requests.length;
    const started = await as(demo, () => startCall({ clientId, contactId: ann })); // no cell saved, no number: a demo needs neither
    expect(started).toMatchObject({ ok: true, data: { demo: true, cellEnding: null } });
    expect(twilio.requests.length).toBe(requests);
    expect(ok(await admin.from("calls").select("status, provider").eq("client_id", clientId).single(), "the call")).toEqual({ status: "demo", provider: "demo" });
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is no demo again");
  }
});

test("an outcome starts an After a call workflow (call.outcome, then add a tag), with the call's length as a condition", async () => {
  const { clientId, account, ann } = await callingClient("Calls Outcome");
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_outcome1", kind: "call.outcome", params: { outcome: "booked" } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [
      {
        id: "n_long0001",
        type: "if_else",
        branches: [{ label: "Long", when: { any: [{ all: [{ field: "call.duration_seconds", op: "gte", value: 60 }] }] }, nodes: [{ id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "booked_by_phone" } }] }],
        else: [{ id: "n_tag00002", type: "action", kind: "add_tag", params: { tag: "short_call" } }],
      },
    ],
  };
  await publishWorkflow(fx, { id: clientId }, def);
  const started = await as(owner, () => startCall({ clientId, contactId: ann }));
  const callId = (started as { data: { callId: number } }).data.callId;
  const placed = account.calls[0]!;
  await post(outRoute, `${placed.url}&part=connect`, pressed(account, placed, "1"), account.token);
  await post(stepRoute, placed.status_callback, { ...answeredFields(account, placed), CallStatus: "completed", CallDuration: "185" }, account.token, "status");

  expect(await as(owner, () => setCallOutcome({ callId, outcome: "no_answer" }))).toEqual({ ok: true, data: { outcome: "no_answer" } }); // once it ended (M-3)
  await tick();
  expect(ok(await admin.from("contacts").select("tags").eq("id", ann).single(), "Ann").tags).toEqual([]); // another outcome: not started
  expect(await as(owner, () => setCallOutcome({ callId, outcome: "booked" }))).toEqual({ ok: true, data: { outcome: "booked" } }); // changed within 15 minutes
  await tick();
  expect(ok(await admin.from("contacts").select("tags").eq("id", ann).single(), "Ann").tags).toEqual(["booked_by_phone"]);
  expect(await as(owner, () => setCallOutcome({ callId: 999_999_999, outcome: "booked" }))).toEqual({ ok: false, error: "This call was not found. Open the conversation again." });
});
