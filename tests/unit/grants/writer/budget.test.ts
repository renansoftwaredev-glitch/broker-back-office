// Grant writer Phase 4 Task 14 (spec §5.3, §12): the budget's arithmetic, checks and reconciliation. The amounts, totals and confirmation
// outcomes run on the $budget$ case table of supabase/tests/grants_p4_budget.test.sql, which runs the same cases through the generated
// column, the totals view and grant_budget_confirm.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ProfileItemView, WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { type BudgetFinding, checkBudget } from "@/lib/grants/writer/budget/check";
import { type BudgetLine, lineAmountCents, type TotalsRow, totalsOf } from "@/lib/grants/writer/budget/lines";
import { budgetCheckOf, reconcile } from "@/lib/grants/writer/budget/reconcile";
import type { SectionBody } from "@/lib/grants/writer/draft/body";

type CaseLine = Omit<BudgetLine, "id" | "amountCents" | "basisRefKey" | "indirectBaseCategories" | "indirectRateBp"> &
  Partial<Pick<BudgetLine, "basisRefKey" | "indirectBaseCategories" | "indirectRateBp">>;
type Table = {
  amounts: { name: string; quantityHundredths: number; unitCostCents: number; amountCents: number }[];
  range: { floorCents: number; ceilingCents: number };
  budgets: { name: string; range: boolean; periods: number; lines: CaseLine[]; totals: TotalsRow[]; confirm: "ok" | "GR107" | "GR108" }[];
};
const parts = readFileSync("supabase/tests/grants_p4_budget.test.sql", "utf8").split("$budget$");
if (parts.length !== 3) throw new Error("grants_p4_budget.test.sql holds one literal tagged budget");
const table = JSON.parse(parts[1]!) as Table;

let nextId = 1;
const line = (l: Partial<BudgetLine> & Pick<BudgetLine, "category">): BudgetLine => {
  const q = l.quantityHundredths ?? null;
  const u = l.unitCostCents ?? null;
  return {
    id: nextId++, period: 1, fundingSource: "request", basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null,
    quantityHundredths: q, unitCostCents: u, amountCents: q === null || u === null ? null : lineAmountCents(q, u), ...l,
  };
};
const noRules = { floorCents: null, ceilingCents: null, costSharing: null, rules: [] as ProfileItemView[] };
const cs = JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/cost-share-indirect.json", "utf8")) as WriterInputV1;
const rule = (id: number) => cs.packet.requirements.budgetRules.find((r) => r.id === id)!; // -4407 cost share 25%, -4420 indirect at most 10%
const kinds = (f: BudgetFinding[]) => f.map((x) => x.kind);

describe("lineAmountCents", () => {
  it("is (quantity_hundredths * unit_cost_cents + 50) / 100, half up", () => {
    expect(lineAmountCents(250, 1999)).toBe(4998);
    expect(lineAmountCents(25, 8_000_000)).toBe(2_000_000);
  });

  it.each(table.amounts)("$name", (a) => {
    expect(lineAmountCents(a.quantityHundredths, a.unitCostCents)).toBe(a.amountCents);
  });

  it("refuses negatives, fractions and numbers past the column's limits", () => {
    for (const [q, u] of [[-1, 100], [100, -1], [2.5, 100], [100, 0.5], [Number.NaN, 1], [100_000_001, 1], [1, 1_000_000_001]])
      expect(() => lineAmountCents(q!, u!), `${q} × ${u}`).toThrow(RangeError);
  });
});

describe("the budget cases", () => {
  it.each(table.budgets)("$name", (c) => {
    const lines = c.lines.map((l) => line(l));
    expect(totalsOf(lines)).toEqual(c.totals);
    const range = c.range ? table.range : { floorCents: null, ceilingCents: null };
    const found = checkBudget(lines, { ...noRules, ...range });
    const confirm = found.some((f) => f.kind === "missing_amount" || f.kind === "missing_basis") ? "GR107"
      : found.some((f) => f.kind === "outside_range") ? "GR108" : "ok";
    expect(confirm).toBe(c.confirm);
    for (const f of found.filter((x) => ["missing_amount", "missing_basis", "outside_range"].includes(x.kind))) expect(f.severity).toBe("critical");
  });
});

