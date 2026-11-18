// Decisions, stips and offers on a funding deal, and the client's offers on the link (Funding Task 25, spec §5.6, §7). Pure: the deal page,
// its panels, the link's view and the link page share it. Every figure label comes from LINK_COPY (claims-checked with the rest of it), and
// the lender's figures are shown as stated: a missing one is "not stated", never filled in, and nothing works out an APR or a rate. The
// one figure computed here, total cost, says so in its label.
import type { Tables } from "@/lib/database.types";
import { dayWords, formatMoney } from "@/lib/format";
import { DAY_MS } from "@/lib/time";
import { LINK_COPY } from "./link-copy";
import { feeCents } from "./money";

export type OfferFigures = Pick<
  Tables<"offers">,
  | "amount_cents" | "net_disbursed_cents" | "total_repayment_cents" | "term_months" | "payment_cents" | "payment_frequency" | "fees_text"
  | "prepayment_text" | "personal_guarantee" | "collateral_text" | "holdback_text" | "rate_text" | "expires_on" | "payoff_cents" | "lender_fees_cents"
  | "payment_every"
>;

type CostFigures = Pick<OfferFigures, "amount_cents" | "lender_fees_cents" | "net_disbursed_cents" | "total_repayment_cents" | "payoff_cents">;
// Total repayment minus net disbursed minus the payoff of a current advance (F-2 spec §4; a payoff not stated counts as 0), when the lender
// states the repayment and the net (spec §5.6); null without them, and null when the figures do not add up (figuresDoNotAddUp).
const totalCost = (o: CostFigures) =>
  o.total_repayment_cents === null || o.net_disbursed_cents === null ? null : o.total_repayment_cents - o.net_disbursed_cents - (o.payoff_cents ?? 0);
// EN868: the net is the cash received after the lender's fees and any payoff, so a net typed before the payoff never shows as a cheaper
// offer. With the amount and the net stated, the net and the payoff (0 when not stated) together are never more than the amount, whatever
// the fees (EN876's ruling, widened by EN880; fees are never below 0); with the fees and the payoff stated too, the net is the amount less
// the fees and the payoff (§4).
const netAddsUp = (o: CostFigures) =>
  o.amount_cents == null ||
  o.net_disbursed_cents == null ||
  (o.net_disbursed_cents + (o.payoff_cents ?? 0) <= o.amount_cents &&
    (o.lender_fees_cents == null || o.payoff_cents == null || o.net_disbursed_cents === o.amount_cents - o.lender_fees_cents - o.payoff_cents));
// A total cost under zero, or a net that is not the amount less the fees and the payoff: no figure, and the card says so. Only when there is
// a total to show (fix round 1, EN873): without the payback or the net the row says it cannot be worked out.
export const figuresDoNotAddUp = (o: CostFigures) => {
  const cost = totalCost(o);
  return cost !== null && (cost < 0 || !netAddsUp(o));
};
export const computedTotalCost = (o: CostFigures): { value: number; label: "computed" } | null => {
  const cost = totalCost(o);
  return cost === null || figuresDoNotAddUp(o) ? null : { value: cost, label: "computed" };
};
// The net "Most cash" compares (fix round 2, EN876): none for figures that do not add up, nor for a net that does not, payback or not (C566).
export const netIfAddsUp = (o: CostFigures) => (figuresDoNotAddUp(o) || !netAddsUp(o) ? null : o.net_disbursed_cents);

// ---------------------------------------------------------------- F2-2a: how often, and about a month (F-2 spec §9.2, G3)

