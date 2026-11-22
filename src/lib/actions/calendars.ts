"use server";

// Task R5a-1 (Rulings EN359, EN368): calendars, services, availability and booking, for the screens to come (R5a-2 Settings, Calendars;
// R5a-3 the Calendar page and Book from the record). Thin: zod first, then the member's own session calls the definer functions, which
// check the member again (owners and admins manage everything; staff their own personal calendar, schedules and overrides) and answer
// with a code (BK..., CR007), shown in words (CODE_MESSAGES). Lists are read through row-level security.
import { refresh } from "next/cache";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { issuePayLink } from "@/lib/booking/links";
import { whenWords, zoneTitle } from "@/lib/booking/words";
import { changeMessage, EVERY_MAX, moveLines, type PlanVisit, SERIES_WORDS } from "@/lib/calendars/series";
import { oneOffAction, recipientOf } from "@/lib/automation/one-off";
import { busyBeforeBooking } from "@/lib/connectors/google/busy";
import type { Json } from "@/lib/database.types";
import { toCents } from "@/lib/money";
import { newLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, CODE_MESSAGES, dbFailure, email, fail, invalid, isDay, optionalDollars, optionalText, phone, recordId, refuseDemo, requiredText, timeZone } from "./common";
import type { ActionResult } from "./result";

const whole = (min: number, max: number) => z.int(`Enter a whole number from ${min} to ${max}`).min(min, `Enter a whole number from ${min} to ${max}`).max(max, `Enter a whole number from ${min} to ${max}`);
const person = z.guid({ error: "Choose a team member" });
const instant = z.iso.datetime({ offset: true, error: "Enter a valid date and time" });
const day = z.string().refine(isDay, "Use a date");
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time");
const closing = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, "Choose a time");
const MAX_RANGES = 3; // [A] ranges a day, as business hours

// The generated types call every argument non-null; a null id makes a new row.
const idOrNew = (id: number | null | undefined) => (id ?? null) as number;

const done = <T>(data: T): ActionResult<T> => {
  refresh();
  return { ok: true, data };
};

// ---------------------------------------------------------------- calendars

const calendarSchema = z
  .object({
    clientId: recordId(),
    id: recordId().nullish(),
    name: requiredText("Name the calendar", 80),
    slug: z.string().trim().min(1, "Enter the link name").max(60, "Use 60 characters or fewer").regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, numbers and dashes"),
    type: z.enum(["personal", "round_robin", "class", "service_menu"], "Choose a calendar type"),
    ownerUserId: person.nullish(),
    description: optionalText(1000),
    serviceId: recordId().nullish(),
    durationMin: whole(5, 720),
    slotIntervalMin: whole(5, 720),
    bufferBeforeMin: whole(0, 240),
    bufferAfterMin: whole(0, 240),
    minNoticeMin: whole(0, 43200),
    maxDaysAhead: whole(1, 365),
    dailyCap: whole(1, 200).nullish(),
    locationKind: z.enum(["in_person", "phone", "video", "customer_address"], "Choose where it happens"),
    locationText: optionalText(300),
    active: z.boolean(),
    color: z.enum(["blue", "violet", "green", "amber", "rose", "teal", "slate"], "Choose a color"),
    // Task R5b-2: the booking page's switches and the questions it asks (keys of the client's contact fields)
    searchListed: z.boolean().default(false),
    confirmNewBookers: z.boolean().default(false),
    startedLeads: z.boolean().default(true),
    questions: z.array(z.string().max(60)).max(5, "Choose 5 questions or fewer").refine((q) => new Set(q).size === q.length, "Choose each question once").default([]),
    // Task R5b-3: what customers may change through their booking's links, and until when (D18: two switches and one number)
    allowCancel: z.boolean().default(true),
    allowReschedule: z.boolean().default(true),
    changeHours: whole(0, 720).default(24),
    changeMessage: optionalText(500),
    rrMode: z.enum(["availability", "equal"], "Choose who gets each booking").default("availability"), // Task R5c-1: round robin's mode
    balanceInvoice: z.boolean().default(true), // Task R5d-1 (EN505 (4)): a paid booking's balance goes as an invoice after the visit
    repeatBooking: z.boolean().default(false), // Task R5d-2: the booking page offers "Repeat this visit"
  })
  .refine((c) => c.type !== "personal" || !!c.ownerUserId, { error: "Choose whose calendar it is", path: ["ownerUserId"] });

// A calendar's settings by their column names (calendar_save).
const calendarRow = (data: z.output<typeof calendarSchema>) => ({
  name: data.name, slug: data.slug, type: data.type, owner_user_id: data.ownerUserId ?? null, description: data.description ?? null,
  service_id: data.serviceId ?? null, duration_min: data.durationMin, slot_interval_min: data.slotIntervalMin,
  buffer_before_min: data.bufferBeforeMin, buffer_after_min: data.bufferAfterMin, min_notice_min: data.minNoticeMin,
  max_days_ahead: data.maxDaysAhead, daily_cap: data.dailyCap ?? null, location_kind: data.locationKind,
  location_text: data.locationText ?? null, active: data.active, color: data.color, search_listed: data.searchListed,
  confirm_new_bookers: data.confirmNewBookers, started_leads: data.startedLeads, questions: data.questions,
  allow_cancel: data.allowCancel, allow_reschedule: data.allowReschedule, change_hours: data.changeHours, change_message: data.changeMessage ?? null,
  rr_mode: data.rrMode, balance_invoice: data.balanceInvoice, repeat_booking: data.repeatBooking,
});
const calendarSaveFailure = (error: { code?: string; message?: string }) =>
  error.code === "23505" ? fail("That link name is already used by another calendar of this business.") : dbFailure(error, "save the calendar");

