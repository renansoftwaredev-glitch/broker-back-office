// Task R6a-4 (EN419, EN424): the words outreach never uses, folded, whole word, any case; a business whose name or domain holds one is not
// emailed.
import { expect, test } from "vitest";
import { bannedWordIn, canon, OB_WORDS_FL, restrictedLead } from "@/lib/outreach/words";

// One fixture per entry (Ruling EN444 on review M12: stems end in "*" and match any word they begin): a sentence refused for that entry.
const FIXTURES: Record<string, string> = {
  funding: "Fast FUNDING for contractors",
  fund: "Grow your fund.",
  funds: "Funds in a day",
  "loan*": "Loans, quickly",
  "lend*": "Talk to our lenders",
  "credit*": "Build credit now",
  "financ*": "Financial help available",
  income: "More income every month",
  "profit*": "First Profitability Plumbing",
  "invest*": "Meet our investors",
  ROI: "See the roi fast",
  "return on investment": "A Return  on Investment story",
  "earn*": "Earned trust",
  revenue: "More revenue from calls",
  "make money": "Make money while you sleep",
  "business opportunit*": "Business opportunities for you",
  "passive income": "Passive-income ideas",
  wealth: "Build wealth",
};

test("OB_WORDS_FL is EN444's list, in order, and every entry has a fixture", () => {
  expect(OB_WORDS_FL).toEqual(Object.keys(FIXTURES));
});

test.each(Object.entries(FIXTURES))("%s is refused in any case", (word, sentence) => {
  expect(bannedWordIn(sentence)).toBe(word);
  // the entry alone, in capitals, reports that entry (the longest listed entry wins: "passive income", not "income")
  expect(bannedWordIn(word.replace("*", "").toUpperCase())).toBe(word);
});

// review M12: the inflections the first list missed
test.each([
  ["financial", "financ*"], ["financing", "financ*"], ["finance", "financ*"], ["lending", "lend*"], ["lender", "lend*"], ["loaned", "loan*"], ["credits", "credit*"],
  ["credited", "credit*"], ["investment", "invest*"], ["investing", "invest*"], ["profits", "profit*"], ["profitable", "profit*"], ["earnings", "earn*"],
  ["business opportunity", "business opportunit*"],
])("%s is %s", (word, entry) => expect(bannedWordIn(`About ${word} today`)).toBe(entry));

// review I2: matched on NFKD text with marks stripped, confusables mapped and case folded
test.each([
  ["cr\u{E9}dit", "credit*"], ["credi\u{307}t", "credit*"], ["\u{A730}\u{1D1C}\u{274}\u{1D05}\u{26A}\u{274}\u{262}", "funding"], ["\u{29F}\u{1D0F}\u{1D00}\u{274}", "loan*"],
  ["\u{131}ncome", "income"], ["\u{440}r\u{43E}fit", "profit*"], ["W\u{395}ALTH", "wealth"],
])("%s is read as %s", (text, entry) => expect(bannedWordIn(text)).toBe(entry));

test("canon: NFKD, marks stripped, confusables mapped, case folded", () => {
  expect(canon("Jos\u{E9} \u{1D21}\u{1D07} \u{131} \u{FF34}rifecta")).toBe("jose we i trifecta");
});

test("the brief's cases", () => {
  expect(bannedWordIn("First Profit Plumbing")).toBe("profit*");
  expect(bannedWordIn("Trifecta")).toBeNull();
});

test("whole words only: a listed word inside another word is not a hit", () => {
  // a stem matches only at a word's start: "reinvestment" and "learn" are not hits ("Creditable" and "Earnhardt" are, since EN444)
  for (const clean of ["Refunds on parts", "Fundamental repairs", "We learn every job", "Reinvestment", "Groin", "Unprofitable"]) {
    expect(bannedWordIn(clean), clean).toBeNull();
  }
});

test("folded first: full-width letters and a hidden zero-width character are the same word", () => {
  expect(bannedWordIn("\u{FF50}\u{FF52}\u{FF4F}\u{FF46}\u{FF49}\u{FF54}")).toBe("profit*");
  expect(bannedWordIn("pro\u{200B}fit share")).toBe("profit*");
});

test("a business whose name or domain (split on punctuation) holds a listed word is skipped as restricted_word", () => {
  expect(restrictedLead({ name: "First Profit Plumbing", domain: "firstplumbing.example" })).toEqual({ skip: "restricted_word", word: "profit*" });
  expect(restrictedLead({ name: "Harbor Air", domain: "harbor-air-financing.example" })).toEqual({ skip: "restricted_word", word: "financ*" });
  expect(restrictedLead({ name: "Harbor Air", domain: "fast_loan.example" })).toEqual({ skip: "restricted_word", word: "loan*" });
  // run together, the domain is one word: not a hit (whole words only)
  expect(restrictedLead({ name: "Harbor Air", domain: "harboraircredit.example" })).toBeNull();
  expect(restrictedLead({ name: "Harbor Air", domain: null })).toBeNull();
});

// review m6: a digit next to a listed word does not hide it ("Loans4Less", "Credit2Go"); letters still do ("refunds")
test("digits are not letters: a listed word beside a digit is still that word", () => {
  expect(bannedWordIn("Profit4U Plumbing")).toBe("profit*");
  expect(bannedWordIn("Loans4Less")).toBe("loan*");
  expect(bannedWordIn("Credit2Go Air")).toBe("credit*");
  expect(bannedWordIn("Refunds4All")).toBeNull();
});
