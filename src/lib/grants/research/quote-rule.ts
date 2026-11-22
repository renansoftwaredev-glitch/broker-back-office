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

// fix round 3 (ruling T28b-c): the joins of a number run (RUN above), read at a quote's edges. private.grant_quote_at holds the same tests.
const OPENS_PART = new RegExp(`^(?:${CARD})\\b`); // the quote starts with a cardinal
const OPENS_SCALE = new RegExp(`^(?:${SCALE})\\b`);
const OPENS_AND = new RegExp(`^and (?:${CARD})\\b`);
const ENDS_PART = new RegExp(`(?:^|[^a-z0-9-])${PART}$`); // the quote ends with a cardinal and its hyphenated parts
const ENDS_SCALE = new RegExp(`\\b(?:${SCALE})$`);
const ENDS_SCALE_AND = new RegExp(`\\b(?:${SCALE}) and$`);
const AFTER_PART = new RegExp(`\\b${PART} $`); // the text before the hit ends with a part of a run and one space
const AFTER_A = /\ba $/;
const AFTER_SCALE = new RegExp(`\\b(?:${SCALE}) $`);
const AFTER_SCALE_AND = new RegExp(`\\b(?:${SCALE}) and $`);
const BEFORE_PART = new RegExp(`^ (?:${CARD})\\b`); // the text after the hit goes on with one space and a cardinal
const BEFORE_AND_PART = new RegExp(`^ and (?:${CARD})\\b`);
// the text read on either side of a hit, widened to whole words so \b reads it as the database reads the whole text. shortcut: a run's
// part longer than REACH is not seen whole; no English one is.
const REACH = 200;
const INSIDE_WORD = /[\p{L}\p{N}_-]/u;
const textBefore = (hay: string, i: number) => {
  let from = Math.max(0, i - REACH);
  while (from > 0 && INSIDE_WORD.test(hay[from - 1]!)) from--;
  return hay.slice(from, i);
};
const textAfter = (hay: string, end: number) => {
  let to = Math.min(hay.length, end + REACH);
  while (to < hay.length && INSIDE_WORD.test(hay[to]!)) to++;
  return hay.slice(end, to);
};

/**
 * Where the cleaned quote starts in the hay, first to last. A hit counts only when the characters just outside it are neither letters nor
 * digits (or are the hay's edge). A number at its edge must not go on through a thousands or decimal separator ("500" inside "1,500", "5"
 * inside "5.5"), nor through a space that unsep reads as one ("500" inside "1 500": a space between a digit and exactly three digits; fix
 * round 1, I-2). A number word at its edge must not go on through "-" into a letter or digit ("five" inside "twenty-five"; I-1), nor be one
 * part of a longer run of number words, as numberWordsOf reads one ("hundred" inside "five hundred", "two thousand" inside "two thousand
 * three hundred", "fifty" inside "one hundred and fifty"; fix round 3). An empty quote is found nowhere.
 */
export function quoteHits(hay: string, needle: string): number[] {
  const hits: number[] = [];
  if (!needle) return hits;
  const first = NUMBER_WORD.test(needle.match(/^[a-z]+/)?.[0] ?? "");
  const last = NUMBER_WORD.test(needle.match(/[a-z]+$/)?.[0] ?? "");
  const [opensPart, opensScale, opensAnd] = [OPENS_PART.test(needle), OPENS_SCALE.test(needle), OPENS_AND.test(needle)];
  const [endsPart, endsScale, endsScaleAnd] = [ENDS_PART.test(needle), ENDS_SCALE.test(needle), ENDS_SCALE_AND.test(needle)];
  const cutsRunBefore = (i: number) => {
    const before = textBefore(hay, i);
    return (opensPart && (AFTER_PART.test(before) || AFTER_SCALE_AND.test(before))) || (opensScale && AFTER_A.test(before)) || (opensAnd && AFTER_SCALE.test(before));
  };
  const cutsRunAfter = (end: number) => {
    const after = textAfter(hay, end);
    return ((endsPart || endsScaleAnd) && BEFORE_PART.test(after)) || (endsScale && BEFORE_AND_PART.test(after));
  };
  const cutsBefore = (i: number) =>
    (DIGIT.test(needle[0]!) && SEPARATOR.test(hay[i - 1] ?? "") && DIGIT.test(hay[i - 2] ?? ""))
    || (GROUP.test(needle) && hay[i - 1] === " " && DIGIT.test(hay[i - 2] ?? ""))
    || (first && hay[i - 1] === "-" && WORD.test(hay[i - 2] ?? ""))
    || cutsRunBefore(i);
  const cutsAfter = (end: number) =>
    (DIGIT.test(needle.at(-1)!) && SEPARATOR.test(hay[end] ?? "") && DIGIT.test(hay[end + 1] ?? ""))
    || (DIGIT.test(needle.at(-1)!) && hay[end] === " " && GROUP.test(hay.slice(end + 1, end + 5)))
    || (last && hay[end] === "-" && WORD.test(hay[end + 1] ?? ""))
    || cutsRunAfter(end);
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

/**
 * grant_profile_item_add's customer-name guard (Task 42a, Gate 3C I-6), each name read as private.grant_quote_at reads a quote: a statement
 * on shared research is refused (GR053) when its words name one of the agency's customers, unless its quote, found in the document's stored
 * text, names that customer too (a public record, as an award list may). The SQL is the guard; this twin lets eval E7 replay it.
 */
export const namesCustomer = (statement: { text: string; quote: string; quoteFound: boolean }, names: readonly string[]): boolean =>
  names.some((n) => quoteAt(statement.text, n) >= 0 && !(statement.quoteFound && quoteAt(statement.quote, n) >= 0));
