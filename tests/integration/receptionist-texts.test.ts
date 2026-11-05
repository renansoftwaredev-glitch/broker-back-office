// Task RXb-2 (spec rx-receptionist-spec.md revision 2.2, §8.4 text_link, §10.8, §19; C2, NI2, NI3, Nm4): the receptionist's text on a call
// end to end against the local Supabase: the call made by the voice route's `in` step (its StirVerstat), the socket's claim (RXa-3b's call,
// made here through scopedDb), then text_link through runTool with the session's scopedDb and generation. Texts go to the Twilio mock only;
// no socket opens. Fixtures write the receptionist's tables as the superuser (C296).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { attachTwilioNumbers, connectTwilio, saveNumberCalls } from "@/lib/actions/connections";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { LINES } from "@/lib/receptionist/lines";
import { runTool, type ToolSession } from "@/lib/receptionist/tools";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type MockAccount, type MockNumber, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CALLER = "+12125550188";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;

// a place's zone where it is now between `from` and `to` o'clock (contacts take Area/Location zones only), so the quiet window is open (13
// to 18, every day) or closed (1 to 6) whenever the file runs
const ZONES = ["Pacific/Pago_Pago", "Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York",
  "America/Sao_Paulo", "Atlantic/Azores", "Europe/London", "Europe/Paris", "Europe/Athens", "Europe/Moscow", "Asia/Dubai", "Asia/Karachi", "Asia/Dhaka",
  "Asia/Bangkok", "Asia/Shanghai", "Asia/Tokyo", "Australia/Brisbane", "Pacific/Noumea", "Pacific/Auckland", "Pacific/Kiritimati"];
const zoneAt = (from: number, to: number) => {
  const hour = (zone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= from && hour(z) <= to);
  if (!zone) throw new Error("no zone at that hour");
  return zone;
};
const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const callSid = () => `CA${randomUUID().replaceAll("-", "")}`;

type Rx = { clientId: number; business: string; account: MockAccount; number: MockNumber; slug: string; contactId: number };
// A client with its own Twilio account (texting approved) and one number with calls on, the receptionist always answering and live, its
// texting campaign listing phone-call sign-ups (C296); a booking page ("visit"); Ann, whose phone is the caller's.
async function receptionist(name: string, zone = zoneAt(13, 18)): Promise<Rx> {
  const business = `${name} ${randomUUID().slice(0, 6)}`;
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: business, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toMatchObject({ ok: true });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("client_id"), "approve A2P");
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  expect(
    await as(owner, () =>
      saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: false, record_notice: "This call may be recorded." }),
    ),
  ).toMatchObject({ ok: true });
  ok(await admin.from("client_plans").insert({ client_id: clientId, plan_key: "starter" }).select("client_id").single(), "Starter");
  superuserExec(`do $$ declare wk bigint; begin
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${owner.id}', 'Week', 'America/Chicago') returning id into wk;
    insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min) values (${clientId}, 'Visit', 'visit', 'personal', '${owner.id}', 60);
    insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) select k.client_id, k.id, '${owner.id}', wk from public.calendars k where k.client_id = ${clientId};
  end $$`);
  superuserExec(`update public.phone_numbers set receptionist_mode = 'always', text_optin_listed = true where id = ${numberId}`);
  superuserExec(`insert into public.receptionist_settings (client_id, status, record) values (${clientId}, 'live', false)`);
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", phone: CALLER, timezone: zone }).select("id").single(), "Ann").id;
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", clientId).single(), "the slug").booking_slug;
  return { clientId, business, account, number, slug, contactId };
}

// the caller's call in through the `in` step with its attestation, then its socket's claim: the live session the tools run in
async function liveCall(rx: Rx, stir = "TN-Validation-Passed-A"): Promise<ToolSession> {
  const sid = callSid();
  const fields = { AccountSid: rx.account.sid, CallSid: sid, From: CALLER, To: rx.number.phone_number, Direction: "inbound", CallStatus: "in-progress", ApiVersion: "2010-04-01", StirVerstat: stir };
  const url = `${APP}/api/hooks/twilio/voice/in`;
  const response = await voiceRoute(
    new Request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(rx.account.token, url, fields) }, body: new URLSearchParams(fields).toString() }),
    { params: Promise.resolve({ step: "in" }) },
  );
  const body = await response.text();
  const stream = body.match(/receptionist\/([0-9a-f-]{36})"><Parameter name="k" value="([0-9a-f]{64})"\/>/);
  expect(stream, body).not.toBeNull();
  const db = scopedDb(admin, rx.clientId);
  const gen = (await db.rpc("receptionist_socket_claim", { p_session: stream![1]!, p_key: stream![2]!, p_call_sid: sid, p_account_sid: rx.account.sid })).data;
  expect(gen).toBe(0);
  return { kind: "live", clientId: rx.clientId, sessionId: stream![1]!, gen: gen!, db, zone: "America/Chicago", now: new Date() };
}
const text = (tool: ToolSession) => runTool({ name: "text_link", input: { kind: "booking" }, serviceId: null, value: "Yes, please." }, tool);
const consentsOf = (tool: ToolSession) =>
  superuserQuery(`select texts_sent, stir_verstat, answer from private.receptionist_text_consents where session_id = '${tool.sessionId}'`) as { texts_sent: number; stir_verstat: string; answer: string }[];
