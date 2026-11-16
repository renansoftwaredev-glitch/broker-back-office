import { describe, expect, test } from "vitest";
import { agreedFeeScope, agreementSignedAt, type CardFigures, commissionRow, comparisonLine, feeRow, feeTerms, noFeeFor, offerCardRows } from "@/components/funding/deal/offer-rows";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { MONEY_WORDS } from "@/lib/funding/money";
import { comparisonRows, costPerDollar, OFFER_WORDS, offerView } from "@/lib/funding/offers";

// F1-6b (spec §17.1 phase 5, §17.6 R5, R6, §18.2): an offer card's rows as the lender states them, a number over the lender's own words
// ("as stated"), the computed total cost with its cost per $1, one line for what the lender leaves out, the fee and commission rows for
// money-grant holders, and the line under the cards.

const figures = (over: Partial<CardFigures> = {}): CardFigures => ({
  amount_cents: 6_000_000,
  net_disbursed_cents: 5_880_000,
  total_repayment_cents: 7_920_000,
  term_months: 7,
  payment_cents: 56_571,
  payment_frequency: "each business day",
  fees_text: null,
  prepayment_text: null,
  personal_guarantee: null,
  collateral_text: null,
  holdback_text: "None, fixed payment",
  rate_text: "1.32 factor",
  expires_on: "2026-11-11",
  lender_fees_cents: null,
  payoff_cents: null,
  term_text: null,
  factor_rate: null,
  apr_bp: null,
  apr_basis: null,
  holdback_bp: null,
  payment_every: null,
  ...over,
});
const said = (f: CardFigures) => {
  const out = offerCardRows(f);
  return { rows: out.rows.map((r) => `${r.label}: ${r.value}${r.asStated ? ` (${r.asStated})` : ""}`), notStated: out.notStated };
};

describe("the rows", () => {
  test("today's figures: the stated ones in a client's reading order, the total cost with its cost per $1, the rest in one line", () =>
    expect(said(figures())).toEqual({
      rows: [
        "Amount: $60,000",
        "Total payback: $79,200",
        "Payment: $565.71 · each business day",
        "Term: 7 months",
        "Rate or factor: 1.32 factor",
        "Holdback: None, fixed payment",
        "Total cost (computed): $20,400 · $0.34 per $1",
      ],
      notStated: ["fees", "APR", "paying early", "personal guarantee", "collateral or lien (UCC)"],
    }));

  test("the new figures: the number shows, the lender's words go under it as stated; payoff only when stated", () =>
    expect(
      said(
        figures({
          lender_fees_cents: 120_000,
          fees_text: "Origination 2%",
          payoff_cents: 840_000,
          factor_rate: 1.32,
          term_text: "140 business days",
          apr_bp: 4599,
          apr_basis: "estimate",
          holdback_bp: 1250,
          holdback_text: "12.5% of card sales",
          prepayment_text: "No discount for paying early",
          personal_guarantee: true,
        }),
      ).rows,
    ).toEqual([
      "Amount: $60,000",
      "Lender fees: $1,200 (as stated: Origination 2%)",
      "Pays off a current advance: $8,400", // C566 (1): the form's words
      "Total payback: $79,200",
      "Payment: $565.71 · each business day",
      "Term: 7 months (as stated: 140 business days)",
      "Factor: 1.32 (as stated: 1.32 factor)",
      "APR estimate, as stated: 45.99%",
      "Holdback: 12.5% (as stated: 12.5% of card sales)",
      "Paying early: No discount for paying early",
      "Personal guarantee: Yes",
      // F2-1, EN868: $58,800 is the amount less the fees only, typed before the $8,400 payoff, so no figure
      `Total cost (computed): ${OFFER_WORDS.figuresDoNotAddUp}`,
    ]));

  // F2-1 (spec §4): $60,000, $1,200 fees, $8,400 payoff, $81,000 payback, $50,400 net
  test("F2-1: an offer that pays off a current advance: the payoff is no cost; figures that do not add up show no figure", () => {
    const payoff = figures({ lender_fees_cents: 120_000, payoff_cents: 840_000, total_repayment_cents: 8_100_000, net_disbursed_cents: 5_040_000 });
    expect(said(payoff).rows.at(-1)).toBe("Total cost (computed): $22,200 · $0.37 per $1");
    // EN868: the net typed before the payoff ($58,800) shows the line, never the cheaper $13,800; fix round 2 (EN876): with the fees blank
    // too, as $58,800 and the $8,400 payoff are more than the $60,000
    expect(said({ ...payoff, net_disbursed_cents: 5_880_000 }).rows.at(-1)).toBe(
      `Total cost (computed): ${OFFER_WORDS.figuresDoNotAddUp}`,
    );
    expect(said({ ...payoff, net_disbursed_cents: 5_880_000, lender_fees_cents: null }).rows.at(-1)).toBe(`Total cost (computed): ${OFFER_WORDS.figuresDoNotAddUp}`);
    // fix round 1 (EN873, concern 4): no payback, no total to check: today's words, even with that net
    expect(said({ ...payoff, net_disbursed_cents: 5_880_000, total_repayment_cents: null }).rows.at(-1)).toBe(
      "Total cost (computed): cannot be worked out: a figure it needs is not stated",
    );
    expect(said({ ...payoff, total_repayment_cents: 5_800_000 }).rows.at(-1)).toBe( // under zero
      `Total cost (computed): ${OFFER_WORDS.figuresDoNotAddUp}`,
    );
  });

  // F2-2a (spec §9.2): How often in words, with the monthly figure under the payment; the old free text shows until How often is set
  test("F2-2a: the payment row: How often, and about a month under it", () => {
    const row = (f: CardFigures) => said(f).rows.find((r) => r.startsWith("Payment:"));
    expect(row(figures({ payment_cents: 38_900, payment_every: "daily", payment_frequency: null }))).toBe(
      "Payment: $389 · Daily (business days) (About $8,169 a month · payment × payments in an average month, an estimate)",
    );
    expect(row(figures({ payment_cents: 38_900, payment_every: "weekly" }))).toBe( // How often set: it wins over the old words
      "Payment: $389 · Weekly (About $1,685.67 a month · payment × payments in an average month, an estimate)",
    );
    expect(row(figures())).toBe("Payment: $565.71 · each business day"); // no How often yet: no monthly figure
    expect(row(figures({ payment_cents: null, payment_every: "monthly", payment_frequency: null }))).toBe("Payment: Monthly");
  });

  test("an APR the lender states; a total cost it does not allow", () => {
    expect(said(figures({ apr_bp: 3500, apr_basis: "stated" })).rows).toContain("APR: 35%");
    expect(said(figures({ net_disbursed_cents: null })).rows.at(-1)).toBe("Total cost (computed): cannot be worked out: a figure it needs is not stated");
    expect(said(figures({ amount_cents: null })).rows.at(-1)).toBe("Total cost (computed): $20,400");
  });
});

