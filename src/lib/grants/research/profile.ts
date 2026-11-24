// Phase 3 Task 24 (spec §4.4, §6.4, §8.1, §8.2, §9.5; task-24-carries.md): one version of a grant's research profile, assembled from the
// sections' kept extract items, the award patterns code computed and the model's analysis once checked. Published, computed and inferred
// statements never share a draft. Patterns and "publishes no X" sentences are written here by code; the analysis may only build on items and
// patterns by id, and an analysis that breaks a rule of §6.4 is dropped and counted, never relabelled. Pure.
import type { ComputedPattern } from "@/lib/grants/awards/patterns";
import type { ExtractedItem, UnclearItem } from "@/lib/grants/jobs/extract-section";
import { canonicalJson } from "./cache-key";
import { bannedWords, type ClaimType, hasNumberOrNumberWord, type InferItem, numbersOf, numberWordsOf, PREFERENCE_WORDS, type ProfilePart } from "./claims";
import { fold, sha256Hex } from "./split";

/** One statement as grant_profile_save takes it. builds_on_positions and a value's parent_item_id or criterion_item_id name other drafts by position; the save stores ids. */
export type ProfileItemDraft = {
  position: number;
  origin: "extract" | "code" | "infer";
  part: ProfilePart;
  claim_type: ClaimType;
  text: string;
  value: unknown | null;
  section_id: number | null;
  quote: string | null;
  char_start: number | null;
  char_end: number | null;
  page: number | null;
  occurrences: number | null;
  support: "code" | "code_model" | null;
  award_ids: number[];
  n: number | null;
  builds_on_positions: number[];
  confidence: "low" | "medium" | "high" | null;
};
type Draft = Omit<ProfileItemDraft, "position">;
const blank = (): Omit<Draft, "origin" | "part" | "claim_type" | "text"> => ({
  value: null, section_id: null, quote: null, char_start: null, char_end: null, page: null, occurrences: null, support: null, award_ids: [], n: null,
  builds_on_positions: [], confidence: null,
});

// The parts a funder states in its own words (spec §8.1). historical_award is computed (§9.5); ai_use_rule is its own approved record (§4.4.1).
const PUBLISHED_PARTS: Partial<Record<ProfilePart, string>> = {
  mission: "mission statement",
  priority: "stated priorities",
  program_purpose: "statement of the program's purpose",
  eligibility: "eligibility rules",
  application_instruction: "application instructions",
  submission_rule: "submission rules",
  restriction: "restrictions",
  criterion: "scoring criteria",
  budget_rule: "budget rules",
  reviewer_guidance: "reviewer guidance",
  outcome_information: "outcome information",
};
const TEXT_MAX = 600;
const TITLE_MAX = 120;

/** How a "publishes none" statement opens (Task 31 reads an approved one as the criteria reviewed: spec §11.3). */
export const PUBLISHES_NO = "This funder publishes no";
/** "This funder publishes no <part> in the documents read (<titles>).", the titles cut so the sentence fits its 600 characters. */
function missingSentence(noun: string, documents: readonly string[]): string {
  const head = `${PUBLISHES_NO} ${noun} in the documents read (`;
  const room = TEXT_MAX - head.length - ").".length - ` and ${documents.length} more`.length;
  const titles = documents.map((t) => (t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t));
  const kept: string[] = [];
  for (const t of titles) {
    if ([...kept, t].join(", ").length > room) break;
    kept.push(t);
  }
  const rest = titles.length - kept.length;
  return `${head}${kept.join(", ")}${rest ? ` and ${rest} more` : ""}).`;
}

/** Task 28b (the 27a carry): the line for a part the model did extract but whose every item the checks dropped or withheld. */
export const NOT_CONFIRMED = "Could not confirm";
export const notConfirmedSentence = (noun: string): string => `${NOT_CONFIRMED} ${noun} from the documents read. Check the official documents.`;

/**
 * One code missing_evidence item for each part the documents read publish nothing for (spec §8.1); positions are their order here. Until every
 * section of every document is read (`sections`), no part is called unpublished: the item says it was not found so far (fix round 1, I-5),
 * naming its part (Task 26 carry 3). A part with items the checks dropped (`dropped`, the section results' counts by part) is never called
 * unpublished either: its item says it could not be confirmed (Task 28b).
 */
