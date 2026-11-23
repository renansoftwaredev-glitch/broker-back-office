// Phase 3 Task 14 (spec §9.5; Review Focus 2; rulings T14-a to T14-e): award patterns. Every number comes from one SQL query over the whole
// set of awards linked to the grant (public.grant_award_pattern_numbers, security invoker); every sentence is written here from a code
// template. No model writes a pattern or a number, and no sentence speaks for all awards ever made.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/database.types";
import { AWARD_LIST_MAX } from "./normalized";

export const PATTERN_KINDS = ["recipient_class_share", "amount_range", "state_share", "awards_per_fiscal_year", "repeat_recipients"] as const;
export const PATTERN_MIN_AWARDS = 3;
const STATES_MAX = 5; // one pattern per state, for the five with the most records

export type PatternValue = {
  pattern_kind: (typeof PATTERN_KINDS)[number];
  query: { listings: string[]; fiscal_years: number[]; filters: Record<string, string> };
  m: number;
  n: number;
  numbers: Record<string, number>;
  capped: boolean;
};
export type ComputedPattern = { value: PatternValue; award_ids: number[]; text: string };

/**
 * Task 26 fix round 1 (I-4, spec §8.3.5): whether Refresh analysis has anything new to compute. It is offered when the award records linked
 * now are not the set the version's patterns were computed over (`computedOver`, its pattern_award_ids: one linked or unlinked since); a
 * re-read of the same records (a new retrieval date) offers nothing. Task 28a (T26 N-1): the set is recorded whether or not it gave a pattern,
 * so a refresh that computed none (every row masked) is not offered again for the same set, and while both sets are too few for a pattern
 * nothing is offered. A version from before the set was recorded (null): only once the linked records are enough for a pattern.
 */
export function refreshOffered(linked: readonly number[], computedOver: readonly number[] | null): boolean {
  if (computedOver === null) return linked.length >= PATTERN_MIN_AWARDS;
  const behind = new Set(computedOver);
  const changed = behind.size !== new Set(linked).size || linked.some((id) => !behind.has(id));
  return changed && Math.max(linked.length, behind.size) >= PATTERN_MIN_AWARDS;
}

// A count is a number of rows: never below 0, never above m (amount_range's numbers are cents and may be negative).
const Kind = z.object({ n: z.number().int().min(0), numbers: z.record(z.string(), z.number().int()) });
const Answer = z
  .object({
    award_ids: z.array(z.number().int()),
    m: z.number().int().min(0),
    capped: z.boolean(),
    listings: z.array(z.string()),
    fiscal_years: z.array(z.number().int()),
    kinds: z.object({
      recipient_class_share: Kind,
      amount_range: Kind,
      state_share: Kind,
      awards_per_fiscal_year: Kind,
      repeat_recipients: Kind,
    }),
  })
  .superRefine((a, ctx) => {
    for (const [kind, v] of Object.entries(a.kinds)) {
      const counts = kind === "amount_range" ? [v.n] : [v.n, ...Object.values(v.numbers)];
      if (counts.some((c) => c < 0 || c > a.m)) ctx.addIssue({ code: "custom", message: `A count of ${kind} is outside 0 to m.` });
    }
  });

const CLASS_WORDS: Record<string, string> = {
  small_business: "a small business",
  for_profit: "a for-profit organization",
  nonprofit: "a nonprofit organization",
  higher_education: "an institution of higher education",
  government: "a government body",
  tribal: "a tribal organization",
  individual: "an individual",
};

