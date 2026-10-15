import { expect, test } from "vitest";
import { csvText, filterQuery, invoiceStateWords, paymentStateWords, readInvoiceFilters } from "@/lib/payments/invoice-list";
import { readInvoiceView, readVoidedView } from "@/lib/payments/invoice-view";

// Task 34a: the Invoices page's filters, words and export, and the customer page's data.

test("filters keep real days, a known status and a search of letters, digits, spaces and dashes only", () => {
  expect(readInvoiceFilters({ from: "2026-10-01", to: "2026-02-30", status: "overdue", q: "INV-00,1); drop" })).toEqual({ from: "2026-10-01", to: null, status: "overdue", q: "INV-001 drop" });
  expect(readInvoiceFilters({ from: "9999-99-99", status: "anything", q: ["a", "b"] })).toEqual({ from: null, to: null, status: null, q: "a" });
  expect(filterQuery({ from: "2026-10-01", to: null, status: "due", q: "" }, { page: "2" })).toBe("?from=2026-10-01&status=due&page=2");
  expect(filterQuery({ from: null, to: null, status: null, q: "" })).toBe("");
});

test("an open invoice past its due date on the client's day reads Overdue; a payment removed as a mistake reads Removed", () => {
  expect(invoiceStateWords({ status: "open", kind: "invoice", due_on: "2026-10-13" }, "2026-10-14")).toBe("Overdue");
  expect(invoiceStateWords({ status: "partially_paid", kind: "invoice", due_on: "2026-10-14" }, "2026-10-14")).toBe("Partly paid");
  expect(invoiceStateWords({ status: "open", kind: "payment_link", due_on: null }, "2026-10-14")).toBe("Open");
  expect(invoiceStateWords({ status: "paid", kind: "invoice", due_on: "2026-01-01" }, "2026-10-14")).toBe("Paid");
  expect(paymentStateWords({ status: "failed", failure_code: "VOIDED" })).toBe("Removed");
  expect(paymentStateWords({ status: "partially_refunded", failure_code: null })).toBe("Partly refunded");
});

test("the CSV quotes what needs it and never lets a cell run as a formula", () => {
  expect(csvText([["Number", "What it is for"], ["INV-0001", 'Roof, "south" side'], ["INV-0002", "=HYPERLINK(1)"], ["INV-0003", "-5"]])).toBe(
    'Number,What it is for\r\nINV-0001,"Roof, ""south"" side"\r\nINV-0002,\'=HYPERLINK(1)\r\nINV-0003,\'-5\r\n',
  );
});

test("the customer page reads invoice_view's answer, and anything else is no invoice", () => {
  const view = {
    number: "INV-0001", title: "Invoice", status: "open", issued_on: "2026-10-14", due_on: "2026-10-28", total_cents: 5000, paid_cents: 0, due_cents: 5000,
    lines: [{ description: "Repair", quantity: 1, unit_cents: 5000, amount_cents: 5000 }], terms: null, pay_url: "http://not-https.test/x",
    business: { name: "Acme", address: null, phone: "+13125550100", logo_url: "javascript:alert(1)" },
    customer: { name: "Ana Lima", company: null, email: "ana@example.test", address: ["9 Elm St", "Austin, TX 78701"] },
  };
  expect(readInvoiceView(view)).toMatchObject({ number: "INV-0001", pay_url: null, business: { name: "Acme", logo_url: null }, customer: { address: ["9 Elm St", "Austin, TX 78701"] } });
  expect(readInvoiceView({ ...view, pay_url: "https://invoice.stripe.com/i/x" })?.pay_url).toBe("https://invoice.stripe.com/i/x");
  expect(readInvoiceView(null)).toBeNull();
  expect(readInvoiceView({ ...view, total_cents: -1 })).toBeNull();
  expect(readInvoiceView({ ...view, business: null })).toBeNull();
  // Task 34b: the parts of the total, when the invoice is made of lines; a broken tax is left out
  expect(readInvoiceView(view)?.money).toBeNull();
  const money = { subtotal_cents: 32500, discount_cents: 3250, discount_bp: 1000, coupon_code: "SAVE5", coupon_cents: 500, tax_inclusive: false,
    taxes: [{ label: "State", rate_ppm: 88750, cents: 2355 }, { label: "", rate_ppm: 1, cents: 1 }] };
  expect(readInvoiceView({ ...view, money })?.money).toEqual({ ...money, taxes: [{ label: "State", rate_ppm: 88750, cents: 2355 }] });
});

test("a voided invoice's page reads only that and the business name (EN191, review M7)", () => {
  expect(readVoidedView({ status: "void", business: { name: "Acme" } })).toEqual({ business: "Acme" });
  expect(readVoidedView({ status: "open", business: { name: "Acme" } })).toBeNull();
  expect(readInvoiceView({ status: "void", business: { name: "Acme" } })).toBeNull();
});