export function publishedMissing(extracted: readonly ExtractedItem[], documents: readonly string[], sections?: { read: number; total: number },
                                 dropped: Partial<Record<ProfilePart, number>> = {}): ProfileItemDraft[] {
  const found = new Set(extracted.map((i) => i.part));
  const sentence = (part: ProfilePart, noun: string) =>
    (dropped[part] ?? 0) > 0 ? notConfirmedSentence(noun)
      : !sections || sections.read >= sections.total ? missingSentence(noun, documents) : `No ${noun} found in the sections read so far (${sections.read} of ${sections.total}).`;
  return Object.entries(PUBLISHED_PARTS)
    .filter(([part]) => !found.has(part as ProfilePart))
    .map(([part, noun], position) => ({ ...blank(), position, origin: "code", part: part as ProfilePart, claim_type: "missing_evidence", text: sentence(part as ProfilePart, noun!) }));
}

// Whether sections a and b are one document: the same section, or two windows sectionDocs gives one document version
const oneDocument = (sectionDocs: ReadonlyMap<number, number> | undefined, a: number, b: number) =>
  a === b || (sectionDocs?.has(a) === true && sectionDocs.get(a) === sectionDocs.get(b));

/**
 * A quote in the 1,500-character overlap of two windows of one section is read in both (Review Focus 1): an item with the same part, offsets
 * and quote as one kept from another window (another section row) is that one, and folds. Two items of one answer that quote the same
 * sentence are two rules, and both stay (fix round 1, I-3). FR-7 (WL2's "2.d" twice): a criterion another window of the same document
 * (`sectionDocs`; none given, none folds) read from the same first character with a longer quote that opens with its own is that one too,
 * and the longer stands. Every caller that numbers the merged list (analysisRefs, assembleProfile) passes the same `sectionDocs`.
 */
export function mergeDuplicates(items: readonly ExtractedItem[], sectionDocs?: ReadonlyMap<number, number>): ExtractedItem[] {
  const keptIn = new Map<string, number>(); // each key's section, as first kept
  const kept = items.filter((i) => {
    const key = canonicalJson([i.part, i.char_start, i.char_end, fold(i.quote)]);
    const first = keptIn.get(key);
    if (first === undefined) keptIn.set(key, i.section_id);
    return first === undefined || first === i.section_id;
  });
  return kept.filter((i) => i.part !== "criterion" || !kept.some((o) => o.part === "criterion" && o.section_id !== i.section_id
    && oneDocument(sectionDocs, o.section_id, i.section_id) && o.char_start === i.char_start && o.char_end > i.char_end && fold(o.quote).startsWith(fold(i.quote))));
}

// ---------------------------------------------------------------- criteria and their parents (carry 2; fix round 1, I-1 and I-4)

// The numbering a quote opens with. "2", "2.a", "2a", "2(a)", "2.1", after an optional "Criterion" or "Factor", is a number, as its parts;
// "a.", "(a)", "a)", "(i)", "iv." is a sub-item with no number of its own, and so is "(2)" (FR-7: WL2's "(2) Compliance with Grant
// Requirements" under 4.e). The "(n)" form (`paren`) nests only in its own window, under a parent with more points (fix round 1, F7).
type Label = { parts: string[] } | { lettered: true; paren: boolean };
const NUMBERED = /^(?:(?:criterion|factor)\s+)?(\d+(?:\.\d+)*)(?:\.?([a-z])(?![a-z])|\(([a-z0-9]{1,3})\))?/;
const LETTERED = /^\(?(?:[a-z]|[ivx]{1,4})[.)]\s/;
const PAREN = /^\(\d{1,2}\)\s/;
function labelOf(quote: string): Label | null {
  const q = fold(quote);
  const n = q.match(NUMBERED);
  if (n) return { parts: [...n[1]!.split("."), ...[n[2] ?? n[3]].filter((x): x is string => x !== undefined)] };
  return LETTERED.test(q) || PAREN.test(q) ? { lettered: true, paren: PAREN.test(q) } : null;
}
const partsOf = (quote: string) => {
  const label = labelOf(quote);
  return label && "parts" in label ? label.parts.join(".") : null;
};
const isSub = (quote: string) => {
  const label = labelOf(quote);
  return label !== null && ("lettered" in label || label.parts.length > 1);
};