/** Whole dollars with thousands separators; a negative amount (a de-obligation) shows with a minus sign. Half a dollar rounds away from zero. */
export function formatDollars(cents: number): string {
  const dollars = Math.round(Math.abs(cents) / 100);
  const text = `$${String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  return cents < 0 && dollars > 0 ? `-${text}` : text;
}

const records = (n: number) => `${n} ${n === 1 ? "record" : "records"}`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// T14-f: "the 500 most recent" is true only for one capped listing whose 500 records are all in the set. A set of any other size says its own count,
// and patternSentence closes it with CAPPED_NOTE (several capped listings can hold more than 500 records; a funder filter can leave fewer).
const mostRecent = (v: PatternValue) => v.capped && v.query.listings.length === 1 && v.m === AWARD_LIST_MAX;
const CAPPED_NOTE = `For an Assistance Listing with more than ${AWARD_LIST_MAX} awards, only the ${AWARD_LIST_MAX} most recent were retrieved.`;

/** "In the 212 award records retrieved (Assistance Listing 47.084, fiscal years 2022 to 2026)" (T14-e); a capped set is "the 500 most recent". */
function opening(v: PatternValue): string {
  const { listings, fiscal_years: years } = v.query;
  const parts: string[] = [];
  if (listings.length > 0) parts.push(`Assistance Listing${listings.length > 1 ? "s" : ""} ${list(listings)}`);
  if (years.length > 0) {
    const [lo, hi] = [Math.min(...years), Math.max(...years)];
    parts.push(lo === hi ? `fiscal year ${lo}` : `fiscal years ${lo} to ${hi}`);
  }
  const set = mostRecent(v) ? `the ${AWARD_LIST_MAX} most recent award records retrieved` : `the ${v.m} award records retrieved`;
  return `In ${set}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`;
}

/**
 * FR-3 (L32): patterns over one set of records say that set once. When every sentence opens with the same "In the N award records retrieved
 * (...)," the opening is returned once, as a lead-in, and each sentence without it; otherwise every sentence stays whole.
 */
export function patternScope(texts: readonly string[]): { scope: string | null; items: string[] } {
  const parts = texts.map((t) => /^(In the (?:\d[\d,]* most recent|[\d,]+) award records retrieved(?: \([^)]*\))?), ([\s\S]+)$/.exec(t));
  const scope = parts[0]?.[1];
  if (!scope || parts.some((p) => p?.[1] !== scope)) return { scope: null, items: [...texts] };
  return { scope: `${scope}:`, items: parts.map((p) => p![2]!.charAt(0).toUpperCase() + p![2]!.slice(1)) };
}

/** The word "no X" follows a share when some records lack the field. */
const missing = (n: number | undefined, what: string) => (n ? ` ${records(n)} had no ${what}.` : "");

// One template per kind. Wording rule (T14-d): no "all awards", no percent sign or word, nothing about winners, success, chance or likelihood.
// Percentile method (T14-c): the SQL uses percentile_cont (linear interpolation), rounded to whole cents; here cents become whole dollars.
export const PATTERN_TEMPLATES: Record<PatternValue["pattern_kind"], (v: PatternValue) => string> = {
  recipient_class_share: (v) =>
    `${opening(v)}, ${v.n} had a recipient recorded as ${CLASS_WORDS[v.query.filters.recipient_class ?? ""] ?? v.query.filters.recipient_class}.${missing(v.numbers.no_class, "recipient type")}`,
  amount_range: (v) =>
    `${opening(v)}, ${v.n} had an amount obligated. The 10th percentile was ${formatDollars(v.numbers.p10_cents ?? 0)}, the median was ${formatDollars(v.numbers.median_cents ?? 0)} and the 90th percentile was ${formatDollars(v.numbers.p90_cents ?? 0)}.`,
  state_share: (v) => `${opening(v)}, ${v.n} had a recipient in ${v.query.filters.state}.${missing(v.numbers.no_state, "recipient state")}`,
  awards_per_fiscal_year: (v) => {
    const years = Object.keys(v.numbers).filter((k) => k !== "no_year").sort();
    return `${opening(v)}, the records fell in these fiscal years: ${years.map((y) => `${y} (${records(v.numbers[y] ?? 0)})`).join(", ")}.${missing(v.numbers.no_year, "fiscal year")}`;
  },
  repeat_recipients: (v) =>
    `${opening(v)}, ${v.n} of the ${v.numbers.recipients} ${v.numbers.recipients === 1 ? "recipient" : "recipients"} had more than one record.${missing(v.numbers.no_recipient, "recipient identified")}`,
};

export function patternSentence(value: PatternValue): string {
  const text = PATTERN_TEMPLATES[value.pattern_kind](value);
  return value.capped && !mostRecent(value) ? `${text} ${CAPPED_NOTE}` : text;
}

/** What grant_award_pattern_numbers returns over every award linked to one grant, checked. */
export type PatternNumbers = z.infer<typeof Answer>;

/** The numbers SQL computed over every award linked to one grant, checked (computePatterns' and the Grant Match's, Task 31). */
export async function patternNumbers(db: SupabaseClient<Database>, opportunityId: number): Promise<PatternNumbers> {
  const { data, error } = await db.rpc("grant_award_pattern_numbers", { p_opportunity_id: opportunityId });
  if (error) throw new Error(`Could not compute the award patterns: ${error.message}`);
  return Answer.parse(data);
}

// a share counts by one field; its numbers give the records with none and with one (T14-a)
const SHARES = { recipient_class_share: ["recipient_class", "no_class", "with_class"], state_share: ["state", "no_state", "with_state"] } as const;

/**
 * Task 42c (Gate 3C M-2, eval gap 4): the value of the pattern of `kind` and `filters` over the numbers SQL computed, or null when the kind
 * is not one of the five, the filters are not the one field it counts by (none for the others), or name nothing the records hold. Every
 * pattern computePatterns writes is one; checkBrief holds a code pattern's computed to it, and private.grant_pattern_value is its SQL twin
 * (the shared case table, tests/fixtures/grants/twin-cases.json).
 */
export function patternValue(a: PatternNumbers, kind: string, filters: Record<string, string>): PatternValue | null {
  if (!(PATTERN_KINDS as readonly string[]).includes(kind)) return null;
  const k = kind as PatternValue["pattern_kind"];
  const value = (n: number, numbers: Record<string, number>): PatternValue =>
    ({ pattern_kind: k, query: { listings: a.listings, fiscal_years: a.fiscal_years, filters }, m: a.m, n, numbers, capped: a.capped });
  const counts = a.kinds[k];
  const keys = Object.keys(filters);
  if (k === "recipient_class_share" || k === "state_share") {
    const [field, none, some] = SHARES[k];
    const v = filters[field];
    if (keys.length !== 1 || typeof v !== "string" || v === none || !Object.hasOwn(counts.numbers, v)) return null;
    return value(counts.numbers[v]!, { [none]: counts.numbers[none] ?? 0, [some]: counts.n });
  }
  return keys.length === 0 ? value(counts.n, counts.numbers) : null;
}

/** The patterns of one grant from the numbers SQL computed over every award linked to it. Empty when fewer than PATTERN_MIN_AWARDS are linked. */
export function patternsOf(a: PatternNumbers): ComputedPattern[] {
  if (a.m < PATTERN_MIN_AWARDS) return [];

  const { kinds } = a;
  const make = (kind: PatternValue["pattern_kind"], filters: Record<string, string> = {}): ComputedPattern => {
    const value = patternValue(a, kind, filters)!;
    return { value, award_ids: a.award_ids, text: patternSentence(value) };
  };
  // largest first, ties by name
  const top = (numbers: Record<string, number>, skip: string) =>
    Object.entries(numbers).filter(([k, n]) => k !== skip && n > 0).sort(([ka, na], [kb, nb]) => nb - na || ka.localeCompare(kb));

  const out: ComputedPattern[] = [];
  // T14-a: not assessed when the records with a known class are fewer than half of m
  const classes = kinds.recipient_class_share;
  if (classes.n * 2 >= a.m) {
    for (const [c] of top(classes.numbers, "no_class")) out.push(make("recipient_class_share", { recipient_class: c }));
  }
  if (kinds.amount_range.n >= PATTERN_MIN_AWARDS) out.push(make("amount_range"));
  for (const [s] of top(kinds.state_share.numbers, "no_state").slice(0, STATES_MAX)) out.push(make("state_share", { state: s }));
  if (kinds.awards_per_fiscal_year.n > 0) out.push(make("awards_per_fiscal_year"));
  if ((kinds.repeat_recipients.numbers.recipients ?? 0) > 0) out.push(make("repeat_recipients"));
  return out;
}

/** The patterns of one grant, from the numbers SQL computed over every award linked to it. Empty when fewer than PATTERN_MIN_AWARDS are linked. */
export async function computePatterns(db: SupabaseClient<Database>, opportunityId: number): Promise<ComputedPattern[]> {
  return patternsOf(await patternNumbers(db, opportunityId));
}
