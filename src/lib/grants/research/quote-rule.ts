// Phase 3 Task 28b (rulings T19-c, T22 M-3; spec §6.2): the one quote rule. verifyQuotes (research items), checkQuotes (Phase 1 facts) and
// quoteSection (a quote a person pastes) all match with it, and private.grant_quote_at (20261115002830_grants_quote_rule.sql) is its SQL
// twin. tests/fixtures/grants/quote-cases.json holds the cases both must answer alike, offset included. Pure.
import { fold, straighten } from "./split";

/** The text as the rule reads it: straightened, each whitespace run one space, lower-cased. Never trimmed, so on normalized text (a section or a window) every offset is the text's own. */
export const quoteHay = (text: string): string => straighten(text).replace(/\s+/g, " ").toLowerCase();

/** runAiStructured sends "<" escaped, so a model may write it back as its JSON escape (a backslash and u003c) or as &lt;. */
export const unescapeQuote = (quote: string): string => quote.replaceAll("\\u003c", "<").replaceAll("&lt;", "<");

/** A quote as the rule reads it: "<" unescaped, straightened as the text was, folded. */
export const cleanQuote = (quote: string): string => fold(straighten(unescapeQuote(quote)));

const WORD = /[\p{L}\p{N}]/u;
const DIGIT = /\d/;
const SEPARATOR = /[,.]/;

/**
 * Where the cleaned quote starts in the hay, first to last. A hit counts only when the characters just outside it are neither letters nor
 * digits (or are the hay's edge), and when a number at its edge does not go on through a thousands or decimal separator ("500" inside
 * "1,500", "5" inside "5.5"). An empty quote is found nowhere.
 */
export function quoteHits(hay: string, needle: string): number[] {
  const hits: number[] = [];
  if (!needle) return hits;
  const cutsBefore = (i: number) => DIGIT.test(needle[0]!) && SEPARATOR.test(hay[i - 1] ?? "") && DIGIT.test(hay[i - 2] ?? "");
  const cutsAfter = (end: number) => DIGIT.test(needle.at(-1)!) && SEPARATOR.test(hay[end] ?? "") && DIGIT.test(hay[end + 1] ?? "");
  for (let i = hay.indexOf(needle); i >= 0; ) {
    const end = i + needle.length;
    const ok = (i === 0 || (!WORD.test(hay[i - 1]!) && !cutsBefore(i))) && (end >= hay.length || (!WORD.test(hay[end]!) && !cutsAfter(end)));
    if (ok) hits.push(i);
    i = hay.indexOf(needle, i + (ok ? needle.length : 1));
  }
  return hits;
}

/** The rule on a text and a quote as written: where the quote starts, or -1. private.grant_quote_at gives this plus one (0: not found). */
export const quoteAt = (text: string, quote: string): number => quoteHits(quoteHay(text), cleanQuote(quote))[0] ?? -1;
