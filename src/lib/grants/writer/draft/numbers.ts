// Grant writer Phase 4 Task 8 (spec §10.3 rule 3; rulings T8-c to T8-k): the strict number reader of the sentence check.
// One reader reads a sentence and each of its cites, so both sides type a number the same way; a sentence number traces only to a cite
// number of the same type, value and qualifier. What the reader cannot read into one typed value is "unread" and never traces. Pure.
//
// Types: amount (a currency sign or word next to it; cents), percent (%, percent, per cent, pct next to it), year (a 4-digit year after a
// year cue or a month, after a year in a list (in 2021, 2022 and 2023), or in a range, which gives every year it spans: 2022-2024, 2022-24,
// 2022 to 2024, between 2022 and 2024), points (5 percentage points),
// date (a full date, a month and day, a numeric date; a cite's date also supports its year, month and
// day), time (9:00, 5 pm), month (a capitalised month name), ordinal (21st, twenty-first), count (any other number), word (a quantity word or
// unit with no exact value, which the cite must write too: doubled, twice, threefold, thousands, a handful, 35 pp), unread.
// A qualifier phrase right before or after a number (no more than, about, exceeded, north of, any math symbol, or more, -plus, times) is
// part of it and must be the same in the cite. A number inside a name is part of the name: the names rule traces it, and its digits are
// never counts. That is a capitalised word joined to digits by a hyphen (COVID-19, K-12), a listed word and a number (Section 8, Ward 3),
// or a "Word N" the sentence's cites or the name list write exactly, as a plain count with the same qualifier (Healthy People 2030); any
// other "Word N" is a name and a number. A listed name's qualifier ("Level 3 or higher") must stand next to the same name in a cite;
// under, over, beyond, above and below before one are prepositions (under Section 8), except before the scales Grade, Level and Tier.
//
// LIMITS (ruling T8-g): what this check cannot catch, owned by the independent reviewer (Task 17) and the human review:
// - a quantity, comparison or hedge written in words it does not know ("once a week", "a score of", "scores of families", "in their
//   teens", "close to 1,020", "more then 1,020", "a couple counties", "at minimum"), and a qualifier not right next to its number
//   ("at least another 35", "65 years and older");
// - a factual claim with no number and no name (it reads as framing), and a sentence that negates a cited fact ("did not serve 1,020");
// - a number the cite holds in a different sense (1,020 pounds of food against 1,020 clients, a count of 2,030 against a cite's "Healthy
//   People 2030"), and a year inside a cited range;
// - a currency or percent word that stands apart from its number when a cite uses the same word for something else;
// - "9-5" and "9 to 5" opening hours, which read as two counts.
// A false fail it is known to give (ruling T8-k; staff rephrase): a qualifier phrase that is the start of other words ("Grade 12 and
// higher education", "grades 9-12 and higher education").
import { datesIn } from "@/lib/grants/extract/quote-check";
import type { Ref } from "../contract/refs";

export type Num = {
  type: "amount" | "percent" | "points" | "year" | "date" | "time" | "month" | "ordinal" | "count" | "word" | "unread";
  value: number | string;
  qualifier: string | null;
  written: string;
};
type Lex = { kind: "num" | "frac" | "odd" | "word" | "sym"; text: string; lower: string; at: number; end: number; sign?: string; digits?: string; frac?: string; suffix?: string };
type Cls = "unit" | "teen" | "ten" | "hundred" | "scale" | "dozen" | "denom" | "a" | "and" | "vague";

const MONTH_FORMS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sep(?:t(?:ember)?)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
export const MONTH = MONTH_FORMS.join("|"); // as datesIn reads them (extract/quote-check.ts)
const MONTH_WORD = new RegExp(`^(?:${MONTH})$`, "i");
export const CALENDAR = new RegExp(`^(?:${MONTH}|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$`, "i");
const monthNo = (name: string) => MONTH_FORMS.findIndex((form) => new RegExp(`^(?:${form})$`, "i").test(name)) + 1;
const pad = (n: string | number) => String(n).padStart(2, "0");
const capital = (s: string) => /^\p{Lu}/u.test(s);
const validDay = (m: string | number, d: string | number) => Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31;

