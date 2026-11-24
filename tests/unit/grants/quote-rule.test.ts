// Phase 3 Task 28b (rulings T19-c, T22 M-3, T20 M-11): one quote rule. Every TypeScript matcher answers the shared case table
// (tests/fixtures/grants/quote-cases.json) as private.grant_quote_at does in grants_p3_quote_rule.test.sql, whose inline copy must equal the
// JSON: verifyQuotes (research items, offset included), checkQuotes (Phase 1 facts, which store a page and no offset) and quoteSection (a
// quote a person pastes). Pure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkQuotes } from "@/lib/grants/extract/quote-check";
import { CARDINALS, NUMBER_WORDS, numberWordsOf } from "@/lib/grants/research/claims";
import { QUANTIFIERS, SCALES } from "@/lib/grants/research/quote-rule";
import { quoteSection } from "@/lib/grants/research/rule-quote";
import { verifyQuotes } from "@/lib/grants/research/verify-quotes";

type Case = { name: string; text: string; quote: string; found: boolean; offset: number | null; claim?: string; claim_holds?: boolean };
const { cases } = JSON.parse(readFileSync("tests/fixtures/grants/quote-cases.json", "utf8")) as { cases: Case[] };
const ANY = { minChars: 1, minWords: 1, maxQuoteWords: null }; // the rule alone: the length limits are each caller's own

describe("the shared case table", () => {
  it("holds at least 25 cases, found and not, twenty-five of them with a claim", () => {
    expect(cases.length).toBeGreaterThanOrEqual(25);
    expect(cases.filter((c) => c.found).length).toBeGreaterThan(0);
    expect(cases.filter((c) => !c.found).length).toBeGreaterThan(0);
    expect(cases.filter((c) => c.claim !== undefined).length).toBe(25);
    for (const c of cases) expect(c.found ? Number.isInteger(c.offset) : c.offset === null).toBe(true);
  });

  it("is the copy the pgTAP file carries (node supabase/tests/grants_p3_quote_rule.cases.mjs writes it)", () => {
    const sql = readFileSync("supabase/tests/grants_p3_quote_rule.test.sql", "utf8");
    expect(JSON.parse(sql.match(/\$quote_cases\$([\s\S]*?)\$quote_cases\$/)?.[1] ?? "null")).toEqual(cases);
  });

  it("the newest migration's number words are quote-rule.ts's, in order", () => {
    const sql = readFileSync("supabase/migrations/20261124100114_grants_quote_rule_fix.sql", "utf8");
    const words = sql.match(/-- NUMBER_WORDS, then CARDINALS \(quote-rule\.ts\)[\s\S]*?'([a-z|]+)'/)?.[1]?.split("|");
    expect(words).toEqual([...NUMBER_WORDS, ...CARDINALS]);
  });

  it("the newest run migration's quantifiers and scale words are quote-rule.ts's (fix rounds 2 and 3)", () => {
    const sql = readFileSync("supabase/migrations/20261124100116_grants_number_run_edges.sql", "utf8");
    const quantifiers = sql.match(/x <> all \(array\[([^\]]+)\]\)/)?.[1]?.split(",").map((w) => w.trim().replace(/^'|'$/g, ""));
    expect(quantifiers).toEqual([...QUANTIFIERS]);
    expect(sql.match(/-- SCALES \(quote-rule\.ts\)[\s\S]*?'([a-z|]+)'::text/)?.[1]?.split("|")).toEqual([...SCALES]);
  });
});

// Fix round 1 (ruling T28b-a I-1): a hyphenated number word is one token, so "five" is not read out of "twenty-five"
describe("numberWordsOf", () => {
  it("reads a hyphenated run of number words as one token, lower-cased", () => {
    expect(numberWordsOf("Up to twenty-five pages")).toEqual(["twenty-five"]);
    expect(numberWordsOf("Thirty-Two firms and one-third of the budget")).toEqual(["thirty-two", "one-third"]);
    expect(numberWordsOf("a ten-page limit, five hundred words")).toEqual(["ten", "five hundred"]); // fix round 2: one run, one number
    expect(numberWordsOf("often fifteen")).toEqual(["fifteen"]);
  });

  // fix round 2 (ruling T28b-b): a run of number words is one number, compared as written
  it("reads a run of number words as one token: spaces, a leading a, and an and after a scale word", () => {
    expect(numberWordsOf("up to five hundred pages")).toEqual(["five hundred"]);
    expect(numberWordsOf("Two Thousand Three Hundred dollars")).toEqual(["two thousand three hundred"]);
    expect(numberWordsOf("A hundred pages, or a dozen letters")).toEqual(["a hundred", "a dozen"]);
    expect(numberWordsOf("one hundred and fifty firms, twenty-five thousand dollars")).toEqual(["one hundred and fifty", "twenty-five thousand"]);
    expect(numberWordsOf("the hundred firms")).toEqual(["hundred"]);
  });
  it("joins no quantifier into a run, and an and only after a scale word", () => {
    expect(numberWordsOf("at most five pages")).toEqual(["most", "five"]);
    expect(numberWordsOf("a few firms, half of them")).toEqual(["few", "half"]);
    expect(numberWordsOf("between one and five letters")).toEqual(["one", "five"]);
    expect(numberWordsOf("data hundred")).toEqual(["hundred"]); // "a" only as a word of its own
  });
});

describe.each(cases)("$name", (c) => {
  it("verifyQuotes keeps it at its offset when found, and drops it otherwise", () => {
    const out = verifyQuotes([{ text: "A claim.", quote: c.quote }], { text: c.text, char_start: 0, pageStarts: [0] }, ANY);
    expect(out.kept.map((k) => k.char_start)).toEqual(c.found ? [c.offset] : []);
  });

  it("checkQuotes (Phase 1) keeps it only when found", () => {
    const out = checkQuotes([{ field_key: null, claim: "A claim.", value: null, quote: c.quote, confidence: 1 }], [{ page: 1, text: c.text }]);
    expect(out.kept.length).toBe(c.found ? 1 : 0);
  });

  it("quoteSection picks its section only when found", () => {
    expect(quoteSection([{ id: 7, text: c.text }], c.quote)).toBe(c.found ? 7 : null);
  });
});

// Phase 1 checks a fact's typed value against its quote (literalIn), not its claim's words, so only verifyQuotes reads claim_holds in TypeScript
it.each(cases.filter((c) => c.claim !== undefined))("$name: verifyQuotes keeps the claim only when its numbers and number words are in the quote", (c) => {
  const out = verifyQuotes([{ text: c.claim!, quote: c.quote }], { text: c.text, char_start: 0, pageStarts: [0] }, ANY);
  expect(out.kept.length).toBe(c.claim_holds ? 1 : 0);
});

describe("checkQuotes takes its page from the whole-word hit", () => {
  it("a quote inside a word on page 1 and whole on page 2 is on page 2", () => {
    const pages = [
      { page: 1, text: "Ineligible applicants include for-profit firms." },
      { page: 2, text: "Eligible applicants include for-profit firms that are small." },
    ];
    const out = checkQuotes([{ field_key: null, claim: "For-profit firms may apply.", value: null, quote: "eligible applicants include for-profit firms", confidence: 1 }], pages);
    expect(out.kept.map((k) => k.page)).toEqual([2]);
  });
});

