import { describe, expect, it } from "vitest";
import { deadlineThreshold } from "@/lib/grants/ops/deadlines";

// The SQL twin is the deadline rule of public.grant_ops_daily (supabase/migrations/20261125000500_grants_ops_reminders.sql): days are UTC
// calendar days between now and the deadline, and the notice is the smallest of DEADLINE_NOTICE_DAYS (14, 7, 3, 1, 0) not below them.
const NOW = new Date("2027-02-01T12:00:00Z");

describe("deadlineThreshold", () => {
  it("is null 15 days out", () => {
    expect(deadlineThreshold("2027-02-16T22:00:00Z", NOW)).toBeNull();
  });
  it("is 14 at 14 days out", () => {
    expect(deadlineThreshold("2027-02-15T22:00:00Z", NOW)).toBe(14);
  });
  it("is 3 at 2 days out (the 3-day notice is the one reached)", () => {
    expect(deadlineThreshold("2027-02-03T22:00:00Z", NOW)).toBe(3);
  });
  it("is 0 on the day", () => {
    expect(deadlineThreshold("2027-02-01T22:00:00Z", NOW)).toBe(0);
  });
  it("is null once the day is past", () => {
    expect(deadlineThreshold("2027-01-31T22:00:00Z", NOW)).toBeNull();
  });
  it("counts UTC days, also for an offset or a date with no time", () => {
    expect(deadlineThreshold("2027-02-08T23:30:00-05:00", NOW)).toBe(14); // 2027-02-09 04:30 UTC: 8 days, not the 7 of its own zone
    expect(deadlineThreshold("2027-02-02", NOW)).toBe(1);
  });
});
