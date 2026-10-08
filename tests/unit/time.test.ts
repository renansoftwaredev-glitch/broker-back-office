import { describe, expect, it } from "vitest";
import { wallClockToIso } from "@/lib/time";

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
