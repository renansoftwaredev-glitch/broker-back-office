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
// "fee_void" (F2-A fix round 1, EN894): the deal's one fee line is void, so marking it funded again made no new one.
export type MarkFundedSummary = { fee: "created" | "exists" | "fee_void" | NoFeeReason; commission: "created" | "exists" | "not_stated" | "off" };

export const NO_FEE_TEXT: Record<NoFeeReason, string> = {
  never_submitted: "No fee line: the deal was never submitted to a lender.",
  sba: "No fee line: SBA deals carry no automatic fee.",
  card_product: "No fee line: card products carry no automatic fee until the fee basis is set.",
  lender_bars_fee: "No fee line: the lender's agreement bars an extra client fee.",
  no_fee_agreed: "No fee line: no fee consent from the client names a fee, so none is charged.",
};

// ---------------------------------------------------------------- F2-A: the fee line, its due date, its late fee and its payments

// The late terms a fee consent names (the fee agreement's): the late fee for each business day late, and the most business days counted.
export type LateTerms = { late_cents_per_business_day: number; late_max_business_days: number };

// G3: the late fee for `days` business days late (counted in SQL, G4), at most the cap: the twin of private.funding_late_cents, both
// pinned by tests/fixtures/funding/late-fee.json. $25 a business day up to 100 business days ($2,500) under the fee agreement.
export const lateFeeCents = (days: number, terms: LateTerms): number =>
  Math.min(Math.max(days, 0), terms.late_max_business_days) * terms.late_cents_per_business_day;

// The fee consent's terms the screens read, from the line's authorization scope; a key not a whole number is left out.
export type FeeTerms = Partial<LateTerms & { due_business_days: number; agreement_version: number }>;
const TERM_KEYS = ["due_business_days", "late_cents_per_business_day", "late_max_business_days", "agreement_version"] as const;

// The fee line as the deal's Money section and the headline read it. `late`: the business days late and the late fee so far as of the
// client's today (funding_fees_owed); null on a paid or void line, which Fees owed leaves out.
export type FeeFigures = {
  id: number;
  status: string;
  rate_bp: number | null; // null: an amount (fixed_cents), FX-0
  basis: string; // what base_cents is: funded_amount or net_disbursed
  base_cents: number;
  fixed_cents: number | null;
  amount_cents: number;
  late_fee_cents: number; // the late fee staff added
  paid_cents: number | null; // the total paid so far
  due_on: string | null;
  invoiced_on: string | null;
  paid_on: string | null; // the day of the last payment
  invoice_ref: string | null; // the FastAppPros reference
  late_stops_on: string | null; // the day the fee itself was paid: no late day counts after it
  late: { days: number; so_far_cents: number } | null;
  terms: FeeTerms | null;
};

// Owed = the fee + the late fee added − what was paid; a line leaves Fees owed only at 0.
export const owedCents = (f: Pick<FeeFigures, "amount_cents" | "late_fee_cents" | "paid_cents">): number => Math.max(f.amount_cents + f.late_fee_cents - (f.paid_cents ?? 0), 0);
// The late fee built up but not added yet (Add the late fee adds it; Mark paid warns while it is not).
const unaddedCents = (f: FeeFigures): number => Math.max((f.late?.so_far_cents ?? 0) - f.late_fee_cents, 0);

// The fee figures from the page's rows: the fee line with its consent's scope (authorizations), and its Fees owed row for the late fee so far.
type FeeRow = Omit<FeeFigures, "late" | "terms" | "amount_cents"> & { amount_cents: number | null; authorizations: { scope: unknown } | null };
export function feeFigures(row: FeeRow, owed: { fee_id: number; late_days: number; late_so_far_cents: number }[]): FeeFigures {
  const { authorizations, ...line } = row;
  const scope = authorizations?.scope;
  const terms = scope && typeof scope === "object" && !Array.isArray(scope)
    ? Object.fromEntries(TERM_KEYS.flatMap((key) => (Number.isSafeInteger((scope as Record<string, unknown>)[key]) ? [[key, (scope as Record<string, number>)[key]]] : [])))
    : null;
  const mine = owed.find((o) => o.fee_id === row.id);
  return { ...line, amount_cents: row.amount_cents ?? 0, terms, late: mine ? { days: mine.late_days, so_far_cents: mine.late_so_far_cents } : null };
}

const lateTerms = (t: FeeTerms | null): LateTerms | null =>
  t?.late_cents_per_business_day !== undefined && t.late_max_business_days !== undefined
    ? { late_cents_per_business_day: t.late_cents_per_business_day, late_max_business_days: t.late_max_business_days }
    : null;

