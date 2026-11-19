// Grant platform Phase 5 stage 2 (review T12 M8): the funder's deadline in words, for each shape private.grant_ops_deadline returns.
import { expect, test } from "vitest";
import { funderDeadlineWords } from "@/lib/grants/ops/words";

test("a deadline with a stated time is said as that instant in its own zone", () => {
  const words = funderDeadlineWords("2029-06-29T21:00:00Z", "America/New_York", "2029-06-29");
  expect(words).toContain("2029");
  expect(words).not.toContain("time not stated");
});

test("a day with no time says the time is not stated", () => {
  expect(funderDeadlineWords(null, null, "2029-06-29")).toMatch(/2029, time not stated$/);
});

test("no date at all is said as no fixed deadline", () => {
  expect(funderDeadlineWords(null, null, null)).toBe("No fixed deadline");
  expect(funderDeadlineWords(null, "America/Chicago", null)).toBe("No fixed deadline");
});
