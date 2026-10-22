// Invoices and payments by hand (engine Task 24): zod first, the member's own session for every check, the service role (scopedDb) only
// for the invoice write after them, database errors in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});

import { copyInvoice, createInvoice, editInvoice, invoiceFee, markInvoiceSent, recordPayment, removeDraftInvoice, saveInvoiceSettings, setDefaultProvider, voidInvoice, voidManualPayment } from "@/lib/actions/payments";
import { ADMIN_ONLY } from "@/lib/actions/common";
import { fake, failure } from "./fake-supabase";

const M = "11111111-1111-1111-1111-111111111111";
const invoice = { client_id: 7, contact_id: 5, opportunity_id: 21, description: " Furnace repair ", amount: "$1,250.50", due_on: "2026-11-01" };

beforeEach(() => {
  fake.reset();
  fake.user = { id: M };
  fake.ok("clients.select", { pack_key: "hvac", agency_id: 1, timezone: "America/Chicago" });
  fake.ok("rpc.client_powers", [{ admin: true, money: true, vault: true }]);
  fake.ok("payment_settings.select", null); // no row yet: Manual
  fake.ok("connections.select", []);
  fake.ok("invoices.insert", { id: 31 });
});

test("a new invoice is a draft on the default provider with the client's title and terms, written after the member's own checks", async () => {
  fake.ok("payment_settings.select", { invoice_due_days: 14, invoice_title: "Bill", invoice_terms: "Pay by check." });
  expect(await createInvoice(invoice)).toEqual({ ok: true, data: { id: 31 } });
  const insert = fake.one("invoices.insert");
  expect(insert.payload).toEqual([
    {
      contact_id: 5, opportunity_id: 21, provider: "manual", status: "draft", kind: "invoice", total_cents: 125050, due_on: "2026-11-01", description: "Furnace repair",
      title: "Bill", terms: "Pay by check.", created_by: M, client_id: 7,
    },
  ]);
  // the client was read with the member's session first (row-level security: no access, no invoice)
  expect(fake.calls.findIndex((c) => c.key === "clients.select")).toBeLessThan(fake.calls.findIndex((c) => c.key === "invoices.insert"));
});