export const PAYMENT_EVERY = ["daily", "weekly", "every_2_weeks", "monthly"] as const;
export type PaymentEvery = (typeof PAYMENT_EVERY)[number];
export const EVERY_WORDS: Record<PaymentEvery, string> = {
  daily: LINK_COPY.everyDaily,
  weekly: LINK_COPY.everyWeekly,
  every_2_weeks: LINK_COPY.everyTwoWeeks,
  monthly: LINK_COPY.everyMonthly,
};
const isEvery = (every: string | null | undefined): every is PaymentEvery => every != null && Object.hasOwn(EVERY_WORDS, every);
export const everyWords = (every: string | null | undefined) => (isEvery(every) ? EVERY_WORDS[every] : null);
// payments in an average month, as a fraction: 21 business days [A], 52 weeks or 26 two-week spans over 12 months, 1
const PER_MONTH: Record<PaymentEvery, [number, number]> = { daily: [21, 1], weekly: [52, 12], every_2_weeks: [26, 12], monthly: [1, 1] };
// The payment times the payments in an average month, half up (G3's halfUp); null without both. SQL twin: private.monthly_cents, pinned
// with this by tests/fixtures/funding/monthly-cents.json.
export function monthlyCents(paymentCents: number | null, every: string | null): number | null {
  if (paymentCents === null || !isEvery(every)) return null;
  const [n, d] = PER_MONTH[every];
  return Math.floor((2 * paymentCents * n + d) / (2 * d));
}
// "About $8,169 a month · payment × payments in an average month, an estimate", on the deal's cards and the client's link
export function monthlyLine(paymentCents: number | null, every: string | null): string | null {
  const cents = monthlyCents(paymentCents, every);
  return cents === null ? null : LINK_COPY.monthlyAbout.replace("{amount}", formatMoney(cents).replace(/\.00$/, ""));
}

// ---------------------------------------------------------------- F2-2a: the client's choice, recorded by staff (F-2 spec §9.2)

// The submission statuses no choice is recorded on: no longer open with the lender (offer_choice_record refuses them)
const CHOICE_CLOSED: readonly string[] = ["declined", "withdrawn", "accepted", "funded"];
// What a published offer's card offers staff for the client's choice: Record it (no choice yet, not past its expiry day in the client's
// zone, its submission still open with the lender), Undo a staff-recorded one (until the lender's acceptance), or neither. The database
// checks the same (offer_choice_record, offer_choice_undo). Fix round 1 (EN883, M2): what they said marks a staff-recorded choice, even once
// the member who recorded it is deleted.
export function choiceAction(
  o: { published: boolean; expires_on: string | null; client_choice: string | null; chosen_note: string | null },
  status: string,
  today: string,
): "record" | "undo" | null {
  if (!o.published) return null;
  if (o.chosen_note !== null) return status === "accepted" || status === "funded" ? null : "undo";
  return o.client_choice === null && !CHOICE_CLOSED.includes(status) && (o.expires_on === null || o.expires_on >= today) ? "record" : null;
}

// ---------------------------------------------------------------- Task F1-2b: the lender's figures as numbers (funding spec §17.6 R5, R6)

// Cost per $1: the total cost over the offer's amount, to the cent half up (F-2 G3's halfUp), labelled computed; null without the total cost
// or a positive amount.
export const costPerDollar = (o: CostFigures): { value: number; label: "computed" } | null => {
  const cost = computedTotalCost(o);
  return cost === null || o.amount_cents === null || o.amount_cents <= 0
    ? null
    : { value: Math.floor((200 * cost.value + o.amount_cents) / (2 * o.amount_cents)) / 100, label: "computed" };
};

// Our commission on this offer, an estimate from the lender agreement's rule (lender_commission_rules, which only the money grant reads): its
// rate on the offer's amount when the rule's basis is the funded amount, rounded half up as Mark funded rounds it (feeCents); otherwise not
// stated, never a market figure (FS §5.3).
export const commissionEstimate = (
  rule: { rate_bp: number | null; basis: string | null } | null,
  amountCents: number | null,
): { kind: "estimate"; cents: number } | { kind: "not_stated" } =>
  rule === null || rule.rate_bp === null || rule.basis !== "funded_amount" || amountCents === null
    ? { kind: "not_stated" }
    : { kind: "estimate", cents: feeCents(amountCents, rule.rate_bp) };

// A number over the lender's own words (M9): when both are set the number shows and the words go under it, "as stated"; with no number, the
// words alone; null when neither is stated.
export const numberOverText = (number: string | null, text: string | null): { value: string | null; asStated: string | null } => {
  const words = text?.trim() || null;
  return number === null ? { value: words, asStated: null } : { value: number, asStated: words };
};

export type StatedFigures = Pick<Tables<"offers">, "lender_fees_cents" | "fees_text" | "holdback_bp" | "holdback_text" | "factor_rate" | "rate_text" | "term_months" | "term_text">;
const months = (n: number) => `${n} ${n === 1 ? LINK_COPY.monthUnit : LINK_COPY.monthsUnit}`;
// The four figures an offer may state both ways: lender fees over the fees text, the holdback over its text, the factor over the rate text
// and the term in months over the term as stated.
export const statedPairs = (o: StatedFigures) => ({
  fees: numberOverText(o.lender_fees_cents === null ? null : formatMoney(o.lender_fees_cents), o.fees_text),
  holdback: numberOverText(o.holdback_bp === null ? null : `${o.holdback_bp / 100}%`, o.holdback_text),
  rate: numberOverText(o.factor_rate === null ? null : String(o.factor_rate), o.rate_text),
  term: numberOverText(o.term_months === null ? null : months(o.term_months), o.term_text),
});

