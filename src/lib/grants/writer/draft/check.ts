// Grant writer Phase 4 Task 8 (spec §10.2, §10.3): the sentence check every Phase 4 save relies on. A model sentence that fails a rule is
// dropped and its first rule recorded, never relabelled (P3 §6.4); a staff sentence is kept and flagged once per rule it fails, and flags
// block approval (GR105). Rules 1, 2, 5, 6 and 7 are structural: private.grant_writer_body_valid (Task 9) runs them again in every writer.
// Rules 3 and 4 and the framing rule trace text and run here only, before every save, approval and export. Ruling T8-c: the check fails
// closed on anything it cannot read, and a number matches only a cite number of the same type. The shared case table is
// tests/fixtures/grants/writer/check-cases.json. Pure.
import { datesIn, yearsIn } from "@/lib/grants/extract/quote-check";
import { quoteWithinLimit } from "@/lib/grants/knowledge/licence";
import { fold } from "@/lib/grants/research/split";
import type { Ref } from "../contract/refs";
import { gapOk } from "../plan/notes";
import type { SectionBody, Sentence } from "./body";
import { bannedIn } from "./words";

export type Flag = {
  sentenceId: number;
  rule: "cite_missing" | "cite_unknown" | "basis_only_cited" | "number_untraced" | "name_untraced" | "banned_word" | "quote_too_long" | "link_only_quoted" | "gap_shape" | "source_changed";
  detail: string;
};
export type CheckContext = {
  mode: "model" | "staff";
  names: string[]; // namesOf(input): the grant's title, the funder's name, the applicant's legal name
  budgetLines: { id: number; amountCents: number }[]; // the proposal's current budget
  budgetTotals: number[]; // cents
  maxQuoteWords: Record<string, number | null>; // by ref key; 0 for a link_only item (P3 §7.2), null for no limit
};

// ---- Reading numbers (rule 3). The same reader reads the sentence and each cite, so both sides type a number the same way. ----
// A number is an amount (a currency sign or word next to it, value in cents), a percent (%, percent, per cent, pct next to it), a year (a
// 4-digit year where a year goes), a date (a full date; a cite's date also supports its year and month, its parts are never counts), a
// month, an ordinal (21st), a count (anything else), a vague quantity word the cite must also write (most, few, many...), or unread:
// a number word with no one value (thousands, several dozen), unknown letters glued to a number, an unknown unit after an amount, a
// digit of another script. Unread never traces. A qualifier written right before a number (more than, about...) is part of it.
type Num = { type: "amount" | "percent" | "year" | "date" | "month" | "ordinal" | "count" | "vague" | "unread"; value: number | string; qualifier: string | null; written: string };
type Lex = { kind: "num" | "frac" | "odd" | "word" | "sym"; text: string; lower: string; at: number; end: number; digits?: string; frac?: string; suffix?: string };

const MONTH_FORMS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sep(?:t(?:ember)?)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const MONTH = MONTH_FORMS.join("|"); // as datesIn reads them (extract/quote-check.ts)
const MONTH_WORD = new RegExp(`^(?:${MONTH})$`, "i");
const monthNo = (name: string) => MONTH_FORMS.findIndex((form) => new RegExp(`^(?:${form})$`, "i").test(name)) + 1;
// the four date forms of datesIn, found here so the span can be blanked; datesIn gives the date
const DATES = [
  String.raw`(?<!\d)\d{4}-\d{1,2}-\d{1,2}(?!\d)`,
  String.raw`(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-]\d{4}(?!\d)`,
  String.raw`\b(?:${MONTH})\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}(?!\d)`,
  String.raw`(?<!\d)\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:${MONTH})\.?,? \d{4}(?!\d)`,
].map((p) => new RegExp(p, "gi"));
const YEAR_RANGE = /(?<!\d)(\d{4})(?:\s*[-–]\s*|\s+(?:to|through)\s+)(\d{4})(?!\d)/gi;