test("needs a description and an amount above zero; the due date is optional", async () => {
  expect(await createInvoice({ ...invoice, description: " ", amount: "0" })).toMatchObject({ ok: false, fieldErrors: { description: expect.any(String), amount: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
  expect(await createInvoice({ ...invoice, due_on: "" })).toEqual({ ok: true, data: { id: 31 } });
});

test("a credit-repair client is refused before any provider call (EN7)", async () => {
  fake.ok("clients.select", { pack_key: "credit-repair", agency_id: 1, timezone: "America/Chicago" });
  expect(await createInvoice(invoice)).toEqual({ ok: false, error: "Credit repair billing is not available yet." });
  expect(fake.all("invoices.insert")).toHaveLength(0);
  expect(fake.all("payment_settings.select")).toHaveLength(0);
});

test("a funding client's invoice needs the money power (EN10)", async () => {
  fake.ok("clients.select", { pack_key: "funding", agency_id: 1 });
  fake.ok("rpc.client_powers", [{ admin: false, money: false, vault: false }]);
  expect(await createInvoice(invoice)).toMatchObject({ ok: false, error: expect.stringContaining("money") });
  expect(fake.all("invoices.insert")).toHaveLength(0);
});

test("a client the member cannot reach gets no invoice", async () => {
  fake.ok("clients.select", null);
  expect(await createInvoice(invoice)).toMatchObject({ ok: false });
  expect(fake.all("invoices.insert")).toHaveLength(0);
});

test("a default provider that is not connected any more is refused in words, never Manual in its place", async () => {
  fake.ok("payment_settings.select", { default_provider: "stripe" });
  expect(await createInvoice(invoice)).toMatchObject({ ok: false, error: expect.stringContaining("Settings → Payments") });
  expect(fake.all("invoices.insert")).toHaveLength(0);
});

test("records cash, a check or another payment in cents through payment_record_manual", async () => {
  fake.ok("invoices.select", { status: "open", total_cents: 50000, amount_paid_cents: 0 });
  fake.ok("rpc.payment_record_manual", 12);
  expect(await recordPayment({ invoice_id: 31, amount: "500", method: "cash" })).toEqual({ ok: true, data: { id: 12 } });
  expect(fake.one("rpc.payment_record_manual").payload).toEqual({ p_invoice_id: 31, p_amount_cents: 50000, p_method: "cash", p_note: null });
  expect(await recordPayment({ invoice_id: 31, amount: "500", method: "card" as never })).toMatchObject({ ok: false, fieldErrors: { method: expect.any(String) } });
});

test("no more than the amount due, and nothing on a paid invoice", async () => {
  fake.ok("invoices.select", { status: "partially_paid", total_cents: 50000, amount_paid_cents: 20000 });
  expect(await recordPayment({ invoice_id: 31, amount: "300.01", method: "check" })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { amount: "Enter at most $300.00, the amount due" },
  });
  fake.ok("invoices.select", { status: "paid", total_cents: 50000, amount_paid_cents: 50000 });
  expect(await recordPayment({ invoice_id: 31, amount: "1", method: "check" })).toEqual({ ok: false, error: "This invoice is paid or closed." });
  expect(fake.all("rpc.payment_record_manual")).toHaveLength(0);
});

test("staff cannot remove a payment: the database's CR007 in words", async () => {
  fake.fail("rpc.payment_void_manual", failure("CR007"));
  expect(await voidManualPayment({ payment_id: 12 })).toEqual({ ok: false, error: ADMIN_ONLY });
  fake.ok("rpc.payment_void_manual", null);
  expect(await voidManualPayment({ payment_id: 12 })).toEqual({ ok: true, data: { id: 12 } });
});

test("the default provider: only one paymentProvidersFor offers, Stripe never for a funding client (PY001 words first)", async () => {
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("payment_settings.update", [{ client_id: 7 }]);
  expect(await setDefaultProvider({ client_id: 7, provider: "manual" })).toEqual({ ok: true, data: { id: 7 } });
  expect(fake.one("payment_settings.update").payload).toEqual({ default_provider: "manual" });

  expect(await setDefaultProvider({ client_id: 7, provider: "square" })).toMatchObject({ ok: false, fieldErrors: { provider: "Connect Square first" } });
  fake.ok("clients.select", { pack_key: "funding", agency_id: 1 });
  fake.ok("connections.select", [{ provider: "stripe" }]);
  expect(await setDefaultProvider({ client_id: 7, provider: "stripe" })).toMatchObject({
    ok: false,
    fieldErrors: { provider: "Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI." },
  });
});

test("the first save makes the row; staff are refused before anything is written", async () => {
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("payment_settings.update", []);
  fake.ok("payment_settings.insert", [{ client_id: 7 }]);
  expect(await setDefaultProvider({ client_id: 7, provider: "manual" })).toEqual({ ok: true, data: { id: 7 } });
  expect(fake.one("payment_settings.insert").payload).toEqual({ client_id: 7, default_provider: "manual" });
  fake.reset();
  fake.user = { id: M };
  fake.ok("clients.select", { pack_key: "hvac", agency_id: 1 });
  fake.ok("agency_members.select", { role: "staff" });
  expect(await setDefaultProvider({ client_id: 7, provider: "manual" })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(fake.all("payment_settings.update")).toHaveLength(0);
});

// ---------------------------------------------------------------- Task 34a: edit, copy, void, remove, the fee, the settings

// Task C166: what invoice_claim answers for a fresh claim (its lease end on the database's clock)
const CLAIMED = { taken: true, fresh: true, tried_at: "2026-10-17T12:00:00.000+00:00", until: "2026-10-17T12:15:00.000+00:00", request_id: null };
const draft = {
  id: 31, client_id: 7, contact_id: 5, opportunity_id: 21, number: "INV-0004", kind: "invoice", status: "draft", provider: "manual", provider_invoice_id: null,
  provider_tried_at: null, total_cents: 125050, amount_paid_cents: 0, description: "Furnace repair", due_on: "2026-11-01", title: "Invoice", terms: null, hosted_url: null, sent_at: null,
  lines: [], discount: null, taxes: [], tax_inclusive: false, // Task 34b: an invoice that is one amount
};

test("a draft is changed while no provider has it; anything else is refused in words", async () => {
  fake.ok("invoices.select", draft);
  fake.ok("invoices.update", [{ id: 31 }]);
  const change = { invoice_id: 31, description: "Furnace repair and filter", amount: "1,300", due_on: "2026-11-15", title: "Invoice", terms: "Net 15" };
  expect(await editInvoice(change)).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("invoices.update").payload).toEqual({ description: "Furnace repair and filter", total_cents: 130000, due_on: "2026-11-15", title: "Invoice", terms: "Net 15" });
  fake.ok("invoices.select", { ...draft, status: "open" });
  expect(await editInvoice(change)).toEqual({ ok: false, error: "Only a draft can be changed. Copy this invoice to make a new draft." });
  fake.ok("invoices.select", { ...draft, provider: "stripe", provider_tried_at: "2026-10-14T10:00:00Z" });
  expect(await editInvoice(change)).toMatchObject({ ok: false, error: expect.stringContaining("Stripe may already have this invoice") });
  fake.ok("invoices.select", null); // not readable: another client's, or a funding client's for staff without the money power (EN10)
  expect(await editInvoice(change)).toEqual({ ok: false, error: "Invoice not found." });
  expect(fake.all("invoices.update")).toHaveLength(1);
});

// C146: one payment of a split invoice is changed through that invoice, whatever its lines (the lines check alone named the editor)
test("one payment of an invoice paid in parts is never changed on its own", async () => {
  fake.ok("invoices.select", { ...draft, installment_of: 30, lines: [{ description: "Payment 1 of 3 on INV-0003", quantity: 1, unit_cents: 125050, taxable: false }] });
  const change = { invoice_id: 31, description: "Payment 1", amount: "1", due_on: "", title: "Invoice", terms: "" };
  expect(await editInvoice(change)).toEqual({ ok: false, error: "This is one payment of an invoice paid in parts. Change, send or void that invoice instead." });
  fake.ok("invoices.select", { ...draft, installment_of: 30 });
  expect(await editInvoice(change)).toEqual({ ok: false, error: "This is one payment of an invoice paid in parts. Change, send or void that invoice instead." });
  expect(fake.all("invoices.update")).toHaveLength(0);
});

test("a copy is a new draft with the same line, due the default days from today", async () => {
  fake.ok("invoices.select", { ...draft, status: "paid", amount_paid_cents: 125050 });
  fake.ok("invoices.insert", { id: 32, number: "INV-0005" });
  expect(await copyInvoice({ invoice_id: 31 })).toEqual({ ok: true, data: { id: 32, number: "INV-0005" } });
  expect(fake.one("invoices.insert").payload).toMatchObject([{ status: "draft", total_cents: 125050, description: "Furnace repair", contact_id: 5, opportunity_id: 21 }]);
});

test("void: an unpaid invoice through invoice_void; one with a payment is refused", async () => {
  fake.ok("invoices.select", { ...draft, status: "open" });
  fake.ok("rpc.invoice_void", true);
  expect(await voidInvoice({ invoice_id: 31 })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("rpc.invoice_void").payload).toEqual({ p_invoice_id: 31, p_actor: M, p_client_id: 7 });
  fake.ok("invoices.select", { ...draft, status: "partially_paid", amount_paid_cents: 100 });
  expect(await voidInvoice({ invoice_id: 31 })).toMatchObject({ ok: false, error: expect.stringContaining("has a payment") });
  expect(fake.all("rpc.invoice_void")).toHaveLength(1);
  expect(fake.all("rpc.invoice_claim")).toHaveLength(0); // an open invoice has no lease
  // Task C174 (C170): a draft is claimed before it is voided; one a send holds is being sent, and nothing is voided
  fake.ok("rpc.invoice_claim", { taken: false, until: CLAIMED.until, request_id: null });
  fake.ok("invoices.select", draft);
  expect(await voidInvoice({ invoice_id: 31 })).toEqual({ ok: false, error: "This is being sent right now. Try again in a minute." });
  expect(fake.all("rpc.invoice_void")).toHaveLength(1);
});

test("removing a draft is for owners and admins (Task 26 N2)", async () => {
  fake.ok("invoices.select", draft);
  fake.ok("agency_members.select", { role: "staff" });
  expect(await removeDraftInvoice({ invoice_id: 31 })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(fake.all("rpc.invoice_claim")).toHaveLength(0);
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("rpc.invoice_claim", CLAIMED);
  fake.okOnce("invoices.select", draft); // the read
  fake.okOnce("invoices.select", [draft]); // the row the claim took
  fake.ok("rpc.invoice_remove_draft", true);
  expect(await removeDraftInvoice({ invoice_id: 31 })).toEqual({ ok: true, data: { id: 31 } });
  // Task C174 (C170): the lease is taken first and named to invoice_remove_draft (its own lease is not a send's)
  expect(fake.one("rpc.invoice_claim").payload).toEqual({ p_invoice_id: 31, p_provider: "manual", p_tried_at: null, p_request_id: null, p_client_id: 7 });
  expect(fake.one("rpc.invoice_remove_draft").payload).toEqual({ p_invoice_id: 31, p_actor: M, p_lease: CLAIMED.until, p_client_id: 7 });
  // a send holds it: being sent, nothing removed
  fake.ok("rpc.invoice_claim", { taken: false, until: CLAIMED.until, request_id: null });
  expect(await removeDraftInvoice({ invoice_id: 31 })).toEqual({ ok: false, error: "This is being sent right now. Try again in a minute." });
  expect(fake.all("rpc.invoice_remove_draft")).toHaveLength(1);
  fake.ok("invoices.select", { ...draft, status: "open" });
  expect(await removeDraftInvoice({ invoice_id: 31 })).toEqual({ ok: false, error: "Only a draft can be removed. Void an invoice that was sent." });
  expect(fake.all("rpc.invoice_remove_draft")).toHaveLength(1);
});

test("Invoice this fee: fee_invoice in the member's name; its own refusals in its words, nothing else from the database", async () => {
  fake.ok("deal_fees.select", { client_id: 7 });
  fake.ok("clients.select", { pack_key: "funding", agency_id: 1, timezone: "America/Chicago" });
  fake.ok("rpc.fee_invoice", 44);
  expect(await invoiceFee({ fee_id: 3 })).toEqual({ ok: true, data: { id: 44 } });
  expect(fake.one("rpc.fee_invoice").payload).toEqual({ p_fee_id: 3, p_due_on: null });
  fake.fail("rpc.fee_invoice", { code: "22023", message: "This fee is already invoiced." });
  expect(await invoiceFee({ fee_id: 3 })).toEqual({ ok: false, error: "This fee is already invoiced." });
  fake.fail("rpc.fee_invoice", { code: "22023", message: "some database text" });
  expect(await invoiceFee({ fee_id: 3 })).toEqual({ ok: false, error: "Could not invoice the fee. Please try again." });
  fake.fail("rpc.fee_invoice", failure("42501"));
  expect(await invoiceFee({ fee_id: 3 })).toMatchObject({ ok: false, error: expect.stringContaining("access") });
});

test("the invoice settings: a prefix of capitals, digits and dashes (typed in any case), whole due days, https logos", async () => {
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("payment_settings.update", [{ client_id: 7 }]);
  const settings = {
    client_id: 7, invoice_prefix: "acme-", invoice_due_days: "14", invoice_title: "Invoice", invoice_terms: "", business_name: "Acme Air", business_address: "", business_phone: "", logo_url: "",
    estimate_prefix: "q-", estimate_expiry_days: "21", deposit_percent_bp: "25", deposit_state: "md",
  };
  expect(await saveInvoiceSettings(settings)).toEqual({ ok: true, data: { id: 7 } });
  expect(fake.one("payment_settings.update").payload).toEqual({
    invoice_prefix: "ACME-", invoice_due_days: 14, invoice_title: "Invoice", invoice_terms: null, business_name: "Acme Air", business_address: null, business_phone: null, logo_url: null,
    estimate_prefix: "Q-", estimate_expiry_days: 21, deposit_percent_bp: 2500, deposit_state: "MD", // Task 100b: a whole percent, a state's two letters
  });
  expect(await saveInvoiceSettings({ ...settings, deposit_percent_bp: "0", deposit_state: "XX" })).toMatchObject({
    ok: false,
    fieldErrors: { deposit_percent_bp: "Enter 1 to 100", deposit_state: "Use a state's two letters, like CA" },
  });
  // Task 36 review I-2: the estimate prefix is its own, and an estimate is valid 1 to 365 days
  expect(await saveInvoiceSettings({ ...settings, estimate_prefix: "Acme-" })).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { estimate_prefix: "Use a prefix different from the invoice prefix." } });
  expect(await saveInvoiceSettings({ ...settings, estimate_prefix: "E S", estimate_expiry_days: "0" })).toMatchObject({
    ok: false,
    fieldErrors: { estimate_prefix: "Use 1 to 12 letters, digits or dashes, like EST-", estimate_expiry_days: "Enter 1 to 365 days" },
  });
  expect(await saveInvoiceSettings({ ...settings, invoice_prefix: "IN V", invoice_due_days: "1.5", logo_url: "http://x.test/logo.png" })).toMatchObject({
    ok: false,
    fieldErrors: { invoice_prefix: expect.any(String), invoice_due_days: "Enter whole days", logo_url: "Use a link that starts with https://" },
  });
  fake.ok("agency_members.select", { role: "staff" });
  expect(await saveInvoiceSettings(settings)).toEqual({ ok: false, error: ADMIN_ONLY });
});

// ---------------------------------------------------------------- fix round 1 (EN191)

test("void says what the invoice is when the database did not void it (review M1)", async () => {
  fake.okOnce("invoices.select", { ...draft, status: "open" });
  fake.okOnce("invoices.select", { ...draft, status: "partially_paid", amount_paid_cents: 500 });
  fake.ok("rpc.invoice_void", false);
  expect(await voidInvoice({ invoice_id: 31 })).toMatchObject({ ok: false, error: expect.stringContaining("has a payment") });
});

test("a fee's invoice is copied through fee_invoice, and a fee's draft is never removed (review I1)", async () => {
  fake.ok("invoices.select", { ...draft, status: "void", deal_fee_id: 9, number: "INV-0004" });
  fake.ok("rpc.fee_invoice", 45);
  expect(await copyInvoice({ invoice_id: 31 })).toEqual({ ok: true, data: { id: 45, number: "INV-0004" } });
  expect(fake.one("rpc.fee_invoice").payload).toEqual({ p_fee_id: 9, p_due_on: null });
  expect(fake.all("invoices.insert")).toHaveLength(0);
  fake.fail("rpc.fee_invoice", { code: "22023", message: "This fee is already invoiced." });
  expect(await copyInvoice({ invoice_id: 31 })).toEqual({ ok: false, error: "This fee is already invoiced." });

  fake.ok("invoices.select", { ...draft, deal_fee_id: 9 });
  fake.ok("agency_members.select", { role: "owner" });
  expect(await removeDraftInvoice({ invoice_id: 31 })).toEqual({ ok: false, error: "This draft bills a fee. Void it instead; the fee can then be invoiced again." });
  expect(fake.all("rpc.invoice_remove_draft")).toHaveLength(0);
});

test("Mark as sent opens a Manual draft with no message, for owners and admins (review M5)", async () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(40));
  vi.stubEnv("APP_URL", "https://app.example.test");
  fake.ok("invoices.select", draft);
  fake.ok("agency_members.select", { role: "staff" });
  expect(await markInvoiceSent({ invoice_id: 31 })).toEqual({ ok: false, error: ADMIN_ONLY });
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("rpc.invoice_issue_token", null);
  fake.ok("rpc.invoice_claim", CLAIMED);
  fake.okOnce("invoices.select", draft); // the read
  fake.okOnce("invoices.select", [draft]); // the row the claim took
  fake.ok("invoices.update", [{ id: 31 }]);
  expect(await markInvoiceSent({ invoice_id: 31 })).toEqual({ ok: true, data: { id: 31 } });
  // Task C134: claimed first (as Send claims), then opened; Task C166: under a lease, ended when it returns (Mark as sent sends no message)
  expect(fake.one("rpc.invoice_claim").payload).toEqual({ p_invoice_id: 31, p_provider: "manual", p_tried_at: null, p_request_id: null, p_client_id: 7 });
  expect(fake.all("invoices.update").map((c) => c.payload)).toMatchObject([{ status: "open", sent_at: expect.any(String) }, { claim_until: null }]);
  fake.ok("invoices.select", { ...draft, provider: "stripe" });
  expect(await markInvoiceSent({ invoice_id: 31 })).toEqual({ ok: false, error: "Only a Manual invoice can be marked as sent. Send this one instead." });
  vi.unstubAllEnvs();
});