// The words of the fee on the deal (spec §5.4); every one passes claimProblems (tests/unit/funding/money.test.ts).
export const FEE_WORDS = {
  heading: "Our fee",
  notBilled: "Not billed yet",
  partPaid: "Part paid",
  void: "Void",
  voidLine: "Void: this fee is not owed.",
  noDue: "No due date: this fee was agreed before the fee agreement, so no late fee applies.",
  owedMeaning: "Owed is the fee plus any late fee added, less what was paid.",
  reference: "Reference in your invoicing tool (optional)",
  recordBill: "Record the bill you sent",
  billedOn: "Billed on",
  billHint: "Bill the client in your invoicing tool first. This keeps the record here.",
  save: "Save",
  billSaved: "Bill recorded. Mark paid when the client pays.",
  addLate: (cents: number) => `Add the ${usd(cents)} late fee`,
  addLateQuestion: (cents: number, business: string) => `Add a ${usd(cents)} late fee to what ${business} owes? Bill it in your invoicing tool too.`,
  addLateConfirm: "Add the late fee",
  cancel: "Cancel",
  lateAdded: "Late fee added. Bill it in your invoicing tool too.",
  markPaid: "Mark paid",
  amountNow: "Amount paid now",
  paidOn: "Paid on",
  paidHint: "The day the client paid, from your invoicing tool. Late fees stop counting once the fee itself is paid.",
  savePayment: "Save the payment",
  lateWarning: (cents: number) => `A ${usd(cents)} late fee is not added yet. Add it first, or it will not be charged.`,
  lateAddedOwed: (owed: number) => `Late fee added. ${usd(owed)} is owed now. Save the payment to record it.`,
  addFirst: "Add the late fee first",
  saveWithout: "Save without it",
  paidSaved: (owed: number) => (owed === 0 ? "Payment saved. The fee is paid." : `Payment saved. ${usd(owed)} is still owed.`),
  correct: "Correct the payment",
  totalPaid: "Total paid so far",
  why: "Why (only your team sees this)",
  whyHint: "Everyone on your team can read this. Leave amounts out.",
  saveCorrection: "Save the correction",
  corrected: "Payment corrected.",
  askAdmin: "Ask an owner or admin to correct a payment.",
  voidFee: "Void this fee",
  voidQuestion: "Void this fee? It no longer counts as owed, and this cannot be undone.",
  voidConfirm: "Void the fee",
  voided: "Fee voided.",
} as const;

// G2: the fee's one-line meaning, under its amount: "10% of the $60,000 funded, as the fee agreement says. Due 2 business days after the
// money arrived."
export function feeMeaning(f: Pick<FeeFigures, "rate_bp" | "basis" | "base_cents" | "fixed_cents" | "terms" | "due_on">): string {
  const what = f.rate_bp === null ? "A fixed amount" : `${feePercent(f.rate_bp)}% of the ${usd(f.base_cents)} ${f.basis === "funded_amount" ? "funded" : "net disbursed"}`;
  const days = f.terms?.due_business_days;
  const due = f.due_on !== null && days !== undefined ? ` Due ${days} business ${days === 1 ? "day" : "days"} after the money arrived.` : "";
  return `${what}, ${f.terms?.agreement_version !== undefined ? "as the fee agreement says" : "as the client agreed"}.${due}`;
}

export type FeeAction = "record_bill" | "add_late" | "mark_paid";
const businessDays = (n: number) => `${n} business ${n === 1 ? "day" : "days"}`;

