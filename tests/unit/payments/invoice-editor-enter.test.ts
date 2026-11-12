// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { InvoiceEditor } from "@/components/invoice-editor";

// Task QF-6 (QA-3 row 1, GETPAID-F01): Enter in a field of the invoice editor never sends. The browser's Enter in a field is its implicit
// submission: a click on the form's default button, "Save and send", whose submit event names that button as the submitter too (checked in
// Chromium, Firefox and WebKit), so the editor cancels the key itself. The real editor in a DOM; the browsers' own Enter is the e2e's
// (invoice-enter.editor.spec.ts).
const actions = vi.hoisted(() => ({
  invoiceEditorOptions: vi.fn(),
  saveInvoiceDraft: vi.fn(),
  sendInvoice: vi.fn(),
  sendEstimate: vi.fn(),
  checkCoupon: vi.fn(),
  requestPayment: vi.fn(),
}));
vi.mock("@/lib/actions/payments", () => actions);
vi.mock("@/lib/actions/messages", () => ({ sendContactMessage: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function open(startAs: "invoice" | "estimate" = "invoice") {
  actions.invoiceEditorOptions.mockResolvedValue({
    ok: true,
    data: { taxRates: [], items: [], dueDays: 14, title: "Invoice", terms: null, lateFee: null, timezone: "America/Chicago", estimateDays: 30 },
  });
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const props = { clientId: 1, contactId: 2, contactName: "Ivy Invoice", opportunityId: null, hasPhone: false, statusOnly: false, startAs, onClose: vi.fn() };
  await act(async () => root!.render(createElement(InvoiceEditor, props)));
  return host;
}
// a key pressed in `target`, as the browser sends it: true when the editor cancelled it
function press(target: Element, key: string, composing = false) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: composing });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
const field = (host: Element, label: string) => (label.startsWith("#") ? host.querySelector(label) : host.querySelector(`[aria-label="${label}"]`))!;

test("Enter in any field of a new invoice or estimate is cancelled, so the browser never clicks Save and send for it", async () => {
  for (const startAs of ["invoice", "estimate"] as const) {
    const host = await open(startAs);
    for (const label of ["Line 1: what it is", "Line 1: quantity", "Line 1: price", "Line 1: taxed", "#invoice-title"]) {
      expect(press(field(host, label), "Enter"), `${startAs}: ${label}`).toBe(true);
    }
    act(() => root?.unmount());
  }
  expect(actions.saveInvoiceDraft).not.toHaveBeenCalled();
  expect(actions.sendInvoice).not.toHaveBeenCalled();
  expect(actions.sendEstimate).not.toHaveBeenCalled();
});

test("only Enter in a field is cancelled: other keys, Enter while a word is being composed, and a press of a button itself go on", async () => {
  const host = await open();
  const price = field(host, "Line 1: price");
  expect(press(price, "a")).toBe(false);
  expect(press(price, "Tab")).toBe(false);
  expect(press(price, "Enter", true)).toBe(false); // an input method's Enter ends the word, never submits
  const send = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save and send")!;
  expect(send.getAttribute("type")).toBe("submit");
  expect(press(send, "Enter")).toBe(false); // Enter on Save and send is the button's own press: it sends
  const terms = host.querySelector("#invoice-terms")!;
  expect(press(terms, "Enter")).toBe(false); // a new line in the terms
});
