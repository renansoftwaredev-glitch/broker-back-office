// Task R6a-5 (spec "What runs, every weekday" steps 1 and 12, "Supply is the limit"; Ruling EN415): supply and yield. The day's pull is the
// week's shortfall at the measured yield; the coverage plan moves to its next area by itself when the current one is used up, and warns
// ("Add areas or trades to this run") when fewer than 4 weeks of supply are left; the yield gates show "Free sources are running low for
// this run" (nothing is bought automatically). Pure.

export const YIELD_FINISHED = 0.125; // [M] finished leads per candidate (interval 0.09-0.18)
export const SUPPLY_WARN_WEEKS = 4; // [A]
export const GATE_MIN_PER_100 = 8; // [M] sendable per 100 candidates (measured 12.5, interval 9-18)
export const GATE_ADDRESS_PER_100 = 40; // [M] qualified leads with a confirmed address, per 100 (measured 54, interval 40-68)
export const GATE_MIN_CANDIDATES = 100;
export const GATE_MIN_QUALIFIED = 100;

// R6a-1's plan ({areas: [{key, name, state}], current}); `weeks` is each area's supply the pipeline last counted, `warn` the supply warning.
export type CoverageArea = { key: string; name: string; state: string; weeks?: number };
export type CoveragePlan = { areas: CoverageArea[]; current: number; warn?: boolean };
export type Gate = "ok" | "low_yield" | "low_address";

/** Weeks of supply in `candidates` not yet seen, at the measured yield and the run's weekly target of finished leads. */
export const weeksOf = (candidates: number, weeklyTarget: number): number => (candidates * YIELD_FINISHED) / weeklyTarget;

/** Candidates to pull for the week's shortfall: (target - finished or in progress) / 0.125. */
export const pullSize = (weeklyTarget: number, have: number): number => Math.ceil(Math.max(0, weeklyTarget - have) / YIELD_FINISHED);

/**
 * The plan after today's count: `supplyLeft` is the current area's supply in weeks, the later areas' their `weeks` (an area not counted is
 * none, so the warning errs towards telling the owner). A used-up area is passed by (every one in a row); `current` equal to the number of
 * areas means the whole plan is used up. Warns under 4 weeks left in all.
 */
export function nextArea(plan: CoveragePlan, supplyLeft: number): CoveragePlan {
  let current = plan.current;
  let left = supplyLeft;
  while (left <= 0 && current < plan.areas.length) {
    current += 1;
    left = plan.areas[current]?.weeks ?? 0;
  }
  const total = current < plan.areas.length ? left + plan.areas.slice(current + 1).reduce((sum, a) => sum + (a.weeks ?? 0), 0) : 0;
  return { ...plan, current, warn: total < SUPPLY_WARN_WEEKS };
}

/** The run's yield gate from its counts so far: settled candidates (finished or not), finished, qualified and those with an address. */
export function yieldGate(t: { settled: number; finished: number; qualified: number; addressed: number }): Gate {
  if (t.settled >= GATE_MIN_CANDIDATES && t.finished * 100 < GATE_MIN_PER_100 * t.settled) return "low_yield";
  if (t.qualified >= GATE_MIN_QUALIFIED && t.addressed * 100 < GATE_ADDRESS_PER_100 * t.qualified) return "low_address";
  return "ok";
}
