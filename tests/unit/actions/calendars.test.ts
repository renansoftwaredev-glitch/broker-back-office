// Calendars and booking (Task R5a-1): zod first (nothing reaches the database on a bad input), the member's own session calls the definer
// functions with the database's names, and every code comes back in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));

import {
  archiveCalendar,
  bookAppointment,
  calendarSlots,
  cancelAppointment,
  deleteCalendar,
  deleteCalendarGroup,
  deleteOverride,
  deleteSchedule,
  deleteService,
  duplicateCalendar,
  listCalendars,
  moveAppointment,
  reassignAppointment,
  reorderServices,
  saveAppointmentNotes,
  saveCalendar,
  saveCalendarGroup,
  saveCalendarPreferences,
  saveOverride,
  saveSchedule,
  saveService,
  setCalendarMembers,
} from "@/lib/actions/calendars";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { failure, fake } from "./fake-supabase";

const SAM = "44444444-4444-4444-4444-444444444444";
const calendar = {
  clientId: 7, name: " Diagnostic visit ", slug: "diagnostic-visit", type: "round_robin" as const, durationMin: 60, slotIntervalMin: 30, bufferBeforeMin: 0,
  bufferAfterMin: 15, minNoticeMin: 120, maxDaysAhead: 60, locationKind: "customer_address" as const, active: true, color: "blue" as const,
};

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("saveCalendar sends the settings by their column names, a new one with no id, and returns the id", async () => {
  fake.ok("rpc.calendar_save", 31);
  expect(await saveCalendar(calendar)).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("rpc.calendar_save").payload).toEqual({
    p_client_id: 7, p_id: null,
    p_calendar: {
      name: "Diagnostic visit", slug: "diagnostic-visit", type: "round_robin", owner_user_id: null, description: null, service_id: null, duration_min: 60,
      slot_interval_min: 30, buffer_before_min: 0, buffer_after_min: 15, min_notice_min: 120, max_days_ahead: 60, daily_cap: null,
      location_kind: "customer_address", location_text: null, active: true, color: "blue",
      // Task R5b-2: the booking page's switches, left out: search engines off, confirm new bookers off, started-booking leads on
      search_listed: false, confirm_new_bookers: false, started_leads: true, questions: [],
      // Task R5b-3: the customer's changes, left out: reschedule and cancel online until 24 hours before [A], no message of its own
      allow_cancel: true, allow_reschedule: true, change_hours: 24, change_message: null,
      // Task R5c-1: round robin's mode, left out: by priority
      rr_mode: "availability",
      // Task R5d-1 (EN505 (4)): a paid booking's balance as an invoice after the visit, left out: on
      balance_invoice: true,
      // Task R5d-2: the booking page's "Repeat this visit", left out: off [A]
      repeat_booking: false,
    },
  });
  expect(refresh).toHaveBeenCalledOnce();
  await saveCalendar({ ...calendar, id: 31 });
  expect(fake.all("rpc.calendar_save")[1]!.payload).toMatchObject({ p_id: 31 });
});

test("Task R5b-3: saveCalendar sends the customer's changes: two switches, the hours (0 to 720) and a message of at most 500 characters", async () => {
  fake.ok("rpc.calendar_save", 31);
  await saveCalendar({ ...calendar, allowCancel: false, allowReschedule: true, changeHours: 48, changeMessage: " Call us. " });
  expect(fake.one("rpc.calendar_save").payload).toMatchObject({ p_calendar: { allow_cancel: false, allow_reschedule: true, change_hours: 48, change_message: "Call us." } });
  expect(await saveCalendar({ ...calendar, changeHours: 721 })).toMatchObject({ ok: false, fieldErrors: { changeHours: "Enter a whole number from 0 to 720" } });
  expect(await saveCalendar({ ...calendar, changeMessage: "x".repeat(501) })).toMatchObject({ ok: false, fieldErrors: { changeMessage: "Use 500 characters or fewer" } });
});

test("Task R5b-2: saveCalendar sends the booking page's switches and at most 5 questions, each once", async () => {
  fake.ok("rpc.calendar_save", 31);
  await saveCalendar({ ...calendar, searchListed: true, confirmNewBookers: true, startedLeads: false, questions: ["equipment_type"] });
  expect(fake.one("rpc.calendar_save").payload).toMatchObject({ p_calendar: { search_listed: true, confirm_new_bookers: true, started_leads: false, questions: ["equipment_type"] } });
  expect(await saveCalendar({ ...calendar, questions: ["a", "b", "c", "d", "e", "f"] })).toMatchObject({ ok: false, fieldErrors: { questions: "Choose 5 questions or fewer" } });
  expect(await saveCalendar({ ...calendar, questions: ["a", "a"] })).toMatchObject({ ok: false, fieldErrors: { questions: "Choose each question once" } });
});

