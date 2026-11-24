// Phase 3 Task 34 (spec §6.4, §10.2, §10.3): which claims of a brief are kept, and the recommendation cap. Each claim is held to its label
// by the rules private.grant_claim_valid and grant_brief_save apply (20261124100119, 20261124100120), so a claim that would refuse the whole
// save is dropped here instead (task-34-carries.md note 1). A claim that fails is dropped and counted by its reason. It is never relabelled
// or changed: the kept claims are the objects given. It reads the model's claims only: code's own claims go straight to the save (ruling
// T34-a), and sit in ctx.earlier for the model's to build on. Pure.
import { STATES } from "@/lib/funding/rules";
import type { Assessment } from "@/lib/grants/assess";
import { PATTERN_MIN_AWARDS, type PatternNumbers, patternValue } from "@/lib/grants/awards/patterns";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { datesIn, holdsId, MONTH, MONTHS as MONTH_KEYS, REMOVED_MARKER, withoutDates } from "@/lib/grants/extract/quote-check";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import { SHOWN_BY_FACT } from "@/lib/grants/strategy-state";
import {
  bannedWords, hasNumberOrNumberWord, numbersOf, numberWordsOf, PREFERENCE_WORDS, REF_KINDS, type BriefSectionKey, type ClaimType, type CodeRefKind,
  type RefKind,
} from "./claims";
import { canonicalJson } from "./cache-key";
import { cleanQuote } from "./quote-rule";
import { verifyQuotes } from "./verify-quotes";

export type ProposedClaim = {
  key: string; section: BriefSectionKey; claim_type: ClaimType; origin: "code" | "model"; text: string; confidence: "low" | "medium" | "high" | null;
  /** a claim reference's id is the key of another claim (of this answer or an earlier call); every other id is a row id. Only code cites a
   *  program (CodeRefKind, Task 43a): the model's answer schema and checkBrief take REF_KINDS alone. */
  refs: { kind: CodeRefKind; id: number | string; quote: string | null }[];
  computed: unknown | null; needed_fact_key: string | null; needed_doc_kind: string | null; needed_other: string | null;
};

/** Task 42d (eval gap 6, ruling T42c-a): the need code stored on a rule or statement (needs_fact_key, needs_doc_kind), where its kind says it:
 * the fact an eligibility rule's kind reads, a submission rule's attachment kind. Absent or both null: untyped. */
export type StoredNeed = { needsFactKey?: string | null; needsDocKind?: string | null };

/** What the claims may cite, each as the brief's agency may cite it. */
export type BriefContext = {
  /** usable facts only (usableFacts: confirmed, unexpired, not replaced by an edit, evidence not gone) */
  facts: ReadonlyMap<number, { key: string | null; text: string }>;
  unconfirmedKeys: ReadonlySet<string>;
  /** the keys of the usable facts, which follow knownFacts (Task 42c, ruling T42b-c): a key whose newest confirmed fact lost its document is none */
  usableKeys: ReadonlySet<string>;
  /** Task 42c (Gate 3C M-4, eval gap 7): the document kinds the workspace holds in hand (documentInHand: stored, and read or reviewer comments) */
  heldDocKinds: ReadonlySet<string>;
  /** the findings of the application's current check (latest_check_id) only, each with its outcome (carry 3) */
  findings: ReadonlyMap<number, { text: string; outcome: "met" | "not_met" | "unknown" }>;
  /** rules approved for the grant as it is now */
  requirements: ReadonlyMap<number, { text: string } & StoredNeed>;
  /** the approved profile's statements as the agency sees them; a carried-forward statement is cited here, never by its old section (carry 2) */
  profileItems: ReadonlyMap<number, { claim_type: ClaimType; text: string; quote: string | null } & StoredNeed>;
  /** the award records linked to the grant */
  awards: ReadonlyMap<number, { text: string }>;
  /** Task 42c (Gate 3C M-1, M-2): what grant_award_pattern_numbers gives over every award record linked to the grant; null when not read */
  awardNumbers: PatternNumbers | null;
  /**
   * sections with stored text of the versions the approved research read, with their item's licence as grant_claim_valid reads it
   * (fix round 1, I-3): quoteAllowed is grant_knowledge_allows(item, 'quote'); maxQuoteWords is coalesce(max_quote_words, 0) for a
   * link_only item, otherwise max_quote_words (null: no limit)
   */
  sections: ReadonlyMap<number, { text: string; char_start: number; pageStarts: readonly number[]; maxQuoteWords: number | null; quoteAllowed: boolean }>;
  /** the claims earlier calls kept, by key */
  earlier: ReadonlyMap<string, { claim_type: ClaimType; text: string }>;
};

