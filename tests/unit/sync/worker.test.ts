import { expect, test } from "vitest";
import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { bearerMatches, countRequests, failureCode, nextUtcMidnight, utcDay } from "@/lib/sync/worker";

// The pure helpers of the worker. What it does to the database is covered by tests/integration/worker.test.ts.

test.each([
  ["Bearer s3cret", "s3cret", true],
  ["bearer s3cret", "s3cret", true], // the scheme is case-insensitive
  ["Bearer s3cret ", "s3cret", false],
  ["Bearer wrong", "s3cret", false],
  ["Bearer s3cre", "s3cret", false], // shorter: no throw from timingSafeEqual
  ["Bearer s3cretX", "s3cret", false], // longer
  ["Bearer ", "s3cret", false],
  ["s3cret", "s3cret", false], // no scheme
  ["Basic s3cret", "s3cret", false],
  [null, "s3cret", false],
  ["Bearer ", "", false], // an empty secret never matches
  ["Bearer x", "", false],
])("bearerMatches(%j, %j) is %s", (header, secret, expected) => {
  expect(bearerMatches(header, secret)).toBe(expected);
});

test("utcDay is the UTC calendar date", () => {
  expect(utcDay(Date.UTC(2026, 9, 8, 23, 59, 59))).toBe("2026-10-08");
  expect(utcDay(Date.UTC(2026, 9, 9, 0, 0, 0))).toBe("2026-10-09");
});

test("nextUtcMidnight is the start of the next UTC day, also at exactly midnight and at the end of a month and year", () => {
  expect(nextUtcMidnight(Date.UTC(2026, 9, 8, 13, 5))).toBe(Date.UTC(2026, 9, 9));
  expect(nextUtcMidnight(Date.UTC(2026, 9, 8, 0, 0, 0, 0))).toBe(Date.UTC(2026, 9, 9));
  expect(nextUtcMidnight(Date.UTC(2026, 9, 31, 23, 59, 59, 999))).toBe(Date.UTC(2026, 10, 1));
  expect(nextUtcMidnight(Date.UTC(2026, 11, 31, 12))).toBe(Date.UTC(2027, 0, 1));
});

test("failureCode names the kind of failure and never carries the error's message (it can quote a contact)", () => {
  const leaky = "jane@example.com +1 212 555 1234";
  expect(failureCode(new GhlRequestError(502, leaky))).toBe("GHL_HTTP_502");
  expect(failureCode(new GhlRequestError(0, leaky))).toBe("GHL_UNREACHABLE");
  expect(failureCode(new Error(`Could not save a contact (database error 23505)`))).toBe("DB_23505");
  expect(failureCode(new Error(`Could not read contacts (database error unknown)`))).toBe("DB_unknown");
  expect(failureCode(new TypeError(leaky))).toBe("UNEXPECTED");
  expect(failureCode("jane@example.com")).toBe("UNEXPECTED");
  expect(failureCode(undefined)).toBe("UNEXPECTED");
  for (const error of [new GhlRequestError(400, leaky), new Error(leaky), new GhlAuthError(401, leaky), new GhlRateLimitError(1000)]) {
    expect(failureCode(error)).not.toMatch(/jane|example|212/);
  }
});

test("countRequests counts every take() and still waits for the throttle it wraps", async () => {
  const waited: number[] = [];
  const base = {
    take: async () => {
      waited.push(1);
    },
  };
  const counted = countRequests(base);
  expect(counted.count()).toBe(0);
  await counted.throttle.take();
  await counted.throttle.take();
  await counted.throttle.take();
  expect(counted.count()).toBe(3);
  expect(waited).toHaveLength(3);
});
