import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Decisions, stips and offers on a funding deal, and the client's offers on the link (Funding Task 25, spec §5.6, §7; rulings FR47, FR48).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));
// The vault's KEK and Storage: the route only asks them for the data key and a signed URL.
vi.mock("@/lib/vault/server", () => ({
  openDataKey: vi.fn(async () => new Uint8Array(32).fill(7)),
  signedDownload: vi.fn(async (clientId: number, path: string) => `https://storage.test/${clientId}/${path.split("/")[1]}?signed`),
}));

import { readFileSync } from "node:fs";
import { globSync } from "node:fs";
import { POST as offersRoute } from "@/app/(public)/d/[token]/offers/route";
import { SubmissionsPanel, type SubmissionRow } from "@/components/funding/submissions-panel";
import { OfferForm, type OfferRow } from "@/components/funding/offer-form";
import { MONEY_WORDS } from "@/lib/funding/money";
import { openDataKey, signedDownload } from "@/lib/vault/server";
import { LinkPage } from "@/components/funding/link-page";
import { askClientForStip, askClientForStips, deleteStip, publishOffer, saveOffer, saveStip, setSubmissionStatus } from "@/lib/actions/offers";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { claimProblems } from "@/lib/funding/claims";
import {
  CHOICE_FIRST, clocks, comparisonOffers, comparisonRows, computedTotalCost, costPerDollar, DECLINE_CODE_WORDS, figuresDoNotAddUp, netIfAddsUp, NO_DISCLOSURE_CHOICES, NO_DISCLOSURE_WORDS, OFFER_WORDS, type OfferFigures, offerView,
  STIP_STATUS_WORDS, stipDeletable,
} from "@/lib/funding/offers";
import { LINK_COPY } from "@/lib/funding/templates";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { scopedDb } from "@/lib/sync/scoped-db";
import { toBase64 } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { linkOfferFigures, linkView } from "@/lib/vault/link";
import type { Database } from "@/lib/database.types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fake, FakeSupabase, failure, textOf } from "../actions/fake-supabase";

const NONE: OfferFigures = {
  amount_cents: null, net_disbursed_cents: null, total_repayment_cents: null, term_months: null, payment_cents: null, payment_frequency: null, fees_text: null,
  prepayment_text: null, personal_guarantee: null, collateral_text: null, holdback_text: null, rate_text: null, expires_on: null, payoff_cents: null,
  lender_fees_cents: null,
};
// a merchant cash advance as a lender states it: no term, a factor and a holdback in its own words
const MCA: OfferFigures = {
  ...NONE, amount_cents: 5_000_000, net_disbursed_cents: 4_850_000, total_repayment_cents: 6_000_000, payment_frequency: "Daily, business days",
  holdback_text: "10% of daily card sales", rate_text: "1.20 factor", fees_text: "Origination 3%", personal_guarantee: true, expires_on: "2026-10-30",
};

beforeEach(() => {
  fake.reset();
  vi.restoreAllMocks();
  admin.client = fake.client(); // the actions issue a new link's token with the service role (Task 84c); the route tests set their own
});

// ---------------------------------------------------------------- the figures (pure)

test("total cost is computed from the lender's figures and labelled computed", () =>
  expect(computedTotalCost({ total_repayment_cents: 6_000_000, net_disbursed_cents: 4_850_000 } as OfferFigures)).toEqual({ value: 1_150_000, label: "computed" }));

test("no total cost unless both figures it needs are stated", () => {
  expect(computedTotalCost({ ...MCA, net_disbursed_cents: null })).toBeNull();
  expect(computedTotalCost({ ...MCA, total_repayment_cents: null })).toBeNull();
  expect(computedTotalCost({ ...NONE, total_repayment_cents: 0, net_disbursed_cents: 0 })).toEqual({ value: 0, label: "computed" });
});

// F2-1 (funding F-2 spec §4): an offer that pays off a current advance: $60,000, $1,200 fees, $8,400 payoff, $81,000 payback, $50,400 net
const PAYOFF: OfferFigures = { ...NONE, amount_cents: 6_000_000, lender_fees_cents: 120_000, net_disbursed_cents: 5_040_000, total_repayment_cents: 8_100_000, payoff_cents: 840_000 };
// fix round 2 (EN876): the rows as staff read them and as the client's link reads them (offerView)
const staffRows = (offers: OfferFigures[]) => comparisonRows(offers, OFFER_WORDS.figuresDoNotAddUp, MONEY_WORDS.net);
const linkRows = (offers: OfferFigures[]) => comparisonRows(offers, LINK_COPY.figuresChecking, LINK_COPY.figureNetDisbursed);
const STAFF_LINE = "The lender's figures do not add up. Check the amount, fees, payoff, payback and cash received.";

test("F2-1: total cost takes off the payoff of a current advance; cost per $1 is worked out on it", () => {
  expect(computedTotalCost(PAYOFF)).toEqual({ value: 2_220_000, label: "computed" }); // not the $30,600 shown before
  expect(costPerDollar(PAYOFF)).toEqual({ value: 0.37, label: "computed" });
  expect(computedTotalCost({ ...PAYOFF, payoff_cents: null })).toEqual({ value: 3_060_000, label: "computed" }); // no payoff: today's result
  expect(computedTotalCost({ ...MCA, payoff_cents: null })).toEqual({ value: 1_150_000, label: "computed" });
});

test("F2-1: a negative total cost gives null, and so does a missing payback or net, payoff or not", () => {
  expect(computedTotalCost({ ...PAYOFF, total_repayment_cents: 5_800_000 })).toBeNull(); // $58,000 − $50,400 − $8,400 < 0
  expect(costPerDollar({ ...PAYOFF, total_repayment_cents: 5_800_000 })).toBeNull();
  expect(figuresDoNotAddUp({ ...PAYOFF, total_repayment_cents: 5_800_000 })).toBe(true);
  expect(computedTotalCost({ ...PAYOFF, total_repayment_cents: 5_880_000 })).toEqual({ value: 0, label: "computed" });
  expect(computedTotalCost({ ...PAYOFF, total_repayment_cents: null })).toBeNull();
  expect(computedTotalCost({ ...PAYOFF, net_disbursed_cents: null })).toBeNull();
});

// F2-1, EN868: the net is the cash received after the lender's fees and any payoff. §4's check, with the amount, the fees, the payoff and
// the net all stated: the net is the amount less the fees and the payoff; else the payoff fix would show a net typed before the payoff as a
// cheaper offer
test("F2-1, EN868: the consistent case: the net is the amount less the fees and the payoff, so $22,200 and $0.37", () => {
  expect(PAYOFF.amount_cents! - PAYOFF.lender_fees_cents! - PAYOFF.payoff_cents!).toBe(PAYOFF.net_disbursed_cents);
  expect(computedTotalCost(PAYOFF)).toEqual({ value: 2_220_000, label: "computed" });
  expect(costPerDollar(PAYOFF)).toEqual({ value: 0.37, label: "computed" });
});

test("F2-1, EN868: a net typed before the payoff ($58,800 with an $8,400 payoff) gives no total cost and no cost per $1", () => {
  const early = { ...PAYOFF, net_disbursed_cents: 5_880_000 };
  expect(computedTotalCost(early)).toBeNull(); // not the $13,800 that would show the client a cheaper offer
  expect(costPerDollar(early)).toBeNull();
  expect(figuresDoNotAddUp(early)).toBe(true);
  expect(staffRows([early]).at(-1)!.values).toEqual([STAFF_LINE]);
  expect(computedTotalCost({ ...PAYOFF, payoff_cents: 0 })).toBeNull(); // a payoff stated as 0: $50,400 is not $60,000 less $1,200
});

test("F2-1 fix round 2: §4's check is skipped when any of the four is not stated", () => {
  expect(computedTotalCost({ ...PAYOFF, payoff_cents: null })).toEqual({ value: 3_060_000, label: "computed" }); // no payoff
  expect(computedTotalCost({ ...PAYOFF, lender_fees_cents: null, net_disbursed_cents: 5_000_000 })).toEqual({ value: 2_260_000, label: "computed" }); // no fees
  expect(computedTotalCost({ ...PAYOFF, amount_cents: null, net_disbursed_cents: 5_880_000 })).toEqual({ value: 1_380_000, label: "computed" }); // no amount
  expect(figuresDoNotAddUp({ ...PAYOFF, payoff_cents: null })).toBe(false);
});

// EN876's ruling: with the amount, the net and the payoff stated, the net and the payoff together are never more than the amount, whatever
// the fees (they are never below 0), so a net typed before the payoff is caught with the fees blank too
test("F2-1 fix round 2: a net and payoff together over the amount do not add up, fees stated or not", () => {
  const noFees = { ...PAYOFF, lender_fees_cents: null, net_disbursed_cents: 5_880_000 }; // $58,800 + $8,400 > $60,000
  expect(figuresDoNotAddUp(noFees)).toBe(true);
  expect(computedTotalCost(noFees)).toBeNull(); // not $13,800
  expect(costPerDollar(noFees)).toBeNull();
  expect(computedTotalCost({ ...noFees, net_disbursed_cents: 5_160_000 })).toEqual({ value: 2_100_000, label: "computed" }); // exactly $60,000
});

