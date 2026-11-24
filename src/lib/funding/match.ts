// Rules-only lender matching (spec BO §10): which lenders a funding file fits, with a reason for every fit, exclusion or unknown. Pure:
// client pages may import it. Facts only: a lender is never "approved" here, and a field the file lacks makes the answer "unknown",
// never a guess. Every sentence passes claimProblems (tests).
import type { Tables } from "@/lib/database.types";
import { pct, usd } from "@/lib/proposals/figure";
import { CLASS_LABELS } from "@/lib/vault/files";

export type Criteria = Tables<"lender_criteria">;
export type LenderStatus = "prospect" | "applying" | "active" | "paused" | "offboarded";

export type DealFacts = {
  product: string | null; amount_cents: number | null; months_in_business: number | null; monthly_revenue_cents: number | null;
  avg_monthly_deposits_cents: number | null; nsfs_90d: number | null; negative_days_90d: number | null; avg_daily_balance_cents: number | null;
  positions: number | null; entity_type: string | null; state: string | null; industry: string | null; open_bankruptcy: boolean | null;
  credit_range: string | null; openSubmissionLenderIds: number[];
  declinedLenderIds: number[]; // not applied here; pass it to nextAfterDecline
};

export type LenderForMatch = {
  id: number; name: string; status: LenderStatus; hasActiveAgreement: boolean; bans_double_funding: boolean | null; criteria: Criteria[];
};

export type LenderMatch = {
  lenderId: number; name: string; status: LenderStatus; statusWords: string; canSubmit: boolean;
  result: { kind: "fits"; met: string[] } | { kind: "excluded"; reason: string } | { kind: "unknown"; missing: string[] };
  // FR44: the criteria the lender states that these facts cannot test, in words; [] when there are none. A fit is only a fit on the rest.
  notChecked: string[];
  stacking: string | null;
};

// FR37(b), FR40: how each listed lender's standing reads. Paused and offboarded lenders are never listed.
export const LENDER_STATUS_WORDS = {
  active: "Active",
  activeNoAgreement: "Active — no signed agreement on file yet",
  applying: "Applying",
  prospect: "Not applied yet — see how to join",
} as const;

// Active, applying and prospect lenders match, in this order of standing.
const LISTED: readonly LenderStatus[] = ["active", "applying", "prospect"];

// The funding pack's credit_range_stated options (packs/overlays/funding.json) as the lowest and highest score each can hold (a test keeps
// this table equal to the pack). A string that is not here counts as missing.
const SCORE_RANGES = new Map<string, readonly [low: number, high: number]>([
  ["Under 550", [300, 549]], ["550-599", [550, 599]], ["600-649", [600, 649]], ["650-699", [650, 699]], ["700-749", [700, 749]],
  ["750 and up", [750, Infinity]],
]);

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const norm = (s: string) => s.trim().toLowerCase();
const stated = (list: string[] | null) => (list ?? []).map((s) => s.trim()).filter(Boolean);
const blank = (s: string | null): s is null => s === null || !s.trim();

type Verdict = { met: string } | { fail: string } | { missing: string } | null;
type Check = (d: DealFacts, c: Criteria) => Verdict;

// `say` gets the stated limit and the file's value, and returns [the words when it holds, the words when it fails].
const bound = (holds: (limit: number, have: number) => boolean) =>
  (limit: number | null, have: number | null, field: string, say: (limit: number, have: number) => [met: string, fail: string]): Verdict => {
    if (limit === null) return null;
    if (have === null) return { missing: field };
    const [met, fail] = say(limit, have);
    return holds(limit, have) ? { met } : { fail };
  };
const atLeast = bound((limit, have) => have >= limit);
const atMost = bound((limit, have) => have <= limit);

// An excluded list (states, industries): matched whole, any case, after trimming.
function notOn(list: string[] | null, have: string | null, field: string, fail: (entry: string) => string, met: (have: string) => string): Verdict {
  const excluded = stated(list);
  if (!excluded.length) return null;
  if (blank(have)) return { missing: field };
  const hit = excluded.find((e) => norm(e) === norm(have));
  return hit ? { fail: fail(hit) } : { met: met(have.trim()) };
}

// What a lender's range of amounts reads as: "$5,000 to $250,000", "$5,000 or more", "up to $250,000" (also gaps.ts's words).
export const amountRange = (low: number | null, high: number | null) =>
  low !== null && high !== null ? `${usd(low)} to ${usd(high)}` : low !== null ? `${usd(low)} or more` : `up to ${usd(high as number)}`;

