// Grant intelligence Task 5 (spec §11, §16): when a failed grant job runs again. tests/integration/grants/jobs.test.ts runs it in the worker.
import { describe, expect, it } from "vitest";
import { JOB_MAX_ATTEMPTS, nextRunAt } from "@/lib/grants/jobs/backoff";

describe("nextRunAt", () => {
  it("backs off 1,2,4,8,16 minutes with ±20% jitter and stops after 5", () => {
    expect(nextRunAt(1, 0, null, () => 0.5)!.getTime()).toBe(60_000);
    expect(nextRunAt(5, 0, null, () => 0.5)!.getTime()).toBe(16 * 60_000);
    expect(nextRunAt(6, 0, null, () => 0.5)).toBeNull();
    expect(nextRunAt(1, 0, 90_000, () => 0.5)!.getTime()).toBe(90_000); // Retry-After wins
  });

  it("keeps the jitter inside ±20% and counts from now", () => {
    expect(nextRunAt(2, 1_000, null, () => 0)!.getTime()).toBe(1_000 + 0.8 * 120_000);
    expect(nextRunAt(2, 1_000, null, () => 1)!.getTime()).toBe(1_000 + 1.2 * 120_000);
    expect(nextRunAt(3, 1_000, 5_000, () => 0)!.getTime()).toBe(6_000);
  });

  it("ignores a Retry-After of 0, below 0 or not a number, and backs off as usual", () => {
    for (const retryAfterMs of [0, -5_000, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(nextRunAt(2, 1_000, retryAfterMs, () => 0.5)!.getTime(), String(retryAfterMs)).toBe(1_000 + 120_000);
    }
  });

  it("gives no retry after the last one, even with a Retry-After", () => {
    expect(JOB_MAX_ATTEMPTS).toBe(5);
    expect(nextRunAt(JOB_MAX_ATTEMPTS + 1, 0, 1_000)).toBeNull();
  });
});
