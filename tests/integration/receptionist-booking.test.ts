// Task RXb-1 (spec rx-receptionist-spec.md revision 2.2, §8.4, §10.10; C312, C334, C335; EN514 Q2): the receptionist's live find_times and
// book end to end against the local Supabase: the call made by the voice route's `in` step, the socket's claim (RXa-3b's call, made here
// through scopedDb), then each tool through runTool with the session's scopedDb and generation. Nothing reaches Twilio, and no socket opens.
// Fixtures write the receptionist's tables as the superuser (C296).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { attachTwilioNumbers, connectTwilio, saveNumberCalls } from "@/lib/actions/connections";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { runTool, type Slot, type ToolSession } from "@/lib/receptionist/tools";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, wallClockToIso } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type MockAccount, type MockNumber, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CALLER = "+12125550188";
const ZONE = "America/Chicago";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
// the Saturday 7 to 13 days ahead, and the Monday after it
const SAT = (superuserQuery(`select (current_date + 7 + (6 - extract(dow from current_date + 7)::int + 7) % 7)::text as d`)[0] as { d: string }).d;
const MON = addDays(SAT, 2);

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const callSid = () => `CA${randomUUID().replaceAll("-", "")}`;

type Rx = { clientId: number; account: MockAccount; number: MockNumber; visit: number; deposit: number; klass: number; tune: number };
// A client with its own Twilio account and one number with calls on, the receptionist always answering and live (C296). The owner works
// Monday to Friday on "visit" (Furnace tune-up: a price, no deposit) and Saturdays on "class" (a class) and "deposit" (New system install: a
// deposit); all three are on the receptionist's list, and the first name is its one field.
async function receptionist(name: string): Promise<Rx> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toMatchObject({ ok: true });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  expect(
    await as(owner, () =>
      saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: false, record_notice: "This call may be recorded." }),
    ),
  ).toMatchObject({ ok: true });
  ok(await admin.from("client_plans").insert({ client_id: clientId, plan_key: "starter" }).select("client_id").single(), "Starter");
  superuserExec(`do $$ declare wk bigint; we bigint; t bigint; i bigint; begin
    insert into public.services (client_id, name, duration_min, price_cents) values (${clientId}, 'Furnace tune-up', 60, 12900) returning id into t;
    insert into public.services (client_id, name, duration_min, price_cents, deposit_cents) values (${clientId}, 'New system install', 60, 500000, 10000) returning id into i;
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${owner.id}', 'Week', '${ZONE}') returning id into wk;
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${owner.id}', 'Weekend', '${ZONE}') returning id into we;
    insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, wk, d, '09:00', '17:00' from generate_series(1, 5) d;
    insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes) values (${clientId}, we, 6, '09:00', '17:00');
    insert into public.calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
    values (${clientId}, 'Visit', 'visit', 'personal', '${owner.id}', t, 60, 60, 0, 365),
           (${clientId}, 'Install', 'install', 'personal', '${owner.id}', i, 60, 60, 0, 365),
           (${clientId}, 'Class', 'class', 'class', null, null, 60, 60, 0, 365);
    insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id)
    select k.client_id, k.id, '${owner.id}', case when k.slug = 'visit' then wk else we end from public.calendars k where k.client_id = ${clientId};
  end $$`);
  const ids = Object.fromEntries((superuserQuery(`select slug, id from public.calendars where client_id = ${clientId}`) as { slug: string; id: number }[]).map((r) => [r.slug, Number(r.id)]));
  const tune = Number((superuserQuery(`select id from public.services where client_id = ${clientId} and name = 'Furnace tune-up'`)[0] as { id: number }).id);
  superuserExec(`update public.phone_numbers set receptionist_mode = 'always' where id = ${numberId}`);
  superuserExec(
    `insert into public.receptionist_settings (client_id, status, record, allowed_fields, allowed_calendars)
     values (${clientId}, 'live', false, '{contact.first_name}', '{${ids.visit},${ids.install},${ids.class}}')`,
  );
  return { clientId, account, number, visit: ids.visit!, deposit: ids.install!, klass: ids.class!, tune };
}

