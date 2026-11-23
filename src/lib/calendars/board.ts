// The Calendar page (Task R5a-3; spec R5a; the approved mockup design/mocks/r5/calendar-week.html): the days each view shows, the range and
// times in words, overlapping blocks side by side, the half-hour cells a free time books from, the business's closed hours, and the words
// of the page and of "Book anyway" (EN373). Pure, so the server page and the client board share it; every string passes claimProblems
// (tests/unit/calendars/board.test.ts).
import { addDays, isoToWallClock } from "@/lib/time";
import { durationWords, swatchOf } from "./words";

export type View = "day" | "week" | "month" | "list";
export const VIEWS: { key: View; words: string }[] = [
  { key: "day", words: "Day" },
  { key: "week", words: "Week" },
  { key: "month", words: "Month" },
  { key: "list", words: "List" },
];
export const isView = (value: string): value is View => VIEWS.some((v) => v.key === value);

export const BOARD_WORDS = {
  title: "Calendar",
  settings: "Calendar settings",
  book: "Book appointment",
  today: "Today",
  gridHint: "Arrow keys move between times and days. Enter opens an appointment or books a free time.",
  monthHint: "Arrow keys move between days. Enter opens the day.",
  legendUp: "Coming up",
  legendDone: "Done",
  legendNoShow: "No-show",
  legendClosed: "Closed (business hours)",
  legendColor: "Colour shows the calendar",
  closed: "Closed",
  noneDay: "No appointments",
  noneRange: "No appointments in these dates.",
  noCalendar: "Not on a calendar", // UI-1 (EN858): the filter's choice and an appointment's calendar cell
  everyone: "Everyone",
  allCalendars: "All calendars",
  earlierWeek: "Earlier this week",
  earlierMonth: "Earlier this month",
  back: "Back to the calendar",
  close: "Close this appointment",
  notesHint: "Only your team sees notes.",
  noCalendars: "You are not on any calendar of this business yet. An owner or admin adds people in Settings, Calendars.",
  roundRobinSoon: "Class calendars take bookings here soon.",
  // Task R5c-1: round robin, and C193 (an appointment whose person left the account keeps them, flagged, with Reassign)
  roundRobinNext: "The next free person in line takes it.",
  left: "Assigned to someone who left this account",
  reassign: "Reassign",
  reassignTo: "Give it to",
  reassignNone: "Nobody else is on this calendar yet. Add people in Settings, Calendars.",
  // fix round 1 (m1): past the calendar's rules for that person, with a reason (as Book anyway, EN373)
  reassignAnyway: "Assign anyway",
  reassignReason: "Reason (needed to assign it anyway)",
  reassignOther: "Choose someone else",
  record: "Record a past visit", // fix round 1 (EN386 (1))
} as const;

// The system statuses' usual names; a client's own names and statuses are its Statuses (Task R5d-4, src/lib/calendars/statuses.ts)
export const STATUS_WORDS: Record<string, string> = { booked: "Booked", confirmed: "Confirmed", completed: "Completed", no_show: "No-show", cancelled: "Cancelled" };

const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const weekday = (date: string) => utc(date).getUTCDay();
const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
const LONG = /* @__PURE__ */ fmt({ weekday: "long", month: "long", day: "numeric" });
const SHORT = /* @__PURE__ */ fmt({ weekday: "short", month: "short", day: "numeric" });
const MD = /* @__PURE__ */ fmt({ month: "short", day: "numeric" });
const MONTH = /* @__PURE__ */ fmt({ month: "long", year: "numeric" });

/** "Thursday, October 22" */
export const dayLong = (date: string) => LONG.format(utc(date));
/** "Thu, Oct 22" */
export const dayShort = (date: string) => SHORT.format(utc(date));

