// Grant writer Phase 4 Task 14 (spec §12.4): the reconciliation report of a budget against the narrative. A line is explained when a link
// names a sentence the section's current text still has; grant_budget_confirm counts links the same way and refuses an unexplained line
// without a note. A money amount in any sentence must equal a line or one of the budget's totals. Pure.
import type { SectionBody } from "../draft/body";
import { readNumbers } from "../draft/numbers";
import { type BudgetCategory, type BudgetLine, type FundingSource, type TotalsRow, totalsOf } from "./lines";

export type BudgetLink = { lineId: number; sectionId: number; sentenceId: number };
// what the sentence check (draft/check.ts) knows of the proposal's current budget
export type BudgetCheck = { budgetLines: { id: number; amountCents: number | null }[]; budgetTotals: number[] };
type LineRow = { id: number; period: number; category: string; funding_source: string; amount_cents: number | null };

// every total the narrative may state: each row, and the rows summed over any of period, category and funding source (the whole budget too)
function sumsOf(rows: TotalsRow[]): Set<number> {
  const sums = new Set<number>();
  for (let mask = 0; mask < 8; mask++) {
    const groups = new Map<string, number>();
    for (const r of rows) {
      const key = `${mask & 1 ? r.period : ""}|${mask & 2 ? r.category : ""}|${mask & 4 ? r.fundingSource : ""}`;
      groups.set(key, (groups.get(key) ?? 0) + r.amountCents);
    }
    for (const sum of groups.values()) sums.add(sum);
  }
  return sums;
}

/** Lines no narrative sentence explains, amounts in the narrative that equal no line or total (read as the sentence check reads them), and the totals. */
export function reconcile(lines: BudgetLine[], links: BudgetLink[], sections: { id: number; body: SectionBody }[]): {
  unlinkedLines: number[];
  untracedAmounts: { sectionId: number; sentenceId: number; amountCents: number }[];
  totals: TotalsRow[];
} {
  const held = new Map(sections.map((s) => [s.id, new Set(s.body.paragraphs.flatMap((p) => p.sentences.map((x) => x.id)))]));
  const linked = new Set(links.filter((k) => held.get(k.sectionId)?.has(k.sentenceId)).map((k) => k.lineId));
  const totals = totalsOf(lines);
  const known = new Set([...lines.flatMap((l) => l.amountCents ?? []), ...sumsOf(totals)]);
  const untracedAmounts = sections.flatMap((s) => s.body.paragraphs.flatMap((p) => p.sentences.flatMap((x) =>
    readNumbers(x.text, [], false).nums.flatMap((n) =>
      n.type === "amount" && typeof n.value === "number" && !known.has(n.value) ? [{ sectionId: s.id, sentenceId: x.id, amountCents: n.value }] : []))));
  return { unlinkedLines: lines.filter((l) => !linked.has(l.id)).map((l) => l.id), untracedAmounts, totals };
}

/**
 * Ruling T14-a: the sentence check's view of the proposal's current budget, from its lines as grant_budget_lines holds them. Every line is
 * a known cite (one with no amount yet too, so it still backs a fact sentence); an amount traces to a line it cites or, citing any line,
 * to any total the narrative may state (spec §10.3 rule 3).
 */
export function budgetCheckOf(rows: LineRow[]): BudgetCheck {
  const totals = totalsOf(rows.map((r) => ({ period: r.period, category: r.category as BudgetCategory, fundingSource: r.funding_source as FundingSource, amountCents: r.amount_cents })));
  return { budgetLines: rows.map((r) => ({ id: r.id, amountCents: r.amount_cents })), budgetTotals: [...sumsOf(totals)] };
}
