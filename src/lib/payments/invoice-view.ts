// What the customer's invoice page (/i/<token>, engine Task 34a) shows: invoice_view's answer, read into a typed shape (anything else is
// "no invoice"). No server imports, so it stays unit-testable.

export type InvoiceView = {
  number: string;
  title: string;
  status: string;
  issued_on: string;
  due_on: string | null;
  total_cents: number;
  paid_cents: number;
  due_cents: number;
  lines: { description: string; quantity: number; unit_cents: number; amount_cents: number }[];
  terms: string | null;
  pay_url: string | null;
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
  const pay = text(v.pay_url);
  const logo = text(business.logo_url);
  return {
    number,
    title: text(v.title) ?? "Invoice",
    status: text(v.status) ?? "open",
    issued_on: issued,
    due_on: text(v.due_on),
    total_cents: total,
    paid_cents: paid,
    due_cents: due,
    lines,
    terms: text(v.terms),
    pay_url: pay && /^https:\/\//.test(pay) ? pay : null,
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
