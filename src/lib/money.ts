// The largest deal value, $1,000,000,000.00 (the database check opportunities_value_cents_cap): larger sums overflow the HQ totals.
export const MAX_VALUE_CENTS = 100_000_000_000;

const exactUsd = /* @__PURE__ */ new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// "$4,660.00": always two decimals, with thousands commas.
export const formatMoney = (cents: number): string => exactUsd.format(cents / 100);

// Integer cents as the text of a dollars field: 125000 is "1250.00"; null and undefined are "" (a blank field).
export const dollarsText = (cents: number | null | undefined): string => (cents == null ? "" : (cents / 100).toFixed(2));

// Dollars ("7500.50" or 7500.5) to integer cents, read from the digits so floating point cannot shift a cent.
// Null when the text is not an amount. Kept apart from the field validation so a form can use it without its weight.
export function toCents(raw: unknown): number | null {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

const wholeUsd = /* @__PURE__ */ new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
// A summary figure (Agency HQ's tiles, table and Needs you lines, Task 98-1 S8 and its review I-1): whole dollars at every size ("$497",
// "$142,515"), so a column lines up by digit. Invoices and anything someone pays keep formatMoney's cents.
export const formatMoneyShort = (cents: number): string => wholeUsd.format(cents / 100);