type Cls = "unit" | "teen" | "ten" | "hundred" | "scale" | "dozen" | "denom" | "plural" | "a" | "and" | "vague";
const CLASSES = new Map<string, [Cls, number]>(); // a Map: no prototype keys ("constructor") to trip on
const add = (cls: Cls, words: string, first = 0, step = 1) => {
  for (const [i, w] of words.split(" ").entries()) CLASSES.set(w, [cls, first + i * step]);
};
add("unit", "zero one two three four five six seven eight nine");
add("teen", "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen", 10);
add("ten", "twenty thirty forty fifty sixty seventy eighty ninety", 20, 10);
add("plural", "hundreds thousands millions billions trillions dozens");
add("vague", "several few many");
add("hundred", "hundred", 100);
for (const [w, v] of [["thousand", 1e3], ["million", 1e6], ["billion", 1e9], ["trillion", 1e12]] as const) CLASSES.set(w, ["scale", v]);
add("dozen", "dozen", 12);
for (const [w, d] of [["half", 2], ["halves", 2], ["third", 3], ["quarter", 4], ["fifth", 5], ["sixth", 6], ["seventh", 7], ["eighth", 8], ["ninth", 9], ["tenth", 10]] as const) {
  CLASSES.set(w, ["denom", d]);
  if (w !== "half" && w !== "halves") CLASSES.set(`${w}s`, ["denom", d]);
}
for (const [w, c] of [["a", "a"], ["an", "a"], ["and", "and"]] as const) CLASSES.set(w, [c, 1]);
const VAGUE = new Set(["most", "majority", "few", "several", "many", "numerous"]); // read as words: the cite must write the same one
// ruling T8-d: an ordinal word is an ordinal, like 21st ("the third year" is not "the fourth year")
const ORDINAL_VALUES = new Map<string, number>([
  ..."first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth"
    .split(" ").map((w, i) => [w, i + 1] as const),
  ..."thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth".split(" ").map((w, i) => [w, 30 + i * 10] as const),
  ["hundredth", 1e2], ["thousandth", 1e3], ["millionth", 1e6], ["billionth", 1e9],
]);
const ORDINALS = [...ORDINAL_VALUES.keys()].join("|");
const ORDINAL_WORDS = new RegExp(`^(?:${ORDINALS})$`);
const FRACTIONS: Record<string, number> = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
const GLUED: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, mn: 1e6, b: 1e9, bn: 1e9, t: 1e12, tn: 1e12 }; // letters right after digits
const SPACED: Record<string, number> = { mn: 1e6, bn: 1e9, tn: 1e12 }; // abbreviations after a space (and MM, in capitals)
const UNKNOWN_UNIT = /^(?:lakhs?|lacs?|crores?|grand|mil|mill|mln|mio|bil|bill|bln|thou)$/i; // after an amount: not read, so not traced
const QUALIFIERS = "more than|less than|fewer than|greater than|up to|at least|at most|as many as|upwards of|over|under|nearly|about|approximately|almost|roughly|around";
const QUALIFIER_AT_START = new RegExp(`(?:^|[^\\p{L}])(${QUALIFIERS})\\s*$`, "iu");
const QUALIFIER_INSIDE = new RegExp(`[^\\p{L}](${QUALIFIERS})\\s*$`, "iu");
const YEAR_CUES = new Set(["in", "since", "by", "from", "during", "until", "till", "through", "to", "before", "after", "of", "for", "between", "and", "or",
  "year", "years", "fy", "fiscal", "calendar", "the", "a", "an", "early", "late", "mid", "circa", "spring", "summer", "fall", "autumn", "winter"]);
const LEX = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)([½¼¾⅓⅔])?([A-Za-z]+)?|([½¼¾⅓⅔])|([\p{Nd}\p{No}]+)|(\p{L}+)|(\S)/gu;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const blank = (text: string, at: number, length: number) => text.slice(0, at) + " ".repeat(length) + text.slice(at + length);
function qualifierBefore(text: string, at: number): string | null {
  const from = Math.max(0, at - 40);
  const hit = (from === 0 ? QUALIFIER_AT_START : QUALIFIER_INSIDE).exec(text.slice(from, at));
  return hit ? hit[1]!.toLowerCase().replace(/\s+/g, " ") : null;
}