/**
 * Each value with its link set by code where the published text makes it plain, as a position in `published`. A link the model wrote is
 * never kept (carry 2): a criterion's parent_item_id and guidance's criterion_item_id are code's, or null. A sub-criterion's parent is the
 * innermost criterion of its section whose quote holds its quote; else the one its number names ("2" for "2.a" or "2a"), the nearest before
 * it when the number repeats; else, for a lettered sub-item ("a.", "(i)"), the nearest numbered criterion before it in its section. Reviewer
 * guidance's criterion is one whose quote holds it, or whose number it opens with. FR-7 (WL2): "its section" is every window of its document
 * when `sectionDocs` names both sections' document (offsets are the document's), so 2.d under a "2" read in the window before is nested.
 */
function linkedValues(published: readonly ExtractedItem[], sectionDocs?: ReadonlyMap<number, number>): unknown[] {
  const together = (a: number, b: number) => oneDocument(sectionDocs, a, b);
  const points = (x: ExtractedItem) => (x.value as { points?: unknown } | null)?.points;
  return published.map((item, self) => {
    if (item.part !== "criterion" && item.part !== "reviewer_guidance") return item.value;
    const candidates = published.flatMap((c, at) => (at !== self && c.part === "criterion" && together(c.section_id, item.section_id) ? [{ c, at }] : []));
    const span = (x: ExtractedItem) => x.char_end - x.char_start;
    const holding = candidates
      .filter(({ c }) => c.char_start <= item.char_start && item.char_end <= c.char_end && span(c) > span(item))
      .sort((a, b) => span(a.c) - span(b.c))[0];
    const label = labelOf(item.quote);
    // never one inside its own quote, so no two criteria name each other
    const outside = candidates.filter(({ c }) => !(item.char_start <= c.char_start && c.char_end <= item.char_end));
    let named: { c: ExtractedItem; at: number } | undefined;
    if (label && "parts" in label) {
      const wanted = (item.part === "criterion" ? label.parts.slice(0, -1) : label.parts).join(".");
      const all = wanted ? outside.filter(({ c }) => partsOf(c.quote) === wanted) : [];
      named = all.filter(({ c }) => c.char_start < item.char_start).sort((a, b) => b.c.char_start - a.c.char_start)[0] ?? all[0];
    } else if (label && item.part === "criterion") {
      const mine = points(item);
      const fits = (c: ExtractedItem) => !label.paren
        || (c.section_id === item.section_id && (typeof mine !== "number" || typeof points(c) !== "number" || mine < (points(c) as number)));
      named = outside.filter(({ c }) => c.char_start < item.char_start && partsOf(c.quote) !== null && fits(c)).sort((a, b) => b.c.char_start - a.c.char_start)[0];
    }
    const parent = (holding ?? named)?.at ?? null;
    const key = item.part === "criterion" ? "parent_item_id" : "criterion_item_id";
    if (item.value !== null && typeof item.value === "object") return { ...item.value, [key]: parent };
    return item.part === "reviewer_guidance" && parent !== null ? { criterion_item_id: parent } : item.value; // a criterion whose value was cleared keeps none
  });
}

type CriterionValue = { points?: number | null; parent_item_id?: number | null };
/**
 * The published points of the profile's criteria, each counted once: the criteria with no parent. Null when the structure is unclear, since
 * points may then be counted twice: a sub-item ("2.a", "a.") that states points but whose parent could not be told; two or more criteria
 * with points of which one has no plain number to place it; or a parent with no points of its own over sub-items that state some.
 */
export function criteriaPoints(items: readonly ProfileItemDraft[]): number | null {
  const criteria = items.filter((d) => d.origin === "extract" && d.part === "criterion");
  const v = (d: ProfileItemDraft) => (d.value ?? {}) as CriterionValue;
  const stated = (d: ProfileItemDraft) => typeof v(d).points === "number";
  const top = criteria.filter((d) => v(d).parent_item_id == null);
  const pointed = top.filter(stated);
  if (pointed.some((d) => isSub(d.quote ?? ""))) return null;
  if (pointed.length > 1 && pointed.some((d) => partsOf(d.quote ?? "") === null)) return null;
  if (top.some((d) => !stated(d) && criteria.some((c) => v(c).parent_item_id === d.position && stated(c)))) return null;
  return pointed.reduce((sum, d) => sum + (v(d).points ?? 0), 0);
}