/** Creates a calendar (no id) or saves its settings. Returns its id. */
export async function saveCalendar(input: z.input<typeof calendarSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(calendarSchema, input);
    const { data: id, error } = await supabase.rpc("calendar_save", { p_client_id: data.clientId, p_id: idOrNew(data.id), p_calendar: calendarRow(data) });
    if (error) throw calendarSaveFailure(error);
    return done({ id: id as number });
  });
}

const archiveSchema = z.object({ id: recordId(), archived: z.boolean() });

/** Turns a calendar off (it shows no times and takes no bookings; its appointments stay) or on again. */
export async function archiveCalendar(input: z.input<typeof archiveSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(archiveSchema, input);
    const { error } = await supabase.rpc("calendar_archive", { p_id: data.id, p_archived: data.archived });
    if (error) throw dbFailure(error, "change the calendar");
    return done(true as const);
  });
}

const idOnly = z.object({ id: recordId() });

/** Deletes a calendar (Task R5a-2): its people go with it, its appointments stay on no calendar. */
export async function deleteCalendar(input: z.input<typeof idOnly>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { error } = await supabase.rpc("calendar_delete", { p_id: data.id });
    if (error) throw dbFailure(error, "delete the calendar");
    return done(true as const);
  });
}

const preferencesSchema = z.object({
  clientId: recordId(),
  timeZone: timeZone.nullable(), // null: the business's own zone
  weekStart: z.union([z.literal(0), z.literal(1)], "Choose Sunday or Monday"),
  slotIntervalMin: whole(5, 720),
  googleBusy: z.boolean().optional(), // Task R5b-1 fix round 2 (R2): "Block busy times from Google"; left out: unchanged
  googleInvite: z.boolean().optional(), // Task R5b-4 (EN412): "Invite the person booked to the Google event"; left out: unchanged
  defaultCalendarId: recordId().nullable().optional(), // Task R5b-3: the default booking page; null: the first that takes bookings
});

/** The Preferences tab (Task R5a-2): the zone new schedules start in, the day weeks start on and a new calendar's step; whether busy times
 *  from Google block booking times (R5b-1). Owners and admins. */
export async function saveCalendarPreferences(input: z.input<typeof preferencesSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(preferencesSchema, input);
    const { data: rows, error } = await supabase
      .from("clients")
      .update({
        calendar_timezone: data.timeZone, calendar_week_start: data.weekStart, calendar_slot_interval_min: data.slotIntervalMin,
        ...(data.googleBusy !== undefined && { calendar_google_busy: data.googleBusy }),
        ...(data.googleInvite !== undefined && { calendar_google_invite: data.googleInvite }),
        ...(data.defaultCalendarId !== undefined && { calendar_default_id: data.defaultCalendarId }),
      })
      .eq("id", data.clientId)
      .select("id");
    if (error?.code === "23503") throw invalid({ defaultCalendarId: "Choose one of this business's calendars" }); // another client's
    if (error) throw dbFailure(error, "save the calendar preferences");
    if (!rows?.length) throw fail(CODE_MESSAGES.CR007!); // row-level security: only owners and admins change a client
    return done(true as const);
  });
}

const membersSchema = z.object({
  calendarId: recordId(),
  members: z
    .array(z.object({ userId: person, scheduleId: recordId("Choose a schedule"), priority: whole(1, 10).default(1), dailyMax: whole(1, 200).nullish() }))
    .max(50, "Use 50 people or fewer")
    .refine((m) => new Set(m.map((x) => x.userId)).size === m.length, "List each person once"),
});

const memberRows = (members: z.output<typeof membersSchema>["members"]) =>
  members.map((m) => ({ user_id: m.userId, schedule_id: m.scheduleId, priority: m.priority, daily_max: m.dailyMax ?? null }));

/** Replaces who takes the calendar's bookings, each on a schedule of their own or of the business. */
export async function setCalendarMembers(input: z.input<typeof membersSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(membersSchema, input);
    const { error } = await supabase.rpc("calendar_members_set", { p_calendar: data.calendarId, p_members: memberRows(data.members) });
    if (error) throw dbFailure(error, "save who takes bookings");
    return done(true as const);
  });
}

const duplicateSchema = z.object({ calendar: calendarSchema, members: membersSchema.shape.members });

/**
 * Duplicate in a calendar's ⋮ (Task R5a-2 fix round 1, m3): makes the copy (a new calendar), then gives it the same people. When the people
 * fail, the copy is deleted again, so no copy is left that nobody takes bookings on. Returns the copy's id.
 */
// ponytail: a clean-up, not one transaction; if the delete fails too, the copy stays (it starts off, so nothing is booked on it).
export async function duplicateCalendar(input: z.input<typeof duplicateSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(duplicateSchema, input);
    const { data: made, error } = await supabase.rpc("calendar_save", { p_client_id: data.calendar.clientId, p_id: idOrNew(null), p_calendar: calendarRow(data.calendar) });
    if (error) throw calendarSaveFailure(error);
    const id = made as number;
    if (data.members.length > 0) {
      const { error: people } = await supabase.rpc("calendar_members_set", { p_calendar: id, p_members: memberRows(data.members) });
      if (people) {
        await supabase.rpc("calendar_delete", { p_id: id });
        throw dbFailure(people, "copy who takes bookings");
      }
    }
    return done({ id });
  });
}

// ---------------------------------------------------------------- groups (Task R5c-1, D7: one link for several calendars)

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const groupSchema = z.object({
  clientId: recordId(),
  id: recordId().nullish(),
  name: requiredText("Name the group", 80),
  slug: z.string().trim().min(1, "Enter the link name").max(60, "Use 60 characters or fewer").regex(SLUG, "Use lower-case letters, numbers and dashes"),
  description: optionalText(1000),
  active: z.boolean(),
  calendarIds: z.array(recordId()).max(50, "Choose 50 calendars or fewer").refine((ids) => new Set(ids).size === ids.length, "Choose each calendar once"),
});

