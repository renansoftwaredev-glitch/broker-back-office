// Task R6b-2 (EN428 C9, C10): the one business-day helper, built on src/lib/conversations/hours.ts and src/lib/time.ts. Business days are
// Monday to Friday; no holiday calendar [A] (a public holiday counts as a business day). The engine's twin is private.add_business_days
// (migration outreach_engine_hooks), which walks the days the same way and keeps the wall-clock time by private.local_instant, the rule
// wallClockToIso follows, so the app and the engine agree across a daylight-saving change.
import { weekdayOf } from "@/lib/conversations/hours";
import { addDays, daysBetween, isoToWallClock, localDate, wallClockToIso } from "@/lib/time";

const isWeekday = (date: string) => weekdayOf(date) % 6 !== 0;
const MONDAY = "1970-01-05";
// the weekdays from MONDAY up to and including `date` (fewer than none before it): whole weeks, then the part of a week
function weekdaysTo(date: string): number {
  const days = daysBetween(MONDAY, date);
  const weeks = Math.floor(days / 7);
  return weeks * 5 + Math.min(days - weeks * 7 + 1, 5);
}

/** The weekdays after `start` and on or before `end` ("YYYY-MM-DD" dates); negative when `end` is before `start`. */
export const businessDaysAfter = (start: string, end: string): number => weekdaysTo(end) - weekdaysTo(start);

/**
 * `days` business days after `from`, at the same wall-clock time in `zone` (seconds kept): Friday 17:00 plus 3 is Wednesday 17:00, and a
 * weekend counts from Monday (Saturday plus 1 is Monday). A time the clocks skip that day is the moment they change; a time that happens
 * twice is its first occurrence.
 */
export function addBusinessDays(from: Date, days: number, zone: string): Date {
  if (!Number.isInteger(days) || days < 0) throw new RangeError(`Not a number of business days: ${days}`);
  if (days === 0) return new Date(from);
  const wall = isoToWallClock(from.toISOString(), zone); // "YYYY-MM-DDTHH:MM"
  let date = wall.slice(0, 10);
  for (let left = days; left > 0; ) {
    date = addDays(date, 1);
    if (isWeekday(date)) left -= 1;
  }
  return new Date(Date.parse(wallClockToIso(`${date}T${wall.slice(11)}`, zone)!) + (from.getTime() % 60_000));
}

/** The business days from `a` to `b` by their days in `zone`: the weekdays after a's day, up to and including b's (negative backwards). */
export const businessDaysBetween = (a: Date, b: Date, zone: string): number => businessDaysAfter(localDate(a, zone), localDate(b, zone));
