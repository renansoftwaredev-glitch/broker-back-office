// An offer card's rows on the funding deal page (F1-6b, spec §17.1 phase 5, §17.6 R5, R6, §18.2): each figure as the lender states it, a
// number over the lender's own words ("as stated", M9), the total cost computed with its cost per $1, one line for what the lender leaves
// out, and for money-grant holders only the fee as agreed and the commission estimate (the view leaves both out for anyone else). Pure.
import { isRecord } from "@/lib/record";
import { type AuthorizationRow, inForce } from "@/lib/funding/authorizations";
import { feeCents, NO_FEE_TEXT, type NoFeeReason, noFeeReason } from "@/lib/funding/money";
import { CARD_PRODUCTS } from "@/lib/funding/submissions";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { commissionEstimate, computedTotalCost, costPerDollar, everyWords, figuresDoNotAddUp, monthlyLine, numberOverText, OFFER_WORDS, type OfferFigures } from "@/lib/funding/offers";
import { money } from "@/lib/funding/headline";
import type { Tables } from "@/lib/database.types";

export type CardFigures = OfferFigures & Pick<Tables<"offers">, "lender_fees_cents" | "payoff_cents" | "term_text" | "factor_rate" | "apr_bp" | "apr_basis" | "holdback_bp">;
export type CardRow = { label: string; value: string; asStated: string | null };

const cents = (c: number | null) => (c === null ? null : money(c));
const percent = (bp: number | null) => (bp === null ? null : `${bp / 100}%`);
const words = (t: string | null) => t?.trim() || null;
const months = (n: number | null) => (n === null ? null : `${n} ${n === 1 ? LINK_COPY.monthUnit : LINK_COPY.monthsUnit}`);
export const perDollar = (value: number) => `$${value.toFixed(2)} per $1`;

/**
 * The rows in a client's reading order (what it is, what it costs, its terms), then Total cost (computed), always a row. A figure the lender
 * does not state gets no row; its name goes in `notStated` ("Not stated by the lender: fees, paying early, …"). A payoff not stated is no
 * gap (there may be nothing to pay off), so it is never listed.
 */
export function offerCardRows(f: CardFigures): { rows: CardRow[]; notStated: string[] } {
  const stated: [label: string, gap: string | null, figure: { value: string | null; asStated: string | null }][] = [
    ["Amount", "amount", { value: cents(f.amount_cents), asStated: null }],
    ["Lender fees", "fees", numberOverText(cents(f.lender_fees_cents), f.fees_text)],
    [OFFER_WORDS.payoff, null, { value: cents(f.payoff_cents), asStated: null }], // C566 (1): the form's words
    ["Total payback", "total payback", { value: cents(f.total_repayment_cents), asStated: null }],
    // F2-2a: How often, else the old free text; about a month under it (no "as stated": it is worked out here)
    ["Payment", "payment", { value: [cents(f.payment_cents), everyWords(f.payment_every) ?? words(f.payment_frequency)].filter(Boolean).join(" · ") || null, asStated: null }],
    ["Term", "term", numberOverText(months(f.term_months), f.term_text)],
    [f.factor_rate === null ? "Rate or factor" : "Factor", "rate or factor", numberOverText(f.factor_rate === null ? null : String(f.factor_rate), f.rate_text)],
    [f.apr_basis === "estimate" ? "APR estimate, as stated" : "APR", "APR", { value: percent(f.apr_bp), asStated: null }],
    ["Holdback", "holdback", numberOverText(percent(f.holdback_bp), f.holdback_text)],
    [LINK_COPY.figurePrepayment, "paying early", { value: words(f.prepayment_text), asStated: null }],
    [LINK_COPY.figureGuarantee, "personal guarantee", { value: f.personal_guarantee === null ? null : f.personal_guarantee ? LINK_COPY.yes : LINK_COPY.no, asStated: null }],
    [LINK_COPY.figureCollateral, "collateral or lien (UCC)", { value: words(f.collateral_text), asStated: null }],
  ];
  const cost = computedTotalCost(f);
  const each = costPerDollar(f);
  return {
    rows: [
      ...stated.flatMap(([label, , figure]) =>
        figure.value === null
          ? []
          : [{ label, value: figure.value, asStated: label === "Payment" ? monthlyLine(f.payment_cents, f.payment_every) : figure.asStated && `as stated: ${figure.asStated}` }],
      ),
      {
        label: LINK_COPY.figureTotalCost,
        value:
          cost !== null ? [money(cost.value), ...(each ? [perDollar(each.value)] : [])].join(" · ") : figuresDoNotAddUp(f) ? OFFER_WORDS.figuresDoNotAddUp : LINK_COPY.notComputed,
        asStated: null,
      },
    ],
    notStated: stated.flatMap(([, gap, figure]) => (gap !== null && figure.value === null ? [gap] : [])),
  };
}

// ---------------------------------------------------------------- the money rows (money grant only)

