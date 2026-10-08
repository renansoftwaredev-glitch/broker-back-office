import { expect, test } from "vitest";
import { createThrottle } from "@/lib/ghl/throttle";

// A clock the test moves by hand; sleeping moves it forward by exactly the time asked.
function fakeClock() {
  const clock = {
    time: 0,
    sleeps: [] as number[],
    now: () => clock.time,
    sleep: async (ms: number) => {
      clock.sleeps.push(ms);
      clock.time += ms;
    },
  };
  return clock;
}

test("throttle allows 80 calls per 10 s without waiting, then waits", async () => {
  const clock = fakeClock();
  const throttle = createThrottle({ now: clock.now, sleep: clock.sleep });
  for (let i = 0; i < 80; i++) await throttle.take();
  expect(clock.sleeps).toEqual([]); // waited = false for the first 80

  await throttle.take(); // the 81st
  expect(clock.sleeps).toEqual([10_000]);
  expect(clock.time).toBe(10_000);
});

test("the window slides: the 81st call waits only until the first call is 10 s old", async () => {
  const clock = fakeClock();
  const throttle = createThrottle({ now: clock.now, sleep: clock.sleep });
  for (let i = 0; i < 80; i++) {
    await throttle.take();
    clock.time += 1; // one call per millisecond: calls at t = 0 .. 79
  }
  await throttle.take();
  expect(clock.sleeps).toEqual([10_000 - 80]); // now is 80; the call made at t = 0 expires at 10000
});

test("calls spread over the window never wait", async () => {
  const clock = fakeClock();
  const throttle = createThrottle({ now: clock.now, sleep: clock.sleep });
  for (let i = 0; i < 500; i++) {
    await throttle.take();
    clock.time += 125; // 80 calls per 10 s exactly
  }
  expect(clock.sleeps).toEqual([]);
});

test("max and window are options", async () => {
  const clock = fakeClock();
  const throttle = createThrottle({ max: 2, windowMs: 1_000, now: clock.now, sleep: clock.sleep });
  await throttle.take();
  await throttle.take();
  expect(clock.sleeps).toEqual([]);
  await throttle.take();
  expect(clock.sleeps).toEqual([1_000]);
});

test("calls made at the same moment share the limit", async () => {
  const clock = fakeClock();
  const throttle = createThrottle({ max: 2, windowMs: 1_000, now: clock.now, sleep: clock.sleep });
  await Promise.all([throttle.take(), throttle.take(), throttle.take(), throttle.take(), throttle.take()]);
  // 2 go at once, 2 more after a second, the fifth after another second
  expect(clock.sleeps.length).toBeGreaterThanOrEqual(2);
  expect(clock.time).toBe(2_000);
});
