import { describe, expect, it } from "vitest";
import {
  CALENDAR_COLORS,
  CALENDAR_TYPES,
  CALENDAR_WORDS,
  LOCATION_KINDS,
  PRIORITIES,
  RR_MODES,
  bookingSoon,
  hasBookingPage,
  nextUpWords,
  priorityLabel,
  clockWords,
  durationWords,
  overrideWords,
  priceWords,
  slugify,
  uniqueSlug,
  weekSummary,
} from "@/lib/calendars/words";
import { claimProblems } from "@/lib/funding/claims";

// Settings → Calendars (Task R5a-2): the words the screens show, in one place, each passing claimProblems.
describe("calendar words", () => {
  it("names the four types with one plain line each; class says its booking opens soon (R5c-2), round robin books (R5c-1)", () => {
    expect(CALENDAR_TYPES.map((t) => t.label)).toEqual(["Personal", "Round robin", "Class", "Service menu"]);
    expect(CALENDAR_TYPES.find((t) => t.key === "round_robin")?.explain).toBe("A team shares one link. Each booking goes to the next free person.");
    expect(["personal", "round_robin", "class", "service_menu"].filter((t) => bookingSoon(t))).toEqual(["class"]);
    expect(["personal", "round_robin", "class", "service_menu"].filter((t) => hasBookingPage(t))).toEqual(["personal", "round_robin"]);
  });

  // Task R5c-1: round robin's priorities, its two modes (one plain sentence each) and who gets the next booking
  it("says a member's priority, the two round robin modes and who gets the next booking", () => {
    expect(PRIORITIES).toEqual([{ value: 1, label: "High" }, { value: 2, label: "Medium" }, { value: 3, label: "Low" }]);
    expect([1, 2, 3, 7].map(priorityLabel)).toEqual(["High", "Medium", "Low", "Low"]);
    expect(RR_MODES.map((m) => m.key)).toEqual(["availability", "equal"]);
    // fix round 1 (m12): one plain sentence on each mode
    expect(RR_MODES[0]!.explain).toBe("The free person with the highest priority gets it, and a tie goes to whoever had fewer bookings here in the last 30 days.");
    expect(RR_MODES[1]!.explain).toBe("Everyone gets the same number of bookings over time, and someone who joins starts level with the one who has the fewest.");
    for (const m of RR_MODES) expect(m.explain.split(/[.!?] /)).toHaveLength(1);
    expect(nextUpWords(["Marcus Bell", "Luis Ortega"])).toBe("Who gets the next booking: Marcus Bell, if free at the time booked; then Luis Ortega.");
    expect(nextUpWords(["Marcus Bell", "Luis Ortega", "Dana Reyes"])).toBe("Who gets the next booking: Marcus Bell, if free at the time booked; then Luis Ortega, then Dana Reyes.");
    expect(nextUpWords(["Dana Reyes"])).toBe("Who gets the next booking: Dana Reyes, if free at the time booked.");
    expect(nextUpWords([])).toBe("Who gets the next booking: nobody yet. Add people first.");
  });

  it("makes a link name from a name, and a free one for a copy", () => {
    expect(slugify("  Diagnostic visit (Main) ")).toBe("diagnostic-visit-main");
    expect(slugify("Café & Crème — 2026")).toBe("cafe-creme-2026");
    expect(slugify("!!!")).toBe("");
    expect(slugify("a".repeat(80))).toHaveLength(60);
    expect(slugify(`${"a".repeat(59)} b`)).toBe("a".repeat(59)); // never ends on a dash
    expect(uniqueSlug("maintenance", ["maintenance"])).toBe("maintenance-copy");
    expect(uniqueSlug("maintenance", ["maintenance", "maintenance-copy", "maintenance-copy-2"])).toBe("maintenance-copy-3");
    expect(uniqueSlug("a".repeat(60), [])).toBe(`${"a".repeat(55)}-copy`);
  });

  it("says a week's hours briefly, Monday first, with days of the same hours together", () => {
    const day = (weekday: number, opens = "08:00:00", closes = "17:00:00") => ({ weekday, opens, closes });
    expect(weekSummary([1, 2, 3, 4, 5].map((d) => day(d)).concat(day(6, "09:00", "13:00")))).toBe("Mon–Fri 8:00 AM–5:00 PM, Sat 9:00 AM–1:00 PM");
    expect(weekSummary([day(0, "10:00", "14:00"), day(1, "13:00", "24:00"), day(1, "08:00", "12:00"), day(3)])).toBe(
      "Mon 8:00 AM–12:00 PM and 1:00 PM–midnight, Wed 8:00 AM–5:00 PM, Sun 10:00 AM–2:00 PM",
    );
    expect(weekSummary([day(1), day(3)])).toBe("Mon 8:00 AM–5:00 PM, Wed 8:00 AM–5:00 PM"); // not "Mon–Wed": Tuesday is off
    expect(weekSummary([])).toBe("No hours yet");
    expect(clockWords("00:00")).toBe("12:00 AM");
    expect(clockWords("12:30:00")).toBe("12:30 PM");
    expect([0, 15, 60, 90, 120, 1440, 2880, 10080].map(durationWords)).toEqual(["None", "15 minutes", "1 hour", "1 hour 30 minutes", "2 hours", "1 day", "2 days", "1 week"]);
  });

  it("says a price (none is free) and a special date in words", () => {
    expect(priceWords(null)).toBe("Free");
    expect(priceWords(8900)).toBe("$89");
    expect(priceWords(8950)).toBe("$89.50");
    expect(priceWords(0)).toBe("Free");
    const date = { starts_on: "2026-12-24", ends_on: "2026-12-24", weekday: null, every_2_weeks: false, closed: true, opens: null, closes: null };
    expect(overrideWords(date)).toBe("Dec 24, 2026: closed");
    expect(overrideWords({ ...date, ends_on: "2027-01-02", closed: false, opens: "09:00:00", closes: "13:00:00" })).toBe("Dec 24, 2026 to Jan 2, 2027: 9:00 AM–1:00 PM");
    expect(overrideWords({ ...date, starts_on: "2027-01-08", ends_on: "2027-06-30", every_2_weeks: true })).toBe("Every 2 weeks from Jan 8, 2027 to Jun 30, 2027: closed");
    expect(overrideWords({ ...date, starts_on: "2027-06-01", ends_on: "2027-08-31", weekday: 1, closed: false, opens: "07:00", closes: "15:00" })).toBe(
      "Mondays from Jun 1, 2027 to Aug 31, 2027: 7:00 AM–3:00 PM",
    );
  });

  // Task C200 fix round 1 (M4, EN408): the hints are true. The links are in the Appointment reminders emails (the confirmation, and the
  // 3-day reminder when it goes by email), and each only while that change is open.
  it("the reschedule and cancel hints name the Appointment reminders emails and say each link is there only while that change is open", () => {
    expect(CALENDAR_WORDS.allowRescheduleHint).toBe(
      "After booking, the customer's confirmation page links to a page with this calendar's open times. The Appointment reminders emails (the confirmation, and the 3-day reminder when it goes by email) carry the link only while the booking can still be rescheduled online. Add the Reschedule link to another workflow's message to send it there too.",
    );
    expect(CALENDAR_WORDS.allowCancelHint).toBe(
      "After booking, the customer's confirmation page links to a page to cancel it; the person on the booking is told, and its reminders stop. The Appointment reminders emails (the confirmation, and the 3-day reminder when it goes by email) carry the link only while the booking can still be cancelled online. Add the Cancel link to another workflow's message to send it there too.",
    );
  });

  it("every word on the screens passes claimProblems", () => {
    const all = [
      ...Object.values(CALENDAR_WORDS),
      ...CALENDAR_TYPES.flatMap((t) => [t.label, t.explain]),
      ...LOCATION_KINDS.map((k) => k.label),
      ...CALENDAR_COLORS.map((c) => c.label),
      ...PRIORITIES.map((p) => p.label),
      ...RR_MODES.flatMap((m) => [m.label, m.explain]),
      nextUpWords(["Ana", "Bo"]),
    ];
    expect(all.length).toBeGreaterThan(20);
    for (const text of all) expect(claimProblems(text), text).toEqual([]);
  });
});