// The fee's state on the deal (spec §5.4's table): its chip, its lines and its actions in order; `addLateCents`, the late fee Add the late
// fee would add. Correct the payment and Void this fee are the owners' and admins' (MoneySection).
export function feeView(f: FeeFigures): { chip: { text: string; tone: "neutral" | "info" | "warning" | "success" }; lines: string[]; actions: FeeAction[]; addLateCents: number } {
  const add = f.status === "to_invoice" || f.status === "invoiced" ? unaddedCents(f) : 0;
  const addAction: FeeAction[] = add > 0 ? ["add_late"] : [];
  if (f.status === "paid") return { chip: { text: f.paid_on ? `Paid ${dayWords(f.paid_on)}` : "Paid", tone: "success" }, lines: [], actions: [], addLateCents: 0 };
  if (f.status !== "to_invoice" && f.status !== "invoiced") return { chip: { text: FEE_WORDS.void, tone: "neutral" }, lines: [FEE_WORDS.voidLine], actions: [], addLateCents: 0 };
  const days = f.late && f.late_stops_on === null ? f.late.days : 0; // the fee itself paid: no longer late, only owed
  const terms = lateTerms(f.terms);
  // G2 (fix round 1, EN894, minor 10): the late fee so far with its one-line meaning, in every state that shows it
  const rule = terms ? ` · ${usd(terms.late_cents_per_business_day)} for each business day late, up to ${terms.late_max_business_days} days (${usd(lateFeeCents(terms.late_max_business_days, terms))}).` : ".";
  const soFar = `Late fee so far: ${usd(f.late?.so_far_cents ?? 0)}${rule}`;
  const noDue = f.due_on === null ? [FEE_WORDS.noDue] : [];
  if (f.status === "to_invoice") {
    return days > 0
      ? { chip: { text: `Not billed · late ${businessDays(days)}`, tone: "warning" }, lines: [soFar], actions: ["record_bill", ...addAction], addLateCents: add }
      : { chip: { text: FEE_WORDS.notBilled, tone: "neutral" }, lines: f.due_on ? [`Due ${dayWords(f.due_on)}`] : noDue, actions: ["record_bill", ...addAction], addLateCents: add };
  }
  const owed = owedCents(f);
  if ((f.paid_cents ?? 0) > 0) {
    return {
      chip: { text: FEE_WORDS.partPaid, tone: "info" },
      lines: [...(add > 0 ? [`${soFar} Not added yet.`] : []), `Owed ${usd(owed)} of ${usd(f.amount_cents + f.late_fee_cents)}`],
      actions: [...addAction, "mark_paid"],
      addLateCents: add,
    };
  }
  if (days > 0) {
    return {
      chip: { text: `Late · ${businessDays(days)}`, tone: "warning" },
      lines: [`${soFar} ${add > 0 ? "Not added yet." : "Added."}`, `Owed ${usd(owed)}`],
      actions: [...addAction, "mark_paid"],
      addLateCents: add,
    };
  }
  return { chip: { text: f.invoiced_on ? `Billed ${dayWords(f.invoiced_on)}` : "Billed", tone: "info" }, lines: [...noDue, `Owed ${usd(owed)}`], actions: ["mark_paid"], addLateCents: 0 };
}

// The stage at which a funding deal is marked funded (Task 27): Closing; the personal funding pipeline has no Closing stage, so its last
// open stage before Funded.
export const MARK_FUNDED_STAGES: Record<string, string> = { business_funding: "closing", personal_funding: "decisions_in" };

// Whether the deal page offers Mark funded, and with which lenders (Task 27, fix round 1 M2, M3): only on an open funding deal at its
// marking stage. The lenders of its chosen submissions (F2-H, Must fix 3: accepted or funded, as deal_mark_funded counts them, a funded one
// for a deal moved off Funded and marked again, or one whose offer the client chose: the choice is the one record, never copied into a
// status), the newest preselected; none chosen among its submissions: wait for the client's choice (FR46b, FR47); never submitted (a
// direct deal): every lender that is not offboarded. `prefill` (Task QF-2, QA-1 F5): the funded and net amounts of the offer
// the client chose (the preselected lender's first), as the form's fields take them; none chosen, none prefilled.
type ChosenOffer = { amount_cents: number | null; net_disbursed_cents: number | null; client_choice: string | null };
/** The client's pick (F2-H, Must fix 3; fix round 1, EN933, 3): a submission accepted or funded, or one of whose offers the client chose,
 *  while it is not declined or withdrawn; as deal_mark_funded reads it. Mark funded and a new condition to fund (F2-J) read it. */
export const isChosen = (status: string, offers: readonly { client_choice: string | null }[]): boolean =>
  status === "accepted" || status === "funded" || (!["declined", "withdrawn"].includes(status) && offers.some((o) => o.client_choice === "accepted"));
export function markFundedState(d: {
  pipelineKey: string;
  stageKey: string | null;
  status: string;
  submissions: { lender_id: number; status: string; offers?: ChosenOffer[] }[]; // newest first
  lenders: { id: number; name: string; status: string }[];
}): { state: "form" | "waiting" | "hidden"; lenders: { id: number; name: string }[]; preselected: number | null; prefill: { funded: string; net: string } | null } {
  // fix round 1 (EN933, 3): a choice counts only while its submission is not declined or withdrawn, as deal_mark_funded reads it
  const chosen = d.submissions.filter((s) => isChosen(s.status, s.offers ?? []));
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
  waitAccepted: "Mark funded opens once the client has chosen an offer.",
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
  feeMade: "A fee line was made. Bill it in your invoicing tool, then Record the bill you sent.",
  feeVoid: "No new fee line: this deal's fee line is void.",
  commissionMade: "The expected commission is on file.",
  commissionNotStated: "The lender's agreement does not state this commission, so none is expected.",
  notStated: "not stated",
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
  const fee = s.fee === "created" ? MONEY_WORDS.feeMade : s.fee === "fee_void" ? MONEY_WORDS.feeVoid : NO_FEE_TEXT[s.fee];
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

/** Mark funded's warning with no fee consent in force (F2-B, §5.2 (b); EN901, M6): the fee agreement on a business funding file, else plain words. */
export const noFeeWarning = (business: boolean, first: string): string =>
  business ? `No fee agreement is signed, so no fee line will be made. Ask ${first || "the client"} to sign it first.` : "No fee consent is in force, so no fee line will be made.";
