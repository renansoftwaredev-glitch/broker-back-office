// Settings → Calendars and My availability (Task R5a-2; Rulings EN359, EN368, EN372): the words the screens show, in one place, and the
// small helpers that put a calendar, a week of hours, a price and a special date into words. Every string passes claimProblems
// (tests/unit/calendars/words.test.ts); the screens' own sentences are checked again on the rendered pages (e2e).
import { bookingDepositCents, capWords } from "@/lib/payments/deposit-caps";

export type CalendarType = "personal" | "round_robin" | "class" | "service_menu";
export type LocationKind = "in_person" | "customer_address" | "phone" | "video";
export type CalendarColor = "blue" | "violet" | "green" | "amber" | "rose" | "teal" | "slate";

export const CALENDAR_WORDS = {
  newCalendar: "New calendar",
  search: "Search calendars",
  none: "No calendars yet. A calendar is how customers book time: one person's, a team's, a class or a menu of services.",
  noMatch: "No calendars match. Clear the search or the filters.",
  // Task R5b-2: personal calendars have their booking page (/b/<client>/<calendar>); round robin, class and service menu wait for R5c
  bookingSoon: "Booking page coming soon",
  linkCopied: "booking link copied.",
  copyFailed: "Could not copy. Copy the link under its name instead.",
  // Task R5b-3: the embed code, one-time links, the customer's changes and the default booking page
  embedCopied: "embed code copied. Paste it into a page of the business's website.",
  onceCopied: "one-time link copied. It books one time within 7 days.",
  onceLink: "Copy one-time link",
  changes: "Changes by the customer",
  allowReschedule: "Customers can reschedule online",
  // fix round 1 (R1, EN408): what is true; Task C200: the Appointment reminders confirmation and 3-day reminder emails carry the links too;
  // its fix round 1 (M4): each only while that change is open, and the 3-day one only when it goes by email
  allowRescheduleHint: "After booking, the customer's confirmation page links to a page with this calendar's open times. The Appointment reminders emails (the confirmation, and the 3-day reminder when it goes by email) carry the link only while the booking can still be rescheduled online. Add the Reschedule link to another workflow's message to send it there too.",
  allowCancel: "Customers can cancel online",
  allowCancelHint: "After booking, the customer's confirmation page links to a page to cancel it; the person on the booking is told, and its reminders stop. The Appointment reminders emails (the confirmation, and the 3-day reminder when it goes by email) carry the link only while the booking can still be cancelled online. Add the Cancel link to another workflow's message to send it there too.",
  changeHours: "Online changes allowed until",
  changeUntilStart: "It starts",
  changeMessage: "Message when it is too late to change online (optional)",
  changeMessageHint: "Shown with the business's Call button. Left empty: \"To change or cancel it now, contact the business.\"",
  defaultPage: "Default booking page",
  // fix round 1 (m5, EN410): a booking link saved in Settings, Connections stays until a calendar is picked
  defaultPageHint: "Where the booking link in messages and workflows points. A link saved in Settings, Connections stays until you pick a calendar here. A calendar that is off or has nobody on it is skipped.",
  defaultSaved: "Your saved link",
  defaultFirst: "The first calendar that takes bookings",
  pageSettings: "The booking page",
  searchListed: "Let search engines list this page",
  searchListedHint: "Off: search engines are asked to leave this booking page out.",
  // Task R5d-2: repeating bookings on the page (off by default [A])
  repeatBooking: "Let bookers repeat a visit",
  repeatBookingHint: "The page offers to book the same time every week, every 2 or 4 weeks, or every month, 2 to 12 visits. A taken time is left out, and each visit has its own reminders. Never for a service with a deposit.",
  confirmNewBookers: "Confirm new bookers",
  confirmNewBookersHint: "Someone booking for the first time gets a link to confirm, by email, or by text when they agree to texts. Their confirmation and reminders go once they use it.",
  startedLeads: "Save people who start a booking as leads",
  startedLeadsHint: "When someone types their phone or email and leaves without booking, they become a contact marked \"Started a booking\" with a follow-up task. Nothing is sent to them.",
  questions: "Questions the booking page asks",
  questionsHint: "Up to 5 of this business's contact fields. Answers are optional and go into the booking's notes.",
  noFields: "This business has no contact fields to ask about.",
  // R5c-2: class booking (round robin books since R5c-1)
  typeSoon: "Booking for this type opens soon",
  // Task R5c-1: round robin
  rrMode: "Who gets each booking",
  priority: "Priority",
  dailyMax: "Most a day",
  dailyMaxHint: "Leave empty for the calendar's own limit.",
  rrPage: "The booking page never names who will take a booking; the confirmation says who.",
  // Task R5c-1 (D7): groups, one link for several calendars
  groupsIntro: "One link where customers pick a calendar first: a service, a person or a team. Then they book it as on its own page.",
  newGroup: "New group",
  noGroups: "No groups yet. A group puts several calendars behind one link.",
  groupCalendars: "Calendars in this group",
  groupCalendarsHint: "Customers see the ones that take bookings. A calendar is in one group at most; ticking it here moves it from another.",
  groupOff: "Off: its link shows that the page is not available.",
  groupEmpty: "No calendar of this group takes bookings yet, so its link shows that the page is not available.",
  groupDeleteBody: "Its link stops working. Its calendars stay, with their own links.",
  // carry from R5a-1: a calendar no one takes bookings on shows no times
  noPeople: "Add people so customers can book this calendar",
  addPeople: "Add people",
  off: "Off: it shows no times and takes no bookings. Its appointments stay.",
  deleteBody: "Its settings and its people go. Booked appointments stay with their contacts and keep their times.",
  staffOnly: "Only owners and admins manage calendars, services and the business's hours.",
  step1: "What kind of calendar is it?",
  step2: "The details",
  step3: "People and hours",
  step4: "Booking rules",
  nextHint: "Next: the details, the hours it is open, and the booking rules.",
  slugHint: "Part of the booking link: lower-case letters, numbers and dashes.",
  serviceNone: "None: use the length below",
  menuLength: "Each service's own length. This one is for a service with none.",
  newHours: "Their own hours, new, from the business hours",
  newHoursHint: "New hours start from the business hours. Change them on the Availability tab.",
  noTeam: "No one on the team reaches this client yet. Add people on Access first.",
  capHint: "Leave empty for no limit.",
  newService: "New service",
  servicesIntro: "What customers can book, how long it takes and what it costs. A service menu calendar offers every active service.",
  noServices: "No services yet",
  priceHint: "Leave empty if it is free.",
  // Task R5d-1: paid bookings
  depositKind: "Take when people book",
  depositFixed: "Deposit in dollars",
  depositPercent: "Deposit percent of the price",
  depositOff: "To take a deposit when people book, connect Stripe or Authorize.net on the Connections page, then choose it in Settings, Payments.",
  depositCap:
    "Held under the limit of the state in Settings, Payments: California at most $1,000 or 10%, Maryland and Pennsylvania one third; Florida and most states none. If you cancel a paid booking, the deposit is refunded in full; mark a missed visit No-show to keep it.",
  depositNoState: "First enter the state your business works in on Settings, Payments: its limit decides the deposit.",
  balanceInvoice: "Send the balance as an invoice after the visit",
  balanceInvoiceHint:
    "When a booking paid a deposit and you mark the visit Completed, the rest of the price goes to the customer as an invoice. Turn this off if customers pay the rest at the visit.",
  newSchedule: "New schedule",
  availabilityIntro: "Weekly hours that calendars book on, each in its own time zone. Special dates close a day or change its hours.",
  fromBusinessHours: "A new schedule starts from the business hours.",
  noSchedules: "No schedules yet",
  specialDates: "Special dates",
  addDate: "Add a special date",
  noDates: "No special dates.",
  inUse: "A calendar books on this schedule. Choose another schedule for it first.",
  prefsIntro: "Defaults for new calendars and schedules. Each one can still change its own.",
  myIntro: "The hours you take bookings on this client, and your days off. Only you and the owners and admins change them.",
  myNone: "You have no hours here yet. Set them, and calendars you are on can offer your time.",
  setHours: "Set your hours",
} as const;

