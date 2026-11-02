// Task R5d-2 (D11): repeating bookings' words, for the Book dialog, the appointment panel, the booking page and the contact's message. The
// visits themselves are placed by the database (private.series_local_at): these only say the rule and its plan in plain words.

export type Freq = "daily" | "weekly" | "monthly";
export type MonthBy = "day" | "weekday";
/** A rule as the screens hold it and the database reads it (private.series_rule). */
export type SeriesRule = { freq: Freq; every: number; weekdays?: number[] | null; month_by?: MonthBy | null; until?: string | null; count?: number | null };
export type Taken = "skip" | "nearest";
/** One place of a plan (private.series_make, appointment_series_change): where it lands, where the rule wanted it, and why not when it does not. */
// fix 1 (I7): `beyond`, past the days the person's Google Calendar is read (checked against the calendar only)
export type PlanVisit = { id?: number; index: number | null; from?: string; starts_at: string; wanted: string; problem: string | null; moved: boolean; beyond?: boolean };

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const NTH = ["first", "second", "third", "fourth", "last"] as const;
export const EVERY_MAX: Record<Freq, number> = { daily: 30, weekly: 12, monthly: 12 }; // [A] as the database's check
const UNIT: Record<Freq, [string, string]> = { daily: ["day", "days"], weekly: ["week", "weeks"], monthly: ["month", "months"] };