// In criterion order: the first failing check is the reason a lender is excluded. By key, so growth steps (gaps.ts, F2-G) word every
// failing rule for the client.
export const RULES = {
  months: (d, c) => atLeast(c.min_months, d.months_in_business, "months in business", (l, h) => [`${count(h, "month")} in business (needs ${l})`, `needs ${count(l, "month")} in business; this file has ${h}`]),
  monthly_revenue: (d, c) => atLeast(c.min_monthly_revenue_cents, d.monthly_revenue_cents, "monthly revenue", (l, h) => [`${usd(h)} a month in revenue (needs ${usd(l)})`, `needs ${usd(l)} a month in revenue; this file shows ${usd(h)} a month`]),
  // FR43: compared as the monthly figure times 12.
  annual_revenue: (d, c) => atLeast(c.min_annual_revenue_cents, d.monthly_revenue_cents === null ? null : d.monthly_revenue_cents * 12, "monthly revenue", (l, h) => [
    `${usd(h)} a year in revenue (needs ${usd(l)})`, `needs ${usd(l)} a year in revenue; this file shows ${usd(h)} a year (${usd(h / 12)} a month)`,
  ]),
  deposits: (d, c) => atLeast(c.min_avg_deposits_cents, d.avg_monthly_deposits_cents, "average monthly deposits", (l, h) => [`${usd(h)} average monthly deposits (needs ${usd(l)})`, `needs ${usd(l)} average monthly deposits; this file has ${usd(h)}`]),
  daily_balance: (d, c) => atLeast(c.min_avg_daily_balance_cents, d.avg_daily_balance_cents, "average daily balance", (l, h) => [`${usd(h)} average daily balance (needs ${usd(l)})`, `needs an average daily balance of ${usd(l)}; this file has ${usd(h)}`]),
  nsfs: (d, c) => atMost(c.max_nsfs_90d, d.nsfs_90d, "NSFs in 90 days", (l, h) => [`${count(h, "NSF")} in 90 days (allows ${l})`, `allows at most ${count(l, "NSF")} in 90 days; this file has ${h}`]),
  negative_days: (d, c) => atMost(c.max_negative_days_90d, d.negative_days_90d, "negative days in 90 days", (l, h) => [`${count(h, "negative day")} in 90 days (allows ${l})`, `allows at most ${count(l, "negative day")} in 90 days; this file has ${h}`]),
  positions: (d, c) => atMost(c.max_positions, d.positions, "positions", (l, h) => [`${count(h, "position")} (allows ${l})`, `allows at most ${count(l, "position")}; this file has ${h}`]),
  entity_type: (d, c) => {
    const allowed = stated(c.entity_types);
    if (!allowed.length) return null;
    if (blank(d.entity_type)) return { missing: "entity type" };
    const type = d.entity_type.trim();
    return allowed.some((a) => norm(a) === norm(type)) ? { met: `${type} is an entity type it funds` } : { fail: `funds only ${allowed.join(", ")}; this file is ${type}` };
  },
  state: (d, c) => notOn(c.excluded_states, d.state, "state", (e) => `does not fund in ${e}`, (s) => `${s} is not on its excluded states`),
  industry: (d, c) => notOn(c.excluded_industries, d.industry, "industry", (e) => `does not fund the ${e} industry`, (i) => `${i} is not on its excluded industries`),
  bankruptcy: (d, c) => {
    if (c.bankruptcy_rule !== "no_open") return null; // "allowed" puts no limit on the file
    if (d.open_bankruptcy === null) return { missing: "open bankruptcy" };
    return d.open_bankruptcy ? { fail: "does not fund with an open bankruptcy" } : { met: "no open bankruptcy" };
  },
  amount: (d, c) => {
    const { min_amount_cents: low, max_amount_cents: high } = c;
    if (low === null && high === null) return null;
    if (d.amount_cents === null) return { missing: "amount requested" };
    const funds = amountRange(low, high);
    return (low === null || d.amount_cents >= low) && (high === null || d.amount_cents <= high)
      ? { met: `asks for ${usd(d.amount_cents)}; funds ${funds}` }
      : { fail: `funds ${funds}; this file asks for ${usd(d.amount_cents)}` };
  },
  score: (d, c) => {
    const min = c.min_score;
    if (min === null) return null;
    const range = d.credit_range === null ? undefined : SCORE_RANGES.get(d.credit_range);
    if (!d.credit_range || !range) return { missing: "credit range" }; // a string outside the pack's options never excludes
    const [low, high] = range;
    if (high < min) return { fail: `needs a ${min} score; the client states ${d.credit_range}` };
    if (low >= min) return { met: `the client states ${d.credit_range}; it needs a ${min} score` };
    return { missing: `exact credit score (needs ${min}; the client states ${d.credit_range})` };
  },
} satisfies Record<string, Check>;
export type RuleKey = keyof typeof RULES;
const CHECKS: Check[] = Object.values(RULES);

