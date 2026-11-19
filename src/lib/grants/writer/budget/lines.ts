// Grant writer Phase 4 Task 14 (spec §5.3, §12.1): a budget line and its arithmetic. Money is integer cents and a quantity is integer
// hundredths (2.5 trips is 250, 25% effort is 25), never a float. amount_cents is a generated column of grant_budget_lines and totals are
// the view grant_budget_totals; lineAmountCents and totalsOf are their twins, tested on the budget case table of
// supabase/tests/grants_p4_budget.test.sql. Pure.

export const BUDGET_PERIODS_MAX = 10;
export const LINE_DESCRIPTION_MAX = 300;
export const LINE_JUSTIFICATION_MAX = 1_000;
export const BUDGET_LINES_MAX = 500; // [A] per budget
// the columns' limits: their product stays inside bigint, and an amount (at most 10^15 cents) inside a safe integer
export const QUANTITY_HUNDREDTHS_MAX = 100_000_000;
export const UNIT_COST_CENTS_MAX = 1_000_000_000;
export const INDIRECT_RATE_BP_MAX = 100_000; // [A] 1,000 percent

// the SF-424A object classes, in its order
export const DIRECT_CATEGORIES = ["personnel", "fringe", "travel", "equipment", "supplies", "contractual", "construction", "other_direct"] as const;
export const BUDGET_CATEGORIES = [...DIRECT_CATEGORIES, "indirect"] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];
// Task 15: the categories in words, for the Budget page and the section editor's sources
export const CATEGORY_LABELS: Readonly<Record<BudgetCategory, string>> = {
  personnel: "Personnel", fringe: "Fringe benefits", travel: "Travel", equipment: "Equipment", supplies: "Supplies", contractual: "Contractual",
  construction: "Construction", other_direct: "Other direct costs", indirect: "Indirect costs",
};
export const FUNDING_SOURCES = ["request", "cost_share"] as const;
export type FundingSource = (typeof FUNDING_SOURCES)[number];
// fact: a confirmed client fact; quote: a rate or amount the funder states; client_to_provide: not known yet (GR107)
export const BASIS_KINDS = ["fact", "quote", "staff_entry", "client_to_provide"] as const;
export type BasisKind = (typeof BASIS_KINDS)[number];

export type BudgetLine = {
  id: number;
  period: number;
  category: BudgetCategory;
  quantityHundredths: number | null;
  unitCostCents: number | null;
  amountCents: number | null; // null while the quantity or the unit cost is not known
  fundingSource: FundingSource;
  basisKind: BasisKind;
  basisRefKey: string | null; // a ref of the budget's input, for fact and quote
  indirectBaseCategories: BudgetCategory[] | null; // indirect lines only
  indirectRateBp: number | null; // indirect lines only, in basis points
};
export type TotalsRow = { period: number; category: BudgetCategory; fundingSource: FundingSource; amountCents: number };

/**
 * The amount of a line: (quantity_hundredths * unit_cost_cents + 50) / 100, rounded half up, as the generated column has it. The product is
 * taken in BigInt, so a product past 2^53 is still exact (the float formula can lose a cent). Refuses (RangeError) a negative, a fraction or
 * a number past the column's limit.
 */
export function lineAmountCents(quantityHundredths: number, unitCostCents: number): number {
  for (const [value, max] of [[quantityHundredths, QUANTITY_HUNDREDTHS_MAX], [unitCostCents, UNIT_COST_CENTS_MAX]] as const)
    if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError(`A budget line takes whole numbers from 0 to ${max}`);
  return Number((BigInt(quantityHundredths) * BigInt(unitCostCents) + BigInt(50)) / BigInt(100));
}

const rank = (c: BudgetCategory) => BUDGET_CATEGORIES.indexOf(c);

/** The totals per period, category and funding source of the lines with an amount, as grant_budget_totals gives them, request first. */
// grant_budget_line_save keeps a budget's total at most Number.MAX_SAFE_INTEGER cents (review M8), so these sums are exact
export function totalsOf(lines: Pick<BudgetLine, "period" | "category" | "fundingSource" | "amountCents">[]): TotalsRow[] {
  const rows = new Map<string, TotalsRow>();
  for (const l of lines) {
    if (l.amountCents === null) continue;
    const key = `${l.period}|${l.category}|${l.fundingSource}`;
    const row = rows.get(key) ?? rows.set(key, { period: l.period, category: l.category, fundingSource: l.fundingSource, amountCents: 0 }).get(key)!;
    row.amountCents += l.amountCents;
  }
  return [...rows.values()].sort((a, b) => a.period - b.period || rank(a.category) - rank(b.category) || FUNDING_SOURCES.indexOf(a.fundingSource) - FUNDING_SOURCES.indexOf(b.fundingSource));
}

/** The sum of the lines' amounts from one funding source (lines with no amount add nothing). */
export const sourceTotal = (lines: BudgetLine[], source: FundingSource) =>
  lines.reduce((sum, l) => sum + (l.fundingSource === source && l.amountCents !== null ? l.amountCents : 0), 0);
