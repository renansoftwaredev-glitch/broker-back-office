// Phase 3 Task 19 (spec §8): which model items are kept. An item stays only when its quote is in the section text once folded, is long enough,
// is not over the source's word limit, and writes every number and number word its text states (ruling T19-b). Offsets are in the
// version's normalized text and are set by code, never by the model. An item holding an ID number is withheld. The match is the one quote
// rule (quote-rule.ts; Task 28b). Pure.
import { holdsId } from "@/lib/grants/extract/quote-check";
import { fold } from "@/lib/grants/research/split";
import { numbersOf, numberWordsOf } from "./claims";
import { cleanQuote, quoteHay, quoteHits } from "./quote-rule";

type Section = { text: string; char_start: number };
type Limits = { minChars: number; minWords: number; maxQuoteWords: number | null };

/** Whether the stored citation still reads as its quote in the section text. */
export function citationHolds(section: Section, c: { quote: string; char_start: number; char_end: number }): boolean {
  const from = c.char_start - section.char_start;
  return from >= 0 && c.char_end >= c.char_start && fold(section.text.slice(from, from + (c.char_end - c.char_start))) === cleanQuote(c.quote);
}

export function verifyQuotes<T extends { text: string; quote: string }>(
  items: readonly T[],
  section: Section & { pageStarts: readonly number[] },
  limits: Limits,
): { kept: (T & { char_start: number; char_end: number; page: number; occurrences: number })[]; dropped_unsupported: number; withheld: number } {
  // shortcut: lower-casing is assumed to keep the text's length (a few rare capitals, such as U+0130, would shift offsets). The section
  // text is normalizeText output, which quoteHay leaves as it is but for case, so a folded quote and the text line up character for character.
  const hay = quoteHay(section.text);
  const kept: (T & { char_start: number; char_end: number; page: number; occurrences: number })[] = [];
  let dropped = 0;
  let withheld = 0;
  for (const item of items) {
    if ([item.text, item.quote].some(holdsId)) {
      withheld++;
      continue;
    }
    const needle = cleanQuote(item.quote);
    const words = needle ? needle.split(" ").length : 0;
    const found = quoteHits(hay, needle);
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
