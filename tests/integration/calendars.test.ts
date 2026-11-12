// Task R5a-1 end to end against the local Supabase: an owner sets up a service, a staff member's week and their personal calendar through
// the actions; the staff member reads the free times; a booking fires appointment.booked, which the HVAC pack's appointment reminders
// template answers unchanged (the confirmation goes, the run waits for the visit), and a move moves its waits; the assigned person is told
// in the app. Last, races between two real sessions (one held open, one a member's call): two bookings of the day's only time; one person's
// calendars on schedules in two time zones (review I2); a move, and a cancellation, against a booking; two people on one capped calendar; and
// two bookings either side of midnight UTC (fix round 1, m1). Task R5a-2 fix round 2 (EN380): a person put on a schedule while it is given
// to someone else, both ways round.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here

import { markAppointment } from "@/lib/actions/appointments";
import { bookAppointment, calendarSlots, cancelAppointment, moveAppointment, saveAppointmentNotes, saveCalendar, saveSchedule, saveService, setCalendarMembers } from "@/lib/actions/calendars";
import { CODE_MESSAGES } from "@/lib/actions/common";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { loadAllPacks } from "@/lib/packs/load";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { clockDays, fakeEmail, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let owner: Member;
let staff: Member;
let clientId: number;
let ana: number;

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const iso = (ms: number) => new Date(ms).toISOString();
// a whole hour `days` days from now
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const ALL_WEEK = (opens: string, closes: string) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens, closes }));

