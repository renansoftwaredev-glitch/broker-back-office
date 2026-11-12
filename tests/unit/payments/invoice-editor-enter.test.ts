// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { InvoiceEditor } from "@/components/invoice-editor";
import { pressEnter } from "../forms/enter";

// Task QF-6 (QA-3 row 1, GETPAID-F01): Enter in a field of the invoice editor never sends. The browser's Enter in a field is its implicit
// submission: a click on the form's default button, "Save and send", whose submit event names that button as the submitter too (checked in
// Chromium, Firefox and WebKit), so the editor cancels the key itself. The real editor in a DOM, with the browsers' Enter played by
// pressEnter (tests/unit/forms/enter.ts): an Enter the editor does not cancel clicks Save and send, so the action mocks see a send. The
// browsers' own Enter is the e2e's (invoice-enter.editor.spec.ts). Fix round 1: the two dropdowns too (review I1), and the "nothing was sent"
// checks can fail (review M4).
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
    data: { taxRates: [], items: [{ id: 7, name: "Filter", unit_cents: 2500, taxable: true }], dueDays: 14, title: "Invoice", terms: null, lateFee: null, timezone: "America/Chicago", estimateDays: 30 },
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

test("Enter in any field or dropdown of a new invoice or estimate is cancelled, so the browser never clicks Save and send for it", async () => {
  for (const startAs of ["invoice", "estimate"] as const) {
    const host = await open(startAs);
    const saved = [...host.querySelectorAll("select")].find((s) => s.options[0]?.text === "Add a saved item")!;
    for (const [label, target] of [
      ...["Line 1: what it is", "Line 1: quantity", "Line 1: price", "Line 1: taxed", "#invoice-title"].map((l) => [l, field(host, l)] as const),
      ["Add a saved item", saved] as const,
    ]) {
      expect.soft(pressEnter(target), `${startAs}: ${label}`).toBe(true);
    }
    act(() => root?.unmount());
  }
  // a repeating invoice's "How often"
  const host = await open();
  const repeat = host.querySelector<HTMLInputElement>('input[name="plan-kind"][value="repeat"]')!;
  act(() => repeat.click());
  expect.soft(pressEnter(host.querySelector("#plan-frequency")!), "How often").toBe(true);
  expect.soft(pressEnter(host.querySelector("#plan-interval")!), "Every").toBe(true);
  expect(actions.saveInvoiceDraft).not.toHaveBeenCalled();
  expect(actions.sendInvoice).not.toHaveBeenCalled();
  expect(actions.sendEstimate).not.toHaveBeenCalled();
});

test("pressEnter plays the browsers' Enter: in a field of a form that does not cancel it, it clicks the first submit button", () => {
  const sent = vi.fn((event: SubmitEvent) => event.preventDefault());
  const form = document.body.appendChild(document.createElement("form"));
  form.innerHTML = '<input id="a"><input id="b"><select id="c"><option>One</option></select><button type="button">Draft</button><button type="submit">Send</button>';
  form.addEventListener("submit", sent);
  expect(pressEnter(form.querySelector("#a")!)).toBe(false);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(pressEnter(form.querySelector("#c")!)).toBe(false); // a dropdown's Enter submits nothing
  expect(sent).toHaveBeenCalledTimes(1);
  form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = true;
  expect(pressEnter(form.querySelector("#b")!)).toBe(false); // a busy Send takes no Enter
  expect(sent).toHaveBeenCalledTimes(1);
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