const money = (cents: number | null) => (cents === null ? LINK_COPY.notStated : formatMoney(cents));
const text = (value: string | null) => (value === null || value.trim() === "" ? LINK_COPY.notStated : value);

// The lender's figures in the order a client reads an offer: what it is, what it costs, its terms.
const FIGURES: [label: string, say: (o: OfferFigures) => string][] = [
  [LINK_COPY.figureAmount, (o) => money(o.amount_cents)],
  [LINK_COPY.figurePayoff, (o) => money(o.payoff_cents ?? null)], // only when an offer states one (comparisonRows)
  [LINK_COPY.figureNetDisbursed, (o) => money(o.net_disbursed_cents)],
  [LINK_COPY.figureTotalRepayment, (o) => money(o.total_repayment_cents)],
  [LINK_COPY.figureTerm, (o) => (o.term_months === null ? LINK_COPY.notStated : `${o.term_months} ${o.term_months === 1 ? LINK_COPY.monthUnit : LINK_COPY.monthsUnit}`)],
  [LINK_COPY.figurePayment, (o) => money(o.payment_cents)],
  [LINK_COPY.figurePaymentFrequency, (o) => everyWords(o.payment_every) ?? text(o.payment_frequency)], // F2-2a: How often, else the old words
  [LINK_COPY.figureHoldback, (o) => text(o.holdback_text)],
  [LINK_COPY.figureRate, (o) => text(o.rate_text)],
  [LINK_COPY.figureFees, (o) => text(o.fees_text)],
  [LINK_COPY.figurePrepayment, (o) => text(o.prepayment_text)],
  [LINK_COPY.figureGuarantee, (o) => (o.personal_guarantee === null ? LINK_COPY.notStated : o.personal_guarantee ? LINK_COPY.yes : LINK_COPY.no)],
  [LINK_COPY.figureCollateral, (o) => text(o.collateral_text)],
  [LINK_COPY.figureExpires, (o) => (o.expires_on === null ? LINK_COPY.notStated : dayWords(o.expires_on))],
];

// One row per figure, one value per offer: the lender's figures unchanged ("not stated" when missing), the payoff only when an offer states
// one (fix round 2, EN876), then "Total cost (computed)", null for an offer that does not state both figures it needs. For figures that do
// not add up, and for the net's and the payoff's labels, the caller's words: the staff's (OFFER_WORDS, MONEY_WORDS) or, on the client's
// link, the client's (offerView; F2-1 fix rounds 1 and 2, C566).
export function comparisonRows(offers: OfferFigures[], notAddingUp: string, netLabel: string, payoffLabel: string): { label: string; values: (string | null)[]; computed: boolean }[] {
  const payoff = offers.some((o) => o.payoff_cents != null);
  return [
    ...FIGURES.filter(([label]) => payoff || label !== LINK_COPY.figurePayoff).map(([label, say]) => ({
      label: label === LINK_COPY.figureNetDisbursed ? netLabel : label === LINK_COPY.figurePayoff ? payoffLabel : label,
      values: offers.map(say),
      computed: false,
    })),
    {
      label: LINK_COPY.figureTotalCost,
      values: offers.map((o) => {
        const cost = computedTotalCost(o);
        return cost !== null ? formatMoney(cost.value) : figuresDoNotAddUp(o) ? notAddingUp : null;
      }),
      computed: true,
    },
  ];
}

// C445 (Task F1-2f): F1-2b's figures as the lender states them (§17.6 R5), as the client may see them (§13.5), for the portal's offer cards
// (F1-10): raw, never worked out, null when not stated. Never a commission or the offer's basis amount (money grant).
export const STATED_COLUMNS = ["lender_fees_cents", "payoff_cents", "term_text", "factor_rate", "apr_bp", "apr_basis", "holdback_bp"] as const;
type StatedRow = Partial<Pick<Tables<"offers">, (typeof STATED_COLUMNS)[number]>>;
export type OfferStated = {
  lenderFeesCents: number | null;
  payoffCents: number | null;
  termText: string | null;
  factorRate: number | null;
  aprBp: number | null;
  aprBasis: "stated" | "estimate" | null; // as the lender's offer or disclosure says
  holdbackBp: number | null;
};

