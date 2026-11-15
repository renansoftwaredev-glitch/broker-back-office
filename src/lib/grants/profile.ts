// Grant intelligence Task 3 (spec §4.2): the profile is computed, never stored. Per key: the newest confirmed fact, failing that the newest
// unconfirmed one; never a rejected or expired one, one an edit superseded, one past its valid_until, or one whose value its key's schema
// refuses. When the newest confirmed fact of a key is refused, the key is left out (fix wave A, Minor 9: never an older answer instead).
import { z } from "zod";
import { plural } from "@/lib/format";
import type { Judgement } from "./eligibility/types";
import { FACT_CATALOGUE, type FactKey, type FactRow } from "./facts";

export type ProfileEntry = { key: FactKey; factId: number; value: unknown; confirmed: boolean };

// today and valid_until are "YYYY-MM-DD"; valid_until is the last day the fact holds
export function buildProfile(facts: readonly FactRow[], today: string): Map<FactKey, ProfileEntry> {
  const newestFirst = [...facts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const superseded = new Set(facts.map((fact) => fact.supersedes_id));
  const profile = new Map<FactKey, ProfileEntry>();
  const refused = new Set<FactKey>(); // keys whose newest confirmed value fails its schema
  for (const want of ["confirmed", "unconfirmed"] as const) {
    for (const fact of newestFirst) {
      const key = fact.field_key;
      if (fact.state !== want || key === null || !Object.hasOwn(FACT_CATALOGUE, key) || profile.has(key) || refused.has(key) || superseded.has(fact.id)) continue;
      if (fact.valid_until !== null && fact.valid_until < today) continue;
      const parsed = FACT_CATALOGUE[key].schema.safeParse(fact.value);
      if (parsed.success) profile.set(key, { key, factId: fact.id, value: parsed.data, confirmed: want === "confirmed" });
      else if (want === "confirmed") refused.add(key);
    }
  }
  return profile;
}

// Task 9 (spec §9.2, §10): each of `keys` (in their order) confirmed (`have`), only unconfirmed, or missing from the profile.
export function completeness(profile: ReadonlyMap<FactKey, ProfileEntry>, keys: readonly FactKey[]): { have: FactKey[]; missing: FactKey[]; unconfirmed: FactKey[] } {
  const sorted = { have: [] as FactKey[], missing: [] as FactKey[], unconfirmed: [] as FactKey[] };
  for (const key of keys) {
    const entry = profile.get(key);
    sorted[!entry ? "missing" : entry.confirmed ? "have" : "unconfirmed"].push(key);
  }
  return sorted;
}

// The facts waiting for a person: unconfirmed, and not replaced by an edit (free claims too). A staff judgement is not one: it waits on its
// application's page for an owner or admin (ruling T23-e).
export function factsToReview(facts: readonly FactRow[]): number {
  const superseded = new Set(facts.map((fact) => fact.supersedes_id));
  return facts.filter((fact) => fact.state === "unconfirmed" && !superseded.has(fact.id) && !isJudgement(fact)).length;
}

// Fix round 1 (review 1, M-1): what "Facts to review" says on the overview and the customers list, the judgements waiting for an owner or
// admin (grant_judgements_waiting) counted with the facts.
export function reviewWords(facts: number, judgements: number): string {
  const parts = [facts > 0 ? plural(facts, "fact") : null, judgements > 0 ? plural(judgements, "judgement") : null].filter(Boolean);
  return parts.length > 0 ? `${parts.join(" and ")} to review` : "Nothing to review";
}

// Ruling T23-e: a staff judgement of an `other` rule is the one kind of fact with no key and a value (the table's checks hold that).
export const isJudgement = (fact: Pick<FactRow, "field_key" | "value">) => fact.field_key === null && fact.value !== null;

export type JudgementRow = FactRow & {
  requirement_id: number | null; claim: string; confirmed_by: string | null; confirm_note: string | null; confirmed_at: string | null; rejected_at: string | null;
};
const JudgementValue = z.strictObject({ outcome: z.enum(["met", "not_met"]) });

/**
 * Fix wave A, F-A6 (I-3): the last time a confirmed fact of the workspace (any fact but a judgement) was confirmed, edited, rejected or
 * expired, so a judgement confirmed before it reads as unconfirmed. An expiry counts from the start of its valid_until day.
 * shortcut: that day is read in UTC, not the client's zone, so a fact expiring on the judgement's own day may stale it hours early (never late).
 */
function lastFactChange(facts: readonly JudgementRow[], today: string): number {
  const confirmed = new Set(facts.filter((f) => f.confirmed_at !== null).map((f) => f.id));
  let last = -Infinity;
  for (const f of facts) {
    if (isJudgement(f)) continue;
    const was = f.confirmed_at !== null;
    const times = [
      f.confirmed_at, // confirmed, an edit added as confirmed too
      f.supersedes_id !== null && confirmed.has(f.supersedes_id) ? f.created_at : null, // a confirmed fact edited
      was ? f.rejected_at : null, // a confirmed fact rejected
      was && f.valid_until !== null && (f.valid_until < today || f.state === "expired") ? `${f.valid_until}T00:00:00Z` : null, // a confirmed fact expired
    ];
    for (const t of times) if (t !== null) last = Math.max(last, Date.parse(t));
  }
  return last;
}

/**
 * The judgements the engine reads, by requirement id, as the profile reads facts: per requirement the newest confirmed one, failing that the
 * newest unconfirmed one; never a rejected or expired one, one an edit replaced or one whose requirement is gone. A confirmed one that a
 * confirmed fact's change came after is stale (F-A6) and reads as unconfirmed. `facts` are all the workspace's facts; `nameOf` gives the
 * words for who confirmed it (null: not known); `today` is the client's day (YYYY-MM-DD).
 */
export function buildJudgements(facts: readonly JudgementRow[], nameOf: (userId: string) => string | null, today: string): Map<number, Judgement> {
  const newestFirst = [...facts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const superseded = new Set(facts.map((fact) => fact.supersedes_id));
  const changed = lastFactChange(facts, today);
  const judgements = new Map<number, Judgement>();
  for (const want of ["confirmed", "unconfirmed"] as const) {
    for (const fact of newestFirst) {
      const id = fact.requirement_id;
      if (fact.state !== want || fact.field_key !== null || id === null || judgements.has(id) || superseded.has(fact.id)) continue;
      const parsed = JudgementValue.safeParse(fact.value);
      if (!parsed.success) continue;
      const confirmed = want === "confirmed";
      // a confirmed judgement with no time of confirmation cannot be dated against the facts, so it is stale (fail closed)
      const stale = confirmed && !(fact.confirmed_at !== null && Date.parse(fact.confirmed_at) >= changed);
      judgements.set(id, {
        factId: fact.id, outcome: parsed.data.outcome, note: fact.claim, confirmed: confirmed && !stale,
        confirmedBy: confirmed && fact.confirmed_by ? nameOf(fact.confirmed_by) : null, confirmNote: confirmed ? fact.confirm_note : null, stale,
      });
    }
  }
  return judgements;
}
