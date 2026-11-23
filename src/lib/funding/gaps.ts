// Growth steps (funding F-2 spec §11, F2-G): what the lenders you work with ask for that a lost or funded business funding file does not
// show, in the client's own words, for the card "What would get {business} funded" and its email (growth_steps). Pure: client pages may
// import it. For each lender you work with (active, with an active agreement) and the deal's product, every rule it fails (match.ts's
// RULES); grouped by rule, ranked by how many lenders a rule holds back, top 3. A line names the nearest target among those lenders.
// C568: a line never carries a Reg Z trigger term ("$25,000 a month" made the marketing email a task in silence), so money reads "in
// monthly deposits"; a test runs every line through the send's own checks.
import { dayWords, plural } from "@/lib/format";
import { usd } from "@/lib/proposals/figure";
import { addDays } from "@/lib/time";
import { amountRange, type Criteria, type DealFacts, type LenderForMatch, RULES, type RuleKey } from "./match";
import { TIER2_MIN_VERIFIED } from "./thresholds";

export type GrowthStep = { line: string; lenders: number; on: string | null }; // `on`: the day the step is met on its own (months only)

// The card's words (§11.4). The claims and plain-words tests read every entry.
export const GROWTH_WORDS = {
  title: (business: string, funded: boolean) => `What would get ${business} ${funded ? "more funding" : "funded"}`,
  lead: "What the lenders you work with ask for, and where this business stands.",
  none: "No lender you work with has entered its requirements yet, so there is nothing to compare. Add them on each lender's page.",
  met: "This business meets every requirement the lenders you work with have entered.",
  // fix round 2 (EN888): met over the lenders that do not exclude the business, when some do
  metOthers: "This business meets every requirement the other lenders you work with have entered.",
  // fix rounds 1 and 2 (EN887 I1, EN888): what the comparison could not settle: the figures the deal lacks, by name; the lenders that do not
  // fund its state or industry, counted; a lender's minimum score inside the range the client gave (no link: only the exact score tells)
  missing: (what: string[]) => `Not on this deal yet: ${what.join(", ")}. Add them in Edit deal.`,
  excluded: (n: number, of: number) => `${n} of ${of} lenders you work with do not fund this business's state or industry.`,
  scoreInRange: "A lender's minimum credit score falls inside the range the client gave, so only the exact score can tell.",
  noProduct: "This deal has no product yet, so it cannot be compared with what lenders ask for. Add it in Edit deal.",
  // I3: a funded deal's product cannot be set any more (CR033)
  noProductFunded: "This deal was marked funded without a product, so it cannot be compared with what lenders ask for. Set the product on this business's next deal.",
  openCredit: "Open business credit",
  openChecklist: "Open the readiness checklist", // the contact has no business credit deal yet
  noEmail: (first: string) => `Add ${first}'s email address to email these steps.`, // I4: funding is never offered by text
  email: (first: string) => `Email ${first} the growth steps`, // F2-J (EN941, 7): as Email Dana about a renewal says it
  recheck: (day: string) => `Recheck on ${dayWords(day)}`,
  task: (business: string) => `Recheck ${business} for funding`,
};

// "2026-10-31" plus 4 months is "2027-02-28": the same day of the month, or the month's last day.
function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

const least = (values: (number | null)[]) => Math.min(...values.filter((v): v is number => v !== null));
const most = (values: (number | null)[]) => Math.max(...values.filter((v): v is number => v !== null));
const either = (words: string[]) => (words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);

