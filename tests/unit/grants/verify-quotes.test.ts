// Phase 3 Task 19 (spec §8): quote verification. Pure.
import { describe, expect, it } from "vitest";
import { citationHolds, verifyQuotes } from "@/lib/grants/research/verify-quotes";

const LIMITS = { minChars: 30, minWords: 4, maxQuoteWords: null };
const TEXT = "Intro words here. Awards are made for up to $50,000 per project and reviewers read each one. Applicants must be a small business located in Ohio. Later text.";
const section = (text = TEXT, char_start = 28_500, pageStarts: number[] = [0]) => ({ text, char_start, pageStarts });
const item = (quote: string, text = "Awards are small.") => ({ text, quote });

describe("verifyQuotes", () => {
  it("keeps an exact match and its offsets round-trip through citationHolds at char_start 28,500", () => {
    const quote = "Awards are made for up to $50,000 per project and reviewers";
    const s = section();
    const out = verifyQuotes([item(quote)], s, LIMITS);
    expect(out.kept).toHaveLength(1);
    const k = out.kept[0]!;
    expect(k.char_start).toBe(28_500 + TEXT.indexOf(quote));
    expect(k.char_end - k.char_start).toBe(quote.length);
    expect(k.occurrences).toBe(1);
    expect(citationHolds(s, k)).toBe(true);
    expect(citationHolds(s, { ...k, char_start: k.char_start + 1 })).toBe(false);
  });
  it("keeps a quote that differs only in case and whitespace", () => {
    const out = verifyQuotes([item("AWARDS ARE made   for up to $50,000\nper project and reviewers")], section(), LIMITS);
    expect(out.kept).toHaveLength(1);
  });
  it("reads a quote's curly quotes and an escaped less-than as the text writes them", () => {
    const s = section('The "Program" funds firms with fewer than 10 staff, and a score < 5 is refused outright.');
    const out = verifyQuotes([item("funds firms with fewer than 10 staff, and a score &lt; 5 is refused", "Firms under 10.")], s, LIMITS);
    expect(out.kept).toHaveLength(1);
    expect(verifyQuotes([item("funds firms with fewer than 10 staff, and a score \\u003c 5 is refused", "x")], s, LIMITS).kept).toHaveLength(1);
    expect(verifyQuotes([item("The “Program” funds firms with fewer than 10 staff", "x")], s, LIMITS).kept).toHaveLength(1);
  });
  it("keeps a quote that spans two pages with the first page", () => {
    const text = "Page one ends with these words and page two begins here with more words.";
    const second = text.indexOf("page two");
    const out = verifyQuotes([item("ends with these words and page two begins here")], section(text, 0, [0, second]), LIMITS);
    expect(out.kept[0]!.page).toBe(1);
    const late = verifyQuotes([item("page two begins here with more words")], section(text, 0, [0, second]), LIMITS);
    expect(late.kept[0]!.page).toBe(2);
  });
  it("drops a quote that exists only when two sections are joined", () => {
    const a = section("The funder supports rural water projects and");
    const b = section("sewer upgrades in small towns each year.");
    const quote = "supports rural water projects and sewer upgrades in small towns";
    expect(verifyQuotes([item(quote)], a, LIMITS).dropped_unsupported).toBe(1);
    expect(verifyQuotes([item(quote)], b, LIMITS).dropped_unsupported).toBe(1);
  });
  it("drops a claim of $500,000 whose quote says $50,000 (Review Focus 1)", () => {
    const out = verifyQuotes([item("Awards are made for up to $50,000 per project and reviewers", "Awards reach $500,000.")], section(), LIMITS);
    expect(out.kept).toHaveLength(0);
    expect(out.dropped_unsupported).toBe(1);
    expect(verifyQuotes([item("Awards are made for up to $50,000 per project and reviewers", "Awards reach $50,000.")], section(), LIMITS).kept).toHaveLength(1);
  });
  it("keeps a quote found twice with occurrences 2 and the first offset", () => {
    const s = section("Each applicant must register first. Padding. Each applicant must register first.", 100);
    const out = verifyQuotes([item("Each applicant must register first.")], s, LIMITS);
    expect(out.kept[0]!.occurrences).toBe(2);
    expect(out.kept[0]!.char_start).toBe(100);
  });
  it("finds a quote inside a window overlap at the same absolute offset in both windows", () => {
    const full = `${"filler ".repeat(10)}the overlap holds this exact sentence about match funds ${"tail ".repeat(40)}`;
    const cut = 60;
    const w1 = { text: full.slice(0, 250), char_start: 0, pageStarts: [0] };
    const w2 = { text: full.slice(cut), char_start: cut, pageStarts: [0] };
    const quote = "the overlap holds this exact sentence about match funds";
    const a = verifyQuotes([item(quote)], w1, LIMITS).kept[0]!;
    const b = verifyQuotes([item(quote)], w2, LIMITS).kept[0]!;
    expect(a.char_start).toBe(b.char_start);
    expect(a.char_end).toBe(b.char_end);
  });
  it("drops a quote under 30 characters or under 4 words", () => {
    expect(verifyQuotes([item("small business located in")], section(), LIMITS).dropped_unsupported).toBe(1); // 25 characters
    expect(verifyQuotes([item("Applicants must be a small business")], section(), { ...LIMITS, minWords: 7 }).dropped_unsupported).toBe(1);
    expect(verifyQuotes([item("Applicants must be a small business")], section(), { minChars: 10, minWords: 4, maxQuoteWords: null }).kept).toHaveLength(1);
    expect(verifyQuotes([item("Applicants must be")], section(), { minChars: 10, minWords: 4, maxQuoteWords: null }).dropped_unsupported).toBe(1);
  });
  it("withholds and counts an item whose quote holds an SSN", () => {
    const s = section("Send form 123-45-6789 with the application packet and keep a copy of it.");
    const out = verifyQuotes([item("Send form 123-45-6789 with the application packet")], s, LIMITS);
    expect(out).toMatchObject({ kept: [], withheld: 1, dropped_unsupported: 0 });
  });
  it("drops a 31-word quote when maxQuoteWords is 30, and keeps a 30-word one", () => {
    const words = Array.from({ length: 31 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`);
    const s = section(words.join(" "), 0);
    const limits = { minChars: 30, minWords: 4, maxQuoteWords: 30 };
    expect(verifyQuotes([item(words.join(" "))], s, limits).dropped_unsupported).toBe(1);
    expect(verifyQuotes([item(words.slice(0, 30).join(" "))], s, limits).kept).toHaveLength(1);
  });
});

describe("verifyQuotes fix round 1", () => {
  const LIM = { minChars: 10, minWords: 2, maxQuoteWords: null };
  it("drops a quote that starts or ends inside a word or number (I-1)", () => {
    expect(verifyQuotes([item("eligible applicants include for-profit firms", "x")], section("Ineligible applicants include for-profit firms and more."), LIM).kept).toHaveLength(0);
    expect(verifyQuotes([item("500 employees or fewer may apply", "Up to 500 employees.")], section("up to 1,500 employees or fewer may apply here"), LIM).kept).toHaveLength(0);
    expect(verifyQuotes([item("may not exceed a maximum of 5", "Limited to 5 pages.")], section("it may not exceed a maximum of 50 pages"), LIM).kept).toHaveLength(0);
    expect(verifyQuotes([item("eligible applicants include for-profit firms", "x")], section("Applicants: eligible applicants include for-profit firms."), LIM).kept).toHaveLength(1);
  });
  it("counts occurrences at boundaries only and finds a later boundary hit (I-1)", () => {
    const s = section("Ineligible applicants include firms. Then eligible applicants include firms. Also eligible applicants include firms.", 0);
    const out = verifyQuotes([item("eligible applicants include firms", "x")], s, LIM).kept[0]!;
    expect(out.occurrences).toBe(2);
    expect(out.char_start).toBe(s.text.indexOf("Then ") + 5);
  });
  it("keeps the document's own words as the quote (I-2)", () => {
    const s = section('The Program says "A Score < 5 is refused outright" in full.', 40);
    for (const q of ["a score &lt; 5 is refused outright", "a SCORE < 5 is refused outright"]) {
      const k = verifyQuotes([item(q, "x")], s, LIM).kept[0]!;
      expect(k.quote).toBe("A Score < 5 is refused outright");
      expect(k.quote.length).toBe(k.char_end - k.char_start);
    }
  });
  it("pins the exact limits (M-1)", () => {
    const lim = { minChars: 30, minWords: 4, maxQuoteWords: null };
    const keeps = (text: string, q: string) => verifyQuotes([item(q, "x")], section(text, 0), lim).kept.length;
    const q30 = "abcdefg hijklmn opqrst uvwxyza"; // 30 characters, 4 words
    expect(q30.length).toBe(30);
    expect(keeps(`${q30} tail`, q30)).toBe(1);
    const q29 = "abcdefg hijklmn opqrst uvwxyz"; // 29 characters, 4 words
    expect(q29.length).toBe(29);
    expect(keeps(`${q29} tail`, q29)).toBe(0);
    const q3 = "abcdefghijkl mnopqrstuvwx yzabcdefghij"; // long enough, 3 words
    expect(keeps(`${q3} tail`, q3)).toBe(0);
  });
  it("counts a spelled-out number word in the claim like a number, compared as written (ruling T19-b)", () => {
    const s = section("The project narrative may run to fifteen pages, and the budget justification to ten pages at most.", 0);
    const narrative = "The project narrative may run to fifteen pages";
    expect(verifyQuotes([item(narrative, "The narrative is limited to ten pages.")], s, LIMITS)).toMatchObject({ kept: [], dropped_unsupported: 1 });
    expect(verifyQuotes([item(narrative, "The narrative is limited to fifteen pages.")], s, LIMITS).kept).toHaveLength(1);
    const budget = "the budget justification to ten pages at most";
    expect(verifyQuotes([item(budget, "The budget justification is limited to ten pages.")], s, LIMITS).kept).toHaveLength(1);
    expect(verifyQuotes([item(budget, "The budget justification is limited to Ten pages.")], s, LIMITS).kept).toHaveLength(1);
    expect(verifyQuotes([item(budget, "The budget justification is limited to fifteen pages.")], s, LIMITS).dropped_unsupported).toBe(1);
    // nothing is converted: "10" in the claim is not "ten" in the quote
    expect(verifyQuotes([item(budget, "The budget justification is limited to 10 pages.")], s, LIMITS).dropped_unsupported).toBe(1);
    // a word inside a longer word is not a number word ("often" holds "ten")
    expect(verifyQuotes([item(budget, "Budget justifications are often short.")], s, LIMITS).kept).toHaveLength(1);
  });
  it("withholds an item holding an ID number in text only (M-1)", () => {
    const out = verifyQuotes([item("Awards are made for up to $50,000 per project and reviewers", "Send 123-45-6789 in.")], section(), LIMITS);
    expect(out).toMatchObject({ kept: [], withheld: 1, dropped_unsupported: 0 });
  });
});
