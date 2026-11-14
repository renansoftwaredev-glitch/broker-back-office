// Grant intelligence Task 5 (spec §11, §16): when a failed grant job runs again. Retries after the 1st to 5th try wait 1, 2, 4, 8 and 16
// minutes, ±20% jitter so jobs that failed together do not come back together; a Retry-After (429) replaces the wait. A job runs at most
// 1 + JOB_MAX_ATTEMPTS times (grant_jobs.max_attempts holds the same 5).
export const JOB_MAX_ATTEMPTS = 5;
const FIRST_WAIT_MS = 60_000;
const JITTER = 0.2;

/** The time to run again after the `attempts`-th try failed, from `now` (epoch ms); null when no retry is left. */
export function nextRunAt(attempts: number, now: number, retryAfterMs: number | null, random: () => number = Math.random): Date | null {
  if (attempts > JOB_MAX_ATTEMPTS) return null;
  if (retryAfterMs !== null) return new Date(now + retryAfterMs);
  const wait = FIRST_WAIT_MS * 2 ** (attempts - 1);
  return new Date(now + Math.round(wait * (1 + JITTER * (2 * random() - 1))));
}
