// Google Calendar (engine Task 22): which events of the client's calendar become appointments (mapCalendarEvent), the event id this app
// gives the events it makes (EN105), the sync cursor, and Calendar's errors as codes (task-22-verify.md rows 3b, 5, 20, 29-33). No test
// reaches Google.
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { PERMANENT_CODES } from "@/lib/automation/errors";
import { calendarError, eventId, mapCalendarEvent, readCursor, syncRows } from "@/lib/connectors/google/calendar";
import { GOOGLE_SCOPES, notAllowedLine, SCOPE_FAILURES } from "@/lib/connectors/google/spec";

const contacts = new Map([["ana@example.test", 41]]);
const timed = { start: { dateTime: "2026-10-20T15:00:00-05:00" }, end: { dateTime: "2026-10-20T16:00:00-05:00" } };

test("mapCalendarEvent skips a personal event: not made by this app and no guest who is a contact", () => {
  expect(mapCalendarEvent({ id: "dentist1", status: "confirmed", summary: "Dentist", ...timed }, contacts)).toBeNull();
  expect(mapCalendarEvent({ id: "lunch1", status: "confirmed", summary: "Lunch", attendees: [{ email: "friend@example.test" }], ...timed }, contacts)).toBeNull();
  // a cancelled event of someone else's that was never imported carries only its id: nothing to cancel, so the poll ignores it in the database
  expect(mapCalendarEvent({ id: "dentist1", status: "cancelled" }, contacts)).toEqual({ external_id: "dentist1", cancelled: true });
});

test("mapCalendarEvent links a guest who is a contact and keeps the external id", () => {
  const event = { id: "abc123def", status: "tentative", summary: "Kitchen estimate", attendees: [{ email: "owner@client.example.test", self: true }, { email: "ANA@Example.test" }], ...timed };
  expect(mapCalendarEvent(event, contacts)).toEqual({
    external_id: "abc123def",
    contact_id: 41,
    title: "Kitchen estimate",
    starts_at: "2026-10-20T20:00:00.000Z",
    ends_at: "2026-10-20T21:00:00.000Z",
    cancelled: false,
  });
});

test("mapCalendarEvent cancels a cancelled event, which carries only its id", () => {
  expect(mapCalendarEvent({ id: "abc123def", status: "cancelled" }, contacts)).toEqual({ external_id: "abc123def", cancelled: true });
  // one this app made is matched to its own appointment by the id it gave the event (EN105)
  expect(mapCalendarEvent({ id: eventId(7, 42), status: "cancelled" }, contacts)).toEqual({ external_id: "trc7a42", client_id: 7, appointment_id: 42, cancelled: true });
});

test("an event this app made updates its own appointment, guests or not", () => {
  const event = { id: eventId(7, 42), status: "confirmed", summary: "Moved", extendedProperties: { private: { trifecta: "7.42" } }, ...timed };
  expect(mapCalendarEvent(event, new Map())).toEqual({
    external_id: "trc7a42",
    client_id: 7,
    appointment_id: 42,
    title: "Moved",
    starts_at: "2026-10-20T20:00:00.000Z",
    ends_at: "2026-10-20T21:00:00.000Z",
    cancelled: false,
  });
  // our id without our mark (a copy someone made of it) is not ours
  expect(mapCalendarEvent({ ...event, extendedProperties: undefined }, new Map())).toBeNull();
});

test("a title loses sensitive numbers, is cut to 200 characters, and an empty one reads Appointment", () => {
  const long = mapCalendarEvent({ id: "e1", status: "confirmed", summary: `Call about card 4111 1111 1111 1111 ${"x".repeat(300)}`, attendees: [{ email: "ana@example.test" }], ...timed }, contacts);
  expect(long?.title).not.toContain("4111");
  expect(long?.title?.length).toBeLessThanOrEqual(200);
  expect(mapCalendarEvent({ id: "e2", status: "confirmed", summary: "  ", attendees: [{ email: "ana@example.test" }], ...timed }, contacts)?.title).toBe("Appointment");
});

test("an all-day event, or one that ends before it starts, is not an appointment", () => {
  const guest = { attendees: [{ email: "ana@example.test" }] };
  expect(mapCalendarEvent({ id: "e1", status: "confirmed", start: { date: "2026-10-20" }, end: { date: "2026-10-21" }, ...guest }, contacts)).toBeNull();
  expect(mapCalendarEvent({ id: "e2", status: "confirmed", start: timed.end, end: timed.start, ...guest }, contacts)).toBeNull();
  expect(mapCalendarEvent(null, contacts)).toBeNull();
  expect(mapCalendarEvent({ status: "confirmed", ...timed, ...guest }, contacts)).toBeNull();
});

test("the event id is Google's base32hex, 5 to 1024 characters, made from the ids alone (EN105)", () => {
  expect(eventId(7, 42)).toBe("trc7a42");
  expect(eventId(123456789, 987654321)).toMatch(/^[a-v0-9]{5,1024}$/);
});