test("F2-1 fix round 2: a payoff larger than the amount, a net equal to the amount with no fees, a zero amount with a payoff", () => {
  const larger = { ...NONE, amount_cents: 6_000_000, payoff_cents: 7_000_000, net_disbursed_cents: 0, total_repayment_cents: 8_100_000 };
  expect(figuresDoNotAddUp(larger)).toBe(true);
  expect(computedTotalCost(larger)).toBeNull();
  expect(computedTotalCost({ ...larger, lender_fees_cents: 0 })).toBeNull();
  const whole = { ...NONE, amount_cents: 6_000_000, lender_fees_cents: 0, payoff_cents: 0, net_disbursed_cents: 6_000_000, total_repayment_cents: 7_800_000 };
  expect(computedTotalCost(whole)).toEqual({ value: 1_800_000, label: "computed" });
  expect(costPerDollar(whole)).toEqual({ value: 0.3, label: "computed" });
  expect(computedTotalCost({ ...whole, payoff_cents: null })).toEqual({ value: 1_800_000, label: "computed" });
  const zero = { ...NONE, amount_cents: 0, payoff_cents: 840_000, net_disbursed_cents: 0, total_repayment_cents: 1_000_000 };
  expect(figuresDoNotAddUp(zero)).toBe(true);
  expect(computedTotalCost(zero)).toBeNull();
  expect(costPerDollar(zero)).toBeNull();
});

// F2-1 fix round 1 (EN873, concern 4): the net check applies only when there is a total to show
test("F2-1 fix round 1: with no payback there is no total to check, so the row says it cannot be worked out", () => {
  const noPayback = { ...PAYOFF, net_disbursed_cents: 5_880_000, total_repayment_cents: null }; // its net check would fail
  expect(figuresDoNotAddUp(noPayback)).toBe(false);
  expect(computedTotalCost(noPayback)).toBeNull();
  expect(staffRows([noPayback]).at(-1)!.values).toEqual([null]); // the screens say LINK_COPY.notComputed
});

// fix round 2 (EN876, minor 4): "Most cash" skips an offer whose figures do not add up
test("F2-1 fix round 2: the net that Most cash reads is null for figures that do not add up", () => {
  expect(netIfAddsUp(PAYOFF)).toBe(5_040_000);
  expect(netIfAddsUp({ ...PAYOFF, net_disbursed_cents: 5_880_000 })).toBeNull();
  expect(netIfAddsUp({ ...PAYOFF, total_repayment_cents: null, net_disbursed_cents: 5_880_000 })).toBe(5_880_000); // no total: nothing to check
});

test("F2-1 fix round 2: the offer form and the staff offer list call the net Cash received (net), with its hint", () => {
  const sub: SubmissionRow = {
    id: 61, lender: "Example Capital (Demo)", product: "Merchant cash advance", channel: "portal", status: "offer", packaged: "Oct 10, 2026", sent: "Oct 10, 2026",
    pack: null, decline: null, clocks: [], stips: [],
    offers: [{ id: 9, figures: PAYOFF, basis_amount_cents: null, published: true, choice: null, disclosure: null, reason: null }],
  };
  const text = textOf(renderToStaticMarkup(createElement(SubmissionsPanel, { business: "Acme", answers: [], canOpen: true, rows: [sub], disclosures: [], names: { business: "B", firstName: "R" } })));
  expect(MONEY_WORDS.net).toBe("Cash received (net)");
  expect(MONEY_WORDS.netHint).toBe("What lands in the bank account, after the lender's fees and any payoff.");
  expect(text).toContain(`${MONEY_WORDS.net} $50,400.00`); // the staff offer list, as staff name it
  expect(text).toContain(MONEY_WORDS.netHint); // the form's field
  for (const words of ["Net disbursed", LINK_COPY.figureNetDisbursed, "business's"]) expect(text).not.toContain(words);
});

// fix round 2 (EN876, important 4): the form works out the figures as typed and warns under the net field; it never refuses them
test("F2-1 fix round 2: the offer form warns under the net when the figures do not add up, and only then", () => {
  const row = (figures: OfferFigures): OfferRow => ({
    id: 3, figures, stated: { lender_fees_cents: figures.lender_fees_cents, payoff_cents: figures.payoff_cents, factor_rate: null, holdback_bp: null, term_text: null, apr_bp: null, apr_basis: null },
    basis_amount_cents: null, published: false, choice: null, disclosure: null, reason: null,
  });
  const html = (figures: OfferFigures) => renderToStaticMarkup(createElement(OfferForm, { submissionId: 61, offer: row(figures) }));
  const warned = html({ ...PAYOFF, net_disbursed_cents: 5_880_000 });
  const text = textOf(warned);
  expect(text.indexOf(STAFF_LINE)).toBeGreaterThan(text.indexOf(MONEY_WORDS.netHint)); // under the net field
  expect(text.indexOf(STAFF_LINE)).toBeLessThan(text.indexOf("Total repayment or purchased amount"));
  expect(textOf(warned.match(/<p role="status"[^>]*>[^<]*<\/p>/g)!.join(" "))).toContain(STAFF_LINE); // said politely, as it changes
  expect(warned).not.toContain('aria-invalid="true"'); // a warning, not a refusal
  expect(textOf(html(PAYOFF))).not.toContain(STAFF_LINE);
  expect(textOf(renderToStaticMarkup(createElement(OfferForm, { submissionId: 61, offer: null })))).not.toContain(STAFF_LINE);
});

test("F2-1: cost per $1 is rounded to the cent, half up (G3)", () => {
  expect(costPerDollar({ ...NONE, amount_cents: 1_000, net_disbursed_cents: 995, total_repayment_cents: 1_000 })?.value).toBe(0.01); // 0.5 cents
  expect(costPerDollar({ ...NONE, amount_cents: 1_000, net_disbursed_cents: 996, total_repayment_cents: 1_000 })?.value).toBe(0); // 0.4 cents
  expect(costPerDollar({ ...NONE, amount_cents: 200, net_disbursed_cents: 100, total_repayment_cents: 173 })?.value).toBe(0.37); // 36.5 cents
});

test("F2-1: figures that give a negative total cost show no figure, and say so", () => {
  const rows = staffRows([{ ...PAYOFF, total_repayment_cents: 5_800_000 }, PAYOFF, NONE]);
  expect(rows.at(-1)!.values).toEqual([STAFF_LINE, "$22,200.00", null]);
  // fix round 2 (EN876, important 1): §4's text, staff words (not link copy)
  expect(OFFER_WORDS.figuresDoNotAddUp).toBe(STAFF_LINE);
  expect(Object.hasOwn(LINK_COPY, "figuresDoNotAddUp")).toBe(false);
  expect(claimProblems(OFFER_WORDS.figuresDoNotAddUp)).toEqual([]);
});

// fix round 2 (EN876, minor 5): every view that shows the total also lists the payoff, after the amount, when an offer states one
test("F2-1 fix round 2: the rows list the payoff when an offer states one", () => {
  const rows = linkRows([PAYOFF, MCA]);
  expect(rows.map((r) => r.label).slice(0, 3)).toEqual([LINK_COPY.figureAmount, LINK_COPY.figurePayoff, LINK_COPY.figureNetDisbursed]);
  expect(rows.find((r) => r.label === LINK_COPY.figurePayoff)!.values).toEqual(["$8,400.00", LINK_COPY.notStated]);
  expect(linkRows([MCA]).some((r) => r.label === LINK_COPY.figurePayoff)).toBe(false);
  expect(staffRows([PAYOFF]).map((r) => r.label).slice(0, 3)).toEqual([LINK_COPY.figureAmount, LINK_COPY.figurePayoff, MONEY_WORDS.net]);
});

test("the comparison keeps the lender's text unchanged and says not stated for a missing figure", () => {
  const rows = linkRows([MCA, NONE]);
  const at = (label: string) => rows.find((r) => r.label === label)!;
  expect(at(LINK_COPY.figureHoldback).values).toEqual(["10% of daily card sales", LINK_COPY.notStated]);
  expect(at(LINK_COPY.figureRate).values).toEqual(["1.20 factor", LINK_COPY.notStated]);
  expect(at(LINK_COPY.figureFees).values).toEqual(["Origination 3%", LINK_COPY.notStated]);
  expect(at(LINK_COPY.figureAmount).values).toEqual(["$50,000.00", LINK_COPY.notStated]);
  expect(at(LINK_COPY.figureTotalRepayment).values).toEqual(["$60,000.00", LINK_COPY.notStated]);
  expect(at(LINK_COPY.figureTerm).values).toEqual([LINK_COPY.notStated, LINK_COPY.notStated]); // an MCA states no term: never filled in
  expect(at(LINK_COPY.figureGuarantee).values).toEqual([LINK_COPY.yes, LINK_COPY.notStated]);
  expect(at(LINK_COPY.figureExpires).values).toEqual(["Oct 30, 2026", LINK_COPY.notStated]);
  expect(linkRows([{ ...NONE, term_months: 1 }, { ...NONE, term_months: 18, personal_guarantee: false }]).find((r) => r.label === LINK_COPY.figureTerm)!.values).toEqual([
    `1 ${LINK_COPY.monthUnit}`,
    `18 ${LINK_COPY.monthsUnit}`,
  ]);
});

test("Total cost (computed) is the only computed row, last, and nothing computes an APR or a rate the lender did not state", () => {
  const rows = linkRows([MCA, NONE]);
  expect(rows.filter((r) => r.computed)).toEqual([{ label: LINK_COPY.figureTotalCost, values: ["$11,500.00", null], computed: true }]);
  expect(rows.at(-1)!.computed).toBe(true);
  expect(LINK_COPY.figureTotalCost).toBe("Total cost (computed)");
  const words = JSON.stringify(rows);
  expect(words).not.toMatch(/APR|annual percentage|interest/i);
  expect(rows.find((r) => r.label === LINK_COPY.figureRate)!.values).toEqual(["1.20 factor", LINK_COPY.notStated]); // as stated, never worked out
});

test("every figure label comes from LINK_COPY, and each passes the claims check", () => {
  const labels = new Set<string>(Object.values(LINK_COPY));
  for (const row of linkRows([MCA])) {
    expect(labels.has(row.label), row.label).toBe(true);
    expect(claimProblems(row.label)).toEqual([]);
  }
});