// ---------------------------------------------------------------- the analysis (spec §6.4)

export type AnalysisContext = {
  ids: ReadonlySet<number>;
  analysisIds: ReadonlySet<number>;
  patternIds: ReadonlySet<number>;
  requirementIds: ReadonlySet<number>;
  /** each id's numbers and number words, as numbersOf and numberWordsOf read its text */
  numbers: ReadonlyMap<number, ReadonlySet<string>>;
};

const PREFERENCE = new RegExp(`\\b(?:${PREFERENCE_WORDS.join("|")})\\b`, "i");

/** The analysis that stands: each id it builds on exists and one is not itself analysis; no promise, odds or award wording; on a pattern, no number at all; a preference only with an official requirement cited; every number in what it cites. */
export function checkAnalysis(items: readonly InferItem[], ctx: AnalysisContext): { kept: InferItem[]; dropped: number } {
  const kept = items.filter((item) => {
    const refs = [...new Set(item.builds_on)];
    if (item.text.trim() === "") return false; // the save refuses a blank sentence, and the cached answer would block every save after (M-3)
    if (refs.length === 0 || refs.some((id) => !ctx.ids.has(id)) || refs.every((id) => ctx.analysisIds.has(id))) return false;
    if (bannedWords(item.text) !== null) return false;
    const said = [...numbersOf(item.text), ...numberWordsOf(item.text)];
    if (refs.some((id) => ctx.patternIds.has(id)) && (hasNumberOrNumberWord(item.text) || said.length > 0)) return false;
    if (PREFERENCE.test(item.text) && !refs.some((id) => ctx.requirementIds.has(id))) return false;
    const cited = new Set(refs.flatMap((id) => [...(ctx.numbers.get(id) ?? [])]));
    return said.every((n) => cited.has(n));
  });
  return { kept, dropped: items.length - kept.length };
}

type Ref = { id: number; index: number; text: string; hash: string };
// a pattern sentence is code's own: checked like any sentence we write (carry 4); the templates never trip it
const spoken = (patterns: readonly ComputedPattern[]) => patterns.filter((p) => bannedWords(p.text) === null);

/**
 * The ids the analysis step reads and cites (carry 3): the published items (merged as assembleProfile merges them) numbered 1 to N, then the
 * patterns N + 1 onwards, so an item id never equals a pattern id. Each list is numbered in the order of its hashes (what the model reads:
 * part and text, a pattern's sentence), so the inputs of one cache key always get the same ids. `index` is the place in the merged list.
 */
export function analysisRefs(extracted: readonly ExtractedItem[], patterns: readonly ComputedPattern[], sectionDocs?: ReadonlyMap<number, number>): { items: (Ref & { part: ProfilePart })[]; patterns: Ref[]; context: AnalysisContext } {
  const byHash = <T extends { hash: string; index: number }>(list: T[]) => list.sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : a.index - b.index));
  const items = byHash(mergeDuplicates(extracted, sectionDocs).map((i, index) => ({ index, part: i.part, text: i.text, hash: sha256Hex(canonicalJson([i.part, i.text])) })))
    .map((r, i) => ({ ...r, id: i + 1 }));
  const pats = byHash(spoken(patterns).map((p, index) => ({ index, text: p.text, hash: sha256Hex(p.text) }))).map((r, i) => ({ ...r, id: items.length + i + 1 }));
  const all = [...items, ...pats];
  return {
    items,
    patterns: pats,
    context: {
      ids: new Set(all.map((r) => r.id)),
      analysisIds: new Set(),
      patternIds: new Set(pats.map((r) => r.id)),
      requirementIds: new Set(items.map((r) => r.id)),
      numbers: new Map(all.map((r) => [r.id, new Set([...numbersOf(r.text), ...numberWordsOf(r.text)])])),
    },
  };
}

// ---------------------------------------------------------------- the profile

const LINKS = ["parent_item_id", "criterion_item_id"];
// a value as the funder's words set it: without the links code sets (a stored one is an id, the model's a number of its own); none when nothing else is left
const unlinked = (value: unknown): unknown => {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) return value ?? null;
  const rest = Object.fromEntries(Object.entries(value).filter(([k]) => !LINKS.includes(k)));
  return Object.keys(rest).length > 0 ? rest : null;
};

