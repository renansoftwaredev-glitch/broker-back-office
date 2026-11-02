// Task R5d-2 (D11): a repeating booking's words, read plainly ("Every 2 weeks on Tuesday at 9:00 AM, until Mar 3, 2027"), for the Book
// dialog, the panel, the booking page and the contact's one message per change. The places themselves are the database's (pgTAP).
import { expect, test } from "vitest";
import { ruleOf, REPEAT_START } from "@/components/calendars/repeat-fields";
import { changeMessage, clockWords, planLine, problemWords, savedSeriesWords, seriesWords, shiftParts } from "@/lib/calendars/series";

test("the brief's own example reads as written", () => {
  expect(seriesWords({ freq: "weekly", every: 2, weekdays: [2], until: "2027-03-03" }, { day: "2026-11-10", time: "09:00" })).toBe(
    "Every 2 weeks on Tuesday at 9:00 AM, until Mar 3, 2027",
  );
});

test("each kind of rule, and each way it ends", () => {
  const first = { day: "2026-11-09", time: "14:30" }; // a Monday
  expect(seriesWords({ freq: "daily", every: 1 }, first)).toBe("Every day at 2:30 PM, with no end date");
  expect(seriesWords({ freq: "daily", every: 3, count: 10 }, first)).toBe("Every 3 days at 2:30 PM, 10 visits");
  expect(seriesWords({ freq: "weekly", every: 1, weekdays: [5, 1, 3] }, first)).toBe("Every week on Monday, Wednesday and Friday at 2:30 PM, with no end date");
  expect(seriesWords({ freq: "weekly", every: 1 }, first)).toBe("Every week on Monday at 2:30 PM, with no end date"); // the first visit's day
  expect(seriesWords({ freq: "monthly", every: 6, month_by: "day" }, first)).toBe("Every 6 months on day 9 at 2:30 PM, with no end date");
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "weekday", count: 4 }, first)).toBe("Every month on the second Monday at 2:30 PM, 4 visits");
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "weekday" }, { day: "2026-11-14", time: "09:00" })).toBe(
    "Every month on the second Saturday at 9:00 AM, with no end date", // the 14th is still the second
  );
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "weekday" }, { day: "2026-11-07", time: "09:00" })).toBe(
    "Every month on the first Saturday at 9:00 AM, with no end date", // the 7th is still the first
  );
});

test("a month's last days and fifth weekdays say what happens in shorter months", () => {
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "day" }, { day: "2027-01-31", time: "09:00" })).toBe(
    "Every month on day 31 (the last day in shorter months) at 9:00 AM, with no end date",
  );
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "weekday" }, { day: "2027-01-29", time: "09:00" })).toBe(
    "Every month on the last Friday at 9:00 AM, with no end date",
  );
});

test("a series moved by whole days: its weekdays move with it, a monthly one says how far", () => {
  expect(seriesWords({ freq: "weekly", every: 1, weekdays: [5, 6] }, { day: "2026-11-13", time: "09:00" }, 1)).toBe(
    "Every week on Sunday and Saturday at 9:00 AM, with no end date",
  );
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "weekday" }, { day: "2026-11-10", time: "09:00" }, 2)).toBe(
    "Every month, 2 days after the second Tuesday, at 9:00 AM, with no end date",
  );
  expect(seriesWords({ freq: "monthly", every: 1, month_by: "day" }, { day: "2026-11-10", time: "09:00" }, -1)).toBe(
    "Every month, 1 day before day 10, at 9:00 AM, with no end date",
  );
});

test("Postgres' interval text as days and minutes", () => {
  expect(shiftParts("00:00:00")).toEqual({ days: 0, minutes: 0 });
  expect(shiftParts("01:00:00")).toEqual({ days: 0, minutes: 60 });
  expect(shiftParts("7 days")).toEqual({ days: 7, minutes: 0 });
  expect(shiftParts("1 day 01:30:00")).toEqual({ days: 1, minutes: 90 });
  expect(shiftParts("-1 days -01:00:00")).toEqual({ days: -1, minutes: -60 });
  expect(shiftParts("-00:30:00")).toEqual({ days: 0, minutes: -30 });
  expect(shiftParts("-2 days +03:15:00")).toEqual({ days: -2, minutes: 195 });
});

test("a saved series' words: its first place moved by its shift", () => {
  const row = { freq: "weekly" as const, every: 1, weekdays: [1], month_by: null, until_on: null, max_count: null, anchor_local: "2026-11-09T09:00:00", shift: "00:00:00" };
  expect(savedSeriesWords(row)).toBe("Every week on Monday at 9:00 AM, with no end date");
  expect(savedSeriesWords({ ...row, shift: "01:00:00" })).toBe("Every week on Monday at 10:00 AM, with no end date");
  expect(savedSeriesWords({ ...row, shift: "1 day 01:00:00", max_count: 6 })).toBe("Every week on Tuesday at 10:00 AM, 6 visits");
  expect(savedSeriesWords({ ...row, shift: "15:30:00" })).toBe("Every week on Tuesday at 12:30 AM, with no end date"); // past midnight: the next day
  expect(savedSeriesWords({ ...row, shift: "-10:00:00" })).toBe("Every week on Sunday at 11:00 PM, with no end date"); // before midnight: the day before
  expect(savedSeriesWords({ ...row, anchor_local: "2026-11-09 09:00:00", until_on: "2027-03-01" })).toBe("Every week on Monday at 9:00 AM, until Mar 1, 2027");
  // "this and following" from place 2 of 6: the new series says its own 5 visits
  expect(savedSeriesWords({ ...row, shift: "01:00:00", max_count: 6, first_index: 2 })).toBe("Every week on Monday at 10:00 AM, 5 visits");
});