// `expired`: past its expiry date in the client's time zone (fix round 1, M8): the page says so, and the link takes no choice on it.
// F2-2a: `paymentCents` as the lender states it; `monthly`, "About $8,169 a month · ..." once How often is known; `onCall`, "You chose
// Harbor's offer on a call on Nov 6." for a choice staff recorded (the link page joins both from the portal view: withOfferTerms).
export type OfferView = {
  id: number;
  lender: string | null; // QF-6: null while the client has not agreed to share with this lender (§13.5); the card then numbers the offer
  hasDisclosure: boolean;
  figures: { label: string; value: string }[];
  stated: OfferStated;
  choice: "accepted" | "declined" | null;
  expired: boolean;
  paymentCents: number | null;
  monthly: string | null;
  onCall: string | null;
};

// A published offer as the link page shows it.
export function offerView(
  o: OfferFigures & StatedRow & { id: number; lender: string | null; disclosure_document_id: number | null; client_choice: string | null; expired: boolean },
): OfferView {
  return {
    id: o.id,
    lender: o.lender,
    hasDisclosure: o.disclosure_document_id !== null,
    figures: comparisonRows([o], LINK_COPY.figuresChecking, LINK_COPY.figureNetDisbursed, LINK_COPY.figurePayoff).map((row) => ({ label: row.label, value: row.values[0] ?? LINK_COPY.notComputed })),
    stated: {
      lenderFeesCents: o.lender_fees_cents ?? null,
      payoffCents: o.payoff_cents ?? null,
      termText: o.term_text ?? null,
      factorRate: o.factor_rate ?? null,
      aprBp: o.apr_bp ?? null,
      aprBasis: o.apr_basis === "stated" || o.apr_basis === "estimate" ? o.apr_basis : null,
      holdbackBp: o.holdback_bp ?? null,
    },
    choice: o.client_choice === "accepted" || o.client_choice === "declined" ? o.client_choice : null,
    expired: o.expired,
    paymentCents: o.payment_cents,
    monthly: monthlyLine(o.payment_cents, o.payment_every ?? null),
    onCall: null,
  };
}

// The submission statuses whose offers have left the client's link (fix round 1, I1): the lender pulled the offer, or the file was
// withdrawn. link_disclosure_key and link_offer_choice refuse them the same way.
export const OFF_LINK_STATUSES: readonly string[] = ["declined", "withdrawn"];

// The deal's offers as columns of the comparison: one per offer, keyed by its id and headed by its lender, when its submission was sent and
// its place among that submission's offers, so two submissions to one lender never share a heading (fix round 1, M7).
export const comparisonOffers = <F>(rows: { lender: string; sent: string | null; offers: { id: number; figures: F }[] }[]) =>
  rows.flatMap((r) => r.offers.map((o, i) => ({ id: o.id, heading: `${r.lender}, sent ${r.sent ?? "not yet"}, offer ${i + 1}`, figures: o.figures })));

// ---------------------------------------------------------------- the staff screens

// The lender's answers staff record (submission_set_status; Submitted is Mark submitted's, withdrawn is Withdraw's).
export const DECISION_STATUSES = ["acknowledged", "in_underwriting", "stips_requested", "offer", "declined", "accepted", "funded"] as const;
export const DECLINE_CODES = ["credit", "cash_flow", "time_in_business", "industry", "state", "stacking", "incomplete", "other"] as const;
export const DECLINE_CODE_WORDS: Record<(typeof DECLINE_CODES)[number], string> = {
  credit: "Credit",
  cash_flow: "Cash flow",
  time_in_business: "Time in business",
  industry: "Industry",
  state: "State",
  stacking: "Stacking",
  incomplete: "Incomplete file",
  other: "Other",
};
export const declineWords = (code: string | null) => (code !== null && Object.hasOwn(DECLINE_CODE_WORDS, code) ? DECLINE_CODE_WORDS[code as keyof typeof DECLINE_CODE_WORDS] : null);