// F2-1 (spec §4, G2): the hint says the payoff comes off too (it replaces fix round 1's M9 wording)
test("F2-1: the total cost's hint, on the deal and on the link, says what is paid on top and names the payoff", () => {
  for (const note of [LINK_COPY.computedNote, OFFER_WORDS.computedHint]) {
    // fix round 2 (EN876, minor 2): neutral words, as personal funding uses the same screens
    expect(note).toBe(
      "Total cost (computed): what is paid back on top of the cash received and any advance this offer pays off. Worked out here; every other figure is the lender's.",
    );
    expect(note).not.toMatch(/business/i);
    expect(claimProblems(note)).toEqual([]);
  }
});

test("fix round 1, M7: two submissions to the same lender give each offer its own column, keyed by the offer", () => {
  const columns = comparisonOffers([
    { lender: "Example Capital (Demo)", sent: "Oct 1, 2026, 9:00 AM CDT", offers: [{ id: 4, figures: MCA }] },
    { lender: "Example Capital (Demo)", sent: "Oct 9, 2026, 9:00 AM CDT", offers: [{ id: 7, figures: NONE }, { id: 8, figures: MCA }] },
  ]);
  expect(columns.map((c) => [c.id, c.heading])).toEqual([
    [4, "Example Capital (Demo), sent Oct 1, 2026, 9:00 AM CDT, offer 1"],
    [7, "Example Capital (Demo), sent Oct 9, 2026, 9:00 AM CDT, offer 1"],
    [8, "Example Capital (Demo), sent Oct 9, 2026, 9:00 AM CDT, offer 2"],
  ]);
  expect(new Set(columns.map((c) => c.heading)).size).toBe(3);
});

test("fix round 1, M6: the fixes migration gives submissions already at an offer their offer time, from their decision", () => {
  const [file] = globSync("supabase/migrations/*_offer_choice_fixes.sql");
  expect(readFileSync(file!, "utf8")).toMatch(
    /update public\.submissions set offer_at = decided_at\s+where offer_at is null and decided_at is not null and status in \('offer', 'accepted', 'funded'\);/,
  );
});

test("offerView: the lender, whether a disclosure comes first, the figures in order and the client's choice", () => {
  const view = offerView({ ...MCA, id: 9, lender: "Example Capital (Demo)", disclosure_document_id: 31, client_choice: null, expired: false });
  expect(view).toMatchObject({ id: 9, lender: "Example Capital (Demo)", hasDisclosure: true, choice: null });
  expect(view.figures.map((f) => f.label)).toEqual(linkRows([MCA]).map((r) => r.label));
  expect(view.figures.at(-1)).toEqual({ label: LINK_COPY.figureTotalCost, value: "$11,500.00" });
  expect(offerView({ ...NONE, id: 2, lender: "L", disclosure_document_id: null, client_choice: "declined", expired: false })).toMatchObject({
    hasDisclosure: false,
    choice: "declined",
    figures: expect.arrayContaining([{ label: LINK_COPY.figureTotalCost, value: LINK_COPY.notComputed }]),
  });
});

// C445 (Task F1-2f, funding spec §13.2, §13.5, §17.6 R5): the client's offer carries F1-2b's figures as the lender states them, for F1-10's
// cards: lender fees, the payoff of a current advance, the term as stated, the factor, the APR with its basis, the holdback. Raw, as stated;
// none worked out, and nothing of the commission or the offer's basis amount (money grant).
const STATED = { lender_fees_cents: 150_000, payoff_cents: 2_000_000, term_text: "140 business days", factor_rate: 1.2, apr_bp: 4_550, apr_basis: "estimate", holdback_bp: 1_000 };
const NOT_STATED = { lenderFeesCents: null, payoffCents: null, termText: null, factorRate: null, aprBp: null, aprBasis: null, holdbackBp: null };

test("C445: offerView carries the lender's stated figures; an offer stating none has them all null", () => {
  expect(offerView({ ...MCA, ...STATED, id: 9, lender: "L", disclosure_document_id: null, client_choice: null, expired: false }).stated).toEqual({
    lenderFeesCents: 150_000,
    payoffCents: 2_000_000,
    termText: "140 business days",
    factorRate: 1.2,
    aprBp: 4_550,
    aprBasis: "estimate",
    holdbackBp: 1_000,
  });
  expect(offerView({ ...MCA, id: 9, lender: "L", disclosure_document_id: null, client_choice: null, expired: false }).stated).toEqual(NOT_STATED);
  // an APR basis the database would refuse is not passed on as one
  expect(offerView({ ...MCA, ...STATED, apr_basis: "market", id: 9, lender: "L", disclosure_document_id: null, client_choice: null, expired: false }).stated.aprBasis).toBeNull();
});

// ---------------------------------------------------------------- clocks (carry 10)

test("clocks: submit to decision and offer to funded in whole days from the stored times; a closed span never reads today", () => {
  const now = new Date("2027-06-01T00:00:00Z"); // long after: a closed span must not grow with it
  const closed = { status: "funded", submitted_at: "2026-10-01T15:00:00Z", decided_at: "2026-10-04T14:59:00Z", offer_at: "2026-10-04T14:59:00Z", funded_at: "2026-10-11T16:00:00Z" };
  expect(clocks(closed, now)).toEqual(["Submit to decision: 2 days", "Offer to funded: 7 days"]);
  const open = { status: "offer", submitted_at: "2026-10-01T15:00:00Z", decided_at: "2026-10-02T15:00:00Z", offer_at: "2026-10-02T15:00:00Z", funded_at: null };
  expect(clocks(open, new Date("2026-10-03T16:00:00Z"))).toEqual(["Submit to decision: 1 day", "Offer to funded: 1 day so far"]);
  expect(clocks({ ...open, status: "in_underwriting", decided_at: null, offer_at: null }, new Date("2026-10-01T16:00:00Z"))).toEqual(["Submit to decision: 0 days so far"]);
  // nothing for a package never sent, and no running clock once a submission is closed without the end time
  expect(clocks({ ...open, status: "packaged", submitted_at: null, decided_at: null, offer_at: null }, now)).toEqual([]);
  expect(clocks({ ...open, status: "withdrawn", decided_at: null, offer_at: null }, now)).toEqual([]);
  expect(clocks({ ...open, status: "declined" }, now)).toEqual(["Submit to decision: 1 day"]);
});

test("every word the staff screens show for stips, declines, reasons and offers passes the claims check", () => {
  for (const list of [STIP_STATUS_WORDS, DECLINE_CODE_WORDS, NO_DISCLOSURE_WORDS, OFFER_WORDS]) for (const words of Object.values(list)) expect(claimProblems(words), words).toEqual([]);
  expect(CHOICE_FIRST).toBe("Record the client's choice first: they choose the offer on their link.");
});

test("a stip may be deleted only while its request is still only asked (the database's rule, Task 23 M2)", () => {
  expect(stipDeletable(null)).toBe(true);
  expect(stipDeletable({ status: "needed", vault_document_id: null })).toBe(true);
  expect(stipDeletable({ status: "needed", vault_document_id: 4 })).toBe(false); // a file begun
  for (const status of ["received", "accepted", "replace"]) expect(stipDeletable({ status, vault_document_id: 4 })).toBe(false);
});

// ---------------------------------------------------------------- the actions

// A funding client, made after the plans migration, so answered as an own account (the launch rule, PL6; plans Task 8, PE1).
const funding = () => {
  fake.ok("clients.select", { pack_key: "funding" });
  fake.allModulesOn(7);
};

describe("setSubmissionStatus", () => {
  test("a decline needs its reason code before anything is called; only a decline sends one", async () => {
    expect(await setSubmissionStatus({ submission_id: 61, status: "declined", decline_code: null })).toMatchObject({
      ok: false,
      fieldErrors: { decline_code: "Choose why the lender declined" },
    });
    expect(fake.calls).toEqual([]);
    fake.ok("submissions.select", { client_id: 7, status: "submitted" });
    funding();
    expect(await setSubmissionStatus({ submission_id: 61, status: "declined", decline_code: "credit" })).toEqual({ ok: true, data: { id: 61 } });
    expect(fake.one("rpc.submission_set_status").payload).toEqual({ p_submission_id: 61, p_status: "declined", p_decline_code: "credit" });
    fake.reset();
    fake.ok("submissions.select", { client_id: 7, status: "submitted" });
    funding();
    await setSubmissionStatus({ submission_id: 61, status: "offer", decline_code: "credit" });
    expect(fake.one("rpc.submission_set_status").payload).toEqual({ p_submission_id: 61, p_status: "offer", p_decline_code: null });
  });

  test("FR47: accepted before the client's choice says so; any other refused move is said in status words, never the database's text", async () => {
    fake.ok("submissions.select", { client_id: 7, status: "offer" });
    funding();
    fake.fail("rpc.submission_set_status", failure("22023", CHOICE_FIRST));
    expect(await setSubmissionStatus({ submission_id: 61, status: "accepted", decline_code: null })).toEqual({ ok: false, error: CHOICE_FIRST });
    fake.fail("rpc.submission_set_status", failure("22023", "A submission cannot go from offer to funded."));
    expect(await setSubmissionStatus({ submission_id: 61, status: "funded", decline_code: null })).toEqual({
      ok: false,
      error: "This submission cannot go from Offer received to Funded.",
    });
  });

  test("a submission the caller cannot see, or of another pack, is refused before the function is called", async () => {
    fake.ok("submissions.select", null);
    expect(await setSubmissionStatus({ submission_id: 61, status: "offer", decline_code: null })).toEqual({ ok: false, error: "Submission not found." });
    fake.ok("submissions.select", { client_id: 7, status: "submitted" });
    fake.ok("clients.select", { pack_key: "credit-repair" });
    expect(await setSubmissionStatus({ submission_id: 61, status: "offer", decline_code: null })).toEqual({
      ok: false,
      error: "Lender submissions are for deals of clients on the funding pack.",
    });
    expect(fake.all("rpc.submission_set_status")).toEqual([]);
  });
});