test("saveCalendar checks the fields first: a personal calendar names its person, the link is lower-case words, lengths are whole minutes", async () => {
  expect(await saveCalendar({ ...calendar, type: "personal" })).toMatchObject({ ok: false, fieldErrors: { ownerUserId: "Choose whose calendar it is" } });
  expect(await saveCalendar({ ...calendar, slug: "Diagnostic Visit" })).toMatchObject({ ok: false, fieldErrors: { slug: "Use lower-case letters, numbers and dashes" } });
  expect(await saveCalendar({ ...calendar, durationMin: 4, maxDaysAhead: 366 })).toMatchObject({
    ok: false, fieldErrors: { durationMin: "Enter a whole number from 5 to 720", maxDaysAhead: "Enter a whole number from 1 to 365" },
  });
  expect(fake.calls).toHaveLength(0);
});

test("a link name already used, staff changing a team calendar and another client's calendar come back in words", async () => {
  fake.fail("rpc.calendar_save", failure("23505"));
  expect(await saveCalendar(calendar)).toEqual({ ok: false, error: "That link name is already used by another calendar of this business." });
  fake.fail("rpc.calendar_save", failure("CR007"));
  expect(await saveCalendar(calendar)).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.fail("rpc.calendar_archive", failure("BK002"));
  expect(await archiveCalendar({ id: 9, archived: true })).toEqual({ ok: false, error: CODE_MESSAGES.BK002 });
  expect(refresh).not.toHaveBeenCalled();
});