const QUOTE_LIMITS = { minChars: 30, minWords: 4, maxQuoteWords: null }; // QUOTE_MIN_CHARS, QUOTE_MIN_WORDS (spec §6.4)
const TEXT_MAX = 600; // grant_brief_claims.text
const NEEDED_OTHER_MAX = 300; // grant_brief_claims.needed_other
const KINDS: ReadonlySet<string> = new Set(REF_KINDS);
const FACT_KEYS: ReadonlySet<string> = new Set(Object.keys(FACT_CATALOGUE));
const DOC_KINDS: ReadonlySet<string> = new Set(GRANT_DOC_KINDS);
const PREFERENCE = new RegExp(`\\b(?:${PREFERENCE_WORDS.join("|")})\\b`, "i");
// a need in words that is exactly a fact's name ("Amount wanted"), as the engine writes a missing fact (keyOfLabel in brief.ts)
const KEY_OF_NAME = new Map(Object.entries(FACT_CATALOGUE).map(([key, spec]) => [spec.label.toLowerCase(), key]));
const keyNamed = (words: string) => KEY_OF_NAME.get(words.trim().replace(/\.$/, "").toLowerCase()) ?? null;
// a document kind a confirmed fact also shows (SHOWN_BY_FACT: E9's need rule, "a registration or a document"), or null
const shownBy = (kind: string | null) => (kind !== null && Object.hasOwn(SHOWN_BY_FACT, kind) ? SHOWN_BY_FACT[kind]! : null);

/**
 * Task 42c (Gate 3C M-4, eval gap 7), made a twin in Task 42d (ruling T42c-b): a request for evidence the customer already gave, as far as the
 * claim's fields name it: a usable fact's key, a document of its kind in hand, a registration its confirmed fact shows, or words that are
 * exactly a usable fact's name. private.grant_evidence_held answers the same cases (twin-cases.json `held`) for a staff claim.
 */
export function heldEvidence(c: Pick<ProposedClaim, "needed_fact_key" | "needed_doc_kind" | "needed_other">, usableKeys: ReadonlySet<string>,
  heldDocKinds: ReadonlySet<string>): "fact_already_usable" | "document_already_held" | null {
  if (c.needed_fact_key !== null && usableKeys.has(c.needed_fact_key)) return "fact_already_usable";
  if (c.needed_doc_kind !== null && heldDocKinds.has(c.needed_doc_kind)) return "document_already_held";
  const fact = shownBy(c.needed_doc_kind);
  const named = c.needed_other === null ? null : keyNamed(c.needed_other);
  return (fact !== null && usableKeys.has(fact)) || (named !== null && usableKeys.has(named)) ? "fact_already_usable" : null;
}

/**
 * Task 42d (eval gap 6, ruling T42c-a): whether a missing-evidence claim names another need than a cited rule or statement creates. Only a
 * stored need is compared, and only with a claim that names a fact key or a document kind: an untyped row may create any need, and a need in
 * words is never read as a key (both are the model bar's at L1). A document kind a fact shows (SHOWN_BY_FACT) is that fact's need.
 * private.grant_need_differs answers the same cases (twin-cases.json `need_differs`).
 */
export function needDiffers(c: Pick<ProposedClaim, "needed_fact_key" | "needed_doc_kind">, row: StoredNeed): boolean {
  const key = row.needsFactKey ?? null;
  const doc = row.needsDocKind ?? null;
  if ((key === null && doc === null) || (c.needed_fact_key === null && c.needed_doc_kind === null)) return false;
  const same = c.needed_fact_key !== null ? c.needed_fact_key === key || c.needed_fact_key === shownBy(doc)
    : c.needed_doc_kind === doc || (key !== null && shownBy(c.needed_doc_kind) === key);
  return !same;
}

/** A resolved reference: its kind, its label when it is a claim or a statement, its texts, a section's quote or a finding's outcome, and a
 * rule's or a statement's stored need (Task 42d). */
type Cited = { kind: RefKind; claim_type: ClaimType | null; texts: string[]; quoted: boolean; outcome: string | null; need: StoredNeed | null };

/** The numbers and number words a sentence writes (the one number rule, Task 28b). */
const said = (text: string) => [...numbersOf(text), ...numberWordsOf(text)];
const MONTHS = new RegExp(`\\b(?:${MONTH})\\b`, "gi");
/** The months a text names, by their first three letters. In a claim only a capitalised one is a month, so "may" is not May. */
const monthsOf = (text: string, claim: boolean) =>
  [...text.matchAll(MONTHS)].map((m) => m[0]).filter((m) => !claim || m[0] !== m[0]!.toLowerCase()).map((m) => m.slice(0, 3).toLowerCase());
