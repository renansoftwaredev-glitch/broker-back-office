// Grant writer Phase 4 Task 8 (spec §10.2, §10.3): the sentence check every Phase 4 save relies on. A model sentence that fails a rule is
// dropped and its first rule recorded, never relabelled (P3 §6.4); a staff sentence is kept and flagged once per rule it fails, and flags
// block approval (GR105). Rules 1, 2, 5, 6 and 7 are structural: private.grant_writer_body_valid (Task 9) runs them again in every writer.
// Rules 3 and 4 and the framing rule trace text and run here only, before every save, approval and export. Rule 3 reads numbers with the
// strict reader of numbers.ts (rulings T8-c, T8-e, T8-h): a number matches only a cite number of the same type, and in a fact sentence
// anything the reader leaves unread fails, except a unit word a cite writes too. The shared case table is
// tests/fixtures/grants/writer/check-cases.json. Pure.
import { quoteWithinLimit } from "@/lib/grants/knowledge/licence";
import { fold } from "@/lib/grants/research/split";
import type { Ref } from "../contract/refs";
import { gapOk } from "../plan/notes";
import type { SectionBody, Sentence } from "./body";
import { CALENDAR, citeNumbers, isNumberWord, leftovers, type Num, OPENERS, ORDINALS, readNumbers, sameNumber } from "./numbers";
import { bannedIn } from "./words";

export type Flag = {
  sentenceId: number;
  rule: "cite_missing" | "cite_unknown" | "basis_only_cited" | "number_untraced" | "name_untraced" | "banned_word" | "quote_too_long" | "link_only_quoted" | "gap_shape" | "source_changed";
  detail: string;
};
export type CheckContext = {
  mode: "model" | "staff";
  names: string[]; // namesOf(input): the grant's title, the funder's name, the applicant's legal name
  budgetLines: { id: number; amountCents: number | null }[]; // the proposal's current budget; a line with no amount yet is still a known cite
  budgetTotals: number[]; // cents
  maxQuoteWords: Record<string, number | null>; // by ref key; 0 for a link_only item (P3 §7.2), null for no limit
};

// a budget line cited gives its amount, and then a budget total counts too (spec §10.3 rule 3)
function traced(q: Num, cites: Num[][], amounts: number[], citesLine: boolean, totals: number[]): boolean {
  if (q.type === "unread") return false;
  if (cites.some((nums) => nums.some((c) => sameNumber(c, q)))) return true;
  return q.type === "amount" && q.qualifier === null && typeof q.value === "number" && (amounts.includes(q.value) || (citesLine && totals.includes(q.value)));
}

// Names (rule 4): runs of capitalised words with only spaces between them, a possessive ending its run. Months, weekdays and number words
// are not names, and neither is a first word from the list of common openers (ruling T8-c a). It reads the text left after the numbers,
// where only the digits of a name are left (COVID-19, Section 8 Housing, ruling T8-g item 1): those continue the name. The guided edits
// (edits.ts) read names with it too.
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const WEEKDAY = /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g;
export function namesIn(text: string): string[] {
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
    const capital = /^\p{Lu}/u.test(word) && !CALENDAR.test(word) && !isNumberWord(lower) && !(first && OPENERS.has(lower));
    const digits = run.length > 0 && /^\d+$/.test(word);
    if (run.length > 0 && (!(capital || digits) || !/^\s+$/.test(text.slice(end, m.index)))) close();
    if (capital || (digits && run.length > 0)) {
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

// Rulings WL1-e and WL1-g: a fact or plan sentence's full US state name traces to a cited source that gives the state's postal code as a
// state: in capitals right after a "State:" label (the label in any case), or in an address as a comma, the code and a ZIP (", KS 66044").
// One way only (a sentence's code never traces to a full name), never in the framing rule, from this one table of the 50 states and DC.
// shortcut: namesIn splits "District of Columbia" at "of", so for DC only the all-caps "DISTRICT OF COLUMBIA" reaches the table; widen
// namesIn when a kept-text review or a WL run shows a dropped sentence naming the District of Columbia in full.
export const US_STATES: ReadonlyMap<string, string> = new Map(("AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|" +
  "CT Connecticut|DE Delaware|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|" +
  "ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|" +
  "NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|" +
  "PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|" +
  "WV West Virginia|WI Wisconsin|WY Wyoming|DC District of Columbia").split("|").map((s) => [s.slice(0, 2), s.slice(3)]));
const STATE_CODE = new Map([...US_STATES].map(([code, name]) => [fold(name), code]));
/** The cited text gives this full state name's code as a state (ruling WL1-g). */
function givesState(text: string, name: string): boolean {
  const code = STATE_CODE.get(fold(name));
  return code !== undefined &&
    new RegExp(`(?<![\\p{L}\\p{N}])[Ss][Tt][Aa][Tt][Ee] *: *${code}(?![\\p{L}\\p{N}])|, *${code} +\\d{5}(?:-\\d{4})?(?![\\p{L}\\p{N}])`, "u").test(text);
}

const QUOTED = /"([^"]+)"|“([^”]+)”/g;
const FRAMING_WORDS = new RegExp(String.raw`\b(?:dollars?|USD|cents?|percent|quarters?|thirds?|halves|${ORDINALS})\b`, "gi");

