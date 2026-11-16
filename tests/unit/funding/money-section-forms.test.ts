// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MoneySection } from "@/components/funding/money-section";
import { addLateFee, markFeePaid } from "@/lib/actions/money";
import { FEE_WORDS, type FeeFigures } from "@/lib/funding/money";

// F2-A fix round 1 (EN894, I2, minor 9): Mark paid and Void this fee in a DOM, pressed as a person presses them. §5.6's default path: due
// Nov 25, "Paid on" Nov 27, Save the payment warns of the $25 late fee, Add the late fee first adds it and keeps the $6,000 typed, and Save
// the payment then saves $6,000 with $25 still owed.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/money", () => ({
  addLateFee: vi.fn(), correctFeePayment: vi.fn(), markFeePaid: vi.fn(), recordClawback: vi.fn(), recordCommission: vi.fn(), recordFeeBill: vi.fn(),
  recordReturned: vi.fn(), voidFee: vi.fn(),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fee: FeeFigures = {
  id: 3, status: "invoiced", rate_bp: 1000, basis: "funded_amount", base_cents: 6_000_000, fixed_cents: null, amount_cents: 600_000, late_fee_cents: 0, paid_cents: null,
  due_on: "2026-11-25", invoiced_on: "2026-11-23", paid_on: null, invoice_ref: null, late_stops_on: null, late: { days: 9, so_far_cents: 22_500 },
  terms: { due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 },
};

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.mocked(markFeePaid).mockReset();
  vi.mocked(addLateFee).mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function render(props: { fee: FeeFigures; admin?: boolean }) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(createElement(MoneySection, { commission: null, events: [], today: "2026-12-08", business: "Brightline", admin: false, ...props })));
}
const details = (title: string) => [...host.querySelectorAll("details")].find((d) => d.querySelector("summary")?.textContent === title)!;
const input = (scope: Element, label: string) => {
  const id = [...scope.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor;
  return scope.querySelector<HTMLInputElement>(`[id="${id}"]`)!;
};
const button = (scope: Element, name: string) => [...scope.querySelectorAll("button")].find((b) => b.textContent === name)!;
// a person typing: the value through the input's own setter, then the input event React listens for
async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = async (b: HTMLButtonElement) => act(async () => b.click());

test("Mark paid: Add the late fee first keeps the $6,000 typed, says what is owed now and returns to the amount; then $6,000 is saved, $25 owed", async () => {
  vi.mocked(markFeePaid)
    .mockResolvedValueOnce({ ok: true, data: { saved: false, late_cents: 2500 } })
    .mockResolvedValueOnce({ ok: true, data: { saved: true, status: "invoiced", owed_cents: 2500 } });
  vi.mocked(addLateFee).mockResolvedValueOnce({ ok: true, data: { late_fee_cents: 2500 } });
  await render({ fee });
  const form = details(FEE_WORDS.markPaid);
  const amount = input(form, FEE_WORDS.amountNow);
  expect(amount.value).toBe("6000.00");
  await type(input(form, FEE_WORDS.paidOn), "2026-11-27");
  await press(button(form, FEE_WORDS.savePayment));
  expect(markFeePaid).toHaveBeenLastCalledWith({ fee_id: 3, amount: "6000.00", paid_on: "2026-11-27", without_late: false });
  expect(form.textContent).toContain(FEE_WORDS.lateWarning(2500));

  await press(button(form, FEE_WORDS.addFirst));
  expect(addLateFee).toHaveBeenCalledWith({ fee_id: 3, on: "2026-11-27" });
  expect(amount.value).toBe("6000.00"); // what is in the field stays
  const said = form.querySelector('[aria-live="polite"]'); // announced, and no second status beside the section's own
  expect(said?.textContent).toBe(FEE_WORDS.lateAddedOwed(602_500));
  expect(document.activeElement).toBe(amount);
  expect(form.textContent).not.toContain(FEE_WORDS.lateWarning(2500));

  await press(button(form, FEE_WORDS.savePayment));
  expect(markFeePaid).toHaveBeenLastCalledWith({ fee_id: 3, amount: "6000.00", paid_on: "2026-11-27", without_late: false });
  expect(host.textContent).toContain(FEE_WORDS.paidSaved(2500)); // "Payment saved. $25 is still owed."
});

test("Mark paid: a typed amount is never overwritten when the line changes; an untouched one follows what is owed", async () => {
  await render({ fee });
  let amount = input(details(FEE_WORDS.markPaid), FEE_WORDS.amountNow);
  await act(async () => root!.render(createElement(MoneySection, { fee: { ...fee, late_fee_cents: 2500 }, commission: null, events: [], today: "2026-12-08", business: "Brightline", admin: false })));
  expect(amount.value).toBe("6025.00"); // still the prefill: it follows
  await type(amount, "3,000");
  await act(async () => root!.render(createElement(MoneySection, { fee: { ...fee, late_fee_cents: 5000 }, commission: null, events: [], today: "2026-12-08", business: "Brightline", admin: false })));
  amount = input(details(FEE_WORDS.markPaid), FEE_WORDS.amountNow);
  expect(amount.value).toBe("3,000"); // typed: kept
});

test("Mark paid: the late-fee warning clears when Paid on changes", async () => {
  vi.mocked(markFeePaid).mockResolvedValueOnce({ ok: true, data: { saved: false, late_cents: 2500 } });
  await render({ fee });
  const form = details(FEE_WORDS.markPaid);
  await type(input(form, FEE_WORDS.paidOn), "2026-11-27");
  await press(button(form, FEE_WORDS.savePayment));
  expect(form.textContent).toContain(FEE_WORDS.lateWarning(2500));
  await type(input(form, FEE_WORDS.paidOn), "2026-11-24");
  expect(form.textContent).not.toContain(FEE_WORDS.lateWarning(2500));
  expect(button(form, FEE_WORDS.savePayment)).toBeDefined();
});

test("Void this fee: Cancel returns focus to Void this fee", async () => {
  await render({ fee, admin: true });
  const form = details(FEE_WORDS.voidFee);
  await press(button(form, FEE_WORDS.voidFee)); // asks first
  expect(form.textContent).toContain(FEE_WORDS.voidQuestion);
  await press(button(form, FEE_WORDS.cancel));
  expect(form.textContent).not.toContain(FEE_WORDS.voidQuestion);
  expect(document.activeElement).toBe(button(form, FEE_WORDS.voidFee));
});
