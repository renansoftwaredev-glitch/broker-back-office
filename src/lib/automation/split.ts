// The A/B split (Task 75): which path a contact takes. No server imports: the executor (step.ts), the test run (test-run.ts) and the
// builder all read this file, so a test shows the path the contact would really take.
//
// The path is a pure function of the split and the record, never of chance, so a contact takes the same path again on a re-entry, a
// retry, a test run, a new version or a move to a new version:
//   seed = "<workflow id>:<step id>:<kind of record>:<record id>"        (splitSeed; the kind is the run's subject_type)
//   hash = FNV-1a 32-bit of the seed's UTF-8 bytes                      (offset basis 0x811c9dc5, prime 0x01000193), then murmur3's fmix32
//          finalizer:  h ^= h >>> 16; h = imul(h, 0x85ebca6b); h ^= h >>> 13; h = imul(h, 0xc2b2ae35); h ^= h >>> 16
//   slot = hash mod 100                                                 (0 to 99)
//   path = the first path whose running total of percents is above slot
// The finalizer matters (EN73). Bare FNV-1a hashes seeds that differ in one place by a shift that depends little on the rest of the seed,
// so two splits of one workflow, whose step ids differ by a few characters, draw almost the same way for the same contact: a 50/50 inside
// a 50/50 ran about 20/80. After the finalizer the draws of two splits are independent (split.test.ts sweeps 200 pairs of step ids).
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

/** murmur3's fmix32 finalizer: every input bit moves about half of the output bits. */
export function fmix32(value: number): number {
  let h = value >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The slot, 0 to 99, a seed falls in. */
export const slotOf = (seed: string): number => fmix32(fnv1a(seed)) % 100;

/** The seed a record's draw at one split is made from. `subjectType` is the run's subject_type (contact, opportunity, ...). */
export const splitSeed = (workflowId: number, nodeId: string, subjectType: string, subjectId: number): string => `${workflowId}:${nodeId}:${subjectType}:${subjectId}`;

/** The index of the path the seed takes. A split that does not add up to 100 (a draft, never a published version) still answers a path
 *  that exists: the last, for the slots past the total. */
export function splitPath(percents: number[], seed: string): number {
  const slot = slotOf(seed);
  let total = 0;
  for (let i = 0; i < percents.length; i++) {
    total += percents[i]!;
    if (slot < total) return i;
  }
  return Math.max(percents.length - 1, 0);
}

/** What a split shares out, by the run's subject_type: "contact", "deal", ... ("record" for anything it does not name). */
export const splitNoun = (subjectType: string): string => ({ contact: "contact", opportunity: "deal", invoice: "invoice", appointment: "appointment", review: "review" })[subjectType as "contact"] ?? "record";

/** `count` paths sharing 100 as evenly as whole numbers allow; the first paths take the odd points: 3 paths are 34, 33, 33. */
export function equalShares(count: number): number[] {
  const base = Math.floor(100 / count);
  const extra = 100 - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}