/** The days `view` shows around `date` (YYYY-MM-DD): the day; the week from `weekStart` (0 Sunday, 1 Monday); the month in whole weeks. */
export function viewDays(view: View, date: string, weekStart: number): string[] {
  if (view === "day") return [date];
  const back = (d: string) => (weekday(d) - weekStart + 7) % 7;
  if (view === "week" || view === "list") return Array.from({ length: 7 }, (_, i) => addDays(date, i - back(date)));
  const first = `${date.slice(0, 8)}01`;
  const next = stepDate("month", date, 1);
  const start = addDays(first, -back(first));
  const weeks = Math.ceil((back(first) + (utc(next).getTime() - utc(first).getTime()) / 86_400_000) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}

/** The date a step back or forward goes to: a day, a week, or the first of the month before or after. */
export function stepDate(view: View, date: string, dir: 1 | -1): string {
  if (view === "day") return addDays(date, dir);
  if (view !== "month") return addDays(date, 7 * dir);
  const d = utc(date);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1)).toISOString().slice(0, 10);
}

/** Two dates as the mockup writes a range: "Oct 18 – 24, 2026", "Sep 27 – Oct 3, 2026", "Dec 27, 2026 – Jan 2, 2027". */
export function spanWords(from: string, to: string): string {
  const [y1, y2] = [from.slice(0, 4), to.slice(0, 4)];
  if (y1 !== y2) return `${MD.format(utc(from))}, ${y1} – ${MD.format(utc(to))}, ${y2}`;
  if (from.slice(5, 7) === to.slice(5, 7)) return `${MD.format(utc(from))} – ${Number(to.slice(8))}, ${y2}`;
  return `${MD.format(utc(from))} – ${MD.format(utc(to))}, ${y2}`;
}

export function rangeTitle(view: View, days: string[], date: string): string {
  if (view === "day") return `${dayLong(date)}, ${date.slice(0, 4)}`;
  if (view === "month") return MONTH.format(utc(date));
  return spanWords(days[0]!, days.at(-1)!);
}

/** An instant as the client's local day and its minute of that day. */
export function localSpot(iso: string, timeZone: string): { day: string; min: number } {
  const wall = isoToWallClock(iso, timeZone);
  return { day: wall.slice(0, 10), min: Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16)) };
}

const CLOCK = (timeZone: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone });
/** A zone's own name: "Central Time" (longGeneric), "CT" (shortGeneric); the zone's id when Intl has none. */
export const zoneName = (timeZone: string, style: "longGeneric" | "shortGeneric") =>
  new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: style }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? timeZone;