// the caller's call in through the `in` step, then its socket's claim: the live session the tools run in, at its generation
async function liveCall(rx: Rx, from = CALLER): Promise<{ tool: ToolSession; callId: number }> {
  const sid = callSid();
  const fields = { AccountSid: rx.account.sid, CallSid: sid, From: from, To: rx.number.phone_number, Direction: "inbound", CallStatus: "in-progress", ApiVersion: "2010-04-01" };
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
  const callId = ok(await admin.from("calls").select("id").eq("provider_call_id", sid).single(), "read the call").id;
  return { callId, tool: { kind: "live", clientId: rx.clientId, sessionId: stream![1]!, gen: gen!, db, zone: ZONE, now: new Date() } };
}
const times = async (tool: ToolSession, fromDay?: string): Promise<Slot[]> => {
  const result = await runTool({ name: "find_times", input: fromDay ? { from_day: fromDay } : {} }, tool);
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return (result as { slots: Slot[] }).slots;
};
const at = (day: string, time: string) => wallClockToIso(`${day}T${time}`, ZONE)!;
const visitsOf = async (rx: Rx) =>
  (await admin.from("appointments").select("id, contact_id, calendar_id, service_id, starts_at, booked_via, notes").eq("client_id", rx.clientId).order("id")).data!;
const sessionOf = async (tool: ToolSession) => (await admin.from("receptionist_sessions").select("contact_id, appointment_id").eq("id", tool.sessionId).single()).data!;
const callOf = async (callId: number) => (await admin.from("calls").select("contact_id, contact_new").eq("id", callId).single()).data!;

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

test("a caller with caller ID: free times on the owner's calendars only (never a class or a deposit service), then one booking, booked_via ai", async () => {
  const rx = await receptionist("Booking");
  const call = await liveCall(rx);
  const contactId = (await callOf(call.callId)).contact_id!;
  // the owner's Saturday is on the class and deposit calendars only: never offered, so the times start on Monday, a morning and an afternoon
  const slots = await times(call.tool, SAT);
  expect(slots).toEqual([
    { start: at(MON, "09:00"), serviceId: rx.tune, calendarId: rx.visit, fee: true, address: false },
    { start: at(MON, "12:00"), serviceId: rx.tune, calendarId: rx.visit, fee: true, address: false },
    { start: at(addDays(MON, 1), "09:00"), serviceId: rx.tune, calendarId: rx.visit, fee: true, address: false },
  ]);
  await expect(runTool({ name: "book", input: { choice: 1 }, slot: { start: at(SAT, "10:00"), serviceId: null, calendarId: rx.deposit } }, call.tool)).resolves.toEqual({ ok: false, code: "RC025" });
  await expect(runTool({ name: "book", input: { choice: 1 }, slot: { start: at(SAT, "10:00"), serviceId: null, calendarId: rx.klass } }, call.tool)).resolves.toEqual({ ok: false, code: "RC024" });
  await expect(runTool({ name: "book", input: { choice: 1 }, slot: slots[0] }, call.tool)).resolves.toEqual({ ok: true });
  const [visit] = await visitsOf(rx);
  expect(visit).toMatchObject({ contact_id: contactId, calendar_id: rx.visit, service_id: rx.tune, booked_via: "ai", notes: null });
  expect(Date.parse(visit!.starts_at)).toBe(Date.parse(slots[0]!.start));
  expect(await sessionOf(call.tool)).toEqual({ contact_id: contactId, appointment_id: visit!.id });
  // one booking a call; the time just booked is no longer offered
  await expect(runTool({ name: "book", input: { choice: 2 }, slot: slots[1] }, call.tool)).resolves.toEqual({ ok: false, code: "RC026" });
  expect((await times(call.tool, SAT))[0]!.start).toBe(at(MON, "10:00"));
  expect(await visitsOf(rx)).toHaveLength(1);
});

