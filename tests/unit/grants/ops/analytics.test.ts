import { describe, expect, it } from "vitest";
import { MEDIAN_MIN_N, medianLine, monthWords, pairWords, periodRange, shapeAnalytics } from "@/lib/grants/ops/analytics";

describe("periodRange", () => {
  it("gives each period's first and last day, both included", () => {
    expect(periodRange("all", "2026-11-18")).toEqual({ from: null, to: null });
    expect(periodRange("month", "2026-11-18")).toEqual({ from: "2026-11-01", to: "2026-11-18" });
    expect(periodRange("quarter", "2026-11-18")).toEqual({ from: "2026-09-01", to: "2026-11-18" });
    expect(periodRange("quarter", "2027-01-05")).toEqual({ from: "2026-11-01", to: "2027-01-05" }); // across the new year
    expect(periodRange("year", "2026-11-18")).toEqual({ from: "2026-01-01", to: "2026-11-18" });
    expect(monthWords("2026-11")).toBe("November 2026");
  });
});

// Grant platform Phase 5 Task 13 (spec §7): every figure is a count, sum or date difference of recorded rows. A median says the count it is
// computed over; over fewer than MEDIAN_MIN_N (3) records the values are listed instead.
describe("medianLine", () => {
  it("lists the values under MEDIAN_MIN_N", () => {
    expect(MEDIAN_MIN_N).toBe(3);
    expect(medianLine([12])).toBe("12 days (1 application)");
    expect(medianLine([30, 12])).toBe("12 and 30 days (2 applications)");
    expect(medianLine([1])).toBe("1 day (1 application)");
  });
  it("gives the median and its count from 3 values", () => {
    expect(medianLine([3, 12, 20])).toBe("median 12 days, 3 applications");
    expect(medianLine([20, 3, 12])).toBe("median 12 days, 3 applications");
  });
  it("takes the mean of the two middle values for an even count, rounded to whole days", () => {
    expect(medianLine([1, 4, 9, 40])).toBe("median 7 days, 4 applications"); // (4 + 9) / 2 = 6.5
    expect(medianLine([2, 4, 8, 10])).toBe("median 6 days, 4 applications");
  });
  it("says when nothing was recorded", () => {
    expect(medianLine([])).toBe("no applications");
  });
  // bridge B5-b: the review rounds before the release, by the same rule
  it("counts rounds by the same rule as days", () => {
    expect(medianLine([], "round")).toBe("no applications");
    expect(medianLine([1], "round")).toBe("1 round (1 application)");
    expect(medianLine([2, 1], "round")).toBe("1 and 2 rounds (2 applications)");
    expect(medianLine([3, 1, 2], "round")).toBe("median 2 rounds, 3 applications");
    expect(medianLine([1, 1, 1], "round")).toBe("median 1 round, 3 applications");
  });
});

// bridge B5-a: the three pairs of the work are named in plain words, with the stages they are counted from
describe("pairWords", () => {
  it("names finding and strategy, writing and our own review; the other pairs by their stages", () => {
    expect(pairWords({ from: "eligibility_review", to: "drafting" })).toBe("Finding and strategy (eligibility review to drafting)");
    expect(pairWords({ from: "drafting", to: "internal_review" })).toBe("Writing (drafting to internal review)");
    expect(pairWords({ from: "internal_review", to: "client_review" })).toBe("Our own review (internal review to client review)");
    expect(pairWords({ from: "submitted", to: "awarded" })).toBe("Submitted to awarded");
  });
});

const raw = {
  workload: [{ lead: "33333333-3333-3333-3333-333333333333", open_applications: 1, open_tasks: 2, overdue_tasks: 1, deadlines_14_days: 1 }],
  throughput: {
    entries: [{ month: "2026-11", stage: "submitted", applications: 3 }],
    between: [{ from: "submitted", to: "awarded", days: [12, 30] }],
    review_rounds: [1, 2, 3],
  },
  compliance: { on_time: 3, late: 1, deadline_unknown: 1, tasks_on_time: 1, tasks_late: 1, tasks_open: 3, tasks_closed_unticked: 1 },
  submitted: {
    cents: 30000000, submissions: 5, no_amount: 1,
    by_month: [{ month: "2026-11", cents: 30000000, submissions: 5 }],
    by_funder: [{ funder: null, cents: 30000000, submissions: 5 }],
  },
  awards: { awarded: 2, declined: 1, withdrawn: 1, cents: 19000000 },
  excluded_test_rows: 2,
};

describe("shapeAnalytics", () => {
  it("parses the reader's answer", () => {
    const view = shapeAnalytics(raw);
    expect(view.awards.cents).toBe(19000000);
    expect(view.throughput.between[0]!.days).toEqual([12, 30]);
    expect(view.throughput.review_rounds).toEqual([1, 2, 3]);
  });
  it("rejects a negative sum, a fractional count and a stage outside the list", () => {
    expect(() => shapeAnalytics({ ...raw, awards: { ...raw.awards, cents: -1 } })).toThrow();
    expect(() => shapeAnalytics({ ...raw, submitted: { ...raw.submitted, cents: -100 } })).toThrow();
    expect(() => shapeAnalytics({ ...raw, excluded_test_rows: 1.5 })).toThrow();
    expect(() => shapeAnalytics({ ...raw, throughput: { ...raw.throughput, review_rounds: [1.5] } })).toThrow();
    expect(() => shapeAnalytics({ ...raw, throughput: { ...raw.throughput, entries: [{ month: "2026-11", stage: "won", applications: 1 }] } })).toThrow();
  });
});
