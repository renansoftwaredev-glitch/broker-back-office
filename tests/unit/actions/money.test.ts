import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { MarkFundedForm } from "@/components/funding/mark-funded-form";
import { VaultUpload } from "@/components/funding/vault-upload";
import { type CommissionEvent, type CommissionLine, type FeeLine, MoneySection } from "@/components/funding/money-section";
import { MoveStageForm } from "@/components/move-stage-form";
import { CODE_MESSAGES, dbFailure } from "@/lib/actions/common";
import { markFunded, recordClawback, recordCommission, recordReturned, updateFee } from "@/lib/actions/money";
import { claimProblems } from "@/lib/funding/claims";
import { FEE_STATUS_WORDS, feePercent, feeTermsWords, markFundedState, markFundedWords, MONEY_WORDS, NO_FEE_TEXT, type NoFeeReason, payoutWords, shortWords, varianceWords } from "@/lib/funding/money";
import { addDays, localDate } from "@/lib/time";
import { fake, textOf } from "./fake-supabase";

// Money on the deal and Mark funded (Funding Task 27, spec §9.1, §9.2; carries 1-9).
const TZ = "America/Chicago";
const today = localDate(new Date(), TZ);
const mark = { opportunity_id: 21, lender_id: 5, funded_on: today, funded: "50,000.00", net_disbursed: "48500" };

beforeEach(() => {
  fake.reset();
  // made after the plans migration, so not an own account by the launch backfill: answer as one (plans Task 8, PE1)
  fake.allModulesOn(4);
  fake.ok("opportunities.select", { client_id: 4, clients: { timezone: TZ } });
});

// ---------------------------------------------------------------- markFunded