describe("stips", () => {
  test("saveStip adds a stip to the submission's client, and an edit sends only its own fields", async () => {
    fake.ok("submissions.select", { client_id: 7, status: "stips_requested" });
    funding();
    fake.ok("submission_stips.insert", [{ id: 5 }]);
    expect(await saveStip({ submission_id: 61, title: "  Voided check ", due_on: "2026-10-15" })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("submission_stips.insert").payload).toEqual({ client_id: 7, submission_id: 61, title: "Voided check", due_on: "2026-10-15" }); // no item or phase given: the database's defaults, and an edit leaves them
    fake.ok("submission_stips.update", [{ id: 5 }]);
    expect(await saveStip({ submission_id: 61, id: 5, title: "Voided check", due_on: "", status: "cleared" })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("submission_stips.update").payload).toEqual({ title: "Voided check", due_on: null, status: "cleared" });
    expect(fake.one("submission_stips.update").filters).toEqual(expect.arrayContaining([["eq", "id", 5], ["eq", "submission_id", 61]]));
  });

  // Task F1-2b (funding spec §14.2): a stip names its item from the catalogue (none: a title only) and its phase (funding: a condition to fund)
  test("saveStip keeps the stip's item and phase; an item outside the catalogue, other, or another phase is a field error", async () => {
    fake.ok("submissions.select", { client_id: 7, status: "stips_requested" });
    funding();
    fake.ok("submission_stips.insert", [{ id: 6 }]);
    expect(await saveStip({ submission_id: 61, title: "A voided business check", due_on: "", item_key: "voided_check", phase: "funding" })).toEqual({ ok: true, data: { id: 6 } });
    expect(fake.one("submission_stips.insert").payload).toMatchObject({ item_key: "voided_check", phase: "funding" });
    fake.reset();
    for (const [input, field] of [[{ item_key: "selfie" }, "item_key"], [{ item_key: "other" }, "item_key"], [{ phase: "closing" }, "phase"]] as const) {
      expect(await saveStip({ submission_id: 61, title: "X", due_on: "", ...(input as object) } as never), field).toMatchObject({ ok: false, fieldErrors: { [field]: expect.any(String) } });
    }
    expect(fake.calls).toEqual([]);
  });

  test("saveStip refuses a blank title and a status only the link sets", async () => {
    expect(await saveStip({ submission_id: 61, title: " ", due_on: "" })).toMatchObject({ ok: false, fieldErrors: { title: "Enter what the lender asks for" } });
    expect(await saveStip({ submission_id: 61, id: 5, title: "Voided check", due_on: "", status: "asked_of_client" as never })).toMatchObject({ ok: false, fieldErrors: { status: expect.any(String) } });
    expect(fake.calls).toEqual([]);
  });

  test("deleteStip: an answered stip says to clear it instead, in words", async () => {
    fake.ok("submission_stips.select", { client_id: 7 });
    funding();
    fake.fail("submission_stips.delete", failure("22023", "The client already sent a file for this condition. Mark it cleared instead."));
    expect(await deleteStip({ id: 5 })).toEqual({ ok: false, error: "The client already sent a file for this condition. Mark it cleared instead." });
    fake.ok("submission_stips.delete", [{ id: 5 }]);
    expect(await deleteStip({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
  });

  // Task F1-2h fix round 2 (EN751, R2): the condition owning a request another lender's live condition shares is cleared, not removed
  test("deleteStip: a condition another lender's condition shares the request of says so, in the database's words", async () => {
    fake.ok("submission_stips.select", { client_id: 7 });
    funding();
    fake.fail("submission_stips.delete", failure("22023", "Another lender is waiting for this item. Mark it cleared instead."));
    expect(await deleteStip({ id: 5 })).toEqual({ ok: false, error: "Another lender is waiting for this item. Mark it cleared instead." });
  });
});

describe("askClientForStip", () => {
  const stip = (title = "Voided check", item_key: string | null = "voided_check") => ({ id: 5, client_id: 7, title, item_key, status: "requested", submissions: { opportunity_id: 21 } });
  // Task F1-2b (funding spec §15.2): asking is the approval; the email and its reminders are queued by client_message_approve, never a task
  const approval = (over: Record<string, unknown> = {}) => ({ p_opportunity_id: 21, p_template: "stip_requested", p_values: {}, p_item_keys: ["voided_check"], p_reminders: true, ...over });

  test("the title the client will read passes the claims check before anything is written (FC32)", async () => {
    fake.ok("submission_stips.select", stip("The report from our AI"));
    funding();
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: false, error: 'The client reads this title. "AI" names a tool. Client copy names only the business.' });
    expect(fake.all("rpc.stip_ask_client")).toEqual([]);
    expect(fake.all("rpc.client_message_approve")).toEqual([]);
  });

  test("on the newest open link: no new link, and the stip email is approved with its reminders, for the stip's item; no task", async () => {
    fake.ok("submission_stips.select", stip());
    funding();
    fake.ok("rpc.stip_ask_client", null);
    fake.ok("rpc.client_message_approve", 40);
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: true, data: { link: null, unsent: null } });
    const { payload } = fake.one("rpc.stip_ask_client") as { payload: Record<string, unknown> };
    expect(payload).toMatchObject({ p_stip_id: 5 });
    expect(payload).not.toHaveProperty("p_token_hash"); // EN153: the member's session never names a token
    expect(Date.parse(String(payload.p_expires_at)) - Date.now()).toBeGreaterThan(13 * 86_400_000);
    expect(fake.all("rpc.document_link_issue_token")).toEqual([]);
    expect(fake.one("rpc.client_message_approve").payload).toEqual(approval());
    expect(fake.all("tasks.insert")).toEqual([]); // §15.3: never a one-time-link task
  });

  test("a stip with a title only is asked as other; reminders off when the member turns them off", async () => {
    fake.ok("submission_stips.select", stip("A letter about the lease", null));
    funding();
    fake.ok("rpc.stip_ask_client", null);
    fake.ok("rpc.client_message_approve", 41);
    expect(await askClientForStip({ stip_id: 5, reminders: false })).toEqual({ ok: true, data: { link: null, unsent: null } });
    expect(fake.one("rpc.client_message_approve").payload).toEqual(approval({ p_item_keys: ["other"], p_reminders: false }));
  });

  test("FC44: with no open link a new one is made, and its path is returned this once; the server issues its token (EN153)", async () => {
    fake.ok("submission_stips.select", stip());
    funding();
    fake.ok("rpc.stip_ask_client", 77);
    fake.ok("rpc.client_message_approve", 40);
    const result = await askClientForStip({ stip_id: 5 });
    if (!result.ok || !result.data.link) throw new Error("expected a new link");
    const token = result.data.link.replace(/^\/d\//, "");
    expect(isLinkToken(token)).toBe(true);
    const asked = fake.one("rpc.stip_ask_client").payload as Record<string, unknown>;
    expect(asked).not.toHaveProperty("p_token_hash");
    expect(fake.one("rpc.document_link_issue_token").payload).toEqual({ p_client_id: 7, p_link_id: 77, p_token_hash: tokenHash(token), p_expires_at: asked.p_expires_at });
    expect(JSON.stringify(fake.calls)).not.toContain(token);
    // the approval comes after the link is issued, so it finds the deal's open link
    expect(fake.calls.map((c) => c.key).filter((k) => k.startsWith("rpc.")).slice(-2)).toEqual(["rpc.document_link_issue_token", "rpc.client_message_approve"]);
  });

  test("EN154: when the server cannot issue the new link's token, the link is turned off and the member is told how to ask again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.ok("submission_stips.select", stip());
    funding();
    fake.ok("rpc.stip_ask_client", 77);
    fake.fail("rpc.document_link_issue_token", failure("XX000"));
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: false, error: OFFER_WORDS.stipLinkOff });
    const off = fake.one("document_links.update");
    expect(off.payload).toMatchObject({ revoked_at: expect.any(String) });
    expect(off.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 77], ["is", "revoked_at", null]]));
    expect(fake.all("rpc.client_message_approve")).toEqual([]); // no message about a link the client cannot open
  });

  test("its refusals are said in words; a refused approval after a new link keeps the link and says the email did not go", async () => {
    fake.ok("submission_stips.select", stip());
    funding();
    fake.fail("rpc.stip_ask_client", failure("22023", "This condition was already asked of the client."));
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: false, error: "This condition was already asked of the client." });
    fake.fail("rpc.stip_ask_client", failure("22023", OFFER_WORDS.closedSubmission)); // fix round 1, I1
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: false, error: OFFER_WORDS.closedSubmission });
    fake.fail("rpc.stip_ask_client", failure("22023", "something else"));
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: false, error: "Could not ask the client. Reload the page and try again." });

    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.ok("rpc.stip_ask_client", 77);
    fake.fail("rpc.client_message_approve", failure("XX000"));
    const kept = await askClientForStip({ stip_id: 5 });
    expect(kept).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\//), unsent: OFFER_WORDS.unsent } });
    fake.ok("rpc.stip_ask_client", null);
    expect(await askClientForStip({ stip_id: 5 })).toEqual({ ok: false, error: OFFER_WORDS.unsent });
    expect(OFFER_WORDS.unsent).toMatch(/^It is on the client's link, but the email to them could not be queued/);
  });
});

