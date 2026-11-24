// Grant intelligence Task 7 (spec §7.2 step 4): which proposed facts are kept. A fact stays only when its quote is in the document's text
// by the one quote rule (research/quote-rule.ts since Task 28b: straightened and folded, at word edges, never cutting a number); the pages
// are searched joined in order, so a quote that runs from one page onto the next is found,
// and its page is the one where it starts (never the model's word). Dropped and counted as unsupported: a quote not found, one under 12
// characters or of one word once folded (too short to back a fact, T7-k), a blank or over-long claim or quote, and one the table cannot
// store (a NUL). A fact whose claim, value or quote holds an ID number, or the funding strip's "[removed]" (FR-5), is withheld (never saved,
// counted apart, spec §4.2.1, T7-l). A typed
// value that fails its key's schema, that the table would refuse, or (fix wave C, L4) a number, date or code its quote does not write,
// makes the fact a free claim with no value. Pure.
import { findSensitive } from "@/lib/funding/sensitive";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { cleanQuote, quoteHits, unescapeQuote } from "@/lib/grants/research/quote-rule"; // Task 28b: the one quote rule, shared with research
import { fold, straighten } from "@/lib/grants/research/split"; // the one fold, shared with the section split
import type { PageText } from "./text";

type Proposed = { field_key: FactKey | null; claim: string; value: unknown; quote: string; confidence: number };
export type KeptFact = { field_key: FactKey | null; claim: string; value: unknown; quote: string; page: number; confidence: number };

const CLAIM_MAX = 1_000; // grant_facts.claim
const QUOTE_MAX = 2_000; // grant_facts.quote
const QUOTE_MIN = 12; // [A] T7-k: characters, after folding, and at least 2 words
const VALUE_MAX = 16_000; // grant_facts.value is at most 16,384 bytes; well under it in characters too

// T7-l: an SSN (ddd-dd-dddd or 9 digits in a row), an EIN (dd-ddddddd, or with a space: fix wave C), a UEI-like token (12 capital letters
// or digits, both kinds), or any 8 or more digits in a row. Fix wave C (F-C1): also the house detector's spaced or dashed SSNs and card
// numbers (findSensitive, the twin of private.sensitive_kind, which grant_facts' triggers run). Task 28b: a run of digits right after "$" or
// before "dollars" is an amount ($10000000), not an ID number (private.grant_sensitive_kind has no 8-digit rule, so nothing to mirror).
const ID_NUMBER = [/\b\d{3}-\d{2}-\d{4}\b/, /\b\d{2}[- ]\d{7}\b/, /\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{12}\b/, /(?<![\d$])\d{8,}(?!\d)(?!\s*dollars\b)/i];
export const holdsId = (text: string) => ID_NUMBER.some((pattern) => pattern.test(text)) || findSensitive(text) !== null;
/** FR-5 (merge review I-2, fix round 1 F-5): the funding strip's "[removed]" as a model may write it back ("[Removed]", "[ removed ]"). */
export const REMOVED_MARKER = /\[\s*removed\s*\]/i;

