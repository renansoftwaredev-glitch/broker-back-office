// Task R6a-4 (EN419, EN424): the words outreach never uses, folded, whole word, any case; a business whose name or domain holds one is not
// emailed.
import { expect, test } from "vitest";
import { bannedWordIn, OB_WORDS_FL, restrictedLead } from "@/lib/outreach/words";

// One fixture per word (the plan's list, in its order): a sentence that must be refused for that word.
const FIXTURES: Record<string, string> = {
  funding: "Fast FUNDING for contractors",
  fund: "Grow your fund.",
  funds: "Funds in a day",
  loan: "A loan for your van",
  loans: "Loans, quickly",
  lending: "Lending made simple",
  lender: "Talk to a lender",
  credit: "Build credit now",
  financing: "Financing available",
  finance: "We finance repairs",
  income: "More income every month",
  profit: "First Profit Plumbing",
  profits: "Raise profits",
  profitable: "A profitable season",
  invest: "Invest in your shop",
  investment: "A smart investment",
  investing: "Investing in tools",
  investor: "Meet an investor",
  ROI: "See the roi fast",
  "return on investment": "A Return  on Investment story",
  earn: "Earn more this year",
  earnings: "Your earnings, up",
  revenue: "More revenue from calls",
  "make money": "Make money while you sleep",
  "business opportunity": "A business opportunity for you",
  "passive income": "Passive-income ideas",
  wealth: "Build wealth",
};

test("OB_WORDS_FL is the plan's list, in order, and every word has a fixture", () => {
  expect(OB_WORDS_FL).toEqual(Object.keys(FIXTURES));
});

test.each(Object.entries(FIXTURES))("%s is refused in any case", (word, sentence) => {
  expect(bannedWordIn(sentence)).not.toBeNull();
  // the word alone, in capitals, reports that word (the longest listed entry wins: "passive income", not "income")
  expect(bannedWordIn(word.toUpperCase())).toBe(word);
});

test("the brief's cases", () => {
  expect(bannedWordIn("First Profit Plumbing")).toBe("profit");
  expect(bannedWordIn("Trifecta")).toBeNull();
});

test("whole words only: a listed word inside another word is not a hit", () => {
  for (const clean of ["Refunds on parts", "Fundamental repairs", "We learn every job", "Creditable work", "Profitless", "Reinvestment", "Earnhardt Air", "Groin"]) {
    expect(bannedWordIn(clean), clean).toBeNull();
  }
});

test("folded first: full-width letters and a hidden zero-width character are the same word", () => {
  expect(bannedWordIn("ｐｒｏｆｉｔ")).toBe("profit");
  expect(bannedWordIn("pro​fit share")).toBe("profit");
});

test("a business whose name or domain (split on punctuation) holds a listed word is skipped as restricted_word", () => {
  expect(restrictedLead({ name: "First Profit Plumbing", domain: "firstplumbing.example" })).toEqual({ skip: "restricted_word", word: "profit" });
  expect(restrictedLead({ name: "Harbor Air", domain: "harbor-air-financing.example" })).toEqual({ skip: "restricted_word", word: "financing" });
  expect(restrictedLead({ name: "Harbor Air", domain: "fast_loan.example" })).toEqual({ skip: "restricted_word", word: "loan" });
  // run together, the domain is one word: not a hit (whole words only)
  expect(restrictedLead({ name: "Harbor Air", domain: "harboraircredit.example" })).toBeNull();
  expect(restrictedLead({ name: "Harbor Air", domain: null })).toBeNull();
});

// review m6: a digit next to a listed word does not hide it ("Loans4Less", "Credit2Go"); letters still do ("refunds")
test("digits are not letters: a listed word beside a digit is still that word", () => {
  expect(bannedWordIn("Profit4U Plumbing")).toBe("profit");
  expect(bannedWordIn("Loans4Less")).toBe("loans");
  expect(bannedWordIn("Credit2Go Air")).toBe("credit");
  expect(bannedWordIn("Refunds4All")).toBeNull();
});
