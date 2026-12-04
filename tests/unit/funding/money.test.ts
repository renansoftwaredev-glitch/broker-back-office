import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { claimProblems } from "@/lib/funding/claims";
import {
  commissionVariance, FEE_WORDS, feeCents, type FeeFigures, feeFigures, feeMeaning, feeView, lateFeeCents, NO_FEE_TEXT, type NoFeeReason, noFeeReason, noFeeWarning, owedCents, payoutState,
} from "@/lib/funding/money";
import { PAYOUT_LATE_BUSINESS_DAYS } from "@/lib/funding/thresholds";
import lateFixture from "../../fixtures/funding/late-fee.json";

// Task 26 (spec §9.1, §9.2; plan Review Focus 4): the client fee and the lender's commission, in integer cents.

test("FB's $50,000 deal gives a $5,000.00 fee at 10%", () => expect(feeCents(5_000_000, 1000)).toBe(500_000));
test("$123,456.78 at 9.99% is $12,333.33", () => expect(feeCents(12_345_678, 999)).toBe(1_233_333));
test("$10.05 at 10% rounds half up to $1.01", () => expect(feeCents(1005, 1000)).toBe(101));
test("a fee rounds down below the half cent and is whole cents at the largest deal", () => {
  expect(feeCents(1004, 1000)).toBe(100); // $10.04 at 10% is 100.4 cents: $1.00
  expect(feeCents(100_000_000_000, 5000)).toBe(50_000_000_000);
  expect(feeCents(5_000_000, 0)).toBe(0);
});

const none = { submitted: true, sba: false, card: false, lenderBarsFee: false };

test("no fee line on SBA, card products, a lender that bars it, or a deal never submitted", () => {
  expect(noFeeReason(none)).toBeNull();
  expect(noFeeReason({ ...none, lenderBarsFee: null })).toBeNull(); // not stated does not bar the fee
  expect(noFeeReason({ ...none, submitted: false })).toBe("never_submitted");
  expect(noFeeReason({ ...none, sba: true })).toBe("sba");
  expect(noFeeReason({ ...none, card: true })).toBe("card_product");
  expect(noFeeReason({ ...none, lenderBarsFee: true })).toBe("lender_bars_fee");
  // the order: never submitted, SBA, card, the lender's agreement
  expect(noFeeReason({ submitted: false, sba: true, card: true, lenderBarsFee: true })).toBe("never_submitted");
  expect(noFeeReason({ submitted: true, sba: true, card: true, lenderBarsFee: true })).toBe("sba");
  expect(noFeeReason({ submitted: true, sba: false, card: true, lenderBarsFee: true })).toBe("card_product");
  expect(NO_FEE_TEXT).toEqual({
    never_submitted: "No fee line: the deal was never submitted to a lender.",
    sba: "No fee line: SBA deals carry no automatic fee.",
    card_product: "No fee line: card products carry no automatic fee until the fee basis is set.",
    lender_bars_fee: "No fee line: the lender's agreement bars an extra client fee.",
    no_fee_agreed: "No fee line: no fee consent from the client names a fee, so none is charged.", // FX-0
  } satisfies Record<NoFeeReason, string>);
});

test("a payout is late after its late date, received ends it, not stated stays not stated", () => {
  const c = { expected_cents: 150_000, due_on: "2026-11-09", late_on: "2026-11-17", received_on: null };
  expect(payoutState(c, "2026-11-08")).toBe("not_due");
  expect(payoutState(c, "2026-11-09")).toBe("due");
  expect(payoutState(c, "2026-11-17")).toBe("due"); // the late date itself is the last day of grace
  expect(payoutState(c, "2026-11-18")).toBe("late");
  expect(payoutState({ ...c, received_on: "2026-12-01" }, "2026-12-20")).toBe("received");
  expect(payoutState({ ...c, expected_cents: null }, "2026-12-20")).toBe("not_stated");
  expect(payoutState({ ...c, expected_cents: null, received_on: "2026-12-01" }, "2026-12-20")).toBe("received");
  // a rate with no payout days: the timing is not stated, so the payout is never called due or late
  expect(payoutState({ ...c, due_on: null, late_on: null }, "2027-06-01")).toBe("not_stated");
});

test("the variance is what was received minus what was expected, and unknown when either is not on file", () => {
  expect(commissionVariance(150_000, 150_000)).toBe(0);
  expect(commissionVariance(150_000, 120_000)).toBe(-30_000);
  expect(commissionVariance(150_000, 151_000)).toBe(1_000);
  expect(commissionVariance(null, 120_000)).toBeNull();
  expect(commissionVariance(150_000, null)).toBeNull();
});

