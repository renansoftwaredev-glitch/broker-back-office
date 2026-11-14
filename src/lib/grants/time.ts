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