/** "8:00 AM" (a plain space before AM: some ICU versions put a narrow no-break space there, and server and browser must agree) */
export const clock = (iso: string, timeZone: string) => CLOCK(timeZone).format(new Date(iso)).replaceAll(String.fromCharCode(0x202f), " ");
/** "8:00 to 9:00 AM", or "11:30 AM to 12:15 PM" across noon. */
export function timeRange(startIso: string, endIso: string, timeZone: string): string {
  const [a, b] = [clock(startIso, timeZone), clock(endIso, timeZone)];
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} to ${b}` : `${a} to ${b}`;
}

/** Blocks of one day side by side where they overlap: each one's lane and how many lanes its cluster has. In start order. */
export function lanes<T extends { startMin: number; endMin: number }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out: (T & { lane: number; lanes: number })[] = [];
  let cluster: (T & { lane: number; lanes: number })[] = [];
  let ends: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const placed of cluster) placed.lanes = ends.length;
    cluster = [];
    ends = [];
  };
  for (const item of sorted) {
    if (item.startMin >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    let lane = ends.findIndex((end) => end <= item.startMin);
    if (lane < 0) lane = ends.push(item.endMin) - 1;
    else ends[lane] = item.endMin;
    const placed = { ...item, lane, lanes: 0 };
    cluster.push(placed);
    out.push(placed);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  flush();
  return out;
}

// A block is drawn at least 24 px tall, plus the 2 px between blocks: 33 minutes at 48 px an hour (fix round 1, M4).
const MIN_DRAWN_MIN = 33;
/** Blocks with the end they are drawn to (a short one is drawn past its end), so overlaps and free times go by what is on screen
 *  (fix round 2, m2: no block under another, no free time over a short block). */
export const drawn = <T extends { startMin: number; endMin: number }>(blocks: T[]): T[] =>
  blocks.map((b) => ({ ...b, endMin: Math.max(b.endMin, b.startMin + MIN_DRAWN_MIN) }));

export type FreeSlot = { day: string; min: number; startsAt: string; calendarId: number; member: string };
export type FreeCell = { day: string; min: number; startsAt: string; options: { calendarId: number; member: string }[] };
const CELL = 30; // minutes: a free time's cell is half an hour tall (24 px at 48 px an hour: the WCAG 2.2 target size)

/**
 * The cells a free time books from: one per half hour that holds a free start (its earliest), with every calendar and person free at that
 * start, and none where an appointment shown that day overlaps the cell (that time still books from the Book dialog).
 */
export function freeCells(slots: FreeSlot[], blocks: { day: string; startMin: number; endMin: number }[]): FreeCell[] {
  const cells = new Map<string, FreeCell>();
  for (const s of [...slots].sort((a, b) => a.day.localeCompare(b.day) || a.min - b.min)) {
    const min = Math.floor(s.min / CELL) * CELL;
    if (blocks.some((b) => b.day === s.day && b.startMin < min + CELL && b.endMin > min)) continue;
    const key = `${s.day} ${min}`;
    const cell = cells.get(key) ?? cells.set(key, { day: s.day, min, startsAt: s.startsAt, options: [] }).get(key)!;
    if (cell.startsAt === s.startsAt && !cell.options.some((o) => o.calendarId === s.calendarId && o.member === s.member))
      cell.options.push({ calendarId: s.calendarId, member: s.member });
  }
  return [...cells.values()];
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** The business's closed hours of a weekday between `start` and `end` (minutes), or the whole span when it does not open that day. None
 *  when the business has set no hours at all. */
export function offHours(hours: { weekday: number; opens: string; closes: string }[], day: number, start: number, end: number) {
  if (hours.length === 0) return { closed: false, blocks: [] as { from: number; to: number }[] };
  const open = hours.filter((h) => h.weekday === day).map((h) => ({ from: minutes(h.opens), to: minutes(h.closes) })).sort((a, b) => a.from - b.from);
  if (open.length === 0) return { closed: true, blocks: [{ from: start, to: end }] };
  const blocks: { from: number; to: number }[] = [];
  let at = start;
  for (const o of open) {
    if (o.from > at) blocks.push({ from: at, to: Math.min(o.from, end) });
    at = Math.max(at, o.to);
  }
  if (at < end) blocks.push({ from: at, to: end });
  return { closed: false, blocks: blocks.filter((b) => b.to > b.from) };
}

/** "Book anyway?" naming why the calendar does not offer the time (EN373), with the calendar's own notice and window. */
export function anywayQuestion(code: string, cal: { name: string; minNoticeMin: number; maxDaysAhead: number }, business: string): string {
  const why: Record<string, string> = {
    BK014: `That time is outside ${cal.name}'s booking hours.`,
    BK015: `${business} is closed that day.`,
    BK016: `That is sooner than ${cal.name}'s ${durationWords(cal.minNoticeMin)} of notice.`,
    BK017: `That is more than ${cal.maxDaysAhead} days ahead, further than ${cal.name} takes bookings.`,
    BK018: `${cal.name} is fully booked that day.`,
  };
  return `${why[code] ?? "The calendar does not offer that time."} Book anyway?`;
}

/** Task R5c-1 fix round 1 (m1): "Assign anyway?" naming the calendar's rule the person is outside of (a reassign waives the notice and the
 *  booking window; the person's hours, a closed day and their daily max stay). */