// Task F1-2g, C464 (ruling EN731; task-f1-6b-rereview.md N2): several of a deal's lender conditions asked in one press: one link (made in
// the same call when the deal has none), one approval for all their items, so one email chain counts them all.
describe("askClientForStips", () => {
  const stip = (id: number, title: string, item_key: string | null, opportunity_id = 21) => ({ id, client_id: 7, title, item_key, submissions: { opportunity_id } });
  const three = [stip(5, "A voided business check", "voided_check"), stip(6, "A letter from your landlord", "landlord_letter"), stip(8, "A letter about the March dip", null), stip(9, "A menu", null)];

  test("one press asks every condition on one link and approves one email for all their items, with its reminders", async () => {
    fake.ok("submission_stips.select", three);
    funding();
    fake.ok("rpc.stips_ask_client", null);
    fake.ok("rpc.client_message_approve", 40);
    expect(await askClientForStips({ stip_ids: [5, 6, 8, 9] })).toEqual({ ok: true, data: { link: null, unsent: null } });
    expect(fake.one("submission_stips.select").filters).toContainEqual(["in", "id", [5, 6, 8, 9]]);
    const asked = fake.one("rpc.stips_ask_client").payload as Record<string, unknown>;
    expect(asked).toMatchObject({ p_stip_ids: [5, 6, 8, 9] });
    expect(Date.parse(String(asked.p_expires_at)) - Date.now()).toBeGreaterThan(13 * 86_400_000);
    expect(fake.all("rpc.stip_ask_client")).toEqual([]);
    expect(fake.one("rpc.client_message_approve").payload).toEqual({
      p_opportunity_id: 21, p_template: "stip_requested", p_values: {}, p_item_keys: ["voided_check", "landlord_letter", "other"], p_reminders: true,
    });
  });

  test("with no open link one is made and issued before the one approval; reminders off when the member turns them off", async () => {
    fake.ok("submission_stips.select", three.slice(0, 2));
    funding();
    fake.ok("rpc.stips_ask_client", 77);
    fake.ok("rpc.client_message_approve", 40);
    const result = await askClientForStips({ stip_ids: [5, 6], reminders: false });
    if (!result.ok || !result.data.link) throw new Error("expected a new link");
    expect(fake.calls.map((c) => c.key).filter((k) => k.startsWith("rpc.") && k !== "rpc.client_entitlements")).toEqual([
      "rpc.stips_ask_client", "rpc.document_link_issue_token", "rpc.client_message_approve",
    ]);
    expect(fake.one("rpc.client_message_approve").payload).toMatchObject({ p_item_keys: ["voided_check", "landlord_letter"], p_reminders: false });
  });

  test("conditions of two deals, one not found, or a title the client may not read are refused before anything is asked", async () => {
    funding();
    fake.ok("submission_stips.select", [three[0], stip(6, "A letter from your landlord", "landlord_letter", 22)]);
    expect(await askClientForStips({ stip_ids: [5, 6] })).toEqual({ ok: false, error: "Ask for one deal's conditions at a time." });
    fake.ok("submission_stips.select", [three[0]]);
    expect(await askClientForStips({ stip_ids: [5, 6] })).toEqual({ ok: false, error: "Condition not found." });
    fake.ok("submission_stips.select", [three[0], stip(6, "The report from our AI", null)]);
    expect(await askClientForStips({ stip_ids: [5, 6] })).toEqual({ ok: false, error: 'The client reads this title. "AI" names a tool. Client copy names only the business.' });
    for (const stip_ids of [[], [5, 5], Array.from({ length: 21 }, (_, i) => i + 1)]) {
      expect(await askClientForStips({ stip_ids }), JSON.stringify(stip_ids)).toMatchObject({ ok: false, fieldErrors: { stip_ids: expect.any(String) } });
    }
    expect(fake.all("rpc.stips_ask_client")).toEqual([]);
    expect(fake.all("rpc.client_message_approve")).toEqual([]);
  });

  // fix round 1 (EN734, review M4): the link turned off after a failed issue; with N1 the same press asks them all again on a new link
  test("when the new link cannot be issued it is turned off, and the words count the conditions and say to press Ask again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.ok("submission_stips.select", three.slice(0, 3));
    funding();
    fake.ok("rpc.stips_ask_client", 77);
    fake.fail("rpc.document_link_issue_token", failure("XX000"));
    expect(await askClientForStips({ stip_ids: [5, 6, 8] })).toEqual({
      ok: false,
      error: "The 3 conditions are asked, but the client's new link could not be made, so it was turned off. Press Ask again to send them on a new link.",
    });
    expect(fake.one("document_links.update").payload).toMatchObject({ revoked_at: expect.any(String) });
    expect(fake.all("rpc.client_message_approve")).toEqual([]);
  });

  // fix round 2 (EN735, R2): one condition in the press is said in the singular
  test("one condition whose new link cannot be issued is said in the singular", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.ok("submission_stips.select", three.slice(0, 1));
    funding();
    fake.ok("rpc.stips_ask_client", 77);
    fake.fail("rpc.document_link_issue_token", failure("XX000"));
    expect(await askClientForStips({ stip_ids: [5] })).toEqual({
      ok: false,
      error: "The condition is asked, but the client's new link could not be made, so it was turned off. Press Ask again to send it on a new link.",
    });
  });

  test("its refusals are said in words, as asking one is", async () => {
    fake.ok("submission_stips.select", three);
    funding();
    for (const words of ["This condition was already asked of the client.", OFFER_WORDS.closedSubmission, "Ask for one deal's conditions at a time."]) {
      fake.fail("rpc.stips_ask_client", failure("22023", words));
      expect(await askClientForStips({ stip_ids: [5, 6, 8, 9] })).toEqual({ ok: false, error: words });
    }
    fake.fail("rpc.stips_ask_client", failure("22023", "something else"));
    expect(await askClientForStips({ stip_ids: [5, 6, 8, 9] })).toEqual({ ok: false, error: "Could not ask the client. Reload the page and try again." });
    expect(fake.all("rpc.client_message_approve")).toEqual([]);
  });
});

