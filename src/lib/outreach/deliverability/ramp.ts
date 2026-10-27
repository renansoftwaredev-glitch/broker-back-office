// Task R6c-4 (lead engine spec rev 8 "Deliverability plan": warm-up and ramp; EN428 C9; carry C224): each outreach mailbox's daily cap. Days
// 1 to 14 are the warm-up (real mail by hand, no prospecting: 0); then week 3: 5, week 4: 10, week 5: 15, week 6: 20, week 7 on: 25 (the hard
// cap), counted from the mailbox's own connected_at (C224). A step up needs a clean previous week and a passed seed test, so the step reached
// is stored (sender_mailboxes.ramp_cap) and moves at most one step a week; the calendar caps it too. A slowed mailbox sends half its cap.
// The health job writes the result to cap_today, the one source the gate's caps read (EN428 C9).

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
export const WARM_UP_DAYS = 14;
export const RAMP_STEP = 5;
export const MAX_CAP = 25;
/** The steps past which a step up needs a seed test taken since the last step ("before each step up past 10 a day"). */
const SEED_EACH_STEP_ABOVE = 10;
/** Seed tests run every 2 weeks: a step up to 5 or 10 takes one from the last 14 days. */
const SEED_FRESH_MS = 14 * DAY_MS;

/** The ramp's week: days 1 to 7 after connecting are week 1. */
export const weekOf = (connectedAt: Date, today: Date): number => Math.floor((today.getTime() - connectedAt.getTime()) / WEEK_MS) + 1;
/** The cap the calendar allows in a week: 0 in weeks 1 and 2, then 5 more a week up to 25. */
export const capByWeek = (week: number): number => Math.min(Math.max(week - 2, 0) * RAMP_STEP, MAX_CAP);

export type Mailbox = { connectedAt: Date | null; readable: boolean; pausedReason: string | null; rampCap: number; slowedUntil: Date | null };

/** The mailbox's cap today: its ramp step (never ahead of the calendar), halved (rounded down) while slowed; 0 paused, unreadable or unconnected. */
export function capFor(m: Mailbox, today: Date): number {
  if (m.connectedAt === null || !m.readable || m.pausedReason !== null) return 0;
  const cap = Math.min(m.rampCap, capByWeek(weekOf(m.connectedAt, today)));
  return m.slowedUntil !== null && m.slowedUntil > today ? Math.floor(cap / 2) : cap;
}

export type RampInput = { connectedAt: Date | null; rampCap: number; rampAt: Date | null };
export type RampHeld = "seed_due" | "seed_spam" | "not_clean" | "no_replies" | "gate";
export type Seed = { sentAt: Date; passed: boolean; majorSpam: number };
// seedRequired: gate 1 failed on a spam signal and no seed test passed since (fix round 1, Ruling EN463 D3)
export type RampConditions = { clean: boolean; gateFailed: boolean; seedRequired?: boolean; noReplies: boolean; seed: Seed | null };

/** When the next step up is due: 14 days after connecting for the first, a week after the last for each next; null at the top or unconnected. */
export function nextStepAt(m: RampInput): Date | null {
  if (m.connectedAt === null || m.rampCap >= MAX_CAP) return null;
  if (m.rampCap === 0 || m.rampAt === null) return new Date(m.connectedAt.getTime() + WARM_UP_DAYS * DAY_MS + (m.rampCap / RAMP_STEP) * WEEK_MS);
  return new Date(m.rampAt.getTime() + WEEK_MS);
}

/** Why a passed seed test is still missing for the next step, or null: to 5 or 10, one from the last 14 days; past 10, one since the last step. */
export function seedNeeded(m: RampInput, seed: Seed | null, today: Date): "seed_due" | "seed_spam" | null {
  if (seed === null) return "seed_due";
  if (!seed.passed || seed.majorSpam > 0) return "seed_spam";
  const fresh = m.rampCap + RAMP_STEP > SEED_EACH_STEP_ABOVE ? m.rampAt !== null && seed.sentAt > m.rampAt : today.getTime() - seed.sentAt.getTime() <= SEED_FRESH_MS;
  return fresh ? null : "seed_due";
}

/**
 * The ramp after today's check: one step up once due, unless held (a failed gate, an unclean week, no replies in 150 sends, the seed test,
 * a new seed test a gate's spam signal asked for).
 */
export function rampStep(m: RampInput, today: Date, c: RampConditions): { rampCap: number; rampAt: Date | null; held: RampHeld | null } {
  const due = nextStepAt(m);
  if (due === null || today < due) return { rampCap: m.rampCap, rampAt: m.rampAt, held: null };
  const held = c.gateFailed ? "gate" : !c.clean ? "not_clean" : c.seedRequired ? "seed_spam" : c.noReplies ? "no_replies" : seedNeeded(m, c.seed, today);
  if (held !== null) return { rampCap: m.rampCap, rampAt: m.rampAt, held };
  return { rampCap: Math.min(m.rampCap + RAMP_STEP, MAX_CAP), rampAt: today, held: null };
}
