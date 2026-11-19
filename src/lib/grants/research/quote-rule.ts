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

// The number words claims compare (ruling T19-b). NUMBER_WORDS also names the quantifiers the prompts forbid; CARDINALS are the spelled-out
// numbers it leaves out, so "twenty pages" is checked as "ten pages" is. private.grant_number_words holds both lists in this order
// (quote-rule.test.ts compares them); claims.ts re-exports them.
export const NUMBER_WORDS = [
  "most", "majority", "half", "few", "several", "many", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "dozen", "third", "quarter",
] as const;
export const CARDINALS = [
  "zero", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty",
  "seventy", "eighty", "ninety", "hundred", "thousand", "million", "billion",
];
const WORDS = [...NUMBER_WORDS, ...CARDINALS].join("|");
// fix round 2 (ruling T28b-b): the number words that never join a run ("at most five" is two words), and the scale words a run may open
// with "a" ("a hundred") or go on from with "and" ("one hundred and fifty"). private.grant_numbers_of holds both lists (quote-rule.test.ts).
export const QUANTIFIERS = ["most", "majority", "half", "few", "several", "many", "third", "quarter"] as const;
export const SCALES = ["hundred", "thousand", "million", "billion", "dozen"] as const;
const CARD = [...NUMBER_WORDS, ...CARDINALS].filter((w) => !(QUANTIFIERS as readonly string[]).includes(w)).join("|");
const SCALE = SCALES.join("|");
// a cardinal and the number words hyphenated to it ("twenty-five", "one-third": fix round 1, I-1)
const PART = `(?:${CARD})(?:-(?:${WORDS}))*`;
// fix round 2: a run of cardinals joined by spaces is one number ("five hundred", "two thousand three hundred")
const RUN = `(?:a (?=(?:${SCALE})\\b))?${PART}(?:(?: |(?<=\\b(?:${SCALE})) and )${PART})*`;
const ANY_NUMBER_WORD = new RegExp(`\\b(?:${RUN}|(?:${WORDS})(?:-(?:${WORDS}))*)\\b`, "gi");
const NUMBER_WORD = new RegExp(`^(?:${WORDS})$`);
/**
 * The numbers a sentence writes in words, lower-cased and as written: a run of number words is one ("five hundred", "a hundred", "one
 * hundred and fifty"), so a claim's whole run must be the quote's whole run. Nothing is converted: "a hundred" is not "one hundred", and
 * "ten" is never 10.
 */
export const numberWordsOf = (text: string): string[] => (text.match(ANY_NUMBER_WORD) ?? []).map((w) => w.toLowerCase());

const WORD = /[\p{L}\p{N}]/u;
const DIGIT = /\d/;
const SEPARATOR = /[,.]/;
const GROUP = /^\d{3}(?!\d)/; // exactly three digits: what unsep (quote-check.ts) joins to the digit before a space

/**
 * Where the cleaned quote starts in the hay, first to last. A hit counts only when the characters just outside it are neither letters nor
 * digits (or are the hay's edge). A number at its edge must not go on through a thousands or decimal separator ("500" inside "1,500", "5"
 * inside "5.5"), nor through a space that unsep reads as one ("500" inside "1 500": a space between a digit and exactly three digits; fix
 * round 1, I-2). A number word at its edge must not go on through "-" into a letter or digit ("five" inside "twenty-five"; I-1). An empty
 * quote is found nowhere.
 */
export function quoteHits(hay: string, needle: string): number[] {
  const hits: number[] = [];
  if (!needle) return hits;
  const first = NUMBER_WORD.test(needle.match(/^[a-z]+/)?.[0] ?? "");
  const last = NUMBER_WORD.test(needle.match(/[a-z]+$/)?.[0] ?? "");
  const cutsBefore = (i: number) =>
    (DIGIT.test(needle[0]!) && SEPARATOR.test(hay[i - 1] ?? "") && DIGIT.test(hay[i - 2] ?? ""))
    || (GROUP.test(needle) && hay[i - 1] === " " && DIGIT.test(hay[i - 2] ?? ""))
    || (first && hay[i - 1] === "-" && WORD.test(hay[i - 2] ?? ""));
  const cutsAfter = (end: number) =>
    (DIGIT.test(needle.at(-1)!) && SEPARATOR.test(hay[end] ?? "") && DIGIT.test(hay[end + 1] ?? ""))
    || (DIGIT.test(needle.at(-1)!) && hay[end] === " " && GROUP.test(hay.slice(end + 1, end + 5)))
    || (last && hay[end] === "-" && WORD.test(hay[end + 1] ?? ""));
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
