// Grant writer Phase 4 Task 8 (spec §10.2, §10.3): the sentence check every Phase 4 save relies on. A model sentence that fails a rule is
// dropped and its first rule recorded, never relabelled (P3 §6.4); a staff sentence is kept and flagged once per rule it fails, and flags
// block approval (GR105). Rules 1, 2, 5, 6 and 7 are structural: private.grant_writer_body_valid (Task 9) runs them again in every writer.
// Rules 3 and 4 and the framing rule trace text and run here only, before every save, approval and export. The shared case table is
// tests/fixtures/grants/writer/check-cases.json. Pure.
import { literalIn } from "@/lib/grants/extract/quote-check";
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

// Phase 3's readers of written numbers (extract/quote-check.ts), reached through literalIn and the fact key whose test is the one needed:
// a number as written (separators read away), an amount (also "$1.2 million", "$5k"), a date (ISO, US numeric, month names).
const countIn = (n: number, text: string) => literalIn("employees", { count: n }, text);
const amountIn = (cents: number, text: string) => literalIn("desired_amount", cents, text);
const dateIn = (iso: string, text: string) => literalIn("founded_on", iso, text);
// A year written, or inside a written range (2022-2024). No key tests a year alone, so ask average_annual_receipts, whose dollar figure
// must also be a number the text writes: a range starts at most 10 years before the year, so one of those starts is written.
const yearIn = (y: number, text: string) =>
  Array.from({ length: 11 }, (_, i) => y - i).some((start) => literalIn("average_annual_receipts", { cents: start * 100, years: [y] }, text));
// the comparison above reads numbers only, so an amount also needs money in the source, and a percentage a percentage
const MONEY_WORD = /\$|\bdollars?\b|\bUSD\b|\bcents?\b/i;
const PERCENT_WORD = /%|\bper ?cent\b/i;

// What a sentence writes, read only far enough to ask the readers above: each reading blanks what it took, so a date's numbers are not read
// again as numbers. A digit none of them reads (another script's) is never traced.
type Quantity = { written: string; cents?: number; in: (text: string) => boolean };
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const MONTH_FORMS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sep(?:t(?:ember)?)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const MONTH = MONTH_FORMS.join("|");
const monthNo = (name: string) => MONTH_FORMS.findIndex((form) => new RegExp(`^(?:${form})$`, "i").test(name)) + 1;
const iso = (y: string, m: string | number, d: string) => `${y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;
const MULTIPLIER: Record<string, number> = { thousand: 1_000, k: 1_000, million: 1_000_000, m: 1_000_000 };
const NUMBER_WORDS: Record<string, number | null> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, hundred: 100, thousand: 1_000, million: 1_000_000,
  billion: 1_000_000_000, dozen: 12, half: null, most: null, majority: null, few: null,
};
const wordIn = (word: string, text: string) => new RegExp(`\\b${word}\\b`, "i").test(text);

function quantitiesOf(sentence: string): { found: Quantity[]; rest: string } {
  const found: Quantity[] = [];
  let rest = sentence;
  const read = (pattern: string, flags: string, take: (m: string[]) => Quantity[] | null) => {
    rest = rest.replace(new RegExp(pattern, flags), (...m: string[]) => {
      const got = take(m);
      if (got === null) return m[0]!;
      found.push(...got);
      return " ".repeat(m[0]!.length);
    });
  };
  const date = (written: string, day: string) => [{ written, in: (t: string) => dateIn(day, t) }];
  read(String.raw`(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)`, "g", (m) => date(m[0]!, iso(m[1]!, m[2]!, m[3]!)));
  read(String.raw`(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)`, "g", (m) => date(m[0]!, iso(m[3]!, m[1]!, m[2]!)));
  read(String.raw`\b(${MONTH})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)`, "gi", (m) => date(m[0]!, iso(m[3]!, monthNo(m[1]!), m[2]!)));
  read(String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\.?,? (\d{4})(?!\d)`, "gi", (m) => date(m[0]!, iso(m[3]!, monthNo(m[2]!), m[1]!)));
  // a range of years names every year in it (the bounds of Phase 3's reading)
  read(String.raw`(?<!\d)(\d{4})(?:\s*[-–]\s*|\s+(?:to|through)\s+)(\d{4})(?!\d)`, "gi", (m) => {
    const [from, to] = [Number(m[1]), Number(m[2])];
    if (from < 1900 || to > 2100 || to < from || to - from > 10) return null;
    return Array.from({ length: to - from + 1 }, (_, i) => ({ written: String(from + i), in: (t: string) => yearIn(from + i, t) }));
  });
  const money = (written: string, n: string, multiplier: string | undefined) => {
    const cents = Math.round(Number(n.replaceAll(",", "")) * (MULTIPLIER[multiplier?.toLowerCase() ?? ""] ?? 1) * 100);
    return [{ written, cents, in: (t: string) => amountIn(cents, t) && MONEY_WORD.test(t) }];
  };
  read(String.raw`\$\s?(${NUM})(?:\s?(thousand|million)\b|([km])\b)?`, "gi", (m) => money(m[0]!, m[1]!, m[2] ?? m[3]));
  read(String.raw`(${NUM})(?:\s?(thousand|million))?\s?(?:dollars|USD)\b`, "gi", (m) => money(m[0]!, m[1]!, m[2]));
  read(String.raw`(${NUM})\s?(?:%|percent\b|per cent\b)`, "gi", (m) => {
    const n = Number(m[1]!.replaceAll(",", ""));
    return [{ written: m[0]!, in: (t: string) => countIn(n, t) && PERCENT_WORD.test(t) }];
  });
  read(String.raw`(${NUM})(?:\s?(thousand|million)\b)?`, "gi", (m) => {
    const n = Number(m[1]!.replaceAll(",", "")) * (MULTIPLIER[m[2]?.toLowerCase() ?? ""] ?? 1);
    const year = m[2] === undefined && /^\d{4}$/.test(m[1]!) && n >= 1900 && n <= 2100;
    return [{ written: m[0]!, in: (t: string) => (year ? yearIn(n, t) : countIn(n, t) || amountIn(Math.round(n * 100), t)) }];
  });
  read(String.raw`\b(${MONTH})\b`, "gi", (m) => {
    if (!/^\p{Lu}/u.test(m[1]!)) return null; // "may" is a verb; "May" is a month
    const form = new RegExp(`\\b(?:${MONTH_FORMS[monthNo(m[1]!) - 1]})\\b`, "i");
    return [{ written: m[0]!, in: (t: string) => form.test(t) }];
  });
  read(String.raw`\b(${Object.keys(NUMBER_WORDS).join("|")})\b`, "gi", (m) => {
    const value = NUMBER_WORDS[m[1]!.toLowerCase()] ?? null;
    return [{ written: m[0]!, in: (t: string) => wordIn(m[1]!, t) || (value !== null && (countIn(value, t) || amountIn(value * 100, t))) }];
  });
  read(String.raw`\p{Nd}+`, "gu", (m) => [{ written: m[0]!, in: () => false }]);
  return { found, rest };
}