describe("checkBudget", () => {
  it("names the line with no amount and the line for the client to provide", () => {
    const a = line({ category: "equipment", basisKind: "client_to_provide" });
    const b = line({ category: "travel", quantityHundredths: 100, unitCostCents: 100, basisKind: "client_to_provide" });
    expect(checkBudget([a, b], noRules)).toEqual([
      { kind: "missing_amount", lineId: a.id, severity: "critical", quoteRefKey: null },
      { kind: "missing_basis", lineId: a.id, severity: "critical", quoteRefKey: null },
      { kind: "missing_basis", lineId: b.id, severity: "critical", quoteRefKey: null },
    ]);
  });

  it("checks the request against the floor and the ceiling each where stated, and not at all when neither is", () => {
    const big = [line({ category: "equipment", quantityHundredths: 100, unitCostCents: 60_000_000 })];
    expect(kinds(checkBudget(big, { ...noRules, ceilingCents: 50_000_000 }))).toEqual(["outside_range"]);
    expect(kinds(checkBudget(big, { ...noRules, floorCents: 70_000_000 }))).toEqual(["outside_range"]);
    expect(kinds(checkBudget(big, noRules))).toEqual([]);
    const share = [...big, line({ category: "personnel", quantityHundredths: 100, unitCostCents: 60_000_000, fundingSource: "cost_share" })];
    expect(kinds(checkBudget(share, { ...noRules, ceilingCents: 60_000_000 }))).toEqual([]); // cost share is not part of the request
  });

  it("gives cost_share_short when a required cost share is below the rule's share, with the rule's quote", () => {
    const lines = [line({ category: "equipment", quantityHundredths: 100, unitCostCents: 30_000_000 }),
      line({ category: "personnel", quantityHundredths: 100, unitCostCents: 5_000_000, fundingSource: "cost_share" })];
    // 50,000 of 350,000 is under 25 percent
    expect(checkBudget(lines, { ...noRules, costSharing: true, rules: [rule(-4407)] }))
      .toEqual([{ kind: "cost_share_short", lineId: null, severity: "major", quoteRefKey: "item:-4407" }]);
    // 100,000 of 400,000 is 25 percent
    const enough = [lines[0]!, line({ category: "personnel", quantityHundredths: 100, unitCostCents: 10_000_000, fundingSource: "cost_share" })];
    expect(checkBudget(enough, { ...noRules, costSharing: true, rules: [rule(-4407)] })).toEqual([]);
  });

  it("gives cost_share_short for a grant that requires cost share and a budget with none", () => {
    const lines = [line({ category: "equipment", quantityHundredths: 100, unitCostCents: 30_000_000 })];
    expect(checkBudget(lines, { ...noRules, costSharing: true })).toEqual([{ kind: "cost_share_short", lineId: null, severity: "major", quoteRefKey: null }]);
    expect(checkBudget(lines, { ...noRules, costSharing: false })).toEqual([]);
  });

  it("gives indirect_unsourced for an indirect line whose rate has no source, and still asks for its amount", () => {
    const priced = line({ category: "indirect", quantityHundredths: 100, unitCostCents: 2_000_000, indirectBaseCategories: ["personnel"] });
    const open = line({ category: "indirect", indirectBaseCategories: ["personnel"], indirectRateBp: 800 });
    expect(checkBudget([priced, open], noRules)).toEqual([
      { kind: "indirect_unsourced", lineId: priced.id, severity: "human_judgement", quoteRefKey: null },
      { kind: "missing_amount", lineId: open.id, severity: "critical", quoteRefKey: null },
      { kind: "indirect_unsourced", lineId: open.id, severity: "human_judgement", quoteRefKey: null },
    ]);
    const sourced = line({ category: "indirect", quantityHundredths: 100, unitCostCents: 2_000_000, basisKind: "fact", basisRefKey: "fact:-4106", indirectRateBp: 800,
      indirectBaseCategories: ["personnel"] });
    expect(checkBudget([sourced], noRules)).toEqual([]);
    // review M5 (spec §12.2): an indirect line needs its base categories as well as a sourced rate
    for (const base of [null, []]) {
      const baseless = { ...sourced, indirectBaseCategories: base };
      expect(checkBudget([baseless], noRules)).toEqual([{ kind: "indirect_unsourced", lineId: sourced.id, severity: "human_judgement", quoteRefKey: null }]);
    }
  });

  it("compares a rate or cap a budget rule states with a number, and shows the rule", () => {
    const over = line({ category: "indirect", quantityHundredths: 100, unitCostCents: 3_000_000, basisKind: "quote", basisRefKey: "item:-4420", indirectRateBp: 1200, indirectBaseCategories: ["personnel"] });
    const at = line({ category: "indirect", quantityHundredths: 100, unitCostCents: 2_500_000, basisKind: "quote", basisRefKey: "item:-4420", indirectRateBp: 1000, indirectBaseCategories: ["personnel"] });
    expect(checkBudget([over, at], { ...noRules, rules: [rule(-4420)] }))
      .toEqual([{ kind: "rate_over_rule", lineId: over.id, severity: "major", quoteRefKey: "item:-4420" }]);
    const cap = { ...rule(-4420), id: -9, value: { kind: "cap", amount_cents: 30_500_000, pct: null } };
    const total = [line({ category: "equipment", quantityHundredths: 100, unitCostCents: 31_000_000 })];
    expect(checkBudget(total, { ...noRules, rules: [cap] })).toEqual([{ kind: "rate_over_rule", lineId: null, severity: "major", quoteRefKey: "item:-9" }]);
    expect(checkBudget([line({ category: "equipment", quantityHundredths: 100, unitCostCents: 30_500_000 })], { ...noRules, rules: [cap] })).toEqual([]);
  });

  it("leaves a rule it cannot compare to a person, with its quote: an unallowable cost, an unknown kind, a rule with no number", () => {
    const say = (kind: string, pct: number | null = null) => ({ ...rule(-4420), id: -10 - kind.length, value: { kind, amount_cents: null, pct } });
    const found = checkBudget([line({ category: "supplies", quantityHundredths: 100, unitCostCents: 100 })],
      { ...noRules, rules: [say("unallowable"), say("matching_letters"), say("cap")] });
    expect(found).toEqual([
      { kind: "rule_named_category", lineId: null, severity: "human_judgement", quoteRefKey: `item:${say("unallowable").id}` },
      { kind: "rule_named_category", lineId: null, severity: "human_judgement", quoteRefKey: `item:${say("matching_letters").id}` },
      { kind: "rule_named_category", lineId: null, severity: "human_judgement", quoteRefKey: `item:${say("cap").id}` },
    ]);
  });

  it("reads only the funder's published budget rules, never an analysis of them", () => {
    const analysis = { ...rule(-4420), claim_type: "reasonable_analysis", value: null } as unknown as ProfileItemView;
    expect(checkBudget([line({ category: "supplies", quantityHundredths: 100, unitCostCents: 100 })], { ...noRules, rules: [analysis] })).toEqual([]);
  });
});