// The owner's setup for the staff member: a service, their week (in `zone`, Chicago by default) and a personal calendar of 60 minutes every
// `step` (60) on it.
async function personalCalendar(slug: string, opens: string, closes: string, zone = ZONE, step = 60): Promise<number> {
  return as(owner, async () => {
    const service = must(await saveService({ clientId, name: `Diagnostic visit ${slug}`, durationMin: 60, price: "", active: true }));
    const schedule = must(await saveSchedule({ clientId, name: `Week ${slug}`, timeZone: zone, ownerUserId: staff.id, rules: ALL_WEEK(opens, closes) }));
    const calendar = must(
      await saveCalendar({
        clientId, name: "Diagnostic visit", slug, type: "personal", ownerUserId: staff.id, serviceId: service.id, durationMin: 60, slotIntervalMin: step,
        bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 60, locationKind: "customer_address", active: true, color: "blue",
      }),
    );
    must(await setCalendarMembers({ calendarId: calendar.id, members: [{ userId: staff.id, scheduleId: schedule.id }] }));
    return calendar.id;
  });
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  clientId = ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Calendars ${stamp}`, timezone: ZONE, booking_url: "https://book.example.test/northside" }).select("id").single(),
    "make a client",
  ).id;
  ok(await admin.from("locations").insert({ client_id: clientId, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  staff = await fx.member("staff", [clientId]);
  // Task R5c-4: the calendar people's own alerts by email are off here (this file counts the customers' emails and Google's token
  // requests; staff-alerts.test.ts has the team's)
  for (const member of [owner, staff]) ok(await admin.from("user_alert_settings").upsert({ user_id: member.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails");
  ana = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", email: "ana@example.test" }).select("id").single(), "make a contact").id;
  // events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterAll(async () => {
  await fx?.cleanup();
});

test("set up, read the free times, book, move and cancel through the actions; the reminders template answers the booking unchanged", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`visit-${stamp}`, "00:00", "24:00");
  const start = hourAhead(4);

  // the staff member reads their free times: the hour is one of them
  const read = must(await as(staff, () => calendarSlots({ calendarId, from: iso(start - HOUR), to: iso(start + 2 * HOUR), timeZone: ZONE })));
  expect(read.slots.map((s) => s.startsAt)).toEqual([iso(start - HOUR), iso(start), iso(start + HOUR)]);
  expect(read.slots.every((s) => s.member === staff.id)).toBe(true);

  // the HVAC pack's reminders, as apply_pack installs them, then the owner books
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  const { workflowId } = await publishWorkflow(fx, { id: clientId }, hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition);
  const { id } = must(await as(owner, () => bookAppointment({ calendarId, startsAt: iso(start), contactId: ana, notes: "Side gate" })));
  const row = ok(await admin.from("appointments").select("title, starts_at, ends_at, assigned_user_id, booked_via, notes").eq("id", id).single(), "read it");
  expect(row).toMatchObject({ title: `Diagnostic visit visit-${stamp}`, assigned_user_id: staff.id, booked_via: "staff", notes: "Side gate" });
  expect(Date.parse(row.ends_at) - Date.parse(row.starts_at)).toBe(HOUR);
  expect(fx.automationEvents({ id: clientId }, "appointment.booked")).toBe(1);
  const told = ok(await staff.client.from("notifications").select("text, link").eq("client_id", clientId), "read the alerts");
  expect(told).toEqual([{ text: expect.stringMatching(/^New booking: Diagnostic visit visit-\w+, Ana Lopez, /), link: `/clients/${clientId}/contacts/${ana}` }]);

  // the same hour again is taken
  expect(await as(owner, () => bookAppointment({ calendarId, startsAt: iso(start), contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.BK001 });

  // the engine answers the booking: the confirmation goes at once, and the run waits for 3 days before the visit
  const email = fakeEmail();
  const T0 = Date.now();
  await tick({ now: () => T0, providers: { email: email.sender } });
  expect(email.sent.map((s) => s.to)).toEqual(["ana@example.test"]);
  const runOf = async () => ok(await admin.from("enrollments").select("status, node_id, next_run_at").eq("workflow_id", workflowId).single(), "read the run");
  expect(await runOf()).toMatchObject({ status: "active", node_id: "n_wait72h1" });
  expect(Date.parse((await runOf()).next_run_at!)).toBe(clockDays(start, -3, ZONE)); // C238: days on the client's clock

  // moved a day later through the action: the wait moves with it
  const later = start + DAY;
  expect(await as(owner, () => moveAppointment({ id, startsAt: iso(later) }))).toEqual({ ok: true, data: true });
  await tick({ now: () => T0 + 60_000, providers: { email: email.sender } });
  expect(Date.parse((await runOf()).next_run_at!)).toBe(clockDays(later, -3, ZONE));
  expect(email.sent).toHaveLength(1);

  // cancelled: appointment.cancelled, with late false (4 days ahead), and the hour is free again
  expect(await as(staff, () => cancelAppointment({ id, reason: "Customer called" }))).toEqual({ ok: true, data: true });
  expect(fx.automationEvents({ id: clientId }, "appointment.cancelled")).toBe(1);
  const freed = must(await as(staff, () => calendarSlots({ calendarId, from: iso(later), to: iso(later + HOUR), timeZone: ZONE })));
  expect(freed.slots.map((s) => s.startsAt)).toEqual([iso(later)]);
});

// Task R5a-3: Book from a deal links the deal; a time outside the person's hours is asked about (EN373) and booked only on "Book anyway";
// a status changes through appointment_status_set, which refuses to set a cancelled appointment on again over its rebooked time (C181).
test("book from a deal, Book anyway outside the hours, notes, and no revival over a rebooked time", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`record-${stamp}`, "09:00", "17:00");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: `p${stamp}`, name: "Sales" }).select("id").single(), "add a pipeline");
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "new", name: "New" }).select("id").single(), "add a stage");
  const deal = ok(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: ana, name: "AC repair" }).select("id").single(),
    "add a deal",
  ).id;
  const ten = at(10, "10:00");
  const { id } = must(await as(owner, () => bookAppointment({ calendarId, startsAt: ten, contactId: ana, dealId: deal, timeZone: ZONE })));
  expect(ok(await admin.from("appointments").select("opportunity_id").eq("id", id).single(), "read it").opportunity_id).toBe(deal);

  const evening = at(10, "19:00");
  expect(await as(owner, () => bookAppointment({ calendarId, startsAt: evening, contactId: ana }))).toEqual({ ok: false, error: CODE_MESSAGES.BK014, anyway: "BK014" });
  expect(await overlapping(evening, iso(Date.parse(evening) + HOUR))).toBe(0);
  const late = must(await as(owner, () => bookAppointment({ calendarId, startsAt: evening, contactId: ana, anyway: true })));
  expect(ok(await admin.from("appointments").select("assigned_user_id, starts_at").eq("id", late.id).single(), "read it")).toMatchObject({ assigned_user_id: staff.id });

  expect(await as(staff, () => saveAppointmentNotes({ id, notes: " Side gate " }))).toEqual({ ok: true, data: true });
  expect(await as(staff, () => markAppointment({ id, status: "confirmed" }))).toEqual({ ok: true, data: { id } });
  expect(await as(staff, () => markAppointment({ id, status: "cancelled" }))).toEqual({ ok: true, data: { id } });
  must(await as(owner, () => bookAppointment({ calendarId, startsAt: ten, contactId: ana })));
  expect(await as(owner, () => markAppointment({ id, status: "booked" }))).toEqual({ ok: false, error: CODE_MESSAGES.BK019 });
  expect(ok(await admin.from("appointments").select("status, notes").eq("id", id).single(), "read it")).toEqual({ status: "cancelled", notes: "Side gate" });
  expect(await overlapping(ten, iso(Date.parse(ten) + HOUR))).toBe(1);
});

// ---------------------------------------------------------------- races (the pattern of Task 92-9's races)
//
// The first call runs in its own session (the superuser, through the CLI, in the background) and holds its transaction open for a few
// seconds after its work. The second, a member's call, starts while that session is asleep: where they touch the same person (or the same
// capped calendar day) it waits for the lock, then checks again. A member's call is cut off by authenticated's 8 s statement timeout, so the
// hold is 6 s. Each race proves it ran: the second call began before the first could commit.
const HOLD_S = 6;
const heldOpen = (work: string, marker: string) =>
  promisify(execFile)(process.execPath, [
    "node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json",
    `do $$ begin ${work}; perform pg_sleep(${HOLD_S}); end $$ /* ${marker} */`,
  ]);
async function asleepNow(marker: string): Promise<number> {
  for (let i = 0; i < 60; i++) {
    const [row] = superuserQuery(
      `select (extract(epoch from xact_start) * 1000)::float8 + ${HOLD_S * 1000} as held_until from pg_stat_activity
       where wait_event = 'PgSleep' and query like '%${marker}%' and query not like '%pg_stat_activity%'`,
    ) as { held_until: number }[];
    if (row) return row.held_until;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the held-open call never started");
}
async function race<T>(holder: string, name: string, second: () => Promise<T>): Promise<{ result: T; waited: number }> {
  const marker = `${name}-${stamp}`;
  const first = heldOpen(holder, marker);
  const heldUntil = await asleepNow(marker);
  const began = Date.now();
  const result = await second();
  const waited = Date.now() - began;
  await first;
  expect(began, `${name}: the second call began while the first was still open (the race ran)`).toBeLessThan(heldUntil);
  return { result, waited };
}
// `time` in Chicago, `days` days from today there
const at = (days: number, time: string) => wallClockToIso(`${addDays(localDate(new Date(), ZONE), days)}T${time}`, ZONE)!;
// the staff member's appointments that are not cancelled and overlap [from, to)
const overlapping = async (from: string, to: string) =>
  ok(await admin.from("appointments").select("id").eq("assigned_user_id", staff.id).neq("status", "cancelled").lt("starts_at", to).gt("ends_at", from), "read the bookings").length;
const book = (calendarId: number, startsAt: string, memberId?: string) => as(owner, () => bookAppointment({ calendarId, startsAt, contactId: ana, memberId }));
const TAKEN = { ok: false, error: CODE_MESSAGES.BK001 };

test("two bookings of the day's only time at once: one is booked, the other is SLOT_TAKEN and writes nothing", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`race-${stamp}`, "10:00", "11:00");
  const only = at(3, "10:00"); // the day's only start
  const { result, waited } = await race(`perform public.appointment_book(${calendarId}, '${only}'::timestamptz, p_contact => ${ana})`, "race-book", () => book(calendarId, only));
  expect(result).toEqual(TAKEN);
  expect(waited, "the second booking waited for the person's lock").toBeGreaterThan(1000);
  const booked = ok(await admin.from("appointments").select("id, status").eq("calendar_id", calendarId), "read the bookings");
  expect(booked).toHaveLength(1);
  expect(booked[0]!.status).toBe("booked");
});

test("review I2: one person's calendars on schedules in Chicago and Tokyo, the same instant booked on both at once: booked once", { timeout: 120_000 }, async () => {
  const chicago = await personalCalendar(`zone-chi-${stamp}`, "00:00", "24:00");
  const tokyo = await personalCalendar(`zone-tyo-${stamp}`, "00:00", "24:00", "Asia/Tokyo");
  const when = at(5, "10:00"); // 1 AM (or midnight) the next day in Tokyo
  const { result, waited } = await race(`perform public.appointment_book(${chicago}, '${when}'::timestamptz, p_contact => ${ana})`, "race-zones", () => book(tokyo, when));
  expect(result).toEqual(TAKEN);
  expect(waited, "the Tokyo booking waited for the person's lock").toBeGreaterThan(1000);
  expect(await overlapping(when, iso(Date.parse(when) + HOUR))).toBe(1);
});

test("m1: a booking of the time a move is taking waits for the move and is SLOT_TAKEN", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`move-${stamp}`, "00:00", "24:00");
  const from = at(6, "09:00");
  const to = at(6, "11:00");
  const { id } = must(await book(calendarId, from));
  const { result, waited } = await race(`perform public.appointment_move(${id}, '${to}'::timestamptz)`, "race-move", () => book(calendarId, to));
  expect(result).toEqual(TAKEN);
  expect(waited, "the booking waited for the move's lock").toBeGreaterThan(1000);
  expect(await overlapping(to, iso(Date.parse(to) + HOUR))).toBe(1);
});

test("m1: a booking of a time being cancelled waits for the cancellation and gets the time", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`cancel-${stamp}`, "00:00", "24:00");
  const when = at(7, "09:00");
  const { id } = must(await book(calendarId, when));
  const { result, waited } = await race(`perform public.appointment_cancel(${id})`, "race-cancel", () => book(calendarId, when));
  expect(result).toMatchObject({ ok: true });
  expect(waited, "the booking waited for the cancellation's lock").toBeGreaterThan(1000);
  expect(await overlapping(when, iso(Date.parse(when) + HOUR))).toBe(1);
});

test("m1: two people on a calendar capped at 1 a day, booked at once on the same day: one booking", { timeout: 120_000 }, async () => {
  const calendarId = await as(owner, async () => {
    const schedule = must(await saveSchedule({ clientId, name: `Shop ${stamp}`, timeZone: ZONE, rules: ALL_WEEK("00:00", "24:00") }));
    const calendar = must(
      await saveCalendar({
        clientId, name: "Team", slug: `team-${stamp}`, type: "service_menu", durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0,
        minNoticeMin: 0, maxDaysAhead: 60, dailyCap: 1, locationKind: "in_person", active: true, color: "blue",
      }),
    );
    must(await setCalendarMembers({ calendarId: calendar.id, members: [{ userId: staff.id, scheduleId: schedule.id }, { userId: owner.id, scheduleId: schedule.id }] }));
    return calendar.id;
  });
  const { result, waited } = await race(
    `perform public.appointment_book(${calendarId}, '${at(8, "10:00")}'::timestamptz, p_contact => ${ana}, p_member => '${staff.id}')`,
    "race-cap",
    () => book(calendarId, at(8, "12:00"), owner.id),
  );
  // Task R5a-3: the second person is free, so the member is told the day is at its cap and may book anyway (EN373); nothing is written
  expect(result).toEqual({ ok: false, error: CODE_MESSAGES.BK018, anyway: "BK018" });
  expect(waited, "the second person's booking waited for the calendar's day lock").toBeGreaterThan(1000);
  expect(ok(await admin.from("appointments").select("id").eq("calendar_id", calendarId), "read the bookings")).toHaveLength(1);
});

test("m1: two overlapping bookings either side of midnight UTC, at once: one booking", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`span-${stamp}`, "00:00", "24:00", ZONE, 30);
  const midnight = Date.parse(`${addDays(localDate(new Date(), "UTC"), 9)}T00:00:00Z`); // 6 or 7 PM in Chicago
  const before = iso(midnight - 30 * 60_000);
  const { result, waited } = await race(`perform public.appointment_book(${calendarId}, '${before}'::timestamptz, p_contact => ${ana})`, "race-span", () => book(calendarId, iso(midnight)));
  expect(result).toEqual(TAKEN);
  expect(waited, "the second booking waited for the person's lock").toBeGreaterThan(1000);
  expect(await overlapping(before, iso(midnight + HOUR))).toBe(1);
});

// ---------------------------------------------------------------- who books on a schedule, against whose it is (Task R5a-2 fix round 2, EN380)
//
// calendar_members_set holds each schedule it names (for share) from before its BK012 check to its end; schedule_save holds the schedule
// (for update) from before its BK013 check. Whichever runs second waits, then sees the other's change: a person never ends up booking on
// someone else's hours. The held-open call runs as the owner (its claims), as a member's call would.
// QF-3 SA2: a member's token carries the live session their real sign-in made (the newest one not past its time-box)
const liveSession = (user: string) =>
  `(select s.id from auth.sessions s where s.user_id = '${user}' and (s.not_after is null or s.not_after > now()) order by s.created_at desc limit 1)`;
const asOwner = () =>
  `perform set_config('request.jwt.claims', json_build_object('sub', '${owner.id}', 'session_id', ${liveSession(owner.id)}, 'aal', 'aal2', 'role', 'authenticated')::text, true)`;
async function teamOnBusinessHours(slug: string): Promise<{ scheduleId: number; calendarId: number }> {
  return as(owner, async () => {
    const schedule = must(await saveSchedule({ clientId, name: `Team ${slug}`, timeZone: ZONE, rules: ALL_WEEK("09:00", "17:00") }));
    const calendar = must(
      await saveCalendar({
        clientId, name: "Team", slug, type: "service_menu", durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeMin: 0,
        maxDaysAhead: 60, locationKind: "in_person", active: false, color: "blue",
      }),
    );
    return { scheduleId: schedule.id, calendarId: calendar.id };
  });
}
const ownerOf = async (scheduleId: number) => ok(await admin.from("availability_schedules").select("owner_user_id").eq("id", scheduleId), "read the schedule")[0]!.owner_user_id;
const bookersOn = async (scheduleId: number) => ok(await admin.from("calendar_members").select("user_id").eq("schedule_id", scheduleId), "read who books on it").map((m) => m.user_id);

test("fix round 2: a person put on the business's hours while they are given to the owner waits, then is refused (BK012)", { timeout: 120_000 }, async () => {
  const slug = `lock-a-${stamp}`;
  const { scheduleId, calendarId } = await teamOnBusinessHours(slug);
  const toOwner = JSON.stringify({ name: `Team ${slug}`, timezone: ZONE, owner_user_id: owner.id, rules: [] });
  const { result, waited } = await race(`${asOwner()}; perform public.schedule_save(${clientId}, ${scheduleId}, '${toOwner}'::jsonb)`, "lock-owner", () =>
    as(owner, () => setCalendarMembers({ calendarId, members: [{ userId: staff.id, scheduleId }] })),
  );
  expect(result).toEqual({ ok: false, error: CODE_MESSAGES.BK012 });
  expect(waited, "putting the person on waited for the owner change").toBeGreaterThan(1000);
  expect(await ownerOf(scheduleId)).toBe(owner.id);
  expect(await bookersOn(scheduleId)).toEqual([]);
});

test("fix round 2: the business's hours given to the owner while a person is put on them waits, then is refused (BK013)", { timeout: 120_000 }, async () => {
  const slug = `lock-b-${stamp}`;
  const { scheduleId, calendarId } = await teamOnBusinessHours(slug);
  const people = JSON.stringify([{ user_id: staff.id, schedule_id: scheduleId }]);
  const { result, waited } = await race(`${asOwner()}; perform public.calendar_members_set(${calendarId}, '${people}'::jsonb)`, "lock-people", () =>
    as(owner, () => saveSchedule({ clientId, id: scheduleId, name: `Team ${slug}`, timeZone: ZONE, ownerUserId: owner.id, rules: [] })),
  );
  expect(result).toEqual({ ok: false, error: CODE_MESSAGES.BK013 });
  expect(waited, "the owner change waited for the people").toBeGreaterThan(1000);
  expect(await ownerOf(scheduleId)).toBeNull();
  expect(await bookersOn(scheduleId)).toEqual([staff.id]);
});

// ---------------------------------------------------------------- Task R5c-1: two bookers racing for one round robin start
//
// A round robin calendar of the owner and the staff member (the business's hours, 60 minutes every hour). The first booking of the start is
// held open (superuser, through the CLI: it takes the first in line); the second, the owner's own call, waits for the people's locks, then
// counts the first booking and takes the other person. Never the same person twice; with one person, the second is SLOT_TAKEN.
async function roundRobin(slug: string, people: Member[]): Promise<number> {
  return as(owner, async () => {
    const schedule = must(await saveSchedule({ clientId, name: `Round ${slug}`, timeZone: ZONE, rules: ALL_WEEK("09:00", "17:00") }));
    const calendar = must(
      await saveCalendar({
        clientId, name: "Round", slug, type: "round_robin", durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeMin: 0,
        maxDaysAhead: 60, locationKind: "in_person", active: true, color: "blue",
      }),
    );
    must(await setCalendarMembers({ calendarId: calendar.id, members: people.map((p) => ({ userId: p.id, scheduleId: schedule.id })) }));
    return calendar.id;
  });
}

test("Task R5c-1: two bookings of one round robin start at once land on two different people", { timeout: 120_000 }, async () => {
  const calendarId = await roundRobin(`rr-race-${stamp}`, [owner, staff]);
  const when = at(12, "10:00"); // a day no other test of this file books
  const { result, waited } = await race(`perform public.appointment_book(${calendarId}, '${when}'::timestamptz, p_contact => ${ana})`, "race-rr", () => book(calendarId, when));
  expect(result).toMatchObject({ ok: true });
  expect(waited, "the second booking waited for the people's locks").toBeGreaterThan(1000);
  const booked = ok(await admin.from("appointments").select("assigned_user_id").eq("calendar_id", calendarId).neq("status", "cancelled"), "read the bookings");
  expect(booked.map((b) => b.assigned_user_id).sort()).toEqual([owner.id, staff.id].sort());
});

test("Task R5c-1: with one person on it, the second booking of the start is SLOT_TAKEN", { timeout: 120_000 }, async () => {
  const calendarId = await roundRobin(`rr-one-${stamp}`, [staff]);
  const when = at(13, "10:00");
  const { result, waited } = await race(`perform public.appointment_book(${calendarId}, '${when}'::timestamptz, p_contact => ${ana})`, "race-rr-one", () => book(calendarId, when));
  expect(result).toEqual(TAKEN);
  expect(waited).toBeGreaterThan(1000);
  expect(ok(await admin.from("appointments").select("id").eq("calendar_id", calendarId), "read the bookings")).toHaveLength(1);
});
