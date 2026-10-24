// Task R5b-2 (spec R5b; the approved mockup design/mocks/r5/booking-page.html): the public booking page's words and pure helpers, shared by
// the server page, the browser page and the tests. Nothing here names a tool or AI, and every string passes claimProblems
// (tests/unit/booking/words.test.ts). Times are always the visitor's zone.
import { clock, dayLong, zoneName } from "@/lib/calendars/board";
import { formatMoney, formatMoneyShort } from "@/lib/money";
import { CONTACT_ZONES, localDate, wallClockToIso, zoneWords } from "@/lib/time";

export const BOOKING_WORDS = {
  pick: "Pick a day and time",
  details: "Your details",
  booked: "You're booked",
  shaded: "Shaded days have open times.",
  noTimes: "No open times this month. Try the next month.",
  noTimesAtAll: "There are no open times right now.",
  timesIn: "Times shown in",
  changeZone: "change",
  zoneLabel: "Time zone",
  showTimes: "Show times",
  change: "Change",
  name: "Full name",
  phone: "Mobile phone",
  email: "Email",
  address: "Address for the visit",
  notes: "Anything we should know?",
  optional: "(optional)",
  consentLegend: "Texts and emails",
  consentOptional: "(neither is needed to book)",
  book: "Book this time",
  booking: "Booking…",
  fine: (business: string) => `${business} uses these details to set up and confirm your booking.`,
  takenTitle: "That time was just taken; here are the next ones.",
  takenNone: "That time was just taken, and there are no other open times soon. Pick another day.",
  unavailable: "This booking page is not available",
  unavailableText: "The link may be old, or the business no longer takes bookings here. Contact the business to book.",
  call: "Call",
  whenLabel: "When",
  whatLabel: "What",
  whereLabel: "Where",
  remindersLabel: "Reminders",
  remindersText: "By text and email",
  remindersEmail: "By email",
  confirmMaybe: "If we send you a link to confirm this booking, use it so your time is kept.",
  bookedHas: (business: string) => `${business} has your booking.`,
  // refusals: none of them says anything about who the booker is
  failed: "This booking did not go through. Please try again.",
  stale: "This page was open too long or too briefly. Check your details and press Book again.",
  tooMany: "Too many tries from this connection. Wait a few minutes, then try again.",
  full: "This page cannot take more bookings today. Please call the business.",
  sensitive: "Leave out card, bank and Social Security numbers, then press Book again.",
  checkFields: "Check the highlighted fields.",
} as const;

export type BookingQuestion = { key: string; label: string; type: string; options: string[] };

/** The booking's answer: the same whoever the booker is (unknown, matched or new), only their chosen time and how reminders come. */
export type BookAnswer =
  | { ok: true; booked: { startsAt: string; endsAt: string; timeZone: string; reminders: "text" | "email" } }
  | { ok: false; error: string; fieldErrors?: Record<string, string>; taken?: string[]; gone?: boolean };

// ---------------------------------------------------------------- consent (D15): two separate boxes, never ticked for the visitor

export type ConsentWords = { reminders: { title: string; detail: string }; offers: { title: string; detail: string }; note: string };

/** The two boxes' words. A status-only client (funding, credit repair: texts carry status only) asks for offers by email alone. */
export function consentWords(business: string, statusOnly: boolean): ConsentWords {
  return {
    reminders: {
      title: "Text me about this appointment",
      detail: "A confirmation, reminders and any changes to this appointment. Message and data rates may apply. Reply STOP to stop.",
    },
    offers: statusOnly
      ? { title: "Email me news and updates", detail: `From ${business}, by email. Unsubscribe at any time.` }
      : { title: "Send me offers and news", detail: `From ${business}, by text and email. Reply STOP or unsubscribe at any time.` },
    note: "If you leave the first box empty, your reminders come by email.",
  };
}

/** The exact words a box shows, as its sha256 is taken (title, then its detail). */
export const consentText = (box: { title: string; detail: string }) => `${box.title}\n${box.detail}`;