// datesIn's four full-date forms, found here so the span can be blanked (datesIn gives the date), then the forms it does not read
const FULL_DATES = [
  String.raw`(?<!\d)\d{4}-\d{1,2}-\d{1,2}(?!\d)`,
  String.raw`(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-]\d{4}(?!\d)`,
  String.raw`\b(?:${MONTH})\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}(?!\d)`,
  String.raw`(?<!\d)\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:${MONTH})\.?,? \d{4}(?!\d)`,
].map((p) => new RegExp(p, "gi"));
const SLASH_ISO = /(?<!\d)(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?!\d)/g;
const SHORT_YEAR = /(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{2})(?![\d/-]|\.\d)/g; // 6/30/24, 06-30-24 (a full stop after is fine)
const DAY_RANGE = new RegExp(String.raw`\b(${MONTH})\.? (\d{1,2})(?:st|nd|rd|th)? ?(?:[-–—]|to|through) ?(\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?(?![\d:])`, "gi");
const MONTH_DAYS = [
  new RegExp(String.raw`\b(${MONTH})\.? (\d{1,2})(?:st|nd|rd|th)?(?![\dA-Za-z])`, "gi"),
  new RegExp(String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\b`, "gi"),
];
const NUMERIC_MONTH_DAY = /(?<![\d/.-])(\d{1,2})\/(\d{1,2})(?![\d/])/g; // 6/30
const TIMES = [/(?<!\d)(\d{1,2}):(\d{2})(?:\s?([ap])\.?m\b\.?)?(?![\d:])/gi, /(?<!\d)(\d{1,2})\s?([ap])\.?m\b\.?/gi];
// ruling T8-h item 4: between 2022 and 2024, 2022-2024, 2022-24, 2022 to 2024, 2022 through 2024 ("from" needs no rule)
const YEAR_RANGE = /(?<!\d)(?:\bbetween\s+(\d{4})\s+and\s+(\d{4})|(\d{4})(?:\s*[-–]\s*(\d{4}|\d{2})|\s+(?:to|through)\s+(\d{4})))(?!\d)/gi;
// a number inside a name (rulings T8-g item 1, T8-h item 2): a capitalised word joined by a hyphen to digits (COVID-19, K-12, I-95), or a
// capitalised word and then an integer when the word is one of NUMBERED or a cite or the name list writes the same "Word N"
const NUMBERED = new Set("Title Section Part Chapter Phase Tier Region District Ward Grade Level Route Highway Interstate Unit Building Room".split(" "));
const SCALES = new Set(["Grade", "Level", "Tier"]); // ordered: "above Grade 3" compares; "under Section 8" does not (ruling T8-j a)
const PREPOSITION = /^(?:under|over|beyond|above|below)$/;
const HYPHEN_NAME = /(?<![\p{L}\p{N}-])\p{Lu}\p{L}*(?:-\p{L}*\d[\p{L}\d]*)+(?![\p{L}\p{N}])/gu;
const WORD_AND_NUMBER = /(?<![\p{L}\p{N}])(\p{Lu}\p{L}*) +(\d+)(?![\p{L}\p{N}])(?![.,/:\-–]\d)(?! ?[%\p{Sc}])/gu;
// a sign glued before a digit (not after a digit or letter: 5-10, K-12): hyphen, minus, en and em dash, other dashes; digits with comma or
// space thousands groups, a unicode fraction, letters glued after; then unicode fractions, any other numeral, words, symbols
const LEX = /(?:(?<![\d\p{L}])([-−–—‐‒－﹣]))?(\d{1,3}(?:[, ]\d{3}(?!\d))+(?:\.\d+)?|\d+(?:\.\d+)?)([½¼¾⅓⅔])?([A-Za-z]+)?|([½¼¾⅓⅔])|(\p{N}+)|(\p{L}+)|(\S)/gu;

const CLASSES = new Map<string, [Cls, number]>(); // a Map: no prototype keys ("constructor") to trip on
const add = (cls: Cls, words: string, first = 0, step = 1) => {
  for (const [i, w] of words.split(" ").entries()) CLASSES.set(w, [cls, first + i * step]);
};
add("unit", "zero one two three four five six seven eight nine");
add("teen", "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen", 10);
add("ten", "twenty thirty forty fifty sixty seventy eighty ninety", 20, 10);
add("vague", "several few many");
for (const [w, v] of [["hundred", 1e2], ["thousand", 1e3], ["million", 1e6], ["billion", 1e9], ["trillion", 1e12]] as const) CLASSES.set(w, [w === "hundred" ? "hundred" : "scale", v]);
CLASSES.set("dozen", ["dozen", 12]);
const DENOMINATORS = [["half", 2], ["third", 3], ["fourth", 4], ["quarter", 4], ["fifth", 5], ["sixth", 6], ["seventh", 7], ["eighth", 8], ["ninth", 9], ["tenth", 10]] as const;
for (const [w, d] of DENOMINATORS) CLASSES.set(w, ["denom", d]).set(w === "half" ? "halves" : `${w}s`, ["denom", d]);
for (const [w, c] of [["a", "a"], ["an", "a"], ["and", "and"]] as const) CLASSES.set(w, [c, 1]);
const PLURAL_FRACTIONS = new Set(DENOMINATORS.map(([w]) => (w === "half" ? "halves" : `${w}s`)));

// quantity words with no exact value: the cite must write the same word (rulings T8-e item 7, T8-g item 4)
const QUANTITY_WORDS = new Set([
  ..."most majority minority few several many numerous multiple countless handful twice thrice double doubled doubles doubling triple tripled triples tripling quadruple quadrupled quadruples quadrupling halve halved halving multiplied".split(" "),
  ..."hundreds thousands millions billions trillions dozens twenties thirties forties fifties sixties seventies eighties nineties".split(" "),
  ...PLURAL_FRACTIONS,
]);
const OF_WORDS = new Set(["couple", "pair", "tens"]); // quantity words only before "of" ("scores of" is a limit: "test scores of")
const FOLD = /^(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|many|multi)fold$/; // not "unfold"
const PLED = /(?:tu|ru|ri)pl(?:e|es|ed|ing)$/; // tripled, quadrupled, quintupled, sextupled, not "coupled"
const ORDINAL_VALUES = new Map<string, number>([
  ..."first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth"
    .split(" ").map((w, i) => [w, i + 1] as const),
  ..."thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth".split(" ").map((w, i) => [w, 30 + i * 10] as const),
  ["hundredth", 1e2], ["thousandth", 1e3], ["millionth", 1e6], ["billionth", 1e9],
]);
export const ORDINALS = [...ORDINAL_VALUES.keys()].join("|");
const FRACTIONS: Record<string, number> = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
const GLUED: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, mn: 1e6, b: 1e9, bn: 1e9, t: 1e12, tn: 1e12 }; // letters right after digits
const SPACED: Record<string, number> = { mn: 1e6, bn: 1e9, tn: 1e12, mm: 1e6 }; // after a space; a lone k, m, b or t only after an amount
const LETTER: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
const PERCENT_WORDS = new Set(["%", "percent", "pct"]);
const DOLLAR_WORDS = new Set(["dollar", "dollars", "usd"]);
const CENT_WORDS = new Set(["cent", "cents", "¢"]);
const CURRENCY_CODES = "eur|gbp|cad|aud|nzd|jpy|inr|mxn|rmb|cny|chf|sek|nok|dkk|zar|brl|krw|php|hkd|sgd|rs";
// after a number, read as nothing the check can trace: another currency, a percentage of something, an unlisted magnitude
const NOT_READ = new RegExp(`^(?:percentages?|euros?|yen|rupees?|pesos?|bucks?|yuan|francs?|sterling|quid|lakhs?|lacs?|crores?|grand|mil|mill|mln|mio|bil|bill|bln|thou|[a-z]+illions?|${CURRENCY_CODES})$`, "i");
const OTHER_CURRENCY_BEFORE = new RegExp(`^(?:${CURRENCY_CODES})$`, "i");
// a word after a hyphen that would change the number's value or type: 1.2-million-dollar, a 35-percent share
const hyphenUnit = (w: string) => ["hundred", "scale", "dozen"].includes(CLASSES.get(w)?.[0] ?? "") || Object.hasOwn(GLUED, w) || PERCENT_WORDS.has(w) ||
  DOLLAR_WORDS.has(w) || CENT_WORDS.has(w) || w === "per" || NOT_READ.test(w);

const BEFORE_Q = "(?:(?:no|not|never)\\s+)?(?:more than|less than|fewer than|greater than|up to|at least|at most|as many as|as few as|as much as|as little as|upwards? of|in excess of|north of|south of|(?:just )?shy of|short of|an estimated|estimated|just over|just under|well over|well under|over|under|above|below|beyond|exceed(?:s|ed|ing)?|surpass(?:es|ed|ing)?|topped|nearly|about|approximately|almost|roughly|around|higher than|lower than|as high as|as low as|a minimum of|a maximum of)|not to exceed|\\p{Sm}+";
const Q_AT_START = new RegExp(`(?:^|[^\\p{L}])(${BEFORE_Q})\\s*$`, "iu");
const Q_INSIDE = new RegExp(`[^\\p{L}](${BEFORE_Q})\\s*$`, "iu");
const Q_AFTER = /^(?:\s*(\p{Sm}+|or (?:more|less|fewer|greater|higher|lower|above|below|over|under|older|younger)|plus|times|and (?:up|above|below|over|under|more|higher|lower|older|younger))|-(plus|or-more))(?![\p{L}-])/iu; // not "and under-resourced" (ruling T8-k)
const YEAR_CUES = new Set(["in", "since", "by", "during", "until", "through", "fiscal", "fy", "year", "early", "late", "mid"]); // rulings T8-e item 6, T8-h item 4

// Words that open a sentence without being a name (ruling T8-c a); check.ts's names rule uses the same list
export const OPENERS = new Set(("a an the i we you he she it they my our your his her its their this that these those there here who what which whose " +
  "each every all both some any many much most more less fewer few several no none other another such either neither " +
  "and but or nor so yet for because although though while whereas when whenever where wherever if unless since as once until after before whether " +
  "in on at by from with without within of to into onto over under through throughout during across among between beyond against along around " +
  "about above below behind beside besides despite except like near per toward towards upon via up " +
  "today currently now then also however therefore thus additionally furthermore moreover meanwhile finally first second third next last " +
  "lastly still recently already together overall again often usually typically instead indeed otherwise similarly likewise specifically " +
  "notably importantly ultimately annually nearly almost approximately roughly only even just not early late mid").split(" "));
const NOT_A_NAME_LEAD = new RegExp(`^(?:us|usd|fy|minus|plus|times|exceeding|exceeded|surpassed|topped|estimated|${CURRENCY_CODES})$`, "i");

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// whether the number that ends at `end` stands as a plain count: no decimal, date or range part, no percent or currency sign, and no unit
// or magnitude word after it ("per" alone is none: Section 8 per the rule). A percent word may be joined by a hyphen (35-percent); any
// other letter after a hyphen leaves the count whole (Building 2-B, Form 10-K: ruling T8-k).
function plainCount(text: string, end: number): boolean {
  const tail = text.slice(end);
  if (/^(?:[.,/:\-–]\d| *[%\p{Sc}]|(?: +|-)(?:percent|pct|per[ -]cent)(?!\p{L}))/iu.test(tail)) return false;
  const word = /^ +(\p{L}+)/u.exec(tail)?.[1]?.toLowerCase() ?? "";
  return word === "per" || !hyphenUnit(word);
}
// the whole qualifier phrase next to a number, negation and symbols included; "not more than" and "no more than" are one phrase
function qualifierOf(text: string, at: number, end: number, prepositions = true): string | null {
  const from = Math.max(0, at - 40);
  const lead = (from === 0 ? Q_AT_START : Q_INSIDE).exec(text.slice(from, at))?.[1];
  const before = prepositions || lead === undefined || !PREPOSITION.test(lead.toLowerCase()) ? lead : undefined;
  const hit = Q_AFTER.exec(text.slice(end, end + 30));
  const after = hit?.[1] ?? hit?.[2];
  const phrase = [before, after].filter((p) => p !== undefined).join(" … ").normalize("NFKC").toLowerCase().replace(/[-\s]+/g, " ")
    .replace(/^(?:not|never) (?=more|less|fewer|greater)/, "no ");
  return phrase === "" ? null : phrase;
}

// the value of a run of number words (after a digit value `seed`), or null when it has no one value
function evaluate(items: [Cls, number][], seed: number | null): number | null {
  if (items.some(([c]) => c === "vague")) return null;
  const last = items.at(-1);
  if (last?.[0] === "denom") {
    if (seed !== null || items.length > 2) return null;
    const numerator = items.length === 1 ? 1 : items[0]![0] === "a" || items[0]![0] === "unit" ? items[0]![1] : null;
    return numerator === null ? null : numerator / last[1];
  }
  let total = 0;
  let current: number | null = seed;
  let prev: Cls | "none" | "numeral" = seed === null ? "none" : "numeral";
  let lastScale = Infinity;
  for (const [c, v] of items) {
    if (c === "a" && prev === "none") current = 1;
    else if (c === "unit" && ["none", "ten", "hundred", "scale", "and"].includes(prev)) current = (current ?? 0) + v;
    else if ((c === "teen" || c === "ten") && ["none", "hundred", "scale", "and"].includes(prev)) current = (current ?? 0) + v;
    else if (c === "hundred" && current !== null && ["unit", "teen", "a", "numeral"].includes(prev)) current *= 100;
    else if (c === "scale" && current !== null && v < lastScale && ["unit", "teen", "ten", "hundred", "a", "numeral", "dozen"].includes(prev)) {
      total += current * v;
      current = null;
      lastScale = v;
    } else if (c === "dozen" && ["none", "unit", "teen", "ten", "a", "numeral"].includes(prev)) current = (current ?? 1) * 12;
    else if (!(c === "and" && (prev === "hundred" || prev === "scale"))) return null;
    prev = c;
  }
  return prev === "a" || prev === "and" ? null : total + (current ?? 0);
}

/**
 * The typed numbers of a text. `rest` is the text with every read number blanked but names with numbers kept (the names rule reads it);
 * `left` has those blanked too (the leftovers check reads it). `cite` adds what a cite's date supports. `written` is the text of the
 * sentence's cites: with the names, where a "Word N" must stand to be one name.
 */
export function readNumbers(source: string, names: readonly string[], cite: boolean, written: readonly string[] = []): { nums: Num[]; rest: string; left: string } {
  const nums: Num[] = [];
  const plain = source.replace(/[^\S\n]/g, " "); // every kind of space is a plain space (NBSP, narrow NBSP, thin); line breaks stay
  let text = plain;
  const blank = (at: number, end: number) => (text = text.slice(0, at) + " ".repeat(end - at) + text.slice(end));
  // a number inside the grant's, the funder's or the applicant's own name is part of the name (rule 4 lets the name stand)
  for (const name of names) {
    const pattern = escape(name.replace(/[^\S\n]/g, " ")).replace(/ +/g, "\\s+");
    for (const m of [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "giu"))]) blank(m.index, m.index + m[0].length);
  }
  const take = (pattern: RegExp, on: (m: RegExpExecArray) => Num[] | null) => {
    for (const m of [...text.matchAll(pattern)]) {
      const got = on(m);
      if (got === null) continue;
      nums.push(...got);
      blank(m.index, m.index + m[0].length);
    }
  };
  const one = (type: Num["type"], value: number | string, m: RegExpExecArray): Num => ({ type, value, qualifier: qualifierOf(text, m.index, m.index + m[0].length), written: m[0] });
  // a full date, and on the cite side the year, month and month-day it supports
  const fullDate = (day: string | undefined, m: RegExpExecArray): Num[] => {
    if (day === undefined) return [one("unread", m[0], m)];
    const date = one("date", day, m);
    if (!cite) return [date];
    const plainDate = { ...date, qualifier: null };
    return [date, { ...plainDate, type: "year", value: Number(day.slice(0, 4)) }, { ...plainDate, type: "month", value: Number(day.slice(5, 7)) }, { ...plainDate, value: `--${day.slice(5)}` }];
  };
  // a month and day, with its year where written; on the cite side also its month
  const monthDay = (month: number, day: string, year: string | undefined, m: RegExpExecArray, written = m[0]): Num[] => {
    if (year !== undefined) return fullDate(`${year}-${pad(month)}-${pad(day)}`, m).map((n) => ({ ...n, written }));
    const date = { ...one("date", `--${pad(month)}-${pad(day)}`, m), written };
    return cite ? [date, { ...date, type: "month", value: month, qualifier: null }] : [date];
  };
  for (const pattern of FULL_DATES) take(pattern, (m) => fullDate([...datesIn(m[0])][0], m));
  take(SLASH_ISO, (m) => fullDate(`${m[1]}-${pad(m[2]!)}-${pad(m[3]!)}`, m));
  take(SHORT_YEAR, (m) => (validDay(m[1]!, m[3]!) ? fullDate(`20${m[4]}-${pad(m[1]!)}-${pad(m[3]!)}`, m) : null));
  // a day range after a month (June 1-30, March 1 to 15): two dates, never counts
  take(DAY_RANGE, (m) => (capital(m[1]!) ? [...monthDay(monthNo(m[1]!), m[2]!, m[4], m), ...monthDay(monthNo(m[1]!), m[3]!, m[4], m)] : null));
  // a month and a day with no year ("June 30"); its day is never a count
  for (const [k, pattern] of MONTH_DAYS.entries())
    take(pattern, (m) => {
      const [name, day] = k === 0 ? [m[1]!, m[2]!] : [m[2]!, m[1]!];
      return capital(name) ? monthDay(monthNo(name), day, undefined, m) : null; // "may 5" is a verb and a number
    });
  take(NUMERIC_MONTH_DAY, (m) => (validDay(m[1]!, m[2]!) ? monthDay(Number(m[1]), m[2]!, undefined, m) : null));
  for (const [k, pattern] of TIMES.entries())
    take(pattern, (m) => {
      const half = (k === 0 ? m[3] : m[2])?.toLowerCase();
      const hour = half === undefined ? Number(m[1]) : (Number(m[1]) % 12) + (half === "p" ? 12 : 0);
      return [one("time", `${pad(hour)}:${k === 0 ? m[2] : "00"}`, m)];
    });
  take(YEAR_RANGE, (m) => {
    const from = Number(m[1] ?? m[3]);
    const end = m[2] ?? m[4] ?? m[5]!;
    const to = end.length === 2 ? Math.floor(from / 100) * 100 + Number(end) : Number(end);
    // a range of years 1900-2100, of any length, claims every year it spans, and a cited one supports each (rulings T8-i item 2, T8-j b)
    if (from >= 1900 && to <= 2100 && (to > from || (to === from && end.length === 4)))
      return Array.from({ length: to - from + 1 }, (_, k) => ({ ...one("year", from + k, m), written: String(from + k) }));
    if (end.length === 2) return null; // "2022-12" is no range: the lexer reads it
    // not a range: two years written side by side (ruling T8-e item 6), or two counts
    return [from, to].map((y) => ({ ...one(y >= 1900 && y <= 2100 ? "year" : "count", y, m), written: String(y) }));
  });
  // names with numbers, once dates and times are read: kept in `rest`, never read as numbers
  const named: [number, number][] = [];
  for (const m of [...text.matchAll(HYPHEN_NAME)]) if (!/^mid-/i.test(m[0])) named.push([m.index, m.index + m[0].length]); // mid-2023 is a year
  for (const m of [...text.matchAll(WORD_AND_NUMBER)]) {
    const lead = m[1]!;
    if (OPENERS.has(lead.toLowerCase()) || CALENDAR.test(lead) || isNumberWord(lead.toLowerCase()) || YEAR_CUES.has(lead.toLowerCase()) || NOT_A_NAME_LEAD.test(lead)) continue;
    const end = m.index + m[0].length;
    if (!plainCount(text, end)) continue; // In Springfield 35 percent: a number
    // where a cite or the name list writes the same "Word N" as a plain count, with the qualifier next to it there (ruling T8-i items 3, 4)
    const same = new RegExp(`(?<![\\p{L}\\p{N}])${escape(lead)}\\s+${m[2]}(?![\\p{L}\\p{N}])`, "gu");
    const compares = !NUMBERED.has(lead) || SCALES.has(lead); // else "under Section 8" is a preposition and a name
    const there = [...written, ...names].map((t) => t.replace(/[^\S\n]/g, " ")) // read as the reader reads it: every space a plain space
      .flatMap((t) => [...t.matchAll(same)].filter((w) => plainCount(t, w.index + w[0].length)).map((w) => qualifierOf(t, w.index, w.index + w[0].length, compares)));
    const qualifier = qualifierOf(text, m.index, end, compares);
    const agreed = there.includes(qualifier);
    if (!NUMBERED.has(lead) && !agreed) continue; // a name and a number, read with its qualifier
    // a listed name a cite writes with another qualifier (Level 3 or higher against Level 3) never traces
    if (!agreed && there.length > 0) nums.push({ type: "unread", value: m[0], qualifier, written: m[0] });
    named.push([m.index, end]);
  }
  for (const [at, end] of named) blank(at, end);

  const lex: Lex[] = [...text.matchAll(LEX)].map((m): Lex => {
    const base = { text: m[0], lower: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length };
    if (m[2] !== undefined) return { ...base, kind: "num", sign: m[1], digits: m[2], frac: m[3], suffix: m[4] };
    return { ...base, kind: m[5] !== undefined ? "frac" : m[6] !== undefined ? "odd" : m[7] !== undefined ? "word" : "sym" };
  });
  const tight = (a: Lex | undefined, b: Lex | undefined) => a !== undefined && b !== undefined && /^ *$/.test(text.slice(a.end, b.at));
  const glued = (a: Lex | undefined, b: Lex | undefined) => a !== undefined && b !== undefined && a.end === b.at;
  const spaced = (k: number) => (lex[k + 1] !== undefined && /^ +$/.test(text.slice(lex[k]!.end, lex[k + 1]!.at)) ? k + 1 : null);
  // the next lexeme of a run of number words: after spaces, or after a hyphen with no spaces (forty-two)
  const joined = (k: number): number | null => {
    const n = lex[k + 1];
    if (n?.text === "-" && glued(lex[k], n)) return glued(n, lex[k + 2]) ? k + 2 : null;
    return spaced(k);
  };
  const clsAt = (k: number | null) => (k !== null && lex[k]?.kind === "word" ? CLASSES.get(lex[k]!.lower) : undefined);
  const word = (value: string, first: number, last = first): Num => ({ type: "word", value, qualifier: qualifierOf(text, lex[first]!.at, lex[last]!.end), written: text.slice(lex[first]!.at, lex[last]!.end) });
  const consume = (n: Num, first: number, last: number) => {
    nums.push(n);
    if (!cite) blank(lex[first]!.at, lex[last]!.end); // only `rest` and `left` read it
  };

  let lastYear = -1; // the lexeme of the year read last: a year list goes on from it (in 2021, 2022 and 2023)
  for (let i = 0; i < lex.length; ) {
    const x = lex[i]!;
    let value: number | null = null;
    let kind: "value" | "ordinal" | "word" | "unread" = "value";
    let wordValue = "";
    let last = i;
    // a currency right before: $, US$ or USD read as dollars; any other currency sign or code (€, ₱, CA$, EUR, Rs) is unread
    let currency: "usd" | "other" | null = null;
    let first = i;
    const b = lex[i - 1];
    if ((x.kind === "num" || x.kind === "frac" || clsAt(i) !== undefined) && b !== undefined && tight(b, x)) {
      if (b.text === "$") {
        const w = lex[i - 2];
        [currency, first] = w?.kind === "word" && glued(w, b) ? [w.text === "US" ? "usd" : "other", i - 2] : ["usd", i - 1];
      } else if (b.kind === "sym" && /\p{Sc}/u.test(b.text)) [currency, first] = ["other", i - 1];
      else if (b.kind === "word" && b.lower === "usd") [currency, first] = ["usd", i - 1];
      else if (b.kind === "word" && OTHER_CURRENCY_BEFORE.test(b.text)) [currency, first] = ["other", i - 1];
    }

    if (x.kind === "odd") {
      consume({ type: "unread", value: x.text, qualifier: null, written: x.text }, i, i);
      i++;
      continue;
    } else if (x.kind === "num" || x.kind === "frac") {
      value = (x.sign ? -1 : 1) * (x.kind === "frac" ? FRACTIONS[x.text]! : Number(x.digits!.replace(/[, ]/g, "")) + (x.frac ? FRACTIONS[x.frac]! : 0));
      const suffix = x.suffix?.toLowerCase();
      const integer = x.kind === "num" && !x.frac && !x.digits!.includes(".");
      if (suffix !== undefined) {
        if (/^(?:st|nd|rd|th)$/.test(suffix) && integer && !x.sign) kind = "ordinal";
        else if (suffix === "s" && integer && /^(?:\d0|\d{3}0)$/.test(x.digits!)) [kind, wordValue] = ["word", x.lower]; // the 1990s, the 90s
        else if (Object.hasOwn(GLUED, suffix)) value *= GLUED[suffix]!;
        else kind = "unread";
      } else {
        // magnitudes after a space: 12 hundred, 1.2 million, 3 hundred thousand, 1.2 bn, $1.2 m (a lone letter only after an amount)
        const items: [Cls, number][] = [];
        for (let n = spaced(last); n !== null; n = spaced(last)) {
          const w = lex[n]!;
          const c = clsAt(n);
          if (c !== undefined && ["hundred", "scale", "dozen"].includes(c[0])) items.push(c);
          else if (w.kind === "word" && Object.hasOwn(SPACED, w.lower) && (w.lower !== "mm" || w.text === "MM")) items.push(["scale", SPACED[w.lower]!]);
          else if (w.kind === "word" && Object.hasOwn(LETTER, w.lower)) {
            if (currency !== null) items.push(["scale", LETTER[w.lower]!]);
            else kind = "unread";
          } else break;
          last = n;
          if (kind === "unread") break;
        }
        if (items.length > 0 && kind !== "unread") value = evaluate(items, value);
      }
    } else if (x.kind === "word") {
      const c = CLASSES.get(x.lower);
      const next = clsAt(joined(i));
      // "a third of", "two thirds", "one-third", "a quarter": a fraction; "a fifth site": an ordinal (re-review m1, N6)
      const fraction = (k: number) => {
        const d = lex[k]!;
        return d.lower === "half" || PLURAL_FRACTIONS.has(d.lower) || !ORDINAL_VALUES.has(d.lower) || lex[k - 1]?.text === "-" || lex[spaced(k) ?? -1]?.lower === "of";
      };
      const startsRun = c !== undefined && (["unit", "teen", "ten", "hundred", "scale", "dozen"].includes(c[0]) || x.lower === "half" ||
        (c[0] === "a" && next !== undefined && (["hundred", "scale", "dozen"].includes(next[0]) || (next[0] === "denom" && fraction(joined(i)!)))) ||
        (c[0] === "vague" && next !== undefined && ["hundred", "scale", "dozen"].includes(next[0])));
      if (startsRun && c[0] === "vague") {
        // several dozen, a few hundred, many thousands: no one value, so the cite must write the same words
        const n = joined(i)!;
        consume(word(`${x.lower} ${lex[n]!.lower}`, i, n), i, n);
        i = n + 1;
        continue;
      }
      if (!startsRun) {
        const ofNext = lex[spaced(i) ?? -1]?.lower === "of";
        const asAs = lex[i - 1]?.lower === "as" && lex[i + 1]?.lower === "as"; // "as many as 40": the qualifier of 40, not a quantity word
        if (!asAs && (QUANTITY_WORDS.has(x.lower) || FOLD.test(x.lower) || PLED.test(x.lower) || (OF_WORDS.has(x.lower) && ofNext))) consume(word(x.lower, i), i, i);
        else if (ORDINAL_VALUES.has(x.lower))
          consume({ type: "ordinal", value: ORDINAL_VALUES.get(x.lower)!, qualifier: qualifierOf(text, x.at, x.end), written: x.text }, i, i);
        else if (capital(x.text) && MONTH_WORD.test(x.text)) consume({ type: "month", value: monthNo(x.text), qualifier: null, written: x.text }, i, i);
        i++;
        continue;
      }
      const items: [Cls, number][] = [c];
      for (let n = joined(last); n !== null; n = joined(last)) {
        const w = clsAt(n);
        const prev = items.at(-1)![0];
        const after = clsAt(joined(n))?.[0];
        if (w === undefined || w[0] === "a" || w[0] === "vague" || prev === "denom") break;
        if (w[0] === "and" && !((prev === "hundred" || prev === "scale") && (after === "unit" || after === "teen" || after === "ten"))) break;
        if (w[0] === "denom" && !(items.length === 1 && (prev === "a" || prev === "unit") && fraction(n))) break;
        items.push(w);
        last = n;
      }
      value = evaluate(items, null);
      // twenty-first: a ten and an ordinal word of one to nine
      const o = joined(last);
      const ordinalUnit = o === null ? undefined : ORDINAL_VALUES.get(lex[o]!.lower);
      if (items.at(-1)![0] === "ten" && value !== null && ordinalUnit !== undefined && ordinalUnit < 10) [kind, value, last] = ["ordinal", value + ordinalUnit, o!];
    } else {
      i++;
      continue;
    }
    // the word "minus" right before makes the value negative (ruling T8-g item 7)
    if (value !== null && lex[first - 1]?.lower === "minus" && tight(lex[first - 1], lex[first])) [value, first] = [-value, first - 1];

    // what comes right after: a unit, a hyphenated unit (unread), -fold, pp or basis points (verbatim), another currency or symbol (unread)
    let unit: "percent" | "points" | "dollars" | "cents" | "unread" | null = null;
    let end = last;
    const a = lex[last + 1];
    const numberText = () => text.slice(lex[i]!.at, lex[last]!.end).toLowerCase();
    if (a?.text === "-" && glued(lex[last], a) && glued(a, lex[last + 2])) {
      const w = lex[last + 2]!.lower;
      if (w === "fold") [kind, wordValue, end] = ["word", `${numberText()}-fold`, last + 2];
      else if (hyphenUnit(w)) [unit, end] = ["unread", last + 2];
    } else if (a?.kind === "sym" && glued(lex[last], a) && /\p{So}/u.test(a.text)) [unit, end] = ["unread", last + 1]; // 35°
    else if (tight(lex[last], a)) {
      const w = a!.lower;
      if (PERCENT_WORDS.has(w)) [unit, end] = ["percent", last + 1];
      else if (w === "per" && lex[last + 2]?.lower === "cent" && tight(a, lex[last + 2])) [unit, end] = ["percent", last + 2];
      else if (w === "per" && lex[last + 2]?.text === "-" && lex[last + 3]?.lower === "cent") [unit, end] = ["unread", last + 3]; // per-cent
      else if (DOLLAR_WORDS.has(w)) [unit, end] = ["dollars", last + 1];
      else if (CENT_WORDS.has(w)) [unit, end] = ["cents", last + 1];
      else if (a!.kind === "sym" && /\p{Sc}/u.test(a!.text)) [unit, end] = ["unread", last + 1]; // 1,020€
      else if (w === "fold") [kind, wordValue, end] = ["word", `${numberText()} fold`, last + 1];
      else if (w === "pp" || w === "bp" || w === "bps") [kind, wordValue, end] = ["word", `${numberText()} ${w}`, last + 1];
      else if (w === "basis" && /^points?$/.test(lex[last + 2]?.lower ?? "") && tight(a, lex[last + 2])) [kind, wordValue, end] = ["word", `${numberText()} basis points`, last + 2];
      else if (/^percentage$/.test(w) && /^points?$/.test(lex[last + 2]?.lower ?? "") && tight(a, lex[last + 2])) [unit, end] = ["points", last + 2];
      else if (a!.kind === "word" && (NOT_READ.test(w) || (Object.hasOwn(LETTER, w) && currency === null))) [unit, end] = ["unread", last + 1];
    }

    const written = text.slice(lex[first]!.at, lex[end]!.end);
    const qualifier = qualifierOf(text, lex[first]!.at, lex[end]!.end);
    let num: Num;
    if (kind === "unread" || unit === "unread" || value === null || !Number.isFinite(value) || currency === "other" || (currency !== null && (unit === "percent" || unit === "points" || unit === "cents")))
      num = { type: "unread", value: written, qualifier, written };
    else if (kind === "ordinal" || kind === "word")
      num = currency === null && (unit === null || kind === "word") ? { type: kind, value: kind === "word" ? wordValue : value, qualifier, written } : { type: "unread", value: written, qualifier, written };
    else if (currency !== null || unit === "dollars") num = { type: "amount", value: Math.round(value * 100), qualifier, written };
    else if (unit === "cents") num = { type: "amount", value: Math.round(value), qualifier, written };
    else if (unit === "percent" || unit === "points") num = { type: unit, value, qualifier, written };
    else {
      const dash = lex[i - 1]; // mid-2023
      const p = dash?.text === "-" && glued(dash, x) && lex[i - 2]?.lower === "mid" && glued(lex[i - 2], dash) ? lex[i - 2] : dash;
      const cue = p !== undefined && p.kind === "word" && !text.slice(p.end, x.at).includes("\n") && (YEAR_CUES.has(p.lower) || (capital(p.text) && MONTH_WORD.test(p.text)));
      let k = i - 1; // a comma, "and" or "or" (at most two of them) back to the year read last
      while (k > i - 3 && k >= 0 && [",", "and", "or"].includes(lex[k]!.lower)) k--;
      const listed = k < i - 1 && k === lastYear;
      const year = x.kind === "num" && last === i && end === i && !x.suffix && !x.frac && !x.sign && /^\d{4}$/.test(x.digits!) && value >= 1900 && value <= 2100 && (cue || listed);
      if (year && p !== dash) first = i - 2; // "Mid-" goes with its year, so it is no name
      if (year) lastYear = i;
      num = { type: year ? "year" : "count", value, qualifier, written };
    }
    consume(num, first, end);
    i = end + 1;
  }
  let rest = text;
  for (const [at, end] of named) rest = rest.slice(0, at) + plain.slice(at, end) + rest.slice(end);
  return { nums, rest, left: text };
}

/** A cite's numbers. An award ref writes its amount in cents on a line of its own (refsOf). */
export function citeNumbers(r: Ref): Num[] {
  if (r.kind !== "award") return readNumbers(r.text, [], true).nums;
  return r.text.split("\n").flatMap((line) => (/^\d+$/.test(line) ? [{ type: "amount" as const, value: Number(line), qualifier: null, written: line }] : readNumbers(line, [], true).nums));
}

export const sameNumber = (a: Num, b: Num) => a.type === b.type && a.qualifier === b.qualifier &&
  (typeof a.value === "number" && typeof b.value === "number" ? Math.abs(a.value - b.value) <= 1e-9 * Math.max(1, Math.abs(a.value)) : a.value === b.value);

/**
 * What a fact sentence still holds after reading (rulings T8-e, T8-g item 3, T8-h item 1): a numeral, any currency sign or a percent sign,
 * which fail, and a unit word the reader knows that is not attached to a read number ("federal dollars", "35 more percent", "35 more pp"),
 * which stands only when a cite of the sentence writes the same word (check.ts).
 */
export const leftovers = (left: string): string[] =>
  left.match(/\p{N}+|\p{Sc}|[%‰]|\b(?:dollars?|cents?|percent(?:ages?)?|pct|usd|euros?|pesos?|bucks|francs?|pp|basis points?)\b/giu) ?? [];

/** Whether a word is a number or quantity word, never a name (forty-two, Two-thirds, Thousands, Most, first). */
export const isNumberWord = (w: string) =>
  w.split("-").every((part) => !["a", "and", undefined].includes(CLASSES.get(part)?.[0]) || QUANTITY_WORDS.has(part) || OF_WORDS.has(part) || FOLD.test(part) ||
    PLED.test(part) || ORDINAL_VALUES.has(part));