export function reassignQuestion(code: string, person: string, business: string): string {
  const why: Record<string, string> = {
    BK014: `That time is outside ${person}'s hours on this calendar.`,
    BK015: `${business} is closed that day.`,
    BK018: `${person} already has their most bookings that day.`,
  };
  return `${why[code] ?? "That time is outside what the calendar offers."} Assign anyway?`;
}

const VIA: Record<string, string> = {
  staff: "Booked by the team",
  booking_page: "Booked on the booking page",
  ai: "Booked in a conversation",
  google: "From Google Calendar",
  microsoft: "From Outlook",
  calendly: "From Calendly",
  calcom: "From Cal.com",
};
/** How and when it was booked: "Booked by the team on Tue, Oct 20." */
export function bookedWords(via: string, createdAt: string, timeZone: string): string {
  const day = dayShort(localSpot(createdAt, timeZone).day);
  const words = VIA[via] ?? "Booked";
  return words.startsWith("From") ? `${words}, ${day}.` : `${words} on ${day}.`;
}

// ---------------------------------------------------------------- what the server hands the board and the Book dialog

/** A calendar the signed-in member may book on (owners and admins: every one that is on; staff: theirs). Round robin and class wait for R5c. */
export type BookCalendar = {
  id: number;
  name: string;
  color: string;
  type: string;
  minNoticeMin: number;
  maxDaysAhead: number;
  lengthMin: number;
  services: { id: number; name: string; durationMin: number; deposit?: boolean }[]; // a service menu's (each its own length); none: the calendar's length
  deposit?: boolean; // Task R5d-1: its own service takes a deposit (a service menu's: each service says)
  members: { userId: string; email: string }[]; // by priority
};

export type BoardAppointment = {
  id: number;
  title: string;
  status: string;
  statusName: string; // Task R5d-4: how its status reads (its custom status, else the client's name for the system one)
  customStatus: { id: number; name: string; color: string } | null; // Task R5d-4: the client's own status it shows
  startsAt: string;
  endsAt: string;
  day: string; // the client's local day of its start
  startMin: number;
  endMin: number; // clipped to the end of its day
  when: string; // "8:00 to 9:00 AM"
  minutes: number;
  contact: { id: number; name: string; phone: string | null; email: string | null } | null;
  deal: { id: number; name: string } | null;
  calendar: { id: number; name: string; color: string } | null;
  person: { userId: string; email: string } | null;
  service: { id: number; name: string; price: string } | null;
  location: string | null;
  notes: string | null;
  cancelReason: string | null;
  booked: string; // bookedWords
  canChange: boolean; // the member may change it (staff: their own calendars', EN pattern; the database checks again)
  canMove: boolean; // booked or confirmed, on a calendar with its person: moves to that person's free times
  google: string | null; // Task R5b-4: googleSyncWords ("Added to Google Calendar"), null while write-back is off for it
  payment?: { chip: string | null; text: string } | null; // Task R5d-1: a paid booking's deposit (bookingPayWords), null for any other
  // Task R5d-2: its repeating booking's words, why it stopped adding visits (a code), and whether it waits on Confirm new bookers (fix 1, I3)
  series?: { id: number; words: string; problem: string | null; held: boolean } | null;
  canRepeat?: boolean; // Task R5d-2: a single visit ahead the member may change, on a calendar with its person: "Repeats every..."
  left: boolean; // Task R5c-1 (C193): its person no longer reaches the client (the team does not have them)
  reassign: { userId: string; email: string }[] | null; // owners and admins: who it may go to (a round robin one, or a flagged one ahead); else null
};

// ---------------------------------------------------------------- names, counts and reads (fix round 1: M2, M5)

/** What an appointment's card says beside its time (UI-1, EN858): the service booked, else its title when the card leads with the contact;
 *  never the person's email. */
export const cardDetail = (a: Pick<BoardAppointment, "title" | "contact" | "service">): string | null => a.service?.name ?? (a.contact ? a.title : null);

type Named = Pick<BoardAppointment, "title" | "statusName" | "day" | "when" | "startsAt" | "contact" | "calendar" | "person" | "payment"> &
  Partial<Pick<BoardAppointment, "service">> & { left?: boolean };
