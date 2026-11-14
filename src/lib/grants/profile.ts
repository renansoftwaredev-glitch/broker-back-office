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