// Each rule's line from the criteria rows of the lenders it holds back, and the file's facts (a failing rule always has its fact).
type Words = (rows: Criteria[], d: DealFacts, today: string) => { line: string; on?: string } | null;
const WORDS: Record<RuleKey, Words> = {
  months: (rows, d, today) => {
    const need = least(rows.map((c) => c.min_months));
    const on = addMonths(today, Math.ceil(need - d.months_in_business!)); // part of a month still to go counts as a whole one
    return { line: `Reaches ${plural(need, "month")} in business on ${dayWords(on)}`, on };
  },
  monthly_revenue: (rows, d) => ({ line: `Monthly revenue of ${usd(least(rows.map((c) => c.min_monthly_revenue_cents)))} or more · now ${usd(d.monthly_revenue_cents!)}` }),
  annual_revenue: (rows, d) => ({ line: `Yearly revenue of ${usd(least(rows.map((c) => c.min_annual_revenue_cents)))} or more · now ${usd(d.monthly_revenue_cents! * 12)}` }),
  deposits: (rows, d) => ({ line: `Monthly deposits of ${usd(least(rows.map((c) => c.min_avg_deposits_cents)))} or more · now ${usd(d.avg_monthly_deposits_cents!)}` }),
  daily_balance: (rows, d) => ({ line: `An average daily balance of ${usd(least(rows.map((c) => c.min_avg_daily_balance_cents)))} or more · now ${usd(d.avg_daily_balance_cents!)}` }),
  nsfs: (rows, d) => {
    const allows = most(rows.map((c) => c.max_nsfs_90d));
    return { line: `${allows === 0 ? "No bounced payments" : `At most ${plural(allows, "bounced payment")}`} in 90 days · now ${d.nsfs_90d}` };
  },
  negative_days: (rows, d) => {
    const allows = most(rows.map((c) => c.max_negative_days_90d));
    return { line: `${allows === 0 ? "No days" : `At most ${plural(allows, "day")}`} with the bank balance below zero in 90 days · now ${d.negative_days_90d}` };
  },
  positions: (rows, d) => {
    const allows = most(rows.map((c) => c.max_positions));
    return { line: `${allows === 0 ? "Pays off every current advance" : `Pays down to ${plural(allows, "advance")} or ${allows === 1 ? "none" : "fewer"}`} · now ${d.positions}` };
  },
  entity_type: (rows, d) => ({ line: `Business type: ${either([...new Set(rows.flatMap((c) => (c.entity_types ?? []).map((t) => t.trim()).filter(Boolean)))])} · now ${d.entity_type!.trim()}` }),
  // where the business is and what it does are not steps it can take
  state: () => null,
  industry: () => null,
  bankruptcy: () => ({ line: "Has no open bankruptcy · now one is open" }),
  amount: (rows, d) => {
    const ask = d.amount_cents!;
    const gap = (c: Criteria) => Math.max((c.min_amount_cents ?? ask) - ask, ask - (c.max_amount_cents ?? ask)); // how far the ask is off
    const { min_amount_cents: low, max_amount_cents: high } = rows.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    return { line: `An amount ${low !== null && high !== null ? "from " : low !== null ? "of " : ""}${amountRange(low, high)} · asked for ${usd(ask)}` };
  },
  score: (rows, d) => ({ line: `A credit score of ${least(rows.map((c) => c.min_score))} or higher · you told us ${d.credit_range}` }),
};
const ORDER = Object.keys(RULES) as RuleKey[];

// The deal figure each rule reads, as the missing note names it (EN888 2); the yearly revenue is read from the monthly figure.
const FIGURES: Record<RuleKey, string> = {
  months: "months in business",
  monthly_revenue: "monthly revenue",
  annual_revenue: "monthly revenue",
  deposits: "monthly deposits",
  daily_balance: "average daily balance",
  nsfs: "bounced payments in the last 90 days",
  negative_days: "days with the bank balance below zero in the last 90 days",
  positions: "current advances",
  entity_type: "business type",
  state: "state",
  industry: "industry",
  bankruptcy: "whether a bankruptcy is open",
  amount: "amount asked for",
  score: "credit range",
};

