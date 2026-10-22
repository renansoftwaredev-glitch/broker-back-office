// Task R5a-1 end to end against the local Supabase: an owner sets up a service, a staff member's week and their personal calendar through
// the actions; the staff member reads the free times; a booking fires appointment.booked, which the HVAC pack's appointment reminders
// template answers unchanged (the confirmation goes, the run waits for the visit), and a move moves its waits; the assigned person is told
// in the app. Last, two real sessions book the day's only time at once: one books, the other gets SLOT_TAKEN and writes nothing.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here

import { bookAppointment, calendarSlots, cancelAppointment, moveAppointment, saveCalendar, saveSchedule, saveService, setCalendarMembers } from "@/lib/actions/calendars";
import { CODE_MESSAGES } from "@/lib/actions/common";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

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

// The owner's setup for the staff member: a service, their week (in Chicago) and a personal calendar of 60 minutes every 60 on it.
async function personalCalendar(slug: string, opens: string, closes: string): Promise<number> {
  return as(owner, async () => {
    const service = must(await saveService({ clientId, name: `Diagnostic visit ${slug}`, durationMin: 60, price: "", active: true }));
    const schedule = must(await saveSchedule({ clientId, name: `Week ${slug}`, timeZone: ZONE, ownerUserId: staff.id, rules: ALL_WEEK(opens, closes) }));
    const calendar = must(
      await saveCalendar({
        clientId, name: "Diagnostic visit", slug, type: "personal", ownerUserId: staff.id, serviceId: service.id, durationMin: 60, slotIntervalMin: 60,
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
  expect(Date.parse((await runOf()).next_run_at!)).toBe(start - 3 * DAY);

  // moved a day later through the action: the wait moves with it
  const later = start + DAY;
  expect(await as(owner, () => moveAppointment({ id, startsAt: iso(later) }))).toEqual({ ok: true, data: true });
  await tick({ now: () => T0 + 60_000, providers: { email: email.sender } });
  expect(Date.parse((await runOf()).next_run_at!)).toBe(later - 3 * DAY);
  expect(email.sent).toHaveLength(1);

  // cancelled: appointment.cancelled, with late false (4 days ahead), and the hour is free again
  expect(await as(staff, () => cancelAppointment({ id, reason: "Customer called" }))).toEqual({ ok: true, data: true });
  expect(fx.automationEvents({ id: clientId }, "appointment.cancelled")).toBe(1);
  const freed = must(await as(staff, () => calendarSlots({ calendarId, from: iso(later), to: iso(later + HOUR), timeZone: ZONE })));
  expect(freed.slots.map((s) => s.startsAt)).toEqual([iso(later)]);
});

// ---------------------------------------------------------------- the race for the last time (the pattern of Task 92-9's races)
//
// The first booking runs in its own session (the superuser, through the CLI, in the background) and holds its transaction open for a few
// seconds after it books. The second, a member's call, starts while that session is asleep: it waits for the member's day lock, then checks
// the time again and finds it taken. A member's call is cut off by authenticated's 8 s statement timeout, so the hold is 6 s.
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
  throw new Error("the held-open booking never started");
}

test("two bookings of the day's only time at once: one is booked, the other is SLOT_TAKEN and writes nothing (the race ran)", { timeout: 120_000 }, async () => {
  const calendarId = await personalCalendar(`race-${stamp}`, "10:00", "11:00");
  // 10:00 in Chicago, 3 days ahead: the day's only start
  const day = new Date(Date.now() + 3 * DAY).toLocaleDateString("en-CA", { timeZone: ZONE });
  const only = must(await as(staff, () => calendarSlots({ calendarId, from: iso(Date.parse(`${day}T00:00:00Z`) - DAY), to: iso(Date.parse(`${day}T00:00:00Z`) + 2 * DAY), timeZone: ZONE })))
    .slots.find((s) => s.day === day)!.startsAt;

  const marker = `race-book-${stamp}`;
  const first = heldOpen(`perform public.appointment_book(${calendarId}, '${only}'::timestamptz, p_contact => ${ana})`, marker);
  const heldUntil = await asleepNow(marker);
  const began = Date.now();
  const second = await as(owner, () => bookAppointment({ calendarId, startsAt: only, contactId: ana }));
  const waited = Date.now() - began;
  await first;

  expect(second).toEqual({ ok: false, error: CODE_MESSAGES.BK001 });
  expect(waited, "the second booking waited for the first one's lock (the race ran)").toBeGreaterThan(1000);
  expect(began, "it started while the first was still open").toBeLessThan(heldUntil);
  const booked = ok(await admin.from("appointments").select("id, status").eq("calendar_id", calendarId), "read the bookings");
  expect(booked).toHaveLength(1);
  expect(booked[0]!.status).toBe("booked");
});