// a budget line cited gives its amount, and then a budget total counts too (spec §10.3 rule 3); an award ref writes its amount in cents on
// a line of its own (refsOf)
function traced(q: Quantity, backing: Ref[], lines: number[], totals: number[]): boolean {
  if (backing.some((r) => q.in(r.text))) return true;
  if (q.cents === undefined) return false;
  return backing.some((r) => r.kind === "award" && r.text.split("\n").includes(String(q.cents))) || lines.includes(q.cents) ||
    (lines.length > 0 && totals.includes(q.cents));
}

// The capitalised names of a sentence (rule 4): runs of capitalised words with only spaces between them, a possessive ending its run; months
// and weekdays are not names. The first word alone is not a name; a run it starts is checked whole, or without it when it is a common opener.
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const CALENDAR = new RegExp(`^(?:${MONTH}|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$`, "i");
const WEEKDAY = /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g;
const OPENERS = new Set(["a", "an", "the", "this", "that", "these", "those", "our", "its", "their", "in", "at", "on", "for", "from", "with", "by",
  "since", "during", "after", "before", "through", "under", "each", "every", "all", "both", "as", "when", "while"]);
type Name = { name: string; or?: string };
function namesIn(text: string): Name[] {
  const names: Name[] = [];
  let run: string[] = [];
  let startsFirst = false;
  let end = 0;
  let first = true;
  const close = () => {
    if (run.length > 0 && !(startsFirst && run.length === 1))
      names.push({ name: run.join(" "), ...(startsFirst && OPENERS.has(run[0]!.toLowerCase()) ? { or: run.slice(1).join(" ") } : {}) });
    run = [];
  };
  for (const m of text.matchAll(WORD)) {
    const possessive = /['’]s$/u.test(m[0]);
    const word = possessive ? m[0].slice(0, -2) : m[0];
    const capital = /^\p{Lu}/u.test(word) && !CALENDAR.test(word);
    if (run.length > 0 && (!capital || !/^\s+$/.test(text.slice(end, m.index)))) close();
    if (capital) {
      if (run.length === 0) startsFirst = first;
      run.push(word);
      end = m.index + m[0].length;
      if (possessive) close();
    }
    first = false;
  }
  close();
  return names;
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const holds = (text: string, phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(fold(phrase))}(?![\\p{L}\\p{N}])`, "u").test(fold(text));
const named = (n: Name, texts: string[]) => texts.some((t) => holds(t, n.name) || (n.or !== undefined && holds(t, n.or)));

const QUOTED = /"([^"]+)"|“([^”]+)”/g;

// every rule the sentence fails, in rule order, one flag per rule
function problems(s: Sentence, byKey: Map<string, Ref>, lineAmounts: Map<string, number>, ctx: CheckContext): Flag[] {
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
  const { found, rest } = quantitiesOf(s.text);
  if (s.kind === "fact" || s.kind === "plan")
    flag("number_untraced", found.filter((q) => !traced(q, backing, lines, ctx.budgetTotals)).map((q) => q.written), "Not in the cited sources");
  if (s.kind === "fact")
    flag("name_untraced", namesIn(s.text).filter((n) => !named(n, [...backing.map((r) => r.text), ...ctx.names])).map((n) => n.name),
      "Not in the cited sources or the names of the grant, the funder and the applicant");
  if (s.kind === "framing") {
    flag("number_untraced", [...found.map((q) => q.written), ...(rest.match(/\$|\bdollars?\b|\bUSD\b|\bcents?\b/gi) ?? []), ...(rest.match(WEEKDAY) ?? [])],
      "A framing sentence holds no number, date or amount");
    flag("name_untraced", namesIn(s.text).filter((n) => !named(n, ctx.names)).map((n) => n.name),
      "A framing sentence names only the grant, the funder or the applicant");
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
  const dropped: { sentenceId: number; rule: Flag["rule"] }[] = [];
  const flags: Flag[] = [];
  const paragraphs = body.paragraphs.map((p) => ({
    sentences: p.sentences.filter((s) => {
      const failed = problems(s, byKey, lineAmounts, ctx);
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
