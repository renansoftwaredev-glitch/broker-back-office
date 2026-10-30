// Google write-back (Task R5b-4): the event this app writes for its own appointment (writtenId, eventBody), the poll and busy times
// leaving those events out, and Calendar's write errors as codes, as Google documents them (developers.google.com/workspace/calendar/
// api/v3/reference/events/insert, .../patch, .../delete and .../guides/errors, read 2026-10-25). No test reaches Google.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { eventBusy } from "@/lib/connectors/google/busy";
import { conferenceOf, eventBody, eventId, mapCalendarEvent, meetingOf, ownEvent, type WriteJob, writeError, writtenId } from "@/lib/connectors/google/calendar";
import { GOOGLE_SCOPES, SCOPE_FAILURES } from "@/lib/connectors/google/spec";

const job = (extra: Partial<WriteJob> = {}): WriteJob => ({
  client_id: 7,
  appointment_id: 42,
  event_id: null,
  status: "booked",
  starts_at: "2026-10-27T15:00:00+00:00",
  ends_at: "2026-10-27T16:00:00+00:00",
  time_zone: "America/Denver",
  client_zone: "America/Chicago",
  service: "Furnace tune-up",
  location: "12 Main St",
  first_name: "Pat",
  person: "Sam Staff",
  person_email: null,
  own: false,
  invite: false,
  event_user: null,
  writer: null,
  target_on: true,
  holder_on: false,
  video: false,
  meeting_url: null,
  ...extra,
});
const error = (status: number, reason: string) => ({ error: { code: status, errors: [{ domain: "global", reason }] } });

beforeEach(() => vi.stubEnv("APP_URL", "https://app.example.test"));
afterEach(() => vi.unstubAllEnvs());

test("writtenId: Google's base32hex from the ids alone, its own prefix, never the workflow step's id", () => {
  expect(writtenId(7, 42)).toBe("trb7a42");
  expect(writtenId(7, 42)).toMatch(/^[a-v0-9]{5,1024}$/);
  expect(writtenId(7, 42)).not.toBe(eventId(7, 42));
  expect(writtenId(123456789012, 987654321098)).toMatch(/^[a-v0-9]{5,1024}$/);
});

test("ownEvent: the app's events for this client, the step's and the written ones; another client's are not", () => {
  expect(ownEvent(writtenId(7, 42), 7)).toBe(true);
  expect(ownEvent(eventId(7, 42), 7)).toBe(true);
  expect(ownEvent(writtenId(8, 42), 7)).toBe(false);
  expect(ownEvent("trb7a", 7)).toBe(false);
});

test("the poll never imports a written event: not as a booking, not as a cancel", () => {
  const contacts = new Map([["sam@example.test", 41]]);
  const timed = { start: { dateTime: "2026-10-27T15:00:00Z" }, end: { dateTime: "2026-10-27T16:00:00Z" } };
  // its guest is someone who is also a contact, which would book an appointment for any other event
  expect(mapCalendarEvent({ id: writtenId(7, 42), status: "confirmed", summary: "Visit", attendees: [{ email: "sam@example.test" }], ...timed }, contacts)).toBeNull();
  expect(mapCalendarEvent({ id: writtenId(7, 42), status: "cancelled" }, contacts)).toBeNull();
  // the step's own event still comes in, as before (Task 22)
  expect(mapCalendarEvent({ id: eventId(7, 42), status: "cancelled" }, contacts)).toMatchObject({ appointment_id: 42, cancelled: true });
});

test("busy times leave a written event out: its appointment holds the time already", () => {
  const items = [{ id: writtenId(7, 42), status: "confirmed", start: { dateTime: "2026-10-27T15:00:00Z" }, end: { dateTime: "2026-10-27T16:00:00Z" } }];
  expect(eventBusy(items, 7, "UTC")).toEqual([]);
  expect(eventBusy(items, 8, "UTC")).toHaveLength(1); // another client's appointment in the same account still blocks
});

test("eventBody, someone else booked: the service, the person and the contact's first name, in the appointment's zone", () => {
  const body = eventBody(job());
  expect(body.summary).toBe("Furnace tune-up — Sam Staff — Pat");
  expect(body.start).toEqual({ dateTime: "2026-10-27T15:00:00.000Z", timeZone: "America/Denver" });
  expect(body.end).toEqual({ dateTime: "2026-10-27T16:00:00.000Z", timeZone: "America/Denver" });
  expect(body.location).toBe("12 Main St");
  expect(body.attendees).toEqual([]);
  expect(body.status).toBe("confirmed"); // a cancelled event written again comes back (Google: the organizer's cancelled events can be undeleted)
  expect(body.extendedProperties).toEqual({ private: { trifecta_appointment_id: "42" } });
  // the day in the client's zone (Chicago), and the appointment opened
  expect(body.description).toBe(
    "Customer: Pat\nService: Furnace tune-up\nOpen the appointment: https://app.example.test/clients/7/calendar?view=day&date=2026-10-27&open=42",
  );
});