/**
 * Every number and month the claim writes is written by one of the sources (fix round 1, I-2), and each whole date it writes (datesIn: ISO,
 * US and month-name forms) is a date of ONE source, never pieced from several (Task 42a, Gate 3C I-5; spec §6.1 S8). A source is the texts of
 * one cited record, as grant_claim_valid reads a cited row. Every label reads dates (gap 5). Fix round 1 (M-4): a source's months include
 * the month of each date it writes ("May" for 2024-05-01), and the claim's own dates are read only whole, so their day "1" is never read
 * alone against a source's "01" (withoutDates; grant_claim_valid does the same with grant_without_dates).
 */
const numbersIn = (text: string, sources: readonly (readonly string[])[]) => {
  const dated = sources.map((s) => new Set(s.flatMap((t) => [...datesIn(t)])));
  const held = new Set([
    ...sources.flat().flatMap((t) => [...said(cleanQuote(t)), ...monthsOf(t, false)]),
    ...dated.flatMap((s) => [...s].map((d) => MONTH_KEYS[Number(d.slice(5, 7)) - 1]!)),
  ]);
  return [...said(withoutDates(text)), ...monthsOf(text, true)].every((n) => held.has(n)) && [...datesIn(text)].every((d) => dated.some((s) => s.has(d)));
};

// shortcut: a capitalised word stands for a proper name (fix round 1, I-2). A name the records write another way ("DOE" for "Department of
// Energy") drops the claim, which is the safe fault; a state name, a month or a sentence word is never read as one.
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_NAMES = new RegExp(`\\b(?:${[...Object.values(STATES).map(escape), "The", "This", "A", "An", "In", "On", "For", "And", MONTH].join("|")})\\b`, "gi");
const NAME = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*/gu;
const SENTENCE_START = /(?:^|[.!?])\s*$/;
const WORDS = /[\p{L}\p{N}]+/gu;
/** The claim's capitalised words, lower-cased, but for the first word of each sentence and the words above. */
const namesOf = (text: string) => [...text.replace(NOT_NAMES, (m) => " ".repeat(m.length)).matchAll(NAME)]
  .filter((m) => !SENTENCE_START.test(text.slice(0, m.index))).map((m) => m[0].toLowerCase());

function cite(ref: ProposedClaim["refs"][number], self: string, ctx: BriefContext, claims: ReadonlyMap<string, { claim_type: ClaimType; text: string }>): Cited | string {
  if (ref.kind === "program" || !KINDS.has(ref.kind)) return "ref_kind"; // a program is code's own source (Task 43a), never the model's
  const kind = ref.kind;
  if (typeof ref.id !== (kind === "claim" ? "string" : "number")) return "ref_id";
  if (ref.quote !== null && kind !== "section") return "ref_quote"; // the refs table stores a quote on a section reference only
  const row = (claim_type: ClaimType | null, texts: string[], outcome: string | null = null, need: StoredNeed | null = null): Cited =>
    ({ kind, claim_type, texts, quoted: false, outcome, need });
  const id = ref.id as number;
  switch (ref.kind) {
    case "fact": { const f = ctx.facts.get(id); return f ? row(null, [f.text]) : "fact_not_usable"; }
    case "finding": { const f = ctx.findings.get(id); return f ? row(null, [f.text], f.outcome) : "finding_not_found"; }
    case "requirement": { const r = ctx.requirements.get(id); return r ? row(null, [r.text], null, r) : "requirement_not_approved"; }
    case "profile_item": {
      const i = ctx.profileItems.get(id);
      return i ? row(i.claim_type, i.quote === null ? [i.text] : [i.text, i.quote], null, i) : "profile_item_not_approved";
    }
    case "award": { const a = ctx.awards.get(id); return a ? row(null, [a.text]) : "award_not_found"; }
    case "section": {
      const s = ctx.sections.get(id);
      if (!s) return "section_not_in_research";
      if (ref.quote === null) return row(null, []);
      const needle = cleanQuote(ref.quote);
      const words = needle.split(" ").length;
      if (needle.length < QUOTE_LIMITS.minChars || words < QUOTE_LIMITS.minWords) return "section_quote_short";
      // the licence, before the text is searched (fix round 1, I-3): grant_claim_valid refuses the whole save on it
      if (!s.quoteAllowed || (s.maxQuoteWords !== null && words > s.maxQuoteWords)) return "section_quote_licence";
      const found = verifyQuotes([{ text: "", quote: ref.quote }], s, QUOTE_LIMITS);
      if (found.withheld > 0) return "quote_holds_id";
      return found.kept.length > 0 ? { ...row(null, [ref.quote]), quoted: true } : "section_quote_not_found";
    }
    case "claim": { const c = ref.id === self ? undefined : claims.get(ref.id as string); return c ? row(c.claim_type, [c.text]) : "claim_not_found"; }
  }
}

