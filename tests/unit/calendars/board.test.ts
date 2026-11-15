import { describe, expect, it } from "vitest";
import {
  agendaName,
  anywayQuestion,
  appointmentName,
  chunk,
  countWords,
  drawn,
  freeLabel,
  freeName,
  BOARD_WORDS,
  bookedWords,
  cardDetail,
  cellPreset,
  freeCells,
  lanes,
  localSpot,
  mayChange,
  memberFor,
  moveAllowed,
  moveCalendars,
  offHours,
  rangeTitle,
  reassignQuestion,
  STATUS_WORDS,
  stepDate,
  timeRange,
  viewDays,
  zoneName,
} from "@/lib/calendars/board";
import { claimProblems } from "@/lib/funding/claims";

// The Calendar page (Task R5a-3): the days each view shows (the week from the client's own week start), the range in words, blocks side by
// side when they overlap, the half-hour cells a free time books from, the closed hours, and the Book anyway questions (EN373).
describe("calendar board", () => {
  it("shows the week from the saved week start, the month in whole weeks, the day alone", () => {
    expect(viewDays("week", "2026-10-22", 0)).toEqual(["2026-10-18", "2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24"]);
    expect(viewDays("week", "2026-10-22", 1)[0]).toBe("2026-10-19");
    expect(viewDays("week", "2026-10-18", 1)[0]).toBe("2026-10-12"); // a Sunday ends a Monday week
    expect(viewDays("day", "2026-10-22", 0)).toEqual(["2026-10-22"]);
    const month = viewDays("month", "2026-10-22", 0);
    expect([month[0], month.at(-1), month.length]).toEqual(["2026-09-27", "2026-10-31", 35]);
    expect(viewDays("month", "2026-05-10", 0)).toHaveLength(42); // May 2026 starts on a Friday: six weeks
    expect(viewDays("month", "2026-02-10", 0)).toHaveLength(28); // February 2026 starts on a Sunday: four weeks
  });

  it("steps a day, a week or a month at a time", () => {
    expect(stepDate("day", "2026-10-31", 1)).toBe("2026-11-01");
    expect(stepDate("week", "2026-10-22", -1)).toBe("2026-10-15");
    expect(stepDate("month", "2026-01-31", 1)).toBe("2026-02-01");
    expect(stepDate("month", "2026-01-15", -1)).toBe("2025-12-01");
  });

  it("names the range as the mockup does", () => {
    expect(rangeTitle("week", viewDays("week", "2026-10-22", 0), "2026-10-22")).toBe("Oct 18 – 24, 2026");
    expect(rangeTitle("week", viewDays("week", "2026-10-29", 0), "2026-10-29")).toBe("Oct 25 – 31, 2026");
    expect(rangeTitle("week", viewDays("week", "2026-09-30", 0), "2026-09-30")).toBe("Sep 27 – Oct 3, 2026");
    expect(rangeTitle("week", viewDays("week", "2026-12-31", 0), "2026-12-31")).toBe("Dec 27, 2026 – Jan 2, 2027");
    expect(rangeTitle("day", ["2026-10-22"], "2026-10-22")).toBe("Thursday, October 22, 2026");
    expect(rangeTitle("month", viewDays("month", "2026-10-22", 0), "2026-10-22")).toBe("October 2026");
  });

  it("reads a time in the client's zone as its day and minute, and a span in words", () => {
    expect(localSpot("2026-10-22T13:00:00Z", "America/Chicago")).toEqual({ day: "2026-10-22", min: 480 });
    expect(localSpot("2026-10-23T04:30:00Z", "America/Chicago")).toEqual({ day: "2026-10-22", min: 23 * 60 + 30 });
    expect(timeRange("2026-10-22T13:00:00Z", "2026-10-22T14:00:00Z", "America/Chicago")).toBe("8:00 to 9:00 AM");
    expect(timeRange("2026-10-22T16:30:00Z", "2026-10-22T17:15:00Z", "America/Chicago")).toBe("11:30 AM to 12:15 PM");
  });

  it("puts overlapping blocks side by side, each cluster on its own", () => {
    const placed = lanes([
      { id: 1, startMin: 480, endMin: 540 },
      { id: 2, startMin: 480, endMin: 600 },
      { id: 3, startMin: 540, endMin: 570 },
      { id: 4, startMin: 700, endMin: 760 },
    ]);
    expect(placed.map((p) => [p.id, p.lane, p.lanes])).toEqual([[2, 0, 2], [1, 1, 2], [3, 1, 2], [4, 0, 1]]);
  });

  it("lays out and keeps free times off a short appointment by the size it is drawn, 24 px at least (fix round 2, m2)", () => {
    const short = [{ id: 1, startMin: 540, endMin: 555 }, { id: 2, startMin: 555, endMin: 570 }]; // 9:00-9:15 and 9:15-9:30
    expect(drawn(short).map((b) => b.endMin)).toEqual([573, 588]); // each drawn 33 minutes: its 24 px and the 2 px between blocks
    expect(lanes(drawn(short)).map((b) => [b.id, b.lane, b.lanes])).toEqual([[1, 0, 2], [2, 1, 2]]); // side by side, neither hidden
    const slot = (min: number) => ({ day: "2026-10-23", min, startsAt: `t${min}`, calendarId: 2, member: "dana" });
    expect(freeCells([slot(570), slot(600)], drawn([{ day: "2026-10-23", startMin: 540, endMin: 555 }])).map((c) => c.min)).toEqual([600]); // 9:30 is under the block
  });

  it("makes one half-hour cell per free time, with every calendar free then, and none under an appointment", () => {
    const slot = (day: string, min: number, calendarId: number, member: string) => ({ day, min, startsAt: `${day}T${min}`, calendarId, member });
    const cells = freeCells(
      [slot("2026-10-23", 840, 2, "dana"), slot("2026-10-23", 840, 3, "luis"), slot("2026-10-23", 855, 2, "dana"), slot("2026-10-23", 540, 2, "dana"), slot("2026-10-23", 600, 3, "luis")],
      [{ day: "2026-10-23", startMin: 570, endMin: 630 }],
    );
    expect(cells).toEqual([
      { day: "2026-10-23", min: 540, startsAt: "2026-10-23T540", options: [{ calendarId: 2, member: "dana" }] },
      { day: "2026-10-23", min: 840, startsAt: "2026-10-23T840", options: [{ calendarId: 2, member: "dana" }, { calendarId: 3, member: "luis" }] },
    ]);
  });

  it("shades the hours the business is closed, and a whole day it does not open", () => {
    const hours = [{ weekday: 1, opens: "08:00:00", closes: "17:00:00" }];
    expect(offHours(hours, 1, 420, 1140)).toEqual({ closed: false, blocks: [{ from: 420, to: 480 }, { from: 1020, to: 1140 }] });
    expect(offHours(hours, 0, 420, 1140)).toEqual({ closed: true, blocks: [{ from: 420, to: 1140 }] });
    expect(offHours([], 0, 420, 1140)).toEqual({ closed: false, blocks: [] }); // no business hours set: nothing shaded
  });

  it("asks Book anyway with the reason and the calendar's own numbers", () => {
    const cal = { name: "Install estimate", minNoticeMin: 120, maxDaysAhead: 60 };
    expect(anywayQuestion("BK014", cal, "Northside")).toBe("That time is outside Install estimate's booking hours. Book anyway?");
    expect(anywayQuestion("BK015", cal, "Northside")).toBe("Northside is closed that day. Book anyway?");
    expect(anywayQuestion("BK016", cal, "Northside")).toBe("That is sooner than Install estimate's 2 hours of notice. Book anyway?");
    expect(anywayQuestion("BK017", cal, "Northside")).toBe("That is more than 60 days ahead, further than Install estimate takes bookings. Book anyway?");
    expect(anywayQuestion("BK018", cal, "Northside")).toBe("Install estimate is fully booked that day. Book anyway?");
  });

  it("names a zone as people say it (fix round 1, M1: the Book dialog and Record a past visit say whose time it is)", () => {
    expect(zoneName("America/Chicago", "longGeneric")).toBe("Central Time");
    expect(zoneName("America/Chicago", "shortGeneric")).toBe("CT");
  });

  it("knows who may change an appointment, as the database's appointment_may_change does (fix round 1, EN386 (3))", () => {
    const staff = { admin: false, me: "dana", calendars: [2] };
    expect(mayChange({ calendarId: 2, assignedUserId: "luis" }, staff)).toBe(true); // a calendar they are on
    expect(mayChange({ calendarId: 3, assignedUserId: "dana" }, staff)).toBe(true); // their own
    expect(mayChange({ calendarId: null, assignedUserId: null }, staff)).toBe(true); // made before calendars
    expect(mayChange({ calendarId: 3, assignedUserId: "luis" }, staff)).toBe(false);
    expect(mayChange({ calendarId: null, assignedUserId: "luis" }, staff)).toBe(false);
    expect(mayChange({ calendarId: 3, assignedUserId: "luis" }, { ...staff, admin: true })).toBe(true);
  });

  it("names a free time and an appointment starting with the words on screen (fix round 1, M2: WCAG 2.5.3 label in name)", () => {
    const cell = { day: "2026-10-23", min: 840, startsAt: "2026-10-23T19:00:00.000Z", options: [{ calendarId: 2, member: "dana" }] };
    const who = { calendars: new Map([[2, "Install estimate"]]), emails: new Map([["dana", "dana@example.test"]]) };
    expect(freeLabel(cell, "America/Chicago")).toBe("Book 2:00 PM");
    expect(freeName(cell, "America/Chicago", who)).toBe("Book 2:00 PM, Friday, October 23: Install estimate with dana@example.test");
    const a = {
      title: "Diagnostic visit", status: "booked", statusName: "Booked", day: "2026-10-22", when: "8:00 to 9:00 AM", startsAt: "2026-10-22T13:00:00.000Z",
      contact: { id: 1, name: "Terrence Sandoval", phone: null, email: null }, calendar: { id: 2, name: "Diagnostic visit", color: "blue" },
      person: { userId: "m", email: "marcus@example.test" },
    };
    expect(appointmentName(a)).toBe("Terrence Sandoval, Diagnostic visit, Thursday, October 22, 8:00 to 9:00 AM, with marcus@example.test, booked");
    expect(agendaName(a, "America/Chicago")).toBe("8:00 AM, Terrence Sandoval, Diagnostic visit, Thursday, October 22, 8:00 to 9:00 AM, with marcus@example.test, booked");
    // Task R5c-1 (C193): an appointment whose person left the account is flagged in its name too
    expect(appointmentName({ ...a, left: true })).toBe("Terrence Sandoval, Diagnostic visit, Thursday, October 22, 8:00 to 9:00 AM, assigned to someone who left this account, booked");
    // Task R5d-4: its status as the client says it (one of its own, or a renamed main status)
    expect(appointmentName({ ...a, statusName: "On the way" })).toBe("Terrence Sandoval, Diagnostic visit, Thursday, October 22, 8:00 to 9:00 AM, with marcus@example.test, on the way");
  });

  // UI-1 (EN858): a card names the service and the contact, never the person's email; the filter's choice says what it means
  it("a card's line beside the time is the service, else the title under the contact's name", () => {
    const base = { title: "Furnace tune-up", contact: { id: 1, name: "Terrence Sandoval", phone: null, email: null }, service: null };
    expect(cardDetail({ ...base, service: { id: 4, name: "Diagnostic visit", price: "$89" } })).toBe("Diagnostic visit");
    expect(cardDetail(base)).toBe("Furnace tune-up");
    expect(cardDetail({ ...base, contact: null })).toBeNull(); // the title already leads the card
    const a = {
      title: "Furnace tune-up", status: "booked", statusName: "Booked", day: "2026-10-22", when: "8:00 to 9:00 AM", startsAt: "2026-10-22T13:00:00.000Z",
      contact: base.contact, calendar: { id: 2, name: "Service menu", color: "blue" }, person: { userId: "m", email: "marcus@example.test" },
      service: { id: 4, name: "Diagnostic visit", price: "$89" },
    };
    expect(appointmentName(a)).toBe("Terrence Sandoval, Diagnostic visit, Service menu, Thursday, October 22, 8:00 to 9:00 AM, with marcus@example.test, booked");
    expect(BOARD_WORDS.noCalendar).toBe("Not on a calendar");
  });

  it("reads ids in chunks, and says when a view stopped at its cap (fix round 1, M5)", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 200)).toEqual([]);
    expect(countWords("week", 14, 1, false)).toBe("14 appointments · 1 no-show");
    expect(countWords("week", 1000, 0, true)).toBe("The first 1,000 appointments: narrow the calendars or people to see the rest");
    expect(countWords("list", 500, 0, true)).toBe("The first 500 appointments: narrow the dates to see the rest");
  });

  it("moves an appointment on its own calendar, even one this member cannot book on (fix round 1, M8: taken when Move opens)", () => {
    const booking = [{ id: 2, name: "Install estimate", color: "violet", type: "personal", minNoticeMin: 0, maxDaysAhead: 60, lengthMin: 60, services: [], members: [{ userId: "dana", email: "d@x" }] }];
    expect(moveCalendars(booking, { calendar: { id: 2, name: "Install estimate", color: "violet" }, person: { userId: "dana", email: "d@x" }, minutes: 45 })).toBe(booking);
    expect(moveCalendars(booking, { calendar: { id: 9, name: "Diagnostic visit", color: "blue" }, person: { userId: "luis", email: "l@x" }, minutes: 60 })).toEqual([
      { id: 9, name: "Diagnostic visit", color: "blue", type: "personal", minNoticeMin: 0, maxDaysAhead: 365, lengthMin: 60, services: [], members: [{ userId: "luis", email: "l@x" }] },
    ]);
  });

  it("says how an appointment was booked", () => {
    expect(bookedWords("staff", "2026-10-20T15:00:00Z", "America/Chicago")).toBe("Booked by the team on Tue, Oct 20.");
    expect(bookedWords("google", "2026-10-20T15:00:00Z", "America/Chicago")).toBe("From Google Calendar, Tue, Oct 20.");
  });

  it("every word passes claimProblems", () => {
    const cal = { name: "Visit", minNoticeMin: 60, maxDaysAhead: 30 };
    const words = [
      ...Object.values(BOARD_WORDS),
      ...Object.values(STATUS_WORDS),
      countWords("week", 1000, 0, true),
      countWords("list", 500, 0, true),
      ...["BK014", "BK015", "BK016", "BK017", "BK018"].map((code) => anywayQuestion(code, cal, "Northside")),
      ...["BK014", "BK015", "BK018", "BK999"].map((code) => reassignQuestion(code, "dana@example.test", "Northside")),
      ...["staff", "booking_page", "ai", "google", "calendly", "calcom"].map((via) => bookedWords(via, "2026-10-20T15:00:00Z", "UTC")),
    ];
    expect(words.flatMap((w) => claimProblems(w))).toEqual([]);
  });
});