// Fix wave C (L4): a number, date or code value is kept only when the quote writes it, as the document writes it. Thousands separators
// (commas, spaces) are read away; dates are read in ISO, US numeric (month first) and month-name forms. Amounts are cents written as dollars.
const DOLLAR_KEYS = new Set<FactKey>(["affiliate_receipts", "matching_funds", "desired_amount"]);
const DATE_KEYS = new Set<FactKey>(["founded_on", "project_start", "project_end"]);
export const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const unsep = (quote: string) => quote.replace(/(?<=\d)[,   ](?=\d{3}(?!\d))/g, "");
const numbersIn = (quote: string): number[] => [...unsep(quote).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
// a dollar key's numbers also as read with a multiplier word right after (thousand/K, million/M); other keys never use it
const MULTIPLIER: Record<string, number> = { thousand: 1_000, k: 1_000, million: 1_000_000, m: 1_000_000 };
const moneyIn = (quote: string): number[] =>
  [...unsep(quote).matchAll(/(\d+(?:\.\d+)?)(?: ?(thousand|million|[km](?!-))\b)?/gi)].flatMap((m) => {
    const n = Number(m[1]);
    return m[2] ? [n, n * MULTIPLIER[m[2].toLowerCase()]!] : [n];
  });
// the years a quote writes plus every year in a written range (2022-2024, en dash, 2022 to 2024, 2022 through 2024); both ends are
// four-digit years 1900-2100, the end is not before the start, and the span is at most 10 years
// Phase 4: exported for writer/draft/check.ts
export function yearsIn(quote: string): Set<number> {
  const out = new Set(numbersIn(quote));
  for (const m of quote.matchAll(/(?<!\d)(\d{4})(?:\s*[-\u2013]\s*|\s+(?:to|through)\s+)(\d{4})(?!\d)/gi)) {
    const [from, to] = [Number(m[1]), Number(m[2])];
    if (from < 1900 || to > 2100 || to < from || to - from > 10) continue;
    for (let y = from; y <= to; y++) out.add(y);
  }
  return out;
}
/**
 * Each date a text writes, with the words that write it, read with each whitespace run as one space: ISO, US numeric (month first) and
 * month-name forms, as YYYY-MM-DD. private.grant_date_matches is its twin (tests/fixtures/grants/twin-cases.json pins both).
 */
export function dateMatches(quote: string): { whole: string; date: string }[] {
  const text = quote.replace(/\s+/g, " ");
  const out: { whole: string; date: string }[] = [];
  const add = (whole: string, y: string, m: string | number, d: string) => {
    // Task 35 fix round 3 (N-2): a month outside 1 to 12, a day outside 1 to 31 or a day the month lacks (Feb 30) is no date
    const at = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (Number(m) < 1 || at.getUTCMonth() !== Number(m) - 1 || at.getUTCDate() !== Number(d)) return;
    out.push({ whole, date: `${y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}` });
  };
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g)) add(m[0], m[1]!, m[2]!, m[3]!);
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/g)) add(m[0], m[3]!, m[1]!, m[2]!);
  for (const m of text.matchAll(new RegExp(`\\b(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})(?!\\d)`, "gi"))) add(m[0], m[3]!, month(m[1]!), m[2]!);
  for (const m of text.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\\.?,? (\\d{4})(?!\\d)`, "gi"))) add(m[0], m[3]!, month(m[2]!), m[1]!);
  return out;
}
/** The dates a text writes, as YYYY-MM-DD (ISO, US numeric month first, and month names). */
export function datesIn(quote: string): Set<string> {
  return new Set(dateMatches(quote).map((d) => d.date));
}
/** The text with each whitespace run one space and each date it writes taken out (one space each), so its other numbers are read alone. Task
 * 42c (N-1 of the Task 42a re-review): the longest first, so a date inside another's words ("1/2/2027" in "11/2/2027") never splits it, as
 * private.grant_without_dates does (the shared case table). Task 42d (Minor 2): dates of one length in code-unit order, as SQL's collate "C". */
export const withoutDates = (text: string): string =>
  [...new Set(dateMatches(text).map((d) => d.whole))].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
    .reduce((t, whole) => t.split(whole).join(" "), text.replace(/\s+/g, " "));
/** Whether the quote writes the value's numbers, date or code; true for every other key. */
export function literalIn(key: FactKey, value: unknown, quote: string): boolean {
  const numbers = numbersIn(quote);
  const has = (n: number) => numbers.includes(n);
  const money = moneyIn(quote);
  const dollars = (cents: number) => money.some((n) => Math.round(n * 100) === cents);
  const years = yearsIn(quote);
  const v = value as { cents: number; fiscal_year: number; years: number[]; count: number };
  if (key === "annual_revenue") return dollars(v.cents) && years.has(v.fiscal_year);
  if (key === "average_annual_receipts") return dollars(v.cents) && v.years.every((y) => years.has(y));
  if (key === "employees" || key === "affiliate_employees") return has(v.count);
  if (DOLLAR_KEYS.has(key)) return dollars(value as number);
  if (DATE_KEYS.has(key)) return datesIn(quote).has(value as string);
  if (key === "naics") return new RegExp(`(?<!\\d)${value as string}(?!\\d)`).test(quote); // digits only (its schema)
  return true;
}
// the strings inside a value (its numbers are checked by the key's schema: cents and counts are not ID numbers)
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
// a value written as JSON text, read as what it says; text that is not JSON stays as it is
function asJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// the value as its key's schema reads it: the JSON it says, else the text as it came (a bare word, or digits a string key takes, T7-n);
// not ok when neither fits or the table would refuse it (no value, a NUL, too big)
function typed(key: FactKey, value: unknown): { ok: true; value: unknown } | { ok: false } {
  const schema = FACT_CATALOGUE[key].schema;
  const json = asJson(value);
  for (const candidate of json === value ? [value] : [json, value]) {
    const parsed = schema.safeParse(candidate);
    if (!parsed.success || parsed.data === null || parsed.data === undefined) continue;
    const stored = JSON.stringify(parsed.data);
    if (!stored.includes("\\u0000") && stored.length <= VALUE_MAX) return { ok: true, value: parsed.data };
  }
  return { ok: false };
}

export function checkQuotes(facts: readonly Proposed[], pages: readonly PageText[]): { kept: KeptFact[]; unsupported: number; withheld: number } {
  // the straightened, folded pages joined by one space, and where each starts (a page with no text adds nothing)
  const starts: { page: number; at: number }[] = [];
  let joined = "";
  for (const p of pages) {
    const text = fold(straighten(p.text));
    if (!text) continue;
    if (joined) joined += " ";
    starts.push({ page: p.page, at: joined.length });
    joined += text;
  }
  const kept: KeptFact[] = [];
  let unsupported = 0;
  let withheld = 0;
  for (const fact of facts) {
    const quote = unescapeQuote(fact.quote).trim();
    const claim = fact.claim.trim();
    const value = fact.field_key === null ? { ok: false as const } : typed(fact.field_key, fact.value);
    // what the model wrote and what would be saved (9 bare digits saved as a name's text are checked too); FR-5 (merge review I-2): and the
    // funding strip's marker, where the model read a hidden number or date, in any case or spacing (FR-5 fix round 1, F-5)
    if ([claim, quote, ...strings(asJson(fact.value)), ...(value.ok ? strings(value.value) : [])].some((text) => holdsId(text) || REMOVED_MARKER.test(text))) {
      withheld++;
      continue;
    }
    // Task 28b (ruling T19-c): the research rule, so "eligible" is not found in "Ineligible" nor "500" in "1,500"
    const folded = cleanQuote(quote);
    const at = folded.length >= QUOTE_MIN && folded.includes(" ") ? (quoteHits(joined, folded)[0] ?? -1) : -1;
    if (at < 0 || !claim || claim.length > CLAIM_MAX || quote.length > QUOTE_MAX || `${claim}${quote}`.includes("\u0000")) {
      unsupported++;
      continue;
    }
    const typedOk = value.ok && literalIn(fact.field_key!, value.value, quote);
    kept.push({
      field_key: typedOk ? fact.field_key : null,
      claim,
      value: typedOk ? value.value : null,
      quote,
      page: starts.findLast((start) => start.at <= at)!.page,
      confidence: Math.min(1, Math.max(0, Number.isFinite(fact.confidence) ? fact.confidence : 0)),
    });
  }
  return { kept, unsupported, withheld };
}