/** "09:05" → "9:05 AM". */
export function clockWords(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "2027-03-03" → "Mar 3, 2027". */
export const dateWords = (day: string) => DATE.format(new Date(`${day}T12:00:00Z`));
const listWords = (items: string[]) => (items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const dayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The rule in words, its first visit on `first.day` at `first.time` (local): "Every 2 weeks on Tuesday at 9:00 AM, until Mar 3, 2027".
 * `shiftDays`: a move of the whole series by whole days after it was made (the weekdays move with it; a monthly one says how far).
 * `zone`: the zone's name after the time (fix 1, M10: the booking page says whose time it is).
 */
export function seriesWords(rule: SeriesRule, first: { day: string; time: string }, shiftDays = 0, zone?: string): string {
  const [one, many] = UNIT[rule.freq];
  let words = rule.every === 1 ? `Every ${one}` : `Every ${rule.every} ${many}`;
  const date = Number(first.day.slice(8, 10));
  if (rule.freq === "weekly") {
    const days = [...new Set((rule.weekdays ?? [dayOf(first.day)]).map((d) => (((d + shiftDays) % 7) + 7) % 7))].sort((a, b) => a - b);
    words += ` on ${listWords(days.map((d) => WEEKDAYS[d]!))}`;
  } else if (rule.freq === "monthly") {
    const base = rule.month_by === "weekday"
      ? `the ${NTH[Math.floor((date - 1) / 7)]} ${WEEKDAYS[dayOf(first.day)]}`
      : `day ${date}${date > 28 ? " (the last day in shorter months)" : ""}`;
    words += shiftDays === 0 ? ` on ${base}` : `, ${plural(Math.abs(shiftDays), "day", "days")} ${shiftDays > 0 ? "after" : "before"} ${base},`;
  }
  words += ` at ${clockWords(first.time)}${zone ? ` ${zone}` : ""}`;
  if (rule.until) words += `, until ${dateWords(rule.until)}`;
  else if (rule.count) words += `, ${rule.count} visits`;
  else words += ", with no end date";
  return words;
}

/** A saved series' rule and first visit (the board's row): its local first visit is anchor + shift, its rule's days move by shift's days. */
export type SeriesRow = {
  freq: Freq; every: number; weekdays: number[] | null; month_by: MonthBy | null; until_on: string | null; max_count: number | null;
  anchor_local: string; shift: string; first_index?: number; // a series made from a later place of another ("this and following") counts from it
  last_index?: number | null; status?: string; // fix 1 (M6): where it was cut, and whether it was cancelled
};
/** Postgres' interval text ("1 day 02:00:00", "-2 days +01:30:00", "-01:00:00") as whole days and minutes. */
export function shiftParts(shift: string): { days: number; minutes: number } {
  const days = Number(/(-?\d+) days?/.exec(shift)?.[1] ?? 0);
  const time = /([+-]?)(\d+):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(shift);
  const minutes = time ? (time[1] === "-" ? -1 : 1) * (Number(time[2]) * 60 + Number(time[3])) : 0;
  return { days, minutes };
}
/** The saved series' words: its rule from its first visit as the rule placed it, moved by its shift. */
export function savedSeriesWords(row: SeriesRow): string {
  const { days, minutes } = shiftParts(row.shift);
  const local = new Date(`${row.anchor_local.slice(0, 16).replace(" ", "T")}:00Z`);
  const moved = new Date(local.getTime() + minutes * 60_000);
  const before = (row.first_index ?? 1) - 1;
  // fix 1 (M6): a cut series ("cancel this and following") ends where it was cut, whatever its rule said
  const count = row.last_index != null ? row.last_index - before : row.max_count ? row.max_count - before : null;
  const none = count !== null && count <= 0; // fix 2 (Rm6): cancelled from its first place: no visit left in it, so no end to name
  const extraDays = Math.floor((moved.getTime() - Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())) / 86_400_000);
  const dayShift = days + extraDays;
  // a series moved by whole days has its last day moved with it
  const until = row.last_index == null && row.until_on ? new Date(Date.parse(`${row.until_on}T12:00:00Z`) + dayShift * 86_400_000).toISOString().slice(0, 10) : null;
  const rule: SeriesRule = { freq: row.freq, every: row.every, weekdays: row.weekdays, month_by: row.month_by, until, count: none ? null : count };
  const said = seriesWords(rule, { day: local.toISOString().slice(0, 10), time: moved.toISOString().slice(11, 16) }, dayShift);
  const words = none ? said.replace(/, with no end date$/, "") : said;
  return row.status === "cancelled" ? `${words} (cancelled)` : words;
}

/** Fix 1 (I2): why a series stopped adding visits, and only what a person can do about it. */
export function stopWords(code: string): string {
  if (code === "BK007") return "This repeating booking stopped adding visits: its person is no longer on its calendar. Add them back to the calendar, or cancel its visits ahead.";
  if (code === "BK002") return "This repeating booking stopped adding visits: its calendar was removed. Cancel its visits ahead and book again on another calendar.";
  return `This repeating booking stopped adding visits (code ${code}). Cancel its visits ahead and book them again, or ask for help.`;
}

/** Why a visit could not take its time, for the team (the booking page says only that it was taken). */
export const PROBLEM_WORDS: Record<string, string> = {
  TAKEN: "Booked already",
  BUSY: "Busy in Google Calendar",
  BK014: "Outside their hours",
  BK015: "A closed day",
  BK018: "Their day is full",
  PAST: "Already passed",
  BK007: "Nobody to see it",
};
export const problemWords = (code: string) => PROBLEM_WORDS[code] ?? "Not free";

export const SERIES_WORDS = {
  repeats: "Repeats",
  repeatsHint: "Book the same time again on a rule. Every visit is its own appointment, with its own reminders.",
  every: "Every",
  on: "On",
  monthBy: { day: "On the same day of the month", weekday: "On the same weekday of the month" },
  ends: "Ends",
  never: "Never",
  onDay: "On a day",
  after: "After a number of visits",
  until: "Last day",
  count: "Number of visits",
  taken: "When a time is taken",
  takenChoices: { skip: "Leave that visit out", nearest: "Book the nearest free time that day" },
  keepChoices: { skip: "Keep that visit at its old time", nearest: "Move it to the nearest free time that day" },
  checking: "Checking each visit…",
  allFree: (n: number) => `All ${plural(n, "visit", "visits")} shown are free.`,
  someTaken: (taken: number, n: number, again: string) =>
    `${plural(taken, "visit falls", "visits fall")} on a taken time out of ${n}. Choose what happens to ${taken === 1 ? "it" : "them"}, then press ${again} again.`,
  moreLater: "Later visits are added as the time comes, and checked the same way.",
  scope: "Which visits",
  scopes: { one: "This visit only", following: "This and the following visits", all: "All visits ahead" },
  tell: (name: string) => `Tell ${name} (one message, by email, or by text when there is no email)`,
  anotherTime: "A repeating visit moves to any time its person is free: their hours, their other bookings and their Google busy times are checked.",
  noDeposit: "A repeating booking takes no deposit yet. Book each visit on its own, or choose a service without a deposit.",
  beyond: (n: number) =>
    `${plural(n, "visit is", "visits are")} further ahead than Google Calendar is read, so ${n === 1 ? "it was" : "they were"} checked against the calendar only.`,
  notTold: "Not told: they have not confirmed their booking yet.",
  heldCancel: "They have not confirmed this booking: cancelling its first visit cancels the visits after it too.", // fix 2 (Rm6)
  lastDay: "Choose the last day.",
  pageRepeat: "Repeat this visit",
  pageNoRepeat: "Does not repeat",
  pageTaken: "If one of these times is already taken, that visit is left out. We list your visits once you book.",
} as const;

/** The plan's line for one visit: "Tue, Mar 10, 9:00 AM: Booked already, left out". */
export function planLine(v: PlanVisit, when: (iso: string) => string, action: "make" | "move"): string {
  if (!v.problem && !v.moved) return when(v.starts_at);
  if (!v.problem) return `${when(v.wanted)}: taken, so ${when(v.starts_at)}`;
  return `${when(v.wanted)}: ${problemWords(v.problem)}, ${action === "make" ? "left out" : `stays at ${when(v.from ?? v.starts_at)}`}`;
}

/**
 * Fix 1 (I4): a move that did not move every visit the same way, visit by visit, earliest first: "Tuesday, November 10 at 9:00 AM: now
 * Tuesday, November 10 at 10:00 AM", or "...: stays at that time"; at most `max` lines, then how many more.
 */
export function moveLines(visits: PlanVisit[], at: (iso: string) => string, max = 5): string[] {
  // fix 2 (Rm2): what did not move with the rest (kept, or at the nearest free time) first, so the cap never hides it
  const odd = (v: PlanVisit) => (v.problem || v.moved ? 0 : 1);
  const lines = [...visits]
    .sort((a, b) => odd(a) - odd(b) || (a.from ?? a.starts_at).localeCompare(b.from ?? b.starts_at))
    .map((v) => `${at(v.from ?? v.starts_at)}: ${v.problem ? "stays at that time" : `now ${at(v.starts_at)}`}`);
  return lines.length > max ? [...lines.slice(0, max), `and ${lines.length - max} more: call us for those`] : lines;
}

/** The contact's one message for a change (subject, email and text), its values filled by the sender ({{event.*}}); `listed`: a move told
 *  visit by visit ({{event.list}}, fix 1, I4). */
export function changeMessage(action: "cancel" | "move", many: boolean, listed = false): { subject: string; email: string; sms: string } {
  if (action === "move" && listed)
    return {
      subject: "Your visits with {{business.name}} have changed",
      email: "Hello,\n\nYour repeating visits with {{business.name}} have changed (times in {{event.zone}}):\n{{event.list}}\n\n{{business.name}}",
      sms: "{{business.name}}: your repeating visits have changed ({{event.zone}}): {{event.list}}",
    };
  if (action === "cancel")
    return many
      ? {
          subject: "Your visits with {{business.name}} are cancelled",
          email: "Hello,\n\nYour repeating visits with {{business.name}} from {{event.when}} on are cancelled ({{event.count}} visits).\n\n{{business.name}}",
          sms: "{{business.name}}: your repeating visits from {{event.when}} on are cancelled ({{event.count}} visits).",
        }
      : {
          subject: "Your visit with {{business.name}} is cancelled",
          email: "Hello,\n\nYour visit with {{business.name}} on {{event.when}} is cancelled.\n\n{{business.name}}",
          sms: "{{business.name}}: your visit on {{event.when}} is cancelled.",
        };
  return many
    ? {
        subject: "Your visits with {{business.name}} have moved",
        email: "Hello,\n\nYour repeating visits with {{business.name}} from {{event.from}} on have moved: the next one is now {{event.when}}, and each one after it moves the same way ({{event.count}} visits).\n\n{{business.name}}",
        sms: "{{business.name}}: your repeating visits from {{event.from}} on have moved. The next one is now {{event.when}} ({{event.count}} visits).",
      }
    : {
        subject: "Your visit with {{business.name}} has moved",
        email: "Hello,\n\nYour visit with {{business.name}} on {{event.from}} has moved to {{event.when}}.\n\n{{business.name}}",
        sms: "{{business.name}}: your visit on {{event.from}} has moved to {{event.when}}.",
      };
}
