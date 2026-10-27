// Task R6c-4 (lead engine spec rev 8 "Pilot gates"; Ruling EN417): gate 1, after a domain's first 200 outreach sends, judges deliverability
// only: at most 10 hard bounces of the 200 per address source, no spam or abuse reply, Google's spam rate below 0.10% if shown, no Gmail or
// Microsoft seed in Spam. Replies are judged at gate 2 (cohort.ts). A failed gate holds the domain's ramp until an owner chooses.

export const GATE1_SENDS = 200;
export const GATE1_BOUNCES = 10; // per address source, of the first 200 [A]
export const GATE2_SENDS = 1000;

export type Gate1Counts = {
  sends: number; // of the first 200
  bounces: Record<string, number>; // hard bounces of the first 200, by address source (site, paid, upload)
  spamReplies: number;
  spamRate: number | null; // percent; null when Google shows none
  majorSeedSpam: number; // Gmail or Microsoft seeds in Spam in each mailbox's newest seed test
};

export function gate1(c: Gate1Counts): "pass" | "fail" {
  const ok = Object.values(c.bounces).every((n) => n <= GATE1_BOUNCES) && c.spamReplies === 0 && (c.spamRate === null || c.spamRate < 0.1) && c.majorSeedSpam === 0;
  return ok ? "pass" : "fail";
}
