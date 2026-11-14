// Grant intelligence Task 3 (spec §4.2): the profile is computed, never stored. Per key: the newest confirmed fact, failing that the newest
// unconfirmed one; never a rejected or expired one, one an edit superseded, one past its valid_until, or one whose value its key's schema
// refuses.
import { FACT_CATALOGUE, type FactKey, type FactRow } from "./facts";

export type ProfileEntry = { key: FactKey; factId: number; value: unknown; confirmed: boolean };

// today and valid_until are "YYYY-MM-DD"; valid_until is the last day the fact holds
export function buildProfile(facts: readonly FactRow[], today: string): Map<FactKey, ProfileEntry> {
  const newestFirst = [...facts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const superseded = new Set(facts.map((fact) => fact.supersedes_id));
  const profile = new Map<FactKey, ProfileEntry>();
  for (const want of ["confirmed", "unconfirmed"] as const) {
    for (const fact of newestFirst) {
      const key = fact.field_key;
      if (fact.state !== want || key === null || !Object.hasOwn(FACT_CATALOGUE, key) || profile.has(key) || superseded.has(fact.id)) continue;
      if (fact.valid_until !== null && fact.valid_until < today) continue;
      const parsed = FACT_CATALOGUE[key].schema.safeParse(fact.value);
      if (parsed.success) profile.set(key, { key, factId: fact.id, value: parsed.data, confirmed: want === "confirmed" });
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

// The facts waiting for a person: unconfirmed, and not replaced by an edit (free claims too).
export function factsToReview(facts: readonly FactRow[]): number {
  const superseded = new Set(facts.map((fact) => fact.supersedes_id));
  return facts.filter((fact) => fact.state === "unconfirmed" && !superseded.has(fact.id)).length;
}
