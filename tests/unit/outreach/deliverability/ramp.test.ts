// Task R6c-4 (spec "Deliverability plan": warm-up and ramp; EN428 C9; carry C224): the ramp per mailbox, counted from each mailbox's own
// connected_at; a step up needs a clean previous week and a passed seed test; a slowed mailbox sends half its cap.
import { expect, test } from "vitest";
import { capByWeek, capFor, type Mailbox, nextStepAt, rampStep, type RampConditions, weekOf } from "@/lib/outreach/deliverability/ramp";

const DAY = 86_400_000;
const CONNECTED = new Date("2026-09-01T14:00:00Z");
const at = (days: number) => new Date(CONNECTED.getTime() + days * DAY);
const box = (over: Partial<Mailbox> = {}): Mailbox => ({ connectedAt: CONNECTED, readable: true, pausedReason: null, rampCap: 25, slowedUntil: null, ...over });
const passed = (sentAt: Date) => ({ sentAt, passed: true, majorSpam: 0 });
const clean = (seedAt: Date): RampConditions => ({ clean: true, gateFailed: false, noReplies: false, seed: passed(seedAt) });

test("the ramp's week counts from the mailbox's own connected_at (C224): days 1 to 7 are week 1", () => {
  expect([weekOf(CONNECTED, at(0)), weekOf(CONNECTED, at(6.99)), weekOf(CONNECTED, at(7)), weekOf(CONNECTED, at(14)), weekOf(CONNECTED, at(42))]).toEqual([1, 1, 2, 3, 7]);
  expect([1, 2, 3, 4, 5, 6, 7, 8, 30].map(capByWeek)).toEqual([0, 0, 5, 10, 15, 20, 25, 25, 25]);
});

test("capFor gives 0, 5, 10, 15, 20, 25 by week, stepping once a week with a clean week and a passed seed test", () => {
  let m = { connectedAt: CONNECTED, rampCap: 0, rampAt: null as Date | null };
  const caps: number[] = [];
  for (let week = 1; week <= 8; week++) {
    const today = at((week - 1) * 7);
    const step = rampStep(m, today, clean(new Date(today.getTime() - DAY))); // a seed test taken the day before
    m = { ...m, rampCap: step.rampCap, rampAt: step.rampAt };
    caps.push(capFor(box({ rampCap: m.rampCap }), today));
  }
  expect(caps).toEqual([0, 0, 5, 10, 15, 20, 25, 25]);
});

test("the cap never runs ahead of the calendar, and a slowed mailbox sends half its cap, rounded down", () => {
  expect(capFor(box({ rampCap: 25 }), at(15))).toBe(5); // week 3: 5 whatever the stored step
  expect(capFor(box({ slowedUntil: at(60) }), at(55))).toBe(12);
  expect(capFor(box({ slowedUntil: at(55) }), at(55))).toBe(25); // the slow ended
  expect(capFor(box({ rampCap: 5, slowedUntil: at(60) }), at(55))).toBe(2);
});

test("a paused, unreadable or unconnected mailbox has no cap", () => {
  expect(capFor(box({ pausedReason: "A reply called our email spam." }), at(60))).toBe(0);
  expect(capFor(box({ readable: false }), at(60))).toBe(0);
  expect(capFor(box({ connectedAt: null }), at(60))).toBe(0);
});

test("the first step is due 14 days after connecting, each next a week after the last; none at 25", () => {
  expect(nextStepAt({ connectedAt: CONNECTED, rampCap: 0, rampAt: null })).toEqual(at(14));
  expect(nextStepAt({ connectedAt: CONNECTED, rampCap: 10, rampAt: at(30) })).toEqual(at(37));
  expect(nextStepAt({ connectedAt: CONNECTED, rampCap: 25, rampAt: at(30) })).toBeNull();
  expect(nextStepAt({ connectedAt: null, rampCap: 0, rampAt: null })).toBeNull();
});

test("before the step is due nothing changes; at it, one step only", () => {
  const m = { connectedAt: CONNECTED, rampCap: 10, rampAt: at(21) };
  expect(rampStep(m, at(27.9), clean(at(27)))).toEqual({ rampCap: 10, rampAt: at(21), held: null });
  expect(rampStep(m, at(60), clean(at(59)))).toEqual({ rampCap: 15, rampAt: at(60), held: null });
});

test("a step up is held: an unclean week, a failed gate, no replies in 150 sends, a Gmail or Microsoft seed in Spam, no seed test", () => {
  const m = { connectedAt: CONNECTED, rampCap: 5, rampAt: at(14) };
  const today = at(21);
  const c = clean(at(20));
  expect(rampStep(m, today, { ...c, clean: false }).held).toBe("not_clean");
  expect(rampStep(m, today, { ...c, gateFailed: true }).held).toBe("gate");
  expect(rampStep(m, today, { ...c, noReplies: true }).held).toBe("no_replies");
  expect(rampStep(m, today, { ...c, seed: { sentAt: at(20), passed: false, majorSpam: 1 } }).held).toBe("seed_spam");
  expect(rampStep(m, today, { ...c, seed: null }).held).toBe("seed_due");
  expect(rampStep(m, today, { ...c, seed: null })).toMatchObject({ rampCap: 5, rampAt: at(14) }); // held: the cap stays
});

test("a seed test within 14 days serves the steps to 5 and 10; each step past 10 needs one taken since the last step", () => {
  expect(rampStep({ connectedAt: CONNECTED, rampCap: 5, rampAt: at(14) }, at(21), clean(at(13))).held).toBeNull(); // to 10: 8 days old
  expect(rampStep({ connectedAt: CONNECTED, rampCap: 5, rampAt: at(14) }, at(21), clean(at(6))).held).toBe("seed_due"); // 15 days old
  expect(rampStep({ connectedAt: CONNECTED, rampCap: 10, rampAt: at(21) }, at(28), clean(at(20))).held).toBe("seed_due"); // to 15: before the last step
  expect(rampStep({ connectedAt: CONNECTED, rampCap: 10, rampAt: at(21) }, at(28), clean(at(27))).held).toBeNull();
});
