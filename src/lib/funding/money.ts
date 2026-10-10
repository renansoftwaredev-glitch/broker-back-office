// The client fee and the lender's commission (Funding Task 26; spec §9.1, §9.2). Money is integer cents, rates are basis points (1000 =
// 10%), dates are "YYYY-MM-DD". The database computes and enforces every figure (supabase/migrations/*_funding_money.sql); these say
// the same rules for the screens. Pure: client pages may import it.

// Half up to the cent: deal_fees.amount_cents is generated with the same expression, and deal_mark_funded rounds a commission so too.
export const feeCents = (baseCents: number, rateBp: number): number => Math.floor((baseCents * rateBp + 5000) / 10000);

export type NoFeeReason = "never_submitted" | "sba" | "card_product" | "lender_bars_fee";

// Why a funded deal gets no fee line, in this order, or null when it gets one. lenderBarsFee null is "not stated", which does not bar it.
export function noFeeReason(d: { submitted: boolean; sba: boolean; card: boolean; lenderBarsFee: boolean | null }): NoFeeReason | null {
  if (!d.submitted) return "never_submitted";
  if (d.sba) return "sba";
  if (d.card) return "card_product";
  if (d.lenderBarsFee === true) return "lender_bars_fee";
  return null;
}

// What deal_mark_funded returns: "created" when this call made the row; "exists" when the deal was already marked with the same lender
// and figures (a double click, a second tab, or a deal moved off Funded and marked again); otherwise why there is no fee line, or that
// the agreement does not state the commission.
export type MarkFundedSummary = { fee: "created" | "exists" | NoFeeReason; commission: "created" | "exists" | "not_stated" };

export const NO_FEE_TEXT: Record<NoFeeReason, string> = {
  never_submitted: "No fee line: the deal was never submitted to a lender.",
  sba: "No fee line: SBA deals carry no automatic fee.",
  card_product: "No fee line: card products carry no automatic fee until the fee basis is set.",
  lender_bars_fee: "No fee line: the lender's agreement bars an extra client fee.",
};

// Received minus expected (negative: short paid); null when either is not on file.
export const commissionVariance = (expected: number | null, received: number | null): number | null =>
  expected === null || received === null ? null : received - expected;

// Where a payout stands on `today` (the client's local date). Late is after late_on, the due date plus PAYOUT_LATE_BUSINESS_DAYS
// (src/lib/funding/thresholds.ts). An unstated amount or payout timing is "not_stated", never due or late.
export function payoutState(
  c: { expected_cents: number | null; due_on: string | null; late_on: string | null; received_on: string | null },
  today: string,
): "not_stated" | "not_due" | "due" | "late" | "received" {
  if (c.received_on !== null) return "received";
  if (c.expected_cents === null || c.due_on === null) return "not_stated";
  if (c.late_on !== null && today > c.late_on) return "late";
  return today >= c.due_on ? "due" : "not_due";
}
