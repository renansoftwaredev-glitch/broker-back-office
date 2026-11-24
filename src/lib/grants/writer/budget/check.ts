// Grant writer Phase 4 Task 14 (spec §12.2, §12.3): the budget's checks. Code does the arithmetic and compares what a funder's budget rule
// states with a number; what it cannot decide (a cost a rule names as unallowable, a rule kind it does not know, a rule with no number) goes
// to a person with the rule's quote, never decided here. missing_amount, missing_basis and outside_range are what grant_budget_confirm
// refuses (GR107, GR108, on the budget case table of supabase/tests/grants_p4_budget.test.sql); the other findings do not block confirmation. Pure.
import type { ProfileItemView, WriterPacketV1 } from "../contract/packet-v1";
import { type BudgetLine, sourceTotal } from "./lines";

export type BudgetFinding = {
  kind: "missing_amount" | "missing_basis" | "outside_range" | "cost_share_short" | "rule_named_category" | "rate_over_rule" | "indirect_unsourced";
  lineId: number | null; // null for the budget as a whole
  severity: "critical" | "major" | "human_judgement";
  quoteRefKey: string | null; // the budget rule whose quote the page shows
};
type BudgetRule = WriterPacketV1["requirements"]["budgetRules"][number];

// the funder's own budget rules (an analysis item may carry the same part, never the official label)
const isBudgetRule = (r: ProfileItemView): r is BudgetRule => r.part === "budget_rule" && r.claim_type === "official_requirement";
const bp = (pct: number) => Math.round(pct * 100); // a rule's percent in basis points

/** Spec §12.3: every finding on the lines, in line order, then on the budget as a whole, then per rule in the input's order. */
export function checkBudget(lines: BudgetLine[], ctx: { floorCents: number | null; ceilingCents: number | null; costSharing: boolean | null; rules: ProfileItemView[] }): BudgetFinding[] {
  const out: BudgetFinding[] = [];
  const add = (kind: BudgetFinding["kind"], lineId: number | null, severity: BudgetFinding["severity"], rule: BudgetRule | null = null) =>
    out.push({ kind, lineId, severity, quoteRefKey: rule === null ? null : `item:${rule.id}` });
  const rules = ctx.rules.filter(isBudgetRule);

  for (const l of lines) {
    if (l.amountCents === null) add("missing_amount", l.id, "critical");
    if (l.basisKind === "client_to_provide") add("missing_basis", l.id, "critical");
    if (l.category !== "indirect") continue;
    // spec §12.2: the rate comes from a funder's budget rule (quote) or the client's negotiated rate (fact), none is ever assumed, and
    // the line names its base categories (review M5)
    if ((l.basisKind !== "fact" && l.basisKind !== "quote") || l.indirectRateBp === null || !l.indirectBaseCategories?.length)
      add("indirect_unsourced", l.id, "human_judgement");
    for (const r of rules)
      if (r.value?.kind === "indirect_rate" && r.value.pct !== null && l.indirectRateBp !== null && l.indirectRateBp > bp(r.value.pct)) add("rate_over_rule", l.id, "major", r);
  }

  const request = sourceTotal(lines, "request");
  const share = sourceTotal(lines, "cost_share");
  if ((ctx.floorCents !== null && request < ctx.floorCents) || (ctx.ceilingCents !== null && request > ctx.ceilingCents)) add("outside_range", null, "critical");

  let shareStated = false;
  for (const r of rules) {
    if (r.value === null) continue; // the research stored no typed value: nothing to check it against
    const { kind, amount_cents: amount, pct } = r.value;
    if ((kind === "cap" || kind === "fixed_amount") && amount !== null) {
      if (kind === "cap" ? request > amount : request !== amount) add("rate_over_rule", null, "major", r);
    } else if (kind === "cost_share" && (amount !== null || pct !== null)) {
      shareStated = true;
      // a share is read as a share of the whole project (request plus cost share): the stricter reading, so a rule meant as a share of the
      // request is never passed by mistake; a grant professional reads the quote
      const short = amount !== null ? share < amount : BigInt(share) * BigInt(10_000) < BigInt(bp(pct!)) * BigInt(request + share);
      if (short) add("cost_share_short", null, "major", r);
    } else if (!(kind === "indirect_rate" && pct !== null)) {
      add("rule_named_category", null, "human_judgement", r);
    }
  }
  // the grant requires cost share but no rule states how much: a budget with none falls short
  if (ctx.costSharing === true && !shareStated && share === 0) add("cost_share_short", null, "major");
  return out;
}
