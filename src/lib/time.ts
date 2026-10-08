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

const DAY = 86_400_000;

// What a <input type="datetime-local"> holds ("2026-12-01T09:00", a wall-clock time with no zone), read as that time
// in `timeZone`, returned as an ISO instant ("2026-12-01T14:00:00.000Z"). Null when the text is not a real date and time.
// Around a daylight-saving change, in any zone: a time that happens twice (clocks go back) is read as its first
// occurrence, and a time that never happens (clocks go forward) is moved ahead by the length of the gap.
export function wallClockToIso(local: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) return null;

  // The wall reading is within 14 hours of the real instant, so a day either side of it is before and after any
  // change that could affect this time. Try the offset from before the change first: that gives the first
  // occurrence of a repeated time, and a skipped time lands ahead by the gap (it is the answer when neither fits).
  const before = offsetMinutes(wall - DAY, timeZone);
  const after = offsetMinutes(wall + DAY, timeZone);
  const early = wall - before * 60_000;
  if (offsetMinutes(early, timeZone) === before) return new Date(early).toISOString();
  const late = wall - after * 60_000;
  if (offsetMinutes(late, timeZone) === after) return new Date(late).toISOString();
  return new Date(early).toISOString();
}
