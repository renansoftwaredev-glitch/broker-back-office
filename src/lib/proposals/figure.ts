import { toCents } from "@/lib/money";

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