/** Creates a group (no id) or saves it, with exactly these calendars (owners and admins). Returns its id. */
export async function saveCalendarGroup(input: z.input<typeof groupSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(groupSchema, input);
    const { data: id, error } = await supabase.rpc("calendar_group_save", {
      p_client_id: data.clientId,
      p_id: idOrNew(data.id),
      p_group: { name: data.name, slug: data.slug, description: data.description ?? null, active: data.active },
      p_calendars: data.calendarIds,
    });
    if (error) throw error.code === "23505" ? fail("That link name is already used by another group of this business.") : dbFailure(error, "save the group");
    return done({ id: id as number });
  });
}

/** Deletes a group: its link stops working, its calendars stay. */
export async function deleteCalendarGroup(input: z.input<typeof idOnly>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { error } = await supabase.rpc("calendar_group_delete", { p_id: data.id });
    if (error) throw dbFailure(error, "delete the group");
    return done(true as const);
  });
}

const clientOnly = z.object({ clientId: recordId() });

/** The client's calendars (with their members), services and schedules (with their hours and overrides), as the member may read them. */
export async function listCalendars(input: z.input<typeof clientOnly>) {
  return attempt(async () => {
    const { data, supabase } = await begin(clientOnly, input);
    const [calendars, members, services, schedules, rules, overrides, groups] = await Promise.all([
      supabase.from("calendars").select("*").eq("client_id", data.clientId).order("name"),
      supabase.from("calendar_members").select("calendar_id, user_id, schedule_id, priority, daily_max").eq("client_id", data.clientId).order("priority").order("id"),
      supabase.from("services").select("*").eq("client_id", data.clientId).order("sort").order("name"),
      supabase.from("availability_schedules").select("id, name, timezone, owner_user_id").eq("client_id", data.clientId).order("name"),
      supabase.from("availability_rules").select("schedule_id, weekday, opens, closes").eq("client_id", data.clientId).order("weekday").order("opens"),
      supabase.from("availability_overrides").select("*").eq("client_id", data.clientId).order("starts_on"),
      supabase.from("calendar_groups").select("id, name, slug, description, active, sort, updated_at").eq("client_id", data.clientId).order("sort").order("name"), // Task R5c-1
    ]);
    for (const read of [calendars, members, services, schedules, rules, overrides, groups]) if (read.error) throw dbFailure(read.error, "load the calendars");
    return {
      ok: true as const,
      data: {
        calendars: calendars.data!.map((c) => ({ ...c, members: members.data!.filter((m) => m.calendar_id === c.id) })),
        services: services.data!,
        schedules: schedules.data!.map((s) => ({
          ...s,
          rules: rules.data!.filter((r) => r.schedule_id === s.id),
          overrides: overrides.data!.filter((o) => o.schedule_id === s.id),
        })),
        groups: groups.data!.map((g) => ({ ...g, calendarIds: calendars.data!.filter((c) => c.group_id === g.id).map((c) => c.id) })),
      },
    };
  });
}

// ---------------------------------------------------------------- services (owners and admins)

const serviceSchema = z.object({
  clientId: recordId(),
  id: recordId().nullish(),
  name: requiredText("Name the service", 80),
  description: optionalText(500),
  durationMin: whole(5, 720),
  price: optionalDollars("89").optional(), // blank: no price yet
  active: z.boolean(),
  sort: whole(0, 1000).default(0),
  // Task R5d-1: what a booking pays to hold its time: nothing, a fixed amount (dollars), a percent of the price, or the full price
  depositKind: z.enum(["none", "fixed", "percent", "full"], "Choose what to take at booking").default("none"),
  deposit: z.string().trim().max(20).default(""),
});

// The deposit rule as the database keeps it (deposit_cents or deposit_percent_bp), or the field's words.
function depositRule(kind: string, typed: string, price: number | null): { deposit_cents: number | null; deposit_percent_bp: number | null } {
  if (kind === "none") return { deposit_cents: null, deposit_percent_bp: null };
  if (kind === "full") return { deposit_cents: null, deposit_percent_bp: 10_000 };
  if (kind === "percent") {
    const bp = toCents(typed.replace(/%$/, "").trim());
    if (bp === null || bp < 1 || bp > 10_000) throw invalid({ deposit: "Enter a percent from 0.01 to 100" });
    return { deposit_cents: null, deposit_percent_bp: bp };
  }
  const cents = toCents(typed.replace(/^\$/, "").replaceAll(",", ""));
  if (cents === null || cents < 1) throw invalid({ deposit: "Enter an amount like 25 or 25.50" });
  if (price !== null && cents > price) throw invalid({ deposit: "The deposit is more than the price" });
  return { deposit_cents: cents, deposit_percent_bp: null };
}

/** Adds a service (no id) or saves it; the price is typed in dollars and kept in cents. Returns its id. */
export async function saveService(input: z.input<typeof serviceSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(serviceSchema, input);
    const { data: id, error } = await supabase.rpc("service_save", {
      p_client_id: data.clientId,
      p_id: idOrNew(data.id),
      p_service: {
        name: data.name, description: data.description ?? null, duration_min: data.durationMin, price_cents: data.price ?? null, active: data.active, sort: data.sort,
        ...depositRule(data.depositKind, data.deposit, data.price ?? null),
      },
    });
    if (error) throw error.code === "23505" ? fail("Another service already has this name.") : dbFailure(error, "save the service");
    return done({ id: id as number });
  });
}

const reorderSchema = z.object({ clientId: recordId(), ids: z.array(recordId()).min(1).max(1000) });

