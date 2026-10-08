import { describe, expect, it } from "vitest";
import { cityOf, localPeriod, wallClockToIso } from "@/lib/time";

const NY = "America/New_York";

describe("wallClockToIso", () => {
  it("reads the time in the given zone, not the machine's", () => {
    expect(wallClockToIso("2026-10-07T14:30", NY)).toBe("2026-10-07T18:30:00.000Z"); // EDT, UTC-4
    expect(wallClockToIso("2026-12-01T09:00", NY)).toBe("2026-12-01T14:00:00.000Z"); // EST, UTC-5
    expect(wallClockToIso("2026-12-01T09:00", "America/Chicago")).toBe("2026-12-01T15:00:00.000Z");
    expect(wallClockToIso("2026-12-01T09:00", "UTC")).toBe("2026-12-01T09:00:00.000Z");
  });

  it("handles zones with a half-hour offset", () => {
    expect(wallClockToIso("2026-12-01T09:00", "Asia/Kolkata")).toBe("2026-12-01T03:30:00.000Z");
  });

  it("is right on both sides of the spring-forward change (2026-03-08 02:00 -> 03:00)", () => {
    expect(wallClockToIso("2026-03-08T01:30", NY)).toBe("2026-03-08T06:30:00.000Z"); // EST
    expect(wallClockToIso("2026-03-08T03:30", NY)).toBe("2026-03-08T07:30:00.000Z"); // EDT
  });

  it("moves a time that never happens ahead by the gap", () => {
    expect(wallClockToIso("2026-03-08T02:30", NY)).toBe("2026-03-08T07:30:00.000Z"); // 3:30 EDT
  });

  it("is right on both sides of the fall-back change (2026-11-01 02:00 -> 01:00)", () => {
    expect(wallClockToIso("2026-11-01T00:30", NY)).toBe("2026-11-01T04:30:00.000Z"); // EDT
    expect(wallClockToIso("2026-11-01T03:30", NY)).toBe("2026-11-01T08:30:00.000Z"); // EST
  });

  it("reads a time that happens twice as its first occurrence", () => {
    expect(wallClockToIso("2026-11-01T01:30", NY)).toBe("2026-11-01T05:30:00.000Z"); // EDT, before the change
  });

  // East of UTC the same promises hold: the clock changes happen at a different UTC time of day.
  describe("Europe/Berlin", () => {
    const BERLIN = "Europe/Berlin";
    it("is right on both sides of the spring-forward change (2026-03-29 02:00 -> 03:00)", () => {
      expect(wallClockToIso("2026-03-29T01:30", BERLIN)).toBe("2026-03-29T00:30:00.000Z"); // CET, UTC+1
      expect(wallClockToIso("2026-03-29T03:30", BERLIN)).toBe("2026-03-29T01:30:00.000Z"); // CEST, UTC+2
    });
    it("moves a time that never happens ahead by the gap", () => {
      expect(wallClockToIso("2026-03-29T02:30", BERLIN)).toBe("2026-03-29T01:30:00.000Z"); // 03:30 CEST
    });
    it("is right on both sides of the fall-back change (2026-10-25 03:00 -> 02:00)", () => {
      expect(wallClockToIso("2026-10-25T01:30", BERLIN)).toBe("2026-10-24T23:30:00.000Z"); // CEST
      expect(wallClockToIso("2026-10-25T03:30", BERLIN)).toBe("2026-10-25T02:30:00.000Z"); // CET
    });
    it("reads a time that happens twice as its first occurrence", () => {
      expect(wallClockToIso("2026-10-25T02:30", BERLIN)).toBe("2026-10-25T00:30:00.000Z"); // CEST, before the change
    });
  });

  describe("Australia/Sydney (southern hemisphere)", () => {
    const SYDNEY = "Australia/Sydney";
    it("is right on both sides of the spring-forward change (2026-10-04 02:00 -> 03:00)", () => {
      expect(wallClockToIso("2026-10-04T01:30", SYDNEY)).toBe("2026-10-03T15:30:00.000Z"); // AEST, UTC+10
      expect(wallClockToIso("2026-10-04T03:30", SYDNEY)).toBe("2026-10-03T16:30:00.000Z"); // AEDT, UTC+11
    });
    it("moves a time that never happens ahead by the gap", () => {
      expect(wallClockToIso("2026-10-04T02:30", SYDNEY)).toBe("2026-10-03T16:30:00.000Z"); // 03:30 AEDT
    });
    it("is right on both sides of the fall-back change (2026-04-05 03:00 -> 02:00)", () => {
      expect(wallClockToIso("2026-04-05T01:30", SYDNEY)).toBe("2026-04-04T14:30:00.000Z"); // AEDT
      expect(wallClockToIso("2026-04-05T04:00", SYDNEY)).toBe("2026-04-04T18:00:00.000Z"); // AEST
    });
    it("reads a time that happens twice as its first occurrence", () => {
      expect(wallClockToIso("2026-04-05T02:30", SYDNEY)).toBe("2026-04-04T15:30:00.000Z"); // AEDT, before the change
    });
  });

  it("round-trips with the display format", () => {
    const iso = wallClockToIso("2026-07-04T16:45", "America/Los_Angeles")!;
    expect(new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour12: false })).toBe("7/4/2026, 16:45:00");
  });

  it("is null for text that is not a real date and time", () => {
    for (const text of ["", "2026-12-01", "2026-02-30T09:00", "2026-13-01T09:00", "2026-12-01T24:00", "2026-12-01T09:60", "tomorrow"]) {
      expect(wallClockToIso(text, NY), text).toBeNull();
    }
  });
});

