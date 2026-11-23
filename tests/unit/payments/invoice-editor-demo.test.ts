import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { type EditorInvoice, InvoiceEditor } from "@/components/invoice-editor";
import { DEMO_WORDS } from "@/lib/demo/words";

// Task DS-10 (C549): a typed demo client's draft, opened with Change (its New invoice and New estimate are hidden), saves but sends nothing:
// no "Save and send" or "Send as estimate", no Send by, and the reason in their place. Every other client keeps them.
vi.mock("@/lib/actions/payments", () => ({ invoiceEditorOptions: vi.fn(), saveInvoiceDraft: vi.fn(), sendInvoice: vi.fn(), sendEstimate: vi.fn(), checkCoupon: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const draft = (kind: EditorInvoice["kind"]): EditorInvoice => ({
  id: 4, number: kind === "estimate" ? "EST-0004" : "INV-0004", lines: [{ description: "Diagnostic visit", quantity: 1, unit_cents: 8_900, taxable: false }], description: "Diagnostic visit",
  total_cents: 8_900, discount: null, coupon: null, taxes: [], tax_inclusive: false, due_on: null, title: null, terms: null, fee: false, split_plan: null, repeat_plan: null,
  one_payment: false, kind, expires_on: null, deposit: false,
});
const change = (kind: EditorInvoice["kind"], demo: boolean) =>
  renderToStaticMarkup(
    createElement(InvoiceEditor, {
      clientId: 7, contactId: 3, contactName: "Dana Reyes", opportunityId: null, hasPhone: true, statusOnly: false, invoice: draft(kind), onClose: () => undefined,
      ...(demo && { demo: true }),
    }),
  );

test("a plain client's draft offers Save and send (or Send as estimate) and Send by", () => {
  expect(change("invoice", false)).toContain("Save and send");
  expect(change("estimate", false)).toContain("Send as estimate");
  expect(change("invoice", false)).toContain('name="invoice-channel"');
  expect(change("invoice", false)).not.toContain(DEMO_WORDS.noLive);
});

test("a typed demo client's draft saves only, and says why", () => {
  for (const kind of ["invoice", "estimate"] as const) {
    const html = change(kind, true);
    expect(html, kind).not.toContain("Save and send");
    expect(html, kind).not.toContain("Send as estimate");
    expect(html, kind).not.toContain('name="invoice-channel"');
    expect(html, kind).toContain("Save draft");
    expect(html, kind).toContain(DEMO_WORDS.noLive);
  }
});
