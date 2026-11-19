// Grant writer Phase 4 Task 21 (spec §12, §15.1): the budget file's blocks: the lines in a table of fixed columns (seven, well under the
// PDF's column cap), the totals per period and for the whole budget, and each line's justification. Amounts are the stored integer cents;
// the totals are totalsOf, the twin of the grant_budget_totals view. Pure.
import { formatMoney } from "@/lib/money";
import { CATEGORY_LABELS, sourceTotal } from "../budget/lines";
import type { DocBlock } from "./docx";
import type { ExportRows } from "./manifest";

const COLUMNS = ["Period", "Category", "Description", "Quantity", "Unit cost", "Amount", "Paid by"];
const PAID_BY = { request: "Grant request", cost_share: "Cost share" } as const;
const money = (cents: number | null) => (cents === null ? "Not entered" : formatMoney(cents));

export function budgetBlocks(rows: ExportRows): DocBlock[] {
  const lines = rows.budget?.lines ?? [];
  const periods = [...new Set(lines.map((l) => l.period))].sort((a, b) => a - b);
  const totals = (of: typeof lines) => {
    const [request, share] = [sourceTotal(of, "request"), sourceTotal(of, "cost_share")];
    return [formatMoney(request), formatMoney(share), formatMoney(request + share)];
  };
  return [
    { kind: "heading", level: 1, text: "Budget" },
    {
      kind: "table",
      header: COLUMNS,
      rows: lines.map((l) => [
        String(l.period),
        CATEGORY_LABELS[l.category],
        l.description,
        l.quantityHundredths === null ? "Not entered" : `${(l.quantityHundredths / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}${l.quantityUnit ? ` ${l.quantityUnit}` : ""}`,
        money(l.unitCostCents),
        money(l.amountCents),
        PAID_BY[l.fundingSource],
      ]),
    },
    { kind: "heading", level: 2, text: "Totals" },
    {
      kind: "table",
      header: ["Period", "Requested", "Cost share", "Total"],
      rows: [...periods.map((n) => [String(n), ...totals(lines.filter((l) => l.period === n))]), ["All periods", ...totals(lines)]],
    },
    { kind: "heading", level: 2, text: "Budget justification" },
    ...lines.map((l): DocBlock => ({ kind: "paragraph", text: `${l.description}: ${l.justification ?? "No justification written."}` })),
  ];
}