// The tabs of Settings → Calendars (here, not in the client components, so the server page can read them).
export const TABS = [
  { key: "calendars", words: "Calendars" },
  { key: "services", words: "Services" },
  { key: "availability", words: "Availability" },
  { key: "groups", words: "Groups" }, // Task R5c-1 (D7)
  { key: "statuses", words: "Statuses" }, // Task R5d-4 (D23)
  { key: "preferences", words: "Preferences" },
] as const;
export type Tab = (typeof TABS)[number]["key"];

export const CALENDAR_TYPES: { key: CalendarType; label: string; explain: string }[] = [
  { key: "personal", label: "Personal", explain: "One person's calendar. Customers book time with them." },
  { key: "round_robin", label: "Round robin", explain: "A team shares one link. Each booking goes to the next free person." },
  { key: "class", label: "Class", explain: "Many people book the same time, up to a number of seats." },
  { key: "service_menu", label: "Service menu", explain: "Customers pick a service first, then a time." },
];
/** EN505 (2): what a service's booking pays at booking after the state's cap ("$5 due at booking (California's limit)"); null with no rule. */
export function depositDueWords(priceCents: number | null, fixedCents: number | null, percentBp: number | null, state: string | null): string | null {
  const cents = bookingDepositCents(priceCents, fixedCents, percentBp, state);
  if (cents <= 0) return null;
  // the cap binds when it takes less than the rule would, both rounded down (so a rounding never reads as the cap)
  const plain = fixedCents !== null ? Math.min(fixedCents, priceCents ?? 0) : Math.floor(((priceCents ?? 0) * (percentBp ?? 0)) / 10_000);
  const cap = cents < plain ? capWords(state) : null;
  return `${priceWords(cents)} due at booking${cap ? ` (${cap})` : ""}`;
}

