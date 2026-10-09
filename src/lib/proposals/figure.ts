import { toCents } from "@/lib/money";
import type { Labelled } from "./figures";

export type { Labelled, Unit } from "./figures";

// Formatting and rounding. This file imports only @/lib/money (and types), so the public page's what-if (Task 13) can use them without
// bundling the price catalog, the offer or the draft schema. `figures.ts` re-exports them for everything else.

const wholeUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const centsUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const upTo2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const upTo1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

// "$1,496" when whole, "$4,969.80" otherwise, "-$397" below zero.
export const usd = (cents: number): string => (cents % 100 === 0 ? wholeUsd : centsUsd).format(cents / 100);
export const pct = (share: number): string => `${+(share * 100).toFixed(2)}%`;
export const showValue = (l: Pick<Labelled, "value" | "unit">): string =>
  l.unit === "money" ? usd(l.value) : l.unit === "share" ? pct(l.value) : l.unit === "hours" ? `${upTo1.format(l.value)} h` : upTo2.format(l.value);

// The rounding rules (plan: Rounding), shared with the what-if (Task 13) so the same figures always give the same cents.
// Money rounds once to whole dollars, hours to one decimal; `+ 0` turns -0 into 0.
export const dollarsToCents = (dollars: number): number => Math.round(dollars) * 100 + 0;
export const roundHours = (hours: number): number => Math.round(hours * 10) / 10 + 0;
// Hours × an hourly wage in cents, in integers (tenths of an hour × cents), rounded once to whole dollars.
export const hoursCost = (hours: number, wageCents: number): number => Math.round((Math.round(hours * 10) * wageCents) / 1000) * 100 + 0;

// How a figure typed into the editor or the offer form is read, for one parser behind both. Surrounding spaces go. Money may start
// with "$", a share may end with "%", and thousands commas are accepted only when well formed ("1,000", "12,345.50"; not "1,00").
// Anything else is left as typed, so the caller's own pattern refuses it.
export function cleanFigure(text: string, kind: "money" | "share" | "plain"): string {
  let t = text.trim();
  if (kind === "money" && t.startsWith("$")) t = t.slice(1).trimStart();
  if (kind === "share" && t.endsWith("%")) t = t.slice(0, -1).trimEnd();
  return /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t) ? t.replace(/,/g, "") : t;
}

// Dollars as typed ("$1,497.50") to integer cents, or null when the text is not an amount.
export const typedCents = (text: string): number | null => toCents(cleanFigure(text, "money"));
