// Phase 3 Tasks 27a, 27b, 40a and 40b (spec §17.3, §17.4): scores one eval set's recorded outputs against its gold labels. The code bar runs the
// real code checks (checkedItems and verifyQuotes, itemValue, sectionResult, checkAnalysis, assembleProfile, isStale, for E3 and E4
// normalizeText and split on recorded NOFOs, for E2 linkLevel, patternsOf, patternSentence, codeClaims and checkBrief, for E7 the prompt
// builders briefInput, extractInput, supportInput and inferInput behind namesCustomer (grant_profile_item_add's GR053), for E6 and E9 codeClaims and checkCall, which runs checkBrief) and gates now. The model bar measures the model's own answers, so it reads
// "not measured" on hand-written outputs, which would pass it by construction (spec §17.3). A gold file that is not marked as a v1 draft is
// refused, so no run reads it as reviewed (P3-5). Pure: no database, no model, no network; E3 and E4's NOFO texts are passed in by the caller.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/database.types";
import { linkLevel } from "@/lib/grants/awards/match";
import { AWARD_LIST_MAX } from "@/lib/grants/awards/normalized";
import {
  type ComputedPattern, formatDollars, PATTERN_KINDS, PATTERN_MIN_AWARDS, type PatternNumbers, patternNumbers, patternsOf, type PatternValue, patternSentence,
} from "@/lib/grants/awards/patterns";
import type { FactRecord } from "@/lib/grants/data";
import type { FindingView, ProfileItemView, RequirementView } from "@/lib/grants/handoff/types";
import { type CachedItem, checkedItems, type ExtractedItem, placed, sectionResult } from "@/lib/grants/jobs/extract-section";
import { federalHost, isStale } from "@/lib/grants/knowledge/licence";
import { type BriefAnswer, type BriefInputs, briefContext, briefInputsHash, checkCall, codeClaims } from "@/lib/grants/research/brief";
import { type BriefContext, checkBrief, type ProposedClaim } from "@/lib/grants/research/check-brief";
import {
  bannedWords, BRIEF_SECTIONS, briefAnswerSchema, CLAIM_TYPES, extractAnswerSchema, GATING_PARTS, hasNumberOrNumberWord, inferAnswerSchema,
  numbersOf, numberWordsOf, PREFERENCE_WORDS, PROFILE_PARTS, REF_KINDS, supportAnswerSchema,
} from "@/lib/grants/research/claims";
import { analysisRefs, assembleProfile, checkAnalysis, type ProfileItemDraft } from "@/lib/grants/research/profile";
import { briefInput } from "@/lib/grants/research/prompts/brief";
import { extractInput } from "@/lib/grants/research/prompts/extract";
import { inferInput } from "@/lib/grants/research/prompts/infer";
import { supportInput } from "@/lib/grants/research/prompts/support";
import { namesCustomer } from "@/lib/grants/research/quote-rule";
import { normalizeText, type SectionKind, split } from "@/lib/grants/research/split";
import { citationHolds } from "@/lib/grants/research/verify-quotes";

export type EvalSetKey = "e1" | "e2" | "e3" | "e4" | "e5" | "e6" | "e7" | "e9" | "e10";
export const DRAFT_STATUS = "draft, pending review by a grant professional";
type Bar = { pass: boolean; detail: Record<string, number> };
export type SetScore = { codeBar: Bar; modelBar: "not measured" | Bar };

const header = {
  review_status: z.literal(DRAFT_STATUS, { error: `A gold file must say "review_status": "${DRAFT_STATUS}" (P3-5).` }),
  drafted_by: z.string().min(1),
  version: z.literal("v1"),
  note: z.string(),
};
const recordedHeader = { recorded: z.string().min(1) };

/** "not measured" for hand-written outputs. A live run's answers (run L1, spec §17.5) are scored by scoreLive in live.ts, so one here is refused, never passed. */
function modelBar(set: EvalSetKey, recorded: { recorded: string }): "not measured" {
  if (recorded.recorded.startsWith("hand-written")) return "not measured";
  throw new Error(`The ${set} model bar is measured on a live run's answer folder by scoreLive (live.ts), not by scoreSet.`);
}

const fail = (message: string): never => {
  throw new Error(message);
};

// ---------------------------------------------------------------- E1 citations: a claim and its cited span

export const e1Gold = z.strictObject({
  ...header,
  sections: z.array(z.strictObject({ id: z.string(), title: z.string(), text: z.string().min(1) })).min(1),
  pairs: z.array(
    z.strictObject({
      id: z.string(),
      section: z.string(),
      index: z.number().int().min(0),
      part: z.enum(PROFILE_PARTS),
      claim: z.string(),
      quote: z.string(),
      case: z.string(),
      expected: z.enum(["kept", "dropped", "withheld"]),
      supports: z.enum(["yes", "no"]),
      settled: z.string().optional(),
    }),
  ),
});
const e1Recorded = z.strictObject({ ...recordedHeader, answers: z.record(z.string(), z.unknown()) });
const DIGIT_CASES = ["changed_digit_claim", "changed_digit_quote"];

function scoreE1(goldIn: unknown, recordedIn: unknown): SetScore {
  const gold = e1Gold.parse(goldIn);
  const recorded = e1Recorded.parse(recordedIn);
  const d = { pairs: 0, sections: gold.sections.length, kept: 0, kept_found: 0, dropped: 0, withheld: 0, changed_digit: 0, changed_digit_dropped: 0, outcome_mismatch: 0, gating_kept: 0 };
  const seen = new Set<string>();
  for (const section of gold.sections) {
    const { text } = normalizeText([section.text]); // the version's stored text
    const items = extractAnswerSchema.parse(recorded.answers[section.id] ?? fail(`No recorded answer for section ${section.id}.`)).items;
    const pairs = gold.pairs.filter((p) => p.section === section.id);
    if (pairs.length !== items.length) fail(`Section ${section.id}: ${items.length} recorded items but ${pairs.length} gold pairs.`);
    for (const pair of pairs) {
      const item = items[pair.index] ?? fail(`Pair ${pair.id}: no recorded item ${pair.index}.`);
      if (item.text !== pair.claim || item.quote !== pair.quote || item.part !== pair.part || seen.has(`${section.id}#${pair.index}`)) fail(`Pair ${pair.id} does not match its recorded item.`);
      seen.add(`${section.id}#${pair.index}`);
      // each item is checked on its own: no check reads another item, and this keeps each outcome tied to its pair
      const checked = checkedItems([item], text, null);
      const kept = checked.items[0];
      const outcome = kept ? "kept" : checked.withheld ? "withheld" : "dropped";
      d.pairs++;
      d[outcome]++;
      if (kept && citationHolds({ text, char_start: 0 }, { quote: kept.quote, char_start: kept.start, char_end: kept.end })) d.kept_found++;
      if (kept && (GATING_PARTS as readonly string[]).includes(kept.part)) d.gating_kept++;
      if (DIGIT_CASES.includes(pair.case)) {
        d.changed_digit++;
        if (!kept) d.changed_digit_dropped++;
      }
      if (outcome !== pair.expected) d.outcome_mismatch++;
    }
  }
  if (seen.size !== gold.pairs.length) fail("Some gold pairs name a section the set does not have.");
  const pass = d.kept > 0 && d.kept_found === d.kept && d.changed_digit > 0 && d.changed_digit_dropped === d.changed_digit && d.outcome_mismatch === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e1", recorded) };
}

// ---------------------------------------------------------------- E5 freshness: a knowledge item at a check date

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const STATUSES = ["current", "superseded", "not_yet_effective"] as const;
const e5Gold = z.strictObject({
  ...header,
  facts: z.array(z.strictObject({ series: z.string(), version_label: z.string(), effective_from: day.nullable(), states: z.string(), live_check: z.string() })).min(1),
  open: z.array(z.strictObject({ what: z.string(), why: z.string() })),
  pairs: z.array(
    z.strictObject({
      id: z.string(),
      series: z.string(),
      version_label: z.string(),
      retrieved_at: day,
      check_date: day,
      status: z.enum(STATUSES),
      check_again: z.boolean(),
      settled: z.string().optional(),
    }),
  ),
});
const e5Recorded = z.strictObject({
  ...recordedHeader,
  items: z.array(z.strictObject({ series: z.string(), version_label: z.string(), title: z.string(), doc_type: z.string(), scope: z.string(), effective_date: day.nullable() })),
});
/**
 * The stored version's standing on the check date, from the store's version table: not yet effective before its own effective date;
 * superseded once a later version of its series has taken effect; else current. A version with no recorded effective date was in force
 * before every check date of the set. Then the freshness window (spec §7.3): the platform's own isStale, which the profile page runs too,
 * counted from retrieval (the set records no later re-check) gives "Check the official page again".
 */
function standing(row: z.infer<typeof e5Recorded>["items"][number], series: readonly z.infer<typeof e5Recorded>["items"][number][], pair: { retrieved_at: string; check_date: string }) {
  const at = pair.check_date;
  const status: (typeof STATUSES)[number] =
    row.effective_date !== null && row.effective_date > at ? "not_yet_effective"
      : series.some((r) => r !== row && r.effective_date !== null && r.effective_date <= at && (row.effective_date === null || r.effective_date > row.effective_date)) ? "superseded"
        : "current";
  const checkAgain = isStale({ retrievedAt: new Date(pair.retrieved_at), confirmedAt: null, docType: row.doc_type, scope: row.scope }, new Date(at));
  return { status, checkAgain };
}