/** Puts the client's services in this order (Task R5a-2: Move up and Move down): each one whose place changed is saved with its new sort.
 * `ids` lists every service of the client once; anything else (a stale or foreign list) reads as not found. */
// ponytail: one save per moved service, not one transaction; a failure halfway leaves the order part-way (the next move fixes it).
export async function reorderServices(input: z.input<typeof reorderSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reorderSchema, input);
    const read = await supabase.from("services").select("id, name, description, duration_min, price_cents, deposit_percent_bp, deposit_cents, active, sort").eq("client_id", data.clientId);
    if (read.error) throw dbFailure(read.error, "load the services");
    const services = new Map((read.data ?? []).map((s) => [s.id, s]));
    // the whole list, each service once (fix round 1, m7): a part of it would give a left-out service the same place as a listed one
    if (data.ids.length !== services.size || new Set(data.ids).size !== data.ids.length || data.ids.some((id) => !services.has(id))) throw fail(CODE_MESSAGES.BK010!);
    for (const [sort, id] of data.ids.entries()) {
      const s = services.get(id)!;
      if (s.sort === sort) continue;
      const service = { name: s.name, description: s.description, duration_min: s.duration_min, price_cents: s.price_cents, deposit_percent_bp: s.deposit_percent_bp, deposit_cents: s.deposit_cents, active: s.active, sort };
      const { error } = await supabase.rpc("service_save", { p_client_id: data.clientId, p_id: id, p_service: service });
      if (error) throw dbFailure(error, "move the service");
    }
    return done(true as const);
  });
}

/** Deletes a service; its appointments and calendars keep going without it. */
export async function deleteService(input: z.input<typeof idOnly>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { error } = await supabase.rpc("service_delete", { p_id: data.id });
    if (error) throw dbFailure(error, "delete the service");
    return done(true as const);
  });
}

// ---------------------------------------------------------------- schedules and overrides

const scheduleSchema = z
  .object({
    clientId: recordId(),
    id: recordId().nullish(),
    name: requiredText("Name the schedule", 80),
    timeZone,
    ownerUserId: person.nullish(), // none: the business's schedule
    rules: z.array(z.object({ weekday: whole(0, 6), opens: clock, closes: closing })).max(7 * MAX_RANGES),
  })
  .superRefine(({ rules }, ctx) => {
    rules.forEach((range, i) => {
      if (range.closes <= range.opens) ctx.addIssue({ code: "custom", path: ["rules", i, "closes"], message: "Close after it opens" });
      else if (rules.some((other, j) => j < i && other.weekday === range.weekday && other.opens < range.closes && range.opens < other.closes))
        ctx.addIssue({ code: "custom", path: ["rules", i, "opens"], message: "These hours overlap other hours that day" });
    });
    for (let weekday = 0; weekday < 7; weekday++)
      if (rules.filter((r) => r.weekday === weekday).length > MAX_RANGES) ctx.addIssue({ code: "custom", path: ["rules"], message: `Use ${MAX_RANGES} ranges a day or fewer` });
  });

/** Creates a schedule (no id) or replaces its name, zone and weekly hours. Returns its id. */
export async function saveSchedule(input: z.input<typeof scheduleSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(scheduleSchema, input);
    const { data: id, error } = await supabase.rpc("schedule_save", {
      p_client_id: data.clientId,
      p_id: idOrNew(data.id),
      p_schedule: { name: data.name, timezone: data.timeZone, owner_user_id: data.ownerUserId ?? null, rules: data.rules },
    });
    if (error) throw dbFailure(error, "save the schedule");
    return done({ id: id as number });
  });
}

/** Deletes a schedule no calendar books on. */
export async function deleteSchedule(input: z.input<typeof idOnly>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { error } = await supabase.rpc("schedule_delete", { p_id: data.id });
    if (error) throw dbFailure(error, "delete the schedule");
    return done(true as const);
  });
}

const overrideSchema = z
  .object({
    scheduleId: recordId(),
    id: recordId().nullish(),
    label: optionalText(80),
    startsOn: day,
    endsOn: day,
    weekday: whole(0, 6).nullish(), // only that weekday of the range
    every2Weeks: z.boolean().default(false), // the first date, then every 14 days until the last
    closed: z.boolean(),
    opens: clock.nullish(),
    closes: closing.nullish(),
  })
  .superRefine((o, ctx) => {
    if (o.endsOn < o.startsOn) ctx.addIssue({ code: "custom", path: ["endsOn"], message: "End on or after the first date" });
    if (o.every2Weeks && o.weekday != null) ctx.addIssue({ code: "custom", path: ["weekday"], message: "Every 2 weeks repeats the first date's weekday" });
    if (!o.closed && (!o.opens || !o.closes)) ctx.addIssue({ code: "custom", path: ["opens"], message: "Choose the hours, or mark it closed" });
    else if (!o.closed && o.closes! <= o.opens!) ctx.addIssue({ code: "custom", path: ["closes"], message: "Close after it opens" });
  });

/** Adds (no id) or saves a date, a range of dates or an every-2-weeks date with its own hours, or closed. Returns its id. */
export async function saveOverride(input: z.input<typeof overrideSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(overrideSchema, input);
    const { data: id, error } = await supabase.rpc("override_save", {
      p_schedule_id: data.scheduleId,
      p_id: idOrNew(data.id),
      p_override: {
        label: data.label ?? null, starts_on: data.startsOn, ends_on: data.endsOn, weekday: data.weekday ?? null, every_2_weeks: data.every2Weeks,
        closed: data.closed, opens: data.closed ? null : data.opens!, closes: data.closed ? null : data.closes!,
      },
    });
    if (error) throw dbFailure(error, "save the date");
    return done({ id: id as number });
  });
}

