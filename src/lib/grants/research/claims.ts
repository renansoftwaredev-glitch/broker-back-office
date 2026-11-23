// Phase 3 Task 19 (spec §4.4, §6.4, §8): the claim labels, the profile parts and the flat answer schemas the model's four steps are held to.
// The schemas are flat strictObjects with .max() on every array, so nothing depends on how the API treats union schemas; code checks each
// claim against its label's shape after parsing. Pure.
import { z } from "zod";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { RULE_SCHEMAS } from "@/lib/grants/eligibility/comparators";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { unsep } from "@/lib/grants/extract/quote-check";
import { NUMBER_WORDS } from "./quote-rule";

export const CLAIM_TYPES = ["verified_fact", "official_requirement", "historical_pattern", "reasonable_analysis", "missing_evidence"] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];
export const CLAIM_LABELS: Record<ClaimType, string> = {
  verified_fact: "Verified fact",
  official_requirement: "Official requirement",
  historical_pattern: "Historical pattern",
  reasonable_analysis: "Analysis, not a published rule",
  missing_evidence: "Missing evidence",
};

// FR-3 (L49): a statement that rests on award records alone is shown as an award record (spec §9.1), never as a verified fact about the
// customer. Display only: its stored label stays verified_fact (spec §6.4), which the database and its twin check.
export const AWARD_RECORD_LABEL = {
  term: "Award record",
  tip: "A public record of money awarded, read from official award data. It is not an application, and it does not show why the recipient was chosen.",
} as const;
// Fix round 1 (M-3): a comparable award whose record cannot be read has no source left, so its section says what it is.
export function claimLabel(claimType: ClaimType, sourceKinds: readonly string[], section: string | null = null): { term: string; tip: string | null } {
  const awards = sourceKinds.length > 0 ? sourceKinds.every((k) => k === "award") : section === "comparable_awards";
  return claimType === "verified_fact" && awards ? AWARD_RECORD_LABEL : { term: CLAIM_LABELS[claimType], tip: null };
}

/** FR-3 (L49): "$40000" reads "$40,000"; an amount that already has its separators, or under 1,000, is left as written. */
export const dollarsWithCommas = (text: string): string => text.replace(/\$(\d{4,})\b/g, (_, d: string) => `$${d.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`);

export const PROFILE_PARTS = [
  "mission", "priority", "program_purpose", "eligibility", "application_instruction", "submission_rule", "restriction", "criterion",
  "budget_rule", "reviewer_guidance", "historical_award", "outcome_information", "ai_use_rule",
] as const;
export type ProfilePart = (typeof PROFILE_PARTS)[number];
/** Each part as the Funder research page heads it (Task 26), in plain words. */
export const PART_LABELS: Record<ProfilePart, string> = {
  mission: "The funder's mission",
  priority: "Stated priorities",
  program_purpose: "What the program is for",
  eligibility: "Who may apply",
  application_instruction: "How to apply",
  submission_rule: "Submission rules",
  restriction: "Restrictions",
  criterion: "Scoring criteria",
  budget_rule: "Budget rules",
  reviewer_guidance: "What reviewers are told",
  historical_award: "Award records",
  outcome_information: "Published results",
  ai_use_rule: "Rule on AI-written text",
};
export const GATING_PARTS = ["eligibility", "submission_rule", "budget_rule", "criterion", "ai_use_rule"] as const;

export const BRIEF_SECTIONS = [
  "eligibility", "mission_fit", "criteria", "comparable_awards", "strengths", "weaknesses", "missing_evidence", "objectives", "positioning",
  "budget", "risks", "recommendation",
] as const;
export type BriefSectionKey = (typeof BRIEF_SECTIONS)[number];
/** What a brief claim may cite (spec §4.7): grant_brief_claim_refs.kind holds the same list (brief-sql-lists.test.ts). */
export const REF_KINDS = ["fact", "finding", "requirement", "profile_item", "award", "section", "claim"] as const;
export type RefKind = (typeof REF_KINDS)[number];
/** Task 43a (ruling G3C-c): what code's own claims may cite besides: a program's details (grant_program_details, by its grant's id), never a
 *  model's or a person's claim. grant_brief_claim_refs.kind holds this list since 20261124000142 (brief-sql-lists.test.ts). */
export const CODE_REF_KINDS = [...REF_KINDS, "program"] as const;
export type CodeRefKind = (typeof CODE_REF_KINDS)[number];

const confidence = z.enum(["low", "medium", "high"]);
const part = z.enum(PROFILE_PARTS);
const refId = z.number().int();
// Task 29 fix round 1 (ruling T29-a (a)): a missing-evidence claim names any fact key, as grant_brief_claims.needed_fact_key checks
const FACT_KEYS = Object.keys(FACT_CATALOGUE) as [FactKey, ...FactKey[]];

