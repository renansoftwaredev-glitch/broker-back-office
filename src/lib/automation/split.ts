// The A/B split (Task 75): which path a contact takes. No server imports: the executor (step.ts), the test run (test-run.ts) and the
// builder all read this file, so a test shows the path the contact would really take.
//
// The path is a pure function of the split and the record, never of chance, so a contact takes the same path again on a re-entry, a
// retry, a test run, a new version or a move to a new version:
//   seed = "<workflow id>:<step id>:<kind of record>:<record id>"        (splitSeed; the kind is the run's subject_type)
//   slot = FNV-1a 32-bit of the seed's UTF-8 bytes, mod 100             (0 to 99; offset basis 0x811c9dc5, prime 0x01000193)
//   path = the first path whose running total of percents is above slot
// A path of p percent therefore gets the slots from its running total before it to that total plus p, about p% of seeds (the mod 100 of a
// 32-bit number is off by 0.000002%). The version is not in the seed, and neither are the percents, so editing a split's shares moves
// only the contacts near the edges that moved.

/** A split has two to five paths (GoHighLevel's limit). */
export const SPLIT_PATHS = { min: 2, max: 5 } as const;

/** What the publish check (SPLIT_TOTAL) and the card say when the paths' percents do not add up to 100. */
export const SPLIT_TOTAL_WORDS = "The paths must add up to 100%.";

/** 32-bit FNV-1a of the text's UTF-8 bytes. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The seed a record's draw at one split is made from. `subjectType` is the run's subject_type (contact, opportunity, ...). */
export const splitSeed = (workflowId: number, nodeId: string, subjectType: string, subjectId: number): string => `${workflowId}:${nodeId}:${subjectType}:${subjectId}`;

/** The index of the path the seed takes. A split that does not add up to 100 (a draft, never a published version) still answers a path
 *  that exists: the last, for the slots past the total. */
export function splitPath(percents: number[], seed: string): number {
  const slot = fnv1a(seed) % 100;
  let total = 0;
  for (let i = 0; i < percents.length; i++) {
    total += percents[i]!;
    if (slot < total) return i;
  }
  return Math.max(percents.length - 1, 0);
}

/** `count` paths sharing 100 as evenly as whole numbers allow; the first paths take the odd points: 3 paths are 34, 33, 33. */
export function equalShares(count: number): number[] {
  const base = Math.floor(100 / count);
  const extra = 100 - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}