test("a withheld caller: the typed number makes the contact, set on the call (made by this call, C335) and the session; the address in the notes (C334)", async () => {
  const rx = await receptionist("Withheld");
  const call = await liveCall(rx, "anonymous");
  expect(await callOf(call.callId)).toEqual({ contact_id: null, contact_new: false });
  const [slot] = await times(call.tool, SAT);
  await expect(runTool({ name: "book", input: { choice: 1 }, slot: slot!, value: "+14155550101", address: "12 Main St, Apt 4" }, call.tool)).resolves.toEqual({ ok: true });
  const made = ok(await admin.from("contacts").select("id, phone, source, imported_at").eq("client_id", rx.clientId).eq("phone", "+14155550101").single(), "the contact");
  expect(made).toMatchObject({ source: "Phone call", imported_at: null });
  expect(await callOf(call.callId)).toEqual({ contact_id: made.id, contact_new: true });
  expect(await sessionOf(call.tool)).toMatchObject({ contact_id: made.id });
  expect(await visitsOf(rx)).toMatchObject([{ contact_id: made.id, booked_via: "ai", notes: "Address the caller gave: 12 Main St, Apt 4" }]);
  // the contact this call made takes the caller's name (RXb-3's rules)
  await expect(runTool({ name: "set_field", input: { key: "first_name", value: "Maria" } }, call.tool)).resolves.toEqual({ ok: true });
});

test("a withheld caller who types a number a contact holds: booked for that contact, which stays one that existed before, so nothing writes to it", async () => {
  const rx = await receptionist("Matched");
  const contactId = ok(await admin.from("contacts").insert({ client_id: rx.clientId, first_name: "Ann", phone: CALLER }).select("id").single(), "the contact").id;
  const call = await liveCall(rx, "anonymous");
  const [slot] = await times(call.tool, SAT);
  await expect(runTool({ name: "book", input: { choice: 1 }, slot: slot!, value: CALLER }, call.tool)).resolves.toEqual({ ok: true });
  expect(await callOf(call.callId)).toEqual({ contact_id: contactId, contact_new: false });
  await expect(runTool({ name: "set_field", input: { key: "first_name", value: "Mia" } }, call.tool)).resolves.toEqual({ ok: false, code: "RC021" });
  expect((await admin.from("contacts").select("first_name").eq("id", contactId).single()).data).toEqual({ first_name: "Ann" });
});

test("m4 (EN547): two bookings at once on one call: the session's lock lets one book, and the other is RC026", async () => {
  const rx = await receptionist("Twice");
  const call = await liveCall(rx);
  const slots = await times(call.tool, SAT);
  const results = await Promise.all([slots[0]!, slots[1]!].map((slot) => runTool({ name: "book", input: { choice: 1 }, slot }, call.tool)));
  expect(results.map((r) => (r.ok ? "ok" : r.code)).sort()).toEqual(["RC026", "ok"]);
  const visits = await visitsOf(rx);
  expect(visits).toHaveLength(1);
  expect((await sessionOf(call.tool)).appointment_id).toBe(visits[0]!.id);
});

test("a socket the reconnect replaced reads no times and books nothing (C288, NI1)", async () => {
  const rx = await receptionist("Stale");
  const call = await liveCall(rx);
  const [slot] = await times(call.tool, SAT);
  expect((await call.tool.db.rpc("receptionist_key_rotate", { p_session: call.tool.sessionId })).data).toEqual(expect.any(String));
  await expect(runTool({ name: "find_times", input: {} }, call.tool)).resolves.toEqual({ ok: false, code: "RC023" });
  await expect(runTool({ name: "book", input: { choice: 1 }, slot: slot! }, call.tool)).resolves.toEqual({ ok: false, code: "RC023" });
  expect(await visitsOf(rx)).toEqual([]);
});
