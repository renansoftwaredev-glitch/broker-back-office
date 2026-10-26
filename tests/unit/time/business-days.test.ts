// Task R6b-2 (EN428 C9, C10): the one business-day helper. Weekends only, no holidays [A]; the wall-clock time is kept across a
// daylight-saving change (wallClockToIso's rule, the engine's private.local_instant).
import { describe, expect, it } from "vitest";
import { addBusinessDays, businessDaysAfter, businessDaysBetween } from "@/lib/time/business-days";

const NY = "America/New_York";
const at = (iso: string) => new Date(iso);

describe("addBusinessDays", () => {
  it("Friday 17:00 plus 3 business days is Wednesday 17:00", () => {
    expect(addBusinessDays(at("2026-10-23T21:00:00Z"), 3, NY).toISOString()).toBe("2026-10-28T21:00:00.000Z"); // Fri 17:00 EDT -> Wed 17:00 EDT
  });

  it("keeps the local time across the end of daylight saving (Nov 1, 2026)", () => {
    // Fri Oct 30 17:00 EDT (21:00Z) + 3 -> Wed Nov 4 17:00 EST (22:00Z)
    expect(addBusinessDays(at("2026-10-30T21:00:00Z"), 3, NY).toISOString()).toBe("2026-11-04T22:00:00.000Z");
  });

  it("a weekend start counts from Monday; 0 days is the same instant; seconds are kept", () => {
    expect(addBusinessDays(at("2026-10-24T14:00:00Z"), 1, NY).toISOString()).toBe("2026-10-26T14:00:00.000Z"); // Sat -> Mon
    expect(addBusinessDays(at("2026-10-25T14:00:00Z"), 5, NY).toISOString()).toBe("2026-10-30T14:00:00.000Z"); // Sun -> Fri
    expect(addBusinessDays(at("2026-10-23T21:00:00Z"), 5, NY).toISOString()).toBe("2026-10-30T21:00:00.000Z"); // Fri -> Fri
    expect(addBusinessDays(at("2026-10-24T14:00:00Z"), 0, NY).toISOString()).toBe("2026-10-24T14:00:00.000Z");
    expect(addBusinessDays(at("2026-10-23T21:00:42.500Z"), 1, NY).toISOString()).toBe("2026-10-26T21:00:42.500Z");
  });

  it("reads the day in the zone: 23:30 Friday in New York is already Saturday in UTC", () => {
    expect(addBusinessDays(at("2026-10-24T03:30:00Z"), 1, NY).toISOString()).toBe("2026-10-27T03:30:00.000Z"); // Fri 23:30 EDT -> Mon 23:30 EDT
  });

  it("refuses a negative or fractional count", () => {
    expect(() => addBusinessDays(at("2026-10-23T21:00:00Z"), -1, NY)).toThrow(RangeError);
    expect(() => addBusinessDays(at("2026-10-23T21:00:00Z"), 1.5, NY)).toThrow(RangeError);
  });
});

describe("businessDaysBetween and businessDaysAfter", () => {
  it("counts the weekdays after the first day, up to and including the last", () => {
    expect(businessDaysAfter("2026-10-23", "2026-10-28")).toBe(3); // Fri -> Wed
    expect(businessDaysAfter("2026-10-24", "2026-10-26")).toBe(1); // Sat -> Mon
    expect(businessDaysAfter("2026-10-26", "2026-10-26")).toBe(0);
    expect(businessDaysAfter("2026-10-28", "2026-10-23")).toBe(-3);
    expect(businessDaysAfter("2026-01-01", "2026-12-31")).toBe(260); // 2026 has 261 weekdays; Jan 1 itself is not counted
  });

  it("is addBusinessDays the other way, by the day in the zone", () => {
    const from = at("2026-10-30T21:00:00Z");
    for (const n of [0, 1, 3, 4, 5, 10, 23]) expect(businessDaysBetween(from, addBusinessDays(from, n, NY), NY)).toBe(n);
  });
});
