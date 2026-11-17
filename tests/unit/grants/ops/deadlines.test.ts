import { describe, expect, it } from "vitest";
import { deadlineThreshold } from "@/lib/grants/ops/deadlines";

// The SQL twin is the deadline rule of public.grant_ops_daily (supabase/migrations/20261125000510_grants_ops_reminders_fix.sql): days are
// calendar days in the deadline's zone between now and the deadline (ruling T5-a), and the notice is the smallest of DEADLINE_NOTICE_DAYS
// (14, 7, 3, 1, 0) not below them.
const NY = "America/New_York";
const NOW = new Date("2027-02-01T12:00:00Z"); // 07:00 in New York

describe("deadlineThreshold", () => {
  it("is null 15 days out", () => {
    expect(deadlineThreshold("2027-02-16T22:00:00Z", NY, NOW)).toBeNull();
  });
  it("is 14 at 14 days out", () => {
    expect(deadlineThreshold("2027-02-15T22:00:00Z", NY, NOW)).toBe(14);
  });
  it("is 3 at 2 days out (the 3-day notice is the one reached)", () => {
    expect(deadlineThreshold("2027-02-03T22:00:00Z", NY, NOW)).toBe(3);
  });
  it("is 0 on the day", () => {
    expect(deadlineThreshold("2027-02-01T22:00:00Z", NY, NOW)).toBe(0);
  });
  it("is null once the day is past", () => {
    expect(deadlineThreshold("2027-01-31T22:00:00Z", NY, NOW)).toBeNull();
  });
  it("counts the deadline's own calendar days, not UTC ones (ruling T5-a)", () => {
    const at = "2027-02-11T04:59:00Z"; // 23:59 in New York on 2027-02-10
    expect(deadlineThreshold(at, NY, new Date("2027-02-11T01:00:00Z"))).toBe(0); // 20:00 New York on the day, already the 11th in UTC
    expect(deadlineThreshold(at, NY, new Date("2027-02-10T01:00:00Z"))).toBe(1); // 20:00 New York the day before
    expect(deadlineThreshold(at, NY, new Date("2027-02-12T01:00:00Z"))).toBeNull(); // 20:00 New York the day after
  });
  it("takes a close date alone when the time is unknown", () => {
    expect(deadlineThreshold("2027-02-02", NY, NOW)).toBe(1);
    expect(deadlineThreshold("2027-02-01", NY, new Date("2027-02-02T01:00:00Z"))).toBe(0); // still the 1st in New York
  });
});
