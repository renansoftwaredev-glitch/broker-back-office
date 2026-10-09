// Social Security and card numbers stay out of normal CRM fields (spec §6): such a number belongs in the vault. The database refuses one
// in notes, task titles and custom values (CR020, migration sensitive_guard: private.sensitive_kind); imports take it out first, with a
// warning, so a batch never stops on one. The two checks must agree: the case table in supabase/tests/sensitive_guard.test.sql runs
// through this file (tests/unit/funding/sensitive.test.ts) and through private.sensitive_kind (pgTAP).

/** A dashed or spaced SSN. Nine bare digits are not matched, to spare phones and ids. */
export const SSN_PATTERN = /(?<![\d-])\d{3}[- ]\d{2}[- ]\d{4}(?![\d-])/g;
/** 13 to 19 digits joined by single spaces or dashes, that do not run on into more digits (FC18: a longer number is not cut). */
export const CARD_PATTERN = /(?<![\d+])(?<!\d[ -])(?:\d[ -]?){12,18}\d(?![ -]?\d)/g;

export const SENSITIVE_REMOVED = "A sensitive number was removed; store it in the vault.";

// A match counts only when it can be one. SSA never issues area 000, 666 or 900-999, group 00 or serial 0000. A card number passes
// Luhn and starts with a card network's digits: 22-27 (Mastercard 2-series, Mir), 3 (Amex, Diners, JCB), 4 (Visa), 5 (Mastercard,
// Maestro), 6 (Discover, UnionPay). One number in ten passes Luhn by chance; the start spares the order numbers, profile ids and dates
// that do (theirs start with 0, 1, 20 or 9). The SQL side has the same two rules.
const ISSUED_SSN = /^(?!000|666|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$/;
const CARD_START = /^(?:2[2-7]|[3-6])/;

export function luhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

// SSNs first: findSensitive names an SSN before a card, and stripSensitive takes SSNs out first, so a card number that ran on into an
// SSN is a run of its own afterwards and goes too.
const RULES = [
  ["ssn", SSN_PATTERN, (digits: string) => ISSUED_SSN.test(digits)],
  ["card", CARD_PATTERN, (digits: string) => CARD_START.test(digits) && luhn(digits)],
] as const;
const digitsOf = (match: string) => match.replace(/[ -]/g, "");

export function findSensitive(text: string): "ssn" | "card" | null {
  for (const [kind, pattern, counts] of RULES) {
    for (const [match] of text.matchAll(pattern)) if (counts(digitsOf(match))) return kind;
  }
  return null;
}

/** Each hit becomes "[removed]"; the rest of the text is kept. */
export function stripSensitive(text: string): { text: string; removed: number } {
  let removed = 0;
  let result = text;
  for (const [, pattern, counts] of RULES) {
    result = result.replace(pattern, (match) => {
      if (!counts(digitsOf(match))) return match;
      removed++;
      return "[removed]";
    });
  }
  return { text: result, removed };
}