export async function deleteOverride(input: z.input<typeof idOnly>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { error } = await supabase.rpc("override_delete", { p_id: data.id });
    if (error) throw dbFailure(error, "delete the date");
    return done(true as const);
  });
}

// ---------------------------------------------------------------- slots and booking

const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 62 * DAY_MS + 3_600_000; // 62 days, and the hour 62 local days hold across an autumn clock change (review n1)
const slotsSchema = z
  .object({ calendarId: recordId(), from: instant, to: instant, timeZone, memberId: person.nullish(), serviceId: recordId().nullish() })
  .refine((s) => Date.parse(s.to) > Date.parse(s.from) && Date.parse(s.to) - Date.parse(s.from) <= MAX_RANGE_MS, { error: "Choose a range of 62 days or fewer", path: ["to"] });

export type Slot = { day: string; startsAt: string; member: string };
export type DayReason = { day: string; reason: string };

/** The calendar's free starts from `from` to `to` (UTC), grouped by the days of `timeZone`, and why each day with none has none. */
export async function calendarSlots(input: z.input<typeof slotsSchema>): Promise<ActionResult<{ slots: Slot[]; reasons: DayReason[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(slotsSchema, input);
    const { data: rows, error } = await supabase.rpc("calendar_slots", {
      p_calendar: data.calendarId, p_from: data.from, p_to: data.to, p_tz: data.timeZone, p_member: data.memberId ?? undefined, p_service: data.serviceId ?? undefined,
    });
    if (error) throw dbFailure(error, "load the free times");
    const slots: Slot[] = [];
    const reasons: DayReason[] = [];
    for (const r of rows ?? []) {
      if (r.starts_at && r.member) slots.push({ day: r.day, startsAt: new Date(r.starts_at).toISOString(), member: r.member });
      else if (r.reason) reasons.push({ day: r.day, reason: r.reason });
    }
    return { ok: true, data: { slots, reasons } };
  });
}

const bookSchema = z
  .object({
    calendarId: recordId(),
    startsAt: instant,
    contactId: recordId().nullish(),
    newContact: z
      .object({ name: requiredText("Enter their name"), phone, email })
      .refine((c) => !!c.phone || !!c.email, { error: "Enter a phone number or an email", path: ["phone"] })
      .nullish(),
    serviceId: recordId().nullish(),
    memberId: person.nullish(),
    notes: optionalText(2000),
    dealId: recordId().nullish(),
    timeZone: timeZone.nullish(),
    anyway: z.boolean().optional(), // the member's "Book anyway" (EN373), after the dialog named why the calendar does not offer the time
  })
  .refine((b) => !b.contactId !== !b.newContact, { error: "Choose a contact, or enter a new one", path: ["contactId"] });

// Task R5b-1: the person's Google busy times for that day read again just before the booking (busy.ts; it never fails the booking). The
// calendar is read through the member's own session first, so the service role is used only for a client the member reaches; fix round 1,
// m6: and only for someone who may book on it (an owner or admin of the client, or a person on the calendar, as appointment_book's own
// check), so nobody else makes the client's Google account answer.
async function freshBusy(supabase: Awaited<ReturnType<typeof begin>>["supabase"], userId: string, calendarId: number, startsAt: string) {
  const { data: calendar } = await supabase.from("calendars").select("client_id").eq("id", calendarId).maybeSingle();
  if (!calendar) return;
  const [{ data: powers }, { data: onIt }] = await Promise.all([
    supabase.rpc("client_powers", { p_client_id: calendar.client_id }),
    supabase.from("calendar_members").select("user_id").eq("calendar_id", calendarId).eq("user_id", userId).limit(1),
  ]);
  if (!powers?.[0]?.admin && (onIt ?? []).length === 0) return;
  await busyBeforeBooking(scopedDb(createAdminSupabase(), calendar.client_id), calendar.client_id, calendarId, startsAt);
}

// Task R5a-3 (EN373): why a time is not offered, which a member may confirm. A taken time (BK001) or one that has passed (BK020) never is.
const ASK_ANYWAY = new Set(["BK014", "BK015", "BK016", "BK017", "BK018"]);

/**
 * Books a start on a calendar for a contact (or a new booker, matched to a contact by phone or email). Returns the appointment's id. A time
 * the calendar does not offer comes back with `anyway` (its code) for the dialog to ask "Book anyway?"; `anyway: true` books it all the same.
 */
export async function bookAppointment(input: z.input<typeof bookSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(bookSchema, input);
    await freshBusy(supabase, userId, data.calendarId, data.startsAt);
    const { data: id, error } = await supabase.rpc("appointment_book", {
      p_calendar: data.calendarId,
      p_starts_at: data.startsAt,
      p_contact: data.contactId ?? undefined,
      p_new: data.newContact ? ({ name: data.newContact.name, phone: data.newContact.phone ?? null, email: data.newContact.email ?? null } as Json) : undefined,
      p_service: data.serviceId ?? undefined,
      p_member: data.memberId ?? undefined,
      p_booked_via: "staff",
      p_notes: data.notes ?? undefined,
      p_deal: data.dealId ?? undefined,
      p_timezone: data.timeZone ?? undefined,
      ...(data.anyway && { p_anyway: true }),
    });
    if (error?.code && ASK_ANYWAY.has(error.code)) return { ok: false, error: CODE_MESSAGES[error.code]!, anyway: error.code };
    if (error) throw dbFailure(error, "book the appointment");
    return done({ id: id as number });
  });
}

const moveSchema = z.object({ id: recordId(), startsAt: instant });

