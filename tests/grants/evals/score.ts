// Phase 3 Task 27a (spec §17.3, §17.4): scores one eval set's recorded outputs against its gold labels. The code bar runs the real code
// checks (checkedItems and verifyQuotes, sectionResult, checkAnalysis, assembleProfile, freshnessDays) and gates now. The model bar measures
// the model's own answers, so it reads "not measured" on hand-written outputs, which would pass it by construction (spec §17.3). A gold file
// that is not marked as a v1 draft is refused, so no run reads it as reviewed (P3-5). Pure: no database, no model, no network.
import { z } from "zod";
import { type ComputedPattern, PATTERN_MIN_AWARDS, type PatternValue, patternSentence } from "@/lib/grants/awards/patterns";
import { checkedItems, type ExtractedItem, placed, sectionResult } from "@/lib/grants/jobs/extract-section";
import { freshnessDays } from "@/lib/grants/knowledge/licence";
import {
  bannedWords, extractAnswerSchema, GATING_PARTS, hasNumberOrNumberWord, inferAnswerSchema, numbersOf, numberWordsOf, PREFERENCE_WORDS,
  PROFILE_PARTS, supportAnswerSchema,
} from "@/lib/grants/research/claims";
import { analysisRefs, assembleProfile, checkAnalysis, type ProfileItemDraft } from "@/lib/grants/research/profile";
import { normalizeText } from "@/lib/grants/research/split";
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

/** "not measured" for hand-written outputs; a live recording (run L1, spec §17.5) has no model bar built yet, so it is refused, never passed. */
function modelBar(set: EvalSetKey, recorded: { recorded: string }): "not measured" {
  if (recorded.recorded.startsWith("hand-written")) return "not measured";
  throw new Error(`The ${set} model bar is measured only on live outputs (run L1, spec §17.5), and it is not built yet.`);
}

const fail = (message: string): never => {
  throw new Error(message);
};

// ---------------------------------------------------------------- E1 citations: a claim and its cited span

const e1Gold = z.strictObject({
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
const DAY_MS = 86_400_000;

/**
 * The stored version's standing on the check date, from the store's version table: not yet effective before its own effective date;
 * superseded once a later version of its series has taken effect; else current. A version with no recorded effective date was in force
 * before every check date of the set. Then the freshness window (spec §7.3): past `freshnessDays` since retrieval it shows "Check the
 * official page again" (strictly more days, as the profile page counts them).
 */
function standing(row: z.infer<typeof e5Recorded>["items"][number], series: readonly z.infer<typeof e5Recorded>["items"][number][], pair: { retrieved_at: string; check_date: string }) {
  const at = pair.check_date;
  const status: (typeof STATUSES)[number] =
    row.effective_date !== null && row.effective_date > at ? "not_yet_effective"
      : series.some((r) => r !== row && r.effective_date !== null && r.effective_date <= at && (row.effective_date === null || r.effective_date > row.effective_date)) ? "superseded"
        : "current";
  const days = freshnessDays(row.doc_type, false, row.scope);
  const checkAgain = days !== null && Date.parse(at) - Date.parse(pair.retrieved_at) > days * DAY_MS;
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
const e10Gold = z.strictObject({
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
    const { items: rows } = assembleProfile({ extracted: result.kept, unclear: result.unclear, patterns, analysis, documents: [profile.document] });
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

const SCORERS: Partial<Record<EvalSetKey, (gold: unknown, recorded: unknown) => SetScore>> = { e1: scoreE1, e5: scoreE5, e10: scoreE10 };

export function scoreSet(set: EvalSetKey, gold: unknown, recorded: unknown): SetScore {
  const scorer = SCORERS[set] ?? fail(`Eval set ${set} is not built yet.`);
  return scorer(gold, recorded);
}
