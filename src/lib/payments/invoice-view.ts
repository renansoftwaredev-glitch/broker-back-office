// What the customer's invoice page (/i/<token>, engine Task 34a) shows: invoice_view's answer, read into a typed shape (anything else is
// "no invoice"). No server imports, so it stays unit-testable.
import type { LateFeePolicy } from "./invoice-math";

export type InvoiceView = {
  number: string;
  title: string;
  status: string;
  issued_on: string;
  due_on: string | null;
  total_cents: number;
  paid_cents: number;
  due_cents: number;
  waived_cents: number | null; // Task 35 review M-1: a paid invoice's part left unpaid (a payment voided)
  lines: { description: string; quantity: number; unit_cents: number; amount_cents: number }[];
  // Task 34b: the parts of the total, for an invoice made of lines (null for one that is a single amount)
  money: {
    subtotal_cents: number;
    discount_cents: number;
    discount_bp: number | null;
    coupon_code: string | null;
    coupon_cents: number;
    taxes: { label: string; rate_ppm: number; cents: number }[];
    tax_inclusive: boolean;
  } | null;
  terms: string | null;
  pay_url: string | null;
  // Task 35: the late fee the customer may be charged (34b carry), a split invoice's payments, an installment's place in its plan
  late_fee: LateFeePolicy | null;
  installments: { label: string; number: string; due_on: string | null; amount_cents: number; paid_cents: number; status: string; pay_url: string | null }[];
  installment: { parent_number: string; seq: number; count: number } | null;
  business: { name: string; address: string | null; phone: string | null; logo_url: string | null };
  customer: { name: string | null; company: string | null; email: string | null; address: string[] } | null;
};

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const cents = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);
const object = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

export function readInvoiceView(data: unknown): InvoiceView | null {
  const v = object(data);
  if (!v) return null;
  const number = text(v.number);
  const issued = text(v.issued_on);
  const [total, paid, due] = [cents(v.total_cents), cents(v.paid_cents), cents(v.due_cents)];
  const business = object(v.business);
  if (!number || !issued || total === null || paid === null || due === null || !business || !text(business.name)) return null;
  const lines = (Array.isArray(v.lines) ? v.lines : []).flatMap((line) => {
    const l = object(line);
    const [unit, amount] = [cents(l?.unit_cents), cents(l?.amount_cents)];
    return l && text(l.description) && typeof l.quantity === "number" && unit !== null && amount !== null
      ? [{ description: l.description as string, quantity: l.quantity, unit_cents: unit, amount_cents: amount }]
      : [];
  });
  const customer = object(v.customer);
  const m = object(v.money);
  const [subtotal, discount, coupon] = [cents(m?.subtotal_cents), cents(m?.discount_cents), cents(m?.coupon_cents)];
  const money =
    m && subtotal !== null && discount !== null && coupon !== null
      ? {
          subtotal_cents: subtotal,
          discount_cents: discount,
          discount_bp: typeof m.discount_bp === "number" ? m.discount_bp : null,
          coupon_code: text(m.coupon_code),
          coupon_cents: coupon,
          taxes: (Array.isArray(m.taxes) ? m.taxes : []).flatMap((tax) => {
            const t = object(tax);
            const c = cents(t?.cents);
            return t && text(t.label) && typeof t.rate_ppm === "number" && c !== null ? [{ label: t.label as string, rate_ppm: t.rate_ppm, cents: c }] : [];
          }),
          tax_inclusive: m.tax_inclusive === true,
        }
      : null;
  const pay = text(v.pay_url);
  const logo = text(business.logo_url);
  const https = (value: unknown) => {
    const url = text(value);
    return url && /^https:\/\//.test(url) ? url : null;
  };
  const installments = (Array.isArray(v.installments) ? v.installments : []).flatMap((part) => {
    const p = object(part);
    const [amount, paidPart] = [cents(p?.amount_cents), cents(p?.paid_cents)];
    return p && text(p.label) && text(p.number) && amount !== null && paidPart !== null
      ? [{ label: p.label as string, number: p.number as string, due_on: text(p.due_on), amount_cents: amount, paid_cents: paidPart, status: text(p.status) ?? "open", pay_url: https(p.pay_url) }]
      : [];
  });
  const place = object(v.installment);
  const late = object(v.late_fee);
  return {
    number,
    title: text(v.title) ?? "Invoice",
    status: text(v.status) ?? "open",
    issued_on: issued,
    due_on: text(v.due_on),
    total_cents: total,
    paid_cents: paid,
    due_cents: due,
    waived_cents: cents(v.waived_cents),
    lines,
    money,
    terms: text(v.terms),
    pay_url: pay && /^https:\/\//.test(pay) ? pay : null,
    late_fee: late && (late.kind === "flat" || late.kind === "percent") ? (late as unknown as LateFeePolicy) : null,
    installments,
    installment:
      place && text(place.parent_number) && typeof place.seq === "number" && typeof place.count === "number"
        ? { parent_number: place.parent_number as string, seq: place.seq, count: place.count }
        : null,
    business: { name: business.name as string, address: text(business.address), phone: text(business.phone), logo_url: logo && /^https:\/\//.test(logo) ? logo : null },
    customer: customer
      ? {
          name: text(customer.name),
          company: text(customer.company),
          email: text(customer.email),
          address: Array.isArray(customer.address) ? customer.address.filter((line): line is string => typeof line === "string" && line.trim() !== "") : [],
        }
      : null,
  };
}

/** A voided invoice's page (EN191, review M7): invoice_view answers only its status and the business name. */
export function readVoidedView(data: unknown): { business: string } | null {
  const v = object(data);
  const business = object(v?.business);
  const name = text(business?.name);
  return v?.status === "void" && name ? { business: name } : null;
}

// The invoice's state in words for its customer.
export const INVOICE_PAGE_STATUS: Record<string, string> = {
  open: "Open",
  partially_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
  uncollectible: "Closed",
};