// ---------------------------------------------------------------- the service

/** "$89", "$89.50", "$1,089" or "Free"; null for a service with no price. */
export function priceAmount(cents: number | null): string | null {
  if (cents === null) return null;
  if (cents === 0) return "Free";
  return cents % 100 === 0 ? formatMoneyShort(cents) : formatMoney(cents);
}

export const priceWords = (cents: number | null): string | null => (cents === null || cents === 0 ? priceAmount(cents) : `${priceAmount(cents)}, nothing to pay now`);

export function placeWords(kind: string, text: string | null): string {
  if (kind === "customer_address") return "At your address";
  if (kind === "phone") return "By phone";
  if (kind === "video") return "Video call";
  return text?.trim() || "In person";
}

export const minutesWords = (n: number) => (n % 60 === 0 && n >= 60 ? `${n / 60} hour${n === 60 ? "" : "s"}` : `${n} minutes`);

// ---------------------------------------------------------------- the visitor's zone

/** The zones the page offers: the canonical Area/Location names (as a contact's), labelled "Chicago (Central)". */
export const ZONES: readonly string[] = CONTACT_ZONES;
export const isZone = (value: unknown): value is string => typeof value === "string" && (ZONES.includes(value) || value === "UTC");
export const zoneLabel = (zone: string) => zoneWords(zone);
/** "Central Time" */
export const zoneTitle = (zone: string) => zoneName(zone, "longGeneric");

// ---------------------------------------------------------------- the month

export const isMonth = (value: unknown): value is string => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** The month after (or before) "YYYY-MM". */
export function stepMonth(month: string, dir: 1 | -1): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + dir, 1));
  return d.toISOString().slice(0, 7);
}

/** The month's first instant and the next month's, in `zone`. */
export function monthSpan(month: string, zone: string): { from: string; to: string } {
  return { from: wallClockToIso(`${month}-01T00:00`, zone)!, to: wallClockToIso(`${stepMonth(month, 1)}-01T00:00`, zone)! };
}

/** The month as whole weeks from Sunday: each cell a "YYYY-MM-DD" of the month, or null before its first day and after its last. */
export function monthWeeks(month: string): (string | null)[][] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array<null>(first.getUTCDay()).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

export const MONTH_TITLE = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));

/** Today in the visitor's zone, "YYYY-MM-DD". */
export const todayIn = (zone: string, now = new Date()) => localDate(now, zone);

// ---------------------------------------------------------------- the times

export type TimeGroup = { label: "Morning" | "Afternoon" | "Evening"; starts: string[] };

/** A day's start times in the visitor's zone, as Morning (before noon), Afternoon (to 5 PM) and Evening. */
export function groupTimes(starts: string[], zone: string): TimeGroup[] {
  const hourOf = (iso: string) => Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date(iso)));
  const groups: TimeGroup[] = [
    { label: "Morning", starts: [] },
    { label: "Afternoon", starts: [] },
    { label: "Evening", starts: [] },
  ];
  for (const start of [...starts].sort()) groups[hourOf(start) < 12 ? 0 : hourOf(start) < 17 ? 1 : 2]!.starts.push(start);
  return groups.filter((g) => g.starts.length > 0);
}

/** "Friday, October 23 at 11:00 AM" */
export const whenWords = (iso: string, zone: string) => `${dayLong(localDate(new Date(iso), zone))} at ${clock(iso, zone)}`;

/** "11:00 AM – 12:00 PM" */
export const spanTimes = (startIso: string, endIso: string, zone: string) => `${clock(startIso, zone)} – ${clock(endIso, zone)}`;

/** A day cell's name for a screen reader: "Friday, October 23, open", "…, fully booked". */
export function dayName(day: string, state: { open: boolean; today: boolean; selected: boolean; reason?: string }): string {
  const parts = [dayLong(day)];
  if (state.today) parts.unshift("Today");
  parts.push(state.selected ? "selected" : state.open ? "open" : (state.reason ?? "no open times").toLowerCase());
  return parts.join(", ");
}