describe("offers", () => {
  const blank = {
    submission_id: 61, amount: "", net_disbursed: "", total_repayment: "", term_months: "", payment: "", payment_frequency: "", fees_text: "", prepayment_text: "",
    personal_guarantee: "" as const, collateral_text: "", holdback_text: "", rate_text: "", expires_on: "", basis_amount: "",
    lender_fees: "", payoff: "", term_text: "", factor_rate: "", apr: "", apr_basis: "" as const, holdback_percent: "",
  };

  test("saveOffer stores the lender's figures as typed: dollars as cents, blank as not stated", async () => {
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "offer" });
    funding();
    fake.ok("offers.insert", [{ id: 9 }]);
    const typed = { ...blank, amount: "$50,000", net_disbursed: "48,500.50", total_repayment: "60000", holdback_text: " 10% of daily card sales ", rate_text: "1.20 factor", personal_guarantee: "yes" as const, term_months: "12", basis_amount: "50000" };
    expect(await saveOffer(typed)).toEqual({ ok: true, data: { id: 9 } });
    expect(fake.one("offers.insert").payload).toEqual({
      client_id: 7, submission_id: 61, opportunity_id: 21, amount_cents: 5_000_000, net_disbursed_cents: 4_850_050, total_repayment_cents: 6_000_000, term_months: 12,
      payment_cents: null, payment_frequency: null, fees_text: null, prepayment_text: null, personal_guarantee: true, collateral_text: null, holdback_text: "10% of daily card sales",
      rate_text: "1.20 factor", expires_on: null, basis_amount_cents: 5_000_000, lender_fees_cents: null, payoff_cents: null, term_text: null, factor_rate: null,
      apr_bp: null, apr_basis: null, holdback_bp: null,
    });
  });

  // Task F1-2b (funding spec §17.6 R5, §18.2): the lender's own figures as numbers beside its words: fees and a payoff in dollars, the term as
  // stated, the factor, an APR with its basis (stated or estimate), the holdback as a percent
  test("saveOffer stores the new figures as the lender states them, each within its bounds", async () => {
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "offer" });
    funding();
    fake.ok("offers.insert", [{ id: 9 }]);
    const typed = { ...blank, lender_fees: "1,500", payoff: "12000.50", term_text: " 140 business days ", factor_rate: "1.35", apr: "45.99", apr_basis: "stated" as const, holdback_percent: "12.5" };
    expect(await saveOffer(typed)).toEqual({ ok: true, data: { id: 9 } });
    expect(fake.one("offers.insert").payload).toMatchObject({
      lender_fees_cents: 150_000, payoff_cents: 1_200_050, term_text: "140 business days", factor_rate: 1.35, apr_bp: 4_599, apr_basis: "stated", holdback_bp: 1_250,
    });
  });

  test("saveOffer: an APR needs its basis and a basis its APR; a factor from 1 to 10, an APR up to 1,000%, a holdback up to 100%", async () => {
    for (const [input, field] of [
      [{ apr: "45.99" }, "apr_basis"], [{ apr_basis: "estimate" }, "apr"], [{ factor_rate: "0.9" }, "factor_rate"], [{ factor_rate: "10.5" }, "factor_rate"],
      [{ factor_rate: "1.23456" }, "factor_rate"], [{ apr: "1000.01", apr_basis: "stated" }, "apr"], [{ holdback_percent: "100.01" }, "holdback_percent"],
      [{ term_text: "x".repeat(61) }, "term_text"], [{ lender_fees: "-5" }, "lender_fees"],
    ] as const) {
      expect(await saveOffer({ ...blank, ...input } as never), field).toMatchObject({ ok: false, fieldErrors: { [field]: expect.any(String) } });
    }
    expect(fake.calls).toEqual([]);
  });

  test("saveOffer: a published offer's figures do not change, and a number that is not an amount is a field error", async () => {
    expect(await saveOffer({ ...blank, amount: "fifty" })).toMatchObject({ ok: false, fieldErrors: { amount: "Enter an amount like 5000 or 5000.50" } });
    fake.ok("submissions.select", { client_id: 7, opportunity_id: 21, status: "offer" });
    funding();
    fake.ok("offers.update", []);
    expect(await saveOffer({ ...blank, id: 9 })).toEqual({ ok: false, error: "This offer is published: its figures no longer change." });
  });

  const offerRow = (over: Record<string, unknown> = {}) => ({
    client_id: 7, opportunity_id: 21, ...MCA, submissions: { lenders: { name: "Example Capital (Demo)", class: "term" }, opportunities: { contact_id: 11, owner_user_id: null } }, ...over,
  });

  test("publishOffer: CR023 shows its own message, and nothing is queued", async () => {
    fake.ok("offers.select", offerRow());
    funding();
    fake.fail("rpc.offer_publish", failure("CR023"));
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: "over_threshold" })).toEqual({ ok: false, error: CODE_MESSAGES.CR023 });
    expect(CODE_MESSAGES.CR023).toBe("This disclosure or reason does not fit this offer. Choose another, or leave both blank.");
    fake.fail("rpc.offer_publish", failure("22023", OFFER_WORDS.closedSubmission)); // fix round 1, I1
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: "no_state_rule" })).toEqual({ ok: false, error: OFFER_WORDS.closedSubmission });
    expect(fake.all("rpc.client_message_approve")).toEqual([]);
  });

  test("EN642: an offer with no disclosure and no reason is published (the lender sends its disclosure to the client)", async () => {
    fake.ok("offers.select", offerRow());
    funding();
    fake.ok("rpc.offer_publish", null);
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: null })).toEqual({ ok: true, data: { link: null, unsent: null } });
    expect(fake.one("rpc.offer_publish").payload).toMatchObject({ p_offer_id: 9, p_disclosure_document_id: null, p_no_disclosure_reason: null });
    expect(OFFER_WORDS.publishHint).toBe("The lender sends its disclosure to the client. If you have it, attach it: the client opens it before choosing.");
  });

  test("FX-0: the small-provider reason is never offered nor taken; the bank reason only for a lender recorded as a bank", async () => {
    expect(NO_DISCLOSURE_CHOICES).toEqual(["bank_financer", "over_threshold", "no_state_rule"]);
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: "small_provider" as never })).toMatchObject({
      ok: false, fieldErrors: { no_disclosure_reason: "Choose a reason from the list" },
    });
    fake.ok("offers.select", offerRow());
    funding();
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: "bank_financer" })).toMatchObject({
      ok: false, fieldErrors: { no_disclosure_reason: "Example Capital (Demo) is not recorded as a bank. Leave the reason blank, or change the lender's kind first." },
    });
    expect(fake.all("rpc.offer_publish")).toEqual([]);
    fake.ok("offers.select", offerRow({ submissions: { lenders: { name: "First Street Bank", class: "bank_sba" }, opportunities: { contact_id: 11, owner_user_id: null } } }));
    fake.ok("rpc.offer_publish", null);
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: "bank_financer" })).toMatchObject({ ok: true });
  });

  test("publishOffer: a disclosure and a reason together is a field error; the lender's name and words the client reads pass the claims check", async () => {
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: "over_threshold" })).toMatchObject({ ok: false, fieldErrors: { no_disclosure_reason: expect.any(String) } });
    fake.ok("offers.select", offerRow({ submissions: { lenders: { name: "Instant Approval AI Capital", class: "term" }, opportunities: { contact_id: 11, owner_user_id: null } } }));
    funding();
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: null })).toEqual({
      ok: false,
      error: 'The client reads this offer. Lender: "AI" names a tool. Client copy names only the business.',
    });
    fake.ok("offers.select", offerRow({ fees_text: "Guaranteed lowest fees" }));
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: null })).toMatchObject({ ok: false, error: expect.stringContaining(`${LINK_COPY.figureFees}: "guaranteed" promises a result.`) });
    fake.ok("offers.select", offerRow({ term_text: "140 days, guaranteed" })); // Task F1-2b: the term as stated reaches the client too
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: null })).toMatchObject({ ok: false, error: expect.stringContaining(`${LINK_COPY.figureTerm}: "guaranteed" promises a result.`) });
    expect(fake.all("rpc.offer_publish")).toEqual([]);
  });

  test("publishOffer: published onto the newest open link (none made) or a new one shown once (carry 3), then the offer message is queued", async () => {
    fake.ok("offers.select", offerRow());
    funding();
    fake.ok("rpc.offer_publish", null);
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: null })).toEqual({ ok: true, data: { link: null, unsent: null } });
    expect(fake.one("rpc.offer_publish").payload).toMatchObject({ p_offer_id: 9, p_disclosure_document_id: 31, p_no_disclosure_reason: null });
    expect(fake.one("rpc.offer_publish").payload).not.toHaveProperty("p_token_hash");
    expect(fake.all("rpc.document_link_issue_token")).toEqual([]);
    // Task F1-2b (§15.2, §15.4): publishing is the approval of the offer email, with no reminders; never a task
    expect(fake.one("rpc.client_message_approve").payload).toEqual({ p_opportunity_id: 21, p_template: "offer_ready", p_values: {}, p_item_keys: [], p_reminders: false });
    expect(fake.all("tasks.insert")).toEqual([]);

    fake.reset();
    fake.ok("offers.select", offerRow());
    funding();
    fake.ok("rpc.offer_publish", 78);
    const made = await publishOffer({ offer_id: 9, disclosure_document_id: null, no_disclosure_reason: null });
    if (!made.ok || !made.data.link) throw new Error("expected a new link");
    const published = fake.one("rpc.offer_publish").payload as Record<string, unknown>;
    expect(published).not.toHaveProperty("p_token_hash");
    expect(fake.one("rpc.document_link_issue_token").payload).toEqual({ p_client_id: 7, p_link_id: 78, p_token_hash: tokenHash(made.data.link.slice(3)), p_expires_at: published.p_expires_at });
  });

  test("EN154: when the server cannot issue the new link's token, the link is turned off and the member is told how the client still sees the offer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.ok("offers.select", offerRow());
    funding();
    fake.ok("rpc.offer_publish", 78);
    fake.fail("rpc.document_link_issue_token", failure("XX000"));
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: null })).toEqual({ ok: false, error: OFFER_WORDS.offerLinkOff });
    expect(fake.one("document_links.update").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 78], ["is", "revoked_at", null]]));
    expect(fake.all("rpc.client_message_approve")).toEqual([]);
    expect(OFFER_WORDS.offerLinkOff).toMatch(/^The offer is published, but/);
  });

  test("carry 9: a refused approval leaves the offer published and says so in plain words", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.ok("offers.select", offerRow());
    funding();
    fake.ok("rpc.offer_publish", null);
    fake.fail("rpc.client_message_approve", failure("XX000"));
    expect(await publishOffer({ offer_id: 9, disclosure_document_id: 31, no_disclosure_reason: null })).toEqual({ ok: false, error: OFFER_WORDS.unsent });
    expect(OFFER_WORDS.unsent).toMatch(/^It is on the client's link, but the email to them could not be queued/); // the offer stays published
  });
});

// ---------------------------------------------------------------- the link: its view, its page and its route

const TOKEN = "Offer_link_fixture_token".padEnd(43, "0");
// document_link_resolve's row (Task F1-2a: the link is found through the database's one check)
const LIVE = { link_id: 3, client_id: 7, contact_id: 11, opportunity_id: 13, business: "Hartley Bakery", timezone: "America/Chicago" };
const LINK = { linkId: 3, business: "Hartley Bakery", contactId: 11, opportunityId: 13, timeZone: "America/Chicago" };
const row = (id: number, figures: OfferFigures, over: Record<string, unknown> = {}) => ({
  id, ...figures, disclosure_document_id: null, client_choice: null, submissions: { status: "offer", lenders: { name: `Lender ${id} (Demo)` } }, ...over,
});
const adminFake = new FakeSupabase();
const asAdmin = () => adminFake.client() as unknown as SupabaseClient<Database>;

test("linkView.offers: the published offers of the link's deal, the disclosure first, the lender's figures and the choice", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [
    { id: 9, ...MCA, disclosure_document_id: 31, client_choice: null, submissions: { status: "offer", lenders: { name: "Example Capital (Demo)" } } },
    { id: 10, ...NONE, disclosure_document_id: null, client_choice: "accepted", submissions: { status: "accepted", lenders: { name: "Sample Funding (Demo)" } } },
  ]);
  // QF-6: the client agreed to share with both (link_offer_lenders names each)
  adminFake.ok("rpc.link_offer_lenders", [{ offer_id: 9, lender: "Example Capital (Demo)" }, { offer_id: 10, lender: "Sample Funding (Demo)" }]);
  const view = await linkView(scopedDb(asAdmin(), 7), LINK);
  expect(view.offers.map((o) => [o.id, o.lender, o.hasDisclosure, o.choice])).toEqual([[9, "Example Capital (Demo)", true, null], [10, "Sample Funding (Demo)", false, "accepted"]]);
  const { filters } = adminFake.one("offers.select");
  // final review M1: only while the deal is still the link's contact's (the database checks the same in link_disclosure_key and
  // link_offer_choice): after the deal's contact changes, the old contact's link shows no offer
  expect(filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "opportunity_id", 13], ["eq", "submissions.opportunities.contact_id", 11], ["not", "published_at", "is", null]]),
  );
  expect(JSON.stringify(view)).not.toMatch(/disclosure_document_id|storage|basis/);
  expect(adminFake.one("rpc.client_module_on").payload).toEqual({ p_client_id: 7, p_module: "lender_hub" });

  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  expect((await linkView(scopedDb(asAdmin(), 7), { ...LINK, opportunityId: null })).offers).toEqual([]);
  expect(adminFake.all("offers.select")).toEqual([]); // a link with no deal has no offers
});