/** The fee the client agreed (FX-0, the fee terms' scope as authorization_scope_valid allows it): an amount, or a percent (0 to 50%) of a basis. */
export type FeeTerms = { cents: number } | { bp: number; basis: "funded_amount" | "net_disbursed" };
export function feeTerms(scope: unknown): FeeTerms | null {
  if (typeof scope !== "object" || scope === null) return null;
  const { fee_cents: amount, fee_bp: bp, fee_basis: basis } = scope as Record<string, unknown>;
  if (Number.isSafeInteger(amount) && (amount as number) >= 0 && bp === undefined && basis === undefined) return { cents: amount as number };
  if (Number.isSafeInteger(bp) && (bp as number) >= 0 && (bp as number) <= 5000 && (basis === "funded_amount" || basis === "net_disbursed")) return { bp: bp as number, basis };
  return null;
}

/**
 * The fee terms Mark funded bills (fix round 1, M7): private.authorization_in_force's pick, the contact's newest fee terms grant in force
 * on any of its deals (captured last, then the higher id); null when none is.
 */
export function agreedFeeScope(rows: (AuthorizationRow & { scope: unknown })[]): unknown {
  const live = rows.filter((a) => a.kind === "fee_terms" && inForce(a, rows));
  return live.sort((a, b) => Date.parse(b.captured_at) - Date.parse(a.captured_at) || b.id - a.id)[0]?.scope ?? null;
}

// F2-B (§5.2 (b)): when the contact signed the fee agreement, as private.authorization_in_force reads it (scope has agreement_version), on any
// deal; null while none is in force (the Missing item, the Apply phase's line). Every member reads these rows (C574: the agreement's own).
export function agreementSignedAt(rows: (AuthorizationRow & { scope: unknown })[]): string | null {
  const live = rows.filter((a) => a.kind === "fee_terms" && isRecord(a.scope) && Object.hasOwn(a.scope, "agreement_version") && inForce(a, rows));
  return live.map((a) => a.captured_at).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

/**
 * Why Mark funded would bill no fee for this offer (fix round 2, EN731, N5), as deal_mark_funded decides it: an SBA deal (its product, or
 * the deal's sba_deal field), a card product (its product, or the deal's card_product field), or a lender whose every active agreement bars
 * an extra client fee; null when it bills one. The offer's submission is sent, so "never submitted" cannot apply.
 */
export function noFeeFor(d: { product: string; custom: Record<string, unknown>; lenderBarsFee: boolean | null }): Exclude<NoFeeReason, "no_fee_agreed"> | null {
  return noFeeReason({
    submitted: true,
    sba: d.product === "SBA" || d.custom.sba_deal === true,
    card: CARD_PRODUCTS.includes(d.product) || d.custom.card_product === true,
    lenderBarsFee: d.lenderBarsFee,
  });
}

/** "Our fee, as agreed": the agreed fee worked out on this offer (a percent of its amount, or of what it pays out), or the amount agreed. */
export function feeRow(terms: FeeTerms | null, f: Pick<CardFigures, "amount_cents" | "net_disbursed_cents">, noFee: NoFeeReason | null = null): CardRow {
  const label = "Our fee, as agreed";
  // never a fee Mark funded will not bill (N5): "No fee", with its reason ("SBA deals carry no automatic fee.")
  if (noFee !== null) return { label, value: "No fee", asStated: NO_FEE_TEXT[noFee].replace(/^No fee line: (.)/, (_, c: string) => c.toUpperCase()) };
  if (terms === null) return { label, value: "No fee agreed", asStated: null };
  if ("cents" in terms) return { label, value: money(terms.cents), asStated: "an amount" };
  const base = terms.basis === "funded_amount" ? f.amount_cents : f.net_disbursed_cents;
  const of = terms.basis === "funded_amount" ? "the amount funded" : "the net disbursed";
  return base === null
    ? { label, value: `cannot be worked out: the lender does not state ${terms.basis === "funded_amount" ? "the amount" : "what it pays out"}`, asStated: null }
    : { label, value: money(feeCents(base, terms.bp)), asStated: `${terms.bp / 100}% of ${of}` };
}

/** "Our commission": the lender agreement's rule on this offer's amount, an estimate (FS §5.3), else not stated, never a market figure. */
export function commissionRow(rule: { rate_bp: number | null; basis: string | null } | null, amountCents: number | null): CardRow {
  const estimate = commissionEstimate(rule, amountCents);
  if (estimate.kind === "not_stated") return { label: "Our commission", value: "not stated", asStated: null };
  const points = rule!.rate_bp! / 100;
  return { label: "Our commission", value: money(estimate.cents), asStated: `estimate, ${points} ${points === 1 ? "point" : "points"}` };
}

/** Under the cards: "Most cash: Harbor, $58,800 · Lowest total cost: Pinecrest, $0.18 per $1", over the offers in the client's hand. */
export function comparisonLine(offers: { lender: string; netCents: number | null; costPerDollar: number | null }[]): string | null {
  const most = offers.filter((o) => o.netCents !== null).reduce<(typeof offers)[number] | null>((best, o) => (best === null || o.netCents! > best.netCents! ? o : best), null);
  const lowest = offers.filter((o) => o.costPerDollar !== null).reduce<(typeof offers)[number] | null>((best, o) => (best === null || o.costPerDollar! < best.costPerDollar! ? o : best), null);
  const parts = [...(most ? [`Most cash: ${most.lender}, ${money(most.netCents!)}`] : []), ...(lowest ? [`Lowest total cost: ${lowest.lender}, ${perDollar(lowest.costPerDollar!)}`] : [])];
  return parts.length > 0 ? parts.join(" · ") : null;
}
