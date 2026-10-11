export type Throttle = { take(): Promise<void> };

export const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Sliding window: at most `max` calls in any `windowMs`. take() resolves when the caller may make a request.
// Defaults are the spec's 80 per 10 s, below GHL's burst limit of 100 per 10 s. The default clock is performance.now():
// it only moves forward, so a change of the system clock (NTP, daylight saving) can neither free a full window early
// nor hold callers back for hours the way a Date.now() that jumps would.
// ponytail: in memory, so each worker run starts with an empty window; the next run begins seconds after the last
// batch ended, so the burst stays under GHL's 100. Share the window through the database if workers ever overlap per client.
export function createThrottle(
  opts: { max?: number; windowMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Throttle {
  const { max = 80, windowMs = 10_000, now = () => performance.now(), sleep = defaultSleep } = opts;
  const taken: number[] = []; // when each call in the window was allowed, oldest first
  return {
    async take() {
      for (;;) {
        const t = now();
        while (taken.length > 0 && taken[0]! <= t - windowMs) taken.shift();
        if (taken.length < max) {
          taken.push(t);
          return;
        }
        await sleep(taken[0]! + windowMs - t); // until the oldest call leaves the window, then look again
      }
    },
  };
}