export const typeLabel = (type: string): string => CALENDAR_TYPES.find((t) => t.key === type)?.label ?? type;
/** Class calendars can be made now; booking on them comes with R5c-2 (round robin books since R5c-1). */
export const bookingSoon = (type: string): boolean => type === "class";
/** The calendars the public booking page books: personal (Task R5b-2) and round robin (Task R5c-1); class and service menu come later. */
export const hasBookingPage = (type: string): boolean => type === "personal" || type === "round_robin";

// Task R5c-1: a round robin member's priority (the database keeps 1 to 10, 1 the highest; the screens write 1, 2 and 3) and the two modes.
export const PRIORITIES = [
  { value: 1, label: "High" },
  { value: 2, label: "Medium" },
  { value: 3, label: "Low" },
] as const;
export const priorityLabel = (priority: number): string => (priority <= 1 ? "High" : priority === 2 ? "Medium" : "Low");
export type RoundRobinMode = "availability" | "equal";
export const RR_MODES: { key: RoundRobinMode; label: string; explain: string }[] = [
  {
    key: "availability",
    label: "By priority",
    explain: "The free person with the highest priority gets it, and a tie goes to whoever had fewer bookings here in the last 30 days.",
  },
  { key: "equal", label: "Equal turns", explain: "Everyone gets the same number of bookings over time, and someone who joins starts level with the one who has the fewest." },
];
/** Settings' preview line: the people in the order the next booking tries them (calendar_next_up). */
export function nextUpWords(names: string[]): string {
  const [first, ...rest] = names;
  if (!first) return "Who gets the next booking: nobody yet. Add people first.";
  return `Who gets the next booking: ${first}, if free at the time booked${rest.length ? `; then ${rest.join(", then ")}` : ""}.`;
}

// Task R5b-3: "Copy embed code": the calendar's own page in an iframe for the business's site (any site may frame /b/<client>/<calendar>),
// named for screen readers and as wide as its place.
const attribute = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const embedCode = (link: string, title: string): string =>
  `<iframe src="${attribute(link)}" title="${attribute(title)}" loading="lazy" style="width:100%;min-height:760px;border:0"></iframe>`;

export const LOCATION_KINDS: { key: LocationKind; label: string }[] = [
  { key: "in_person", label: "At the business" },
  { key: "customer_address", label: "At the customer's address" },
  { key: "phone", label: "Phone call" },
  { key: "video", label: "Video call" },
];

// A calendar's swatch (decorative: the name always says which calendar it is). Blue, violet and green are the mockups' three.
export const CALENDAR_COLORS: { key: CalendarColor; label: string; swatch: string }[] = [
  { key: "blue", label: "Blue", swatch: "oklch(0.56 0.14 255)" },
  { key: "violet", label: "Violet", swatch: "oklch(0.55 0.15 320)" },
  { key: "green", label: "Green", swatch: "oklch(0.57 0.11 158)" },
  { key: "amber", label: "Amber", swatch: "oklch(0.6 0.13 45)" },
  { key: "rose", label: "Rose", swatch: "oklch(0.58 0.16 15)" },
  { key: "teal", label: "Teal", swatch: "oklch(0.55 0.09 200)" },
  { key: "slate", label: "Slate", swatch: "oklch(0.55 0.03 262)" },
];
export const swatchOf = (color: string): string => CALENDAR_COLORS.find((c) => c.key === color)?.swatch ?? CALENDAR_COLORS[0]!.swatch;