test("the cursor holds a sync token and a page token; anything else starts a full sync", () => {
  expect(readCursor(JSON.stringify({ s: "sync", p: "page" }))).toEqual({ s: "sync", p: "page" });
  expect(readCursor(JSON.stringify({ p: "page" }))).toEqual({ p: "page" });
  expect(readCursor(null)).toEqual({});
  expect(readCursor("not json")).toEqual({});
  expect(readCursor(JSON.stringify({ s: 5 }))).toEqual({});
});

test("Calendar's errors by their reason: a 410 resync, rate limits, quota and the rest", () => {
  const body = (reason: string) => ({ error: { errors: [{ reason }] } });
  expect(calendarError(410, body("fullSyncRequired"))).toBe("CALENDAR_SYNC_RESET");
  expect(calendarError(410, body("deleted"))).toBeNull(); // deleting an already-deleted event is not a sync reset (verify row 5)
  expect(calendarError(403, body("rateLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(calendarError(403, body("userRateLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(calendarError(429, body("rateLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(calendarError(403, body("quotaExceeded"))).toBe("CALENDAR_QUOTA_EXCEEDED");
  expect(calendarError(409, body("duplicate"))).toBe("CALENDAR_EXISTS");
  expect(calendarError(500, body("backendError"))).toBeNull();
  // the abuse limit is never retried; any other 403 is a permission the owner must fix
  expect(PERMANENT_CODES.has("CALENDAR_QUOTA_EXCEEDED")).toBe(true);
  expect(PERMANENT_CODES.has("CALENDAR_HTTP_403")).toBe(true);
});

test("a Gmail or Calendar permission failure takes away that permission only (carry 8b)", () => {
  expect(SCOPE_FAILURES.GMAIL_SCOPE_MISSING).toBe(GOOGLE_SCOPES.gmail);
  expect(SCOPE_FAILURES.GMAIL_HTTP_401).toBe(GOOGLE_SCOPES.gmail);
  expect(SCOPE_FAILURES.CALENDAR_SCOPE_MISSING).toBe(GOOGLE_SCOPES.calendar);
  expect(SCOPE_FAILURES.CALENDAR_HTTP_401).toBe(GOOGLE_SCOPES.calendar);
  // Task R5b-1: a refusal of busy times takes only the busy permission away, never Gmail or calendar events
  for (const code of ["BUSY_SCOPE_MISSING", "BUSY_HTTP_401", "BUSY_HTTP_403"]) expect(SCOPE_FAILURES[code]).toBe(GOOGLE_SCOPES.busy);
  // a refresh token Google stopped is the whole connection's
  expect(SCOPE_FAILURES.GOOGLE_AUTH_REVOKED).toBeUndefined();
});

test("a connected Google card says what it is not allowed to do, and how to allow it", () => {
  expect(notAllowedLine([GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.busy])).toBeNull();
  expect(notAllowedLine([GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.busy])).toBe("Not allowed: send email from Gmail. Connect Google again to allow it.");
  // Task R5b-1: a connection made before busy times reads what a reconnect adds
  expect(notAllowedLine([GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar])).toBe("Not allowed: keep busy times in Google Calendar out of booking times. Connect Google again to allow it.");
  expect(notAllowedLine([])).toBe("Not allowed: send email from Gmail, add events to Google Calendar, keep busy times in Google Calendar out of booking times. Connect Google again to allow them.");
});

// Review M3: a full sync reads the whole calendar, years back; a visit that is already over is not brought in as booked.
test("a quiet full sync leaves out events that have already ended; a change after it does not", () => {
  const now = Date.parse("2026-10-20T12:00:00Z");
  const at = (iso: string) => ({ start: { dateTime: iso }, end: { dateTime: new Date(Date.parse(iso) + 3_600_000).toISOString() } });
  const guest = { status: "confirmed", attendees: [{ email: "ana@example.test" }] };
  const items = [
    { id: "past00001", ...guest, ...at("2025-03-01T15:00:00Z") },
    { id: "now000001", ...guest, ...at("2026-10-20T11:30:00Z") }, // still on (ends 12:30)
    { id: "next00001", ...guest, ...at("2026-10-27T15:00:00Z") },
    { id: "gone00001", status: "cancelled" },
  ];
  expect(syncRows(items, contacts, 7, true, now).map((row) => row.external_id)).toEqual(["now000001", "next00001", "gone00001"]);
  expect(syncRows(items, contacts, 7, false, now).map((row) => row.external_id)).toEqual(["past00001", "now000001", "next00001", "gone00001"]);
  // an event that says it is another client's is not this client's to change
  expect(syncRows([{ id: eventId(8, 42), status: "cancelled" }], contacts, 7, false, now)).toEqual([]);
});