// Carry 8: the no-fee sentences and every task title deal_mark_funded writes pass the claims check, name the deal or the lender, and
// carry no code. The titles are read from the newest deal_mark_funded (fix rounds restate it), with the format() argument each %s takes.
const dir = join("supabase", "migrations");
const migrations = readdirSync(dir)
  .filter((f) => /_funding_money(_[a-z]+)?\.sql$/.test(f))
  .sort()
  .map((f) => readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n"));
const sql = migrations[0] ?? "";
const markFunded = migrations.map((m) => m.match(/function public\.deal_mark_funded\([\s\S]*?\n\$\$;/)?.[0]).filter((m) => m !== undefined).at(-1) ?? "";
const titles = [...markFunded.matchAll(/format\('((?:Check|Clawback|Set)[^']*%s[^']*)'/g)].map((m) => m[1]!);

test("the no-fee sentences and the task titles pass the claims check and carry no code", () => {
  for (const text of Object.values(NO_FEE_TEXT)) expect(claimProblems(text), text).toEqual([]);
  expect(titles.sort()).toEqual([
    "Check renewal for %s",
    "Check the commission from %s arrived",
    "Clawback window ends for %s",
    "Set the renewal check date for %s",
  ]);
  for (const title of titles) {
    const text = title.replace("%s", "Example Capital (Demo)");
    expect(claimProblems(text), text).toEqual([]);
    expect(text, text).not.toMatch(/[a-z]+_[a-z]+|CR0|\b[0-9]{3,}\b/);
  }
});

test("the database computes with the same expression and thresholds as TypeScript", () => {
  expect(sql).toMatch(/amount_cents bigint generated always as \(\(base_cents \* rate_bp \+ 5000\) \/ 10000\) stored/);
  // FX-0 (C397, C398): no automatic rate; an agreed amount is the fee itself
  const fx0 = readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith("_funding_fx0_fixes.sql"))!), "utf8");
  expect(fx0).toContain("alter column rate_bp drop default");
  expect(fx0).toContain("alter column amount_cents set expression as (coalesce(fixed_cents, (base_cents * rate_bp + 5000) / 10000))");
  expect(fx0).not.toMatch(/client_fee_defaults f where|1000\)\) -- DEFAULT_FEE_BP/);
  expect(markFunded).toContain(`v_late := private.add_business_days(v_due, ${PAYOUT_LATE_BUSINESS_DAYS}); -- PAYOUT_LATE_BUSINESS_DAYS`);
  // the commission rounds half up to the cent, as the fee does (review m7)
  expect(markFunded).toContain("* v_rule.rate_bp + 5000) / 10000;");
});

test("CODE_MESSAGES holds CR024, CR025 and CR033 with their exact text", () => {
  expect(CODE_MESSAGES).toMatchObject({
    CR024: "Use Mark funded to close a funding deal.",
    CR025: "Save the lender's funding confirmation in the vault first.",
    CR033: "The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.",
  });
});

// ---------------------------------------------------------------- F2-A (funding F-2 spec §5.2 (e) to (g), §5.4): the late fee and the fee's words

// G3: lateFeeCents and its SQL twin private.funding_late_cents read one fixture; the pgTAP file holds its literal
test("F2-A: lateFeeCents is the business days late, at most the cap, times the fee a day, as late-fee.json pins it", () => {
  for (const c of lateFixture) expect(lateFeeCents(c.days, c), JSON.stringify(c)).toBe(c.late_cents);
  expect(lateFeeCents(-2, AGREEMENT)).toBe(0); // never below zero
});

test("F2-A: the pgTAP file's late-fee literal is the fixture", () => {
  const pg = readFileSync("supabase/tests/funding_f2_fees.test.sql", "utf8");
  const block = pg.match(/-- the late fees\n([\s\S]*?)\) v \(days, per_day, max_days, cents\)/);
  expect(block).not.toBeNull();
  const rows = [...block![1]!.matchAll(/\((\d+), (\d+), (\d+), (\d+)\)/g)].map((m) => ({
    days: Number(m[1]), late_cents_per_business_day: Number(m[2]), late_max_business_days: Number(m[3]), late_cents: Number(m[4]),
  }));
  expect(rows).toEqual(lateFixture);
});

