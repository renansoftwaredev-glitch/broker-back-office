// Spec §9.3: a section's limit split across its criteria by published points (equally when any is missing). A guide, never a rule.
export const CHARS_PER_WORD_GUIDE = 6;

export function splitWordBudget(limitWords: number, criteria: { refKey: string; points: number | null }[]): Record<string, number> {
  const n = criteria.length;
  if (n === 0) return {};
  const total = criteria.reduce((s, c) => s + (c.points ?? 0), 0);
  const weighted = criteria.every((c) => c.points !== null) && total > 0;
  const share = (c: { points: number | null }) => (weighted ? ((c.points as number) / total) * limitWords : limitWords / n);
  const floors = criteria.map((c) => Math.floor(share(c)));
  const rest = limitWords - floors.reduce((a, b) => a + b, 0); // always below n
  const out: Record<string, number> = {};
  criteria.forEach((c, i) => {
    out[c.refKey] = (floors[i] ?? 0) + (i < rest ? 1 : 0); // remainder to the first criteria
  });
  return out;
}
