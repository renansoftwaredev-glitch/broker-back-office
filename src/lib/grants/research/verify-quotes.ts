// Phase 3 Task 19 (spec §8): which model items are kept. An item stays only when its quote is in the section text once folded, is long enough,
// is not over the source's word limit, and writes every number and number word its text states (ruling T19-b). Offsets are in the
// version's normalized text and are set by code, never by the model. An item holding an ID number is withheld. Pure.
import { holdsId } from "@/lib/grants/extract/quote-check";
import { fold, straighten } from "@/lib/grants/research/split";
import { numbersOf, numberWordsOf } from "./claims";

type Section = { text: string; char_start: number };
type Limits = { minChars: number; minWords: number; maxQuoteWords: number | null };

// runAiStructured sends "<" escaped, so a quote may come back with it written that way (as quote-check.ts reads it); quotes are straightened
// the way normalizeText straightens the text
const clean = (quote: string) => fold(straighten(quote.replaceAll("\\u003c", "<").replaceAll("&lt;", "<")));

// mirrors private.grant_ai_quote_in: a hit counts only when the characters just outside it are not letters or digits (or are the text's edge)
const WORD = /[\p{L}\p{N}]/u;
const DIGIT = /\d/;
function boundaryHits(hay: string, needle: string): number[] {
  const hits: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0; ) {
    const end = i + needle.length;
    // a number cut at a thousands or decimal separator (1,500 read as 500) is not a whole number either
    const ok =
      (i === 0 || (!WORD.test(hay[i - 1]!) && !(DIGIT.test(needle[0]!) && /[,.]/.test(hay[i - 1]!) && DIGIT.test(hay[i - 2] ?? "")))) &&
      (end >= hay.length || (!WORD.test(hay[end]!) && !(DIGIT.test(needle.at(-1)!) && /[,.]/.test(hay[end]!) && DIGIT.test(hay[end + 1] ?? ""))));
    if (ok) hits.push(i);
    i = hay.indexOf(needle, i + (ok ? needle.length : 1));
  }
  return hits;
}

/** Whether the stored citation still reads as its quote in the section text. */
export function citationHolds(section: Section, c: { quote: string; char_start: number; char_end: number }): boolean {
  const from = c.char_start - section.char_start;
  return from >= 0 && c.char_end >= c.char_start && fold(section.text.slice(from, from + (c.char_end - c.char_start))) === clean(c.quote);
}

export function verifyQuotes<T extends { text: string; quote: string }>(
  items: readonly T[],
  section: Section & { pageStarts: readonly number[] },
  limits: Limits,
): { kept: (T & { char_start: number; char_end: number; page: number; occurrences: number })[]; dropped_unsupported: number; withheld: number } {
  // shortcut: lower-casing is assumed to keep the text's length (a few rare capitals, such as U+0130, would shift offsets). The section
  // text is normalizeText output, with single spaces, so a folded quote and the text line up character for character.
  const hay = section.text.toLowerCase();
  const kept: (T & { char_start: number; char_end: number; page: number; occurrences: number })[] = [];
  let dropped = 0;
  let withheld = 0;
  for (const item of items) {
    if ([item.text, item.quote].some(holdsId)) {
      withheld++;
      continue;
    }
    const needle = clean(item.quote);
    const words = needle ? needle.split(" ").length : 0;
    const found = needle ? boundaryHits(hay, needle) : [];
    const at = found[0] ?? -1;
    const inQuote = new Set(numbersOf(needle));
    const wordsInQuote = new Set(numberWordsOf(needle));
    if (
      at < 0 ||
      needle.length < limits.minChars ||
      words < limits.minWords ||
      (limits.maxQuoteWords !== null && words > limits.maxQuoteWords) ||
      numbersOf(item.text).some((n) => !inQuote.has(n)) ||
      numberWordsOf(item.text).some((w) => !wordsInQuote.has(w))
    ) {
      dropped++;
      continue;
    }
    const occurrences = found.length;
    const start = section.char_start + at;
    kept.push({ ...item, quote: section.text.slice(at, at + needle.length), char_start: start, char_end: start + needle.length, page: section.pageStarts.filter((p) => p <= start).length || 1, occurrences });
  }
  return { kept, dropped_unsupported: dropped, withheld };
}