/** An appointment's full name for assistive tech, starting with the name the block shows (WCAG 2.5.3), then the service it shows (UI-1);
 *  Task R5c-1: flagged when its person left. */
export const appointmentName = (a: Named) => {
  const detail = cardDetail({ ...a, service: a.service ?? null });
  return [
    a.contact?.name ?? a.title, detail === a.calendar?.name ? null : detail, a.calendar?.name ?? BOARD_WORDS.noCalendar, `${dayLong(a.day)}, ${a.when}`,
    a.person && (a.left ? BOARD_WORDS.left.toLowerCase() : `with ${a.person.email}`), a.statusName.toLowerCase(),
    a.payment?.chip?.toLowerCase(), // Task R5d-1: "pending payment", "deposit paid"
  ]
    .filter(Boolean)
    .join(", ");
};
/** The phone agenda's row shows its time first, so its name does too. */
export const agendaName = (a: Named, timeZone: string) => `${clock(a.startsAt, timeZone)}, ${appointmentName(a)}`;

export type Who = { calendars: Map<number, string>; emails: Map<string, string> };
/** What a free time shows: "Book 2:00 PM". */
export const freeLabel = (cell: FreeCell, timeZone: string) => `Book ${clock(cell.startsAt, timeZone)}`;
/** Its full name, starting with what it shows: "Book 2:00 PM, Friday, October 23: Install estimate with dana@…". */
export const freeName = (cell: FreeCell, timeZone: string, who: Who) =>
  `${freeLabel(cell, timeZone)}, ${dayLong(cell.day)}: ${cell.options.map((o) => `${who.calendars.get(o.calendarId) ?? ""} with ${who.emails.get(o.member) ?? ""}`).join(", ")}`;

/** A list in pieces of `size` (an `in (…)` read of many ids stays a short address). */
export const chunk = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The count beside the range, or, when the view's read stopped at its cap, that it did and how to see the rest. */
export function countWords(view: View, n: number, noShows: number, more: boolean): string {
  if (more) return `The first ${n.toLocaleString("en-US")} appointments: narrow the ${view === "list" ? "dates" : "calendars or people"} to see the rest`;
  const words = n === 1 ? "1 appointment" : `${n.toLocaleString("en-US")} appointments`;
  return noShows ? `${words} · ${noShows === 1 ? "1 no-show" : `${noShows} no-shows`}` : words;
}

/** The calendars Move offers, fixed when Move opens (fix round 1, M8): the member's bookable ones when the appointment's calendar is among
 *  them; else (round robin or class, before R5c) that calendar alone, with the appointment's person, to move to their free times. */
export function moveCalendars(
  booking: BookCalendar[],
  a: { calendar: { id: number; name: string; color: string }; person: { userId: string; email: string }; minutes: number },
): BookCalendar[] {
  if (booking.some((c) => c.id === a.calendar.id)) return booking;
  return [{ id: a.calendar.id, name: a.calendar.name, color: a.calendar.color, type: "personal", minNoticeMin: 0, maxDaysAhead: 365, lengthMin: a.minutes, services: [], members: [a.person] }];
}

/** Task R5c-1 fix round 1 (m10): a free cell opens Book with its calendar and time, and with its person when the cell shows one person of that
 *  calendar (a round robin calendar then books that person; a cell several people share lets the calendar's order choose). */
export function cellPreset(cell: FreeCell): { calendarId: number; startsAt: string; member?: string } {
  const calendarId = cell.options[0]!.calendarId;
  const people = cell.options.filter((o) => o.calendarId === calendarId);
  return people.length === 1 ? { calendarId, startsAt: cell.startsAt, member: people[0]!.member } : { calendarId, startsAt: cell.startsAt };
}
/** Who a booking from the Book dialog names: the time's own person; for a round robin calendar nobody (its order chooses), unless the time
 *  is the free cell's it was opened from, whose person is pinned (m10). Another time: nobody. */