describe("localPeriod", () => {
  const CHICAGO = "America/Chicago";
  it("day on the DST change is 25 hours in Chicago", () => {
    expect(localPeriod("day", new Date("2026-11-01T12:00:00Z"), CHICAGO)).toEqual({ start: "2026-11-01T05:00:00.000Z", end: "2026-11-02T06:00:00.000Z" });
  });
  it("week starts on Monday in the client's zone", () => {
    expect(localPeriod("week", new Date("2026-10-08T15:00:00Z"), CHICAGO)).toEqual({ start: "2026-10-05T05:00:00.000Z", end: "2026-10-12T05:00:00.000Z" });
  });
  it("a Sunday evening in Chicago still belongs to the week that began the Monday before", () => {
    // 2026-10-12T02:00Z is Sunday Oct 11, 21:00 in Chicago, though it is already Monday in UTC.
    expect(localPeriod("week", new Date("2026-10-12T02:00:00Z"), CHICAGO).start).toBe("2026-10-05T05:00:00.000Z");
  });
  it("month uses the local date, not UTC's", () => {
    expect(localPeriod("month", new Date("2026-10-01T03:00:00Z"), CHICAGO)).toEqual({ start: "2026-09-01T05:00:00.000Z", end: "2026-10-01T05:00:00.000Z" });
  });
  it("month east of UTC", () => {
    expect(localPeriod("month", new Date("2026-10-31T16:00:00Z"), "Asia/Tokyo").start).toBe("2026-10-31T15:00:00.000Z");
  });
  it("month in December ends on January 1 of the next year", () => {
    expect(localPeriod("month", new Date("2026-12-15T12:00:00Z"), CHICAGO)).toEqual({ start: "2026-12-01T06:00:00.000Z", end: "2027-01-01T06:00:00.000Z" });
  });
});

describe("cityOf", () => {
  it("is the last segment of the zone, with spaces for underscores", () => {
    expect(cityOf("America/Chicago")).toBe("Chicago");
    expect(cityOf("America/New_York")).toBe("New York");
    expect(cityOf("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(cityOf("UTC")).toBe("UTC");
  });
});