export type Growth = {
  entered: boolean; // a lender you work with has requirements for the deal's product (else the card says GROWTH_WORDS.none)
  of: number; // how many do
  steps: GrowthStep[];
  // fix rounds 1 and 2 (EN887 I1, EN888): excluded, how many of them do not fund the business's state or industry (never a step); met, every
  // rule of every other such lender holds (none fails or lacks its figure); missing, the deal figures some rule lacks, named, each once;
  // scoreInRange, a lender's minimum score falls inside the client's stated range, so only the exact score can tell
  met: boolean;
  missing: string[];
  excluded: number;
  scoreInRange: boolean;
};

export function growthSteps(deal: DealFacts, lenders: LenderForMatch[], today: string): Growth {
  const rows = lenders
    .filter((l) => l.status === "active" && l.hasActiveAgreement)
    .flatMap((l) => l.criteria.find((c) => c.product === deal.product) ?? []); // criteria are per (lender, product)
  const verdicts = ORDER.map((rule) => ({ rule, of: rows.map((c) => ({ c, v: RULES[rule](deal, c) })) }));
  const steps = verdicts.flatMap(({ rule, of }) => {
    const failing = of.flatMap(({ c, v }) => (v !== null && "fail" in v ? [c] : []));
    const words = failing.length > 0 ? WORDS[rule](failing, deal, today) : null;
    return words ? [{ line: words.line, lenders: failing.length, on: words.on ?? null }] : [];
  });
  const all = verdicts.flatMap(({ rule, of }) => of.map(({ c, v }) => ({ rule, c, v })));
  const excludes = new Set(all.flatMap(({ rule, c, v }) => ((rule === "state" || rule === "industry") && v !== null && "fail" in v ? [c] : [])));
  const others = all.filter(({ c }) => !excludes.has(c));
  const lacking = all.flatMap(({ rule, v }) => (v !== null && "missing" in v ? [{ rule, field: v.missing }] : []));
  // the score rule's own "credit range" is a range missing or unknown; its other words are a minimum inside the stated range
  const inRange = (l: { rule: RuleKey; field: string }) => l.rule === "score" && l.field !== "credit range";
  return {
    entered: rows.length > 0,
    of: rows.length,
    steps: steps.sort((a, b) => b.lenders - a.lenders).slice(0, 3), // a stable sort: a tie keeps the rules' order
    met: others.length > 0 && others.every(({ v }) => v === null || "met" in v),
    missing: [...new Set(lacking.filter((l) => !inRange(l)).map((l) => FIGURES[l.rule]))],
    excluded: excludes.size,
    scoreInRange: lacking.some(inRange),
  };
}

// [A] The recheck task's default day (§11.2): the earliest day a step is met, else 90 days from today.
export const recheckOn = (steps: GrowthStep[], today: string): string =>
  steps.flatMap((s) => (s.on ? [s.on] : [])).sort()[0] ?? addDays(today, 90);

// The readiness checklist's business lane items (readiness.ts) as steps a client understands; a test ties every item to its words.
const CREDIT_STEPS: Record<string, string> = {
  "Business entity, EIN and bank account": "a registered business with its own tax number and bank account",
  "Address and phone consistent": "the same address and phone everywhere the business is listed",
  "D-U-N-S number": "a business credit file number",
  "Verified tradelines": `${plural(TIER2_MIN_VERIFIED, "supplier")} that report the business's on-time payments`, // F2-J (EN941, 7): the card speaks to staff
  "Business bureau score": "a business credit score on file",
  "Payments past terms": "every supplier bill paid by its due date",
};

// The fourth line (§11.2), from the business lane's blockers (Lane.blockedBy); null when it has none.
export function businessCreditLine(blockedBy: readonly string[]): string | null {
  const steps = blockedBy.flatMap((item) => (Object.hasOwn(CREDIT_STEPS, item) ? [CREDIT_STEPS[item]!] : []));
  if (steps.length === 0) return null;
  const list = steps.length === 1 ? steps[0] : `${steps.slice(0, -1).join(", ")}, and ${steps.at(-1)}`;
  return `Business credit: ${plural(steps.length, "step")} (${list})`;
}