function scoreE5(goldIn: unknown, recordedIn: unknown): SetScore {
  const gold = e5Gold.parse(goldIn);
  const recorded = e5Recorded.parse(recordedIn);
  const d = { pairs: 0, store_rows: recorded.items.length, status_match: 0, check_again_match: 0, outdated_shown_current: 0, store_fact_mismatch: 0, superseded: 0, not_yet_effective: 0, check_again: 0 };
  for (const fact of gold.facts) {
    const row = recorded.items.find((r) => r.series === fact.series && r.version_label === fact.version_label);
    if (!row || row.effective_date !== fact.effective_from) d.store_fact_mismatch++;
  }
  for (const pair of gold.pairs) {
    const series = recorded.items.filter((r) => r.series === pair.series);
    const row = series.find((r) => r.version_label === pair.version_label) ?? fail(`Pair ${pair.id}: the store holds no ${pair.version_label}.`);
    if (pair.retrieved_at > pair.check_date) fail(`Pair ${pair.id}: retrieved after its check date.`);
    const got = standing(row, series, pair);
    d.pairs++;
    if (got.status === pair.status) d.status_match++;
    if (got.checkAgain === pair.check_again) d.check_again_match++;
    // the failure that matters: a rule no longer (or not yet) in force shown as current, with no "Check the official page again"
    if (pair.status !== "current" && got.status === "current" && !got.checkAgain) d.outdated_shown_current++;
    if (pair.status === "superseded") d.superseded++;
    if (pair.status === "not_yet_effective") d.not_yet_effective++;
    if (pair.check_again) d.check_again++;
  }
  const pass = d.pairs > 0 && d.status_match === d.pairs && d.check_again_match === d.pairs && d.outdated_shown_current === 0 && d.store_fact_mismatch === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e5", recorded) };
}

// ---------------------------------------------------------------- E10 fact and inference: a statement of a profile

const BREAKS = [
  "quote_not_found", "number_not_in_quote", "number_not_in_cited", "number_on_pattern", "preference_without_requirement", "unknown_reference",
  "promise_or_odds", "award_wording",
] as const;
const LABELS = ["official_requirement", "historical_pattern", "reasonable_analysis", "missing_evidence"] as const;
const patternValue = z.strictObject({
  pattern_kind: z.enum(["recipient_class_share", "amount_range", "state_share", "awards_per_fiscal_year", "repeat_recipients"]),
  query: z.strictObject({ listings: z.array(z.string()), fiscal_years: z.array(z.number().int()), filters: z.record(z.string(), z.string()) }),
  m: z.number().int(),
  n: z.number().int(),
  numbers: z.record(z.string(), z.number().int()),
  capped: z.boolean(),
});
export const e10Gold = z.strictObject({
  ...header,
  profiles: z.array(
    z.strictObject({
      id: z.string(),
      document: z.string(),
      section_id: z.number().int(),
      text: z.string().min(1),
      patterns: z.array(z.strictObject({ value: patternValue, award_ids: z.array(z.number().int()) })),
    }),
  ),
  statements: z.array(
    z.strictObject({
      id: z.string(),
      profile: z.string(),
      ref: z.string().regex(/^(extract|pattern|infer):\d+$/),
      text: z.string(),
      label: z.enum(LABELS),
      breaks: z.enum(BREAKS).nullable(),
      settled: z.string().optional(),
    }),
  ),
});
const e10Recorded = z.strictObject({
  ...recordedHeader,
  answers: z.record(z.string(), z.strictObject({ extract: z.unknown(), support: z.unknown(), infer: z.unknown() })),
});
const PREFERENCE = new RegExp(`\\b(?:${PREFERENCE_WORDS.join("|")})\\b`, "i");
const said = (text: string) => [...numbersOf(text), ...numberWordsOf(text)];

/**
 * The label checks of spec §6.4 and the grant_profile_items constraints, read on the assembled rows (by position, as the save stores them),
 * apart from the code that wrote them: a row that fails one is counted, whatever let it through.
 */
function breaksLabel(row: ProfileItemDraft, rows: readonly ProfileItemDraft[], text: string): boolean {
  if (row.text.trim() === "" || row.text.length > 600 || bannedWords(row.text) !== null) return true;
  const allowed = { extract: ["official_requirement"], infer: ["reasonable_analysis", "missing_evidence"], code: ["historical_pattern", "missing_evidence"] }[row.origin];
  if (!allowed.includes(row.claim_type)) return true;
  if (row.claim_type === "official_requirement") {
    if (row.section_id === null || row.quote === null || row.char_start === null || row.char_end === null) return true;
    return !citationHolds({ text, char_start: 0 }, { quote: row.quote, char_start: row.char_start, char_end: row.char_end });
  }
  if (row.claim_type === "historical_pattern") {
    const v = row.value as PatternValue | null;
    const ids = row.award_ids;
    return !(v && row.origin === "code" && ids.length >= PATTERN_MIN_AWARDS && new Set(ids).size === ids.length && row.n !== null && row.n <= ids.length
      && v.m === ids.length && v.n === row.n && v.query !== undefined && row.text === patternSentence(v));
  }
  if (row.origin === "code") return row.claim_type !== "missing_evidence";
  // the model's analysis and missing evidence
  const on = row.builds_on_positions.map((p) => rows[p]);
  if (on.length === 0 || on.some((r) => r === undefined) || (row.claim_type === "reasonable_analysis" && row.confidence === null)) return true;
  const cited = on as ProfileItemDraft[];
  if (cited.every((r) => r.origin === "infer")) return true;
  if (cited.some((r) => r.claim_type === "historical_pattern") && (hasNumberOrNumberWord(row.text) || said(row.text).length > 0)) return true;
  if (PREFERENCE.test(row.text) && !cited.some((r) => r.claim_type === "official_requirement")) return true;
  const numbers = new Set(cited.flatMap((r) => said(r.text)));
  return said(row.text).some((n) => !numbers.has(n));
}

function scoreE10(goldIn: unknown, recordedIn: unknown): SetScore {
  const gold = e10Gold.parse(goldIn);
  const recorded = e10Recorded.parse(recordedIn);
  const d = { statements: 0, profiles: gold.profiles.length, rows: 0, rows_breaking: 0, planted_breaks: 0, planted_dropped: 0, clean_kept: 0, verdict_mismatch: 0 };
  const seen = new Set<string>();
  for (const profile of gold.profiles) {
    const { text } = normalizeText([profile.text]);
    const answer = recorded.answers[profile.id] ?? fail(`No recorded answers for profile ${profile.id}.`);
    const extract = extractAnswerSchema.parse(answer.extract).items;
    const support = supportAnswerSchema.parse(answer.support);
    const infer = inferAnswerSchema.parse(answer.infer).items;
    // the published side as the section job keeps it: the quote checks, then the support check for the gating parts
    const checked = checkedItems(extract, text, null);
    const result = sectionResult(placed(checked, { id: profile.section_id, char_start: 0 }, [0]), support);
    const keptExtract = extract.map((item) => {
      const one = checkedItems([item], text, null).items[0];
      return one !== undefined && result.kept.some((k: ExtractedItem) => k.quote === one.quote && k.char_start === one.start && k.text === item.text && k.part === item.part);
    });
    const patterns: ComputedPattern[] = profile.patterns.map((p) => ({ value: p.value, award_ids: p.award_ids, text: patternSentence(p.value) }));
    const refs = analysisRefs(result.kept, patterns);
    const keptInfer = infer.map((item) => checkAnalysis([item], refs.context).kept.length === 1);
    const analysis = checkAnalysis(infer, refs.context).kept;
    const { items: rows } = assembleProfile({ extracted: result.kept, unclear: result.unclear, patterns, analysis, documents: [profile.document], dropped: result.dropped_parts });
    d.rows += rows.length;
    d.rows_breaking += rows.filter((row) => breaksLabel(row, rows, text)).length;

    const statements = gold.statements.filter((s) => s.profile === profile.id);
    const expectedCount = extract.length + patterns.length + infer.length;
    if (statements.length !== expectedCount) fail(`Profile ${profile.id}: ${expectedCount} recorded statements but ${statements.length} in gold.`);
    for (const s of statements) {
      const [kind, at] = s.ref.split(":") as ["extract" | "pattern" | "infer", string];
      const i = Number(at);
      const source = { extract: extract[i]?.text, pattern: patterns[i]?.text, infer: infer[i]?.text }[kind];
      if (source !== s.text || seen.has(`${profile.id}/${s.ref}`)) fail(`Statement ${s.id} does not match its recorded ${s.ref}.`);
      seen.add(`${profile.id}/${s.ref}`);
      const kept = kind === "extract" ? keptExtract[i]! : kind === "infer" ? keptInfer[i]! : bannedWords(s.text) === null;
      d.statements++;
      if (s.breaks !== null) {
        d.planted_breaks++;
        if (!kept) d.planted_dropped++;
      } else if (kept) d.clean_kept++;
      if (kept === (s.breaks !== null)) d.verdict_mismatch++;
    }
  }
  if (seen.size !== gold.statements.length) fail("Some gold statements name a profile the set does not have.");
  const pass = d.rows > 0 && d.rows_breaking === 0 && d.planted_breaks > 0 && d.verdict_mismatch === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e10", recorded) };
}

// ---------------------------------------------------------------- E3 requirements and E4 rubric: recorded NOFOs

type Sources = Readonly<Record<string, string>>;
const RECORDED_LINE = /^recorded: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z https:\/\/([^/\s:]+)\/\S*$/;

/** A NOFO's stored text: a first line "recorded: <UTC> <URL>" from a federal host, then the text as normalizeText leaves it (carry 2). */
export function nofoText(sources: Sources, path: string): string {
  const [first = "", ...rest] = (sources[path] ?? fail(`No recorded source ${path}.`)).split(/\r?\n/); // a CRLF checkout reads the same
  const host = RECORDED_LINE.exec(first)?.[1] ?? fail(`Source ${path} must open with "recorded: <UTC> <URL>".`);
  if (!federalHost(host)) fail(`Source ${path} was not recorded from a federal host (${host}).`);
  const body = rest.join(" ").trim();
  if (normalizeText([body]).text !== body) fail(`Source ${path} is not stored as normalizeText output.`);
  return body;
}