// §4.4 value shapes; a part with no typed value (and a pattern, which only code writes) has none here
const VALUE_SHAPES: Partial<Record<ProfilePart, z.ZodType>> = {
  criterion: z.strictObject({ points: z.number().nullable(), weight_pct: z.number().nullable(), parent_item_id: refId.nullable(), scored: z.boolean() }),
  budget_rule: z.strictObject({ kind: z.string().max(40), amount_cents: z.number().int().min(0).nullable(), pct: z.number().nullable() }),
  submission_rule: z.strictObject({
    kind: z.enum(["page_limit", "word_limit", "attachment", "format", "registration"]),
    number: z.number().nullable(),
    unit: z.string().max(40).nullable(),
    name: z.string().max(200).nullable(),
    doc_kind: z.enum(GRANT_DOC_KINDS).nullable(),
  }),
  reviewer_guidance: z.strictObject({ criterion_item_id: refId.nullable() }),
};
const RULE_KINDS = Object.keys(RULE_SCHEMAS) as [keyof typeof RULE_SCHEMAS, ...(keyof typeof RULE_SCHEMAS)[]];
const eligibilityShape = z.strictObject({ kind: z.enum(RULE_KINDS), rule: z.unknown() });

/** The model's value_json read against its part's shape. An eligibility rule that fails its kind's schema is kept as the free rule "other". */
export function itemValue(partName: ProfilePart, valueJson: string | null): unknown | null {
  if (valueJson === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(valueJson);
  } catch {
    return null;
  }
  if (partName === "eligibility") {
    const head = eligibilityShape.safeParse(raw);
    if (!head.success) return null;
    const rule = RULE_SCHEMAS[head.data.kind].safeParse(head.data.rule);
    return rule.success ? { kind: head.data.kind, rule: rule.data } : { kind: "other", rule: {} };
  }
  const parsed = VALUE_SHAPES[partName]?.safeParse(raw);
  return parsed?.success ? parsed.data : null;
}

export const extractAnswerSchema = z.strictObject({
  items: z.array(z.strictObject({ part, text: z.string().max(600), quote: z.string().max(2_000), value_json: z.string().nullable() })).max(60),
});
export const supportAnswerSchema = z.strictObject({
  answers: z.array(z.strictObject({ index: z.number().int().min(0), answer: z.enum(["yes", "no", "unclear"]) })).max(60),
});
const inferItem = z.strictObject({
  claim_type: z.enum(["reasonable_analysis", "missing_evidence"]),
  part,
  text: z.string().max(600),
  builds_on: z.array(refId).max(10),
  confidence,
});
export type InferItem = z.infer<typeof inferItem>;
export const inferAnswerSchema = z.strictObject({ items: z.array(inferItem).max(40) });
export const briefAnswerSchema = z.strictObject({
  claims: z
    .array(
      z.strictObject({
        section: z.enum(BRIEF_SECTIONS),
        claim_type: z.enum(CLAIM_TYPES),
        text: z.string().max(600),
        confidence: confidence.nullable(),
        refs: z.array(z.strictObject({ kind: z.enum(REF_KINDS), id: refId, quote: z.string().max(2_000).nullable() })).max(10),
        needed_fact_key: z.enum(FACT_KEYS).nullable(), // Task 29: the closed lists the brief tables check (task-29-carries.md note 3)
        needed_doc_kind: z.enum(GRANT_DOC_KINDS).nullable(),
        needed_other: z.string().max(300).nullable(),
      }),
    )
    .max(75),
  recommendation: z.enum(["proceed", "investigate", "decline"]).nullable(),
  recommendation_refs: z.array(refId).max(10),
});

// No promise, no odds, no "winner" language for an award record (global constraints; GR044). Task 34 fix rounds 1 and 2 (rulings T34-a M-3,
// T34-b): nor a funding rate ("success rate", "funding rate", "award rate", "20% of proposals", "20 percent of the applicants"); a cost share
// ("Applicants must provide a 20% match") stays. Final review M-2: award wording is the word "winning", "winner" or "winners", and "successful
// proposal(s)" or "successful application(s)". private.grant_banned_words (20261124000205) is the SQL twin.
const PROMISE = /guarantee|will win|likely to win|\bchances?\b|\bodds\b|probability|success rate|funding rate|award rate|%.{0,40}(?:success|approval)|(?:success|approval).{0,40}%|(?:%|percent).{0,12}\bof (?:the )?(?:proposals|applications|applicants|submissions)/i;
const AWARD_WORDING = /\bwinn(?:ing|ers?)\b|successful (?:proposal|application)s?/i;
export function bannedWords(text: string): "promise" | "award_wording" | null {
  if (PROMISE.test(text)) return "promise";
  return AWARD_WORDING.test(text) ? "award_wording" : null;
}

// Task 28b (the 27a carry, E10): the plain and past forms too, so "Reviewers favor X" on a pattern alone is dropped (favored: fix round 2, M-3)
export const PREFERENCE_WORDS = ["prefers", "prefer", "preferred", "favors", "favor", "favored", "favours", "favour", "favoured", "looks for"] as const;
// Task 28b fix round 1: the number words and numberWordsOf live with the quote rule, which now reads them too (quote-rule.ts)
export { CARDINALS, NUMBER_WORDS, numberWordsOf } from "./quote-rule";

/** The numbers a sentence writes, thousands separators read away (500,000 and 500 000 are 500000); dates and amounts come out as their digit runs. */
export const numbersOf = (text: string): string[] => unsep(text).match(/\d+(?:\.\d+)?/g) ?? [];
const NUMBER_WORD = new RegExp(`\\b(?:${NUMBER_WORDS.join("|")})\\b`, "i");
export const hasNumberOrNumberWord = (text: string): boolean => /\d/.test(text) || NUMBER_WORD.test(text);