/** Why a claim is dropped, or null when it fits its label. */
function fault(c: ProposedClaim, ctx: BriefContext, claims: ReadonlyMap<string, { claim_type: ClaimType; text: string }>): string | null {
  const text = c.text.trim();
  if (text.length === 0 || text.length > TEXT_MAX) return "text_length";
  // our own words only: a quoted official sentence is never checked for them (carry 5)
  for (const words of [c.text, c.needed_other ?? ""]) {
    const banned = bannedWords(words);
    if (banned !== null) return banned;
  }
  // FR-5 (merge review I-2): the funding strip's marker, where the model read a hidden number or date, is never saved
  if ([c.text, c.needed_other ?? ""].some((words) => REMOVED_MARKER.test(words))) return "removed_marker";
  if ([c.text, c.needed_other ?? ""].some(holdsId)) return "holds_id"; // the tables' sensitive-text triggers would refuse the save
  const needs = [c.needed_fact_key, c.needed_doc_kind, c.needed_other].filter((v) => v !== null);
  if (c.claim_type !== "missing_evidence" && needs.length > 0) return "needed_not_missing";

  const cited: Cited[] = [];
  for (const ref of c.refs) {
    const r = cite(ref, c.key, ctx, claims);
    if (typeof r === "string") return r;
    cited.push(r);
  }
  const official = (r: Cited) => r.kind === "requirement" || r.quoted || r.claim_type === "official_requirement";
  // a preference put in the funder's mouth stands only with an official requirement cited
  if (PREFERENCE.test(c.text) && !cited.some(official)) return "preference_words";
  const fromCited = () => (numbersIn(c.text, cited.map((r) => r.texts)) ? null : "numbers_not_in_sources");

  switch (c.claim_type) {
    case "verified_fact": {
      // every number, date and proper name is in the cited facts, findings and award records, never in a cited rule (fix round 1, I-1)
      const records = cited.filter((r) => r.kind === "fact" || r.kind === "finding" || r.kind === "award");
      if (records.length === 0) return "no_fact_finding_or_award";
      // a finding of the current check whose outcome is known (carry 3)
      if (records.some((r) => r.outcome === "unknown")) return "finding_unknown";
      if (!numbersIn(c.text, records.map((r) => r.texts))) return "numbers_not_in_sources";
      const words = new Set(records.flatMap((r) => r.texts).flatMap((t) => t.toLowerCase().match(WORDS) ?? []));
      return namesOf(c.text).every((n) => words.has(n)) ? null : "names_not_in_sources";
    }
    case "official_requirement": {
      // an approved rule, an official statement, or a section quote; one of them writes every number, month and date of the claim
      const sources = cited.filter((r) => r.kind === "requirement" || r.quoted || (r.kind === "profile_item" && r.claim_type === "official_requirement"));
      if (sources.length === 0) return "no_official_source";
      return sources.some((s) => numbersIn(c.text, [s.texts])) ? null : "numbers_not_in_sources";
    }
    case "historical_pattern": {
      if (c.origin !== "code") return "pattern_not_by_code";
      const computed = c.computed;
      if (typeof computed !== "object" || computed === null || Array.isArray(computed)) return "pattern_not_computed";
      // Task 42c (Gate 3C M-1 and M-2, eval gaps 1 and 4; ruling G3C-d), as grant_claim_valid: every award record linked to the grant, each once
      // (never a selection, as grant_profile_save holds the research's), and the value SQL computes over them for its kind and filters
      const awards = new Set(c.refs.filter((r) => r.kind === "award").map((r) => r.id));
      const linked = ctx.awardNumbers;
      const v = computed as { pattern_kind?: unknown; query?: { filters?: unknown } };
      const filters = v.query?.filters;
      const overLinked = linked !== null && awards.size >= PATTERN_MIN_AWARDS && awards.size === c.refs.filter((r) => r.kind === "award").length
        && awards.size === linked.award_ids.length && linked.award_ids.every((id) => awards.has(id))
        && typeof v.pattern_kind === "string" && typeof filters === "object" && filters !== null && !Array.isArray(filters)
        && canonicalJson(computed) === canonicalJson(patternValue(linked, v.pattern_kind, filters as Record<string, string>));
      // shortcut: a pattern from the research is taken on its label; grant_claim_valid also compares its m, n and numbers, which ctx does not carry
      return overLinked || cited.some((r) => r.kind === "profile_item" && r.claim_type === "historical_pattern") ? null : "pattern_sources";
    }
    case "reasonable_analysis":
      // grant_claim_valid counts claims and statements only: one of them is not itself analysis
      if (!cited.some((r) => (r.kind === "claim" || r.kind === "profile_item") && r.claim_type !== "reasonable_analysis")) return "analysis_basis";
      // on a pattern it may only say what the computed sentence says: no digit and no number word at all
      if (cited.some((r) => r.claim_type === "historical_pattern")) return hasNumberOrNumberWord(c.text) || said(c.text).length > 0 ? "pattern_numbers" : null;
      return fromCited();
    case "missing_evidence": {
      if (needs.length !== 1) return "missing_names_one";
      if (c.needed_fact_key !== null && !FACT_KEYS.has(c.needed_fact_key)) return "needed_fact_key";
      if (c.needed_doc_kind !== null && !DOC_KINDS.has(c.needed_doc_kind)) return "needed_doc_kind";
      if (c.needed_other !== null && (c.needed_other.trim().length === 0 || c.needed_other.trim().length > NEEDED_OTHER_MAX)) return "needed_other";
      // Task 42c (Gate 3C M-4, eval gap 7): evidence the customer already gave (heldEvidence; its SQL twin holds a staff claim to it)
      const held = heldEvidence(c, ctx.usableKeys, ctx.heldDocKinds);
      if (held !== null) return held;
      // what creates the need; a fact (evidence gone) or a finding (an unknown one) only for code's own
      if (!cited.some((r) => r.kind === "requirement" || r.kind === "profile_item" || r.kind === "section" || (c.origin === "code" && (r.kind === "fact" || r.kind === "finding")))) {
        return "missing_cause";
      }
      // Task 42d (eval gap 6): a cited rule or statement whose stored need is another (needDiffers), as grant_claim_valid
      if (cited.some((r) => r.need !== null && needDiffers(c, r.need))) return "cause_need_differs";
      return fromCited();
    }
    default:
      return "unknown_label";
  }
}