describe("markFunded", () => {
  test("Mark funded sends cents and shows the funding-confirmation message on CR025", async () => {
    fake.ok("rpc.deal_mark_funded", { fee: "created", commission: "created" });
    expect(await markFunded(mark)).toEqual({ ok: true, data: { fee: "created", commission: "created" } });
    expect(fake.one("rpc.deal_mark_funded").payload).toEqual({
      p_opportunity_id: 21, p_lender_id: 5, p_funded_on: today, p_funded_cents: 5_000_000, p_net_disbursed_cents: 4_850_000,
    });
    fake.fail("rpc.deal_mark_funded", { code: "CR025", message: "raw database text" });
    expect(await markFunded(mark)).toEqual({ ok: false, error: "Save the lender's funding confirmation in the vault first." });
    fake.fail("rpc.deal_mark_funded", { code: "CR024", message: "raw database text" });
    expect(await markFunded(mark)).toEqual({ ok: false, error: "Use Mark funded to close a funding deal." });
  });

  test("dollars become integer cents with no float drift; more than 2 decimals, negative amounts and zero are refused before any call", async () => {
    fake.ok("rpc.deal_mark_funded", { fee: "created", commission: "created" });
    await markFunded({ ...mark, funded: "123456.78", net_disbursed: "$123,456.78" });
    expect(fake.one("rpc.deal_mark_funded").payload).toMatchObject({ p_funded_cents: 12_345_678, p_net_disbursed_cents: 12_345_678 });
    fake.reset();
    for (const typed of ["1.234", "-5", "0", "0.00", "", "fifty", "1,00"]) {
      expect(await markFunded({ ...mark, funded: typed }), typed).toMatchObject({ ok: false, fieldErrors: { funded: expect.any(String) } });
      expect(await markFunded({ ...mark, net_disbursed: typed }), typed).toMatchObject({ ok: false, fieldErrors: { net_disbursed: expect.any(String) } });
    }
    expect(await markFunded({ ...mark, funded: "100", net_disbursed: "100.01" })).toMatchObject({
      ok: false, fieldErrors: { net_disbursed: "Cash received (net) cannot be more than the funded amount" }, // F2-1 fix round 2: one name
    });
    expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
  });

  test("the funded date is a real day, no later than today in the client's zone plus one day of tolerance", async () => {
    fake.ok("rpc.deal_mark_funded", { fee: "created", commission: "created" });
    for (const day of ["2026-02-30", "10/09/2026", "", "2200-01-01"]) {
      expect(await markFunded({ ...mark, funded_on: day }), day).toMatchObject({ ok: false, fieldErrors: { funded_on: expect.any(String) } });
    }
    expect(await markFunded({ ...mark, funded_on: addDays(today, 2) })).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { funded_on: "Use today or an earlier date" } });
    expect(fake.all("rpc.deal_mark_funded")).toEqual([]);
    expect(fake.all("opportunities.select")[0]!.filters).toEqual([["eq", "id", 21], ["maybeSingle"]]);
    // one day of tolerance: the database then holds the client's own today
    expect(await markFunded({ ...mark, funded_on: addDays(today, 1) })).toMatchObject({ ok: true });
    // a deal the caller cannot see reads as no row: the database refuses it, with no oracle
    fake.ok("opportunities.select", null);
    fake.fail("rpc.deal_mark_funded", { code: "42501", message: "client not found" });
    expect(await markFunded(mark)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  });

  test("the database's 22023 sentences are shown exactly as they come back", async () => {
    for (const message of [
      "Record the lender's acceptance first: the client chose the offer, and the submission is marked accepted.",
      "This deal is already marked funded with other figures.",
      "Mark funded is for deals in a funding pipeline.",
    ]) {
      fake.fail("rpc.deal_mark_funded", { code: "22023", message });
      expect(await markFunded(mark)).toEqual({ ok: false, error: message });
    }
  });

  test("fix round 1, M7: an amount above $1,000,000,000.00 is refused; that amount itself is not", async () => {
    expect(await markFunded({ ...mark, funded: "1,000,000,000.01" })).toMatchObject({ ok: false, fieldErrors: { funded: expect.any(String) } });
    expect(fake.all("rpc.deal_mark_funded")).toEqual([]);
    fake.ok("rpc.deal_mark_funded", { fee: "created", commission: "created" });
    await markFunded({ ...mark, funded: "1,000,000,000.00" });
    expect(fake.one("rpc.deal_mark_funded").payload).toMatchObject({ p_funded_cents: 100_000_000_000 });
  });

  test("a lender must be chosen", async () => {
    expect(await markFunded({ ...mark, lender_id: 0 })).toMatchObject({ ok: false, fieldErrors: { lender_id: "Choose the lender" } });
    // with the lender hub on, no lender is refused before any call too
    expect(await markFunded({ ...mark, lender_id: null })).toMatchObject({ ok: false, fieldErrors: { lender_id: "Choose the lender" } });
    expect(fake.all("rpc.deal_mark_funded")).toEqual([]);
  });

  test("PL16: without the lender hub the deal is marked funded with no lender; a lender given is refused with PL001", async () => {
    fake.ok("rpc.client_entitlements", [{ client_id: 4, all_modules: false, modules: ["automations", "crm"], usage: {} }]);
    fake.ok("rpc.deal_mark_funded", { fee: "created", commission: "off" });
    expect(await markFunded({ ...mark, lender_id: null })).toEqual({ ok: true, data: { fee: "created", commission: "off" } });
    expect(fake.one("rpc.deal_mark_funded").payload).toEqual({
      p_opportunity_id: 21, p_lender_id: null, p_funded_on: today, p_funded_cents: 5_000_000, p_net_disbursed_cents: 4_850_000,
    });
    fake.reset();
    fake.ok("rpc.client_entitlements", [{ client_id: 4, all_modules: false, modules: ["automations", "crm"], usage: {} }]);
    fake.ok("opportunities.select", { client_id: 4, clients: { timezone: TZ } });
    expect(await markFunded(mark)).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
    expect(fake.all("rpc.deal_mark_funded")).toEqual([]);
  });
});

// ---------------------------------------------------------------- the four money definers