describe("reconcile", () => {
  const staff = line({ category: "personnel", quantityHundredths: 100, unitCostCents: 5_000_000 });
  const travel = line({ category: "travel", quantityHundredths: 100, unitCostCents: 2_500_000, period: 2 });
  const body: SectionBody = { paragraphs: [{ sentences: [
    { id: 1, text: "We request $50,000 for outreach staff.", kind: "fact", cites: [`budget:${staff.id}`] },
    { id: 2, text: "Travel to the six counties costs $45,000.", kind: "plan", cites: [] },
    { id: 3, text: "The total request is $75,000.", kind: "fact", cites: [`budget:${staff.id}`] },
    { id: 4, text: "Year 2 asks for $25,000 in all.", kind: "plan", cites: [] },
  ] }] };

  it("finds a line no narrative sentence explains and a \"$45,000\" that matches no line or total", () => {
    const r = reconcile([staff, travel], [{ lineId: staff.id, sectionId: 7, sentenceId: 1 }], [{ id: 7, body }]);
    expect(r.unlinkedLines).toEqual([travel.id]);
    expect(r.untracedAmounts).toEqual([{ sectionId: 7, sentenceId: 2, amountCents: 4_500_000 }]);
    expect(r.totals).toEqual(totalsOf([staff, travel]));
  });

  it("counts a link only to a sentence the section's current text still has", () => {
    const r = reconcile([staff], [{ lineId: staff.id, sectionId: 7, sentenceId: 9 }, { lineId: staff.id, sectionId: 8, sentenceId: 1 }], [{ id: 7, body }]);
    expect(r.unlinkedLines).toEqual([staff.id]);
  });
});

describe("budgetCheckOf (ruling T14-a)", () => {
  it("gives the sentence check every line of the current budget, one with no amount yet included, and every total the narrative may state", () => {
    const rows = [
      { id: 71, period: 1, category: "personnel", funding_source: "request", amount_cents: 5_000_000 },
      { id: 72, period: 2, category: "travel", funding_source: "request", amount_cents: 2_500_000 },
      { id: 73, period: 2, category: "equipment", funding_source: "request", amount_cents: null },
      { id: 74, period: 2, category: "travel", funding_source: "cost_share", amount_cents: 1_000_000 },
    ];
    const check = budgetCheckOf(rows);
    expect(check.budgetLines).toEqual([{ id: 71, amountCents: 5_000_000 }, { id: 72, amountCents: 2_500_000 }, { id: 73, amountCents: null }, { id: 74, amountCents: 1_000_000 }]);
    // each row, each period, each category, each funding source, and the whole budget
    expect([...check.budgetTotals].sort((a, b) => a - b)).toEqual([1_000_000, 2_500_000, 3_500_000, 5_000_000, 7_500_000, 8_500_000]);
    expect(budgetCheckOf([])).toEqual({ budgetLines: [], budgetTotals: [] });
  });
});
