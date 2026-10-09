// The largest deal value, $1,000,000,000.00 (the database check opportunities_value_cents_cap): larger sums overflow the HQ totals.
export const MAX_VALUE_CENTS = 100_000_000_000;

// Dollars ("7500.50" or 7500.5) to integer cents, read from the digits so floating point cannot shift a cent.
// Null when the text is not an amount. Kept apart from the field validation so a form can use it without its weight.
export function toCents(raw: unknown): number | null {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}
