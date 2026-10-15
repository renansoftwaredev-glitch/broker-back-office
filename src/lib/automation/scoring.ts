// Lead scoring (Task 71): a client's rules add or take away points when the engine records an event for a contact (private.apply_scoring,
// the lead_scoring migration). Rules read as sentences; each score shows the events that made it. No server imports (the settings form
// reads this file). The score is staff-facing only: no placeholder offers it, and nothing a customer sees or a funding offer reads it.
import { z } from "zod";

/** The kinds a rule may score: the ones the engine emits today with a contact (scoring_rules' check). Calendly books through the
 *  appointments table, so its bookings are "appointment.booked". estimate.accepted comes from estimate_decide (Task 36, Merge 36). */
export const SCORING_KINDS = ["appointment.booked", "payment.received", "link.clicked", "message.replied", "lead.received", "review.received", "estimate.accepted"] as const;
export type ScoringKind = (typeof SCORING_KINDS)[number];

const WORDS: Record<ScoringKind, { does: string; did: string }> = {
  "appointment.booked": { does: "books an appointment", did: "booked an appointment" },
  "payment.received": { does: "pays", did: "paid" },
  "link.clicked": { does: "clicks a link", did: "clicked a link" },
  "message.replied": { does: "replies", did: "replied" },
  "lead.received": { does: "comes in as a new lead", did: "came in as a new lead" },
  "review.received": { does: "leaves a review", did: "left a review" },
  "estimate.accepted": { does: "accepts an estimate", did: "accepted an estimate" },
};
const known = (kind: string): kind is ScoringKind => (SCORING_KINDS as readonly string[]).includes(kind);
/** What someone does, for a kind: "books an appointment". */
export const scoringDoes = (kind: ScoringKind): string => WORDS[kind].does;

/** Trifecta's starting points [A] (assumptions, not GHL's): booked an appointment +10, paid +20, clicked a link +5. */
export const SUGGESTED_SCORING_RULES: { event_kind: ScoringKind; points: number }[] = [
  { event_kind: "appointment.booked", points: 10 },
  { event_kind: "payment.received", points: 20 },
  { event_kind: "link.clicked", points: 5 },
];

const pointsWords = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;

/** A rule as a sentence: "When someone books an appointment, add 10 points." */
export function ruleSentence(rule: { event_kind: string; points: number }): string {
  const does = known(rule.event_kind) ? WORDS[rule.event_kind].does : "does something no longer scored";
  return `When someone ${does}, ${rule.points < 0 ? "take away" : "add"} ${pointsWords(Math.abs(rule.points))}.`;
}

/** One reason for a score: "+10 booked an appointment", "−50 replied" (a true minus sign). */
export function reasonWords(event: { event_kind: string; points: number }): string {
  const sign = event.points < 0 ? "−" : "+";
  return `${sign}${Math.abs(event.points)} ${known(event.event_kind) ? WORDS[event.event_kind].did : "for an event that is no longer scored"}`;
}

/** The points a rule's row means: a whole number typed without a sign, made negative by "take away"; null for anything else ("-5",
 *  "2.5", blank). Fix round 1 (M3): a typed "-5" with "take away" no longer saves +5. */
export function pointsOf(sign: "add" | "take", typed: string): number | null {
  const text = typed.trim();
  const n = /^\d{1,3}$/.test(text) ? Number(text) : 0;
  return n >= 1 && n <= 100 ? (sign === "take" ? -n : n) : null;
}

/** The note under a trigger filter on the score (fix round 1, M5): the matcher checks the filter before the event's own points count, so
 *  any trigger but "A score changes" reads the score from before the event. A list of contacts (no trigger) reads today's score. */
export function scoreFilterNote(trigger: string | undefined, field: string): string | null {
  if (field !== "score" || trigger === undefined || trigger === "contact.score_changed") return null;
  return "This reads the score from before this event. To act when the score reaches a number, use the trigger A score changes.";
}

const POINTS = "Enter whole points from -100 to 100, not 0";
/** saveScoringRules' input: every rule in one save, each kind once. */
export const scoringRulesSchema = z.strictObject({
  client_id: z.int().positive(),
  rules: z
    .array(
      z.strictObject({
        event_kind: z.enum(SCORING_KINDS, "Choose what someone does"),
        points: z.int(POINTS).min(-100, POINTS).max(100, POINTS).refine((n) => n !== 0, POINTS),
        enabled: z.boolean(),
      }),
    )
    .max(SCORING_KINDS.length)
    .refine((rules) => new Set(rules.map((r) => r.event_kind)).size === rules.length, "Each event can have one rule"),
});