describe("the fee and commission rows (money grant only; the view leaves them out for others)", () => {
  test("the agreed fee from the client's fee terms, on this offer", () => {
    expect(feeTerms({ fee_bp: 300, fee_basis: "funded_amount" })).toEqual({ bp: 300, basis: "funded_amount" });
    expect(feeTerms({ fee_cents: 150_000 })).toEqual({ cents: 150_000 });
    expect(feeTerms({ fee_bp: 9000, fee_basis: "funded_amount" })).toBeNull(); // more than 50%: not a fee the scope check allows
    expect(feeTerms({})).toBeNull();
    expect(feeRow({ bp: 300, basis: "funded_amount" }, figures())).toEqual({ label: "Our fee, as agreed", value: "$1,800", asStated: "3% of the amount funded" });
    expect(feeRow({ bp: 250, basis: "net_disbursed" }, figures())).toEqual({ label: "Our fee, as agreed", value: "$1,470", asStated: "2.5% of the net disbursed" });
    expect(feeRow({ cents: 150_000 }, figures())).toEqual({ label: "Our fee, as agreed", value: "$1,500", asStated: "an amount" });
    expect(feeRow({ bp: 300, basis: "funded_amount" }, figures({ amount_cents: null })).value).toBe("cannot be worked out: the lender does not state the amount");
    expect(feeRow(null, figures())).toEqual({ label: "Our fee, as agreed", value: "No fee agreed", asStated: null });
  });

  test("our commission: an estimate from the agreement's rule, else not stated", () => {
    expect(commissionRow({ rate_bp: 600, basis: "funded_amount" }, 6_000_000)).toEqual({ label: "Our commission", value: "$3,600", asStated: "estimate, 6 points" });
    expect(commissionRow({ rate_bp: 100, basis: "funded_amount" }, 6_000_000).asStated).toBe("estimate, 1 point");
    expect(commissionRow({ rate_bp: 600, basis: "payback" }, 6_000_000)).toEqual({ label: "Our commission", value: "not stated", asStated: null });
    expect(commissionRow(null, 6_000_000).value).toBe("not stated");
  });
});