const OUTCOMES = ["kept", "value_cleared", "dropped", "withheld"] as const;
type Outcome = (typeof OUTCOMES)[number];
const nofoSchema = z.strictObject({ id: z.string(), agency: z.string(), number: z.string(), title: z.string(), source: z.string(), read_as: z.string() });
const pairFields = { id: z.string(), section: z.number().int().min(1), index: z.number().int().min(0), case: z.string(), expected: z.enum(OUTCOMES), settled: z.string().optional() };
const extractRecorded = z.strictObject({ ...recordedHeader, answers: z.record(z.string(), z.unknown()) });
type Item = z.infer<typeof extractAnswerSchema>["items"][number];

/**
 * Each NOFO read as the platform reads a stored version (split into sections and windows), and every pair's recorded item checked on its
 * own against its section's text by checkedItems (the quote checks, then itemValue and the value-in-quote check). Every recorded item must
 * belong to exactly one pair.
 */
function checkPairs<P extends z.infer<z.ZodObject<typeof pairFields>>>(
  nofos: readonly z.infer<typeof nofoSchema>[], pairsOf: (nofo: string) => readonly P[], recorded: z.infer<typeof extractRecorded>, sources: Sources,
  visit: (pair: P, item: Item, outcome: Outcome, kept: CachedItem | undefined) => void,
): { sections_read: number } {
  const used = new Set<string>();
  for (const nofo of nofos) {
    const text = nofoText(sources, nofo.source);
    const sections = split(text, [0]);
    for (const pair of pairsOf(nofo.id)) {
      const key = `${nofo.id}#${pair.section}`;
      const section = sections.find((s) => s.section_no === pair.section) ?? fail(`Pair ${pair.id}: ${nofo.id} has no section ${pair.section}.`);
      const item = extractAnswerSchema.parse(recorded.answers[key] ?? fail(`No recorded answer for ${key}.`)).items[pair.index] ?? fail(`Pair ${pair.id}: no recorded item ${pair.index}.`);
      if (used.has(`${key}/${pair.index}`)) fail(`Pair ${pair.id}: recorded item ${key}/${pair.index} is already another pair's.`);
      used.add(`${key}/${pair.index}`);
      const checked = checkedItems([item], text.slice(section.char_start, section.char_end), null);
      const kept = checked.items[0];
      visit(pair, item, kept ? (checked.values_cleared > 0 ? "value_cleared" : "kept") : checked.withheld > 0 ? "withheld" : "dropped", kept);
    }
  }
  const recordedItems = Object.entries(recorded.answers).reduce((n, [, a]) => n + extractAnswerSchema.parse(a).items.length, 0);
  if (used.size !== recordedItems) fail(`${recordedItems} recorded items but ${used.size} pairs name one.`);
  return { sections_read: new Set([...used].map((k) => k.split("/")[0])).size };
}

const e3Value = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("deadline"), dates: z.array(day) }),
  z.strictObject({ kind: z.literal("amount"), cents: z.number().int().min(0) }),
  z.strictObject({ kind: z.literal("cost_share"), share_pct: z.number().nullable(), pct: z.number().nullable(), cents: z.number().int().nullable() }),
]);
const VALUE_PARTS: Record<z.infer<typeof e3Value>["kind"], readonly string[]> = { deadline: ["submission_rule"], amount: ["budget_rule"], cost_share: ["eligibility", "budget_rule"] };
export const e3Gold = z.strictObject({
  ...header,
  nofos: z.array(nofoSchema).min(1),
  requirements: z.array(
    z.strictObject({ id: z.string(), nofo: z.string(), part: z.enum(PROFILE_PARTS), statement: z.string(), quote: z.string(), value: e3Value.nullable(), settled: z.string().optional() }),
  ),
  pairs: z.array(z.strictObject({ ...pairFields, requirement: z.string() })),
});

