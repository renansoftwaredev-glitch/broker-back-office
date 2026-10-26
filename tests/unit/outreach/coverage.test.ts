// Task R6a-5 (spec "What runs, every weekday" steps 1 and 12, "Supply is the limit"; EN415): the coverage plan moves to its next area by
// itself when the current one is used up, and warns when fewer than 4 weeks of supply are left; the yield gates show the notice at fewer
// than 8 sendable per 100 candidates, or, after the first 100 qualified leads, fewer than 40% with a confirmed address.
import { expect, test } from "vitest";
import { type CoveragePlan, nextArea, pullSize, weeksOf, yieldGate } from "@/lib/outreach/coverage";

const area = (key: string, weeks?: number) => ({ key, name: key, state: "FL", ...(weeks === undefined ? {} : { weeks }) });

test("nextArea advances when supply is 0 and warns under 4 weeks", () => {
  const plan: CoveragePlan = { areas: [area("tampa-bay", 0), area("orlando", 10), area("miami", 6)], current: 0 };
  expect(nextArea(plan, 0)).toEqual({ ...plan, current: 1, warn: false }); // 10 + 6 weeks left
  expect(nextArea({ ...plan, current: 1 }, 2)).toEqual({ ...plan, current: 1, warn: false }); // 2 + 6
  expect(nextArea({ ...plan, current: 2 }, 3.5)).toEqual({ ...plan, current: 2, warn: true }); // 3.5 weeks: under 4
  expect(nextArea({ ...plan, current: 2 }, 4)).toEqual({ ...plan, current: 2, warn: false });
});

test("nextArea skips every used-up area, and a plan used up warns", () => {
  const plan: CoveragePlan = { areas: [area("a", 0), area("b", 0), area("c", 9)], current: 0 };
  expect(nextArea(plan, 0)).toEqual({ ...plan, current: 2, warn: false });
  const done: CoveragePlan = { areas: [area("a", 0), area("b", 0)], current: 0 };
  expect(nextArea(done, 0)).toEqual({ ...done, current: 2, warn: true }); // the count itself: used up (R6a-1's plan rule)
  expect(nextArea({ ...done, current: 2 }, 0)).toEqual({ ...done, current: 2, warn: true });
  // a later area not counted yet counts as no supply: the warning errs on the side of telling the owner
  expect(nextArea({ areas: [area("a"), area("b")], current: 0 }, 1)).toEqual({ areas: [area("a"), area("b")], current: 0, warn: true });
});

test("weeksOf and the day's pull: the shortfall at the measured yield (0.125)", () => {
  expect(weeksOf(288, 36)).toBe(1); // 288 candidates x 0.125 = 36 finished leads = one week at 36
  expect(weeksOf(0, 36)).toBe(0);
  expect(pullSize(36, 0)).toBe(288);
  expect(pullSize(36, 35)).toBe(8);
  expect(pullSize(36, 40)).toBe(0);
});

test("the yield gates: 7 sendable per 100 candidates trips, 8 does not; the address gate counts after 100 qualified leads", () => {
  expect(yieldGate({ settled: 100, finished: 7, qualified: 20, addressed: 7 })).toBe("low_yield");
  expect(yieldGate({ settled: 100, finished: 8, qualified: 20, addressed: 8 })).toBe("ok");
  expect(yieldGate({ settled: 99, finished: 0, qualified: 0, addressed: 0 })).toBe("ok"); // too few to judge
  expect(yieldGate({ settled: 1000, finished: 120, qualified: 100, addressed: 39 })).toBe("low_address");
  expect(yieldGate({ settled: 1000, finished: 120, qualified: 100, addressed: 40 })).toBe("ok");
  expect(yieldGate({ settled: 1000, finished: 120, qualified: 99, addressed: 0 })).toBe("ok");
});