// Task R5c-1 fix round 1
describe("round robin on the Calendar (fix round 1)", () => {
  it("m10: a free cell of one person books that person; a cell several people share lets the calendar choose", () => {
    const cell = (options: { calendarId: number; member: string }[]) => ({ day: "2026-11-02", min: 600, startsAt: "2026-11-02T16:00:00.000Z", options });
    expect(cellPreset(cell([{ calendarId: 2, member: "luis" }]))).toEqual({ calendarId: 2, startsAt: "2026-11-02T16:00:00.000Z", member: "luis" });
    expect(cellPreset(cell([{ calendarId: 2, member: "luis" }, { calendarId: 2, member: "marcus" }]))).toEqual({ calendarId: 2, startsAt: "2026-11-02T16:00:00.000Z" });
    expect(cellPreset(cell([{ calendarId: 2, member: "luis" }, { calendarId: 3, member: "dana" }]))).toEqual({ calendarId: 2, startsAt: "2026-11-02T16:00:00.000Z", member: "luis" });
    const rr = { id: 2, type: "round_robin" };
    const pinned = { calendarId: 2, startsAt: "2026-11-02T16:00:00.000Z", member: "luis" };
    expect(memberFor(rr, "2026-11-02T16:00:00.000Z", "marcus", pinned)).toBe("luis"); // the cell's own person, pinned
    expect(memberFor(rr, "2026-11-02T17:00:00.000Z", "marcus", pinned)).toBeNull(); // another time: the calendar's order
    expect(memberFor(rr, "2026-11-02T16:00:00.000Z", "marcus", undefined)).toBeNull();
    expect(memberFor(rr, "other", "marcus", pinned)).toBeNull();
    expect(memberFor({ id: 4, type: "personal" }, "2026-11-02T16:00:00.000Z", "dana", pinned)).toBe("dana"); // other types: the time's person
  });

  it("m7: a booking whose person left offers Reassign, not Move", () => {
    const base = { canChange: true, open: true, calendarActive: true, assigned: true, left: false };
    expect(moveAllowed(base)).toBe(true);
    expect(moveAllowed({ ...base, left: true })).toBe(false);
    expect(moveAllowed({ ...base, calendarActive: false })).toBe(false);
    expect(moveAllowed({ ...base, open: false })).toBe(false);
  });

  it("m1: why a reassign is outside the calendar's rules, and Assign anyway", () => {
    expect(reassignQuestion("BK014", "dana@example.test", "Northside")).toBe("That time is outside dana@example.test's hours on this calendar. Assign anyway?");
    expect(reassignQuestion("BK015", "dana@example.test", "Northside")).toBe("Northside is closed that day. Assign anyway?");
    expect(reassignQuestion("BK018", "dana@example.test", "Northside")).toBe("dana@example.test already has their most bookings that day. Assign anyway?");
  });
});