/** Moves an appointment to a free start, keeping its length and its person (workflow waits on its start move with it). */
export async function moveAppointment(input: z.input<typeof moveSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(moveSchema, input);
    const { data: appointment } = await supabase.from("appointments").select("calendar_id").eq("id", data.id).maybeSingle();
    if (appointment?.calendar_id) await freshBusy(supabase, userId, appointment.calendar_id, data.startsAt);
    const { error } = await supabase.rpc("appointment_move", { p_id: data.id, p_starts_at: data.startsAt });
    if (error) throw dbFailure(error, "move the appointment");
    return done(true as const);
  });
}

// fix round 1 (m1): a person outside the calendar's rules for that time (their hours, a closed day, their daily max) is named, and "Assign
// anyway" goes past it with a reason (as Book anyway, EN373); never past a booking of theirs then or a Google busy time (BK026)
const REASSIGN_ANYWAY = new Set(["BK014", "BK015", "BK018"]);
const reassignSchema = z
  .object({ id: recordId(), memberId: person, anyway: z.boolean().optional(), reason: optionalText(300) })
  .refine((r) => !r.anyway || !!r.reason, { error: "Give a reason to assign it anyway", path: ["reason"] });

/** Task R5c-1: gives a booked appointment ahead to someone else who is free then (owners and admins; the database checks the time again).
 *  The new person is told, and the Google Calendar event follows. */
export async function reassignAppointment(input: z.input<typeof reassignSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reassignSchema, input);
    const { error } = await supabase.rpc("appointment_reassign", {
      p_id: data.id, p_member: data.memberId, ...(data.anyway && { p_anyway: true, p_reason: data.reason ?? undefined }),
    });
    if (error?.code && REASSIGN_ANYWAY.has(error.code) && !data.anyway) return { ok: false, error: CODE_MESSAGES[error.code]!, anyway: error.code };
    if (error) throw dbFailure(error, "reassign the appointment");
    return done(true as const);
  });
}

const cancelSchema = z.object({ id: recordId(), reason: optionalText(300) });

/** Cancels a booked or confirmed appointment, with an optional reason. */
export async function cancelAppointment(input: z.input<typeof cancelSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(cancelSchema, input);
    const { error } = await supabase.rpc("appointment_cancel", { p_id: data.id, p_reason: data.reason ?? undefined });
    if (error) throw dbFailure(error, "cancel the appointment");
    return done(true as const);
  });
}

const notesSchema = z.object({ id: recordId(), notes: z.string().trim().max(2000, "Use 2,000 characters or fewer") });

/** The team's notes on an appointment (Task R5a-3, the Calendar's panel); empty clears them. Staff: their own calendars' appointments. */
export async function saveAppointmentNotes(input: z.input<typeof notesSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(notesSchema, input);
    const { error } = await supabase.rpc("appointment_notes_set", { p_id: data.id, p_notes: data.notes });
    if (error) throw dbFailure(error, "save the note");
    return done(true as const);
  });
}

// ---------------------------------------------------------------- one-time links (Task R5b-3, D12)

const onceSchema = z.object({ clientId: recordId(), calendarId: recordId("Choose a calendar"), contactId: recordId().nullish() });

// A one-time link: the server makes the token (32 random bytes, 43 characters) and keeps only its hash, through the member's own session
// (booking_once_make checks them: owners and admins, or someone on the calendar). One booking, or 7 days [A].
async function makeOnce(supabase: Awaited<ReturnType<typeof begin>>["supabase"], data: z.output<typeof onceSchema>) {
  const { token, hash } = newLinkToken();
  const { data: until, error } = await supabase.rpc("booking_once_make", {
    p_client_id: data.clientId, p_calendar: data.calendarId, p_hash: hash, p_contact: (data.contactId ?? null) as number,
  });
  if (error) throw dbFailure(error, "make the link");
  return { url: appUrl(`/b/t/${token}`), expiresAt: until as string };
}

/** "Copy one-time link" (Settings, Calendars): a link that books this calendar once, within 7 days. */
export async function makeOnceLink(input: z.input<typeof onceSchema>): Promise<ActionResult<{ url: string; expiresAt: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(onceSchema, input);
    return { ok: true as const, data: await makeOnce(supabase, data) };
  });
}

const onceSendSchema = onceSchema.extend({ contactId: recordId("Choose a contact"), channel: z.enum(["sms", "email"], "Choose text or email"), requestId: z.uuid("Open the form again") });

// The message's words (the gate's content checks run on them as rendered); the link is masked in the stored copy (EN14).
const ONCE_WORDS = {
  sms: "{{business.name}}: pick a time that suits you here: {{event.link}} The link works for one booking.",
  subject: "Book a time with {{business.name}}",
  email: "Hello,\n\nYou can pick a time that suits you here: {{event.link}}\n\nThe link works for one booking within 7 days.\n\n{{business.name}}",
} as const;

/** "Send a one-time link" (the Book dialog of a contact, deal or thread): the link by text or email, through the send gate as any message. */
export async function sendOnceLink(input: z.input<typeof onceSendSchema>): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(onceSendSchema, input);
    await refuseDemo(supabase, data.clientId); // DS-9 fix round 1 (EN846 I2): before the link is made
    const to = await recipientOf(supabase, data.contactId);
    if (to.clientId !== data.clientId) throw fail("Contact not found.");
    const { url } = await makeOnce(supabase, data);
    return oneOffAction(scopedDb(createAdminSupabase(), to.clientId), to, {
      channel: data.channel,
      subject: ONCE_WORDS.subject,
      body: data.channel === "sms" ? ONCE_WORDS.sms : ONCE_WORDS.email,
      requestId: data.requestId,
      userId,
      values: { link: url },
      masked: { link: "[booking link]" },
      contentClass: "appointment",
    });
  });
}

// ---------------------------------------------------------------- Task R5d-1: the deposit of a booking the team made (Book from the record)

