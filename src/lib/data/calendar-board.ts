import "server-only";
import {
  type BoardAppointment,
  type BookCalendar,
  bookedWords,
  chunk,
  dayLong,
  drawn,
  type FreeCell,
  freeCells,
  type FreeSlot,
  localSpot,
  mayChange,
  moveAllowed,
  timeRange,
  type View,
  type Viewer,
  viewDays,
} from "@/lib/calendars/board";
import { bookingPayWords, type PayRow } from "@/lib/booking/words";
import { googleSyncWords } from "@/lib/calendars/busy";
import { type Freq, type MonthBy, savedSeriesWords, type SeriesRow } from "@/lib/calendars/series";
import { customOf, LIST_DAYS_DEFAULT, type Statuses, statusName, SYSTEM_STATUSES } from "@/lib/calendars/statuses";
import { priceWords } from "@/lib/calendars/words";
import { contactName, formatPhone } from "@/lib/contacts/phone";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { getStatuses } from "./calendars";
import { getClientPowers, getUserId, row, rows } from "./load";
import { getClientTeam } from "./team";

// The Calendar page and the Book dialog (Task R5a-3). Every read is the member's own (row-level security); what staff see is narrowed here
// too (the brief's rule, as the database's): owners and admins see and book every calendar of the client; staff see the calendars they are
// on, their appointments and any appointment assigned to them, and book only on their own calendars (appointment_book refuses others, CR007).
type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
const BOOKABLE = new Set(["personal", "service_menu", "round_robin"]); // Task R5c-1: round robin books; class in R5c-2 (BK003)
const ROWS = 1000; // [A] appointments a grid view reads; the list says when there are more
export const LIST_ROWS = 500;
const ID_CHUNK = 200; // [A] ids an `in (...)` read takes at once
const FORMER = "Someone no longer on this client";

async function readCalendars(supabase: Supabase, clientId: number) {
  const [calendars, members, services, team, powers, me] = await Promise.all([
    supabase.from("calendars").select("id, name, color, type, active, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead").eq("client_id", clientId).order("name"),
    supabase.from("calendar_members").select("calendar_id, user_id, priority, id").eq("client_id", clientId).order("priority").order("id"),
    supabase.from("services").select("id, name, duration_min, price_cents, deposit_cents, deposit_percent_bp, active, sort").eq("client_id", clientId).order("sort").order("name"),
    getClientTeam(clientId),
    getClientPowers(clientId),
    getUserId(),
  ]);
  const people = rows(members, "load who takes bookings");
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const all = rows(calendars, "load the calendars").map((c) => ({ ...c, members: people.filter((m) => m.calendar_id === c.id).map((m) => m.user_id) }));
  // staff: the calendars they are on
  const visible = powers.admin ? all : all.filter((c) => c.members.includes(me));
  return { all, visible, services: rows(services, "load the services"), emails, admin: powers.admin, me };
}

// Task R5d-1: a service with a deposit rule and a price (what is due is the database's: the state's cap holds it)
const takesDeposit = (s: { price_cents: number | null; deposit_cents: number | null; deposit_percent_bp: number | null }) =>
  (s.price_cents ?? 0) > 0 && (s.deposit_cents !== null || s.deposit_percent_bp !== null);

function bookable(read: Awaited<ReturnType<typeof readCalendars>>): BookCalendar[] {
  const active = read.services.filter((s) => s.active);
  return read.visible
    .filter((c) => c.active && BOOKABLE.has(c.type) && c.members.length > 0)
    .map((c) => {
      const own = active.find((s) => s.id === c.service_id);
      return {
        id: c.id,
        name: c.name,
        color: c.color,
        type: c.type,
        minNoticeMin: c.min_notice_min,
        maxDaysAhead: c.max_days_ahead,
        lengthMin: own?.duration_min ?? c.duration_min,
        services: c.type === "service_menu" ? active.map((s) => ({ id: s.id, name: s.name, durationMin: s.duration_min, deposit: takesDeposit(s) })) : [],
        deposit: !!own && takesDeposit(own), // Task R5d-1: its booking can ask for a deposit
        members: c.members.map((userId) => ({ userId, email: read.emails.get(userId) || FORMER })),
      };
    });
}

