// Minutes that `timeZone` is ahead of UTC at an instant (New York in July: -240).
function offsetMinutes(ms: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<string, number>;
  const shownAsUtc = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return Math.round((shownAsUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

export const DAY_MS = 86_400_000;

// What a <input type="datetime-local"> holds ("2026-12-01T09:00", a wall-clock time with no zone), read as that time
// in `timeZone`, returned as an ISO instant ("2026-12-01T14:00:00.000Z"). Null when the text is not a real date and time.
// Around a daylight-saving change, in any zone: a time that happens twice (clocks go back) is read as its first
// occurrence, and a time that never happens (clocks go forward) is the moment the clocks change (2:30 in a 2:00-to-3:00
// gap is 3:00). That is the engine's own rule, private.local_instant (ruling EN80), so the app and the engine agree.
export function wallClockToIso(local: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) return null;

  // The wall reading is within 14 hours of the real instant, so a day either side of it is before and after any
  // change that could affect this time. Try the offset from before the change first: that gives the first
  // occurrence of a repeated time.
  const before = offsetMinutes(wall - DAY_MS, timeZone);
  const after = offsetMinutes(wall + DAY_MS, timeZone);
  const early = wall - before * 60_000;
  if (offsetMinutes(early, timeZone) === before) return new Date(early).toISOString();
  const late = wall - after * 60_000;
  if (offsetMinutes(late, timeZone) === after) return new Date(late).toISOString();
  // Neither fits: the clocks skip this time. The change lies between `late` (still the old offset) and `early` (already the new
  // one); changes fall on whole minutes, so halve the span down to the first minute with the new offset.
  if (!(late < early)) return new Date(early).toISOString();
  let lo = late;
  let hi = early;
  while (hi - lo > 60_000) {
    const mid = lo + Math.max(1, Math.floor((hi - lo) / 120_000)) * 60_000; // whole minutes, and always a step forward
    if (offsetMinutes(mid, timeZone) === before) lo = mid;
    else hi = mid;
  }
  return new Date(hi).toISOString();
}

// An instant as <input type="datetime-local"> shows it, in `timeZone` (wallClockToIso the other way); "" for a bad instant.
export function isoToWallClock(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// A "YYYY-MM-DD" date as the instant of its UTC midnight. Throws a RangeError for anything else, including a day that does not
// exist ("2026-02-30"), so a bad value cannot become NaN and quietly make a comparison false.
function dateMs(date: string): number {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) throw new RangeError(`Not a YYYY-MM-DD date: "${date}"`);
  return ms;
}

// Whole calendar days from one "YYYY-MM-DD" date to another (negative when `to` is earlier). Both are read as UTC dates, so
// daylight-saving changes cannot move the count. Throws a RangeError on a malformed date.
export const daysBetween = (from: string, to: string): number => Math.round((dateMs(to) - dateMs(from)) / DAY_MS);

// The "YYYY-MM-DD" date `days` calendar days after `date` (before it when negative), by the same UTC date arithmetic.
// Throws a RangeError on a malformed date.
export const addDays = (date: string, days: number): string => new Date(dateMs(date) + days * DAY_MS).toISOString().slice(0, 10);

// The "YYYY-MM-DD" calendar date it is at `now` in `timeZone`. Throws a RangeError for a time zone name Intl does not know.
export function localDate(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// AIO-1 B12: today where the business is, as every date-aware prompt reads it ("Monday 2026-11-23"): the receptionist's call.today and the AI
// step's "today". Throws a RangeError for a time zone name Intl does not know.
export const todayWords = (timeZone: string, now: Date = new Date()): string =>
  `${new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now)} ${localDate(now, timeZone)}`;

// The city a time zone names, for display: "America/New_York" is "New York", "UTC" stays "UTC".
export const cityOf = (timeZone: string): string => (timeZone.split("/").pop() ?? timeZone).replaceAll("_", " ");

// "Chicago (Central)": the city and the zone's own name, for a list (Task 98-4b, in place of "America/Chicago"). A zone with no name of its
// own (UTC reads "GMT+00:00") or one Intl does not know is the city alone.
export function zoneWords(timeZone: string): string {
  let name = "";
  try {
    name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    // RangeError: not a zone Intl knows
  }
  const words = name.replace(/ Time$/, "");
  return words && !words.startsWith("GMT") ? `${cityOf(timeZone)} (${words})` : cityOf(timeZone);
}

// The New client form's time zones (QA-1 G5): the US zones first, east to west, then every other zone of `zones`, each by its words
// ("Chicago (Central)", as the Clients list shows it) and the others in alphabetical order of those words.
const US_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];
type ZoneChoice = { value: string; label: string };
export function zoneChoices(zones: readonly string[]): { us: ZoneChoice[]; other: ZoneChoice[] } {
  const choice = (value: string) => ({ value, label: zoneWords(value) });
  return {
    us: US_ZONES.filter((zone) => zones.includes(zone)).map(choice),
    other: zones.filter((zone) => !US_ZONES.includes(zone)).map(choice).sort((a, b) => a.label.localeCompare(b.label)),
  };
}

// The zones a contact may have: Intl's Area/Location names in the shape the database's private.is_zone_name takes (engine Task 5): no
// UTC, no Etc/ offsets, no abbreviations, which keep no daylight saving and would open the quiet window at the wrong hour. A client's own
// zone may still be UTC (timeZone in actions/common.ts).
// What a contact with no zone means for its texts: the window open in both New York and Los Angeles (the gate's unknown-zone rule).
export const NO_CONTACT_ZONE = "Not set: texts go only 12:00–8:00 PM Eastern";
export const CONTACT_ZONES: readonly string[] = Intl.supportedValuesOf("timeZone").filter(
  (zone) => /^[A-Z][A-Za-z_]+(\/[A-Z][A-Za-z_-]+)+$/.test(zone) && !zone.startsWith("Etc/"),
);

// The day, Monday-first week or month that holds `now` in `timeZone`, as ISO instants: `start` is the first instant, `end` the first
// instant of the next one ([start, end)). The boundaries are local midnights, so a day on a daylight-saving change is 23 or 25 hours.
export function localPeriod(unit: "day" | "week" | "month", now: Date, timeZone: string): { start: string; end: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(now)
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<"year" | "month" | "day", number>;
  // The local date as a UTC date, so stepping by days or months needs no zone rules.
  const today = Date.UTC(parts.year, parts.month - 1, parts.day);
  const first = new Date(unit === "month" ? Date.UTC(parts.year, parts.month - 1, 1) : today - (unit === "week" ? (new Date(today).getUTCDay() + 6) % 7 : 0) * DAY_MS);
  const next = new Date(unit === "month" ? Date.UTC(parts.year, parts.month, 1) : first.getTime() + (unit === "week" ? 7 : 1) * DAY_MS);
  const midnight = (date: Date) => {
    const iso = wallClockToIso(`${date.toISOString().slice(0, 10)}T00:00`, timeZone);
    if (!iso) throw new Error(`Could not read midnight of ${date.toISOString().slice(0, 10)} in ${timeZone}`);
    return iso;
  };
  return { start: midnight(first), end: midnight(next) };
}