// Task QF-6 (QA-3 row 2, PUBLIC-F04; funding spec §13.5): an offer card names its lender only where the link's contact agreed to share with
// that lender (link_offer_lenders, by private.link_lender_name's rule); otherwise the view has no name and the card numbers the offer
// (fix round 1: "Offer {n} from a lender", link-page.test.ts). The lender's own name in the offers' rows is never what the page shows.
test("QF-6: an offer names its lender only once the client agreed to share with it; otherwise no name", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [row(9, MCA), row(10, MCA)]); // each row as the database could give it, its lender's name beside it
  adminFake.ok("rpc.link_offer_lenders", [{ offer_id: 9, lender: "Lender 9 (Demo)" }, { offer_id: 10, lender: null }]);
  const view = await linkView(scopedDb(asAdmin(), 7), LINK);
  expect(view.offers.map((o) => [o.id, o.lender])).toEqual([[9, "Lender 9 (Demo)"], [10, null]]);
  expect(JSON.stringify(view)).not.toContain("Lender 10");
  expect(adminFake.one("rpc.link_offer_lenders").payload).toEqual({ p_client_id: 7, p_link_id: 3 });
  // no answer for an offer (its deal changed in between): no name either
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [row(9, MCA), row(10, MCA)]);
  adminFake.ok("rpc.link_offer_lenders", []);
  expect((await linkView(scopedDb(asAdmin(), 7), LINK)).offers.map((o) => o.lender)).toEqual([null, null]);
  // a failed read fails the page; it never falls back to a name
  adminFake.fail("rpc.link_offer_lenders", failure("57014", "canceling statement due to statement timeout"));
  await expect(linkView(scopedDb(asAdmin(), 7), LINK)).rejects.toMatchObject({ code: "57014" });
});

test("C445: linkView.offers carry the lender's stated figures, and nothing of the commission or the basis amount", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [row(9, MCA, STATED), row(10, NONE)]);
  const view = await linkView(scopedDb(asAdmin(), 7), LINK);
  expect(view.offers.map((o) => o.stated)).toEqual([
    { lenderFeesCents: 150_000, payoffCents: 2_000_000, termText: "140 business days", factorRate: 1.2, aprBp: 4_550, aprBasis: "estimate", holdbackBp: 1_000 },
    NOT_STATED,
  ]);
  expect(JSON.stringify(view.offers)).not.toMatch(/commission|basis_amount|_cents|_bp/);
});

test("PL17: without the lender hub the link lists no offer and reads none; a failed plan read fails the page, never shows them", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("offers.select", [row(1, MCA)]);
  adminFake.ok("rpc.client_module_on", false);
  expect((await linkView(scopedDb(asAdmin(), 7), LINK)).offers).toEqual([]);
  expect(await linkOfferFigures(scopedDb(asAdmin(), 7), LINK, 1)).toEqual([]);
  expect(adminFake.all("offers.select")).toEqual([]);
  adminFake.fail("rpc.client_module_on", failure("57014", "canceling statement due to statement timeout"));
  await expect(linkView(scopedDb(asAdmin(), 7), LINK)).rejects.toMatchObject({ code: "57014" });
  expect(adminFake.all("offers.select")).toEqual([]);
});

test("fix round 1, I1: an offer of a declined or withdrawn submission leaves the link; a funded one stays with its choice", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [
    row(1, MCA, { submissions: { status: "declined", lenders: { name: "Pulled Lender (Demo)" } } }),
    row(2, MCA, { submissions: { status: "withdrawn", lenders: { name: "Withdrawn Lender (Demo)" } } }),
    row(3, MCA, { client_choice: "accepted", submissions: { status: "funded", lenders: { name: "Funded Lender (Demo)" } } }),
    row(4, MCA),
  ]);
  const view = await linkView(scopedDb(asAdmin(), 7), LINK);
  expect(view.offers.map((o) => o.id)).toEqual([3, 4]);
  expect(JSON.stringify(view)).not.toMatch(/Pulled|Withdrawn/);
});

test("fix round 1, M8: an offer past its expiry date, in the client's time zone, is shown as expired", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [row(1, { ...MCA, expires_on: "2000-01-01" }), row(2, { ...MCA, expires_on: "2999-12-31" }), row(3, { ...MCA, expires_on: null })]);
  expect((await linkView(scopedDb(asAdmin(), 7), LINK)).offers.map((o) => [o.id, o.expired])).toEqual([[1, true], [2, false], [3, false]]);
  // the boundary is the client's own today: an offer expiring today is still open there, even where it is already tomorrow in UTC
  vi.useFakeTimers({ now: new Date("2026-10-11T03:00:00Z"), toFake: ["Date"] }); // Oct 10, 22:00 in Chicago
  adminFake.ok("offers.select", [row(1, { ...MCA, expires_on: "2026-10-10" }), row(2, { ...MCA, expires_on: "2026-10-09" })]);
  expect((await linkView(scopedDb(asAdmin(), 7), LINK)).offers.map((o) => [o.id, o.expired])).toEqual([[1, false], [2, true]]);
  vi.useRealTimers();
});

test("EN661 m-7 (revision 1.5): an offer with a disclosure carries its figures in the page; choosing never waits on the disclosure", async () => {
  adminFake.reset();
  adminFake.ok("document_requests.select", []);
  adminFake.ok("rpc.client_module_on", true);
  adminFake.ok("offers.select", [row(1, MCA, { disclosure_document_id: 31 }), row(2, MCA, { disclosure_document_id: 31, client_choice: "accepted" }), row(3, MCA)]);
  const view = await linkView(scopedDb(asAdmin(), 7), LINK);
  expect(view.offers.map((o) => [o.id, o.figures.length > 0])).toEqual([[1, true], [2, true], [3, true]]);
  expect(JSON.stringify(view.offers[0])).toContain("$50,000.00");
});

describe("the link page's offers", () => {
  const offers = [
    // as linkView gives it since EN661 m-7: the figures with the offer; F1-5a dropped the disclosure-first step, so the page shows them at once (C416)
    offerView({ ...MCA, id: 9, lender: "Example Capital (Demo)", disclosure_document_id: 31, client_choice: null, expired: false }),
    offerView({ ...MCA, id: 10, lender: "Sample Funding (Demo)", disclosure_document_id: null, client_choice: null, expired: false }),
    offerView({ ...MCA, id: 11, lender: "Third Lender (Demo)", disclosure_document_id: null, client_choice: "accepted", expired: false }),
    offerView({ ...MCA, id: 12, lender: "Late Lender (Demo)", disclosure_document_id: 33, client_choice: null, expired: true }),
  ];
  const html = renderToStaticMarkup(createElement(LinkPage, { documents: [], authorizations: [], offers }));
  const article = (lender: string) => html.match(new RegExp(`<article[^>]*>(?:(?!</article>).)*${lender.replace(/[()]/g, "\\$&")}(?:(?!</article>).)*</article>`, "s"))?.[0] ?? "";

  test("Your offers: an offer with a disclosure shows its figures, both choices and View the lender's disclosure at once (C416)", () => {
    expect(html).toContain(`>${LINK_COPY.offers}</h2>`);
    const first = textOf(article("Example Capital (Demo)"));
    for (const words of ["$50,000.00", LINK_COPY.chooseOffer, LINK_COPY.declineOffer, LINK_COPY.openDisclosure]) expect(first, words).toContain(words);
  });

  test("an offer with no disclosure shows the lender's figures, the computed total cost, the two choices and that acceptance happens with the lender", () => {
    const second = textOf(article("Sample Funding (Demo)"));
    for (const words of ["$50,000.00", "10% of daily card sales", "1.20 factor", LINK_COPY.figureTotalCost, "$11,500.00", LINK_COPY.computedNote, LINK_COPY.chooseOffer, LINK_COPY.declineOffer, LINK_COPY.lenderAcceptance]) {
      expect(second, words).toContain(words);
    }
    expect(article("Sample Funding (Demo)")).toMatch(/<form[^>]*method="post"/);
  });

  test("a recorded choice is shown, and it cannot be made again", () => {
    const third = textOf(article("Third Lender (Demo)"));
    expect(third).toContain(LINK_COPY.chosen);
    expect(third).not.toContain(LINK_COPY.declineOffer);
  });

  test("fix round 1, M8: an expired offer says so, with no disclosure to open and no choice", () => {
    const late = textOf(article("Late Lender (Demo)"));
    expect(late).toContain(LINK_COPY.offerExpired);
    for (const words of [LINK_COPY.openDisclosure, LINK_COPY.chooseOffer, LINK_COPY.declineOffer, "$50,000.00"]) expect(late, words).not.toContain(words);
    expect(article("Late Lender (Demo)")).not.toMatch(/<form|<button/);
  });

  test("the offers' words pass the claims check", () => expect(claimProblems(textOf(html))).toEqual([]));
});

test("fix round 1, I1: staff see a published offer of a declined or withdrawn submission as no longer on the client's link", () => {
  const sub = (status: string): SubmissionRow => ({
    id: 61, lender: "Example Capital (Demo)", product: "Merchant cash advance", channel: "portal", status, packaged: "Oct 10, 2026", sent: "Oct 10, 2026",
    pack: null, decline: null, clocks: [], stips: [],
    offers: [{ id: 9, figures: MCA, basis_amount_cents: null, published: true, choice: null, disclosure: null, reason: "The lender's small-provider exemption" }],
  });
  const render = (status: string) =>
    textOf(renderToStaticMarkup(createElement(SubmissionsPanel, { business: "Acme", answers: [], canOpen: true, rows: [sub(status)], disclosures: [], names: { business: "B", firstName: "R" } })));
  for (const status of ["declined", "withdrawn"]) {
    expect(render(status), status).toContain(OFFER_WORDS.offLink);
    expect(render(status), status).not.toContain(OFFER_WORDS.published);
  }
  expect(render("offer")).toContain(OFFER_WORDS.published);
});