const depositSchema = z.object({ appointmentId: recordId(), channel: z.enum(["sms", "email"], "Choose text or email"), requestId: z.uuid("Open the form again") });

// The message's words (the gate's content checks run on them as rendered); the pay link is masked in the stored copy (EN14).
const DEPOSIT_WORDS = {
  subject: "Your deposit for {{business.name}}",
  sms: "{{business.name}}: to confirm your booking for {{event.when}}, pay the deposit here: {{event.link}}",
  email: "Hello,\n\nTo confirm your booking for {{event.when}}, please pay the deposit here: {{event.link}}\n\n{{business.name}}",
} as const;

/** "Ask for the deposit" (the Book dialog, once a booking is made): the booking becomes Pending payment (booking_deposit_ask: the member
 *  may change it, its service takes a deposit, a provider takes it) and its pay page goes by text or email through the send gate. The EN503
 *  step (EN505 (6)): a booking system email, so it reaches a prospect too, once the server read that this booking waits for its deposit. */
export async function sendDepositLink(input: z.input<typeof depositSchema>): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(depositSchema, input);
    // DS-9 fix round 1 (EN846 I2): a typed demo client's booking is never marked Pending payment; one the member cannot read is the ask's to refuse
    const { data: booked, error: bookedError } = await supabase.from("appointments").select("client_id").eq("id", data.appointmentId).maybeSingle();
    if (bookedError) throw dbFailure(bookedError, "read the booking");
    if (booked) await refuseDemo(supabase, booked.client_id);
    const { error } = await supabase.rpc("booking_deposit_ask", { p_appointment_id: data.appointmentId });
    if (error) throw dbFailure(error, "ask for the deposit");
    const { data: row, error: readError } = await supabase.from("appointments").select("client_id, contact_id, starts_at, timezone").eq("id", data.appointmentId).single();
    if (readError) throw dbFailure(readError, "read the booking");
    const to = await recipientOf(supabase, row.contact_id);
    if (to.clientId !== row.client_id) throw fail("Contact not found.");
    // its own deposit waits (not paid, released or cancelled meanwhile): only then is its link the booking's own lifecycle email
    const { data: waiting, error: waitError } = await supabase.from("booking_payments").select("state").eq("appointment_id", data.appointmentId).maybeSingle();
    if (waitError) throw dbFailure(waitError, "read the deposit");
    if (waiting?.state !== "pending") throw fail("This booking does not wait for a deposit now.");
    const zone = row.timezone ?? to.client.timezone;
    const db = scopedDb(createAdminSupabase(), to.clientId);
    return oneOffAction(db, to, {
      system: "booking",
      appointmentId: data.appointmentId,
      channel: data.channel,
      subject: DEPOSIT_WORDS.subject,
      body: data.channel === "sms" ? DEPOSIT_WORDS.sms : DEPOSIT_WORDS.email,
      requestId: data.requestId,
      userId,
      values: { link: await issuePayLink(db, row.client_id, data.appointmentId), when: `${whenWords(row.starts_at, zone)} (${zoneTitle(zone)})` },
      masked: { link: "[pay link]" },
      contentClass: "appointment",
    });
  });
}

// ---------------------------------------------------------------- Task R5d-2: repeating bookings (D11)

const ruleSchema = z
  .object({
    freq: z.enum(["daily", "weekly", "monthly"], "Choose how often it repeats"),
    every: whole(1, 30),
    weekdays: z.array(z.int().min(0).max(6)).max(7).nullish(),
    monthBy: z.enum(["day", "weekday"]).nullish(),
    until: day.nullish(),
    count: whole(2, 500).nullish(),
  })
  .refine((r) => r.every <= EVERY_MAX[r.freq], { error: "Enter a whole number from 1 to 12", path: ["every"] })
  .refine((r) => r.freq !== "weekly" || (r.weekdays ?? []).length > 0, { error: "Choose at least one day", path: ["weekdays"] })
  .refine((r) => r.freq !== "monthly" || !!r.monthBy, { error: "Choose the day of the month", path: ["monthBy"] })
  .refine((r) => !(r.until && r.count), { error: "Choose a last day or a number of visits, not both", path: ["until"] });
const takenSchema = z.enum(["skip", "nearest"], "Choose what happens to a taken time");
const ruleJson = (r: z.output<typeof ruleSchema>): Json => ({
  freq: r.freq, every: r.every, weekdays: r.freq === "weekly" ? (r.weekdays ?? []) : null, month_by: r.freq === "monthly" ? (r.monthBy ?? null) : null,
  until: r.until ?? null, count: r.count ?? null,
});

/** A series' plan as the database answers it: each place after the first visit, and whether the rule has none left. */
export type SeriesPlan = { visits: PlanVisit[]; ended: boolean; seriesId: number | null };
type PlanRow = { visits?: PlanVisit[]; ended?: boolean; series_id?: number };
const planOf = (row: unknown): SeriesPlan => {
  const r = (row ?? {}) as PlanRow;
  return { visits: r.visits ?? [], ended: !!r.ended, seriesId: r.series_id ?? null };
};

const seriesBookSchema = z.object({ book: bookSchema, rule: ruleSchema, taken: takenSchema, dryRun: z.boolean() });

/**
 * The Book dialog's "Repeats every...": books the first visit as Book does (its Book anyway, `anyway`) with the free time's person, and
 * makes the series. `dryRun`: the same, rolled back: the plan the dialog shows before Book (each taken visit, and where it would go).
 */
