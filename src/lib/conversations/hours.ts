// Task R4c-2 (EN339): a client's business hours (client_business_hours: each weekday's open ranges, in the client's own time zone; no row
// for a day means closed) with its closed days counted as closed, read the way the send gate reads closed days (private.closed_until: a
// yearly range by month and day, its occurrence starting last year or this year, so one across New Year holds). Auto-pilot replies only
// while open; Suggest reply and Auto-pilot are told whether the business is open now and when it opens next (business.hours).
import { addDays, localDate, wallClockToIso } from "@/lib/time";

export type HoursRange = { weekday: number; opens: string; closes: string }; // 0 Sunday; "HH:MM" or the database's "HH:MM:SS"
export type ClosedDay = { starts_on: string; ends_on: string; repeats_yearly: boolean };
export type HoursState = { open: boolean; closesAt: string | null; opensAt: string | null };

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const LOOK_AHEAD_DAYS = 400; // a closed range is shorter than 366 days

const hm = (time: string) => time.slice(0, 5);
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** A "YYYY-MM-DD" date's day of the week, 0 Sunday to 6 Saturday (src/lib/time/business-days.ts counts with it too). */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

// a yearly range's start in `year` (Feb 29 falls on Feb 28, as Postgres's make_interval does)
function inYear(date: string, year: number): string {
  const [month, day] = [date.slice(5, 7), date.slice(8, 10)];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${String(year).padStart(4, "0")}-${month}-${month === "02" && day === "29" && !leap ? "28" : day}`;
}
const spanDays = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function isClosedDay(date: string, closed: ClosedDay[]): boolean {
  return closed.some((d) => {
    if (!d.repeats_yearly) return date >= d.starts_on && date <= d.ends_on;
    const year = Number(date.slice(0, 4));
    return [year - 1, year].some((y) => {
      const start = inYear(d.starts_on, y);
      return date >= start && date <= addDays(start, spanDays(d.starts_on, d.ends_on));
    });
  });
}

/** Open now (and until when), or when it opens next; never open without hours. */
export function hoursState({ hours, closed, timeZone, now }: { hours: HoursRange[]; closed: ClosedDay[]; timeZone: string; now: Date }): HoursState {
  const none = { open: false, closesAt: null, opensAt: null };
  if (hours.length === 0) return none;
  const today = localDate(now, timeZone);
  const instant = (date: string, time: string) => wallClockToIso(`${date}T${hm(time)}`, timeZone)!;
  for (let ahead = 0; ahead < LOOK_AHEAD_DAYS; ahead++) {
    const date = addDays(today, ahead);
    if (isClosedDay(date, closed)) continue;
    const ranges = hours.filter((h) => h.weekday === weekdayOf(date)).sort((a, b) => minutes(a.opens) - minutes(b.opens));
    for (const range of ranges) {
      const opens = instant(date, range.opens);
      const closes = instant(date, range.closes);
      if (Date.parse(closes) <= now.getTime()) continue;
      if (Date.parse(opens) <= now.getTime()) return { open: true, closesAt: closes, opensAt: null };
      return { open: false, closesAt: null, opensAt: opens };
    }
  }
  return none;
}

const clock = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const wallClock = (time: string) => clock(`2000-01-01T${hm(time)}:00Z`, "UTC");

/** "open now, until 5:00 PM", "closed now, opens today at 8:00 AM" (tomorrow, a weekday within the week, else the date). */
export function hoursWords(state: HoursState, timeZone: string, now: Date): string {
  if (state.open && state.closesAt) return `open now, until ${clock(state.closesAt, timeZone)}`;
  if (!state.opensAt) return "no business hours are set";
  const ahead = spanDays(localDate(now, timeZone), localDate(new Date(state.opensAt), timeZone));
  const day =
    ahead === 0
      ? "today"
      : ahead === 1
        ? "tomorrow"
        : new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", ...(ahead >= 7 && { month: "short", day: "numeric" }) }).format(new Date(state.opensAt));
  return `closed now, opens ${day} at ${clock(state.opensAt, timeZone)}`;
}

/** The week, Monday first: "Monday 8:00 AM to 5:00 PM; ... Sunday closed". */
export function weekWords(hours: HoursRange[]): string {
  return [1, 2, 3, 4, 5, 6, 0]
    .map((weekday) => {
      const ranges = hours.filter((h) => h.weekday === weekday).sort((a, b) => minutes(a.opens) - minutes(b.opens));
      return `${DAY_NAMES[weekday]} ${ranges.length ? ranges.map((r) => `${wallClock(r.opens)} to ${wallClock(r.closes)}`).join(" and ") : "closed"}`;
    })
    .join("; ");
}

/** The AI's business.hours value: now, then the week; undefined when no hours are set (the key is left out). */
export function hoursInput(p: { hours: HoursRange[]; closed: ClosedDay[]; timeZone: string; now: Date }): string | undefined {
  if (p.hours.length === 0) return undefined;
  const state = hoursState(p);
  // review m3: "today" after an open business's closing time, so a reply quoting it names nothing the AI was not given
  const words = `${hoursWords(state, p.timeZone, p.now)}${state.open ? " today" : ""}`;
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}. Hours (${p.timeZone}): ${weekWords(p.hours)}.`;
}
