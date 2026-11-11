import { describe, expect, it, test } from "vitest";
import { addDays, cityOf, daysBetween, isoToWallClock, localDate, localPeriod, wallClockToIso, zoneChoices, zoneWords } from "@/lib/time";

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

  // EN80: one rule with the engine (private.local_instant): a time the clocks skip is the moment they change
  it("reads a time that never happens as the moment the clocks change", () => {
    expect(wallClockToIso("2026-03-08T02:30", NY)).toBe("2026-03-08T07:00:00.000Z"); // 3:00 EDT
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
    it("reads a time that never happens as the moment the clocks change", () => {
      expect(wallClockToIso("2026-03-29T02:30", BERLIN)).toBe("2026-03-29T01:00:00.000Z"); // 03:00 CEST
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
    it("reads a time that never happens as the moment the clocks change", () => {
      expect(wallClockToIso("2026-10-04T02:30", SYDNEY)).toBe("2026-10-03T16:00:00.000Z"); // 03:00 AEDT
    });
    it("is right on both sides of the fall-back change (2026-04-05 03:00 -> 02:00)", () => {
      expect(wallClockToIso("2026-04-05T01:30", SYDNEY)).toBe("2026-04-04T14:30:00.000Z"); // AEDT
      expect(wallClockToIso("2026-04-05T04:00", SYDNEY)).toBe("2026-04-04T18:00:00.000Z"); // AEST
    });
    it("reads a time that happens twice as its first occurrence", () => {
      expect(wallClockToIso("2026-04-05T02:30", SYDNEY)).toBe("2026-04-04T15:30:00.000Z"); // AEDT, before the change
    });
  });

  // EN80: the same instants private.local_instant gives for the same readings (read from the local database on 2026-10-11; the pgTAP file
  // enrollment_jobs.test.sql pins the first two on the SQL side): a skipped time is the change, a repeated time its first occurrence.
  it("agrees with the engine's private.local_instant in gaps and overlaps", () => {
    const cases: [string, string, string][] = [
      ["2027-03-14T02:30", "America/Chicago", "2027-03-14T08:00:00.000Z"], // a bulk add's set time in the spring-forward gap
      ["2026-11-01T01:30", NY, "2026-11-01T05:30:00.000Z"], // fall back: the first 1:30 (EDT)
      ["2026-03-08T02:30", NY, "2026-03-08T07:00:00.000Z"],
      ["2026-03-29T02:30", "Europe/Berlin", "2026-03-29T01:00:00.000Z"],
      ["2026-10-25T02:30", "Europe/Berlin", "2026-10-25T00:30:00.000Z"],
      ["2026-10-04T02:30", "Australia/Sydney", "2026-10-03T16:00:00.000Z"],
      ["2026-04-05T02:30", "Australia/Sydney", "2026-04-04T15:30:00.000Z"],
      ["2026-10-04T02:15", "Australia/Lord_Howe", "2026-10-03T15:30:00.000Z"], // a half-hour gap: 2:00 to 2:30
    ];
    for (const [local, zone, instant] of cases) expect(wallClockToIso(local, zone), `${local} ${zone}`).toBe(instant);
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

  describe("around the fall-back change in Chicago (2026-11-01 02:00 CDT -> 01:00 CST)", () => {
    // Monday Oct 26 00:00 CDT (UTC-5) to Monday Nov 2 00:00 CST (UTC-6): the week is 169 hours long.
    const week = { start: "2026-10-26T05:00:00.000Z", end: "2026-11-02T06:00:00.000Z" };
    it("a week holding the change is the same from a day before it, the day itself and the Monday after", () => {
      for (const now of ["2026-10-26T05:00:00Z", "2026-10-28T12:00:00Z", "2026-11-01T12:00:00Z", "2026-11-02T05:59:59Z"])
        expect(localPeriod("week", new Date(now), CHICAGO), now).toEqual(week);
      expect(localPeriod("week", new Date("2026-11-02T06:00:00Z"), CHICAGO).start).toBe("2026-11-02T06:00:00.000Z"); // the next week starts on the dot
      expect(Date.parse(week.end) - Date.parse(week.start)).toBe(169 * 3_600_000);
    });
    it("November starts in CDT and ends in CST", () => {
      for (const now of ["2026-11-01T05:00:00Z", "2026-11-01T12:00:00Z", "2026-11-15T12:00:00Z"])
        expect(localPeriod("month", new Date(now), CHICAGO), now).toEqual({ start: "2026-11-01T05:00:00.000Z", end: "2026-12-01T06:00:00.000Z" });
    });
    it("October ends at the first instant of November 1 in CDT, before the clocks go back", () => {
      expect(localPeriod("month", new Date("2026-10-31T12:00:00Z"), CHICAGO)).toEqual({ start: "2026-10-01T05:00:00.000Z", end: "2026-11-01T05:00:00.000Z" });
    });
  });

  describe("Asia/Kolkata (UTC+5:30, no daylight saving)", () => {
    const KOLKATA = "Asia/Kolkata";
    it("day, week and month start at local midnight, 18:30 UTC the evening before", () => {
      expect(localPeriod("day", new Date("2026-10-08T15:00:00Z"), KOLKATA)).toEqual({ start: "2026-10-07T18:30:00.000Z", end: "2026-10-08T18:30:00.000Z" });
      expect(localPeriod("week", new Date("2026-10-08T15:00:00Z"), KOLKATA)).toEqual({ start: "2026-10-04T18:30:00.000Z", end: "2026-10-11T18:30:00.000Z" });
    });
    it("the local date decides the period: 19:00 UTC on Oct 31 is already November 1 (a Sunday) in India", () => {
      const now = new Date("2026-10-31T19:00:00Z");
      expect(localPeriod("month", now, KOLKATA)).toEqual({ start: "2026-10-31T18:30:00.000Z", end: "2026-11-30T18:30:00.000Z" });
      expect(localPeriod("week", now, KOLKATA)).toEqual({ start: "2026-10-25T18:30:00.000Z", end: "2026-11-01T18:30:00.000Z" });
    });
  });

  // A zone whose clocks jump over midnight: the day that would start at 00:00 starts at 01:00, the first instant that day has. (The checks
  // on `reads` make the test itself show that midnight is skipped on that date, so a change in the zone data cannot leave it passing for
  // the wrong reason.)
  describe("a day whose midnight is skipped", () => {
    const reads = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
    it("America/Santiago, Sunday 2026-09-06: 23 hours, from 01:00 to the next midnight", () => {
      const SANTIAGO = "America/Santiago";
      expect(reads("2026-09-06T03:59:59.999Z", SANTIAGO)).toBe("23:59"); // Saturday's last minute...
      expect(reads("2026-09-06T04:00:00.000Z", SANTIAGO)).toBe("01:00"); // ...and the next instant already reads 01:00
      expect(localPeriod("day", new Date("2026-09-06T12:00:00Z"), SANTIAGO)).toEqual({ start: "2026-09-06T04:00:00.000Z", end: "2026-09-07T03:00:00.000Z" });
      expect(localPeriod("day", new Date("2026-09-05T12:00:00Z"), SANTIAGO)).toEqual({ start: "2026-09-05T04:00:00.000Z", end: "2026-09-06T04:00:00.000Z" }); // Saturday ends where Sunday starts
      // the week and the month that hold the skipped midnight are bounded by real midnights (UTC-4 before, UTC-3 after)
      expect(localPeriod("week", new Date("2026-09-06T12:00:00Z"), SANTIAGO)).toEqual({ start: "2026-08-31T04:00:00.000Z", end: "2026-09-07T03:00:00.000Z" });
      expect(localPeriod("month", new Date("2026-09-06T12:00:00Z"), SANTIAGO)).toEqual({ start: "2026-09-01T04:00:00.000Z", end: "2026-10-01T03:00:00.000Z" });
    });
    it("America/Havana, Sunday 2026-03-08: 23 hours, from 01:00", () => {
      const HAVANA = "America/Havana";
      expect(reads("2026-03-08T04:59:59.999Z", HAVANA)).toBe("23:59");
      expect(reads("2026-03-08T05:00:00.000Z", HAVANA)).toBe("01:00");
      expect(localPeriod("day", new Date("2026-03-08T12:00:00Z"), HAVANA)).toEqual({ start: "2026-03-08T05:00:00.000Z", end: "2026-03-09T04:00:00.000Z" });
    });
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

describe("zoneWords", () => {
  it("is the city with the zone's own name in brackets, without the word Time; a zone with no name is the city alone", () => {
    expect(zoneWords("America/Chicago")).toBe("Chicago (Central)");
    expect(zoneWords("America/New_York")).toBe("New York (Eastern)");
    expect(zoneWords("America/Denver")).toBe("Denver (Mountain)");
    expect(zoneWords("America/Los_Angeles")).toBe("Los Angeles (Pacific)");
    expect(zoneWords("UTC")).toBe("UTC");
    expect(zoneWords("Not/A_Zone")).toBe("A Zone"); // Intl refuses it: the city alone, never a throw
  });
});

// QA-1 G5: the New client form's list, US zones first in the Clients list's words, then every other zone the action takes, by those words
describe("zoneChoices", () => {
  const zones = [...Intl.supportedValuesOf("timeZone"), "UTC"];
  it("starts with the US zones, east to west, in words", () => {
    const { us } = zoneChoices(zones);
    expect(us.map((z) => z.label)).toEqual([
      "New York (Eastern)",
      "Chicago (Central)",
      "Denver (Mountain)",
      "Phoenix (Mountain Standard)",
      "Los Angeles (Pacific)",
      "Anchorage (Alaska)",
      "Honolulu (Hawaii-Aleutian Standard)",
    ]);
    expect(us[0]).toEqual({ value: "America/New_York", label: "New York (Eastern)" });
  });
  it("then lists every other zone once, by its words in alphabetical order", () => {
    const { us, other } = zoneChoices(zones);
    expect([...us, ...other].map((z) => z.value).sort()).toEqual([...zones].sort());
    const labels = other.map((z) => z.label);
    expect(labels).toEqual(labels.toSorted((a, b) => a.localeCompare(b)));
    expect(other.find((z) => z.value === "UTC")?.label).toBe("UTC");
    expect(other.some((z) => z.value === "America/Chicago")).toBe(false);
  });
  it("leaves out a US zone the list does not hold", () => {
    expect(zoneChoices(["America/Chicago", "Europe/London"])).toEqual({
      us: [{ value: "America/Chicago", label: "Chicago (Central)" }],
      other: [{ value: "Europe/London", label: zoneWords("Europe/London") }],
    });
  });
});

describe("daysBetween", () => {
  it("counts calendar days, across months, years and DST, and is negative when the end is earlier", () => {
    expect(daysBetween("2026-10-08", "2026-11-07")).toBe(30);
    expect(daysBetween("2026-10-31", "2026-11-02")).toBe(2); // US clocks go back on 2026-11-01
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2); // US clocks go forward on 2026-03-08
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-10-08", "2026-10-08")).toBe(0);
    expect(daysBetween("2026-10-08", "2026-10-07")).toBe(-1);
  });

  it("counts the leap day in a leap year only", () => {
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2027-02-28", "2027-03-01")).toBe(1);
  });

  it("throws a RangeError on a malformed or impossible date instead of returning NaN", () => {
    for (const bad of ["", "2026-10-8", "10/08/2026", "2026-10-08T00:00", "2026-02-30", "2026-13-01", "not a date"]) {
      expect(() => daysBetween(bad, "2026-10-08")).toThrow(RangeError);
      expect(() => daysBetween("2026-10-08", bad)).toThrow(RangeError);
      expect(() => addDays(bad, 1)).toThrow(RangeError);
    }
  });
});

describe("addDays", () => {
  it("rolls months, years and leap days, forwards and back", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2028-02-29", 1)).toBe("2028-03-01");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-10-08", 0)).toBe("2026-10-08");
  });

  it("agrees with daysBetween", () => {
    expect(daysBetween("2026-10-08", addDays("2026-10-08", 45))).toBe(45);
  });
});

describe("localDate", () => {
  it("is the client calendar date", () => {
    expect(localDate(new Date("2026-10-09T03:30:00Z"), "America/Chicago")).toBe("2026-10-08");
    expect(localDate(new Date("2026-10-09T03:30:00Z"), "Asia/Tokyo")).toBe("2026-10-09");
  });

  it("changes at the zone local midnight, on both sides of a daylight-saving change", () => {
    expect(localDate(new Date("2026-10-09T04:59:59Z"), "America/Chicago")).toBe("2026-10-08"); // 23:59:59 CDT
    expect(localDate(new Date("2026-10-09T05:00:00Z"), "America/Chicago")).toBe("2026-10-09");
    expect(localDate(new Date("2026-11-02T05:59:59Z"), "America/Chicago")).toBe("2026-11-01"); // 23:59:59 CST
    expect(localDate(new Date("2026-11-02T06:00:00Z"), "America/Chicago")).toBe("2026-11-02");
  });

  it("zero-pads the month and day", () => {
    expect(localDate(new Date("2026-01-02T12:00:00Z"), "UTC")).toBe("2026-01-02");
  });
});

// Task 86: the task edit form fills its due-date box with the stored instant in the client's zone, and reads it back the same.
test("isoToWallClock shows an instant as a datetime-local value in a zone, and wallClockToIso reads it back", () => {
  expect(isoToWallClock("2026-12-01T14:00:00.000Z", "America/New_York")).toBe("2026-12-01T09:00");
  expect(wallClockToIso(isoToWallClock("2026-07-04T23:30:00.000Z", "Asia/Tokyo"), "Asia/Tokyo")).toBe("2026-07-04T23:30:00.000Z");
  expect(isoToWallClock("not a date", "UTC")).toBe("");
});