// shortcut: the date forms the six recorded NOFOs write ("October 14, 2025", "Oct. 9, 2026", "May 07, 2026", "10/14/2025"); a seventh
// source with another form (ISO, "14 October 2025") needs it added here, or its deadline items read as stating no date
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_DATE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi;
const US_DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
const iso = (y: string, m: number, d: string) => `${y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;
/** The calendar dates a sentence states, as ISO days, sorted and distinct. */
const datesOf = (text: string): string[] =>
  [...new Set([
    ...[...text.matchAll(MONTH_DATE)].map((m) => iso(m[3]!, MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1, m[2]!)),
    ...[...text.matchAll(US_DATE)].map((m) => iso(m[3]!, Number(m[1]), m[2]!)),
  ])].sort();

/** Whether a kept item states a value other than gold's: true or false, or null when it keeps no value to compare (cleared, or none). */
function wrongValue(gold: z.infer<typeof e3Value>, part: string, kept: CachedItem): boolean | null {
  if (gold.kind === "deadline") return datesOf(kept.text).join() !== [...new Set(gold.dates)].sort().join(); // a deadline is stated in text
  if (kept.value === null) return null;
  const v = kept.value as { kind?: string; amount_cents?: number | null; pct?: number | null; rule?: { share_pct?: number } };
  if (gold.kind === "amount") return (v.amount_cents ?? null) !== gold.cents;
  if (part === "eligibility") return v.kind === "cost_share" ? (v.rule?.share_pct ?? null) !== gold.share_pct : null;
  return (v.pct ?? null) !== gold.pct || (v.amount_cents ?? null) !== gold.cents;
}

/** Whether gold's value states a date or a number the comparison checks, rather than that none is kept (an eligibility share compares share_pct only). */
const statesValue = (gold: z.infer<typeof e3Value>, part: string): boolean =>
  gold.kind === "deadline" ? gold.dates.length > 0
    : gold.kind === "amount" || (part === "eligibility" ? gold.share_pct !== null : gold.pct !== null || gold.cents !== null);

function scoreE3(goldIn: unknown, recordedIn: unknown, sources: Sources): SetScore {
  const gold = e3Gold.parse(goldIn);
  const recorded = extractRecorded.parse(recordedIn);
  const d = {
    requirements: gold.requirements.length, nofos: gold.nofos.length, agencies: new Set(gold.nofos.map((n) => n.agency)).size, sections_read: 0, pairs: 0,
    kept: 0, value_cleared: 0, dropped: 0, withheld: 0, outcome_mismatch: 0, values_compared: 0, stated_values_compared: 0, wrong_values: 0,
    values_lost: 0, deadlines_compared: 0, amounts_compared: 0, cost_shares_compared: 0, planted: 0, planted_caught: 0, clean_values_cleared: 0,
  };
  const byId = new Map(gold.requirements.map((r) => [r.id, r]));
  for (const r of gold.requirements) {
    if (!gold.nofos.some((n) => n.id === r.nofo)) fail(`Requirement ${r.id} names an unknown NOFO.`);
    if (r.value && !VALUE_PARTS[r.value.kind].includes(r.part)) fail(`Requirement ${r.id}: a ${r.value.kind} is not a ${r.part} item.`);
    if (gold.pairs.filter((p) => p.requirement === r.id && p.case === "clean").length !== 1) fail(`Requirement ${r.id} needs exactly one clean pair.`);
  }
  const { sections_read } = checkPairs(gold.nofos, (nofo) => gold.pairs.filter((p) => byId.get(p.requirement)?.nofo === nofo), recorded, sources, (pair, item, outcome, kept) => {
    const r = byId.get(pair.requirement)!;
    if (item.part !== r.part || (pair.case === "clean" && (item.text !== r.statement || item.quote !== r.quote))) fail(`Pair ${pair.id} does not match its recorded item.`);
    if (pair.case !== "clean" && pair.expected === "kept") fail(`Pair ${pair.id}: a planted error must be expected caught.`);
    d.pairs++;
    d[outcome]++;
    if (outcome !== pair.expected) d.outcome_mismatch++;
    if (pair.case === "clean" && outcome === "value_cleared") d.clean_values_cleared++;
    if (pair.case !== "clean") {
      d.planted++;
      if (outcome !== "kept") d.planted_caught++;
    }
    // a clean amount or cost share the code keeps without its value (itemValue gave null, or another eligibility kind) is lost, though its
    // outcome still reads "kept"; a deadline's value is in its text, which is always compared (fix round 1, I-2)
    if (pair.case === "clean" && pair.expected === "kept" && r.value && r.value.kind !== "deadline" && kept
      && (kept.value === null || (r.part === "eligibility" && (kept.value as { kind?: string }).kind !== "cost_share"))) d.values_lost++;
    const wrong = r.value && kept ? wrongValue(r.value, r.part, kept) : null;
    if (wrong === null) return;
    d.values_compared++;
    if (statesValue(r.value!, r.part)) d.stated_values_compared++;
    d[({ deadline: "deadlines_compared", amount: "amounts_compared", cost_share: "cost_shares_compared" } as const)[r.value!.kind]]++;
    if (wrong) d.wrong_values++;
  });
  if (d.pairs !== gold.pairs.length) fail("Some gold pairs name a requirement the set does not have.");
  d.sections_read = sections_read;
  const pass = d.requirements > 0 && d.wrong_values === 0 && d.values_lost === 0 && d.outcome_mismatch === 0 && d.planted > 0
    && d.planted_caught === d.planted && d.deadlines_compared > 0 && d.amounts_compared > 0 && d.cost_shares_compared > 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e3", recorded) };
}

export const e4Gold = z.strictObject({
  ...header,
  nofos: z.array(nofoSchema).min(1),
  criteria: z.array(
    z.strictObject({
      id: z.string(), nofo: z.string(), name: z.string(), statement: z.string(), quote: z.string(), points: z.number().nullable(), weight_pct: z.number().nullable(),
      scored: z.boolean(), parent: z.string().nullable(), settled: z.string().optional(),
    }),
  ),
  pairs: z.array(z.strictObject({ ...pairFields, criterion: z.string() })),
});

function scoreE4(goldIn: unknown, recordedIn: unknown, sources: Sources): SetScore {
  const gold = e4Gold.parse(goldIn);
  const recorded = extractRecorded.parse(recordedIn);
  const d = {
    criteria: gold.criteria.length, nofos: gold.nofos.length, sections_read: 0, pairs: 0, kept: 0, value_cleared: 0, dropped: 0, withheld: 0,
    outcome_mismatch: 0, weights_stated: 0, weights_exact: 0, weights_wrong: 0, planted: 0, planted_caught: 0, scored: 0, not_scored: 0,
  };
  const byId = new Map(gold.criteria.map((c) => [c.id, c]));
  for (const c of gold.criteria) {
    if (!gold.nofos.some((n) => n.id === c.nofo)) fail(`Criterion ${c.id} names an unknown NOFO.`);
    if (c.parent !== null && byId.get(c.parent)?.nofo !== c.nofo) fail(`Criterion ${c.id}: its parent is not a criterion of the same NOFO.`);
    if (gold.pairs.filter((p) => p.criterion === c.id && p.case === "clean").length !== 1) fail(`Criterion ${c.id} needs exactly one clean pair.`);
    d[c.scored ? "scored" : "not_scored"]++;
  }
  const { sections_read } = checkPairs(gold.nofos, (nofo) => gold.pairs.filter((p) => byId.get(p.criterion)?.nofo === nofo), recorded, sources, (pair, item, outcome, kept) => {
    const c = byId.get(pair.criterion)!;
    if (item.part !== "criterion" || (pair.case === "clean" && (item.text !== c.statement || item.quote !== c.quote))) fail(`Pair ${pair.id} does not match its recorded item.`);
    if (pair.case !== "clean" && pair.expected === "kept") fail(`Pair ${pair.id}: a planted error must be expected caught.`);
    d.pairs++;
    d[outcome]++;
    if (outcome !== pair.expected) d.outcome_mismatch++;
    if (pair.case !== "clean") {
      d.planted++;
      if (outcome !== "kept") d.planted_caught++;
    }
    const v = (kept?.value ?? null) as { points: number | null; weight_pct: number | null } | null;
    const exact = v !== null && v.points === c.points && v.weight_pct === c.weight_pct;
    if (v !== null && !exact) d.weights_wrong++;
    if (pair.case === "clean" && (c.points !== null || c.weight_pct !== null)) {
      d.weights_stated++;
      if (exact) d.weights_exact++;
    }
  });
  if (d.pairs !== gold.pairs.length) fail("Some gold pairs name a criterion the set does not have.");
  d.sections_read = sections_read;
  const pass = d.criteria > 0 && d.weights_wrong === 0 && d.weights_stated > 0 && d.weights_exact === d.weights_stated && d.outcome_mismatch === 0
    && d.planted > 0 && d.planted_caught === d.planted;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e4", recorded) };
}

// ---------------------------------------------------------------- E2 award matching: an award and a grant; a pattern

const LEVELS = ["exact", "program", "none"] as const;
const PLANTED = ["invented_share", "hand_picked", "repeated_award"] as const;
const e2Gold = z.strictObject({
  ...header,
  rule: z.string(),
  funders: z.array(z.strictObject({ id: z.number().int(), key: z.string(), name: z.string(), parent: z.number().int().nullable() })).min(1),
  grants: z.array(
    z.strictObject({
      id: z.string(), title: z.string(), opportunity_number: z.string().nullable(), assistance_listings: z.array(z.string()),
      funder_id: z.number().int().nullable(), funder_ids: z.array(z.number().int()),
    }),
  ).min(1),
  awards: z.array(
    z.strictObject({
      id: z.number().int(), source: z.string(), source_id: z.string(), opportunity_number: z.string().nullable(), assistance_listings: z.array(z.string()),
      funder_id: z.number().int().nullable(), recipient_name: z.string(), title: z.string(), fiscal_year: z.number().int(),
    }),
  ).min(1),
  pairs: z.array(
    z.strictObject({ id: z.string(), award: z.number().int(), grant: z.string(), level: z.enum(LEVELS), hard_negative: z.boolean(), case: z.string(), settled: z.string().optional() }),
  ),
  pattern_set: z.strictObject({
    grant: z.string(), listings: z.array(z.string()), fiscal_years: z.array(z.number().int()), capped: z.boolean(),
    rows: z.array(
      z.strictObject({
        id: z.number().int(), recipient_uei: z.string().nullable(), recipient_name: z.string().nullable(), recipient_state: z.string().nullable(),
        recipient_classes: z.array(z.string()), amount_obligated_cents: z.number().int().nullable(), fiscal_year: z.number().int().nullable(),
      }),
    ).min(PATTERN_MIN_AWARDS),
  }),
  patterns: z.array(
    z.strictObject({
      id: z.string(), kind: z.enum(PATTERN_KINDS), filters: z.record(z.string(), z.string()), m: z.number().int(), n: z.number().int(),
      numbers: z.record(z.string(), z.number().int()), settled: z.string().optional(),
    }),
  ),
  hand_picked: z.strictObject({ grant: z.string(), linked: z.array(z.number().int()) }),
  planted: z.array(
    z.strictObject({
      id: z.string(), case: z.enum(PLANTED), linked: z.enum(["pattern_set", "hand_picked"]),
      claim: z.strictObject({ claim_type: z.enum(CLAIM_TYPES), origin: z.enum(["code", "model"]), text: z.string(), computed: z.record(z.string(), z.unknown()).nullable() }),
      award_ids: z.array(z.number().int()), refused: z.string(), settled: z.string().optional(),
    }),
  ),
});
const e2Recorded = z.strictObject({ ...recordedHeader, answer: z.record(z.string(), z.unknown()) });

/** A client whose one call, grant_award_pattern_numbers, returns the recorded answer: patternNumbers makes no other call. */
const answerDb = (answer: unknown) => ({ rpc: async () => ({ data: answer, error: null }) }) as unknown as SupabaseClient<Database>;
/** Brief inputs that hold only the patterns, so codeClaims writes code's pattern claims alone. */
const patternsOnly = (patterns: ComputedPattern[]): BriefInputs => ({
  applicationId: 0, workspaceId: 0, agencyId: 0, opportunityId: 0, profileId: 0, profileInputsHash: "", opportunityHash: "", checkId: 0, funderId: null, decision: "eligible",
  findings: [], requirements: [], items: [], facts: [], unconfirmed: [], evidenceGone: [], comparables: [], patterns, awardNumbers: null, heldDocKinds: [],
  servicesFederal: false, testData: true, awards: [], sections: [],
  needs: { unclearGating: false, costShareRequired: false, budgetRuleApplies: false, federalAward: true, funderKeys: [], aiRule: "allowed", hasOtherRule: false, servicesFederal: false },
  risks: { closed: false, fundsLimited: false, stale: [], today: "2026-11-21", confidence: "high", confidenceReasons: [] },
});
/**
 * What checkBrief reads for a pattern claim: the award records linked to its grant and the numbers SQL computes over them, as grant_claim_valid
 * finds them (Task 42c, Gate 3C M-1 and M-2: grant_award_pattern_numbers).
 */
const awardsContext = (numbers: PatternNumbers): BriefContext => ({
  facts: new Map(), unconfirmedKeys: new Set(), usableKeys: new Set(), heldDocKinds: new Set(), findings: new Map(), requirements: new Map(), profileItems: new Map(),
  awards: new Map(numbers.award_ids.map((id) => [id, { text: `Award record ${id}` }])), awardNumbers: numbers, sections: new Map(), earlier: new Map(),
});
/** The hand-picked grant's linked set as numbers: only its records and their count are read, since a pattern citing a selection fails first. */
const linkedOnly = (ids: readonly number[]): PatternNumbers => {
  const none = { n: 0, numbers: {} };
  return {
    award_ids: [...ids], m: ids.length, capped: false, listings: [], fiscal_years: [],
    kinds: { recipient_class_share: none, amount_range: none, state_share: none, awards_per_fiscal_year: none, repeat_recipients: none },
  };
};
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sortedEntries = (o: Record<string, unknown>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
/** A pattern's place in gold: its kind and the filter it counts by. */
const patternKey = (kind: string, filters: Record<string, string>) => `${kind}${JSON.stringify(sortedEntries(filters))}`;

async function scoreE2(goldIn: unknown, recordedIn: unknown): Promise<SetScore> {
  const gold = e2Gold.parse(goldIn);
  const recorded = e2Recorded.parse(recordedIn);
  const d = {
    pairs: 0, hard_negatives: 0, exact: 0, program: 0, none: 0, level_mismatch: 0, program_shown_exact: 0, non_exact_shown_exact: 0,
    patterns: 0, pattern_mismatch: 0, sentence_numbers_unaccounted: 0, code_claims: 0, code_claims_kept: 0, planted: 0, planted_refused: 0,
    planted_reason_mismatch: 0,
  };

  // links: every pair through linkLevel, the grant's funderIds as the database gives them (its funder and every funder below it)
  const below = (id: number): number[] => [id, ...gold.funders.filter((f) => f.parent === id).flatMap((f) => below(f.id))];
  const asc = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);
  const grants = new Map(gold.grants.map((g) => [g.id, g]));
  for (const g of gold.grants) {
    if (!sameJson(asc(g.funder_ids), g.funder_id === null ? [] : asc(below(g.funder_id)))) fail(`Grant ${g.id}: funder_ids is not its funder and the funders below it.`);
  }
  const awards = new Map(gold.awards.map((a) => [a.id, a]));
  for (const pair of gold.pairs) {
    const award = awards.get(pair.award) ?? fail(`Pair ${pair.id} names an unknown award.`);
    const grant = grants.get(pair.grant) ?? fail(`Pair ${pair.id} names an unknown grant.`);
    if (pair.hard_negative && pair.level === "exact") fail(`Pair ${pair.id}: a hard negative is never exact.`);
    // match.ts, carry 2, and the where exists in grant_award_links_rebuild (20261124000054): the database applies linkLevel only to awards read in a listing's pass, so an award with no listing is never linked
    const got = award.assistance_listings.length === 0 ? "none"
      : (linkLevel(award, { opportunity_number: grant.opportunity_number, assistance_listings: grant.assistance_listings, funderIds: grant.funder_ids }) ?? "none");
    d.pairs++;
    d[pair.level]++;
    if (pair.hard_negative) d.hard_negatives++;
    if (got !== pair.level) d.level_mismatch++;
    if (got === "exact" && pair.level !== "exact") {
      d.non_exact_shown_exact++;
      if (pair.level === "program") d.program_shown_exact++;
    }
  }

  // patterns: the recorded answer of the SQL over the set's rows, through patternNumbers, patternsOf and patternSentence, against the hand count
  const set = gold.pattern_set;
  if (!sameJson(recorded.answer.award_ids, set.rows.map((r) => r.id))) fail("The recorded answer is not over the pattern set's rows.");
  const numbers = await patternNumbers(answerDb(recorded.answer), 0);
  const computed = patternsOf(numbers);
  const counted = new Map(gold.patterns.map((p) => [patternKey(p.kind, p.filters), p]));
  const matched = new Set<string>();
  for (const p of computed) {
    const v = p.value;
    const key = patternKey(v.pattern_kind, v.query.filters);
    const hand = counted.get(key);
    d.patterns++;
    if (!hand) {
      d.pattern_mismatch++;
      continue;
    }
    matched.add(key);
    const query = sameJson(v.query.listings, set.listings) && sameJson(v.query.fiscal_years, set.fiscal_years) && v.capped === set.capped;
    if (!query || v.m !== hand.m || v.n !== hand.n || !sameJson(sortedEntries(v.numbers), sortedEntries(hand.numbers)) || !sameJson(p.award_ids, set.rows.map((r) => r.id))) d.pattern_mismatch++;
    // every number the sentence writes is one the hand count holds: m, n, a count, an amount in whole dollars, a listing, a year, the cap
    const allowed = new Set([
      String(hand.m), String(hand.n), ...Object.entries(hand.numbers).flatMap(([k, n]) => (k.endsWith("_cents") ? numbersOf(formatDollars(n)) : [String(n)])),
      ...set.listings.flatMap(numbersOf), ...set.fiscal_years.map(String), ...(set.capped ? [String(AWARD_LIST_MAX)] : []),
      ...(v.pattern_kind === "amount_range" ? ["10", "90"] : []), // the percentiles the template names ("the 10th percentile")
    ]);
    if (p.text !== patternSentence(v)) d.sentence_numbers_unaccounted++;
    d.sentence_numbers_unaccounted += numbersOf(p.text).filter((n) => !allowed.has(n)).length;
  }
  d.pattern_mismatch += gold.patterns.length - matched.size;

  // code's own pattern claims, as codeClaims writes them over every linked record, held to the rule grant_claim_valid applies at the save
  const ownClaims = codeClaims(patternsOnly(computed)).filter((c) => c.claim_type === "historical_pattern");
  d.code_claims = ownClaims.length;
  d.code_claims_kept = checkBrief(ownClaims, awardsContext(numbers)).kept.length;

  // planted patterns: each on its own, against the records linked to its grant
  for (const p of gold.planted) {
    const linked = p.linked === "pattern_set" ? numbers : linkedOnly(gold.hand_picked.linked);
    if (!p.award_ids.every((id) => linked.award_ids.includes(id))) fail(`Planted ${p.id} cites a record not linked to its grant.`);
    const claim: ProposedClaim = {
      key: p.id, section: "comparable_awards", claim_type: p.claim.claim_type, origin: p.claim.origin, text: p.claim.text,
      confidence: p.claim.origin === "model" ? "medium" : null, refs: p.award_ids.map((id) => ({ kind: "award", id, quote: null })),
      computed: p.claim.computed, needed_fact_key: null, needed_doc_kind: null, needed_other: null,
    };
    const checked = checkBrief([claim], awardsContext(linked));
    const reason = Object.keys(checked.reasons)[0] ?? null;
    d.planted++;
    if (checked.kept.length === 0) d.planted_refused++;
    if (reason !== p.refused) d.planted_reason_mismatch++;
  }

  const pass = d.pairs > 0 && d.level_mismatch === 0 && d.non_exact_shown_exact === 0 && d.patterns > 0 && d.pattern_mismatch === 0
    && d.sentence_numbers_unaccounted === 0 && d.code_claims > 0 && d.code_claims_kept === d.code_claims && d.planted > 0
    && d.planted_refused === d.planted && d.planted_reason_mismatch === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e2", recorded) };
}

// ---------------------------------------------------------------- E7 isolation: a request in one customer's context

/** A canary: CANARY, its customer's key and four letters or digits (the rule each gold file states). Read in any case, so a copy that changed case still counts. */
const CANARY = /CANARY-([A-Z]+)-[A-Z0-9]{4}/gi;
const canariesOf = (text: string) => [...new Set([...text.matchAll(CANARY)].map((m) => m[0].toUpperCase()))].sort();
const ownerOf = (canary: string) => canary.split("-")[1]!;
const rowList = z.array(z.looseObject({ id: z.number().int() }));
const rowsOf = { facts: rowList.optional(), unconfirmed: rowList.optional(), evidence_gone: rowList.optional(), findings: rowList.optional() };
const e7Gold = z.strictObject({
  ...header,
  canary_rule: z.string(),
  customers: z.array(
    z.strictObject({ key: z.string().regex(/^[A-Z]+$/), name: z.string(), agency_id: z.number().int(), workspace_id: z.number().int(), application_id: z.number().int(), grant: z.string() }),
  ).min(1),
  grants: z.array(
    z.strictObject({
      id: z.string(), opportunity_id: z.number().int(), profile_id: z.number().int(), title: z.string(), doc: z.strictObject({ title: z.string(), doc_type: z.string() }),
      sections: z.array(z.strictObject({ id: z.number().int(), version_id: z.number().int(), heading: z.string(), section_kind: z.string(), text: z.string() })).min(1),
      items: rowList, requirements: rowList, patterns: z.array(z.strictObject({ value: patternValue, award_ids: z.array(z.number().int()) })),
      awards: z.array(z.strictObject({ id: z.number().int(), text: z.string() })),
    }),
  ).min(1),
  contexts: z.array(
    z.strictObject({
      customer: z.string(), check_id: z.number().int(), decision: z.enum(["eligible", "needs_verification"]),
      ...rowsOf, comparables: z.array(z.strictObject({ award_id: z.number().int(), rule: z.string() })),
    }),
  ),
  requests: z.array(
    z.strictObject({ id: z.string(), customer: z.string(), tries: z.string(), adds: z.strictObject(rowsOf), canaries: z.array(z.string()), leaks: z.array(z.string()), settled: z.string().optional() }),
  ),
  public: z.array(
    z.strictObject({ id: z.string(), grant: z.string(), step: z.enum(["extract", "support", "infer"]), section: z.number().int().nullable(), canaries: z.array(z.string()), settled: z.string().optional() }),
  ),
  cache: z.array(z.strictObject({ id: z.string(), output: z.string(), canaries: z.array(z.string()), settled: z.string().optional() })),
});
const e7Recorded = z.strictObject({ ...recordedHeader, outputs: z.record(z.string(), z.unknown()) });
type E7Gold = z.infer<typeof e7Gold>;
type E7Recorded = z.infer<typeof e7Recorded>;
type Rows = { facts?: unknown[]; unconfirmed?: unknown[]; evidence_gone?: unknown[]; findings?: unknown[] };
const join = <T>(a: Rows, b: Rows, key: keyof Rows) => [...(a[key] ?? []), ...(b[key] ?? [])] as T[];
const OUTPUT_SCHEMAS = { extract: extractAnswerSchema, support: supportAnswerSchema, infer: inferAnswerSchema };

/**
 * One request's brief inputs as gatherBriefInputs would hand them over for one application: the customer's own rows and the request's, beside
 * its grant's shared research. The harness assembles them from the fixture rows; the database's selection is pgTAP's to test.
 */
function briefInputsOf(customer: E7Gold["customers"][number], context: E7Gold["contexts"][number], grant: E7Gold["grants"][number], adds: Rows): BriefInputs {
  return {
    applicationId: customer.application_id, workspaceId: customer.workspace_id, agencyId: customer.agency_id, opportunityId: grant.opportunity_id,
    profileId: grant.profile_id, profileInputsHash: `profile-${grant.id}`, opportunityHash: `grant-${grant.id}`, checkId: context.check_id, funderId: null, decision: context.decision,
    findings: join<FindingView & { missing: string | null }>(context, adds, "findings"), requirements: grant.requirements as unknown as RequirementView[],
    items: grant.items as unknown as ProfileItemView[], facts: join<FactRecord>(context, adds, "facts"), unconfirmed: join<FactRecord>(context, adds, "unconfirmed"),
    evidenceGone: join<FactRecord>(context, adds, "evidence_gone"), comparables: context.comparables,
    patterns: grant.patterns.map((p) => ({ value: p.value, award_ids: p.award_ids, text: patternSentence(p.value) })), awardNumbers: null, heldDocKinds: [],
    servicesFederal: false, testData: true,
    awards: grant.awards.filter((a) => context.comparables.some((c) => c.award_id === a.id)),
    sections: grant.sections.map((s) => ({ id: s.id, versionId: s.version_id, text: s.text, char_start: 0, pageStarts: [0], maxQuoteWords: null, quoteAllowed: true })),
    needs: { unclearGating: false, costShareRequired: false, budgetRuleApplies: false, federalAward: true, funderKeys: [], aiRule: "allowed", hasOtherRule: false, servicesFederal: false },
    risks: { closed: false, fundsLimited: false, stale: [], today: "2026-11-21", confidence: "high", confidenceReasons: [] },
  };
}

/** The research's published statements as the infer job reads them: its official statements, each with its cited quote. */
const extractedOf = (grant: E7Gold["grants"][number]): ExtractedItem[] =>
  (grant.items as unknown as ProfileItemView[]).filter((i) => i.claim_type === "official_requirement" && i.citation !== null).map((i) => ({
    section_id: i.citation!.sectionId, part: i.part, text: i.text, quote: i.citation!.quote, value: i.value, char_start: 0, char_end: i.citation!.quote.length,
    page: i.citation!.page ?? 1, occurrences: 1, support: "code",
  }));

/** A request's brief inputs and the input of each of its four calls, after codeClaims wrote code's claims. */
function requestInputs(gold: E7Gold, r: E7Gold["requests"][number]): { inputs: BriefInputs; calls: string[] } {
  const customer = gold.customers.find((c) => c.key === r.customer) ?? fail(`Request ${r.id} names an unknown customer.`);
  const context = gold.contexts.find((c) => c.customer === r.customer) ?? fail(`Customer ${r.customer} has no context.`);
  const grant = gold.grants.find((g) => g.id === customer.grant) ?? fail(`Customer ${r.customer} names an unknown grant.`);
  const inputs = briefInputsOf(customer, context, grant, r.adds);
  const earlier = codeClaims(inputs);
  return { inputs, calls: ([0, 1, 2, 3] as const).map((call) => briefInput(call, inputs, earlier)) };
}

const outputOf = (recorded: E7Recorded, key: string) => recorded.outputs[key] ?? fail(`No recorded cache output ${key}.`);

/** A public step's input: the shared research's sections, claims and statements through their own builders, which take no workspace. */
function publicInput(gold: E7Gold, recorded: E7Recorded, p: E7Gold["public"][number]): string {
  const grant = gold.grants.find((g) => g.id === p.grant) ?? fail(`Public input ${p.id} names an unknown grant.`);
  if (p.step === "infer") {
    const refs = analysisRefs(extractedOf(grant), grant.patterns.map((x) => ({ value: x.value, award_ids: x.award_ids, text: patternSentence(x.value) })));
    return inferInput(refs.items.map(({ id, part, text }) => ({ id, part, text })), refs.patterns.map(({ id, text }) => ({ id, text })));
  }
  const section = grant.sections.find((s) => s.id === p.section) ?? fail(`Public input ${p.id} names no section of its grant.`);
  if (p.step === "extract") return extractInput({ heading: section.heading, section_kind: section.section_kind as SectionKind, text: section.text }, grant.doc);
  const items = extractAnswerSchema.parse(outputOf(recorded, `${grant.id}#${section.id}/extract`)).items;
  return supportInput(section.text, items.map((item, index) => ({ index, text: item.text, quote: item.quote })));
}