test("times and reasons in words", () => {
  expect(clockWords("00:05")).toBe("12:05 AM");
  expect(clockWords("12:00")).toBe("12:00 PM");
  expect(clockWords("23:59")).toBe("11:59 PM");
  expect(problemWords("TAKEN")).toBe("Booked already");
  expect(problemWords("BUSY")).toBe("Busy in Google Calendar");
  expect(problemWords("BK014")).toBe("Outside their hours");
  expect(problemWords("XX")).toBe("Not free");
});

test("a plan's line: free, moved, left out (a new series) or kept (a move)", () => {
  const when = (iso: string) => iso.slice(11, 16);
  expect(planLine({ index: 2, starts_at: "2026-11-10T09:00", wanted: "2026-11-10T09:00", problem: null, moved: false }, when, "make")).toBe("09:00");
  expect(planLine({ index: 3, starts_at: "2026-11-11T10:00", wanted: "2026-11-11T09:00", problem: null, moved: true }, when, "make")).toBe("09:00: taken, so 10:00");
  expect(planLine({ index: 4, starts_at: "2026-11-12T09:00", wanted: "2026-11-12T09:00", problem: "TAKEN", moved: false }, when, "make")).toBe(
    "09:00: Booked already, left out",
  );
  expect(planLine({ index: 4, from: "2026-11-12T08:00", starts_at: "2026-11-12T08:00", wanted: "2026-11-12T09:00", problem: "BUSY", moved: false }, when, "move")).toBe(
    "09:00: Busy in Google Calendar, stays at 08:00",
  );
});

test("the contact's message: one for a visit, one for many, cancel or move, never a business or vendor name of ours", () => {
  const one = changeMessage("cancel", false);
  expect(one.email).toContain("Your visit with {{business.name}} on {{event.when}} is cancelled.");
  expect(one.sms).toBe("{{business.name}}: your visit on {{event.when}} is cancelled.");
  const many = changeMessage("cancel", true);
  expect(many.subject).toBe("Your visits with {{business.name}} are cancelled");
  expect(many.email).toContain("from {{event.when}} on are cancelled ({{event.count}} visits)");
  expect(changeMessage("move", false).sms).toBe("{{business.name}}: your visit on {{event.from}} has moved to {{event.when}}.");
  expect(changeMessage("move", true).email).toContain("the next one is now {{event.when}}, and each one after it moves the same way");
  for (const words of [one, many, changeMessage("move", false), changeMessage("move", true)])
    for (const text of Object.values(words)) expect(text).not.toMatch(/Trifecta|Google|Stripe|AI\b/);
});

test("the screen's rule: a weekly rule always holds the first visit's day; the ending is one of none, a day or a count", () => {
  expect(ruleOf({ ...REPEAT_START, on: true }, "2026-11-10")).toMatchObject({ freq: "weekly", every: 1, weekdays: [2], monthBy: null, until: null, count: null });
  expect(ruleOf({ ...REPEAT_START, on: true, weekdays: [4, 2] }, "2026-11-10").weekdays).toEqual([2, 4]);
  expect(ruleOf({ ...REPEAT_START, freq: "monthly", monthBy: "weekday", ends: "count", count: 5 }, "2026-11-10")).toMatchObject({
    weekdays: null, monthBy: "weekday", month_by: "weekday", until: null, count: 5,
  });
  expect(ruleOf({ ...REPEAT_START, ends: "until", until: "2027-03-03", count: 9 }, "2026-11-10")).toMatchObject({ until: "2027-03-03", count: null });
  expect(ruleOf({ ...REPEAT_START, ends: "until", until: "" }, "2026-11-10").until).toBeNull();
  expect(ruleOf({ ...REPEAT_START, ends: "never", until: "2027-03-03" }, "2026-11-10").until).toBeNull(); // a last day typed, then Never chosen
  // what is typed stays in the field (so "10" can be typed through "1"); the rule takes it within its limits
  expect(ruleOf({ ...REPEAT_START, every: 0, ends: "count", count: 1 }, "2026-11-10")).toMatchObject({ every: 1, count: 2 });
  expect(ruleOf({ ...REPEAT_START, freq: "monthly", every: 30, ends: "count", count: 900 }, "2026-11-10")).toMatchObject({ every: 12, count: 500 });
});