// The fee agreement's terms as a fee consent's scope holds them, and a $6,000 fee (10% of $60,000 funded) due Nov 25, 2026
const AGREEMENT = { due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 };
const line: FeeFigures = {
  id: 3, status: "to_invoice", rate_bp: 1000, basis: "funded_amount", base_cents: 6_000_000, fixed_cents: null, amount_cents: 600_000, late_fee_cents: 0, paid_cents: null,
  due_on: "2026-11-25", invoiced_on: null, paid_on: null, invoice_ref: null, late_stops_on: null, late: { days: 0, so_far_cents: 0 }, terms: AGREEMENT,
};
const view = (over: Partial<FeeFigures>) => feeView({ ...line, ...over });
const LATE_LINE = "Late fee so far: $75 · $25 for each business day late, up to 100 days ($2,500).";

test("F2-A: the Money section's words for each row of §5.4's table", () => {
  // Not billed
  expect(view({})).toEqual({ chip: { text: "Not billed yet", tone: "neutral" }, lines: ["Due Nov 25, 2026"], actions: ["record_bill"], addLateCents: 0 });
  // Not billed and late: record the bill, then add the late fee
  expect(view({ late: { days: 3, so_far_cents: 7500 } })).toEqual({
    chip: { text: "Not billed · late 3 business days", tone: "warning" }, lines: [LATE_LINE], actions: ["record_bill", "add_late"], addLateCents: 7500,
  });
  const billed = { status: "invoiced", invoiced_on: "2026-11-23" };
  // Billed
  expect(view(billed)).toEqual({ chip: { text: "Billed Nov 23, 2026", tone: "info" }, lines: ["Owed $6,000"], actions: ["mark_paid"], addLateCents: 0 });
  // Billed and late, the late fee not added yet
  expect(view({ ...billed, late: { days: 3, so_far_cents: 7500 } })).toEqual({
    chip: { text: "Late · 3 business days", tone: "warning" }, lines: [`${LATE_LINE} Not added yet.`, "Owed $6,000"], actions: ["add_late", "mark_paid"], addLateCents: 7500,
  });
  // ... and once added
  expect(view({ ...billed, late_fee_cents: 7500, late: { days: 3, so_far_cents: 7500 } })).toMatchObject({ lines: [`${LATE_LINE} Added.`, "Owed $6,075"], actions: ["mark_paid"] });
  // ... a day later, one more day to add
  expect(view({ ...billed, late_fee_cents: 7500, late: { days: 4, so_far_cents: 10_000 } })).toMatchObject({ actions: ["add_late", "mark_paid"], addLateCents: 2500 });
  // Part paid
  expect(view({ ...billed, late_fee_cents: 7500, paid_cents: 300_000, paid_on: "2026-12-01", late: { days: 3, so_far_cents: 7500 } })).toEqual({
    chip: { text: "Part paid", tone: "info" }, lines: ["Owed $3,075 of $6,075"], actions: ["mark_paid"], addLateCents: 0,
  });
  // Paid
  expect(view({ ...billed, status: "paid", paid_cents: 600_000, paid_on: "2026-12-01", late: null })).toEqual({
    chip: { text: "Paid Dec 1, 2026", tone: "success" }, lines: [], actions: [], addLateCents: 0,
  });
  // No due date (an older consent)
  expect(view({ due_on: null, terms: {}, late: { days: 0, so_far_cents: 0 } })).toEqual({
    chip: { text: "Not billed yet", tone: "neutral" }, lines: ["No due date: this fee was agreed before the fee agreement, so no late fee applies."], actions: ["record_bill"], addLateCents: 0,
  });
  // Void
  // fix round 1 (EN894, minor 8): a void line says it is not owed
  expect(view({ status: "void", late: null })).toEqual({ chip: { text: "Void", tone: "neutral" }, lines: ["Void: this fee is not owed."], actions: [], addLateCents: 0 });
  // fix round 1 (EN894, minor 10): the late fee so far keeps its meaning in the part-paid state too
  expect(view({ ...billed, paid_cents: 300_000, paid_on: "2026-12-01", late: { days: 3, so_far_cents: 7500 } })).toMatchObject({
    lines: [`${LATE_LINE} Not added yet.`, "Owed $3,000 of $6,000"], actions: ["add_late", "mark_paid"], addLateCents: 7500,
  });
});

test("F2-A: owed is the fee plus the late fee added less what was paid, never below zero", () => {
  expect(owedCents({ amount_cents: 600_000, late_fee_cents: 7500, paid_cents: 300_000 })).toBe(307_500);
  expect(owedCents({ amount_cents: 600_000, late_fee_cents: 0, paid_cents: null })).toBe(600_000);
  expect(owedCents({ amount_cents: 600_000, late_fee_cents: 2500, paid_cents: 602_500 })).toBe(0);
});