test("under the cards: the most cash and the lowest total cost", () => {
  const offers = [
    { lender: "Harbor", netCents: 5_880_000, costPerDollar: 0.34 },
    { lender: "Pinecrest", netCents: 4_900_000, costPerDollar: 0.18 },
  ];
  expect(comparisonLine(offers)).toBe("Most cash: Harbor, $58,800 · Lowest total cost: Pinecrest, $0.18 per $1");
  expect(comparisonLine([{ lender: "Harbor", netCents: null, costPerDollar: 0.3 }])).toBe("Lowest total cost: Harbor, $0.30 per $1");
  expect(comparisonLine([])).toBeNull();
});

test("F2-1: the line under the cards names the offer that pays off an advance as the lowest total cost when it is", () => {
  const harbor = figures({ payoff_cents: 840_000, total_repayment_cents: 8_100_000, net_disbursed_cents: 5_040_000 }); // $0.37 per $1
  const pinecrest = figures({ total_repayment_cents: 8_280_000 }); // $24,000: $0.40 per $1
  const line = comparisonLine([harbor, pinecrest].map((f, i) => ({ lender: ["Harbor", "Pinecrest"][i]!, netCents: f.net_disbursed_cents, costPerDollar: costPerDollar(f)?.value ?? null })));
  expect(line).toBe("Most cash: Pinecrest, $58,800 · Lowest total cost: Harbor, $0.37 per $1");
});

// F2-1 fix round 1 (EN873, concern 2): §4's line asks staff to check the figures; the client is told we are checking them
const early = figures({ lender_fees_cents: 120_000, payoff_cents: 840_000, total_repayment_cents: 8_100_000, net_disbursed_cents: 5_880_000 });
const onLink = (f: CardFigures) => offerView({ ...f, id: 1, lender: null, disclosure_document_id: null, client_choice: null, expired: false });

test("F2-1 fix round 1: on the client's link, figures that do not add up show no figure and say we are checking them", () => {
  const checking = { label: LINK_COPY.figureTotalCost, value: "We are checking these figures with the lender." };
  expect(onLink(early).figures.at(-1)).toEqual(checking); // a net typed before the payoff
  expect(onLink({ ...early, net_disbursed_cents: 5_040_000, total_repayment_cents: 5_800_000 }).figures.at(-1)).toEqual(checking); // under zero
  expect(LINK_COPY.figuresChecking).toBe(checking.value);
  expect(claimProblems(LINK_COPY.figuresChecking)).toEqual([]);
  expect(JSON.stringify(onLink(early))).not.toContain(OFFER_WORDS.figuresDoNotAddUp);
});

test("F2-1 fix round 1: the staff screens keep §4's line", () => {
  expect(said(early).rows.at(-1)).toBe(`Total cost (computed): ${OFFER_WORDS.figuresDoNotAddUp}`); // the deal's offer cards
  expect(comparisonRows([early], OFFER_WORDS.figuresDoNotAddUp, MONEY_WORDS.net, OFFER_WORDS.payoff).at(-1)!.values).toEqual([OFFER_WORDS.figuresDoNotAddUp]); // the submission's offer list
});

test("F2-1: offerView carries the fixed total cost to the client's link", () => {
  const view = offerView({ ...figures({ payoff_cents: 840_000, total_repayment_cents: 8_100_000, net_disbursed_cents: 5_040_000 }), id: 1, lender: null, disclosure_document_id: null, client_choice: null, expired: false });
  expect(view.figures.at(-1)).toEqual({ label: LINK_COPY.figureTotalCost, value: "$22,200.00" });
  expect(view.stated.payoffCents).toBe(840_000);
});

test("every label and word passes the claims check", () => {
  const out = offerCardRows(figures({ apr_bp: 4599, apr_basis: "estimate", lender_fees_cents: 1, factor_rate: 1.2, holdback_bp: 10 }));
  const words = [...out.rows.flatMap((r) => [r.label, r.value, r.asStated ?? ""]), ...out.notStated, commissionRow({ rate_bp: 600, basis: "funded_amount" }, 1).asStated!];
  expect(words.flatMap((w) => claimProblems(w))).toEqual([]);
});