test("setCalendarMembers sends each person with a schedule and a priority; one person twice is refused before any call", async () => {
  fake.ok("rpc.calendar_members_set", null);
  expect(await setCalendarMembers({ calendarId: 9, members: [{ userId: SAM, scheduleId: 3 }] })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.calendar_members_set").payload).toEqual({ p_calendar: 9, p_members: [{ user_id: SAM, schedule_id: 3, priority: 1, daily_max: null }] });
  fake.reset();
  expect(await setCalendarMembers({ calendarId: 9, members: [{ userId: SAM, scheduleId: 3 }, { userId: SAM, scheduleId: 4 }] })).toMatchObject({
    ok: false, fieldErrors: { members: "List each person once" },
  });
  expect(fake.calls).toHaveLength(0);
});

test("saveService keeps the price in cents (blank is no price) and says when the name is taken", async () => {
  fake.ok("rpc.service_save", 5);
  expect(await saveService({ clientId: 7, name: "Diagnostic visit", durationMin: 60, price: "$89.50", active: true })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("rpc.service_save").payload).toEqual({
    p_client_id: 7, p_id: null, p_service: { name: "Diagnostic visit", description: null, duration_min: 60, price_cents: 8950, active: true, sort: 0, deposit_cents: null, deposit_percent_bp: null },
  });
  await saveService({ clientId: 7, id: 5, name: "Diagnostic visit", durationMin: 60, price: "", active: true });
  expect(fake.all("rpc.service_save")[1]!.payload).toMatchObject({ p_id: 5, p_service: { price_cents: null } });
  expect(await saveService({ clientId: 7, name: "Diagnostic visit", durationMin: 60, price: "lots", active: true })).toMatchObject({ ok: false, fieldErrors: { price: expect.any(String) } });
  fake.fail("rpc.service_save", failure("23505"));
  expect(await saveService({ clientId: 7, name: "Diagnostic visit", durationMin: 60, active: true })).toEqual({ ok: false, error: "Another service already has this name." });
  fake.fail("rpc.service_delete", failure("BK010"));
  expect(await deleteService({ id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.BK010 });
});

// Task R5d-1: what a booking pays to hold its time, as the database keeps it; the database's refusals in words
test("saveService keeps the deposit rule: a fixed amount in cents, a percent in basis points, the full price as 100%", async () => {
  fake.ok("rpc.service_save", 5);
  const base = { clientId: 7, name: "Repair", durationMin: 60, price: "100", active: true };
  const rule = async (depositKind: "none" | "fixed" | "percent" | "full", deposit = "") => {
    const answer = await saveService({ ...base, depositKind, deposit });
    return answer.ok ? (fake.all("rpc.service_save").at(-1)!.payload as { p_service: Record<string, unknown> }).p_service : answer;
  };
  expect(await rule("fixed", "$25.50")).toMatchObject({ deposit_cents: 2550, deposit_percent_bp: null });
  expect(await rule("percent", "25%")).toMatchObject({ deposit_cents: null, deposit_percent_bp: 2500 });
  expect(await rule("percent", "0.01")).toMatchObject({ deposit_percent_bp: 1 });
  expect(await rule("full")).toMatchObject({ deposit_cents: null, deposit_percent_bp: 10_000 });
  expect(await rule("none", "25")).toMatchObject({ deposit_cents: null, deposit_percent_bp: null });
  expect(await rule("fixed", "101")).toMatchObject({ ok: false, fieldErrors: { deposit: "The deposit is more than the price" } });
  expect(await rule("fixed", "0")).toMatchObject({ ok: false, fieldErrors: { deposit: "Enter an amount like 25 or 25.50" } });
  expect(await rule("percent", "101")).toMatchObject({ ok: false, fieldErrors: { deposit: "Enter a percent from 0.01 to 100" } });
  fake.fail("rpc.service_save", failure("BK028"));
  expect(await saveService({ ...base, depositKind: "fixed", deposit: "25" })).toEqual({ ok: false, error: CODE_MESSAGES.BK028 });
  fake.fail("rpc.service_save", failure("BK029"));
  expect(await saveService({ ...base, price: "", depositKind: "fixed", deposit: "25" })).toEqual({ ok: false, error: CODE_MESSAGES.BK029 });
});

test("saveSchedule refuses hours that overlap, close before they open or pass 3 a day before any call", async () => {
  const base = { clientId: 7, name: "My week", timeZone: "America/Chicago", ownerUserId: SAM };
  expect(await saveSchedule({ ...base, rules: [{ weekday: 1, opens: "09:00", closes: "12:00" }, { weekday: 1, opens: "11:00", closes: "13:00" }] })).toMatchObject({
    ok: false, fieldErrors: { "rules.1.opens": "These hours overlap other hours that day" },
  });
  expect(await saveSchedule({ ...base, rules: [{ weekday: 1, opens: "12:00", closes: "09:00" }] })).toMatchObject({ ok: false, fieldErrors: { "rules.0.closes": "Close after it opens" } });
  expect(await saveSchedule({ ...base, timeZone: "Mars/Base", rules: [] })).toMatchObject({ ok: false, fieldErrors: { timeZone: "Choose a valid time zone" } });
  expect(fake.calls).toHaveLength(0);
  fake.ok("rpc.schedule_save", 3);
  expect(await saveSchedule({ ...base, rules: [{ weekday: 1, opens: "09:00", closes: "24:00" }] })).toEqual({ ok: true, data: { id: 3 } });
  expect(fake.one("rpc.schedule_save").payload).toEqual({
    p_client_id: 7, p_id: null, p_schedule: { name: "My week", timezone: "America/Chicago", owner_user_id: SAM, rules: [{ weekday: 1, opens: "09:00", closes: "24:00" }] },
  });
  fake.fail("rpc.schedule_delete", failure("BK011"));
  expect(await deleteSchedule({ id: 3 })).toEqual({ ok: false, error: CODE_MESSAGES.BK011 });
  // fix round 1 (I1): a schedule is not given to a person while a calendar books someone else on it, said in words
  fake.fail("rpc.schedule_save", failure("BK013"));
  expect(await saveSchedule({ ...base, id: 3, rules: [] })).toEqual({
    ok: false, error: "A calendar books someone else on this schedule. Give them another schedule on that calendar first, or keep whose hours these are.",
  });
});

test("saveOverride: a closed date sends no hours; open hours are needed otherwise; every 2 weeks keeps the first date's weekday", async () => {
  fake.ok("rpc.override_save", 4);
  const date = { scheduleId: 3, startsOn: "2026-12-24", endsOn: "2026-12-24", closed: true, opens: "09:00", closes: "10:00" };
  expect(await saveOverride(date)).toEqual({ ok: true, data: { id: 4 } });
  expect(fake.one("rpc.override_save").payload).toEqual({
    p_schedule_id: 3, p_id: null,
    p_override: { label: null, starts_on: "2026-12-24", ends_on: "2026-12-24", weekday: null, every_2_weeks: false, closed: true, opens: null, closes: null },
  });
  fake.reset();
  expect(await saveOverride({ ...date, closed: false, opens: null })).toMatchObject({ ok: false, fieldErrors: { opens: "Choose the hours, or mark it closed" } });
  expect(await saveOverride({ ...date, every2Weeks: true, weekday: 3 })).toMatchObject({ ok: false, fieldErrors: { weekday: expect.any(String) } });
  expect(await saveOverride({ ...date, endsOn: "2026-12-23" })).toMatchObject({ ok: false, fieldErrors: { endsOn: "End on or after the first date" } });
  expect(fake.calls).toHaveLength(0);
  fake.fail("rpc.override_delete", failure("CR007"));
  expect(await deleteOverride({ id: 4 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
});

test("calendarSlots asks for at most 62 days and splits the rows into free starts and the reasons of days with none", async () => {
  const ask = { calendarId: 9, from: "2026-11-02T06:00:00Z", to: "2026-11-04T06:00:00Z", timeZone: "America/Chicago" };
  expect(await calendarSlots({ ...ask, to: "2027-01-05T06:00:00Z" })).toMatchObject({ ok: false, fieldErrors: { to: "Choose a range of 62 days or fewer" } });
  expect(await calendarSlots({ ...ask, from: "2026-10-25T05:00:00Z", to: "2026-12-26T06:00:01Z" })).toMatchObject({ ok: false, fieldErrors: { to: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
  // review n1: 62 local days across the autumn change (October 25 to December 26 in Chicago) are 62 days and an hour, and are asked
  fake.ok("rpc.calendar_slots", []);
  expect(await calendarSlots({ ...ask, from: "2026-10-25T05:00:00Z", to: "2026-12-26T06:00:00Z" })).toEqual({ ok: true, data: { slots: [], reasons: [] } });
  fake.reset();
  fake.ok("rpc.calendar_slots", [
    { day: "2026-11-02", starts_at: "2026-11-02T15:00:00+00:00", member: SAM, reason: null },
    { day: "2026-11-03", starts_at: null, member: null, reason: "Fully booked" },
  ]);
  expect(await calendarSlots(ask)).toEqual({
    ok: true, data: { slots: [{ day: "2026-11-02", startsAt: "2026-11-02T15:00:00.000Z", member: SAM }], reasons: [{ day: "2026-11-03", reason: "Fully booked" }] },
  });
  expect(fake.one("rpc.calendar_slots").payload).toEqual({ p_calendar: 9, p_from: ask.from, p_to: ask.to, p_tz: "America/Chicago" });
  fake.fail("rpc.calendar_slots", failure("BK004"));
  expect(await calendarSlots(ask)).toEqual({ ok: false, error: CODE_MESSAGES.BK004 });
});

test("bookAppointment books as staff, a new booker's phone in E.164; a taken time comes back as SLOT_TAKEN's words", async () => {
  fake.ok("rpc.appointment_book", 77);
  const at = "2026-11-02T09:00:00-06:00";
  expect(await bookAppointment({ calendarId: 9, startsAt: at, newContact: { name: "Rosa Diaz", phone: "(312) 555-0188", email: "" }, notes: " Side gate " })).toEqual({ ok: true, data: { id: 77 } });
  expect(fake.one("rpc.appointment_book").payload).toEqual({
    p_calendar: 9, p_starts_at: at, p_new: { name: "Rosa Diaz", phone: "+13125550188", email: null }, p_booked_via: "staff", p_notes: "Side gate",
  });
  fake.reset();
  expect(await bookAppointment({ calendarId: 9, startsAt: at })).toMatchObject({ ok: false, fieldErrors: { contactId: "Choose a contact, or enter a new one" } });
  expect(await bookAppointment({ calendarId: 9, startsAt: at, contactId: 5, newContact: { name: "Rosa", phone: "+13125550188" } })).toMatchObject({ ok: false });
  expect(await bookAppointment({ calendarId: 9, startsAt: at, newContact: { name: "Rosa", phone: "", email: "" } })).toMatchObject({ ok: false, fieldErrors: { "newContact.phone": "Enter a phone number or an email" } });
  expect(await bookAppointment({ calendarId: 9, startsAt: "tomorrow at 9", contactId: 5 })).toMatchObject({ ok: false, fieldErrors: { startsAt: "Enter a valid date and time" } });
  expect(fake.calls).toHaveLength(0);
  fake.fail("rpc.appointment_book", failure("BK001", "SLOT_TAKEN"));
  expect(await bookAppointment({ calendarId: 9, startsAt: at, contactId: 5, dealId: 21, timeZone: "America/Chicago" })).toEqual({ ok: false, error: "That time was just taken. Pick another time." });
  expect(fake.one("rpc.appointment_book").payload).toEqual({ p_calendar: 9, p_starts_at: at, p_contact: 5, p_booked_via: "staff", p_deal: 21, p_timezone: "America/Chicago" });
  for (const code of ["BK003", "BK005", "BK007", "BK008"]) {
    fake.fail("rpc.appointment_book", failure(code));
    expect(await bookAppointment({ calendarId: 9, startsAt: at, contactId: 5 })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
});

// Task R5a-3 (EN373): a time the calendar does not offer comes back with its code, for the dialog's "Book anyway?"; Book anyway sends
// p_anyway. A taken time, or one that has passed, is never booked anyway: those come back in words only.
test("bookAppointment: a time outside the calendar's rules comes back with its reason to confirm, and Book anyway sends p_anyway", async () => {
  const at = "2026-11-02T19:00:00-06:00";
  for (const code of ["BK014", "BK015", "BK016", "BK017", "BK018"]) {
    fake.fail("rpc.appointment_book", failure(code));
    expect(await bookAppointment({ calendarId: 9, startsAt: at, contactId: 5 })).toEqual({ ok: false, error: CODE_MESSAGES[code], anyway: code });
  }
  for (const code of ["BK001", "BK020"]) {
    fake.fail("rpc.appointment_book", failure(code));
    expect(await bookAppointment({ calendarId: 9, startsAt: at, contactId: 5, anyway: true })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  fake.reset();
  fake.ok("rpc.appointment_book", 78);
  expect(await bookAppointment({ calendarId: 9, startsAt: at, contactId: 5, dealId: 21, anyway: true })).toEqual({ ok: true, data: { id: 78 } });
  expect(fake.one("rpc.appointment_book").payload).toEqual({ p_calendar: 9, p_starts_at: at, p_contact: 5, p_booked_via: "staff", p_deal: 21, p_anyway: true });
});

test("saveAppointmentNotes sends the id and the note, trimmed (empty clears it); staff on another's appointment read in words", async () => {
  fake.ok("rpc.appointment_notes_set", null);
  expect(await saveAppointmentNotes({ id: 77, notes: "  Side gate  " })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_notes_set").payload).toEqual({ p_id: 77, p_notes: "Side gate" });
  expect(refresh).toHaveBeenCalledOnce();
  fake.reset();
  fake.ok("rpc.appointment_notes_set", null);
  expect(await saveAppointmentNotes({ id: 77, notes: "   " })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_notes_set").payload).toEqual({ p_id: 77, p_notes: "" });
  expect(await saveAppointmentNotes({ id: 77, notes: "x".repeat(2001) })).toMatchObject({ ok: false, fieldErrors: { notes: expect.any(String) } });
  fake.fail("rpc.appointment_notes_set", failure("CR007"));
  expect(await saveAppointmentNotes({ id: 77, notes: "x" })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
});

test("moveAppointment and cancelAppointment send the id with the new time or the reason; an unknown one reads as not found", async () => {
  fake.ok("rpc.appointment_move", null);
  fake.ok("rpc.appointment_cancel", null);
  expect(await moveAppointment({ id: 77, startsAt: "2026-11-02T10:00:00-06:00" })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_move").payload).toEqual({ p_id: 77, p_starts_at: "2026-11-02T10:00:00-06:00" });
  expect(await cancelAppointment({ id: 77, reason: "  Customer called " })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_cancel").payload).toEqual({ p_id: 77, p_reason: "Customer called" });
  fake.fail("rpc.appointment_cancel", failure("BK006"));
  expect(await cancelAppointment({ id: 77 })).toEqual({ ok: false, error: CODE_MESSAGES.BK006 });
  fake.fail("rpc.appointment_move", failure("BK001"));
  expect(await moveAppointment({ id: 77, startsAt: "2026-11-02T10:00:00-06:00" })).toEqual({ ok: false, error: CODE_MESSAGES.BK001 });
});

test("listCalendars puts each calendar's members, and each schedule's hours and dates, with it", async () => {
  fake.ok("calendars.select", [{ id: 9, name: "Visit", group_id: 2 }]);
  fake.ok("calendar_members.select", [{ calendar_id: 9, user_id: SAM, schedule_id: 3, priority: 1, daily_max: null }, { calendar_id: 8, user_id: SAM, schedule_id: 3, priority: 1, daily_max: null }]);
  fake.ok("services.select", [{ id: 5, name: "Diagnostic visit" }]);
  fake.ok("availability_schedules.select", [{ id: 3, name: "My week", timezone: "America/Chicago", owner_user_id: SAM }]);
  fake.ok("availability_rules.select", [{ schedule_id: 3, weekday: 1, opens: "09:00:00", closes: "17:00:00" }]);
  fake.ok("availability_overrides.select", [{ id: 4, schedule_id: 3, starts_on: "2026-12-24" }]);
  fake.ok("calendar_groups.select", [{ id: 2, name: "Book with us", slug: "book" }]); // Task R5c-1: each group with its calendars
  const listed = await listCalendars({ clientId: 7 });
  expect(listed).toMatchObject({
    ok: true,
    data: {
      calendars: [{ id: 9, members: [{ calendar_id: 9, user_id: SAM }] }],
      services: [{ id: 5 }],
      schedules: [{ id: 3, rules: [{ weekday: 1 }], overrides: [{ id: 4 }] }],
      groups: [{ id: 2, calendarIds: [9] }],
    },
  });
  expect(fake.one("calendars.select").filters).toContainEqual(["eq", "client_id", 7]);
  fake.fail("services.select", failure("42501"));
  expect(await listCalendars({ clientId: 7 })).toMatchObject({ ok: false });
});

// Task R5a-2: Delete in a calendar's ⋮, and the Preferences tab
test("deleteCalendar calls calendar_delete with the id; another client's or a gone calendar, and staff on a team calendar, come back in words", async () => {
  fake.ok("rpc.calendar_delete", null);
  expect(await deleteCalendar({ id: 9 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.calendar_delete").payload).toEqual({ p_id: 9 });
  expect(refresh).toHaveBeenCalledOnce();
  fake.fail("rpc.calendar_delete", failure("BK002"));
  expect(await deleteCalendar({ id: 9 })).toEqual({ ok: false, error: CODE_MESSAGES.BK002 });
  fake.fail("rpc.calendar_delete", failure("CR007"));
  expect(await deleteCalendar({ id: 9 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(await deleteCalendar({ id: 0 })).toMatchObject({ ok: false });
  expect(fake.all("rpc.calendar_delete")).toHaveLength(3);
});

test("saveCalendarPreferences writes the client's calendar zone (blank: the business's own), week start and default step", async () => {
  fake.ok("clients.update", [{ id: 7 }]);
  expect(await saveCalendarPreferences({ clientId: 7, timeZone: "America/Denver", weekStart: 1, slotIntervalMin: 15 })).toEqual({ ok: true, data: true });
  const call = fake.one("clients.update");
  expect(call.payload).toEqual({ calendar_timezone: "America/Denver", calendar_week_start: 1, calendar_slot_interval_min: 15 });
  expect(call.filters).toContainEqual(["eq", "id", 7]);
  expect(refresh).toHaveBeenCalledOnce();
  await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30 });
  expect(fake.all("clients.update")[1]!.payload).toMatchObject({ calendar_timezone: null });
  // Task R5b-1 fix round 2 (R2): "Block busy times from Google", written only when the form sends it
  expect(fake.all("clients.update")[1]!.payload).not.toHaveProperty("calendar_google_busy");
  await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30, googleBusy: false });
  expect(fake.all("clients.update")[2]!.payload).toMatchObject({ calendar_google_busy: false });
  // Task R5b-3: the default booking page, written only when the form sends it (null: the first calendar that takes bookings)
  expect(fake.all("clients.update")[2]!.payload).not.toHaveProperty("calendar_default_id");
  await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30, defaultCalendarId: 12 });
  expect(fake.all("clients.update")[3]!.payload).toMatchObject({ calendar_default_id: 12 });
  await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30, defaultCalendarId: null });
  expect(fake.all("clients.update")[4]!.payload).toMatchObject({ calendar_default_id: null });
  // Task R5b-4 (EN412): "Invite the person booked to the Google event", written only when the form sends it
  expect(fake.all("clients.update")[4]!.payload).not.toHaveProperty("calendar_google_invite");
  await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30, googleInvite: true });
  expect(fake.all("clients.update")[5]!.payload).toMatchObject({ calendar_google_invite: true });
});

test("Task R5b-3: another client's calendar as the default booking page is refused under its field", async () => {
  fake.fail("clients.update", failure("23503"));
  expect(await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30, defaultCalendarId: 99 })).toMatchObject({
    ok: false, fieldErrors: { defaultCalendarId: "Choose one of this business's calendars" },
  });
});

test("saveCalendarPreferences checks the fields first, and a member who may not change the client is told so", async () => {
  expect(await saveCalendarPreferences({ clientId: 7, timeZone: "Mars/Base", weekStart: 3 as 0, slotIntervalMin: 2 })).toMatchObject({
    ok: false, fieldErrors: { timeZone: "Choose a valid time zone", weekStart: "Choose Sunday or Monday", slotIntervalMin: "Enter a whole number from 5 to 720" },
  });
  expect(fake.calls).toHaveLength(0);
  fake.ok("clients.update", []); // row-level security: staff update no row
  expect(await saveCalendarPreferences({ clientId: 7, timeZone: null, weekStart: 0, slotIntervalMin: 30 })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(refresh).not.toHaveBeenCalled();
});

test("reorderServices saves each service whose place changed, with all its fields, and refuses an id the client does not have", async () => {
  const row = (id: number, sort: number) => ({ id, name: `S${id}`, description: null, duration_min: 30, price_cents: 8900, deposit_percent_bp: null, active: true, sort });
  fake.ok("services.select", [row(1, 0), row(2, 1), row(3, 2)]);
  fake.ok("rpc.service_save", 1);
  expect(await reorderServices({ clientId: 7, ids: [2, 1, 3] })).toEqual({ ok: true, data: true });
  expect(fake.one("services.select").filters).toContainEqual(["eq", "client_id", 7]);
  expect(fake.all("rpc.service_save").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_id: 2, p_service: { name: "S2", description: null, duration_min: 30, price_cents: 8900, deposit_percent_bp: null, active: true, sort: 0 } },
    { p_client_id: 7, p_id: 1, p_service: { name: "S1", description: null, duration_min: 30, price_cents: 8900, deposit_percent_bp: null, active: true, sort: 1 } },
  ]);
  expect(refresh).toHaveBeenCalledOnce();
  expect(await reorderServices({ clientId: 7, ids: [2, 9] })).toEqual({ ok: false, error: CODE_MESSAGES.BK010 });
  expect(fake.all("rpc.service_save")).toHaveLength(2);
  // fix round 1 (m7): only the whole list, each service once, is put in order; a part of it would give two services one place
  for (const ids of [[2, 1], [2, 1, 1], [3, 2, 1, 9]]) expect(await reorderServices({ clientId: 7, ids })).toEqual({ ok: false, error: CODE_MESSAGES.BK010 });
  expect(fake.all("rpc.service_save")).toHaveLength(2);
});

// Task R5a-2 fix round 1 (m3): Duplicate makes the copy with its people, or no copy
test("duplicateCalendar makes the copy, then gives it the same people; a copy whose people fail is deleted again", async () => {
  fake.ok("rpc.calendar_save", 41);
  fake.ok("rpc.calendar_members_set", null);
  const members = [{ userId: SAM, scheduleId: 3, priority: 2, dailyMax: 4 }];
  expect(await duplicateCalendar({ calendar: { ...calendar, name: "Diagnostic visit (copy)", slug: "diagnostic-visit-2", active: false }, members })).toEqual({ ok: true, data: { id: 41 } });
  expect(fake.one("rpc.calendar_save").payload).toMatchObject({ p_client_id: 7, p_id: null, p_calendar: { name: "Diagnostic visit (copy)", slug: "diagnostic-visit-2", active: false } });
  expect(fake.one("rpc.calendar_members_set").payload).toEqual({ p_calendar: 41, p_members: [{ user_id: SAM, schedule_id: 3, priority: 2, daily_max: 4 }] });
  expect(fake.all("rpc.calendar_delete")).toHaveLength(0);
  expect(refresh).toHaveBeenCalledOnce();

  fake.reset();
  refresh.mockClear();
  fake.ok("rpc.calendar_save", 42);
  fake.fail("rpc.calendar_members_set", failure("BK012"));
  fake.ok("rpc.calendar_delete", null);
  expect(await duplicateCalendar({ calendar: { ...calendar, slug: "diagnostic-visit-3" }, members })).toEqual({ ok: false, error: CODE_MESSAGES.BK012 });
  expect(fake.one("rpc.calendar_delete").payload).toEqual({ p_id: 42 });
  expect(refresh).not.toHaveBeenCalled();

  fake.reset();
  fake.ok("rpc.calendar_save", 43);
  expect(await duplicateCalendar({ calendar, members: [] })).toEqual({ ok: true, data: { id: 43 } });
  expect(fake.all("rpc.calendar_members_set")).toHaveLength(0);
  fake.fail("rpc.calendar_save", failure("23505"));
  expect(await duplicateCalendar({ calendar, members })).toEqual({ ok: false, error: "That link name is already used by another calendar of this business." });
});

// ---------------------------------------------------------------- Task R5c-1: round robin, groups, reassign

test("saveCalendar sends round robin's mode: by priority or equal turns", async () => {
  fake.ok("rpc.calendar_save", 31);
  await saveCalendar({ ...calendar, rrMode: "equal" });
  expect(fake.one("rpc.calendar_save").payload).toMatchObject({ p_calendar: { rr_mode: "equal" } });
  expect(await saveCalendar({ ...calendar, rrMode: "fastest" as never })).toMatchObject({ ok: false, fieldErrors: { rrMode: "Choose who gets each booking" } });
});

test("setCalendarMembers sends each person's priority and daily max", async () => {
  fake.ok("rpc.calendar_members_set", null);
  await setCalendarMembers({ calendarId: 9, members: [{ userId: SAM, scheduleId: 4, priority: 3, dailyMax: 6 }] });
  expect(fake.one("rpc.calendar_members_set").payload).toEqual({ p_calendar: 9, p_members: [{ user_id: SAM, schedule_id: 4, priority: 3, daily_max: 6 }] });
});

test("saveCalendarGroup sends the group by its column names and its calendars; a taken link part and staff read in words", async () => {
  fake.ok("rpc.calendar_group_save", 12);
  const group = { clientId: 7, name: " Book with us ", slug: "book", description: "", active: true, calendarIds: [3, 4] };
  expect(await saveCalendarGroup(group)).toEqual({ ok: true, data: { id: 12 } });
  expect(fake.one("rpc.calendar_group_save").payload).toEqual({
    p_client_id: 7, p_id: null, p_group: { name: "Book with us", slug: "book", description: null, active: true }, p_calendars: [3, 4],
  });
  expect(refresh).toHaveBeenCalledOnce();
  fake.fail("rpc.calendar_group_save", failure("23505"));
  expect(await saveCalendarGroup({ ...group, id: 12 })).toEqual({ ok: false, error: "That link name is already used by another group of this business." });
  fake.fail("rpc.calendar_group_save", failure("CR007"));
  expect(await saveCalendarGroup(group)).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  fake.reset();
  expect(await saveCalendarGroup({ ...group, slug: "Book Now" })).toMatchObject({ ok: false, fieldErrors: { slug: "Use lower-case letters, numbers and dashes" } });
  expect(await saveCalendarGroup({ ...group, calendarIds: [3, 3] })).toMatchObject({ ok: false, fieldErrors: { calendarIds: "Choose each calendar once" } });
  expect(fake.calls).toHaveLength(0);
});

test("deleteCalendarGroup sends the id", async () => {
  fake.ok("rpc.calendar_group_delete", null);
  expect(await deleteCalendarGroup({ id: 12 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.calendar_group_delete").payload).toEqual({ p_id: 12 });
});

test("reassignAppointment sends the appointment and the person; someone not free then, or not on the calendar, reads in words", async () => {
  fake.ok("rpc.appointment_reassign", null);
  expect(await reassignAppointment({ id: 41, memberId: SAM })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_reassign").payload).toEqual({ p_id: 41, p_member: SAM });
  for (const code of ["BK026", "BK007", "CR038", "CR007", "BK006"]) {
    fake.fail("rpc.appointment_reassign", failure(code));
    expect(await reassignAppointment({ id: 41, memberId: SAM })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  fake.reset();
  expect(await reassignAppointment({ id: 41, memberId: "Sam" })).toMatchObject({ ok: false, fieldErrors: { memberId: "Choose a team member" } });
  expect(fake.calls).toHaveLength(0);
});

// Task R5c-1 fix round 1 (m1): a person outside the calendar's rules comes back with its code; Assign anyway needs a reason and sends both
test("reassignAppointment: a rule comes back with its code to confirm; Assign anyway sends p_anyway and the reason", async () => {
  for (const code of ["BK014", "BK015", "BK018"]) {
    fake.fail("rpc.appointment_reassign", failure(code));
    expect(await reassignAppointment({ id: 41, memberId: SAM })).toEqual({ ok: false, error: CODE_MESSAGES[code], anyway: code });
  }
  fake.fail("rpc.appointment_reassign", failure("BK026"));
  expect(await reassignAppointment({ id: 41, memberId: SAM, anyway: true, reason: "Covers Dana" })).toEqual({ ok: false, error: CODE_MESSAGES.BK026 });
  fake.reset();
  expect(await reassignAppointment({ id: 41, memberId: SAM, anyway: true, reason: "  " })).toMatchObject({ ok: false, fieldErrors: { reason: "Give a reason to assign it anyway" } });
  expect(fake.calls).toHaveLength(0);
  fake.ok("rpc.appointment_reassign", null);
  expect(await reassignAppointment({ id: 41, memberId: SAM, anyway: true, reason: " Covers Dana " })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.appointment_reassign").payload).toEqual({ p_id: 41, p_member: SAM, p_anyway: true, p_reason: "Covers Dana" });
});

// fix round 1 (m9): a departed person's calendar turned on reads in words
test("archiveCalendar: turning on the calendar of someone who left reads in words", async () => {
  fake.fail("rpc.calendar_archive", failure("BK027"));
  expect(await archiveCalendar({ id: 9, archived: false })).toEqual({ ok: false, error: "Its person no longer works on this client. Give the calendar to someone who does, then turn it on." });
});