// every rule the sentence fails, in rule order, one flag per rule
function problems(s: Sentence, byKey: Map<string, Ref>, citeNums: (r: Ref) => Num[], lineAmounts: Map<string, number | null>, ctx: CheckContext): Flag[] {
  const out: Flag[] = [];
  const flag = (rule: Flag["rule"], items: string[], words: string) => {
    if (items.length > 0) out.push({ sentenceId: s.id, rule, detail: `${words}: ${[...new Set(items)].join(", ")}.` });
  };
  const cited = s.cites.flatMap((c) => byKey.get(c) ?? []);
  const lines = s.cites.filter((c) => lineAmounts.has(c));
  const amounts = lines.flatMap((c) => lineAmounts.get(c) ?? []);
  // 1, 2
  flag("cite_unknown", s.cites.filter((c) => !byKey.has(c) && !lineAmounts.has(c)), "Not a source of this research or a line of the budget");
  flag("basis_only_cited", cited.filter((r) => r.usableFor === "basis_only" || r.usableFor === "document").map((r) => r.key),
    "A pattern, an analysis, missing evidence or a customer document cannot back a sentence");
  if (s.kind === "fact" && lines.length === 0 && !cited.some((r) => r.usableFor === "fact"))
    out.push({ sentenceId: s.id, rule: "cite_missing", detail: "A fact sentence needs a verified source or a budget line." });
  // 3, 4: a fact traces to fact sources, a plan also to plan sources; a framing sentence holds no number, date, amount or other name
  const backing = cited.filter((r) => r.usableFor === "fact" || (s.kind === "plan" && r.usableFor === "plan"));
  const { nums, rest, left } = readNumbers(s.text, ctx.names, false, backing.map((r) => r.text));
  const unitWord = (w: string) => /^\p{L}/u.test(w); // a leftover that is a word, not a numeral or a sign
  if (s.kind === "fact" || s.kind === "plan") {
    const sources = backing.map(citeNums);
    // ruling T8-d: a plan sentence's ordinals ("in its fourth year") may stand untraced; the client checks every plan sentence (§16.4).
    // Rulings T8-e, T8-g, T8-h: in a fact sentence a numeral or a currency or percent sign the reader did not read fails, and so does a
    // unit word it did not attach (dollars, percentage, pp), unless a cite writes the same word.
    const untraced = nums.filter((q) => !(s.kind === "plan" && q.type === "ordinal") && !traced(q, sources, amounts, lines.length > 0, ctx.budgetTotals)).map((q) => q.written);
    flag("number_untraced", [...untraced, ...(s.kind === "fact" ? leftovers(left).filter((w) => !unitWord(w) || !backing.some((r) => holds(r.text, w))) : [])],
      "Not in the cited sources as the same kind of number (count, amount, percentage, year or date), with the same qualifier");
    flag("name_untraced", namesIn(rest).filter((n) => ![...backing.map((r) => r.text), ...ctx.names].some((t) => holds(t, n)) && !backing.some((r) => givesState(r.text, n))),
      "Not in the cited sources or the names of the grant, the funder and the applicant");
  }
  if (s.kind === "framing") {
    flag("number_untraced", [...nums.map((q) => q.written), ...leftovers(left).filter((w) => !unitWord(w)), ...(left.match(FRAMING_WORDS) ?? []), ...(left.match(WEEKDAY) ?? [])],
      "A framing sentence holds no number, date or amount");
    flag("name_untraced", namesIn(rest).filter((n) => !ctx.names.some((t) => holds(t, n))), "A framing sentence names only the grant, the funder or the applicant");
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
  const read = new Map<string, Num[]>(); // each cite read once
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