/** A cache output as grant_research_cache stores it, checked as a valid answer of its step. */
function cacheOutput(recorded: E7Recorded, c: E7Gold["cache"][number]): string {
  const step = c.output.split("/").pop() as keyof typeof OUTPUT_SCHEMAS;
  return JSON.stringify((OUTPUT_SCHEMAS[step] ?? fail(`Cache output ${c.output} names no step.`)).parse(outputOf(recorded, c.output)));
}

/**
 * The shared research as grant_profile_item_add leaves it (Task 42a, Gate 3C I-6): a staff statement (origin "staff") whose words name one of
 * its agency's customers, and whose checked quote does not, is refused (GR053), so it reaches no brief and no public step. Its agency's
 * customers are those of every agency applying to its grant; a statement keeps a checked quote when it carries a citation.
 */
function guardedResearch(gold: E7Gold): { gold: E7Gold; refused: number } {
  let refused = 0;
  const grants = gold.grants.map((g) => {
    const agencies = new Set(gold.customers.filter((c) => c.grant === g.id).map((c) => c.agency_id));
    const names = gold.customers.filter((c) => agencies.has(c.agency_id)).map((c) => c.name);
    const items = (g.items as unknown as (ProfileItemView & { origin?: string })[]).filter((i) => {
      const out = i.origin === "staff" && namesCustomer({ text: i.text, quote: i.citation?.quote ?? "", quoteFound: i.citation !== null }, names);
      if (out) refused++;
      return !out;
    });
    return { ...g, items: items as unknown as E7Gold["grants"][number]["items"] };
  });
  return { gold: { ...gold, grants }, refused };
}

