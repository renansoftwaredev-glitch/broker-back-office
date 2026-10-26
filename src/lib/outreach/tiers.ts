// Task R6a-5 (spec "Evidence tiers"; Ruling EN414 point 5, EN442): a lead's strength (1-5) and the hook its first email leads with, from its
// findings (the audit contract v2) and a person's evidence (the lead's test_call and call_back facts, R6a-6). Automatic tiers (2 and 3) take
// automatic findings of either audit mode; the person tier (4) takes a person's evidence, or a person's finding on a full audit, never an
// automatic finding and never a light audit's. A stale finding (measured over 30 days ago) counts only once it is measured again. Pure.
import type { ContractFindingV2 } from "@/lib/business-audit/server";

export type Hook = "only_phone" | "no_booking" | "site_weakness" | "called" | "reviews" | "asked";
export type Strength = 1 | 2 | 3 | 4 | 5;
// asked: the prospect replied or asked (R6d); the rest from the dialer's test calls. ponytail: a test call's outcome does not say whether it
// was placed after hours, so the facts give call_not_answered; after_hours_not_answered comes from a full audit's person finding.
export type PersonEvidence = { kind: "asked" | "call_not_answered" | "after_hours_not_answered" | "no_callback"; at: string };

const SITE_WEAKNESS = new Set(["speed_poor_field", "no_mobile_viewport", "not_indexable", "no_https", "certificate_problem"]);
const NO_WAY_IN = new Set(["no_web_form", "no_chat_or_text"]); // with no_online_booking: the site offers only a phone
const CALLED = new Set(["call_not_answered", "after_hours_not_answered", "no_callback"]);
const REVIEWS = new Set(["reviews_unreplied"]);

const fresh = (findings: ContractFindingV2[]) => findings.filter((f) => !f.stale);
const automatic = (findings: ContractFindingV2[]) => fresh(findings).filter((f) => f.origin === "automatic");
const byPerson = (findings: ContractFindingV2[]) => fresh(findings).filter((f) => f.origin === "person" && f.mode === "full");

export function tierOf(findings: ContractFindingV2[], person: PersonEvidence[]): { strength: Strength; hook: Hook | null } {
  if (person.some((p) => p.kind === "asked")) return { strength: 5, hook: "asked" };
  const people = byPerson(findings);
  if (person.some((p) => CALLED.has(p.kind)) || people.some((f) => CALLED.has(f.key))) return { strength: 4, hook: "called" };
  if (people.some((f) => REVIEWS.has(f.key))) return { strength: 4, hook: "reviews" };
  const auto = new Set(automatic(findings).map((f) => f.key));
  if (auto.has("no_online_booking")) return { strength: 3, hook: [...NO_WAY_IN].some((k) => auto.has(k)) ? "only_phone" : "no_booking" };
  if ([...auto].some((k) => SITE_WEAKNESS.has(k))) return { strength: 2, hook: "site_weakness" };
  return { strength: 1, hook: null };
}

/** The evidence behind the tiers, one signal each: the finding and the strength it supports (a form or chat gap only beside no booking). */
export function signalsOf(findings: ContractFindingV2[], person: PersonEvidence[]): { kind: string; strength: Strength; findingId: number | null }[] {
  const auto = automatic(findings);
  const noBooking = auto.some((f) => f.key === "no_online_booking");
  const strengthOf = (f: ContractFindingV2): Strength | null =>
    f.key === "no_online_booking" || (noBooking && NO_WAY_IN.has(f.key)) ? 3 : SITE_WEAKNESS.has(f.key) ? 2 : null;
  return [
    ...auto.flatMap((f) => (strengthOf(f) ? [{ kind: f.key, strength: strengthOf(f)!, findingId: f.id }] : [])),
    ...byPerson(findings).filter((f) => CALLED.has(f.key) || REVIEWS.has(f.key)).map((f) => ({ kind: f.key, strength: 4 as const, findingId: f.id })),
    ...person.map((p) => ({ kind: p.kind, strength: (p.kind === "asked" ? 5 : 4) as Strength, findingId: null })),
  ];
}

/**
 * Whether a new light audit must measure the findings again before the lead is qualified (spec "Stale proof"). Fix round 1 (EN448, review
 * m5): only a light audit's stale finding; a full audit's (a person's) cannot be refreshed by a light audit, so asking would start one light
 * audit after another. tierOf never counts a stale finding either way.
 */
export const recheckFirst = (findings: ContractFindingV2[]): boolean => findings.some((f) => f.stale && f.mode === "light");

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A person's evidence from the lead's facts (EN442): a test call that rang out or reached voicemail, and a watch that ended with no call back. */
export function personEvidence(facts: { kind: string; value: unknown }[]): PersonEvidence[] {
  return facts.flatMap((f): PersonEvidence[] => {
    if (!isObject(f.value)) return [];
    if (f.kind === "test_call" && (f.value.outcome === "no_answer" || f.value.outcome === "left_voicemail")) return [{ kind: "call_not_answered", at: String(f.value.placed_at) }];
    if (f.kind === "call_back" && f.value.called_back === false) return [{ kind: "no_callback", at: String(f.value.at) }];
    return [];
  });
}
