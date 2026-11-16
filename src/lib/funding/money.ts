// The client fee and the lender's commission (Funding Task 26; spec §9.1, §9.2). Money is integer cents, rates are basis points (1000 =
// 10%), dates are "YYYY-MM-DD". The database computes and enforces every figure (supabase/migrations/*_funding_money.sql); these say
// the same rules for the screens. Pure: client pages may import it.
import { dollarsText } from "@/lib/money";
import { usd } from "@/lib/proposals/figure";
import { addDays } from "@/lib/time";
import { dayWords } from "./lenders";

// Half up to the cent: deal_fees.amount_cents is generated with the same expression, and deal_mark_funded rounds a commission so too.
export const feeCents = (baseCents: number, rateBp: number): number => Math.floor((baseCents * rateBp + 5000) / 10000);

// no_fee_agreed (FX-0): no fee consent in force names a fee, so none is charged (deal_mark_funded decides it, never this function).
export type NoFeeReason = "never_submitted" | "sba" | "card_product" | "lender_bars_fee" | "no_fee_agreed";

// Why a funded deal gets no fee line, in this order, or null when it gets one. lenderBarsFee null is "not stated", which does not bar it.
export function noFeeReason(d: { submitted: boolean; sba: boolean; card: boolean; lenderBarsFee: boolean | null }): Exclude<NoFeeReason, "no_fee_agreed"> | null {
  if (!d.submitted) return "never_submitted";
  if (d.sba) return "sba";
  if (d.card) return "card_product";
  if (d.lenderBarsFee === true) return "lender_bars_fee";
  return null;
}

// What deal_mark_funded returns: "created" when this call made the row; "exists" when the deal was already marked with the same lender
// and figures (a double click, a second tab, or a deal moved off Funded and marked again); otherwise why there is no fee line, or that
// the agreement does not state the commission. Commission "off": the client's plan has no lender hub, so no lender or commission is kept
// (ruling PL16: Mark funded itself is core on the funding pack).
export type MarkFundedSummary = { fee: "created" | "exists" | NoFeeReason; commission: "created" | "exists" | "not_stated" | "off" };

export const NO_FEE_TEXT: Record<NoFeeReason, string> = {
  never_submitted: "No fee line: the deal was never submitted to a lender.",
  sba: "No fee line: SBA deals carry no automatic fee.",
  card_product: "No fee line: card products carry no automatic fee until the fee basis is set.",
  lender_bars_fee: "No fee line: the lender's agreement bars an extra client fee.",
  no_fee_agreed: "No fee line: no fee consent from the client names a fee, so none is charged.",
};

// FX-0 (C397): the fee a line is, as the client agreed it: "3% of the net disbursed", or "$1,500, an amount".
export const feeTermsWords = (f: { rate_bp: number | null; basis: string; fixed_cents: number | null }): string =>
  f.rate_bp === null ? `${usd(f.fixed_cents ?? 0)}, an amount` : `${feePercent(f.rate_bp)}% of ${f.basis === "funded_amount" ? "the amount funded" : "the net disbursed"}`;

// The stage at which a funding deal is marked funded (Task 27): Closing; the personal funding pipeline has no Closing stage, so its last
// open stage before Funded.
export const MARK_FUNDED_STAGES: Record<string, string> = { business_funding: "closing", personal_funding: "decisions_in" };

// Whether the deal page offers Mark funded, and with which lenders (Task 27, fix round 1 M2, M3): only on an open funding deal at its
// marking stage. The lenders of its accepted submissions (a funded one counts too, as deal_mark_funded counts it: a deal moved off Funded
// and marked again), the newest preselected; none accepted among its submissions: wait for the client's choice (FR46b, FR47); never
// submitted (a direct deal): every lender that is not offboarded. `prefill` (Task QF-2, QA-1 F5): the funded and net amounts of the offer
// the client chose (the preselected lender's first), as the form's fields take them; none chosen, none prefilled.
type ChosenOffer = { amount_cents: number | null; net_disbursed_cents: number | null; client_choice: string | null };
export function markFundedState(d: {
  pipelineKey: string;
  stageKey: string | null;
  status: string;
  submissions: { lender_id: number; status: string; offers?: ChosenOffer[] }[]; // newest first
  lenders: { id: number; name: string; status: string }[];
}): { state: "form" | "waiting" | "hidden"; lenders: { id: number; name: string }[]; preselected: number | null; prefill: { funded: string; net: string } | null } {
  const chosen = d.submissions.filter((s) => s.status === "accepted" || s.status === "funded");
  const lenders = (chosen.length > 0 ? d.lenders.filter((l) => chosen.some((s) => s.lender_id === l.id)) : d.lenders.filter((l) => l.status !== "offboarded")).map(
    ({ id, name }) => ({ id, name }),
  );
  const state =
    d.status !== "open" || !Object.hasOwn(MARK_FUNDED_STAGES, d.pipelineKey) || d.stageKey !== MARK_FUNDED_STAGES[d.pipelineKey]
      ? "hidden"
      : d.submissions.length > 0 && chosen.length === 0
        ? "waiting"
        : "form";
  const preselected = chosen[0]?.lender_id ?? null;
  const offer = [...d.submissions]
    .sort((a, b) => Number(b.lender_id === preselected) - Number(a.lender_id === preselected))
    .flatMap((s) => s.offers ?? [])
    .find((o) => o.client_choice === "accepted");
  const prefill = offer?.amount_cents ? { funded: dollarsText(offer.amount_cents), net: dollarsText(offer.net_disbursed_cents) } : null;
  return { state, lenders, preselected, prefill };
}

