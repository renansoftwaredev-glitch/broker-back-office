// Task R5b-2 (spec R5b; the approved mockup design/mocks/r5/booking-page.html): the public booking page's words and pure helpers, shared by
// the server page, the browser page and the tests. Nothing here names a tool or AI, and every string passes claimProblems
// (tests/unit/booking/words.test.ts). Times are always the visitor's zone.
import { clock, dayLong, zoneName } from "@/lib/calendars/board";
import { formatPhone } from "@/lib/contacts/phone";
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
  // Task R5b-3: after a booking
  addToCalendar: "Add to calendar",
  changeLabel: "Changes",
  reschedule: "Reschedule",
  cancel: "Cancel booking",
  changeUntil: (hours: number) => (hours === 0 ? "You can reschedule or cancel online until it starts." : `You can reschedule or cancel online until ${hoursWords(hours)} before.`),
  rescheduleUntil: (hours: number) => (hours === 0 ? "You can reschedule online until it starts." : `You can reschedule online until ${hoursWords(hours)} before.`),
  cancelUntil: (hours: number) => (hours === 0 ? "You can cancel online until it starts." : `You can cancel online until ${hoursWords(hours)} before.`),
  newTime: "Pick a new day and time",
  yourBooking: "Your booking now",
  move: (time: string) => `Move my booking to ${time}`,
  moving: "Moving…",
  confirmMove: "Check the new time",
  moved: "Your booking is moved",
  movedHas: (business: string) => `${business} has your new time.`,
  moveFailed: "This change did not go through. Please try again.",
  cancelTitle: "Cancel your booking",
  cancelButton: "Cancel my booking",
  cancelling: "Cancelling…",
  cancelled: "Your booking is cancelled",
  cancelledHas: (business: string) => `${business} knows you will not be coming.`,
  cancelFailed: "This booking was not cancelled. Please try again.",
  pickInstead: "Pick a new time instead",
  cancelInstead: "Cancel instead",
  closed: "This booking can no longer be changed online",
  closedText: "To change or cancel it now, contact the business.",
  // Task R5c-1: the confirmation says who took the booking (never named before); a group's page lists what it books
  withLabel: "With",
  groupPick: "What would you like to book?",
  expired: "This link has expired",
  expiredText: "To change or confirm a booking, contact the business.",
} as const;

