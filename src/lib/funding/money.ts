// The client fee and the lender's commission (Funding Task 26; spec §9.1, §9.2). Money is integer cents, rates are basis points (1000 =
// 10%), dates are "YYYY-MM-DD". The database computes and enforces every figure (supabase/migrations/*_funding_money.sql); these say
// the same rules for the screens. Pure: client pages may import it.
import { usd } from "@/lib/proposals/figure";
import { addDays } from "@/lib/time";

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

// The stage at which a funding deal is marked funded (Task 27): Closing; the personal funding pipeline has no Closing stage, so its last
// open stage before Funded.
export const MARK_FUNDED_STAGES: Record<string, string> = { business_funding: "closing", personal_funding: "decisions_in" };

// The words of Mark funded and the deal's Money section (Task 27). Every one passes claimProblems (tests/unit/actions/money.test.ts).
export const MONEY_WORDS = {
  section: "Money",
  markFunded: "Mark funded",
  mark: "Mark this deal funded",
  markHint: "Check the figures against the lender's funding confirmation: they cannot be changed once the deal is marked funded.",
  waitAccepted: "Mark funded opens once the client has chosen an offer and the submission is marked accepted.",
  lender: "Lender",
  chooseLender: "Choose the lender",
  fundedOn: "Funded on",
  funded: "Funded amount",
  net: "Net disbursed",
  netHint: "What the lender paid out to the client. The client fee is figured on this amount.",
  marked: "Marked funded.",
  already: "Already marked funded.",
  feeMade: "A fee line was made, to invoice.",
  commissionMade: "The expected commission is on file.",
  commissionNotStated: "The lender's agreement does not state this commission, so none is expected.",
  notStated: "not stated",
  // the fee line
  fee: "Client fee",
  rate: "Fee rate",
  base: "Base (net disbursed)",
  amountFee: "Fee",
  status: "Status",
  invoiceRef: "Invoice reference",
  invoicedOn: "Invoiced on",
  paid: "Paid",
  paidOn: "Paid on",
  paidAmount: "Amount paid",
  invoiceTool: "Until payments are built in, make the invoice in your current invoicing tool and type its reference here.",
  editFee: "Change the fee line",
  rateInput: "Fee rate (percent)",
  saveFee: "Save the fee line",
  feeSaved: "Fee line saved.",
  // the commission
  commission: "Lender commission",
  expected: "Expected",
  due: "Due",
  payout: "Payout",
  received: "Received",
  variance: "Variance",
  clawbackEnds: "Clawback window ends",
  clawedBack: "Clawed back",
  returned: "Returned after repayment",
  recordPayout: "Record the payout",
  amountReceived: "Amount received",
  receivedOn: "Received on",
  savePayout: "Save the payout",
  payoutSaved: "Payout recorded.",
  recordClawback: "Record a clawback",
  clawbackButton: "Record the clawback",
  clawbackConfirm: "Record this clawback? It lowers the commission income on record.",
  clawbackSaved: "Clawback recorded.",
  recordReturned: "Record a return after repayment",
  returnedButton: "Record the return",
  returnedConfirm: "Record this return? It adds back to the commission income on record.",
  returnedSaved: "Return recorded.",
  amount: "Amount",
  on: "Date",
  reason: "Reason",
  confirm: "Yes, record it",
  cancel: "Cancel",
} as const;

export const FEE_STATUSES = ["to_invoice", "invoiced", "paid", "void"] as const;
export const FEE_STATUS_WORDS: Record<(typeof FEE_STATUSES)[number], string> = { to_invoice: "To invoice", invoiced: "Invoiced", paid: "Paid", void: "Void" };

// "$1,450 less than expected"; "not stated" when either figure is not on file.
export function varianceWords(expected: number | null, received: number | null): string {
  const variance = commissionVariance(expected, received);
  if (variance === null) return MONEY_WORDS.notStated;
  if (variance === 0) return "As expected";
  return `${usd(Math.abs(variance))} ${variance > 0 ? "more" : "less"} than expected`;
}

// The payout in words. Late counts from the day after late_on (payoutState).
export function payoutWords(c: Parameters<typeof payoutState>[0], today: string): string {
  const state = payoutState(c, today);
  if (state === "received") return `Received ${c.received_on}`;
  if (state === "late") return `Late since ${addDays(c.late_on!, 1)}`;
  return { not_stated: "Not stated", not_due: "Not due yet", due: "Due" }[state];
}

// What Mark funded did, in words: "exists" means the deal was already marked with these figures.
export function markFundedWords(s: MarkFundedSummary): string {
  if (s.fee === "exists" || s.commission === "exists") return MONEY_WORDS.already;
  const fee = s.fee === "created" ? MONEY_WORDS.feeMade : NO_FEE_TEXT[s.fee];
  return `${MONEY_WORDS.marked} ${fee} ${s.commission === "created" ? MONEY_WORDS.commissionMade : MONEY_WORDS.commissionNotStated}`;
}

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