// The words of Mark funded and the deal's Money section (Task 27). Every one passes claimProblems (tests/unit/actions/money.test.ts).
export const MONEY_WORDS = {
  section: "Money",
  markFunded: "Mark funded",
  mark: "Mark this deal funded",
  markHint: "Check the figures against the lender's funding confirmation: they cannot be changed once the deal is marked funded.",
  // Task QF-2 (QA-1 F5): said first in the Mark funded panel, which holds the confirmation's upload
  confirmation: "Funding confirmation",
  confirmNeeded: "Mark funded needs the lender's funding confirmation first. Upload it here: it is kept in this deal's vault.",
  confirmOnFile: "On file:",
  waitAccepted: "Mark funded opens once the client has chosen an offer and the submission is marked accepted.",
  lender: "Lender",
  chooseLender: "Choose the lender",
  fundedOn: "Funded on",
  funded: "Funded amount",
  // F2-1 fix round 1 (EN873): the offer form's name and hint for the net (EN868), so one name means one thing; fix round 2 (EN876): neutral
  // words, as personal funding uses the same forms
  net: "Cash received (net)",
  netHint: "What lands in the bank account, after the lender's fees and any payoff.",
  marked: "Marked funded.",
  already: "Already marked funded.",
  feeMade: "A fee line was made, to invoice.",
  commissionMade: "The expected commission is on file.",
  commissionNotStated: "The lender's agreement does not state this commission, so none is expected.",
  notStated: "not stated",
  // the fee line
  fee: "Client fee",
  // FX-0: the fee the client's consent names (feeTermsWords), and the base a percent of it is figured on
  terms: "Agreed fee",
  base: "Base (net disbursed)",
  baseFunded: "Base (amount funded)",
  amountFee: "Fee",
  status: "Status",
  invoiceRef: "Invoice reference",
  invoicedOn: "Invoiced on",
  paid: "Paid",
  paidOn: "Paid on",
  paidAmount: "Amount paid",
  // Task 34a (ghl-gaps #2): the fee line becomes an invoice here
  invoiceTool: "Invoice this fee makes a draft invoice for the deal's contact. Send it from Invoices on this page; its payment marks the fee paid.",
  invoiceFee: "Invoice this fee",
  feeInvoiced: "A draft invoice was made for this fee. Send it from Invoices on this page.",
  editFee: "Change the fee line",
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
  amountReceived: "Total received so far",
  amountReceivedHint: "The whole amount the lender has paid on this commission, not only this payment.",
  receivedOn: "Received on",
  savePayout: "Save the payout",
  payoutSaved: "Payout recorded.",
  recordClawback: "Record a clawback",
  clawbackButton: "Record the clawback",
  clawbackConfirm: "Record this clawback? It lowers the commission income on record.",
  clawbackSaved: "Clawback recorded.",
  recordReturned: "Record money returned",
  returnedButton: "Record the return",
  returnedConfirm: "Record this return? It adds back to the commission income on record.",
  returnedSaved: "Return recorded.",
  amount: "Amount",
  on: "Date",
  reason: "Reason",
  confirm: "Yes, record it",
  cancel: "Cancel",
  events: "Clawbacks and returns",
  noEvents: "None recorded.",
} as const;

// A rate in basis points as the percent typed: 1000 is "10", 1250 is "12.5", 999 is "9.99".
export const feePercent = (bp: number): string => String(bp / 100);

export const FEE_STATUSES = ["to_invoice", "invoiced", "paid", "void"] as const;
export const FEE_STATUS_WORDS: Record<(typeof FEE_STATUSES)[number], string> = { to_invoice: "To invoice", invoiced: "Invoiced", paid: "Paid", void: "Void" };

// "$1,450 less than expected"; "not stated" when either figure is not on file.
export function varianceWords(expected: number | null, received: number | null): string {
  const variance = commissionVariance(expected, received);
  if (variance === null) return MONEY_WORDS.notStated;
  if (variance === 0) return "As expected";
  return `${usd(Math.abs(variance))} ${variance > 0 ? "more" : "less"} than expected`;
}

// F2-3: "Short by $600: $1,800 of $2,400 received." while the total received is below the expected amount; null otherwise.
export function shortWords(expected: number | null, received: number): string | null {
  return expected !== null && received < expected ? `Short by ${usd(expected - received)}: ${usd(received)} of ${usd(expected)} received.` : null;
}

// The payout in words, days as "Nov 9, 2026". Late counts from the day after late_on (payoutState).
export function payoutWords(c: Parameters<typeof payoutState>[0], today: string): string {
  const state = payoutState(c, today);
  if (state === "received") return `Received ${dayWords(c.received_on!)}`;
  if (state === "late") return `Late since ${dayWords(addDays(c.late_on!, 1))}`;
  return { not_stated: "Not stated", not_due: "Not due yet", due: "Due" }[state];
}

// What Mark funded did, in words: "exists" means the deal was already marked with these figures. Without the lender hub nothing is said of
// a commission.
export function markFundedWords(s: MarkFundedSummary): string {
  if (s.fee === "exists" || s.commission === "exists") return MONEY_WORDS.already;
  const fee = s.fee === "created" ? MONEY_WORDS.feeMade : NO_FEE_TEXT[s.fee];
  if (s.commission === "off") return `${MONEY_WORDS.marked} ${fee}`;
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
