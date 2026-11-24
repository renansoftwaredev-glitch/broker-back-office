import { createHmac } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { bookingLink, changeToken, eventUid } from "@/lib/booking/links";
import { bookingEvent, BOOKING_WORDS, CALENDAR_APPS, changePaths, googleCalendarUrl, hoursWords, icsText, moveSequence } from "@/lib/booking/words";
import { embedCode } from "@/lib/calendars/words";
import { claimProblems } from "@/lib/funding/claims";

// Task R5b-3: after a booking: the calendar file and Google Calendar's link (the booker's own facts and the business's only), the change
// links' token (one per appointment, the server's), the event's UID, the link {{business.booking_link}} points to, and the embed code.

afterEach(() => vi.unstubAllEnvs());

const event = bookingEvent({
  uid: "0123456789abcdef0123456789abcdef@app.example.test", startsAt: "2026-10-26T15:00:00.000Z", endsAt: "2026-10-26T16:30:00.000Z",
  service: "Diagnostic visit", business: "Northside Heating & Air, Inc.", place: "2930 W Fenmore St; Unit 4, Chicago", phone: "+13125550100",
});

test("the calendar file: one event, its times in UTC, escaped text, CRLF lines of at most 75 octets", () => {
  const ics = icsText(event, new Date("2026-10-24T12:00:00.000Z"));
  expect(ics.endsWith("\r\n")).toBe(true);
  const lines = ics.split("\r\n").slice(0, -1);
  expect(lines.slice(0, 6)).toEqual(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Booking page//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT"]);
  const unfolded = ics.replace(/\r\n /g, "");
  expect(unfolded).toContain("\r\nUID:0123456789abcdef0123456789abcdef@app.example.test\r\nSEQUENCE:0\r\n");
  expect(unfolded).toContain("\r\nDTSTAMP:20261024T120000Z\r\nDTSTART:20261026T150000Z\r\nDTEND:20261026T163000Z\r\n");
  expect(unfolded).toContain("\r\nSUMMARY:Diagnostic visit with Northside Heating & Air\\, Inc.\r\n");
  expect(unfolded).toContain("\r\nLOCATION:2930 W Fenmore St\\; Unit 4\\, Chicago\r\n");
  expect(unfolded).toContain("\r\nDESCRIPTION:Booked with Northside Heating & Air\\, Inc. To change it\\, call (312) 555-0100.\r\n");
  expect(lines.at(-1)).toBe("END:VCALENDAR");
  for (const line of lines) expect(new TextEncoder().encode(line).length, line).toBeLessThanOrEqual(75);
  // a long line folds on a character, never inside one (é is two octets)
  const long = icsText({ ...event, summary: "é".repeat(60) }, new Date(0));
  const summary = long.split("\r\n").filter((l, i, all) => l.startsWith("SUMMARY:") || (l.startsWith(" ") && all[i - 1]?.startsWith("SUMMARY:")));
  expect(summary.map((l) => l.replace(/^ /, "")).join("").slice("SUMMARY:".length)).toBe("é".repeat(60));
  expect(icsText({ ...event, description: "two\nlines" }).replace(/\r\n /g, "")).toContain("DESCRIPTION:two\\nlines");
});

test("nothing of anyone but the business and the booker", () => {
  expect(bookingEvent({ uid: "u", startsAt: event.startsAt, endsAt: event.endsAt, service: "Visit", business: "A", place: "In person", phone: null }).description).toBe("Booked with A.");
  expect(Object.keys(event).sort()).toEqual(["description", "endsAt", "location", "sequence", "startsAt", "summary", "uid"]);
});

test("fix round 1 (m7): a moved booking's file keeps the UID and carries a higher SEQUENCE with every move", () => {
  const first = moveSequence(Date.parse("2026-10-25T14:00:00.000Z"));
  const second = moveSequence(Date.parse("2026-10-25T14:00:01.000Z"));
  expect(first).toBe(25_711_200); // seconds since 2026-01-01 UTC
  expect(second).toBe(first + 1);
  expect(moveSequence(Date.UTC(2094, 0, 1))).toBeLessThan(2 ** 31); // a 32-bit integer, as calendar apps read it
  expect(moveSequence(0)).toBe(1); // never 0 (the booking's own) nor below
  const sequenceOf = (ics: string) => ics.match(/\r\nUID:([^\r]+)\r\nSEQUENCE:(\d+)\r\n/)!.slice(1);
  const moved = { ...event, sequence: first, startsAt: "2026-10-27T15:00:00.000Z", endsAt: "2026-10-27T16:30:00.000Z" };
  expect([sequenceOf(icsText(event)), sequenceOf(icsText(moved)), sequenceOf(icsText({ ...moved, sequence: second }))]).toEqual([
    [event.uid, "0"], [event.uid, String(first)], [event.uid, String(second)],
  ]);
  expect(bookingEvent({ uid: "u", sequence: first, startsAt: event.startsAt, endsAt: event.endsAt, service: "Visit", business: "A", place: "In person", phone: null }).sequence).toBe(first);
});

test("Google Calendar's link carries the same facts, in UTC", () => {
  const url = new URL(googleCalendarUrl(event));
  expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    action: "TEMPLATE", text: "Diagnostic visit with Northside Heating & Air, Inc.", dates: "20261026T150000Z/20261026T163000Z",
    details: "Booked with Northside Heating & Air, Inc. To change it, call (312) 555-0100.", location: "2930 W Fenmore St; Unit 4, Chicago",
  });
});