export async function bookSeries(input: z.input<typeof seriesBookSchema>): Promise<ActionResult<SeriesPlan>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(seriesBookSchema, input);
    const b = data.book;
    if (!b.memberId) throw fail("Choose who the visits are with.");
    if (!data.dryRun) await freshBusy(supabase, userId, b.calendarId, b.startsAt);
    const { data: plan, error } = await supabase.rpc("appointment_series_book", {
      p_calendar: b.calendarId,
      p_starts_at: b.startsAt,
      p_contact: (b.contactId ?? null) as number,
      p_new: (b.newContact ? { name: b.newContact.name, phone: b.newContact.phone ?? null, email: b.newContact.email ?? null } : null) as Json,
      p_service: (b.serviceId ?? null) as number,
      p_member: b.memberId,
      p_notes: (b.notes ?? null) as string,
      p_deal: (b.dealId ?? null) as number,
      p_timezone: (b.timeZone ?? null) as string,
      p_anyway: !!b.anyway,
      p_rule: ruleJson(data.rule),
      p_taken: data.taken,
      p_dry_run: data.dryRun,
    });
    if (error?.code && ASK_ANYWAY.has(error.code)) return { ok: false, error: CODE_MESSAGES[error.code]!, anyway: error.code };
    if (error) throw dbFailure(error, "book the visits");
    return data.dryRun ? { ok: true, data: planOf(plan) } : done(planOf(plan));
  });
}

const seriesStartSchema = z.object({ id: recordId(), rule: ruleSchema, taken: takenSchema, dryRun: z.boolean() });

/** The appointment panel's "Repeats every...": this booked visit ahead becomes the first of a series. `dryRun`: the plan only. */
export async function startSeries(input: z.input<typeof seriesStartSchema>): Promise<ActionResult<SeriesPlan>> {
  return attempt(async () => {
    const { data, supabase } = await begin(seriesStartSchema, input);
    const { data: plan, error } = await supabase.rpc("appointment_series_start", {
      p_id: data.id, p_rule: ruleJson(data.rule), p_taken: data.taken, p_dry_run: data.dryRun,
    });
    if (error) throw dbFailure(error, "make it repeat");
    return data.dryRun ? { ok: true, data: planOf(plan) } : done(planOf(plan));
  });
}

const seriesChangeSchema = z
  .object({
    id: recordId(),
    scope: z.enum(["one", "following", "all"], "Choose which visits"),
    action: z.enum(["cancel", "move"]),
    startsAt: instant.nullish(),
    reason: optionalText(300),
    taken: takenSchema,
    dryRun: z.boolean(),
    tell: z.boolean(), // the contact's one message for the whole change
    requestId: z.uuid("Open the form again"),
  })
  .refine((c) => c.action !== "move" || !!c.startsAt, { error: "Choose a time", path: ["startsAt"] });

export type SeriesChange = { count: number; visits: PlanVisit[]; told: "email" | "sms" | null; toldError: string | null };
type ChangeRow = { contact_id: number; count: number; held?: boolean; visits: PlanVisit[] }; // held: it waits on Confirm new bookers

/**
 * Cancels or moves this visit, it and the following ones, or all of its series ahead (appointment_series_change: each checked again, a
 * taken one kept at its old time or moved to the nearest free time that day). `tell`: the contact hears of the change once, whatever the
 * number of visits, by email (by text when they have no email) through the send gate and its quiet hours. `dryRun`: the plan only.
 */
export async function changeSeries(input: z.input<typeof seriesChangeSchema>): Promise<ActionResult<SeriesChange>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(seriesChangeSchema, input);
    if (data.action === "move" && !data.dryRun) {
      const { data: appointment } = await supabase.from("appointments").select("calendar_id").eq("id", data.id).maybeSingle();
      if (appointment?.calendar_id) await freshBusy(supabase, userId, appointment.calendar_id, data.startsAt!);
    }
    const { data: row, error } = await supabase.rpc("appointment_series_change", {
      p_id: data.id, p_scope: data.scope, p_action: data.action, p_starts_at: (data.startsAt ?? null) as string,
      p_reason: (data.reason ?? null) as string, p_taken: data.taken, p_dry_run: data.dryRun,
    });
    if (error) throw dbFailure(error, data.action === "cancel" ? "cancel the visits" : "move the visits");
    const change = row as unknown as ChangeRow;
    const result: SeriesChange = { count: change.count, visits: change.visits, told: null, toldError: null };
    if (data.dryRun) return { ok: true, data: result };
    const changed = change.visits.filter((v) => !v.problem).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    // fix 1 (I3): a series waiting on Confirm new bookers tells nobody (the booker has not confirmed it is theirs)
    if (data.tell && changed.length > 0 && change.held) result.toldError = SERIES_WORDS.notTold;
    else if (data.tell && changed.length > 0) {
      const to = await recipientOf(supabase, change.contact_id);
      const zone = to.client.timezone;
      const at = (iso: string) => `${whenWords(iso, zone)} (${zoneTitle(zone)})`;
      // fix 1 (I4): told visit by visit unless every visit moved by the same offset (none kept, none at the nearest free time)
      const listed = data.action === "move" && change.visits.some((v) => v.problem || v.moved);
      const lines = listed ? moveLines(change.visits, (iso) => whenWords(iso, zone)) : [];
      const words = changeMessage(data.action, changed.length > 1, listed);
      const channel = to.contact.email ? "email" : "sms";
      const sent = await oneOffAction(scopedDb(createAdminSupabase(), to.clientId), to, {
        channel,
        subject: words.subject,
        body: channel === "sms" ? words.sms : words.email,
        requestId: data.requestId,
        userId,
        values: {
          when: at(changed[0]!.starts_at), from: at(changed[0]!.from ?? changed[0]!.starts_at), count: String(changed.length),
          list: lines.join(channel === "sms" ? "; " : "\n"), zone: zoneTitle(zone),
        },
        contentClass: "appointment",
      });
      if (sent.ok) result.told = channel;
      else result.toldError = sent.error;
    }
    return done(result);
  });
}