describe("POST /d/[token]/offers", () => {
  const posted = (body: unknown, headers: Record<string, string> = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return offersRoute(new Request(`http://localhost:3000/d/${TOKEN}/offers`, { method: "POST", body: text, headers: { "content-length": String(Buffer.byteLength(text)), ...headers } }), {
      params: Promise.resolve({ token: TOKEN }),
    });
  };
  beforeEach(() => {
    adminFake.reset();
    admin.client = adminFake.client();
    // QF-6 fix round 1 (EN804): the client agreed to share with offer 9's lender, so its disclosure may open
    adminFake.ok("rpc.link_offer_lenders", [{ offer_id: 9, lender: "Example Capital (Demo)" }]);
  });

  const OPENED = { document_id: 31, class: "lender_disclosure", storage_path: "7/0b0c0d0e-0000-4000-8000-000000000000", wrapped_key: "d3JhcHBlZA==", kek_version: "v1" };

  test("disclosure: the key is read and the URL signed, then the open is logged, and only then the URL, key, context and the figures are sent", async () => {
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    adminFake.ok("rpc.link_disclosure_key", OPENED);
    adminFake.ok("rpc.link_disclosure_open", OPENED);
    adminFake.ok("rpc.client_module_on", true);
    adminFake.ok("offers.select", [row(9, MCA, { disclosure_document_id: 31 })]);
    const response = await posted({ offerId: 9, action: "disclosure" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      url: "https://storage.test/7/0b0c0d0e-0000-4000-8000-000000000000?signed",
      key: toBase64(new Uint8Array(32).fill(7)),
      context: toBase64(documentContext(31, "lender_disclosure")),
      figures: offerView({ ...MCA, id: 9, lender: "L", disclosure_document_id: 31, client_choice: null, expired: false }).figures, // M10: only now
    });
    for (const fn of ["rpc.link_disclosure_key", "rpc.link_disclosure_open"]) expect(adminFake.one(fn).payload).toEqual({ p_client_id: 7, p_token_hash: tokenHash(TOKEN), p_offer_id: 9 });
    expect(adminFake.one("offers.select").filters).toEqual(expect.arrayContaining([["eq", "submissions.opportunities.contact_id", 11]])); // M1: the link's contact
    // fix round 2, N1: the figures are read before the open is logged, so the log is the last step before the answer
    expect(adminFake.calls.map((c) => c.key)).toEqual([
      "rpc.document_link_resolve", "rpc.link_offer_lenders", "rpc.link_disclosure_key", "rpc.client_module_on", "offers.select", "rpc.link_disclosure_open",
    ]);
    expect(adminFake.one("rpc.link_offer_lenders").payload).toEqual({ p_client_id: 7, p_link_id: 3 }); // EN804: the consent rule first
  });

  // QF-6 fix round 1 (ruling EN804; §13.5): a lender's disclosure opens only once the client agreed to share with that lender, by the rule
  // that names the lender on the card (link_offer_lenders). Asked for anyway (a guessed request), the route answers Not found and reads,
  // signs and logs nothing; an offer the read does not list at all is refused the same way. A failed read is the usual retry message.
  test("EN804: a disclosure whose lender the client has not agreed to share with is Not found, and nothing is read, signed or logged", async () => {
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    adminFake.ok("rpc.link_disclosure_key", OPENED);
    adminFake.ok("rpc.link_disclosure_open", OPENED);
    const signed = vi.mocked(signedDownload).mock.calls.length;
    for (const names of [[{ offer_id: 9, lender: null }], [{ offer_id: 10, lender: "Example Capital (Demo)" }], []]) {
      adminFake.ok("rpc.link_offer_lenders", names);
      const refused = await posted({ offerId: 9, action: "disclosure" });
      expect([refused.status, await refused.json()], JSON.stringify(names)).toEqual([404, { error: "Not found" }]);
    }
    expect(adminFake.all("rpc.link_disclosure_key")).toEqual([]);
    expect(adminFake.all("rpc.link_disclosure_open")).toEqual([]);
    expect(vi.mocked(signedDownload).mock.calls.length).toBe(signed);
    vi.spyOn(console, "error").mockImplementation(() => {});
    adminFake.fail("rpc.link_offer_lenders", failure("57014", "canceling statement due to statement timeout"));
    const failed = await posted({ offerId: 9, action: "disclosure" });
    expect([failed.status, await failed.json()]).toEqual([500, { error: "Try again" }]);
    expect(adminFake.all("rpc.link_disclosure_key")).toEqual([]);
    // choosing never waits on a disclosure or on the sharing (EN661): the choice goes through with the lender still unnamed
    adminFake.ok("rpc.link_offer_lenders", [{ offer_id: 9, lender: null }]);
    adminFake.ok("rpc.link_offer_choice", null);
    expect(await (await posted({ offerId: 9, action: "choose", choice: "accepted" })).json()).toEqual({ ok: true });
  });

  test("fix round 1, M1: when the key does not open or the URL cannot be signed, nothing is logged as opened and the client is told to try again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    adminFake.ok("rpc.link_disclosure_key", OPENED);
    vi.mocked(openDataKey).mockRejectedValueOnce(new Error("cannot decrypt"));
    const response = await posted({ offerId: 9, action: "disclosure" });
    expect([response.status, await response.json()]).toEqual([500, { error: "Try again" }]);
    expect(adminFake.all("rpc.link_disclosure_open")).toEqual([]); // FR48's "opened" is never written for a disclosure the client did not get
  });

  test("fix round 2, N1: when the figures cannot be read, nothing is logged as opened and the client is told to try again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    adminFake.ok("rpc.link_disclosure_key", OPENED);
    adminFake.ok("rpc.client_module_on", true);
    adminFake.fail("offers.select", failure("57014", "canceling statement due to statement timeout"));
    const response = await posted({ offerId: 9, action: "disclosure" });
    expect([response.status, await response.json()]).toEqual([500, { error: "Try again" }]);
    expect(adminFake.all("rpc.link_disclosure_open")).toEqual([]);
  });

  test("fix round 1, M5: a database failure is 500, and the log has its code only: never the token or the database's text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    adminFake.fail("rpc.link_disclosure_key", failure("XX000", `secret detail for ${TOKEN}`));
    const response = await posted({ offerId: 9, action: "disclosure" });
    expect([response.status, await response.json()]).toEqual([500, { error: "Try again" }]);
    expect(log).toHaveBeenCalledWith("document link: could not answer an offer", { code: "XX000" });
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret detail");
  });

  test("choose: the choice with the browser's user agent; the database's refusals are the page's own words or Not found", async () => {
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    adminFake.ok("rpc.link_offer_choice", null);
    const response = await posted({ offerId: 9, action: "choose", choice: "accepted" }, { "user-agent": "Test browser 1.0" });
    expect(await response.json()).toEqual({ ok: true });
    expect(adminFake.one("rpc.link_offer_choice").payload).toEqual({ p_client_id: 7, p_token_hash: tokenHash(TOKEN), p_offer_id: 9, p_choice: "accepted", p_user_agent: "Test browser 1.0" });

    adminFake.fail("rpc.link_offer_choice", failure("22023", "Open the disclosure first."));
    let refused = await posted({ offerId: 9, action: "choose", choice: "declined" });
    // EN661 m-7: the database no longer refuses a choice for an unopened disclosure, and the route keeps no words for it
    expect([refused.status, await refused.json()]).toEqual([404, { error: "Not found" }]);
    adminFake.fail("rpc.link_offer_choice", failure("22023", "This offer's choice is already recorded."));
    refused = await posted({ offerId: 9, action: "choose", choice: "declined" });
    expect([refused.status, await refused.json()]).toEqual([400, { error: LINK_COPY.choiceOnce }]);
    adminFake.fail("rpc.link_offer_choice", failure("22023", "offer not found"));
    refused = await posted({ offerId: 9, action: "choose", choice: "declined" });
    expect([refused.status, await refused.json()]).toEqual([404, { error: "Not found" }]);
    // PL17: the client's lender hub is off, so the offer has left the link
    adminFake.fail("rpc.link_offer_choice", failure("PL001", "Not in your plan."));
    refused = await posted({ offerId: 9, action: "choose", choice: "declined" });
    expect([refused.status, await refused.json()]).toEqual([404, { error: "Not found" }]);
    adminFake.fail("rpc.link_disclosure_key", failure("PL001", "Not in your plan."));
    refused = await posted({ offerId: 9, action: "disclosure" });
    expect([refused.status, await refused.json()]).toEqual([404, { error: "Not found" }]);
  });

  test("a body that is not an offer action, a dead link, an offer the database refuses, or a body too large: Not found, and nothing logs the token", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    adminFake.ok("rpc.document_link_resolve", [LIVE]);
    for (const body of [{ offerId: 9 }, { offerId: "9", action: "disclosure" }, { offerId: 9, action: "choose", choice: "maybe" }, { offerId: 0, action: "disclosure" }, "x"]) {
      expect((await posted(body)).status, JSON.stringify(body)).toBe(404);
    }
    adminFake.fail("rpc.link_disclosure_key", failure("22023", "offer not found"));
    expect((await posted({ offerId: 9, action: "disclosure" })).status).toBe(404);
    adminFake.ok("rpc.document_link_resolve", []);
    expect((await posted({ offerId: 9, action: "disclosure" })).status).toBe(404);
    adminFake.reset();
    const big = JSON.stringify({ offerId: 9, action: "disclosure", padding: "x".repeat(5000) });
    expect((await posted(big)).status).toBe(404);
    expect(adminFake.calls).toEqual([]); // not even looked up
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});