export const STIP_STATUSES = ["requested", "asked_of_client", "received", "sent_to_lender", "cleared"] as const;
export const STIP_STATUS_WORDS: Record<(typeof STIP_STATUSES)[number], string> = {
  requested: "Requested",
  asked_of_client: "Asked of the client",
  received: "Received",
  sent_to_lender: "Sent to the lender",
  cleared: "Cleared",
};
// The statuses staff set by hand; "asked of the client" is set by asking (stip_ask_client).
export const STIP_SET_STATUSES = ["requested", "received", "sent_to_lender", "cleared"] as const;
export const stipWords = (status: string) => (Object.hasOwn(STIP_STATUS_WORDS, status) ? STIP_STATUS_WORDS[status as keyof typeof STIP_STATUS_WORDS] : "Status not known");

// A stip may be deleted while its request is only asked: the database refuses it once the client answered or began a file (Task 23 M2).
export const stipDeletable = (request: { status: string; vault_document_id: number | null } | null) =>
  request === null || (request.status === "needed" && request.vault_document_id === null);

// Why an offer reaches the client with no disclosure attached, when staff give a reason (EN642: none is required; offer_publish checks a
// reason given). Offers published before FX-0 may hold small_provider; it is said, never chosen: nothing in the CRM shows a lender's yearly
// transactions, so the reason cannot be checked (NO_DISCLOSURE_CHOICES).
export const NO_DISCLOSURE_REASONS = ["bank_financer", "over_threshold", "small_provider", "no_state_rule"] as const;
// F2-2a (D10): with the basis amount gone from the offer form, "over the state rule's amount" can no longer be shown, so it is not offered
export const NO_DISCLOSURE_CHOICES = ["bank_financer", "no_state_rule"] as const;
export const NO_DISCLOSURE_WORDS: Record<(typeof NO_DISCLOSURE_REASONS)[number], string> = {
  bank_financer: "The lender is a bank, which the state rule exempts",
  over_threshold: "Over the state rule's amount, on the lender's basis amount",
  small_provider: "The lender's small-provider exemption",
  no_state_rule: "No state rule covers this product in the deal's state",
};

// FR47: submission_set_status's refusal, in words that name both ways a choice is made (fix round 1, EN883, M3: the actions map it)
export const CHOICE_FIRST = "Record the client's choice first: they choose the offer on their link, or press Record the client's choice after a call.";

