// The offer figures as the lender states them (Task F1-2b, funding spec §17.6 R5 and R6, §18.2): cost per $1 (computed), the commission
// estimate from the lender agreement's rule, and a number over the lender's text ("as stated" under it).
import { expect, test } from "vitest";
import { feeCents } from "@/lib/funding/money";
import { commissionEstimate, costPerDollar, numberOverText, type OfferFigures, statedPairs } from "@/lib/funding/offers";
import { LINK_COPY } from "@/lib/funding/templates";

const MCA = { amount_cents: 5_000_000, net_disbursed_cents: 4_850_000, total_repayment_cents: 6_000_000 } as OfferFigures;

test("cost per $1 is the total cost over the amount, labelled computed", () => {
  expect(costPerDollar(MCA)).toEqual({ value: 0.23, label: "computed" }); // $11,500 of total cost on $50,000
  expect(costPerDollar({ ...MCA, total_repayment_cents: 5_800_000 })).toEqual({ value: 0.19, label: "computed" });
});

test("no cost per $1 without the total cost or a positive amount", () => {
  expect(costPerDollar({ ...MCA, net_disbursed_cents: null })).toBeNull();
  expect(costPerDollar({ ...MCA, total_repayment_cents: null })).toBeNull();
  expect(costPerDollar({ ...MCA, amount_cents: null })).toBeNull();
  expect(costPerDollar({ ...MCA, amount_cents: 0 })).toBeNull();
});

test("the commission estimate is the rule's rate on the offer amount when its basis is the funded amount, rounded as Mark funded rounds", () => {
  expect(commissionEstimate({ rate_bp: 600, basis: "funded_amount" }, 5_000_000)).toEqual({ kind: "estimate", cents: 300_000 });
  expect(commissionEstimate({ rate_bp: 333, basis: "funded_amount" }, 1_000_050)).toEqual({ kind: "estimate", cents: feeCents(1_000_050, 333) });
  expect(feeCents(1_000_050, 333)).toBe(33_302); // 33,301.665 cents, half up
});

test("otherwise the commission is not stated: no rule, no rate, another basis, or no offer amount; never a market figure", () => {
  const notStated = { kind: "not_stated" };
  expect(commissionEstimate(null, 5_000_000)).toEqual(notStated);
  expect(commissionEstimate({ rate_bp: null, basis: "funded_amount" }, 5_000_000)).toEqual(notStated);
  expect(commissionEstimate({ rate_bp: 600, basis: "net_disbursed" }, 5_000_000)).toEqual(notStated);
  expect(commissionEstimate({ rate_bp: 600, basis: "other" }, 5_000_000)).toEqual(notStated);
  expect(commissionEstimate({ rate_bp: 600, basis: null }, 5_000_000)).toEqual(notStated);
  expect(commissionEstimate({ rate_bp: 600, basis: "funded_amount" }, null)).toEqual(notStated);
});

test("a number over the lender's text: the number shows and the text goes under it as stated; with no number, the text alone", () => {
  expect(numberOverText("$1,500.00", "Origination 3%")).toEqual({ value: "$1,500.00", asStated: "Origination 3%" });
  expect(numberOverText("$1,500.00", "  ")).toEqual({ value: "$1,500.00", asStated: null });
  expect(numberOverText(null, " Origination 3% ")).toEqual({ value: "Origination 3%", asStated: null });
  expect(numberOverText(null, null)).toEqual({ value: null, asStated: null });
});

test("the four pairs: lender fees over the fees text, holdback over its text, the factor over the rate text, the term in months over the term as stated", () => {
  const pairs = statedPairs({
    lender_fees_cents: 150_000, fees_text: "Origination 3%", holdback_bp: 1_250, holdback_text: "12.5% of card sales", factor_rate: 1.35, rate_text: "1.35 factor",
    term_months: 7, term_text: "140 business days",
  });
  expect(pairs).toEqual({
    fees: { value: "$1,500.00", asStated: "Origination 3%" },
    holdback: { value: "12.5%", asStated: "12.5% of card sales" },
    rate: { value: "1.35", asStated: "1.35 factor" },
    term: { value: `7 ${LINK_COPY.monthsUnit}`, asStated: "140 business days" },
  });
  const textOnly = statedPairs({
    lender_fees_cents: null, fees_text: null, holdback_bp: null, holdback_text: "10%", factor_rate: null, rate_text: null, term_months: 1, term_text: null,
  });
  expect(textOnly).toEqual({
    fees: { value: null, asStated: null },
    holdback: { value: "10%", asStated: null },
    rate: { value: null, asStated: null },
    term: { value: `1 ${LINK_COPY.monthUnit}`, asStated: null },
  });
});