test("F2-A: the fee's one-line meaning (G2)", () => {
  expect(feeMeaning(line)).toBe("10% of the $60,000 funded, as the fee agreement says. Due 2 business days after the money arrived.");
  expect(feeMeaning({ ...line, basis: "net_disbursed", base_cents: 5_000_000, terms: {}, due_on: null })).toBe("10% of the $50,000 net disbursed, as the client agreed.");
  expect(feeMeaning({ ...line, rate_bp: null, fixed_cents: 250_000, terms: null, due_on: null })).toBe("A fixed amount, as the client agreed.");
  expect(feeMeaning({ ...line, terms: { ...AGREEMENT, due_business_days: 1 } })).toContain("Due 1 business day after the money arrived.");
});

test("F2-A: the fee figures from the page's rows: the consent's terms, and the late fee so far from Fees owed (a paid line has none)", () => {
  const row = {
    id: 3, status: "invoiced", rate_bp: 1000, basis: "funded_amount", base_cents: 6_000_000, fixed_cents: null, amount_cents: 600_000, late_fee_cents: 0, paid_cents: null,
    due_on: "2026-11-25", invoiced_on: "2026-11-23", paid_on: null, invoice_ref: "FA-1", late_stops_on: null, authorizations: { scope: { fee_bp: 1000, ...AGREEMENT } },
  };
  const owed = [{ fee_id: 9, late_days: 1, late_so_far_cents: 2500 }, { fee_id: 3, late_days: 3, late_so_far_cents: 7500 }];
  expect(feeFigures(row, owed)).toMatchObject({ id: 3, terms: AGREEMENT, late: { days: 3, so_far_cents: 7500 } });
  expect(feeFigures({ ...row, status: "paid" }, [])).toMatchObject({ late: null });
  expect(feeFigures({ ...row, authorizations: null }, owed)).toMatchObject({ terms: null });
  expect(feeFigures({ ...row, authorizations: { scope: { fee_bp: 1000, late_max_business_days: "100" } } }, owed).terms).toEqual({}); // only whole numbers
});

test("F2-A: every fee word passes the claims check", () => {
  const all = [
    ...Object.values(FEE_WORDS).flatMap((w) => (typeof w === "string" ? [w as string] : [])),
    FEE_WORDS.addLate(7500), FEE_WORDS.addLateQuestion(7500, "Brightline"), FEE_WORDS.lateWarning(7500), FEE_WORDS.paidSaved(2500), FEE_WORDS.paidSaved(0),
    ...[view({}), view({ late: { days: 3, so_far_cents: 7500 } }), view({ status: "invoiced", invoiced_on: "2026-11-23", late: { days: 3, so_far_cents: 7500 } })].flatMap((v) => [v.chip.text, ...v.lines]),
    feeMeaning(line),
  ];
  for (const words of all) expect(claimProblems(words), words).toEqual([]);
  expect(FEE_WORDS.addLateQuestion(7500, "Brightline")).toBe("Add a $75 late fee to what Brightline owes? Bill it in your invoicing tool too.");
  expect(FEE_WORDS.lateWarning(7500)).toBe("A $75 late fee is not added yet. Add it first, or it will not be charged.");
  // fix round 1 (EN894, I2 and minor 5)
  expect(FEE_WORDS.lateAddedOwed(602_500)).toBe("Late fee added. $6,025 is owed now. Save the payment to record it.");
  expect(FEE_WORDS.whyHint).toBe("Everyone on your team can read this. Leave amounts out.");
  for (const words of [FEE_WORDS.lateAddedOwed(602_500), FEE_WORDS.whyHint]) expect(claimProblems(words), words).toEqual([]);
});

// EN901 (M6): Mark funded's warning with no fee consent in force: the fee agreement on business funding, else plain words
test("EN901 M6: the no-fee warning names the fee agreement on business funding only", () => {
  expect(noFeeWarning(true, "Dana")).toBe("No fee agreement is signed, so no fee line will be made. Ask Dana to sign it first.");
  expect(noFeeWarning(true, "")).toBe("No fee agreement is signed, so no fee line will be made. Ask the client to sign it first.");
  expect(noFeeWarning(false, "Dana")).toBe("No fee consent is in force, so no fee line will be made.");
  for (const words of [noFeeWarning(true, "Dana"), noFeeWarning(false, "Dana")]) expect(claimProblems(words)).toEqual([]);
});
