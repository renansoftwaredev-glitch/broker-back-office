import { describe, expect, it } from "vitest";
import { hoursInput, hoursState, hoursWords, weekWords } from "@/lib/conversations/hours";

// Task R4c-2 (EN339): a client's business hours in its own time zone, closed days counting as closed. Auto-pilot replies only while open;
// Suggest reply is told whether the business is open now and when it opens next.

const CHI = "America/Chicago";
const weekdays = (opens: string, closes: string, days = [1, 2, 3, 4, 5]) => days.map((weekday) => ({ weekday, opens, closes }));
const at = (iso: string) => new Date(iso);

describe("hoursState", () => {
  it("is open inside a range, with the closing time", () => {
    // Monday 2026-10-19, 3:00 PM in Chicago (CDT, UTC-5)
    const s = hoursState({ hours: weekdays("08:00", "17:00"), closed: [], timeZone: CHI, now: at("2026-10-19T20:00:00Z") });
    expect(s).toEqual({ open: true, closesAt: "2026-10-19T22:00:00.000Z", opensAt: null });
  });

  it("is closed before opening, at closing time and after it, with the next opening", () => {
    const hours = weekdays("08:00", "17:00");
    expect(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-19T12:00:00Z") })).toEqual({ open: false, closesAt: null, opensAt: "2026-10-19T13:00:00.000Z" });
    expect(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-19T22:00:00Z") }).opensAt).toBe("2026-10-20T13:00:00.000Z");
    // Friday evening: Monday morning
    expect(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-23T23:30:00Z") }).opensAt).toBe("2026-10-26T13:00:00.000Z");
  });

  it("reads database times (HH:MM:SS) and a day with two ranges", () => {
    const hours = [{ weekday: 3, opens: "08:00:00", closes: "12:00:00" }, { weekday: 3, opens: "13:00:00", closes: "17:00:00" }];
    // Wednesday 2026-10-21, 12:30 PM
    expect(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-21T17:30:00Z") })).toEqual({ open: false, closesAt: null, opensAt: "2026-10-21T18:00:00.000Z" });
    expect(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-21T18:00:00Z") })).toEqual({ open: true, closesAt: "2026-10-21T22:00:00.000Z", opensAt: null });
  });

  it("counts a closed day as closed, and opens after it", () => {
    const closed = [{ starts_on: "2026-10-19", ends_on: "2026-10-20", repeats_yearly: false }];
    expect(hoursState({ hours: weekdays("08:00", "17:00"), closed, timeZone: CHI, now: at("2026-10-19T20:00:00Z") })).toEqual({ open: false, closesAt: null, opensAt: "2026-10-21T13:00:00.000Z" });
  });

  it("counts a yearly closed range across New Year", () => {
    const closed = [{ starts_on: "2020-12-31", ends_on: "2021-01-02", repeats_yearly: true }];
    // Friday 2027-01-01, 10:00 AM CST (UTC-6), and Monday 2027-01-04 after it
    const s = hoursState({ hours: weekdays("08:00", "17:00"), closed, timeZone: CHI, now: at("2027-01-01T16:00:00Z") });
    expect(s).toEqual({ open: false, closesAt: null, opensAt: "2027-01-04T14:00:00.000Z" });
    expect(hoursState({ hours: weekdays("08:00", "17:00"), closed, timeZone: CHI, now: at("2026-12-30T16:00:00Z") }).open).toBe(true);
  });

  it("finds the next opening across the change back from daylight saving time", () => {
    // Saturday 2026-10-31 6:00 PM CDT; the clocks go back on Sunday; Monday 8:00 AM is CST (UTC-6)
    const s = hoursState({ hours: weekdays("08:00", "17:00"), closed: [], timeZone: CHI, now: at("2026-10-31T23:00:00Z") });
    expect(s.opensAt).toBe("2026-11-02T14:00:00.000Z");
    expect(hoursState({ hours: weekdays("08:00", "17:00"), closed: [], timeZone: CHI, now: at("2026-11-02T14:30:00Z") }).open).toBe(true);
  });

  it("reads the client's own zone, half hours included", () => {
    // Monday 2026-10-19 9:30 AM in Kolkata (UTC+5:30) is 04:00Z
    expect(hoursState({ hours: weekdays("09:00", "18:00"), closed: [], timeZone: "Asia/Kolkata", now: at("2026-10-19T04:00:00Z") }).open).toBe(true);
    expect(hoursState({ hours: weekdays("09:00", "18:00"), closed: [], timeZone: "Asia/Kolkata", now: at("2026-10-19T03:00:00Z") }).opensAt).toBe("2026-10-19T03:30:00.000Z");
  });

  it("is never open without hours", () => {
    expect(hoursState({ hours: [], closed: [], timeZone: CHI, now: at("2026-10-19T20:00:00Z") })).toEqual({ open: false, closesAt: null, opensAt: null });
  });
});

describe("words", () => {
  const hours = [...weekdays("08:00", "17:00"), { weekday: 6, opens: "09:00", closes: "12:00" }];
  it("says open now until, or when it opens next", () => {
    expect(hoursWords(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-19T20:00:00Z") }), CHI, at("2026-10-19T20:00:00Z"))).toBe("open now, until 5:00 PM");
    expect(hoursWords(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-19T12:00:00Z") }), CHI, at("2026-10-19T12:00:00Z"))).toBe("closed now, opens today at 8:00 AM");
    expect(hoursWords(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-19T23:00:00Z") }), CHI, at("2026-10-19T23:00:00Z"))).toBe("closed now, opens tomorrow at 8:00 AM");
    // Saturday afternoon: Monday
    expect(hoursWords(hoursState({ hours, closed: [], timeZone: CHI, now: at("2026-10-24T20:00:00Z") }), CHI, at("2026-10-24T20:00:00Z"))).toBe("closed now, opens Monday at 8:00 AM");
    expect(hoursWords({ open: false, closesAt: null, opensAt: null }, CHI, at("2026-10-24T20:00:00Z"))).toBe("no business hours are set");
  });

  it("names the week, Sunday last", () => {
    expect(weekWords(hours)).toBe(
      "Monday 8:00 AM to 5:00 PM; Tuesday 8:00 AM to 5:00 PM; Wednesday 8:00 AM to 5:00 PM; Thursday 8:00 AM to 5:00 PM; Friday 8:00 AM to 5:00 PM; Saturday 9:00 AM to 12:00 PM; Sunday closed",
    );
    expect(weekWords([{ weekday: 3, opens: "08:00:00", closes: "12:00:00" }, { weekday: 3, opens: "13:00:00", closes: "17:00:00" }])).toMatch(/Wednesday 8:00 AM to 12:00 PM and 1:00 PM to 5:00 PM;/);
  });

  it("is the AI's business.hours value: now and the week, or nothing without hours", () => {
    const now = at("2026-10-19T20:00:00Z");
    // review m3: "today", so a reply quoting today's closing time names nothing the AI was not given
    expect(hoursInput({ hours, closed: [], timeZone: CHI, now })).toBe(`Open now, until 5:00 PM today. Hours (${CHI}): ${weekWords(hours)}.`);
    expect(hoursInput({ hours: [], closed: [], timeZone: CHI, now })).toBeUndefined();
  });
});