test("eventBody: the connected account's own booking leaves the person out; no first name, no customer line; no location, none", () => {
  expect(eventBody(job({ own: true })).summary).toBe("Furnace tune-up — Pat");
  const bare = eventBody(job({ first_name: null, location: null }));
  expect(bare.summary).toBe("Furnace tune-up — Sam Staff");
  expect(bare.description).toBe("Service: Furnace tune-up\nOpen the appointment: https://app.example.test/clients/7/calendar?view=day&date=2026-10-27&open=42");
  expect(bare).not.toHaveProperty("location");
});

test("eventBody: the person booked is a guest only when the claim gave their address (the invite on, EN412)", () => {
  expect(eventBody(job({ invite: true, person_email: "sam@example.test" })).attendees).toEqual([{ email: "sam@example.test" }]);
});

test("eventBody carries nothing else of the contact: these keys only", () => {
  expect(Object.keys(eventBody(job())).sort()).toEqual(["attendees", "description", "end", "extendedProperties", "location", "start", "status", "summary", "transparency"]);
});

// Fix round 1 (I2): someone else's booking on the connected owner's calendar shows as free there, so it never blocks the owner's own
// booking times (freeBusy and busy.ts both leave transparent events out); the owner's own booking is busy
test("eventBody: transparent for someone else's booking, opaque for the connected account's own", () => {
  expect(eventBody(job()).transparency).toBe("transparent");
  expect(eventBody(job({ own: true })).transparency).toBe("opaque");
});

test("writeError: slow down is a rate limit; a refused permission takes calendar events away (carry 8b); 409 is our id already there", () => {
  expect(writeError(403, error(403, "rateLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(writeError(403, error(403, "userRateLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(writeError(403, error(403, "quotaExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(writeError(403, error(403, "dailyLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(writeError(429, error(429, "rateLimitExceeded"))).toBe("CALENDAR_RATE_LIMIT");
  expect(writeError(403, error(403, "insufficientPermissions"))).toBe("CALENDAR_SCOPE_MISSING");
  expect(writeError(403, error(403, "requiredAccessLevel"))).toBe("CALENDAR_WRITE_403");
  expect(writeError(403, "not json")).toBe("CALENDAR_WRITE_403");
  expect(writeError(409, error(409, "duplicate"))).toBe("CALENDAR_EXISTS");
  expect(writeError(404, error(404, "notFound"))).toBeNull();
  expect(writeError(500, null)).toBeNull();
  for (const code of ["CALENDAR_WRITE_403", "CALENDAR_SCOPE_MISSING", "CALENDAR_HTTP_401"]) expect(SCOPE_FAILURES[code]).toBe(GOOGLE_SCOPES.calendar);
});

// Task R5c-3 (D22): the Meet link of Google's answer (hangoutLink, else the video entry point), Google's own address only, and the
// conferenceData a video booking's event is written with (guides/create-events, "Video conferences", read 2026-10-30)
test("meetingOf: Google's Meet link only, from hangoutLink or the video entry point; none while it is pending", () => {
  expect(meetingOf({ hangoutLink: "https://meet.google.com/abc-defg-hij" })).toBe("https://meet.google.com/abc-defg-hij");
  expect(meetingOf({ conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+1-555" }, { entryPointType: "video", uri: "https://meet.google.com/xyz-abcd-efg" }] } }))
    .toBe("https://meet.google.com/xyz-abcd-efg");
  for (const answer of [{ conferenceData: { createRequest: { status: { statusCode: "pending" } } } }, { hangoutLink: "https://evil.example/abc" },
    { hangoutLink: "http://meet.google.com/abc-defg-hij" }, { hangoutLink: "https://meet.google.com/abc-defg-hij?authuser=1" }, null, "x", {}]) {
    expect(meetingOf(answer)).toBeNull();
  }
});

test("conferenceOf: a new Meet asked for under our event id, or the link a moved booking has, copied over", () => {
  expect(conferenceOf("trb7a42", null)).toEqual({ createRequest: { requestId: "trb7a42", conferenceSolutionKey: { type: "hangoutsMeet" } } });
  expect(conferenceOf("trb7a42", "https://meet.google.com/abc-defg-hij")).toEqual({
    conferenceId: "abc-defg-hij", conferenceSolution: { key: { type: "hangoutsMeet" } }, entryPoints: [{ entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" }],
  });
});

test("eventBody: on the person's own calendar the event is theirs (opaque, their name left out)", () => {
  expect(eventBody(job({ writer: "u1", own: true }))).toMatchObject({ summary: "Furnace tune-up — Pat", transparency: "opaque", attendees: [] });
});