/** A link name from a name: lower-case words and numbers joined by dashes, at most 60 characters ("" when nothing is left). */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

/** A link name for a copy that no calendar of the client uses: "x-copy", then "x-copy-2", and so on. */
export function uniqueSlug(base: string, taken: string[]): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const end = n === 1 ? "-copy" : `-copy-${n}`;
    const slug = `${base.slice(0, 60 - end.length).replace(/-+$/, "")}${end}`;
    if (!used.has(slug)) return slug;
  }
}

/** "08:00" or the database's "08:00:00" as "8:00 AM"; "24:00" (the end of a day) is "midnight". */
export function clockWords(time: string): string {
  const [h, m] = [Number(time.slice(0, 2)), time.slice(3, 5)];
  if (h === 24) return "midnight";
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

/** A length of time for a booking rule: "None", "15 minutes", "1 hour 30 minutes", "2 days", "1 week". */
export function durationWords(min: number): string {
  if (min === 0) return "None";
  if (min % 10080 === 0) return min === 10080 ? "1 week" : `${min / 10080} weeks`;
  if (min % 1440 === 0) return min === 1440 ? "1 day" : `${min / 1440} days`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h && `${h} ${h === 1 ? "hour" : "hours"}`, m && `${m} minutes`].filter(Boolean).join(" ");
}

type Range = { weekday: number; opens: string; closes: string };
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

/** A week of hours, Monday first, days in a row with the same hours together: "Mon–Fri 8:00 AM–5:00 PM, Sat 9:00 AM–1:00 PM". */
export function weekSummary(rules: Range[]): string {
  const dayWords = (weekday: number) =>
    rules
      .filter((r) => r.weekday === weekday)
      .sort((a, b) => a.opens.localeCompare(b.opens))
      .map((r) => `${clockWords(r.opens)}–${clockWords(r.closes)}`)
      .join(" and ");
  const runs: { from: number; to: number; words: string }[] = [];
  MONDAY_FIRST.forEach((weekday, i) => {
    const words = dayWords(weekday);
    const last = runs.at(-1);
    if (!words) return;
    if (last && last.words === words && last.to + 1 === i) last.to = i;
    else runs.push({ from: i, to: i, words });
  });
  if (runs.length === 0) return "No hours yet";
  return runs
    .map((r) => `${SHORT_DAYS[MONDAY_FIRST[r.from]!]}${r.to > r.from ? `–${SHORT_DAYS[MONDAY_FIRST[r.to]!]}` : ""} ${r.words}`)
    .join(", ");
}

const whole = /* @__PURE__ */ new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const exact = /* @__PURE__ */ new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** A service's price: none (or 0) is "Free"; whole dollars without cents ("$89"), else with them ("$89.50"). */
/** Task R5d-1: what a service's booking pays to hold its time. */
export const DEPOSIT_KINDS = { none: "Nothing (paid at or after the visit)", fixed: "A fixed deposit", percent: "A percent of the price", full: "The full price" } as const;

export const priceWords = (cents: number | null): string => (!cents ? "Free" : (cents % 100 ? exact : whole).format(cents / 100));

const DATE = /* @__PURE__ */ new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dateWords = (iso: string) => DATE.format(new Date(`${iso}T00:00:00Z`));
const DAY_PLURALS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export type OverrideRow = { starts_on: string; ends_on: string; weekday: number | null; every_2_weeks: boolean; closed: boolean; opens: string | null; closes: string | null };

/** A special date in words: "Dec 24, 2026: closed", "Every 2 weeks from Jan 8, 2027 to Jun 30, 2027: closed", "Mondays from … to …: 7:00 AM–3:00 PM". */
export function overrideWords(o: OverrideRow): string {
  const range = `${dateWords(o.starts_on)} to ${dateWords(o.ends_on)}`;
  const when = o.every_2_weeks
    ? `Every 2 weeks from ${range}`
    : o.weekday !== null
      ? `${DAY_PLURALS[o.weekday]} from ${range}`
      : o.starts_on === o.ends_on
        ? dateWords(o.starts_on)
        : range;
  return `${when}: ${o.closed || !o.opens || !o.closes ? "closed" : `${clockWords(o.opens)}–${clockWords(o.closes)}`}`;
}
