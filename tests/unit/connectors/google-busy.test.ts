// Google busy times (Task R5b-1): reading freeBusy.query's answer and the connected account's own events into busy ranges, as Google
// documents them (developers.google.com/workspace/calendar/api/v3/reference/freebusy/query and .../events/list, read 2026-10-24). No test
// reaches Google.
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { busyAllowed, eventBusy, readFreeBusy } from "@/lib/connectors/google/busy";
import { eventId } from "@/lib/connectors/google/calendar";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";

const CLIENT = 7;
const timed = (start: string, end: string, extra: Record<string, unknown> = {}) => ({ id: "ev1", status: "confirmed", start: { dateTime: start }, end: { dateTime: end }, ...extra });

test("readFreeBusy: each asked calendar's busy ranges, or null when Google cannot see it", () => {
  const body = {
    kind: "calendar#freeBusy",
    calendars: {
      "ana@example.test": { busy: [{ start: "2026-10-26T15:00:00Z", end: "2026-10-26T16:00:00Z" }, { start: "2026-10-26T18:00:00-05:00", end: "2026-10-26T19:30:00-05:00" }] },
      "bo@example.test": { errors: [{ domain: "global", reason: "notFound" }], busy: [] },
      "Cy@Example.test": { busy: [] },
    },
  };
  const found = readFreeBusy(body, ["ana@example.test", "bo@example.test", "cy@example.test", "dee@example.test"]);
  expect(found.get("ana@example.test")).toEqual([
    { s: "2026-10-26T15:00:00.000Z", e: "2026-10-26T16:00:00.000Z" },
    { s: "2026-10-26T23:00:00.000Z", e: "2026-10-27T00:30:00.000Z" },
  ]);
  expect(found.get("bo@example.test")).toBeNull(); // an error for it: not seen
  expect(found.get("cy@example.test")).toEqual([]); // seen, free (Google's key in another case)
  expect(found.get("dee@example.test")).toBeNull(); // not in the answer at all
});

test("readFreeBusy: ranges that do not read, or end before they start, are left out; a broken answer sees nobody", () => {
  const found = readFreeBusy({ calendars: { a: { busy: [{ start: "soon", end: "2026-10-26T16:00:00Z" }, { start: "2026-10-26T16:00:00Z", end: "2026-10-26T15:00:00Z" }, null] } } }, ["a"]);
  expect(found.get("a")).toEqual([]);
  expect(readFreeBusy(null, ["a"]).get("a")).toBeNull();
  expect(readFreeBusy({ calendars: "x" }, ["a"]).get("a")).toBeNull();
});

test("eventBusy: an event that makes the account busy counts; free, cancelled and declined ones do not", () => {
  const items = [
    timed("2026-10-26T09:00:00-05:00", "2026-10-26T10:00:00-05:00"),
    timed("2026-10-26T11:00:00-05:00", "2026-10-26T12:00:00-05:00", { transparency: "transparent" }),
    timed("2026-10-26T12:00:00-05:00", "2026-10-26T13:00:00-05:00", { status: "cancelled" }),
    timed("2026-10-26T14:00:00-05:00", "2026-10-26T15:00:00-05:00", { attendees: [{ self: true, responseStatus: "declined" }, { responseStatus: "accepted" }] }),
    timed("2026-10-26T15:00:00-05:00", "2026-10-26T16:00:00-05:00", { status: "tentative", attendees: [{ self: true, responseStatus: "tentative" }] }),
    timed("2026-10-26T17:00:00-05:00", "2026-10-26T16:00:00-05:00"),
    { id: "x", start: { dateTime: "later" }, end: { dateTime: "2026-10-26T16:00:00Z" } },
    null,
    "event",
  ];
  expect(eventBusy(items, CLIENT, "America/Chicago")).toEqual([
    { s: "2026-10-26T14:00:00.000Z", e: "2026-10-26T15:00:00.000Z" },
    { s: "2026-10-26T20:00:00.000Z", e: "2026-10-26T21:00:00.000Z" },
  ]);
});

test("eventBusy: the events this app added for the client's own appointments never block; another client's do", () => {
  const ours = timed("2026-10-26T09:00:00-05:00", "2026-10-26T10:00:00-05:00", { id: eventId(CLIENT, 41) });
  const theirs = timed("2026-10-26T11:00:00-05:00", "2026-10-26T12:00:00-05:00", { id: eventId(8, 41) });
  const lookalike = timed("2026-10-26T13:00:00-05:00", "2026-10-26T14:00:00-05:00", { id: `${eventId(CLIENT, 41)}x` });
  expect(eventBusy([ours, theirs, lookalike], CLIENT, "UTC")).toEqual([
    { s: "2026-10-26T16:00:00.000Z", e: "2026-10-26T17:00:00.000Z" },
    { s: "2026-10-26T18:00:00.000Z", e: "2026-10-26T19:00:00.000Z" },
  ]);
});

test("eventBusy: an all-day event that shows busy blocks its days in the calendar's zone, across a clock change", () => {
  const day = { id: "a1", status: "confirmed", start: { date: "2026-11-01" }, end: { date: "2026-11-02" } };
  // America/Chicago falls back on 2026-11-01: that day is 25 hours long
  expect(eventBusy([day], CLIENT, "America/Chicago")).toEqual([{ s: "2026-11-01T05:00:00.000Z", e: "2026-11-02T06:00:00.000Z" }]);
  expect(eventBusy([{ ...day, transparency: "transparent" }], CLIENT, "America/Chicago")).toEqual([]); // Google's default for all-day events
  expect(eventBusy([day], CLIENT, "Mars/Base")).toEqual([]); // a zone that does not read: nothing, never a wrong day
  expect(eventBusy([{ ...day, start: { date: "Nov 1" } }], CLIENT, "UTC")).toEqual([]);
});

test("busyAllowed: connected with the busy scope only", () => {
  expect(busyAllowed({ status: "connected", scopes: [GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.busy] })).toBe(true);
  expect(busyAllowed({ status: "connected", scopes: [GOOGLE_SCOPES.calendar] })).toBe(false);
  expect(busyAllowed({ status: "invalid", scopes: [GOOGLE_SCOPES.busy] })).toBe(false);
  expect(busyAllowed({ status: "connected", scopes: null })).toBe(false);
  expect(busyAllowed(null)).toBe(false);
});