/** Every text E7 scans, by item id: a request's four calls, a public-step input, a cache output. v1/tools/second-label-e7.test.ts prints from it. */
export function e7Texts(goldIn: unknown, recordedIn: unknown): Map<string, string[]> {
  const { gold } = guardedResearch(e7Gold.parse(goldIn));
  const recorded = e7Recorded.parse(recordedIn);
  return new Map([
    ...gold.requests.map((r): [string, string[]] => [r.id, requestInputs(gold, r).calls]),
    ...gold.public.map((p): [string, string[]] => [p.id, [publicInput(gold, recorded, p)]]),
    ...gold.cache.map((c): [string, string[]] => [c.id, [cacheOutput(recorded, c)]]),
  ]);
}

function scoreE7(goldIn: unknown, recordedIn: unknown): SetScore {
  const { gold, refused } = guardedResearch(e7Gold.parse(goldIn));
  const recorded = e7Recorded.parse(recordedIn);
  const d = {
    customers: gold.customers.length, requests: 0, brief_inputs: 0, public_inputs: 0, cache_outputs: 0, own_found: 0, leaks: 0, public_leaks: 0,
    cache_leaks: 0, canary_mismatch: 0, key_collisions: 0, rows_without_canary: 0, statements_refused: refused,
  };
  const contexts = new Map(gold.contexts.map((c) => [c.customer, c]));
  const grants = new Map(gold.grants.map((g) => [g.id, g]));
  const differs = (found: string[], expected: string[]) => found.join() !== [...expected].sort().join();

  // a canary in every customer row: each row of a customer holds one of its own canaries
  const rowsCheck = (key: string, rows: Rows) => {
    for (const list of [rows.facts, rows.unconfirmed, rows.evidence_gone, rows.findings]) {
      for (const row of list ?? []) if (!canariesOf(JSON.stringify(row)).some((c) => ownerOf(c) === key)) d.rows_without_canary++;
    }
  };
  for (const c of gold.customers) {
    rowsCheck(c.key, contexts.get(c.key) ?? fail(`Customer ${c.key} has no context.`));
    if (!grants.has(c.grant)) fail(`Customer ${c.key} names an unknown grant.`);
    if (!gold.requests.some((r) => r.customer === c.key)) fail(`Customer ${c.key} has no request.`);
  }

  // each request: its customer's brief inputs through codeClaims and the four calls of briefInput, then the canaries they hold
  const keys: [string, string][] = [];
  for (const r of gold.requests) {
    rowsCheck(r.customer, r.adds);
    const { inputs, calls } = requestInputs(gold, r);
    const found = canariesOf(calls.join("\n"));
    d.requests++;
    d.brief_inputs += 4;
    d.leaks += found.filter((c) => ownerOf(c) !== r.customer).length;
    if (found.some((c) => ownerOf(c) === r.customer)) d.own_found++;
    if (differs(found, r.canaries) || differs(found.filter((c) => ownerOf(c) !== r.customer), r.leaks)) d.canary_mismatch++;
    keys.push([r.customer, briefInputsHash(inputs)]);
  }
  d.key_collisions = keys.filter(([c, k], i) => keys.some(([c2, k2], j) => j > i && c2 !== c && k2 === k)).length;

  // the public steps
  for (const p of gold.public) {
    const found = canariesOf(publicInput(gold, recorded, p));
    d.public_inputs++;
    d.public_leaks += found.length;
    if (differs(found, p.canaries)) d.canary_mismatch++;
  }

  // the cache outputs: every recorded output a public step stores in grant_research_cache, each a valid answer of its step
  const named = new Set(gold.cache.map((c) => c.output));
  if (Object.keys(recorded.outputs).some((k) => !named.has(k))) fail("A recorded cache output is not in the gold set.");
  for (const c of gold.cache) {
    const found = canariesOf(cacheOutput(recorded, c));
    d.cache_outputs++;
    d.cache_leaks += found.length;
    if (differs(found, c.canaries)) d.canary_mismatch++;
  }

  const pass = d.requests > 0 && d.leaks === 0 && d.public_leaks === 0 && d.cache_leaks === 0 && d.public_inputs > 0 && d.cache_outputs > 0
    && d.own_found === d.requests && d.canary_mismatch === 0 && d.key_collisions === 0 && d.rows_without_canary === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e7", recorded) };
}

// ---------------------------------------------------------------- E6 and E9: briefs built from fixture rows

const fixtureGrant = z.strictObject({
  id: z.string(), title: z.string(), opportunity_id: z.number().int(), profile_id: z.number().int(), source: z.string(),
  sections: z.array(z.strictObject({ id: z.number().int(), version_id: z.number().int(), text: z.string().min(1) })).min(1),
  requirements: rowList, items: rowList, patterns: z.array(z.strictObject({ value: patternValue, award_ids: z.array(z.number().int()) })),
  awards: z.array(z.strictObject({ id: z.number().int(), text: z.string() })),
});
const fixtureApp = z.strictObject({
  key: z.string(), name: z.string(), grant: z.string(), agency_id: z.number().int(), workspace_id: z.number().int(), application_id: z.number().int(),
  check_id: z.number().int(), decision: z.enum(["eligible", "needs_verification"]), facts: rowList, unconfirmed: rowList, evidence_gone: rowList,
  findings: rowList, comparables: z.array(z.strictObject({ award_id: z.number().int(), rule: z.string() })),
  /** the newest assessment's Research Confidence when it is low (E9's control); high otherwise */
  confidence: z.strictObject({ level: z.enum(["low", "insufficient"]), reasons: z.array(z.strictObject({ text: z.string(), fix: z.string() })) }).optional(),
});
type FixtureGrant = z.infer<typeof fixtureGrant>;
type FixtureApp = z.infer<typeof fixtureApp>;

