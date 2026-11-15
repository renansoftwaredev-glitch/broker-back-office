import { addDays, wallClockToIso } from "@/lib/time";

// A wall-clock date ("YYYY-MM-DD") and time ("HH:mm") in an IANA zone, as the instant it names. DST-correct (reuses the engine's
// wall-clock rule: a repeated time is its first occurrence, a skipped time is the moment the clocks change). Throws on a bad value.
export function zonedInstant(date: string, time: string, tz: string): Date {
  const iso = wallClockToIso(`${date}T${time}`, tz);
  if (!iso) throw new RangeError(`Not a real date and time: ${date} ${time} in ${tz}`);
  return new Date(iso);
}

// The span in which a close date with no stated time may still be running somewhere in the US: its start in the earliest US zone
// (Pacific/Guam) to its last millisecond in the latest (Pacific/Pago_Pago).
export function unknownTimeWindow(closeDate: string): { start: Date; end: Date } {
  return {
    start: zonedInstant(closeDate, "00:00", "Pacific/Guam"),
    end: new Date(zonedInstant(addDays(closeDate, 1), "00:00", "Pacific/Pago_Pago").getTime() - 1),
  };
}

// "Nov 20, 2026, 5:00 PM ET" for an instant in its zone (Intl may put a narrow no-break space before PM).
export function zonedWords(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortGeneric" })
    .format(at)
    .replace(/[  ]/g, " ")
    .replace(/GMT\+0$/, "UTC"); // a UTC zone has no short name of its own
}

// "Nov 20, 2026" for a YYYY-MM-DD date.
export const dateWords = (date: string): string =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${date}T00:00:00Z`));

/** Minor 8: the warning for a stated deadline on another day than the record's close date (a typo of the year keeps a grant open). */
export function deadlineMismatch(date: string, closeDate: string | null): string | null {
  if (!date || !closeDate || date === closeDate) return null;
  return `This date is not the record's close date, ${dateWords(closeDate)}. Check the day and the year before saving.`;
}

// Task 22 (F2): the zones a deadline staff enter can be stated in: the US zones, then UTC (the manual-grant form and the requirement
// review's "Funder's stated deadline"). Each is an IANA name the database's zone check takes.
export const DEADLINE_ZONES: readonly (readonly [string, string])[] = [
  ["America/New_York", "Eastern (New York)"],
  ["America/Chicago", "Central (Chicago)"],
  ["America/Denver", "Mountain (Denver)"],
  ["America/Phoenix", "Mountain, no daylight saving (Phoenix)"],
  ["America/Los_Angeles", "Pacific (Los Angeles)"],
  ["America/Anchorage", "Alaska (Anchorage)"],
  ["America/Adak", "Hawaii-Aleutian (Adak)"],
  ["Pacific/Honolulu", "Hawaii (Honolulu)"],
  ["America/Puerto_Rico", "Atlantic (Puerto Rico, U.S. Virgin Islands)"],
  ["Pacific/Guam", "Chamorro (Guam, Northern Mariana Islands)"],
  ["Pacific/Pago_Pago", "Samoa (American Samoa)"],
  ["UTC", "UTC"],
];
export const isDeadlineZone = (tz: string): boolean => DEADLINE_ZONES.some(([id]) => id === tz);

// An instant's wall-clock date ("YYYY-MM-DD") and time ("HH:mm") in an IANA zone: what a saved deadline shows in its form again.
export function zonedParts(at: string, tz: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(at)).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
