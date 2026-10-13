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

import { createInvoice, recordPayment, setDefaultProvider, voidManualPayment } from "@/lib/actions/payments";
import { ADMIN_ONLY } from "@/lib/actions/common";
import { fake, failure } from "./fake-supabase";

const M = "11111111-1111-1111-1111-111111111111";
const invoice = { client_id: 7, contact_id: 5, opportunity_id: 21, description: " Furnace repair ", amount: "$1,250.50", due_on: "2026-11-01" };

beforeEach(() => {
  fake.reset();
  fake.user = { id: M };
  fake.ok("clients.select", { pack_key: "hvac", agency_id: 1 });
  fake.ok("rpc.client_powers", [{ admin: true, money: true, vault: true }]);
  fake.ok("payment_settings.select", null); // no row yet: Manual
  fake.ok("connections.select", []);
  fake.ok("invoices.insert", { id: 31 });
});

test("an invoice with the Manual default is a record with no link, written after the member's own checks", async () => {
  expect(await createInvoice(invoice)).toEqual({ ok: true, data: { id: 31 } });
  const insert = fake.one("invoices.insert");
  expect(insert.payload).toEqual([
    { contact_id: 5, opportunity_id: 21, provider: "manual", status: "open", kind: "invoice", total_cents: 125050, due_on: "2026-11-01", description: "Furnace repair", created_by: M, client_id: 7 },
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
  fake.ok("clients.select", { pack_key: "credit-repair", agency_id: 1 });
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