export const OFFER_WORDS = {
  answer: "Record the lender's answer",
  answerLabel: "The lender's answer",
  declineLabel: "Why the lender declined",
  declineNone: "Not declined",
  saveAnswer: "Save the answer",
  answerSaved: "Saved.",
  declined: "Declined for",
  stips: "Conditions",
  stipsEmpty: "No conditions yet.",
  addStip: "Add a condition",
  stipTitle: "What the lender asks for",
  stipDue: "Due on",
  saveStip: "Save the condition",
  stipStatus: "Status",
  changeStip: "Change",
  askClient: "Ask the client",
  asked: "Added to the client's link, and the email to them is on its way.",
  deleteStip: "Delete",
  requestedOn: "Requested",
  dueOn: "due",
  offers: "Offers",
  offersEmpty: "No offers yet.",
  offersWhere: "Record one on the lender's row in Who got the file.", // F2-J (ruling EN941, 3)
  // F2-J fix round 1 (EN944, 3): the offer saved, the lender's answer not moved with it
  answerNotMoved: "Saved the offer. The lender's answer did not change with it: record it under Answer, conditions, withdraw.",
  addOffer: "Record an offer",
  editOffer: "Edit the figures",
  saveOffer: "Save the offer",
  saved: "Saved.",
  figuresHint: "Type each figure as the lender states it. Leave a figure blank when the lender does not state it.",
  draft: "Not shown to the client yet",
  published: "On the client's link",
  offLink: "No longer on the client's link: the submission was declined or withdrawn",
  closedSubmission: "This submission was declined or withdrawn: nothing more of it goes to the client.",
  chose: "The client chose this offer",
  turnedDown: "The client said it is not for them",
  publish: "Publish to the client",
  // EN642: the lender sends its disclosure to the client; one attached here is opened first on the link (FR48)
  publishHint: "The lender sends its disclosure to the client. If you have it, attach it: the client opens it before choosing.",
  disclosure: "The lender's disclosure (optional)",
  noDisclosure: "No disclosure attached",
  reason: "Why no disclosure is needed (optional)",
  noReason: "No reason given",
  publishButton: "Publish",
  publishedDone: "Published. The client sees it on their link, and the email to them is on its way.",
  compare: "Compare the offers",
  computedHint: LINK_COPY.computedNote, // F2-1 (F-2 spec §4): one hint on the deal and on the link
  // F2-1 (F-2 spec §4), fix round 2 (EN876): the staff's line for figures that do not add up, on the cards, the offer list and under the
  // offer form's net (a warning there, never a refusal); the client's link says LINK_COPY.figuresChecking instead
  figuresDoNotAddUp: "The lender's figures do not add up. Check the amount, fees, payoff, payback and cash received.",
  // C566 (1): one name for the payoff on the staff screens, the form's (the client's link says LINK_COPY.figurePayoff)
  payoff: "Pays off a current advance",
  // F2-D (F-2 spec §7.2, Minor 9): the advance on the deal's list it pays off; its balance fills the payoff above
  payoffWhich: "Which advance it pays off",
  payoffWhichNone: "Not one on the list",
  // EN918 (I1): the other one is marked paid off once the offer funds (Still open takes a mistake back)
  payoffWhichHint: "Its balance fills in the payoff. Paying off two? Pick the larger, type the total payoff, then, once it is funded, mark the other one paid off in Current advances.",
  // F2-2a (F-2 spec §9.2): the offer form's two groups and How often
  lenderOffers: "What the lender offers",
  moreFromLender: "More from the lender (optional)",
  lenderWords: "In the lender's words",
  howOften: "How often",
  aprCalls: "The lender calls it",
  // F2-2a: the client's choice, recorded by staff after a call ({first}: the contact's first name)
  recordChoice: "Record the client's choice",
  choiceTitle: "What did {first} decide?",
  choseThis: "Chose this offer",
  saidNo: "Said no to this offer",
  choiceNote: "What they said, and when",
  choiceNoteHint: "Like: said yes on the 2 pm call. Only your team sees this.",
  saveChoice: "Save the choice",
  choiceSaved: "Saved. The choice is on the offer and on the client's link.",
  // fix round 1 (EN883, I2): the chip one short line; who recorded it and when on a line by the button
  choseOnCall: "Chose this on a call",
  saidNoOnCall: "Said no on a call",
  recordedBy: "Recorded from a call by {by}, {on}",
  formerMember: "a former team member", // M2: the member who recorded it was deleted, or left the team
  undoChoice: "Undo this choice",
  choiceUndone: "Undone. The client can choose on their link again.",
  notOnLink: "This offer is not on {first}'s link or has expired, so a choice cannot be recorded.",
  unsent: "It is on the client's link, but the email to them could not be queued. Send it again from this deal.",
  // EN154: the new link's token could not be issued, so that link was turned off
  offerLinkOff:
    "The offer is published, but the client's new link could not be made, so it was turned off. Make a document link for this deal: the client sees the offer on it.",
  // F1-2g fix round 2 (R2): N1 asks the condition again on a new link, so pressing Ask again is enough
  stipLinkOff: "The condition is asked, but the client's new link could not be made, so it was turned off. Press Ask again to send it on a new link.",
  // F1-2g fix round 1 (M4): several in one press; N1 asks them all again on a new link
  stipsLinkOff: "The {count} conditions are asked, but the client's new link could not be made, so it was turned off. Press Ask again to send them on a new link.",
} as const;

// ---------------------------------------------------------------- clocks (carry 10)

const days = (from: string, to: number) => {
  const n = Math.floor((to - Date.parse(from)) / DAY_MS);
  return `${n} ${n === 1 ? "day" : "days"}`;
};

// Submit to decision and offer to funded, in whole days from the stored times. A closed span reads its two stored times only; a span still
// open reads today and says "so far"; a submission closed without the end time (withdrawn, or declined after an offer) shows no clock.
export function clocks(
  s: { status: string; submitted_at: string | null; decided_at: string | null; offer_at: string | null; funded_at: string | null },
  now: Date,
): string[] {
  const open = !["declined", "funded", "withdrawn"].includes(s.status);
  const lines: string[] = [];
  if (s.submitted_at !== null) {
    if (s.decided_at !== null) lines.push(`Submit to decision: ${days(s.submitted_at, Date.parse(s.decided_at))}`);
    else if (open) lines.push(`Submit to decision: ${days(s.submitted_at, now.getTime())} so far`);
  }
  if (s.offer_at !== null) {
    if (s.funded_at !== null) lines.push(`Offer to funded: ${days(s.offer_at, Date.parse(s.funded_at))}`);
    else if (open) lines.push(`Offer to funded: ${days(s.offer_at, now.getTime())} so far`);
  }
  return lines;
}