// Task C134 fix round 1 (M-3): a Mark as sent not split reaches no one until its open succeeds. An open that fails lets the claim go (the
// draft is never left claimed with no message sent), and stray coupon uses are freed only once it is open.
test("Mark as sent lets its claim go when the open fails, and frees stray coupon uses only once it is open", async () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(40));
  vi.stubEnv("APP_URL", "https://app.example.test");
  const claimed = { ...draft, provider_tried_at: CLAIMED.tried_at };
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("rpc.invoice_issue_token", null);
  fake.ok("rpc.invoice_claim", CLAIMED);
  fake.okOnce("invoices.select", draft);
  fake.okOnce("invoices.select", [claimed]); // the row the claim took
  fake.failOnce("invoices.update", { code: "XX000" }); // the open
  expect(await markInvoiceSent({ invoice_id: 31 })).toMatchObject({ ok: false });
  expect(fake.all("invoices.update").map((c) => c.payload)).toMatchObject([{ status: "open" }, { provider_tried_at: null, claim_until: null }, { claim_until: null }]);
  expect(fake.all("coupon_redemptions.delete")).toHaveLength(0);

  fake.calls = [];
  fake.okOnce("invoices.select", draft);
  fake.okOnce("invoices.select", [claimed]);
  fake.ok("invoices.update", [{ id: 31 }]);
  expect(await markInvoiceSent({ invoice_id: 31 })).toEqual({ ok: true, data: { id: 31 } });
  const order = fake.calls.map((c) => c.key).filter((key) => ["rpc.invoice_claim", "invoices.update", "coupon_redemptions.delete"].includes(key));
  expect(order).toEqual(["rpc.invoice_claim", "invoices.update", "coupon_redemptions.delete", "invoices.update"]); // claimed, opened, the strays freed, the lease ended
  vi.unstubAllEnvs();
});