const tasksOf = async (rx: Rx) => (await admin.from("tasks").select("contact_id, title, engine_key").eq("client_id", rx.clientId)).data!;
const messagesOf = async (rx: Rx) => (await admin.from("messages").select("status, client_number").eq("client_id", rx.clientId).eq("direction", "out")).data!;
const publicConsents = async (rx: Rx) => (await admin.from("consents").select("id").eq("client_id", rx.clientId)).data!;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("a verified caller who said yes: the booking page by text, from the number they called, to the number they called from; the yes kept privately", async () => {
  const rx = await receptionist("Texts");
  const call = await liveCall(rx);
  await expect(text(call)).resolves.toEqual({ ok: true, sent: true });
  expect(rx.account.messages).toEqual([
    expect.objectContaining({ to: CALLER, from: rx.number.phone_number, body: `${rx.business}: here is the booking page you asked for: ${APP}/b/${rx.slug}/visit Reply STOP to opt out.` }),
  ]);
  expect(await messagesOf(rx)).toEqual([{ status: "sent", client_number: rx.number.phone_number }]);
  expect(consentsOf(call)).toEqual([{ texts_sent: 1, stir_verstat: "TN-Validation-Passed-A", answer: "Yes, please." }]);
  expect(await publicConsents(rx)).toEqual([]); // C2: never a standing consent
  expect(await tasksOf(rx)).toEqual([]);
});

test("quiet hours hold the text: no text now or later, and a team task holds the request (NI3)", async () => {
  const rx = await receptionist("Quiet", zoneAt(1, 6));
  const call = await liveCall(rx);
  await expect(text(call)).resolves.toEqual({ ok: true, sent: false });
  expect(rx.account.messages).toEqual([]);
  expect(await messagesOf(rx)).toEqual([]);
  expect((await admin.from("scheduled_messages").select("id").eq("client_id", rx.clientId)).data).toEqual([]);
  expect(await tasksOf(rx)).toEqual([
    { contact_id: rx.contactId, title: "Follow up with Ann: on a call, they asked for a text with the booking page, and it could not be sent.", engine_key: `receptionist_text:${call.sessionId}:booking` },
  ]);
  expect(consentsOf(call)).toMatchObject([{ texts_sent: 0 }]); // the yes is kept; a hold is never counted
  // the brain's words for it: never a promise
  expect(LINES.textHeld).toBe("I can't text that right now. I'll pass your message to the team.");
});

test("a caller Twilio attested only as diverted is never texted: no yes kept, a team task instead (NI2)", async () => {
  const rx = await receptionist("Diverted");
  const call = await liveCall(rx, "TN-Validation-Passed-A-Diverted");
  await expect(text(call)).resolves.toEqual({ ok: true, sent: false });
  expect(rx.account.messages).toEqual([]);
  expect(consentsOf(call)).toEqual([]);
  expect((await tasksOf(rx)).map((t) => t.engine_key)).toEqual([`receptionist_text:${call.sessionId}:booking`]);
});

test("a number whose texting campaign does not list phone-call sign-ups texts nothing (text_optin_listed off)", async () => {
  const rx = await receptionist("Unlisted");
  superuserExec(`update public.phone_numbers set text_optin_listed = false where client_id = ${rx.clientId}`);
  const call = await liveCall(rx);
  await expect(text(call)).resolves.toEqual({ ok: true, sent: false });
  expect(rx.account.messages).toEqual([]);
  expect(consentsOf(call)).toEqual([]);
});

test("the same ask again on the call is the same text, sent once; a socket the reconnect replaced texts nothing (C288, NI1)", async () => {
  const rx = await receptionist("Again");
  const call = await liveCall(rx);
  await expect(text(call)).resolves.toEqual({ ok: true, sent: true });
  await expect(text(call)).resolves.toEqual({ ok: true, sent: true });
  expect(rx.account.messages).toHaveLength(1);
  expect(consentsOf(call)).toMatchObject([{ texts_sent: 1 }]);
  expect((await call.db.rpc("receptionist_key_rotate", { p_session: call.sessionId })).data).toEqual(expect.any(String));
  await expect(runTool({ name: "text_link", input: { kind: "reschedule" }, value: "Yes." }, call)).resolves.toEqual({ ok: false, code: "RC023" });
  expect(rx.account.messages).toHaveLength(1);
  expect(await tasksOf(rx)).toEqual([]);
});

// Fix round 1 (EN556 M4): two texts at once on a call with 2 already sent: message_begin takes the contact's send lock before the gate reads
// the count, so exactly one goes and the cap holds; the other is held with its team task
test("two texts at once at the third: exactly one is sent, the count stops at 3, the other makes its team task", async () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(40));
  const rx = await receptionist("Race");
  const call = await liveCall(rx);
  await expect(text(call)).resolves.toEqual({ ok: true, sent: true });
  // a visit of Ann's that can still move, for the reschedule link
  superuserExec(`insert into public.appointments (client_id, contact_id, calendar_id, title, starts_at, ends_at, assigned_user_id)
    select ${rx.clientId}, ${rx.contactId}, k.id, 'Tune-up', now() + interval '3 days', now() + interval '3 days 1 hour', '${owner.id}'
    from public.calendars k where k.client_id = ${rx.clientId} and k.slug = 'visit'`);
  superuserExec(`update private.receptionist_text_consents set texts_sent = 2 where session_id = '${call.sessionId}'`);
  const results = await Promise.all([
    runTool({ name: "text_link", input: { kind: "reschedule" }, value: "Yes." }, call),
    runTool({ name: "text_link", input: { kind: "booking" }, serviceId: 999_999, value: "Sure." }, call),
  ]);
  expect(results.filter((r) => r.ok && r.sent)).toHaveLength(1);
  expect(results.every((r) => r.ok)).toBe(true);
  expect(rx.account.messages).toHaveLength(2);
  expect(consentsOf(call)).toMatchObject([{ texts_sent: 3 }]);
  expect(await tasksOf(rx)).toHaveLength(1);
});