// FR44: stated criteria the file's facts have no field for. Listed, never skipped in silence. How a pull works (score_model, pull_type,
// hard_pull_when) is information, not a rule, so it is not here.
function notCheckedWords(c: Criteria): string[] {
  const { min_annual_income_cents: income, max_dti_bp: dti, min_term_months: low, max_term_months: high } = c;
  const words: string[] = [];
  if (income !== null) words.push(`needs ${usd(income)} a year in income`);
  if (dti !== null) words.push(`allows debt payments up to ${pct(dti / 10_000)} of income`); // basis points: 4000 is 40%
  if (low !== null || high !== null) {
    words.push(low !== null && high !== null
      ? (low === high ? `funds terms of ${count(low, "month")}` : `funds terms of ${low} to ${count(high, "month")}`)
      : low !== null ? `funds terms of at least ${count(low, "month")}` : `funds terms up to ${count(high as number, "month")}`);
  }
  const documents = stated(c.required_documents).map((k) => (Object.hasOwn(CLASS_LABELS, k) ? CLASS_LABELS[k as keyof typeof CLASS_LABELS] : k));
  if (documents.length) words.push(`needs these documents: ${documents.join(", ")}`);
  return words.map((w) => `${w} (not checked here)`);
}

// `hasUncheckable`: the row states criteria that notCheckedWords lists.
function resultFor(deal: DealFacts, row: Criteria | undefined, hasUncheckable: boolean): LenderMatch["result"] {
  if (deal.product === null) return { kind: "unknown", missing: ["product"] };
  const notEntered = (): LenderMatch["result"] => ({ kind: "unknown", missing: [`criteria for ${deal.product} not entered`] });
  if (!row) return notEntered();
  const met: string[] = [];
  const missing = new Set<string>();
  for (const check of CHECKS) {
    const v = check(deal, row);
    if (!v) continue;
    if ("fail" in v) return { kind: "excluded", reason: v.fail };
    if ("missing" in v) missing.add(v.missing);
    else met.push(v.met);
  }
  // A row with no rule this file can be checked against is not a fit. If it states rules only the notChecked list can show, those are
  // entered ("not entered" would be false); if it states nothing, they are not.
  if (!met.length && !missing.size) return hasUncheckable ? { kind: "unknown", missing: [] } : notEntered();
  return missing.size ? { kind: "unknown", missing: [...missing] } : { kind: "fits", met };
}

function stackingWords(deal: DealFacts, lender: LenderForMatch): string | null {
  if (!lender.bans_double_funding) return null;
  const why: string[] = [];
  if (deal.positions !== null && deal.positions > 0) why.push(`this file shows ${count(deal.positions, "position")}`);
  if (deal.openSubmissionLenderIds.some((id) => id !== lender.id)) why.push("another submission is open");
  return why.length ? `${lender.name} bans double funding and ${why.join(" and ")}` : null;
}

const statusWords = (l: LenderForMatch) =>
  l.status === "active" ? (l.hasActiveAgreement ? LENDER_STATUS_WORDS.active : LENDER_STATUS_WORDS.activeNoAgreement) : LENDER_STATUS_WORDS[l.status as "applying" | "prospect"];

const KIND_ORDER = { fits: 0, unknown: 1, excluded: 2 } as const;

// Can submit first; then fits, unknown, excluded; then active, applying, prospect; then by name.
export function matchLenders(deal: DealFacts, lenders: LenderForMatch[]): LenderMatch[] {
  return lenders
    .filter((l) => LISTED.includes(l.status))
    .map((l): LenderMatch => {
      const row = l.criteria.find((c) => c.product === deal.product); // criteria are per (lender, product)
      const notChecked = row ? notCheckedWords(row) : [];
      return {
        lenderId: l.id, name: l.name, status: l.status, statusWords: statusWords(l), canSubmit: l.status === "active" && l.hasActiveAgreement,
        result: resultFor(deal, row, notChecked.length > 0), notChecked, stacking: stackingWords(deal, l),
      };
    })
    .sort((a, b) =>
      Number(b.canSubmit) - Number(a.canSubmit) || KIND_ORDER[a.result.kind] - KIND_ORDER[b.result.kind]
      || LISTED.indexOf(a.status) - LISTED.indexOf(b.status) || a.name.localeCompare(b.name, "en"));
}

// BO §10.3: the lenders that still fit once some have declined, in the same order.
export const nextAfterDecline = (matches: LenderMatch[], declinedLenderIds: number[]): LenderMatch[] =>
  matches.filter((m) => m.result.kind === "fits" && !declinedLenderIds.includes(m.lenderId));