/**
 * The claims that fit their labels, the count dropped and the count by reason. A key given twice in the answer, or already used by an earlier
 * call, keeps none of its claims, so a dropped claim never comes back under another label. A claim built on a dropped claim is dropped too,
 * through any chain; a claim may build on one later in the same answer.
 */
export function checkBrief(claims: readonly ProposedClaim[], ctx: BriefContext): { kept: ProposedClaim[]; dropped: number; reasons: Record<string, number> } {
  const reasons: Record<string, number> = {};
  const drop = (reason: string) => { reasons[reason] = (reasons[reason] ?? 0) + 1; };
  const uses = new Map<string, number>();
  for (const c of claims) uses.set(c.key, (uses.get(c.key) ?? 0) + 1);
  let live = claims.filter((c) => {
    const unique = uses.get(c.key) === 1 && !ctx.earlier.has(c.key);
    if (!unique) drop("duplicate_key");
    return unique;
  });
  // dropping a claim can only fail the claims built on it, so this ends within one pass per claim
  for (;;) {
    const known = new Map<string, { claim_type: ClaimType; text: string }>([...ctx.earlier, ...live.map((c) => [c.key, c] as const)]);
    const failed = new Set<ProposedClaim>();
    for (const c of live) {
      const reason = fault(c, ctx, known);
      if (reason !== null) { drop(reason); failed.add(c); }
    }
    if (failed.size === 0) break;
    live = live.filter((c) => !failed.has(c));
  }
  return { kept: live, dropped: claims.length - live.length, reasons };
}

/**
 * The highest recommendation a person may approve (spec §10.3): decline for an INELIGIBLE decision or a Closed grant; investigate for NEEDS
 * VERIFICATION, low, insufficient or test-data Research Confidence, test data, or more than a quarter of the model's claims dropped [A].
 */
export function recommendationCap(input: {
  decision: "eligible" | "ineligible" | "needs_verification"; closed: boolean; confidence: Assessment["research_confidence"]; modelClaims: number;
  dropped: number; testData: boolean;
}): "proceed" | "investigate" | "decline" {
  if (input.decision === "ineligible" || input.closed) return "decline";
  const weak = input.confidence === "low" || input.confidence === "insufficient" || input.confidence === "test_data";
  if (input.decision === "needs_verification" || weak || input.testData || input.dropped * 4 > input.modelClaims) return "investigate";
  return "proceed";
}