// Fix round 1 (M7): the fee terms as Mark funded reads them (private.authorization_in_force): the contact's newest fee terms in force,
// on any deal, so the card and the invoice agree
test("the agreed fee: the contact's newest fee terms in force, on any deal", () => {
  const grant = (id: number, at: string, scope: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ id, contact_id: 7, opportunity_id: 1, kind: "fee_terms", status: "granted", revokes_id: null, captured_at: at, scope, ...over });
  const older = grant(1, "2026-10-01T15:00:00Z", { fee_bp: 300, fee_basis: "funded_amount" });
  const newerOtherDeal = grant(2, "2026-10-05T15:00:00Z", { fee_cents: 150_000 }, { opportunity_id: 2 });
  expect(agreedFeeScope([older, newerOtherDeal])).toEqual({ fee_cents: 150_000 });
  const revoked = { ...newerOtherDeal, id: 3, status: "revoked", revokes_id: 2, captured_at: "2026-10-06T15:00:00Z", scope: {} };
  // FR25: a revocation withdraws every earlier grant of its kind for the contact; a grant after it counts again
  expect(agreedFeeScope([older, newerOtherDeal, revoked])).toBeNull();
  expect(agreedFeeScope([older, newerOtherDeal, revoked, grant(4, "2026-10-07T15:00:00Z", { fee_bp: 250, fee_basis: "net_disbursed" })])).toEqual({ fee_bp: 250, fee_basis: "net_disbursed" });
  expect(agreedFeeScope([{ ...older, kind: "data_sharing" }])).toBeNull();
});

// F2-B (§5.2 (b)): the fee agreement is signed while a grant whose scope is the agreement's is in force for the contact, on any deal
test("F2-B: when the contact signed the fee agreement: the newest agreement grant in force, on any deal; another fee is not it", () => {
  const terms = { fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 };
  const grant = (id: number, at: string, scope: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ id, contact_id: 7, opportunity_id: 1, kind: "fee_terms", status: "granted", revokes_id: null, captured_at: at, scope, ...over });
  const signed = grant(1, "2026-10-30T15:00:00Z", terms);
  expect(agreementSignedAt([signed])).toBe("2026-10-30T15:00:00Z");
  expect(agreementSignedAt([grant(2, "2026-10-31T15:00:00Z", { fee_bp: 300, fee_basis: "funded_amount" })])).toBeNull();
  expect(agreementSignedAt([signed, { ...signed, id: 3, status: "revoked", revokes_id: 1, captured_at: "2026-11-01T15:00:00Z" }])).toBeNull();
  expect(agreementSignedAt([])).toBeNull();
  // EN901 (I1): an older 3% fee revoked after the agreement was signed does not withdraw it
  const older = grant(5, "2026-10-01T15:00:00Z", { fee_bp: 300, fee_basis: "funded_amount" });
  const olderRevoked = grant(6, "2026-11-02T15:00:00Z", { fee_bp: 300, fee_basis: "funded_amount" }, { status: "revoked", revokes_id: 5 });
  expect(agreementSignedAt([older, signed, olderRevoked])).toBe("2026-10-30T15:00:00Z");
});

// Fix round 2 (EN731, re-review N5): never a fee where Mark funded bills none: SBA, card products, a lender whose agreement bars an extra
// client fee (noFeeReason, as deal_mark_funded decides it)
test("no fee on an offer Mark funded bills none for (N5)", () => {
  expect(noFeeFor({ product: "SBA", custom: {}, lenderBarsFee: null })).toBe("sba");
  expect(noFeeFor({ product: "Merchant cash advance", custom: { sba_deal: true }, lenderBarsFee: null })).toBe("sba");
  expect(noFeeFor({ product: "0% card", custom: {}, lenderBarsFee: null })).toBe("card_product");
  expect(noFeeFor({ product: "Term loan", custom: { card_product: true }, lenderBarsFee: false })).toBe("card_product");
  expect(noFeeFor({ product: "Merchant cash advance", custom: {}, lenderBarsFee: true })).toBe("lender_bars_fee");
  expect(noFeeFor({ product: "Merchant cash advance", custom: {}, lenderBarsFee: null })).toBeNull();
  expect(feeRow({ bp: 300, basis: "funded_amount" }, figures(), "sba")).toEqual({ label: "Our fee, as agreed", value: "No fee", asStated: "SBA deals carry no automatic fee." });
  expect(feeRow({ bp: 300, basis: "funded_amount" }, figures(), "lender_bars_fee")).toEqual({ label: "Our fee, as agreed", value: "No fee", asStated: "The lender's agreement bars an extra client fee." });
  expect(feeRow({ bp: 300, basis: "funded_amount" }, figures(), null).value).toBe("$1,800");
});