const viewerOf = (read: Awaited<ReturnType<typeof readCalendars>>): Viewer => ({
  admin: read.admin,
  me: read.me,
  calendars: read.all.filter((c) => c.members.includes(read.me)).map((c) => c.id),
});

/** The signed-in member as the contact and deal pages show Mark buttons by (mayChange; fix round 1, EN386 (3)); Task R5d-4: with the
 *  client's statuses, so a status reads as the client says it. */
export async function getAppointmentViewer(clientId: number): Promise<Viewer & { statuses: Statuses }> {
  const supabase = await createServerSupabase();
  const [powers, me, statuses] = await Promise.all([getClientPowers(clientId), getUserId(), getStatuses(clientId)]);
  const mine = rows(await supabase.from("calendar_members").select("calendar_id").eq("client_id", clientId).eq("user_id", me), "load your calendars");
  return { admin: powers.admin, me, calendars: mine.map((m) => m.calendar_id), statuses };
}

/** The calendars the Book dialog offers this member on the client (contact, deal and Conversations pages). */
export async function getBookingCalendars(clientId: number): Promise<BookCalendar[]> {
  return bookable(await readCalendars(await createServerSupabase(), clientId));
}

export type BoardQuery = { view: View; date: string; cal: string[]; who: string[]; status: string; from: string; to: string };