test("the change links: one token per appointment, the server's HMAC of its ids and its own key (SEC-1), 43 characters", () => {
  const secret = "s".repeat(32);
  const key = "ab".repeat(32);
  const a = changeToken(7, 41, key, secret);
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(changeToken(7, 41, key, secret)).toBe(a); // the booking page and every message give the same link
  const others = [changeToken(7, 42, key, secret), changeToken(8, 41, key, secret), changeToken(7, 41, "cd".repeat(32), secret), changeToken(7, 41, null, secret), changeToken(7, 41, key, "t".repeat(32))];
  expect(others.includes(a)).toBe(false); // the secret alone no longer makes the link: the key is the appointment's, in the database
  // an appointment linked before SEC-1 has no key: its link is the old HMAC of the ids, so the links already sent keep working
  expect(changeToken(7, 41, null, secret)).toBe(createHmac("sha256", secret).update("b.7.41").digest("base64url"));
  expect(() => changeToken(7, 41, key, "short")).toThrow("LINK_SECRET_MISSING");
  expect(changePaths(a)).toEqual({ reschedule: `/b/reschedule/${a}`, cancel: `/b/cancel/${a}` });
});

test("the event's UID is stable for the booking and is not its token", () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  const token = "T".repeat(43);
  expect(eventUid(token)).toMatch(/^[0-9a-f]{32}@app\.example\.test$/);
  expect(eventUid(token)).toBe(eventUid(token));
  expect(eventUid(token)).not.toContain(token);
  vi.stubEnv("APP_URL", "");
  expect(eventUid(token)).toMatch(/@booking\.invalid$/); // never throws after a booking is made
});

test("{{business.booking_link}}: the default booking page on the app's address, else the saved link", () => {
  vi.stubEnv("APP_URL", "https://app.example.test/");
  expect(bookingLink("/b/northside/diagnostic-visit", "https://book.example.test")).toBe("https://app.example.test/b/northside/diagnostic-visit");
  expect(bookingLink(null, "https://book.example.test")).toBe("https://book.example.test");
  expect(bookingLink(null, null)).toBeNull();
});

test("the embed code: an iframe of the calendar's page, named for screen readers, as wide as its place", () => {
  expect(embedCode("https://app.example.test/b/northside/diagnostic-visit", 'Book "Diagnostic visit" <now>')).toBe(
    '<iframe src="https://app.example.test/b/northside/diagnostic-visit" title="Book &quot;Diagnostic visit&quot; &lt;now&gt;" loading="lazy" style="width:100%;min-height:760px;border:0"></iframe>',
  );
});

test("the policy's words, and the calendar apps' names pass claimProblems", () => {
  expect([hoursWords(1), hoursWords(2), hoursWords(24), hoursWords(36), hoursWords(48), hoursWords(168)]).toEqual(["1 hour", "2 hours", "24 hours", "36 hours", "2 days", "7 days"]);
  expect(BOOKING_WORDS.changeUntil(24)).toBe("You can reschedule or cancel online until 24 hours before.");
  expect(BOOKING_WORDS.cancelUntil(0)).toBe("You can cancel online until it starts.");
  for (const words of Object.values(CALENDAR_APPS)) expect(claimProblems(words), words).toEqual([]);
});
