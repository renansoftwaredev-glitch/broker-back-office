// Task R6a-6 (spec "Evidence tiers", Screen decision 9): a missed test call is watched for a call back from the business's main line to our
// number for 48 clock hours, nights, weekends and a clock change included, so "within 48 hours" is literally true.
import { expect, test } from "vitest";
import { type CallRow, callbackWatchEndsAt, classifyCallback } from "@/lib/outreach/callback-watch";

const H = 3_600_000;
// 10:00 in Chicago on Saturday Oct 31, 2026 (CDT, UTC-5); the clocks go back at 2:00 on Sunday Nov 1
const placed = new Date("2026-10-31T15:00:00Z");
const lead = { phone10: "8135550142", testCallAt: placed };
const call = (c: Partial<CallRow>): CallRow => ({ direction: "in", phone10: "8135550142", at: "2026-11-01T12:00:00Z", ...c });

test("callback watch is 48 clock hours across DST", () => {
  const ends = callbackWatchEndsAt(placed);
  expect(ends.getTime() - placed.getTime()).toBe(48 * H);
  expect(ends.toISOString()).toBe("2026-11-02T15:00:00.000Z"); // 9:00 CST on Monday, not the wall clock's 10:00
  // a call back at 9:59 CST Monday is an hour past the 48 clock hours, though it is before 10:00 on the wall clock
  const late = [call({ at: "2026-11-02T15:59:00Z" })];
  expect(classifyCallback(late, lead, new Date("2026-11-02T16:00:00Z"))).toBe("no_callback");
  expect(classifyCallback([call({ at: "2026-11-02T14:59:00Z" })], lead, new Date("2026-11-02T16:00:00Z"))).toBe("called_back");
});

test("only a call in from the lead's main line, after the test call and inside the watch, counts", () => {
  const now = new Date("2026-11-03T00:00:00Z"); // the watch is over
  expect(classifyCallback([], lead, now)).toBe("no_callback");
  expect(classifyCallback([call({ phone10: "8135550199" })], lead, now)).toBe("no_callback"); // another line (an owner's cell)
  expect(classifyCallback([call({ phone10: null })], lead, now)).toBe("no_callback"); // a withheld number
  expect(classifyCallback([call({ direction: "out" })], lead, now)).toBe("no_callback"); // our own call
  expect(classifyCallback([call({ at: "2026-10-31T14:59:00Z" })], lead, now)).toBe("no_callback"); // before the test call
  expect(classifyCallback([call({ at: "2026-10-31T15:00:00Z" })], lead, now)).toBe("no_callback"); // the test call's own minute
  expect(classifyCallback([call({ at: "2026-11-02T15:00:00Z" })], lead, now)).toBe("called_back"); // the last moment counts
  expect(classifyCallback([call({ at: "2026-11-02T15:00:01Z" })], lead, now)).toBe("no_callback");
  expect(classifyCallback([call({ phone10: "8135550199" }), call({})], lead, now)).toBe("called_back");
});

test("while the 48 hours run and nothing came back, it is still watching; a call back ends the watch at once", () => {
  expect(classifyCallback([], lead, new Date("2026-11-02T14:59:59Z"))).toBe("watching");
  expect(classifyCallback([], lead, new Date("2026-11-02T15:00:00Z"))).toBe("no_callback");
  expect(classifyCallback([call({ at: "2026-10-31T18:00:00Z" })], lead, new Date("2026-10-31T18:01:00Z"))).toBe("called_back");
});