/** Everything the Calendar page draws for `query`, in the client's zone `timeZone`. */
export async function getCalendarBoard(clientId: number, timeZone: string, query: BoardQuery, now: Date) {
  const supabase = await createServerSupabase();
  const [read, prefs, hours, statuses, saved] = await Promise.all([
    readCalendars(supabase, clientId),
    supabase.from("clients").select("calendar_week_start").eq("id", clientId).single(),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId).order("weekday").order("opens"),
    getStatuses(clientId), // Task R5d-4: the client's own statuses and names
    // Task R5d-4: the member's own saved lists (row-level security: each person reads their own)
    query.view === "list" ? supabase.from("appointment_lists").select("id, name, status, calendars, people, days").eq("client_id", clientId).order("name") : null,
  ]);
  const weekStart = row(prefs, "load the calendar preferences")?.calendar_week_start === 1 ? 1 : 0;
  const list = query.view === "list";
  const days = list ? [] : viewDays(query.view, query.date, weekStart);
  const firstDay = list ? query.from : days[0]!;
  const lastDay = list ? query.to : days.at(-1)!;
  const from = wallClockToIso(`${firstDay}T00:00`, timeZone)!;
  const to = wallClockToIso(`${addDays(lastDay, 1)}T00:00`, timeZone)!;

  const visibleIds = read.visible.map((c) => c.id);
  const chosenCalendars = query.cal.length > 0 ? read.visible.filter((c) => query.cal.includes(String(c.id))) : read.visible;
  const noCalendar = read.admin && (query.cal.length === 0 || query.cal.includes("none"));

  let ask = supabase
    .from("appointments")
    .select("id, title, status, custom_status_id, starts_at, ends_at, calendar_id, assigned_user_id, service_id, location_text, notes, cancel_reason, booked_via, created_at, contact_id, opportunity_id, google_sync, google_sync_code, google_event_id, series_id, series_index")
    .eq("client_id", clientId)
    .gte("starts_at", from)
    .lt("starts_at", to)
    .order("starts_at")
    .order("id")
    .limit((list ? LIST_ROWS : ROWS) + 1);
  // the calendars asked for (owners and admins: "No calendar" too); staff with none asked for: their calendars' and their own appointments
  const ids = chosenCalendars.map((c) => c.id);
  const allowed =
    query.cal.length > 0
      ? [ids.length > 0 && `calendar_id.in.(${ids.join(",")})`, noCalendar && "calendar_id.is.null"]
      : read.admin
        ? []
        : [visibleIds.length > 0 && `calendar_id.in.(${visibleIds.join(",")})`, `assigned_user_id.eq.${read.me}`];
  if (query.cal.length > 0 || !read.admin) ask = ask.or(allowed.filter(Boolean).join(",") || "id.eq.0");
  // "-" marks a choice from the chips (none ticked: none shown)
  const whoIds = query.who.filter((w) => w !== "-");
  if (query.who.length > 0) ask = whoIds.length > 0 ? ask.in("assigned_user_id", whoIds) : ask.eq("id", 0);
  if (!list) ask = ask.neq("status", "cancelled"); // the grid shows the time people hold; the list shows every status
  else if (query.status) {
    // Task R5d-4: a system status (with every custom status under it), or one custom status by its key; one the client lacks shows none
    const custom = statuses.custom.find((c) => c.key === query.status);
    ask = (SYSTEM_STATUSES as readonly string[]).includes(query.status) ? ask.eq("status", query.status) : custom ? ask.eq("custom_status_id", custom.id) : ask.eq("id", 0);
  }
  const found = rows(await ask, "load the appointments");
  // fix round 1 (M5): every view says when it stopped at its cap
  const cap = list ? LIST_ROWS : ROWS;
  const more = found.length > cap;
  const appointments = found.slice(0, cap);

  const contactIds = [...new Set(appointments.map((a) => a.contact_id))];
  const dealIds = [...new Set(appointments.flatMap((a) => (a.opportunity_id ? [a.opportunity_id] : [])))];
  // fix round 1 (M5): the ids in chunks, so a read of up to 1,000 stays a short address
  const seriesIds = [...new Set(appointments.flatMap((a) => (a.series_id ? [a.series_id] : [])))];
  const [contacts, deals, pays, series] = await Promise.all([
    Promise.all(chunk(contactIds, ID_CHUNK).map((ids) => supabase.from("contacts").select("id, first_name, last_name, phone, email").eq("client_id", clientId).in("id", ids))),
    Promise.all(chunk(dealIds, ID_CHUNK).map((ids) => supabase.from("opportunities").select("id, name").eq("client_id", clientId).in("id", ids))),
    // Task R5d-1: paid bookings' deposits (Pending payment, Deposit paid, Balance invoiced or paid)
    Promise.all(chunk(appointments.map((a) => a.id), ID_CHUNK).map((ids) =>
      supabase.from("booking_payments").select("appointment_id, state, held, hold_until, deposit_cents, balance_cents, refund_code, balance_invoice_id").eq("client_id", clientId).in("appointment_id", ids))),
    // Task R5d-2: repeating bookings' rules (their words) and whether one stopped adding visits
    Promise.all(chunk(seriesIds, ID_CHUNK).map((ids) =>
      supabase.from("appointment_series").select("id, freq, every, weekdays, month_by, until_on, max_count, anchor_local, shift, first_index, last_index, status, problem").eq("client_id", clientId).in("id", ids))),
  ]);
  const seriesById = new Map(series.flatMap((read) => rows(read, "load the repeating bookings")).map((s) => [s.id, s]));
  // fix 1 (I3): the series that wait on Confirm new bookers (no Tell box: the booker has not confirmed them)
  const held = new Set(seriesIds.length > 0 ? rows(await supabase.rpc("appointment_series_held", { p_ids: seriesIds }), "read the waiting series") : []);
  const payById = new Map(pays.flatMap((read) => rows(read, "load the bookings' deposits")).map((p) => [p.appointment_id, p]));
  const balanceIds = [...payById.values()].flatMap((p) => (p.balance_invoice_id ? [p.balance_invoice_id] : []));
  const balances = await Promise.all(chunk(balanceIds, ID_CHUNK).map((ids) => supabase.from("invoices").select("id, status").eq("client_id", clientId).in("id", ids)));
  const balanceById = new Map(balances.flatMap((read) => rows(read, "load the balance invoices")).map((i) => [i.id, i.status]));
  const contactById = new Map(contacts.flatMap((read) => rows(read, "load the contacts")).map((k) => [k.id, k]));
  const dealById = new Map(deals.flatMap((read) => rows(read, "load the deals")).map((d) => [d.id, d]));
  const calendarById = new Map(read.all.map((c) => [c.id, c]));
  const viewer = viewerOf(read);
  const serviceById = new Map(read.services.map((s) => [s.id, s]));
  const email = (id: string) => read.emails.get(id) || FORMER;

  const board: BoardAppointment[] = appointments.map((a) => {
    const start = localSpot(a.starts_at, timeZone);
    const end = localSpot(a.ends_at, timeZone);
    const k = contactById.get(a.contact_id);
    const cal = a.calendar_id ? calendarById.get(a.calendar_id) : undefined;
    const service = a.service_id ? serviceById.get(a.service_id) : undefined;
    const deal = a.opportunity_id ? dealById.get(a.opportunity_id) : undefined;
    const open = a.status === "booked" || a.status === "confirmed";
    const canChange = mayChange({ calendarId: a.calendar_id, assignedUserId: a.assigned_user_id }, viewer);
    // Task R5c-1 (C193): its person left the account (the team no longer has them); owners and admins reassign a round robin booking ahead,
    // or a flagged one: to someone on its calendar while it is on, else to anyone on the client (appointment_reassign checks they are free)
    const left = !!a.assigned_user_id && !read.emails.has(a.assigned_user_id);
    const ahead = open && Date.parse(a.starts_at) > now.getTime();
    const choices = cal?.active ? cal.members.filter((m) => read.emails.has(m)) : [...read.emails.keys()];
    const reassign = read.admin && ahead && (left || cal?.type === "round_robin")
      ? choices.filter((m) => m !== a.assigned_user_id).map((userId) => ({ userId, email: email(userId) }))
      : null;
    const custom = customOf(statuses, a.custom_status_id);
    return {
      id: a.id,
      title: a.title,
      status: a.status,
      statusName: statusName(statuses, a.status, a.custom_status_id),
      customStatus: custom ? { id: custom.id, name: custom.name, color: custom.color } : null,
      startsAt: a.starts_at,
      endsAt: a.ends_at,
      day: start.day,
      startMin: start.min,
      endMin: end.day === start.day ? Math.max(end.min, start.min + 15) : 1440,
      when: timeRange(a.starts_at, a.ends_at, timeZone),
      minutes: Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000),
      contact: k ? { id: k.id, name: contactName(k), phone: k.phone ? formatPhone(k.phone) : null, email: k.email } : null,
      deal: deal ? { id: deal.id, name: deal.name } : null,
      calendar: cal ? { id: cal.id, name: cal.name, color: cal.color } : null,
      person: a.assigned_user_id ? { userId: a.assigned_user_id, email: email(a.assigned_user_id) } : null,
      service: service ? { id: service.id, name: service.name, price: priceWords(service.price_cents) } : null,
      location: a.location_text,
      notes: a.notes,
      cancelReason: a.cancel_reason,
      booked: bookedWords(a.booked_via, a.created_at, timeZone),
      canChange,
      canMove: moveAllowed({ canChange, open, calendarActive: !!cal?.active, assigned: !!a.assigned_user_id, left }), // m7: Reassign first
      google: googleSyncWords(a, read.admin),
      payment: payOf(payById.get(a.id), balanceById, timeZone),
      series: seriesOf(a.series_id ? seriesById.get(a.series_id) : undefined, held),
      canRepeat: canChange && ahead && !a.series_id && !!cal?.active && !!a.assigned_user_id && !left,
      left,
      reassign,
    };
  });

  // the free times of the shown calendars that take bookings here, for the days shown (none in the list)
  const booking = bookable(read);
  const shown = booking.filter((b) => chosenCalendars.some((c) => c.id === b.id));
  const today = localDate(now, timeZone);
  const slotFrom = new Date(Math.max(Date.parse(from), now.getTime())).toISOString();
  const reads = list || Date.parse(slotFrom) >= Date.parse(to) ? [] : await Promise.all(
    shown.map(async (c) => ({ id: c.id, name: c.name, read: await supabase.rpc("calendar_slots", { p_calendar: c.id, p_from: slotFrom, p_to: to, p_tz: timeZone }) })),
  );
  const slots: FreeSlot[] = [];
  const reasons = new Map<string, { name: string; reason: string }[]>();
  for (const r of reads) {
    for (const s of rows(r.read, "load the free times")) {
      if (s.starts_at && s.member) {
        if (query.who.length > 0 && !query.who.includes(s.member)) continue;
        const spot = localSpot(s.starts_at, timeZone);
        slots.push({ day: spot.day, min: spot.min, startsAt: new Date(s.starts_at).toISOString(), calendarId: r.id, member: s.member });
      } else if (s.reason && s.reason !== "Past") reasons.set(s.day, [...(reasons.get(s.day) ?? []), { name: r.name, reason: s.reason }]);
    }
  }
  const cells: FreeCell[] = freeCells(slots, drawn(board.map((a) => ({ day: a.day, startMin: a.startMin, endMin: a.endMin })))); // as drawn (m2)
  // a day of the month with no free time on any shown calendar says why (the slot engine's reasons), from today on
  const emptyDays: Record<string, string> = {};
  for (const [day, list] of reasons) {
    if (day < today || list.length < shown.length) continue;
    const same = list.every((x) => x.reason === list[0]!.reason);
    emptyDays[day] = same ? list[0]!.reason : list.map((x) => `${x.name}: ${x.reason.toLowerCase()}`).join(". ");
  }

  const peopleIds = [...new Set([...read.visible.flatMap((c) => c.members), ...board.flatMap((a) => (a.person ? [a.person.userId] : []))])];
  return {
    weekStart,
    days,
    from,
    to,
    today,
    appointments: board,
    more,
    cells,
    emptyDays,
    hours: rows(hours, "load the business hours"),
    booking,
    calendars: read.visible.map((c) => ({ id: c.id, name: c.name, color: c.color })),
    noCalendar: read.admin,
    people: peopleIds.map((userId) => ({ userId, email: email(userId) })).sort((a, b) => a.email.localeCompare(b.email)),
    emails: Object.fromEntries(peopleIds.map((id) => [id, email(id)])),
    admin: read.admin,
    dayWords: Object.fromEntries(days.map((d) => [d, dayLong(d)])),
    statuses, // Task R5d-4
    lists: saved ? rows(saved, "load your saved lists").map((l) => ({ id: l.id, name: l.name, status: l.status, cal: l.calendars, who: l.people, days: l.days || LIST_DAYS_DEFAULT })) : [],
  };
}
export type CalendarBoardData = Awaited<ReturnType<typeof getCalendarBoard>>;

// Task R5d-1: a paid booking's words, with its balance invoice's status (one the member cannot read reads as invoiced).
function payOf(p: (Omit<PayRow, "balance_cents"> & { balance_cents: number | null; balance_invoice_id: number | null }) | undefined, balances: Map<number, string>, zone: string) {
  if (!p) return null;
  return bookingPayWords({ ...p, balance_cents: p.balance_cents ?? 0 }, p.balance_invoice_id ? (balances.get(p.balance_invoice_id) ?? "open") : null, zone);
}

// Task R5d-2: a repeating booking's words ("Every 2 weeks on Tuesday at 9:00 AM, until Mar 3, 2027"), and whether it stopped adding visits.
function seriesOf(s: (Omit<SeriesRow, "freq" | "month_by"> & { id: number; freq: string; month_by: string | null; problem: string | null }) | undefined, held: Set<number>) {
  if (!s) return null;
  return { id: s.id, words: savedSeriesWords({ ...s, freq: s.freq as Freq, month_by: s.month_by as MonthBy | null }), problem: s.problem, held: held.has(s.id) };
}
