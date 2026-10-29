// Task R6c-4 (lead engine spec rev 8 "Pilot gates"; Ruling EN417): gate 1, after a domain's first 200 outreach sends, judges deliverability
// only: at most 10 hard bounces of the 200 per address source, no spam or abuse reply, Google's spam rate below 0.10% if shown, no Gmail or
// Microsoft seed in Spam. Replies are judged at gate 2 (cohort.ts). Fix round 1 (Ruling EN463 D3, Q5): gate 1 is judged 2 business days
// after its 200th send (late bounces and replies count), in the account's zone. A failure holds the ramp, stops a source above 10 bounces
// (its addresses are re-checked), asks a new seed test for a spam signal, and gate 1 is judged again on the next 200 sends; a second failure
// stops prospecting email on the domain (outreach_gate_apply).
import { addBusinessDays } from "@/lib/time/business-days";

export const GATE1_SENDS = 200;
export const GATE1_WAIT_BUSINESS_DAYS = 2; // [A] (EN463 Q5)
export const GATE1_BOUNCES = 10; // per address source, of the first 200 [A]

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

/** When gate 1 may be judged: 2 business days after the round's 200th send, in `zone`; null before the 200th. */
export const gate1JudgedAt = (lastAt: Date | null, zone: string): Date | null => (lastAt === null ? null : addBusinessDays(lastAt, GATE1_WAIT_BUSINESS_DAYS, zone));

/** Gate 2's owner choices (carry C233; spec "Pilot gates": the run holds at its cap and the owner chooses), in the order offered. */
export const GATE2_CHOICES = [
  // Task R6e-1 fix round (EN488): every run (M3, ruled), the unsent first emails with the old offer go back for a new draft (I1), strength 4's
  // words (M9), and stop email asks first, as Retire this domain does (M1)
  { value: "new_offer", label: "Change the offer and send another 1,000",
    detail: "No person time. First emails of every run leave out the offer phrase most of this round's first emails used, and gate 2 is judged again on the " +
      "next 1,000 sends. First emails already written with it, and not sent, go back for a new draft." },
  { value: "strength_4", label: "Strength 4 for the next 200 sends",
    detail: "First emails from this domain go only to strength 4 leads (a person's call or seen reviews), then gate 2 is judged on those 200." },
  { value: "stop_email", label: "Stop email on this domain", detail: "Prospecting email from it is off for good: the domain is retired. Replies are still read.",
    confirm: "Stop email on this domain for good? Prospecting email from it stays off, and this cannot be undone." },
] as const;
export type Gate2Choice = (typeof GATE2_CHOICES)[number]["value"];

/** Task R6e-1 fix round 2 (EN489): what a later gate 2 round still pending waits for, and how many leads are ready to fill it. */
export function roundWaitWords(openedBy: string, ready: number): string {
  if (openedBy === "strength_4") return `This round waits for strength 4 leads: ${ready.toLocaleString("en-US")} ready. A person's call or seen reviews makes one.`;
  return `This round waits for first emails written without the old offer: ${ready.toLocaleString("en-US")} lead${ready === 1 ? "" : "s"} ready. Each one approved and sent counts.`;
}