export function memberFor(cal: { id: number; type: string }, chosen: string, slotMember: string | null, preset?: { calendarId?: number; startsAt?: string; member?: string }): string | null {
  if (chosen === "other") return null;
  if (cal.type !== "round_robin") return slotMember;
  return preset?.member && preset.calendarId === cal.id && preset.startsAt === chosen ? preset.member : null;
}
/** Move: booked or confirmed, on a calendar that is on, with its person still on the client (m7: a booking whose person left offers
 *  Reassign first; appointment_move would refuse it, BK007). */
export const moveAllowed = (a: { canChange: boolean; open: boolean; calendarActive: boolean; assigned: boolean; left: boolean }): boolean =>
  a.canChange && a.open && a.calendarActive && a.assigned && !a.left;

// ---------------------------------------------------------------- who may change an appointment

/** The signed-in member as appointment_may_change sees them: an owner or admin of the client, their user id, the calendars they are on. */
export type Viewer = { admin: boolean; me: string; calendars: number[] };
/**
 * Whether the viewer may change an appointment (status, notes, move, cancel): the database's private.appointment_may_change, the one rule
 * the Calendar's panel and the contact and deal pages' Mark buttons show by (fix round 1, EN386 (3)); the database refuses anyone else
 * (BK022). Owners and admins, its person, someone on its calendar, or anyone for one with no calendar and no person.
 */
export const mayChange = (a: { calendarId: number | null; assignedUserId: string | null }, v: Viewer): boolean =>
  v.admin || a.assignedUserId === v.me || (a.calendarId === null && a.assignedUserId === null) || (a.calendarId !== null && v.calendars.includes(a.calendarId));

// ---------------------------------------------------------------- the page's address

export type BoardParams = { view: View; date: string; cal: string[]; who: string[]; status?: string; from?: string; to?: string };
/** The Calendar page's address for these choices (the filters ride along between views and weeks). */
export function boardHref(base: string, p: BoardParams): string {
  const q = new URLSearchParams();
  q.set("view", p.view);
  if (p.view !== "list") q.set("date", p.date);
  for (const c of p.cal) q.append("cal", c);
  for (const w of p.who) q.append("who", w);
  if (p.view === "list") for (const key of ["status", "from", "to"] as const) if (p[key]) q.set(key, p[key]!);
  return `${base}?${q}`;
}

/** The hours a day or week grid shows: 7 AM to 7 PM, wider when an appointment, a free time or the business's hours fall outside. */
export function gridHours(blocks: { startMin: number; endMin: number }[], cells: { min: number }[], hours: { opens: string; closes: string }[]) {
  const starts = [7 * 60, ...blocks.map((b) => b.startMin), ...cells.map((c) => c.min), ...hours.map((h) => minutes(h.opens))];
  const ends = [19 * 60, ...blocks.map((b) => b.endMin), ...cells.map((c) => c.min + CELL), ...hours.map((h) => minutes(h.closes))];
  return { start: Math.floor(Math.min(...starts) / 60), end: Math.min(24, Math.ceil(Math.max(...ends) / 60)) };
}

/** "Terrence S." for a block too narrow for the whole name. */
export const shortName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/);
  return rest.length > 0 && !name.includes("@") ? `${first} ${rest.at(-1)![0]}.` : name;
};

/** A calendar's soft fill, hairline and ink, mixed from its swatch with the theme's card and text colours (so both themes read; the ink on the
 *  fill is about 7:1 in the light theme). `done`: a finished one keeps the card's fill. */
export function tint(color: string, done = false): Record<string, string> {
  return {
    "--c-sw": swatchOf(color),
    background: done ? "var(--card)" : "color-mix(in oklch, var(--c-sw) 12%, var(--card))",
    borderColor: "color-mix(in oklch, var(--c-sw) 45%, var(--card))",
    color: "color-mix(in oklch, var(--c-sw) 55%, var(--foreground))",
  };
}