describe("the fee line and the commission", () => {
  test("FX-0: the fee line saves its status, invoice and payment; its fee is the agreed one, so no rate is sent", async () => {
    fake.ok("rpc.fee_update", null);
    const fee = { fee_id: 3, status: "invoiced", invoice_ref: " INV-1042 ", invoiced_on: "2026-10-09", paid_on: "", paid: "" };
    expect(await updateFee(fee)).toEqual({ ok: true, data: { id: 3 } });
    expect(fake.one("rpc.fee_update").payload).toEqual({
      p_fee_id: 3, p_rate_bp: null, p_status: "invoiced", p_invoice_ref: "INV-1042", p_invoiced_on: "2026-10-09", p_paid_on: null, p_paid_cents: null,
    });
    fake.reset();
    fake.ok("rpc.fee_update", null);
    await updateFee({ ...fee, status: "paid", paid_on: "2026-10-10", paid: "5,000" });
    expect(fake.one("rpc.fee_update").payload).toMatchObject({ p_rate_bp: null, p_paid_on: "2026-10-10", p_paid_cents: 500_000 });
    fake.reset();
    expect(await updateFee({ ...fee, status: "refunded" })).toMatchObject({ ok: false, fieldErrors: { status: expect.any(String) } });
    expect(await updateFee({ ...fee, paid: "0" })).toMatchObject({ ok: false, fieldErrors: { paid: expect.any(String) } });
    expect(fake.calls).toEqual([]);
  });

  test("the fee rule's own sentences come back as written; another refusal is plain", async () => {
    const fee = { fee_id: 3, status: "paid", invoice_ref: "", invoiced_on: "", paid_on: "", paid: "" };
    fake.fail("rpc.fee_update", { code: "22023", message: "A fee cannot go from to invoice to paid." });
    expect(await updateFee(fee)).toEqual({ ok: false, error: "A fee cannot go from to invoice to paid." });
    fake.fail("rpc.fee_update", { code: "CR020", message: "raw" });
    expect(await updateFee(fee)).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
    fake.fail("rpc.fee_update", { code: "42501", message: "client not found" });
    expect(await updateFee(fee)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
    fake.fail("rpc.fee_update", { code: "CR039", message: "raw" });
    expect(await updateFee(fee)).toEqual({ ok: false, error: CODE_MESSAGES.CR039 });
  });

  test("a payout, a clawback and a return go to their definers in cents", async () => {
    fake.ok("rpc.commission_record", null);
    fake.ok("rpc.commission_clawback", null);
    fake.ok("rpc.commission_returned", null);
    // F2-3: the cents saved come back, so the form can say how short a payout is
    expect(await recordCommission({ commission_id: 8, received: "1,450.00", received_on: "2026-10-10" })).toEqual({ ok: true, data: { id: 8, received_cents: 145_000 } });
    expect(fake.one("rpc.commission_record").payload).toEqual({ p_commission_id: 8, p_received_cents: 145_000, p_received_on: "2026-10-10" });
    expect(await recordClawback({ commission_id: 8, amount: "100", on: "2026-10-11", reason: " The client defaulted " })).toEqual({ ok: true, data: { id: 8 } });
    expect(fake.one("rpc.commission_clawback").payload).toEqual({ p_commission_id: 8, p_cents: 10_000, p_on: "2026-10-11", p_reason: "The client defaulted" });
    expect(await recordReturned({ commission_id: 8, amount: "99.99", on: "2026-10-12" })).toEqual({ ok: true, data: { id: 8 } });
    expect(fake.one("rpc.commission_returned").payload).toEqual({ p_commission_id: 8, p_cents: 9_999, p_on: "2026-10-12" });

    fake.reset();
    expect(await recordCommission({ commission_id: 8, received: "0", received_on: "2026-10-10" })).toMatchObject({ ok: false, fieldErrors: { received: expect.any(String) } });
    expect(await recordCommission({ commission_id: 8, received: "10", received_on: "" })).toMatchObject({ ok: false, fieldErrors: { received_on: expect.any(String) } });
    expect(await recordClawback({ commission_id: 8, amount: "10", on: "2026-10-10", reason: " " })).toMatchObject({ ok: false, fieldErrors: { reason: "Enter the reason" } });
    expect(await recordReturned({ commission_id: 8, amount: "-1", on: "2026-10-10" })).toMatchObject({ ok: false, fieldErrors: { amount: expect.any(String) } });
    expect(fake.calls).toEqual([]);

    fake.fail("rpc.commission_clawback", { code: "22023", message: "A clawback cannot be more than the commission received." });
    expect(await recordClawback({ commission_id: 8, amount: "10", on: "2026-10-10", reason: "Default" })).toEqual({
      ok: false, error: "A clawback cannot be more than the commission received.",
    });
  });
});

// ---------------------------------------------------------------- words

describe("words", () => {
  const commission = { expected_cents: 150_000, due_on: "2026-11-09", late_on: "2026-11-17", received_on: null };
  test("a payout reads in words", () => {
    expect(payoutWords(commission, "2026-11-08")).toBe("Not due yet");
    expect(payoutWords(commission, "2026-11-17")).toBe("Due");
    expect(payoutWords(commission, "2026-11-18")).toBe("Late since Nov 18, 2026");
    expect(payoutWords({ ...commission, received_on: "2026-11-20" }, "2026-12-01")).toBe("Received Nov 20, 2026");
    expect(payoutWords({ ...commission, expected_cents: null }, "2026-11-18")).toBe("Not stated");
  });

  test("the variance reads as more or less than expected", () => {
    expect(varianceWords(150_000, 145_000)).toBe("$50 less than expected");
    expect(varianceWords(150_000, 160_050)).toBe("$100.50 more than expected");
    expect(varianceWords(150_000, 150_000)).toBe("As expected");
    expect(varianceWords(null, 150_000)).toBe("not stated");
  });

  // F2-3 (spec §13): a short payout keeps the late task open, and the save says by how much; the field is the running total
  test("a short payout says by how much; a full one, or one with nothing expected, says nothing more", () => {
    expect(shortWords(240_000, 180_000)).toBe("Short by $600: $1,800 of $2,400 received.");
    expect(shortWords(150_000, 145_050)).toBe("Short by $49.50: $1,450.50 of $1,500 received.");
    expect(shortWords(240_000, 240_000)).toBeNull();
    expect(shortWords(240_000, 250_000)).toBeNull();
    expect(shortWords(null, 180_000)).toBeNull();
    expect(MONEY_WORDS.amountReceived).toBe("Total received so far");
  });

  test("Mark funded's result in words, never a code", () => {
    expect(markFundedWords({ fee: "created", commission: "created" })).toBe(`${MONEY_WORDS.marked} ${MONEY_WORDS.feeMade} ${MONEY_WORDS.commissionMade}`);
    expect(markFundedWords({ fee: "sba", commission: "not_stated" })).toBe(`${MONEY_WORDS.marked} ${NO_FEE_TEXT.sba} ${MONEY_WORDS.commissionNotStated}`);
    expect(markFundedWords({ fee: "exists", commission: "not_stated" })).toBe(MONEY_WORDS.already);
    expect(markFundedWords({ fee: "lender_bars_fee", commission: "exists" })).toBe(MONEY_WORDS.already);
    // PL16: without the lender hub no commission is kept, so nothing is said of one
    expect(markFundedWords({ fee: "created", commission: "off" })).toBe(`${MONEY_WORDS.marked} ${MONEY_WORDS.feeMade}`);
    expect(markFundedWords({ fee: "card_product", commission: "off" })).toBe(`${MONEY_WORDS.marked} ${NO_FEE_TEXT.card_product}`);
    expect(markFundedWords({ fee: "exists", commission: "off" })).toBe(MONEY_WORDS.already);
    expect(markFundedWords({ fee: "no_fee_agreed", commission: "off" })).toBe(`${MONEY_WORDS.marked} ${NO_FEE_TEXT.no_fee_agreed}`);
    expect(NO_FEE_TEXT.no_fee_agreed).toBe("No fee line: no fee consent from the client names a fee, so none is charged.");
  });

  test("carry 9: a deal delete has its own message; a legal hold keeps its own", () => {
    expect(CODE_MESSAGES.CR034).toBe("This deal has submissions, offers or money on record and cannot be deleted. Move it to a closed stage instead.");
    expect(dbFailure({ code: "CR034", message: "raw" }, "delete the deal").result).toEqual({ ok: false, error: CODE_MESSAGES.CR034 });
    expect(dbFailure({ code: "55000", message: "raw" }, "delete the contact").result).toEqual({ ok: false, error: "This item is under legal hold." });
  });
});

// ---------------------------------------------------------------- the forms and the section

const fee: FeeLine = {
  id: 3, base_cents: 5_000_000, rate_bp: 1000, basis: "net_disbursed", fixed_cents: null, amount_cents: 500_000, status: "to_invoice", invoice_ref: null, invoiced_on: null, paid_on: null,
  paid_cents: null,
};
const commission: CommissionLine = {
  id: 8, lender: "Example Capital (Demo)", expected_cents: 150_000, due_on: "2026-11-09", late_on: "2026-11-17", received_cents: 145_000, received_on: "2026-11-10",
  clawback_ends_on: null, clawed_back_cents: 30_000, clawed_back_on: "2026-11-20", clawback_reason: "The rest, in one go", returned_cents: null, returned_on: null, fee_reason: null,
};
const events: CommissionEvent[] = [
  { id: 1, kind: "clawback", cents: 10_000, on_date: "2026-11-12", reason: "The client defaulted" },
  { id: 2, kind: "clawback", cents: 20_000, on_date: "2026-11-20", reason: "The rest, in one go" },
];
const html = (props: Partial<{ fee: FeeLine | null; commission: CommissionLine; events: CommissionEvent[] }> = {}) =>
  renderToStaticMarkup(createElement(MoneySection, { fee, commission, events, today: "2026-11-11", ...props }));
const section = (props: Parameters<typeof html>[0] = {}) => textOf(html(props));

describe("MoneySection", () => {
  test("the fee line: the agreed fee in words, its base, amount, status in words, invoice reference and paid, with the invoice line", () => {
    const text = section();
    for (const words of ["Agreed fee 10% of the net disbursed", "Base (net disbursed) $50,000", "Fee $5,000", "Status To invoice", "Invoice reference not stated", "Paid not stated", MONEY_WORDS.invoiceTool]) {
      expect(text).toContain(words);
    }
    const funded = section({ fee: { ...fee, rate_bp: 250, basis: "funded_amount", amount_cents: 125_000 } });
    for (const words of ["Agreed fee 2.5% of the amount funded", "Base (amount funded) $50,000", "Fee $1,250"]) expect(funded).toContain(words);
    const fixed = section({ fee: { ...fee, rate_bp: null, fixed_cents: 150_000, amount_cents: 150_000 } });
    expect(fixed).toContain("Agreed fee $1,500, an amount");
    expect(fixed).not.toContain("Base");
  });

  test("EN664: the invoice line links to Invoices on the page, a 24 px target; no fee line, no link", () => {
    expect(html().match(/<a [^>]*>Go to Invoices<\/a>/g)).toEqual([expect.stringMatching(/href="#invoices".*min-h-6/)]);
    expect(html({ fee: null })).not.toContain("Go to Invoices");
  });

  test("FX-0: the agreed fee reads in words, an amount or a percent of its base", () => {
    expect(feeTermsWords({ rate_bp: 1000, basis: "net_disbursed", fixed_cents: null })).toBe("10% of the net disbursed");
    expect(feeTermsWords({ rate_bp: 999, basis: "funded_amount", fixed_cents: null })).toBe("9.99% of the amount funded");
    expect(feeTermsWords({ rate_bp: null, basis: "net_disbursed", fixed_cents: 99_950 })).toBe("$999.50, an amount");
    expect(feeTermsWords({ rate_bp: null, basis: "net_disbursed", fixed_cents: 0 })).toBe("$0, an amount");
  });

  test("the commission: expected, due, payout in words, received, variance, clawback window, clawback and return", () => {
    const text = section();
    for (const words of [
      "Lender Example Capital (Demo)", "Expected $1,500", "Due Nov 9, 2026", "Payout Received Nov 10, 2026", "Received $1,450 on Nov 10, 2026", "Variance $50 less than expected",
      "Clawback window ends not stated", "Clawed back $300", "Returned after repayment not stated",
      // FR53: every clawback and return, each with its date, amount and reason
      "Clawed back $100 on Nov 12, 2026: The client defaulted", "Clawed back $200 on Nov 20, 2026: The rest, in one go",
    ]) {
      expect(text).toContain(words);
    }
    expect(section({ events: [...events, { id: 3, kind: "returned", cents: 5_000, on_date: "2027-01-05", reason: null }] })).toContain("Returned $50 on Jan 5, 2027");
    expect(section({ commission: { ...commission, expected_cents: null, received_cents: null, received_on: null } })).toContain("Expected not stated");
  });

  test("a deal with no fee line says why, in words", () => {
    for (const reason of ["never_submitted", "sba", "card_product", "lender_bars_fee", "no_fee_agreed"] as NoFeeReason[]) {
      const text = section({ fee: null, commission: { ...commission, fee_reason: reason } });
      expect(text).toContain(NO_FEE_TEXT[reason]);
      expect(text).not.toContain("Agreed fee");
    }
  });

  test("every label is a word, no code, and all copy passes the claims check", () => {
    const markup = html();
    expect(markup).not.toContain("Fee rate"); // FX-0: the fee is the agreed one; nothing here changes it
    for (const field of ["Status", "Invoice reference", "Invoiced on", "Paid on", "Amount paid", "Total received so far", "Received on"]) {
      expect(markup).toMatch(new RegExp(`<label for="[^"]+"[^>]*>${field.replace(/[()]/g, "\\$&")}</label>`));
    }
    const text = textOf(markup);
    for (const code of ["to_invoice", "_cents", "not_stated", "fee_reason", "CR0"]) expect(text).not.toContain(code);
    expect(claimProblems(text)).toEqual([]);
    expect(Object.values(MONEY_WORDS).flatMap((w) => claimProblems(w))).toEqual([]);
    expect(Object.values(FEE_STATUS_WORDS).flatMap((w) => claimProblems(w))).toEqual([]);
    expect(claimProblems(MONEY_WORDS.invoiceTool, {})).toEqual([]);
    expect(MONEY_WORDS.invoiceTool).toBe("Invoice this fee makes a draft invoice for the deal's contact. Send it from Invoices on this page; its payment marks the fee paid.");
    expect(claimProblems(MONEY_WORDS.feeInvoiced, {})).toEqual([]);
  });
});

describe("MoneySection's forms (fix round 1: FR53, M7)", () => {
  test("a clawback is offered only once a payout is received", () => {
    expect(section()).toContain(MONEY_WORDS.recordClawback);
    const unpaid = { ...commission, received_cents: null, received_on: null, clawed_back_cents: null, clawed_back_on: null };
    expect(section({ commission: unpaid, events: [] })).not.toContain(MONEY_WORDS.recordClawback);
    // fix round 2, N2: nor once everything received has been clawed back
    expect(section({ commission: { ...commission, clawed_back_cents: 144_999 } })).toContain(MONEY_WORDS.recordClawback);
    expect(section({ commission: { ...commission, clawed_back_cents: 145_000 } })).not.toContain(MONEY_WORDS.recordClawback);
  });

  test("money returned is offered only while less has come back than was clawed back", () => {
    expect(section({ commission: { ...commission, clawed_back_cents: null, clawed_back_on: null }, events: [] })).not.toContain(MONEY_WORDS.recordReturned);
    expect(section()).toContain(MONEY_WORDS.recordReturned);
    expect(section({ commission: { ...commission, returned_cents: 29_999, returned_on: "2026-12-01" } })).toContain(MONEY_WORDS.recordReturned);
    expect(section({ commission: { ...commission, returned_cents: 30_000, returned_on: "2026-12-01" } })).not.toContain(MONEY_WORDS.recordReturned);
  });

  // F2-3 fix round 1 (EN877): the payout field is the running total, and its hint, tied to the field, says so
  test("the payout field says it takes the whole amount paid so far", () => {
    const markup = html();
    const id = /<label for="([^"]+)"[^>]*>Total received so far<\/label>/.exec(markup)?.[1];
    expect(id).toBeDefined();
    const hint = "The whole amount the lender has paid on this commission, not only this payment.";
    expect(markup).toMatch(new RegExp(`<input[^>]*aria-describedby="${id}-hint"[^>]*>`));
    expect(markup).toContain(`<p id="${id}-hint" class="text-sm text-muted-foreground">${hint}</p>`);
  });

  test("a void fee line offers no change", () => {
    expect(section()).toContain(MONEY_WORDS.editFee);
    expect(section({ fee: { ...fee, status: "paid" } })).toContain(MONEY_WORDS.editFee);
    expect(section({ fee: { ...fee, status: "void" } })).not.toContain(MONEY_WORDS.editFee);
  });
});

