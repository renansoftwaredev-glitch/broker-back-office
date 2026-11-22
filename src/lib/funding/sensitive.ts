// Social Security and card numbers stay out of normal CRM fields (spec §6): such a number belongs in the vault. The database refuses one
// in notes, task titles and custom values (CR020, private.sensitive_kind: migrations sensitive_guard and sensitive_guard_v2); imports
// take it out first, with a warning, so a batch never stops on one. The two checks must agree: the case table in
// supabase/tests/sensitive_guard.test.sql runs through this file (tests/unit/funding/sensitive.test.ts) and through
// private.sensitive_kind (pgTAP).
import { ITIN } from "./itin";

/** A dashed or spaced SSN or ITIN. Nine bare digits are matched only after an SSN label (LABELLED_SSN_PATTERN). */
export const SSN_PATTERN = /(?<![\d-])\d{3}[- ]\d{2}[- ]\d{4}(?![\d-])/g;
/** Nine bare digits right after an SSN label (ruling FR8). Only the digits are matched, so a strip keeps the label. */
export const LABELLED_SSN_PATTERN = /(?<=(?:^|[^a-z])(?:ssn|ss#|social security|soc\.? ?sec\.?)(?: number| no\.?| #)?[ :#.=-]{0,3})\d{9}(?!\d)/gi;
/** 13 to 19 digits joined by single spaces or dashes, that do not run on into more digits (FC18: a longer number is not cut). */
export const CARD_PATTERN = /(?<![\d+])(?<!\d[ -])(?:\d[ -]?){12,18}\d(?![ -]?\d)/g;
/** A slashed date such as an expiry (12/27, 10/09/2026). Blanked before the card search, so a card written next to one stays a run of its own. */
const SLASH_DATE = /(?<![\d/])\d{1,2}\/(?:\d{1,2}\/)?\d{2}(?:\d{2})?(?![\d/])/g;
/** No-break spaces (U+00A0, U+2007, U+202F) count as spaces. One character for one, so positions do not move. */
const OTHER_SPACES = /[\u00a0\u2007\u202f]/g;

export const SENSITIVE_REMOVED = "A sensitive number was removed; store it in the vault.";

// A match counts only when it can be one.
// - An SSN SSA issues (never area 000, 666 or 900-999, group 00 or serial 0000), or an ITIN (area 9xx, group 50-65, 70-88, 90-92 or
//   94-99; ruling FR9).
// - A card number has a length its network issues (Visa 16 or 19, ruling FR11; Mastercard 16; Amex 15; Diners 14-19; Discover,
//   UnionPay and JCB 16-19) and passes Luhn. One number in ten passes Luhn by chance; the network lengths spare most order numbers,
//   ids, dates and phone pairs that do.
// The SQL side has the same rules.
const SSA_SSN = /^(?!000|666|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$/;
const issued = (digits: string) => SSA_SSN.test(digits) || ITIN.test(digits);
const CARD_NUMBER =
  /^(?:4(?:\d{15}|\d{18})|(?:5[1-5]\d\d|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)\d{12}|3[47]\d{13}|3(?:0[0-5]|[689]\d)\d{11,16}|(?:6011|6[245]\d\d|35(?:2[89]|[3-8]\d))\d{12,15})$/;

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

// Every script's decimal digits are read as 0-9 (Task 92-3, C119): Arabic-Indic, Devanagari, fullwidth and the rest are the same number to
// whoever reads it. Unicode gives each script its digits as ten code points in a row, zero first (runs sit back to back only as whole
// tens), so a digit's value is its distance from the start of its run, modulo 10. private.ascii_digits is the SQL twin.
const DIGIT = /\p{Nd}/u;
const OTHER_DIGIT = /(?![0-9])\p{Nd}/u;
function digitValue(codePoint: number): string {
  let zero = codePoint;
  while (DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String((codePoint - zero) % 10);
}

// The text with every digit as 0-9, and where each of its positions (and its end) sits in `text`: a digit beyond U+FFFF is two UTF-16
// units read as one, so positions can move. Null when nothing changes.
export function asciiDigits(text: string): { text: string; at: number[] } | null {
  if (!OTHER_DIGIT.test(text)) return null;
  let out = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; ) {
    const codePoint = text.codePointAt(i)!;
    const units = codePoint > 0xffff ? 2 : 1;
    if (codePoint > 0x7f && DIGIT.test(String.fromCodePoint(codePoint))) {
      out += digitValue(codePoint);
      at.push(i);
    } else {
      out += text.slice(i, i + units);
      for (let u = 0; u < units; u += 1) at.push(i + u);
    }
    i += units;
  }
  at.push(text.length);
  return { text: out, at };
}

type Hit = { kind: "ssn" | "card"; start: number; end: number };
const digitsOf = (match: string) => match.replace(/[ -]/g, "");

// The text with each hit replaced by `filler(hit)`, in one pass. Hits do not overlap.
function replaceHits(text: string, found: Hit[], filler: (hit: Hit) => string): string {
  let result = "";
  let at = 0;
  for (const hit of [...found].sort((a, b) => a.start - b.start)) {
    result += text.slice(at, hit.start) + filler(hit);
    at = hit.end;
  }
  return result + text.slice(at);
}

// Every hit, with its place in the text. Digits of other scripts are read as 0-9. SSNs first; then SSNs and slashed dates are blanked
// (same length) and the cards are found in what is left, so a card number that ran on into an SSN or an expiry date is a run of its own.
// Hits never overlap.
function hits(text: string): Hit[] {
  const ascii = asciiDigits(text);
  const found = asciiHits(ascii?.text ?? text);
  return ascii ? found.map((hit) => ({ ...hit, start: ascii.at[hit.start]!, end: ascii.at[hit.end]! })) : found;
}

function asciiHits(text: string): Hit[] {
  const spaced = text.replace(OTHER_SPACES, " ");
  const found: Hit[] = [];
  const scan = (subject: string, kind: Hit["kind"], pattern: RegExp, counts: (digits: string) => boolean) => {
    for (const m of subject.matchAll(pattern)) {
      if (counts(digitsOf(m[0]))) found.push({ kind, start: m.index, end: m.index + m[0].length });
    }
  };
  scan(spaced, "ssn", SSN_PATTERN, issued);
  scan(spaced, "ssn", LABELLED_SSN_PATTERN, issued);
  const rest = replaceHits(spaced, found, (hit) => "#".repeat(hit.end - hit.start)).replace(SLASH_DATE, (date) => "#".repeat(date.length));
  scan(rest, "card", CARD_PATTERN, (d) => CARD_NUMBER.test(d) && luhn(d));
  return found;
}

export function findSensitive(text: string): "ssn" | "card" | null {
  const kinds = hits(text).map((hit) => hit.kind);
  return kinds.includes("ssn") ? "ssn" : kinds.length > 0 ? "card" : null;
}

/** Each hit becomes "[removed]" (or `filler`: the receptionist's gaps say "[number]"); the rest of the text is kept as it was. */
export function stripSensitive(text: string, filler = "[removed]"): { text: string; removed: number } {
  const found = hits(text);
  return { text: replaceHits(text, found, () => filler), removed: found.length };
}