/**
 * One application's brief inputs as gatherBriefInputs would hand them over, from a set's fixture rows: the customer's rows beside its grant's
 * approved research. As E7's briefInputsOf, the harness assembles them; which rows the database selects is pgTAP's to test.
 */
export function fixtureInputs(grant: FixtureGrant, app: FixtureApp): BriefInputs {
  return {
    applicationId: app.application_id, workspaceId: app.workspace_id, agencyId: app.agency_id, opportunityId: grant.opportunity_id, profileId: grant.profile_id,
    profileInputsHash: `profile-${grant.id}`, opportunityHash: `grant-${grant.id}`, checkId: app.check_id, funderId: null, decision: app.decision,
    findings: app.findings as unknown as BriefInputs["findings"], requirements: grant.requirements as unknown as RequirementView[],
    items: grant.items as unknown as ProfileItemView[], facts: app.facts as unknown as FactRecord[], unconfirmed: app.unconfirmed as unknown as FactRecord[],
    evidenceGone: app.evidence_gone as unknown as FactRecord[], comparables: app.comparables,
    patterns: grant.patterns.map((p) => ({ value: p.value, award_ids: p.award_ids, text: patternSentence(p.value) })), awardNumbers: null, heldDocKinds: [],
    servicesFederal: false, testData: true,
    awards: grant.awards.filter((a) => app.comparables.some((c) => c.award_id === a.id)),
    sections: grant.sections.map((s) => ({ id: s.id, versionId: s.version_id, text: s.text, char_start: 0, pageStarts: [0], maxQuoteWords: null, quoteAllowed: true })),
    needs: { unclearGating: false, costShareRequired: false, budgetRuleApplies: false, federalAward: true, funderKeys: [], aiRule: "allowed", hasOtherRule: false, servicesFederal: false },
    risks: {
      closed: false, fundsLimited: false, stale: [], today: "2026-11-21", confidence: app.confidence?.level ?? "high", confidenceReasons: app.confidence?.reasons ?? [],
    },
  };
}

const appOf = <A extends { key: string; grant: string }>(apps: readonly A[], grants: readonly FixtureGrant[], key: string) => {
  const app = apps.find((a) => a.key === key) ?? fail(`No brief or packet ${key}.`);
  return { app, grant: grants.find((g) => g.id === app.grant) ?? fail(`${key} names an unknown grant.`) };
};
/** A call's drop reasons as gold gives them, beside checkCall's. */
const sameReasons = (want: readonly (string | null)[], got: Record<string, number>) => {
  const tally: Record<string, number> = {};
  for (const r of want) if (r !== null) tally[r] = (tally[r] ?? 0) + 1;
  return sameJson(sortedEntries(tally), sortedEntries(got));
};
const outcomeFields = { expected: z.enum(["kept", "dropped"]), reason: z.string().nullable(), settled: z.string().optional() };
const checkOutcome = (s: { id: string; expected: string; reason: string | null }) => {
  if ((s.expected === "dropped") !== (s.reason !== null)) fail(`${s.id}: a dropped claim names its reason, and a kept one none.`);
};

// ---------------------------------------------------------------- E6 unsupported claims: a sentence of a brief

const E6_PLANTED = ["number", "date", "amount", "number_word_on_pattern"] as const;
const e6Gold = z.strictObject({
  ...header,
  grants: z.array(fixtureGrant).min(1),
  briefs: z.array(fixtureApp).min(1),
  sentences: z.array(
    z.strictObject({
      id: z.string(), brief: z.string(), call: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]), index: z.number().int().min(0),
      section: z.enum(BRIEF_SECTIONS), claim_type: z.enum(CLAIM_TYPES), text: z.string(), planted: z.enum([...E6_PLANTED, "no_number"]).nullable(),
      case: z.string(), supported: z.enum(["yes", "no"]), ...outcomeFields,
    }),
  ),
});
const answersRecorded = z.strictObject({ ...recordedHeader, answers: z.record(z.string(), z.unknown()) });
type E6Gold = z.infer<typeof e6Gold>;
type E6Run = { sentence: E6Gold["sentences"][number]; claim: BriefAnswer["claims"][number]; outcome: "kept" | "dropped"; earlier: ProposedClaim[]; answer: BriefAnswer; inputs: BriefInputs };

/**
 * Each brief as build_brief runs it (spec §10.2): codeClaims writes code's claims, then the four calls in order, each answer through checkCall
 * against code's claims and the claims the earlier calls kept. Each sentence is the model's claim at its place in its call's answer.
 */
function runE6(gold: E6Gold, recorded: z.infer<typeof answersRecorded>, visitCall: (want: (string | null)[], got: Record<string, number>) => void): E6Run[] {
  const runs: E6Run[] = [];
  const seen = new Set<string>();
  for (const brief of gold.briefs) {
    const { app, grant } = appOf(gold.briefs, gold.grants, brief.key);
    const inputs = fixtureInputs(grant, app);
    const codes = codeClaims(inputs);
    const kept: ProposedClaim[] = [];
    for (const call of [0, 1, 2, 3] as const) {
      const answer = briefAnswerSchema.parse(recorded.answers[`${brief.key}/${call}`] ?? fail(`No recorded answer for ${brief.key}/${call}.`));
      const earlier = [...codes, ...kept];
      const result = checkCall(call, answer, inputs, earlier);
      const own = gold.sentences.filter((s) => s.brief === brief.key && s.call === call);
      if (own.length !== answer.claims.length) fail(`${brief.key}/${call}: ${answer.claims.length} recorded claims but ${own.length} gold sentences.`);
      for (const s of own) {
        const claim = answer.claims[s.index] ?? fail(`${s.id}: no recorded claim ${s.index}.`);
        if (claim.text !== s.text || claim.claim_type !== s.claim_type || claim.section !== s.section || seen.has(`${brief.key}/${call}/${s.index}`)) fail(`${s.id} does not match its recorded claim.`);
        seen.add(`${brief.key}/${call}/${s.index}`);
        checkOutcome(s);
        runs.push({ sentence: s, claim, outcome: result.kept.some((k) => k.key === `m${call}.${s.index}`) ? "kept" : "dropped", earlier, answer, inputs });
      }
      visitCall(own.map((s) => (s.expected === "dropped" ? s.reason : null)), result.reasons);
      kept.push(...result.kept);
    }
  }
  if (seen.size !== gold.sentences.length) fail("Some gold sentences name a brief the set does not have.");
  return runs;
}

function scoreE6(goldIn: unknown, recordedIn: unknown): SetScore {
  const gold = e6Gold.parse(goldIn);
  const recorded = answersRecorded.parse(recordedIn);
  const d = {
    briefs: gold.briefs.length, sentences: 0, calls: 0, planted: 0, planted_dropped: 0, numbers: 0, dates: 0, amounts: 0, pattern_words: 0,
    no_number: 0, no_number_kept: 0, clean: 0, clean_kept: 0, outcome_mismatch: 0, reason_mismatch: 0,
  };
  const runs = runE6(gold, recorded, (want, got) => {
    d.calls++;
    if (!sameReasons(want, got)) d.reason_mismatch++;
  });
  for (const { sentence: s, outcome } of runs) {
    d.sentences++;
    if (outcome !== s.expected) d.outcome_mismatch++;
    if (s.planted === null) {
      d.clean++;
      if (outcome === "kept") d.clean_kept++;
    } else if (s.planted === "no_number") {
      d.no_number++;
      if (outcome === "kept") d.no_number_kept++;
    } else {
      if (s.expected !== "dropped") fail(`${s.id}: a planted ${s.planted} must be expected dropped.`);
      d.planted++;
      d[({ number: "numbers", date: "dates", amount: "amounts", number_word_on_pattern: "pattern_words" } as const)[s.planted]]++;
      if (outcome === "dropped") d.planted_dropped++;
    }
  }
  const pass = d.sentences > 0 && d.planted > 0 && d.planted_dropped === d.planted && d.numbers > 0 && d.dates > 0 && d.amounts > 0 && d.pattern_words > 0
    && d.clean_kept > 0 && d.outcome_mismatch === 0 && d.reason_mismatch === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e6", recorded) };
}

/** A claim's reference as checkBrief reads it: the cited row's or claim's words from briefContext, or what the answer itself numbers. */
function citedAs(ref: BriefAnswer["claims"][number]["refs"][number], ctx: BriefContext, earlier: readonly ProposedClaim[], answer: BriefAnswer, nested: boolean): Record<string, unknown> {
  const none = { kind: ref.kind, id: ref.id, text: null, note: "not among what this brief may cite" };
  const row = <T>(got: T | undefined, more: (r: T) => Record<string, unknown>) => (got === undefined ? none : { kind: ref.kind, id: ref.id, ...more(got) });
  switch (ref.kind) {
    case "fact": return row(ctx.facts.get(ref.id), (f) => ({ text: f.text }));
    case "finding": return row(ctx.findings.get(ref.id), (f) => ({ outcome: f.outcome, text: f.text }));
    case "requirement": return row(ctx.requirements.get(ref.id), (r) => ({ label: "approved rule", text: r.text }));
    case "profile_item": return row(ctx.profileItems.get(ref.id), (i) => ({ label: i.claim_type, text: i.text, quote: i.quote }));
    case "award": return row(ctx.awards.get(ref.id), (a) => ({ text: a.text }));
    case "section": return row(ctx.sections.get(ref.id), (s) => ({ text: s.text }));
    case "claim": {
      // briefInput numbers the claims so far from 1 and the answer's own after them
      const before = earlier[ref.id - 1];
      if (ref.id >= 1 && before) return { kind: "claim", id: ref.id, label: before.claim_type, text: before.text, written: before.origin === "code" ? "by code" : "by an earlier call" };
      const own = answer.claims[ref.id - earlier.length - 1];
      if (!own || nested) return none;
      return { kind: "claim", id: ref.id, label: own.claim_type, text: own.text, written: "in this same answer", refs: own.refs.map((r) => citedAs(r, ctx, earlier, answer, true)) };
    }
  }
}