describe("markFundedState (fix round 1, M2, M3)", () => {
  const lenders = [
    { id: 5, name: "Example Capital (Demo)", status: "active" },
    { id: 6, name: "Sample Funding (Demo)", status: "paused" },
    { id: 7, name: "Gone Lender (Demo)", status: "offboarded" },
  ];
  const at = { pipelineKey: "business_funding", stageKey: "closing", status: "open", lenders };
  const names = (state: ReturnType<typeof markFundedState>) => state.lenders.map((l) => l.name);

  test("an accepted submission gives its lender, preselected", () => {
    const state = markFundedState({ ...at, submissions: [{ lender_id: 6, status: "accepted" }, { lender_id: 5, status: "declined" }] });
    expect(state).toEqual({ state: "form", lenders: [{ id: 6, name: "Sample Funding (Demo)" }], preselected: 6, prefill: null });
  });

  // Task QF-2 (QA-1 F5): the amounts come from the offer the client chose, so nobody types them again
  test("the offer the client chose prefills the funded and net amounts; none chosen, none prefilled", () => {
    const offers = (choice: string | null) => [{ amount_cents: 5_000_000, net_disbursed_cents: 4_850_000, client_choice: choice }];
    const state = markFundedState({ ...at, submissions: [{ lender_id: 6, status: "accepted", offers: offers("accepted") }, { lender_id: 5, status: "declined", offers: offers("declined") }] });
    expect(state.prefill).toEqual({ funded: "50000.00", net: "48500.00" });
    expect(markFundedState({ ...at, submissions: [{ lender_id: 6, status: "accepted", offers: offers(null) }] }).prefill).toBeNull();
    expect(markFundedState({ ...at, submissions: [] }).prefill).toBeNull();
    const noNet = markFundedState({ ...at, submissions: [{ lender_id: 6, status: "accepted", offers: [{ amount_cents: 1_000_000, net_disbursed_cents: null, client_choice: "accepted" }] }] });
    expect(noNet.prefill).toEqual({ funded: "10000.00", net: "" });
  });

  test("a funded submission counts as accepted (a deal moved off Funded and marked again)", () => {
    expect(markFundedState({ ...at, submissions: [{ lender_id: 5, status: "funded" }] })).toMatchObject({ state: "form", preselected: 5 });
  });

  test("submissions with none accepted wait for the client's choice", () => {
    expect(markFundedState({ ...at, submissions: [{ lender_id: 5, status: "offer" }] })).toMatchObject({ state: "waiting" });
  });

  test("a deal never submitted picks from every lender that is not offboarded", () => {
    const state = markFundedState({ ...at, submissions: [] });
    expect(state).toMatchObject({ state: "form", preselected: null });
    expect(names(state)).toEqual(["Example Capital (Demo)", "Sample Funding (Demo)"]);
  });

  test("hidden unless an open funding deal sits at its pipeline's marking stage", () => {
    const submissions = [{ lender_id: 5, status: "accepted" }];
    expect(markFundedState({ ...at, submissions, status: "won" }).state).toBe("hidden");
    expect(markFundedState({ ...at, submissions, stageKey: "decisions_in" }).state).toBe("hidden");
    expect(markFundedState({ ...at, submissions, pipelineKey: "business_credit" }).state).toBe("hidden");
    expect(markFundedState({ ...at, submissions, pipelineKey: "personal_funding", stageKey: "closing" }).state).toBe("hidden");
    expect(markFundedState({ ...at, submissions, pipelineKey: "personal_funding", stageKey: "decisions_in" }).state).toBe("form");
  });
});