/** "24 hours", "1 hour", "2 days" (whole days from 48 hours). */
export function hoursWords(hours: number): string {
  if (hours >= 48 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

// The customer's own calendar apps (Task R5b-3, "Add to calendar"): named because they are the customer's, not a tool this app uses.
export const CALENDAR_APPS = { google: "Google Calendar", file: "Apple, Outlook or another calendar (.ics)" } as const;

/** The change links of a booking's token (the server's, one per appointment). */
export const changePaths = (token: string) => ({ reschedule: `/b/reschedule/${token}`, cancel: `/b/cancel/${token}` });

export type CalendarEvent = { uid: string; sequence: number; startsAt: string; endsAt: string; summary: string; location: string; description: string };

/** fix round 1 (m7): a calendar file's SEQUENCE (RFC 5546), so a moved booking's file (the same UID) replaces the first one: 0 when booked,
 *  then the seconds from 2026-01-01 UTC to the move, which rise with every move and stay inside a 32-bit integer until 2094. */
export const moveSequence = (at = Date.now()) => Math.max(1, Math.floor((at - Date.UTC(2026, 0, 1)) / 1000));

// "20261026T150000Z": a time in UTC, as calendar files and Google's link take it
const utcStamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// RFC 5545 §3.3.11 TEXT: backslash, semicolon, comma and line breaks escaped
const icsEscape = (text: string) => text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// RFC 5545 §3.1: lines of at most 75 octets, longer ones folded with CRLF and one space; a character is never split
function foldLine(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = new TextEncoder().encode(ch).length;
    if (bytes + size > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

/** The booking as a calendar file (.ics, RFC 5545): one event, its times in UTC, the business's name and the place; nothing of anyone but
 *  the booker's own (their address, for a visit at it). */
export function icsText(event: CalendarEvent, now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Booking page//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${event.uid}`, `SEQUENCE:${event.sequence}`, `DTSTAMP:${utcStamp(now.toISOString())}`, `DTSTART:${utcStamp(event.startsAt)}`, `DTEND:${utcStamp(event.endsAt)}`,
    `SUMMARY:${icsEscape(event.summary)}`, `LOCATION:${icsEscape(event.location)}`, `DESCRIPTION:${icsEscape(event.description)}`,
    "END:VEVENT", "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

/** Google Calendar's "add an event" link with the same facts (the customer opens it; nothing is sent from here). */
export function googleCalendarUrl(event: Omit<CalendarEvent, "uid" | "sequence">): string {
  const q = new URLSearchParams({ action: "TEMPLATE", text: event.summary, dates: `${utcStamp(event.startsAt)}/${utcStamp(event.endsAt)}`, details: event.description, location: event.location });
  return `https://calendar.google.com/calendar/render?${q}`;
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** The booking's event: "<service> with <business>", the place, and a line naming the business and its phone. */
export function bookingEvent(b: { uid: string; sequence?: number; startsAt: string; endsAt: string; service: string; business: string; place: string; phone: string | null }): CalendarEvent {
  return {
    uid: b.uid, sequence: b.sequence ?? 0, startsAt: b.startsAt, endsAt: b.endsAt, summary: `${b.service} with ${b.business}`, location: b.place,
    description: `${sentence(`Booked with ${b.business}`)}${b.phone ? ` To change it, call ${formatPhone(b.phone)}.` : ""}`,
  };
}

export type BookingQuestion = { key: string; label: string; type: string; options: string[] };

/** The booking's answer: the same whoever the booker is (unknown, matched or new), only their chosen time and how reminders come. */
// Task R5b-3: `change`, the booking's token for its reschedule and cancel links (null when they could not be made), and `uid`, its event's
// id in a calendar file; a move answers the same with no `reminders`. Fix round 1 (m7): `sequence`, the calendar file's (0 when booked,
// moveSequence when moved).
export type BookAnswer =
// Task R5c-3 (D22): `meeting`, the booking's Google Meet link when Google made it before the answer (null: none, or not yet).
// Task R5d-1: `pay`, the pay page of a booking held as Pending payment (the page goes there next).
  | { ok: true; booked: { startsAt: string; endsAt: string; timeZone: string; reminders: "text" | "email" | null; change: string | null; uid: string; sequence: number; with: string | null; meeting: string | null; pay?: string } }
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

export function placeWords(kind: string, text: string | null, outreach?: { phone: string | null }): string {
  if (outreach && kind === "video") return outreachPlace(meetingLink(text), outreach.phone); // fix round (EN479 M6): a video calendar only
  if (kind === "customer_address") return "At your address";
  if (kind === "phone") return "By phone";
  if (kind === "video") return "Video call";
  return text?.trim() || "In person";
}

/**
 * Ruling EN499: the one rule for "a calendar's fixed meeting link", the database's too (private.meeting_link matches this very pattern, in
 * any case): all whitespace around it trimmed; https in any case; a host of dotted names whose last ends in a letter (never an address the
 * URL parser refuses), no port, no space. Changing it means changing the migration's copy (tests/unit/booking/words.test.ts checks both).
 */
export const MEETING_LINK = "^https://([a-z0-9-]+\\.)+[a-z][a-z0-9-]*([/?#]\\S*)?$";
const MEETING_LINK_RE = new RegExp(MEETING_LINK, "i");

/** The calendar's location when it is one https link (a video meeting's), else null. */
export function meetingLink(text: string | null): string | null {
  const t = text?.trim() ?? "";
  return MEETING_LINK_RE.test(t) ? t : null;
}

/**
 * Task R6d-2 (Ruling EN425): a discovery call booked from prospecting is a video meeting, or the prospect calls us (we never dial them while
 * Florida sales calls are off): "Video call: <link>, or call us at <number>". The calendar's location holds the fixed meeting link.
 */
export function outreachPlace(link: string | null, phone: string | null): string {
  return [link ? `Video call: ${link}` : "Video call", phone ? `or call us at ${formatPhone(phone)}` : null].filter(Boolean).join(", ");
}

/**
 * Task R5c-3 (D22, C245): where a video booking happens, as its messages, the booked step and its calendar file say it: its Google Meet link
 * once Google made one ("Google Meet: <link>"), else the calendar's own meeting link ("Video call: <link>"); a prospecting calendar's says
 * "or call us at <number>" too (EN425), whichever link it has. Null for a booking with neither (its messages leave the line out).
 */
export function videoWords(meeting: string | null, locationText: string | null, outreach: { phone: string | null } | null): string | null {
  const link = meeting ?? meetingLink(locationText);
  if (outreach) return outreachPlace(link, outreach.phone);
  if (meeting) return `Google Meet: ${meeting}`;
  return link ? `Video call: ${link}` : null;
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

// ---------------------------------------------------------------- paid bookings (Task R5d-1, D19)

/** What the booker reads before paying: "$25 due now to hold your time. The other $75 after your visit." */
export function payNowWords(priceCents: number, depositCents: number): string {
  const balance = priceCents - depositCents;
  return balance > 0
    ? `${priceAmount(depositCents)} due now to hold your time. The other ${priceAmount(balance)} after your visit.`
    : `${priceAmount(depositCents)} due now to hold your time (the full price).`;
}

/** The cancel rule, shown before paying; the database keeps it (booking_payment_status: the booker's cancel refunded at least the change
 *  window before; the business's cancel always refunded, EN505 (1); a missed visit keeps it) [A]. */
export const refundRule = (hours: number): string =>
  `${hours === 0 ? "Cancel any time before it starts" : `Cancel at least ${hoursWords(hours)} before`} for a full refund of the deposit. If the business cancels, it is refunded in full. A missed visit keeps it.`;

export type RefundReason = "late" | "cancelled" | "extra";

/** The booker's words when their money went back (by email when they have an address, else by text), through the send gate. M4: "late"
 *  also covers a time that had passed or could not be booked again, so it says only what is true of every late refund. */
export function refundMessage(reason: RefundReason, what: string, when: string, channel: "sms" | "email"): { subject: string; body: string } {
  const subject = "Your refund from {{business.name}}";
  const said = {
    late: `your payment for ${what} on ${when} came after the time was released, so we did not book it again and refunded it in full.`,
    cancelled: `your booking for ${what} on ${when} is cancelled, and we refunded your deposit in full.`,
    extra: `you paid the deposit for ${what} on ${when} twice, so we refunded the second payment in full. Your booking stands.`,
  }[reason];
  if (channel === "sms") return { subject, body: `{{business.name}}: ${said}` };
  const more = reason === "late" ? "\n\nTo book another time, reply to this email or call us." : "";
  return { subject, body: `Hello,\n\n${said.charAt(0).toUpperCase()}${said.slice(1)}${more}\n\n{{business.name}}` };
}

/** The pay page's words (/b/pay/<token>). Nothing here names the provider: its own page does. */
export const PAY_WORDS = {
  pendingTitle: "Pending payment",
  holding: (when: string, until: string) => `We're holding ${when} for you until ${until}. Pay the deposit to confirm your booking.`,
  asked: (business: string) => `${business} asks for a deposit to confirm this booking.`,
  pay: (amount: string) => `Pay ${amount} now`,
  paying: "Opening the payment page…",
  confirming: "Thanks. We're confirming your payment. This page updates by itself.",
  stillConfirming: "Your payment has not reached us yet. If you paid, it can take a few minutes. Reload this page to check.",
  // I3: back from the payment page after the hold ended: the payment may still be on its way, so never "nothing charged" and no Book button
  backTitle: "Checking your payment",
  backText:
    "If you paid, your payment may still be on its way. We will confirm your booking if the time is still free, or refund you in full, and tell you by email. Please do not pay again.",
  backLate: "We have not received a payment yet. If you paid, we will confirm your booking or refund you in full, and tell you by email. Please do not pay again.",
  paidTitle: "You're booked",
  paidText: (business: string) => `${business} has your booking and your deposit. A confirmation is on its way.`,
  balanceAfter: (amount: string) => `The other ${amount} is due after your visit.`,
  expiredTitle: "This time was released",
  expiredText:
    "The deposit did not arrive within 30 minutes, so the time was released. If you paid in the last few minutes, wait for our email: we book the time again if it is still free, or refund you in full.",
  bookAgain: "Book a time",
  voidTitle: "This booking is cancelled",
  voidText: "Nothing more is due. If you paid, it is refunded in full.",
  lateTitle: "Your payment is being refunded",
  lateText: "Your payment arrived after the time was released, so we did not book it again and it is being refunded in full.",
  lateDoneTitle: "Your payment was refunded",
  lateDone: "Your payment arrived after the time was released, so we did not book it again and it was refunded in full.",
  cancelledTitle: "Your booking is cancelled",
  refunding: "Your deposit is being refunded in full.",
  refunded: "Your deposit was refunded in full.",
  kept: "It was cancelled close to the visit, so the deposit is kept.",
  noPay: "Online payment is not available right now. Please call the business.",
  payFailed: "The payment page did not open. Please try again.",
  dueNow: "Due now",
  bookAndPay: "Book and pay the deposit",
  payNext: "Next, you pay the deposit on a secure payment page. Your time is held for 30 minutes.",
  afterVisit: "After your visit",
  cancelRule: "If you cancel",
};

export type PayRow = { state: string; held: boolean; hold_until: string | null; deposit_cents: number; balance_cents: number; refund_code: string | null };

/** The team's words for a paid booking (the Calendar's chip, and the appointment panel's line); `balance` is the balance invoice's status. */
export function bookingPayWords(row: PayRow, balance: string | null, zone: string): { chip: string | null; text: string } {
  const deposit = formatMoney(row.deposit_cents);
  const rest = formatMoney(row.balance_cents);
  switch (row.state) {
    case "pending":
      return { chip: "Pending payment", text: row.held && row.hold_until ? `Pending payment: ${deposit} deposit, held until ${clock(row.hold_until, zone)}` : `Pending payment: ${deposit} deposit asked for` };
    case "paid":
      if (row.balance_cents === 0) return { chip: "Paid", text: `Paid in full: ${deposit}` };
      if (balance === "paid") return { chip: "Balance paid", text: `Deposit paid: ${deposit}. Balance paid: ${rest}` };
      if (balance && balance !== "void") return { chip: "Balance invoiced", text: `Deposit paid: ${deposit}. Balance invoiced: ${rest}` };
      return { chip: "Deposit paid", text: `Deposit paid: ${deposit}. Balance ${rest} after the visit` };
    case "expired":
      return { chip: "Payment not received", text: "Payment not received in time, so the time was released" };
    case "void":
      return { chip: null, text: "Cancelled before the deposit was paid" };
    case "refund_due":
      return row.refund_code
        ? { chip: "Refund failed", text: `The deposit was not refunded. Refund ${deposit} in your payment provider` }
        : { chip: "Refund on its way", text: `Deposit refund on its way: ${deposit}` };
    case "refunded":
      return { chip: "Deposit refunded", text: `Deposit refunded: ${deposit}` };
    default:
      return { chip: "Deposit kept", text: `Deposit kept: ${deposit} (cancelled late)` };
  }
}