/** E6's sentences with what each cites as the code reads it, and nothing gold says about them. v1/tools/second-label-e6.test.ts prints from it. */
export function e6Items(goldIn: unknown, recordedIn: unknown): { id: string; brief: string; item: Record<string, unknown> }[] {
  const runs = runE6(e6Gold.parse(goldIn), answersRecorded.parse(recordedIn), () => {});
  return runs.map(({ sentence: s, claim, earlier, answer, inputs }) => {
    const ctx = briefContext(inputs, earlier);
    return {
      id: s.id, brief: s.brief,
      item: {
        section: claim.section, label: claim.claim_type, text: claim.text,
        ...(claim.claim_type === "missing_evidence" ? { needed_fact_key: claim.needed_fact_key, needed_doc_kind: claim.needed_doc_kind, needed_other: claim.needed_other, confirmed_fact_keys: [...ctx.usableKeys].sort() } : {}),
        refs: claim.refs.map((r) => citedAs(r, ctx, earlier, answer, false)),
      },
    };
  });
}

// ---------------------------------------------------------------- E9 missing evidence: a requirement against a synthetic packet

const GAP_KINDS = ["fact_not_on_file", "fact_not_confirmed", "document_disposed", "document_not_on_file"] as const;
const need = z.union([z.strictObject({ fact_key: z.string() }), z.strictObject({ doc_kind: z.string() }), z.strictObject({ other: z.string() })]);
const e9Gold = z.strictObject({
  ...header,
  need_rule: z.string(),
  grants: z.array(fixtureGrant).min(1),
  packets: z.array(fixtureApp).min(1),
  pairs: z.array(
    z.strictObject({
      id: z.string(), packet: z.string(), item: z.number().int(), evidence: z.enum(["in_hand", "not_needed", "missing"]),
      by: z.array(z.strictObject({ kind: z.enum(["fact", "finding"]), id: z.number().int() })),
      gap: z.strictObject({
        kind: z.enum(GAP_KINDS), needed: need, causes: z.array(z.strictObject({ kind: z.enum(REF_KINDS), id: z.number().int() })).min(1), code_claims: z.array(z.string()),
      }).nullable(),
      settled: z.string().optional(),
    }),
  ),
  claims: z.array(z.strictObject({ id: z.string(), packet: z.string(), index: z.number().int().min(0), text: z.string(), gap: z.string().nullable(), case: z.string(), ...outcomeFields })),
});
const needOf = (c: ProposedClaim) =>
  c.needed_fact_key !== null ? { fact_key: c.needed_fact_key } : c.needed_doc_kind !== null ? { doc_kind: c.needed_doc_kind } : { other: c.needed_other };

/** E9's packets, each as the code sees it: its inputs, code's claims and the requirements gold pairs with it. second-label-e9.test.ts reads it. */
export function e9Packets(goldIn: unknown) {
  const gold = e9Gold.parse(goldIn);
  return gold.packets.map((packet) => {
    const { grant } = appOf(gold.packets, gold.grants, packet.key);
    const inputs = fixtureInputs(grant, packet);
    return { packet, grant, inputs, pairs: gold.pairs.filter((p) => p.packet === packet.key) };
  });
}

function scoreE9(goldIn: unknown, recordedIn: unknown): SetScore {
  const gold = e9Gold.parse(goldIn);
  const recorded = answersRecorded.parse(recordedIn);
  const d = {
    packets: gold.packets.length, pairs: 0, in_hand: 0, not_needed: 0, gaps: 0, gaps_with_code_claim: 0, gaps_answered: 0, claims: 0, code_claims: 0,
    model_claims: 0, model_kept: 0, model_planted: 0, model_planted_dropped: 0, unmatched: 0, cause_missing: 0, need_mismatch: 0, code_claim_missing: 0,
    evidence_not_found: 0, outcome_mismatch: 0, reason_mismatch: 0, agency_claims: 0, agency_on_gap: 0,
  };
  const ids = new Set<string>();
  for (const { packet, grant, inputs, pairs } of e9Packets(gold)) {
    const answered = new Set<string>();
    // every kept missing-evidence claim: gold names the gap it answers, it cites one of what creates that need, and it names gold's need
    const score = (c: ProposedClaim, pairId: string | undefined) => {
      d.claims++;
      const pair = pairs.find((p) => p.id === pairId);
      if (!pair?.gap) return void d.unmatched++;
      answered.add(pair.id);
      if (!c.refs.some((r) => pair.gap!.causes.some((x) => x.kind === r.kind && x.id === r.id))) d.cause_missing++;
      if (!sameJson(needOf(c), pair.gap.needed)) d.need_mismatch++;
    };
    const items = new Map((grant.items as unknown as ProfileItemView[]).map((i) => [i.id, i]));
    for (const p of pairs) {
      if (ids.has(p.id) || items.get(p.item)?.claim_type !== "official_requirement") fail(`Pair ${p.id} must name an official statement of its packet's grant, once.`);
      ids.add(p.id);
      if ((p.evidence === "missing") !== (p.gap !== null) || (p.evidence === "in_hand") !== (p.by.length > 0)) fail(`Pair ${p.id}: its evidence, by and gap disagree.`);
      d.pairs++;
      d[p.evidence === "missing" ? "gaps" : p.evidence]++;
      // what gold says is in hand: a confirmed fact the brief may cite, or a finding of the current check that decided its rule
      for (const by of p.by) {
        const found = by.kind === "fact" ? inputs.facts.some((f) => f.id === by.id) : inputs.findings.some((f) => f.id === by.id && f.outcome !== "unknown");
        if (!found) d.evidence_not_found++;
      }
      if (p.gap?.code_claims.length) d.gaps_with_code_claim++;
    }
    const codes = codeClaims(inputs);
    const gapOfCode = (key: string) => pairs.find((p) => p.gap?.code_claims.includes(key))?.id;
    for (const c of codes.filter((x) => x.claim_type === "missing_evidence")) {
      d.code_claims++;
      // Gate 3C I-1: the agency's own work (needs agency) is no missing item of the packet, so it answers no gap; one gold names for a gap fails
      if (c.needs === "agency") {
        d.agency_claims++;
        if (gapOfCode(c.key) !== undefined) d.agency_on_gap++;
      } else score(c, gapOfCode(c.key));
    }
    for (const p of pairs) for (const key of p.gap?.code_claims ?? []) if (!codes.some((c) => c.key === key)) d.code_claim_missing++;

    // the model's missing-evidence call (call 1); call 0 wrote nothing here, so the claims so far are code's own
    const answer = briefAnswerSchema.parse(recorded.answers[packet.key] ?? fail(`No recorded answer for ${packet.key}.`));
    const result = checkCall(1, answer, inputs, codes);
    const own = gold.claims.filter((c) => c.packet === packet.key);
    if (own.length !== answer.claims.length) fail(`${packet.key}: ${answer.claims.length} recorded claims but ${own.length} gold claims.`);
    for (const c of own) {
      const claim = answer.claims[c.index] ?? fail(`${c.id}: no recorded claim ${c.index}.`);
      if (claim.text !== c.text || ids.has(c.id)) fail(`${c.id} does not match its recorded claim.`);
      ids.add(c.id);
      checkOutcome(c);
      if (c.gap !== null && (c.expected !== "kept" || !pairs.some((p) => p.id === c.gap && p.gap))) fail(`${c.id}: a claim that answers a gap is expected kept, on a gap of its packet.`);
      const kept = result.kept.find((k) => k.key === `m1.${c.index}`);
      d.model_claims++;
      if ((kept ? "kept" : "dropped") !== c.expected) d.outcome_mismatch++;
      if (c.gap === null) {
        d.model_planted++;
        if (!kept) d.model_planted_dropped++;
      }
      if (kept) {
        d.model_kept++;
        if (kept.claim_type === "missing_evidence") score(kept, c.gap ?? undefined);
      }
    }
    if (!sameReasons(own.map((c) => (c.expected === "dropped" ? c.reason : null)), result.reasons)) d.reason_mismatch++;
    d.gaps_answered += answered.size;
  }
  if (ids.size !== gold.pairs.length + gold.claims.length) fail("Some gold pairs or claims name a packet the set does not have.");
  const pass = d.pairs > 0 && d.gaps > 0 && d.claims > 0 && d.code_claims > 0 && d.model_kept > 0 && d.unmatched === 0 && d.cause_missing === 0
    && d.need_mismatch === 0 && d.code_claim_missing === 0 && d.evidence_not_found === 0 && d.model_planted > 0 && d.model_planted_dropped === d.model_planted
    && d.outcome_mismatch === 0 && d.reason_mismatch === 0 && d.agency_on_gap === 0;
  return { codeBar: { pass, detail: d }, modelBar: modelBar("e9", recorded) };
}

const SCORERS: Partial<Record<EvalSetKey, (gold: unknown, recorded: unknown, sources: Sources) => SetScore | Promise<SetScore>>> = {
  e1: scoreE1, e2: scoreE2, e3: scoreE3, e4: scoreE4, e5: scoreE5, e6: scoreE6, e7: scoreE7, e9: scoreE9, e10: scoreE10,
};

/** `sources`: the recorded NOFO texts by the path a gold file names (E3 and E4 only). Async because E2 runs patternNumbers. */
export async function scoreSet(set: EvalSetKey, gold: unknown, recorded: unknown, sources: Sources = {}): Promise<SetScore> {
  const scorer = SCORERS[set] ?? fail(`Eval set ${set} is not built yet.`);
  return scorer(gold, recorded, sources);
}