describe("MarkFundedForm", () => {
  const lenders = [{ id: 5, name: "Example Capital (Demo)" }, { id: 6, name: "Sample Funding (Demo)" }];
  const form = (props: Partial<Parameters<typeof MarkFundedForm>[0]>) =>
    renderToStaticMarkup(
      createElement(MarkFundedForm, { clientId: 4, contactId: 3, opportunityId: 21, state: "form", lenders, preselected: null, today: "2026-10-10", confirmation: null, prefill: null, ...props }),
    );

  // Task QF-2 (QA-1 F5): the panel says first that the lender's confirmation is needed and holds its upload (the deal's vault, one class)
  test("with no funding confirmation on file, the panel says it is needed first and holds its upload", () => {
    const html = form({});
    const text = textOf(html);
    expect(text.indexOf(MONEY_WORDS.confirmNeeded)).toBeGreaterThan(-1);
    expect(text.indexOf(MONEY_WORDS.confirmNeeded)).toBeLessThan(text.indexOf(MONEY_WORDS.fundedOn));
    expect(html).toContain('<option value="funding_confirmation" selected="">Funding confirmation</option>');
    expect(html.match(/<option value="[a-z_]+"/g)?.filter((o) => !/"(5|6)"/.test(o))).toEqual(['<option value="funding_confirmation"']);
    expect(claimProblems(text)).toEqual([]);
  });

  // QF-2 review M3: the plain-text sentence belongs only to an upload that offers dispute letters
  test("the confirmation's upload says nothing of dispute letters; an upload that offers them says it", () => {
    expect(textOf(form({}))).not.toContain("Dispute letters");
    expect(textOf(renderToStaticMarkup(createElement(VaultUpload, { clientId: 4, contactId: 3, opportunityId: 21 })))).toContain("Dispute letters may also be plain text.");
  });

  // QF-2 review M4: the Mark funded panel's upload and the Documents phase's are on one page; their ids never meet
  test("two uploads on one page share no element id", () => {
    const panel = createElement(MarkFundedForm, {
      clientId: 4, contactId: 3, opportunityId: 21, state: "form", lenders, preselected: null, today: "2026-10-10", confirmation: null, prefill: null,
    });
    const html = renderToStaticMarkup(createElement("div", null, panel, createElement(VaultUpload, { clientId: 4, contactId: 3, opportunityId: 21 })));
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(10);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  test("with the confirmation on file, the panel names it and offers no second upload; the amounts are prefilled", () => {
    const html = form({ confirmation: "funding-confirmation-1.pdf", prefill: { funded: "50000.00", net: "48500.00" } });
    expect(textOf(html)).toContain(`${MONEY_WORDS.confirmOnFile} funding-confirmation-1.pdf.`);
    expect(html).not.toContain("funding_confirmation");
    expect(html).toContain('value="50000.00"');
    expect(html).toContain('value="48500.00"');
  });

  test("with an accepted submission, its lender is preselected", () => {
    const html = form({ lenders: [lenders[0]!], preselected: 5 });
    expect(html).toContain('<option value="5" selected="">Example Capital (Demo)</option>');
    expect(html).not.toContain(MONEY_WORDS.chooseLender);
    for (const label of [MONEY_WORDS.lender, MONEY_WORDS.fundedOn, MONEY_WORDS.funded, MONEY_WORDS.net]) {
      expect(html).toMatch(new RegExp(`<label for="[^"]+"[^>]*>${label.replace(/[()]/g, "\\$&")}</label>`));
    }
    expect(html).toContain('value="2026-10-10"');
    expect(html).toContain('method="post"');
    expect(html).toContain('role="status"');
  });

  test("a direct deal offers a lender picker", () => {
    const html = form({});
    expect(html).toContain(`<option value="" selected="">${MONEY_WORDS.chooseLender}</option>`);
    expect(html).toContain("Sample Funding (Demo)");
  });

  test("PL16: without the lender hub (lenders null) the form has no lender field, only the funding figures", () => {
    const html = form({ lenders: null, confirmation: "funding-confirmation-1.pdf" }); // on file: no upload, whose type is a select
    expect(html).not.toContain(MONEY_WORDS.lender);
    expect(html).not.toContain("<select");
    for (const label of [MONEY_WORDS.fundedOn, MONEY_WORDS.funded, MONEY_WORDS.net]) {
      expect(html).toMatch(new RegExp(`<label for="[^"]+"[^>]*>${label.replace(/[()]/g, "\\$&")}</label>`));
    }
    expect(claimProblems(textOf(html))).toEqual([]);
  });

  // Task 98-3e: the form is the deal header's Mark funded panel; while it waits, the deal's Details say why (the page renders the sentence)
  test("submissions with none accepted: the form is not offered, and the sentence the page shows says why", () => {
    const text = textOf(form({ state: "waiting" }));
    expect(MONEY_WORDS.waitAccepted).toBe("Mark funded opens once the client has chosen an offer and the submission is marked accepted.");
    expect(claimProblems(MONEY_WORDS.waitAccepted)).toEqual([]);
    expect(text).not.toContain(MONEY_WORDS.fundedOn);
    expect(claimProblems(textOf(form({})))).toEqual([]);
  });
});

describe("MoveStageForm (carry 2)", () => {
  const stages = [
    { id: 1, name: "Closing", kind: "open" },
    { id: 2, name: "Funded", kind: "won" },
    { id: 3, name: "Changed Mind", kind: "lost" },
  ];
  test("on a funding pipeline no won stage is offered; elsewhere it is", () => {
    const funding = renderToStaticMarkup(createElement(MoveStageForm, { id: 9, stages, current: 1, wonByMarkFunded: true }));
    expect(funding).not.toContain(">Funded</option>");
    expect(funding).toContain(">Changed Mind</option>");
    const other = renderToStaticMarkup(createElement(MoveStageForm, { id: 9, stages, current: 1, wonByMarkFunded: false }));
    expect(other).toContain(">Funded</option>");
  });
  test("a funded deal still shows its own stage, and may leave it", () => {
    const html = renderToStaticMarkup(createElement(MoveStageForm, { id: 9, stages, current: 2, wonByMarkFunded: true }));
    expect(html).toContain('<option value="2" selected="">Funded</option>');
    expect(html).toContain(">Closing</option>");
  });
});

// ---------------------------------------------------------------- Task 36: the client fee percent (FR59) and the pack freeze (FR60)

describe("the client fee (FX-0: C397, C398)", () => {
  test("Mark funded sends no fee rate: the fee line is the one the client's fee consent names", async () => {
    fake.ok("rpc.deal_mark_funded", { fee: "created", commission: "created" });
    await markFunded(mark);
    expect(fake.one("rpc.deal_mark_funded").payload).not.toHaveProperty("p_fee_bp");
    fake.fail("rpc.deal_mark_funded", { code: "CR039", message: "raw" });
    expect(await markFunded(mark)).toEqual({ ok: false, error: CODE_MESSAGES.CR039 });
    expect(CODE_MESSAGES.CR039).toBe("This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one on their link to change it.");
    expect(claimProblems(CODE_MESSAGES.CR039!)).toEqual([]);
  });

  test("a rate in basis points reads as the percent typed", () => {
    expect([1000, 1250, 999, 0, 5000, 1].map(feePercent)).toEqual(["10", "12.5", "9.99", "0", "50", "0.01"]);
  });

  test("Mark funded asks nobody for a fee: no field, no automatic percent", () => {
    const lenders = [{ id: 5, name: "Example Capital (Demo)" }];
    const html = renderToStaticMarkup(
      createElement(MarkFundedForm, { clientId: 4, contactId: 3, opportunityId: 21, state: "form", lenders, preselected: 5, today: "2026-10-10", confirmation: "funding-confirmation-1.pdf", prefill: null }),
    );
    expect(textOf(html).replace(MONEY_WORDS.netHint, "")).not.toMatch(/fee|%/i); // the net's hint names the lender's fees, not ours
  });

  // F2-1 fix round 1 (EN873, concern 5): one name for the net everywhere, as the offer form says it (EN868); fix round 2 (EN876): neutral
  // words, as personal funding uses the same forms
  test("Mark funded names the net as the offer form does, with the same hint", () => {
    expect(MONEY_WORDS.net).toBe("Cash received (net)");
    expect(MONEY_WORDS.netHint).toBe("What lands in the bank account, after the lender's fees and any payoff.");
    expect(claimProblems(`${MONEY_WORDS.net} ${MONEY_WORDS.netHint}`)).toEqual([]);
  });

  test("CR035 says a funding or credit repair client's pack is fixed, in plain words", () => {
    expect(CODE_MESSAGES.CR035).toBe("This client's pack cannot change once it is the funding or credit repair pack.");
    expect(dbFailure({ code: "CR035", message: "raw" }, "change the client").result).toEqual({ ok: false, error: CODE_MESSAGES.CR035 });
  });
});
