// Phase 3 Task 19 (spec §8): which model items are kept. An item stays only when its quote is in the section text once folded, is long enough,
// is not over the source's word limit, and writes every number its text states. Offsets are in the version's normalized text and are set by
// code, never by the model. An item holding an ID number is withheld. Pure.
import { holdsId } from "@/lib/grants/extract/quote-check";
import { fold } from "@/lib/grants/research/split";
import { numbersOf } from "./claims";

type Section = { text: string; char_start: number };
type Limits = { minChars: number; minWords: number; maxQuoteWords: number | null };

// runAiStructured sends "<" escaped, so a quote may come back with it written that way (as quote-check.ts reads it); quotes are straightened
// the way normalizeText straightens the text
const clean = (quote: string) =>
  fold(quote.normalize("NFC").replaceAll("\\u003c", "<").replaceAll("&lt;", "<").replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"').replace(/­/g, ""));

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
  // shortcut: lower-casing is assumed to keep the text's length (true for the text normalizeText writes, bar a few rare capitals)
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
    const at = needle ? hay.indexOf(needle) : -1;
    const inQuote = new Set(numbersOf(needle));
    if (
      at < 0 ||
      needle.length < limits.minChars ||
      words < limits.minWords ||
      (limits.maxQuoteWords !== null && words > limits.maxQuoteWords) ||
      numbersOf(item.text).some((n) => !inQuote.has(n))
    ) {
      dropped++;
      continue;
    }
    let occurrences = 0;
    for (let i = at; i >= 0; i = hay.indexOf(needle, i + needle.length)) occurrences++;
    const start = section.char_start + at;
    kept.push({ ...item, char_start: start, char_end: start + needle.length, page: section.pageStarts.filter((p) => p <= start).length || 1, occurrences });
  }
  return { kept, dropped_unsupported: dropped, withheld };
}