// the value of a run of number words from lex[i] (with a digit value already read as `seed`), or null when it has no one value
function evaluate(items: [Cls, number][], seed: number | null): number | null {
  if (items.some(([c]) => c === "plural" || c === "vague")) return null;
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

function readNumbers(source: string, names: readonly string[], cite: boolean): { nums: Num[]; rest: string } {
  const nums: Num[] = [];
  let text = source;
  // a number inside the grant's, the funder's or the applicant's own name is part of the name (rule 4 lets the name stand)
  for (const name of names)
    for (const m of [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu"))])
      text = blank(text, m.index, m[0].length);
  const take = (pattern: RegExp, on: (m: RegExpExecArray) => Num[] | null) => {
    for (const m of [...text.matchAll(pattern)]) {
      const got = on(m);
      if (got === null) continue;
      nums.push(...got);
      text = blank(text, m.index, m[0].length);
    }
  };
  for (const pattern of DATES)
    take(pattern, (m) => {
      const day = [...datesIn(m[0])][0];
      const qualifier = qualifierBefore(text, m.index);
      if (day === undefined) return [{ type: "unread", value: m[0], qualifier, written: m[0] }];
      const date: Num = { type: "date", value: day, qualifier, written: m[0] };
      return cite ? [date, { ...date, type: "year", value: Number(day.slice(0, 4)), qualifier: null }, { ...date, type: "month", value: Number(day.slice(5, 7)), qualifier: null }] : [date];
    });
  take(YEAR_RANGE, (m) => {
    const years = yearsIn(m[0]);
    if (years.size !== Number(m[2]) - Number(m[1]) + 1) return null; // not a range Phase 3 reads: its years are read one by one
    const qualifier = qualifierBefore(text, m.index);
    return [...years].sort((a, b) => a - b).map((y) => ({ type: "year" as const, value: y, qualifier, written: String(y) }));
  });

  const lex: Lex[] = [...text.matchAll(LEX)].map((m): Lex => {
    const base = { text: m[0], lower: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length };
    if (m[1] !== undefined) return { ...base, kind: "num" as const, digits: m[1], frac: m[2], suffix: m[3] };
    return { ...base, kind: m[4] !== undefined ? "frac" : m[5] !== undefined ? "odd" : m[6] !== undefined ? "word" : "sym" };
  });
  const tight = (a: Lex | undefined, b: Lex | undefined) => a !== undefined && b !== undefined && /^ ?$/.test(text.slice(a.end, b.at));
  // the next lexeme of a number run: after spaces on the same line, or after a hyphen with no spaces
  const nextOf = (k: number): number | null => {
    const n = lex[k + 1];
    if (n === undefined) return null;
    if (n.kind === "sym" && n.text === "-" && n.at === lex[k]!.end) return lex[k + 2]?.at === n.end ? k + 2 : null;
    return /^[  ]+$/.test(text.slice(lex[k]!.end, n.at)) ? k + 1 : null;
  };
  const clsAt = (k: number | null) => (k !== null && lex[k]?.kind === "word" ? CLASSES.get(lex[k]!.lower) : undefined);

  for (let i = 0; i < lex.length; ) {
    const x = lex[i]!;
    let value: number | null = null;
    let ordinal = false;
    let last = i; // the last lexeme of the number
    if (x.kind === "num" || x.kind === "frac") {
      value = x.kind === "frac" ? FRACTIONS[x.text]! : Number(x.digits!.replaceAll(",", "")) + (x.frac ? FRACTIONS[x.frac]! : 0);
      const suffix = x.suffix?.toLowerCase();
      if (suffix !== undefined && /^(?:st|nd|rd|th)$/.test(suffix) && !x.frac && !x.digits!.includes(".")) ordinal = true;
      else if (suffix !== undefined) value = Object.hasOwn(GLUED, suffix) ? value * GLUED[suffix]! : null;
      else {
        // spaced magnitudes after the digits: 12 hundred, 1.2 million, 3 hundred thousand, 1.2 bn, 1.2 MM
        const items: [Cls, number][] = [];
        for (let n = nextOf(last); n !== null; n = nextOf(last)) {
          const w = lex[n]!;
          const c = clsAt(n) ?? (w.kind === "word" && (Object.hasOwn(SPACED, w.lower) || w.text === "MM") ? (["scale", SPACED[w.lower] ?? 1e6] as [Cls, number]) : undefined);
          if (c === undefined || !["hundred", "scale", "dozen", "plural"].includes(c[0])) break;
          items.push(c);
          last = n;
        }
        if (items.length > 0) value = evaluate(items, value);
      }
    } else if (x.kind === "word" && CLASSES.has(x.lower)) {
      const [c] = CLASSES.get(x.lower)!;
      const next = clsAt(nextOf(i))?.[0];
      const starts = ["unit", "teen", "ten", "hundred", "scale", "dozen", "plural"].includes(c) || x.lower === "half" || x.lower === "halves" ||
        (c === "a" && (next === "hundred" || next === "scale" || next === "dozen" || next === "denom")) ||
        (c === "vague" && (next === "hundred" || next === "scale" || next === "dozen" || next === "plural"));
      if (!starts) {
        if (VAGUE.has(x.lower)) nums.push({ type: "vague", value: x.lower, qualifier: null, written: x.text });
        else if (ORDINAL_VALUES.has(x.lower)) nums.push({ type: "ordinal", value: ORDINAL_VALUES.get(x.lower)!, qualifier: qualifierBefore(text, x.at), written: x.text });
        i++;
        continue;
      }
      const items: [Cls, number][] = [CLASSES.get(x.lower)!];
      for (let n = nextOf(last); n !== null; n = nextOf(last)) {
        const w = clsAt(n);
        const prev = items.at(-1)![0];
        const after = clsAt(nextOf(n))?.[0];
        if (w === undefined || w[0] === "a" || prev === "denom") break;
        if (w[0] === "and" && !((prev === "hundred" || prev === "scale") && (after === "unit" || after === "teen" || after === "ten"))) break;
        if (w[0] === "denom" && !(items.length === 1 && (prev === "a" || prev === "unit"))) break;
        items.push(w);
        last = n;
      }
      value = evaluate(items, null);
    } else {
      if (x.kind === "odd") nums.push({ type: "unread", value: x.text, qualifier: null, written: x.text });
      else if (x.kind === "word" && VAGUE.has(x.lower)) nums.push({ type: "vague", value: x.lower, qualifier: null, written: x.text });
      else if (x.kind === "word" && ORDINAL_VALUES.has(x.lower))
        nums.push({ type: "ordinal", value: ORDINAL_VALUES.get(x.lower)!, qualifier: qualifierBefore(text, x.at), written: x.text });
      else if (x.kind === "word" && /^\p{Lu}/u.test(x.text) && MONTH_WORD.test(x.text))
        nums.push({ type: "month", value: monthNo(x.text), qualifier: null, written: x.text }); // "may" is a verb; "May" is a month
      i++;
      continue;
    }

    // what is next to the number: a currency before, a unit after
    let first = i;
    let end = last + 1;
    let currency: "usd" | "other" | null = null;
    const before = lex[i - 1];
    if (before?.kind === "sym" && before.text === "$" && tight(before, x)) {
      currency = "usd";
      first = lex[i - 2]?.text === "US" && lex[i - 2]!.end === before.at ? i - 2 : i - 1;
    } else if (before?.kind === "sym" && "€£¥₹".includes(before.text) && tight(before, x)) [currency, first] = ["other", i - 1];
    else if (before?.text === "USD" && tight(before, x)) [currency, first] = ["usd", i - 1];
    let unit: "percent" | "dollars" | "cents" | "unknown" | null = null;
    const after = lex[end];
    if (tight(lex[last], after)) {
      const w = after!.lower;
      if (w === "%" || w === "percent" || w === "pct") [unit, end] = ["percent", end + 1];
      else if (w === "per" && lex[end + 1]?.lower === "cent" && tight(after, lex[end + 1])) [unit, end] = ["percent", end + 2];
      else if (w === "dollars" || w === "dollar" || after!.text === "USD") [unit, end] = ["dollars", end + 1];
      else if (w === "cents" || w === "cent") [unit, end] = ["cents", end + 1];
      else if (currency !== null && UNKNOWN_UNIT.test(w)) [unit, end] = ["unknown", end + 1];
    }
    const written = text.slice(lex[first]!.at, lex[end - 1]!.end);
    const qualifier = qualifierBefore(text, lex[first]!.at);
    let num: Num;
    if (value === null || unit === "unknown" || currency === "other" || (currency !== null && (unit === "percent" || unit === "cents"))) num = { type: "unread", value: written, qualifier, written };
    else if (ordinal) num = { type: currency === null && unit === null ? "ordinal" : "unread", value, qualifier, written };
    else if (currency !== null || unit === "dollars") num = { type: "amount", value: Math.round(value * 100), qualifier, written };
    else if (unit === "cents") num = { type: "amount", value: Math.round(value), qualifier, written };
    else if (unit === "percent") num = { type: "percent", value, qualifier, written };
    else {
      // a 4-digit year where a year goes: after a cue word or a month, in brackets, or opening a sentence or line
      let p = i - 1;
      if (lex[p]?.text === "-") p--;
      const cue = lex[p] === undefined || text.slice(lex[p]!.end, x.at).includes("\n") || lex[p]!.text === "(" ||
        (lex[p]!.kind === "word" && (YEAR_CUES.has(lex[p]!.lower) || MONTH_WORD.test(lex[p]!.text)));
      const year = x.kind === "num" && last === i && x.suffix === undefined && !x.frac && /^\d{4}$/.test(x.digits!) && value >= 1900 && value <= 2100 && cue;
      num = { type: year ? "year" : "count", value, qualifier, written };
    }
    nums.push(num);
    if (!cite) text = blank(text, lex[first]!.at, lex[end - 1]!.end - lex[first]!.at); // only `rest` reads it, for framing sentences
    i = end;
  }
  return { nums, rest: text };
}

// a cite's numbers, read once per check; an award ref writes its amount in cents on a line of its own (refsOf)
function citeNumbers(r: Ref): Num[] {
  if (r.kind !== "award") return readNumbers(r.text, [], true).nums;
  return r.text.split("\n").flatMap((line) => (/^\d+$/.test(line) ? [{ type: "amount" as const, value: Number(line), qualifier: null, written: line }] : readNumbers(line, [], true).nums));
}
const same = (a: Num, b: Num) => a.type === b.type && a.qualifier === b.qualifier &&
  (typeof a.value === "number" && typeof b.value === "number" ? Math.abs(a.value - b.value) <= 1e-9 * Math.max(1, Math.abs(a.value)) : a.value === b.value);
// a budget line cited gives its amount, and then a budget total counts too (spec §10.3 rule 3)
function traced(q: Num, cites: Num[][], lines: number[], totals: number[]): boolean {
  if (q.type === "unread") return false;
  if (cites.some((nums) => nums.some((c) => same(c, q)))) return true;
  return q.type === "amount" && q.qualifier === null && typeof q.value === "number" && (lines.includes(q.value) || (lines.length > 0 && totals.includes(q.value)));
}

// ---- Names (rule 4): runs of capitalised words with only spaces between them, a possessive ending its run. Months, weekdays and number
// words are not names, and neither is a first word from the list of common openers (ruling T8-c a). ----
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const CALENDAR = new RegExp(`^(?:${MONTH}|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$`, "i");
const WEEKDAY = /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g;
const OPENERS = new Set(("a an the i we you he she it they my our your his her its their this that these those there here who what which whose " +
  "each every all both some any many much most more less fewer few several no none other another such either neither " +
  "and but or nor so yet for because although though while whereas when whenever where wherever if unless since as once until after before whether " +
  "in on at by from with without within of to into onto over under through throughout during across among between beyond against along around " +
  "about above below behind beside besides despite except like near per toward towards upon via up " +
  "today currently now then also however therefore thus additionally furthermore moreover meanwhile finally first second third next last " +
  "lastly still recently already together overall again often usually typically instead indeed otherwise similarly likewise specifically " +
  "notably importantly ultimately annually nearly almost approximately roughly only even just not").split(" "));
const numberWord = (w: string) => w.split("-").every((part) => !["a", "and", undefined].includes(CLASSES.get(part)?.[0]) || VAGUE.has(part) || ORDINAL_WORDS.test(part));
function namesIn(text: string): string[] {
  const names: string[] = [];
  let run: string[] = [];
  let end = 0;
  let first = true;
  const close = () => {
    if (run.length > 0) names.push(run.join(" "));
    run = [];
  };
  for (const m of text.matchAll(WORD)) {
    const possessive = /['’]s$/u.test(m[0]);
    const word = possessive ? m[0].slice(0, -2) : m[0];
    const lower = word.toLowerCase();
    const capital = /^\p{Lu}/u.test(word) && !CALENDAR.test(word) && !numberWord(lower) && !(first && OPENERS.has(lower));
    if (run.length > 0 && (!capital || !/^\s+$/.test(text.slice(end, m.index)))) close();
    if (capital) {
      run.push(word);
      end = m.index + m[0].length;
      if (possessive) close();
    }
    first = false;
  }
  close();
  return names;
}
const holds = (text: string, phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(fold(phrase))}(?![\\p{L}\\p{N}])`, "u").test(fold(text));

const QUOTED = /"([^"]+)"|“([^”]+)”/g;
const FRAMING_WORDS = new RegExp(String.raw`\$|\b(?:dollars?|USD|cents?|quarters?|thirds?|halves|${ORDINALS})\b`, "gi");

// every rule the sentence fails, in rule order, one flag per rule
function problems(s: Sentence, byKey: Map<string, Ref>, citeNums: (r: Ref) => Num[], lineAmounts: Map<string, number>, ctx: CheckContext): Flag[] {
  const out: Flag[] = [];
  const flag = (rule: Flag["rule"], items: string[], words: string) => {
    if (items.length > 0) out.push({ sentenceId: s.id, rule, detail: `${words}: ${[...new Set(items)].join(", ")}.` });
  };
  const cited = s.cites.flatMap((c) => byKey.get(c) ?? []);
  const lines = s.cites.flatMap((c) => lineAmounts.get(c) ?? []);
  // 1, 2
  flag("cite_unknown", s.cites.filter((c) => !byKey.has(c) && !lineAmounts.has(c)), "Not a source of this research or a line of the budget");
  flag("basis_only_cited", cited.filter((r) => r.usableFor === "basis_only" || r.usableFor === "document").map((r) => r.key),
    "A pattern, an analysis, missing evidence or a customer document cannot back a sentence");
  if (s.kind === "fact" && lines.length === 0 && !cited.some((r) => r.usableFor === "fact"))
    out.push({ sentenceId: s.id, rule: "cite_missing", detail: "A fact sentence needs a verified source or a budget line." });
  // 3, 4: a fact traces to fact sources, a plan also to plan sources; a framing sentence holds no number, date, amount or other name
  const backing = cited.filter((r) => r.usableFor === "fact" || (s.kind === "plan" && r.usableFor === "plan"));
  const { nums, rest } = readNumbers(s.text, ctx.names, false);
  if (s.kind === "fact" || s.kind === "plan") {
    const sources = backing.map(citeNums);
    // ruling T8-d: a plan sentence's ordinals ("in its fourth year") may stand untraced; the client checks every plan sentence (§16.4)
    flag("number_untraced", nums.filter((q) => !(s.kind === "plan" && q.type === "ordinal") && !traced(q, sources, lines, ctx.budgetTotals)).map((q) => q.written),
      "Not in the cited sources as the same kind of number (count, amount, percentage, year or date), with the same qualifier");
    flag("name_untraced", namesIn(s.text).filter((n) => ![...backing.map((r) => r.text), ...ctx.names].some((t) => holds(t, n))),
      "Not in the cited sources or the names of the grant, the funder and the applicant");
  }
  if (s.kind === "framing") {
    flag("number_untraced", [...nums.map((q) => q.written), ...(rest.match(FRAMING_WORDS) ?? []), ...(rest.match(WEEKDAY) ?? [])],
      "A framing sentence holds no number, date or amount");
    flag("name_untraced", namesIn(s.text).filter((n) => !ctx.names.some((t) => holds(t, n))), "A framing sentence names only the grant, the funder or the applicant");
  }
  // 5
  const banned = bannedIn(s.text);
  flag("banned_word", banned === null ? [] : [banned], "No promise, odds, award called an application, or AI tool");
  // 6: a quote in a sentence citing a knowledge section stays within that section's limit; a link_only one is never quoted
  const quotes = [...s.text.matchAll(QUOTED)].map((m) => m[1] ?? m[2] ?? "");
  const limits = quotes.length === 0 ? [] : s.cites.flatMap((c) => {
    const max = Object.hasOwn(ctx.maxQuoteWords, c) ? ctx.maxQuoteWords[c] : null;
    return max === null || max === undefined ? [] : [{ c, max }];
  });
  flag("quote_too_long", limits.filter(({ max }) => max > 0 && quotes.some((q) => !quoteWithinLimit(q, max))).map(({ c, max }) => `${c} (at most ${max} words)`),
    "The quote is longer than its source allows");
  flag("link_only_quoted", limits.filter(({ max }) => max === 0).map(({ c }) => c), "This source may be linked but never quoted");
  // 7
  if (s.kind === "gap" ? s.gap === undefined || !gapOk(s.gap) : s.gap !== undefined)
    out.push({ sentenceId: s.id, rule: "gap_shape", detail: "Only a gap sentence names a need, and it names exactly one: a fact, a document kind or other words." });
  return out;
}

/** Spec §10.3: what of the body may be saved. Model mode drops each failing sentence (and a paragraph left empty); staff mode keeps all. */
export function checkDraft(body: SectionBody, refs: Ref[], ctx: CheckContext): { kept: SectionBody; dropped: { sentenceId: number; rule: Flag["rule"] }[]; flags: Flag[] } {
  const byKey = new Map(refs.map((r) => [r.key, r]));
  const lineAmounts = new Map(ctx.budgetLines.map((l) => [`budget:${l.id}`, l.amountCents]));
  const read = new Map<string, Num[]>();
  const citeNums = (r: Ref) => read.get(r.key) ?? read.set(r.key, citeNumbers(r)).get(r.key)!;
  const dropped: { sentenceId: number; rule: Flag["rule"] }[] = [];
  const flags: Flag[] = [];
  const paragraphs = body.paragraphs.map((p) => ({
    sentences: p.sentences.filter((s) => {
      const failed = problems(s, byKey, citeNums, lineAmounts, ctx);
      if (failed.length === 0) return true;
      if (ctx.mode === "staff") {
        flags.push(...failed);
        return true;
      }
      dropped.push({ sentenceId: s.id, rule: failed[0]!.rule });
      return false;
    }),
  })).filter((p) => p.sentences.length > 0);
  return { kept: { paragraphs }, dropped, flags };
}