/**
 * Task 28a (ruling G3B-a I-3, spec §8.3.5): each statement read again whose part, quote and value are those of a published statement of the
 * current version (`current`, its stored rows) takes that statement's sentence, the one its approver saw, so a model rewording the same words
 * changes no inputs_hash and voids no approval. A statement worded as before keeps its own first, so two statements of one quote never take one
 * sentence.
 */
export function keepWording(extracted: readonly ExtractedItem[], current: readonly { origin: string; part: string; text: string; quote: string | null; value: unknown }[]): ExtractedItem[] {
  const key = (i: { part: string; quote: string | null; value: unknown }) => canonicalJson([i.part, i.quote, unlinked(i.value)]);
  const sentences = new Map<string, string[]>(); // each key's sentences in the current version, not yet taken
  for (const r of current) if (r.origin === "extract") sentences.set(key(r), [...(sentences.get(key(r)) ?? []), r.text]);
  const own = extracted.map((i) => {
    const left = sentences.get(key(i));
    const at = left?.indexOf(i.text) ?? -1;
    if (at >= 0) left!.splice(at, 1);
    return at >= 0;
  });
  return extracted.map((i, n) => (own[n] ? i : { ...i, text: sentences.get(key(i))?.shift() ?? i.text }));
}

/**
 * The drafts of one version, in this order: the published items (merged, criteria linked), one "publishes no X" item for each part with
 * nothing published (a part whose items the support check did not confirm is not called unpublished), the patterns, then the analysis
 * (checked by checkAnalysis, its ids those of analysisRefs over the same inputs) pointed at the positions it builds on.
 */
export function assembleProfile(input: {
  extracted: readonly ExtractedItem[];
  unclear: readonly UnclearItem[];
  patterns: readonly ComputedPattern[];
  analysis: readonly InferItem[];
  documents: readonly string[];
  sections?: { read: number; total: number }; // the sections read of every document; none given is all of them
  dropped?: Partial<Record<ProfilePart, number>>; // the items the checks dropped or withheld, by part (sectionResult's dropped_parts)
  sectionDocs?: ReadonlyMap<number, number>; // FR-7: each section's document version, so criteria nest across the windows of one document
}): { items: ProfileItemDraft[]; published_count: number; inferred_count: number } {
  const published = mergeDuplicates(input.extracted, input.sectionDocs);
  const values = linkedValues(published, input.sectionDocs);
  const unclearParts = new Set(input.unclear.map((u) => u.part));
  const missing: Draft[] = publishedMissing(published, input.documents, input.sections, input.dropped).filter((d) => !unclearParts.has(d.part));
  const patterns = spoken(input.patterns);
  const refs = analysisRefs(input.extracted, input.patterns, input.sectionDocs);
  const positionOf = new Map<number, number>([
    ...refs.items.map((r): [number, number] => [r.id, r.index]),
    ...refs.patterns.map((r): [number, number] => [r.id, published.length + missing.length + r.index]),
  ]);
  const inferred = input.analysis.flatMap((a): Draft[] => {
    const on = [...new Set(a.builds_on.flatMap((id) => positionOf.get(id) ?? []))];
    return on.length ? [{ ...blank(), origin: "infer", part: a.part, claim_type: a.claim_type, text: a.text, builds_on_positions: on, confidence: a.confidence }] : [];
  });
  const drafts: Draft[] = [
    ...published.map((i, at): Draft => ({
      ...blank(), origin: "extract", part: i.part, claim_type: "official_requirement", text: i.text, value: values[at] ?? null, section_id: i.section_id,
      quote: i.quote, char_start: i.char_start, char_end: i.char_end, page: i.page, occurrences: i.occurrences, support: i.support,
    })),
    ...missing,
    ...patterns.map((p): Draft => ({ ...blank(), origin: "code", part: "historical_award", claim_type: "historical_pattern", text: p.text, value: p.value, award_ids: p.award_ids, n: p.value.n })),
    ...inferred,
  ];
  return { items: drafts.map((d, position) => ({ ...d, position })), published_count: published.length, inferred_count: inferred.length };
}
