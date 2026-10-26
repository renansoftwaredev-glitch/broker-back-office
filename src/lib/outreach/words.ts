// Task R6a-4 (Rulings EN419, EN424): the words outreach never uses (purpose `outreach` only: drafts, answers, subjects, slot values, the footer,
// the sending name, area names, and the prospect's business name and domain). Folded as contentCheck folds (look-alike forms, hidden
// characters, case), whole word, any case. The one TypeScript list; R6b-1 adds the SQL copy, private.ob_words(), with a parity test.
import { normalise } from "@/lib/proposals/modules";

export const OB_WORDS_FL: readonly string[] = [
  "funding", "fund", "funds", "loan", "loans", "lending", "lender", "credit", "financing", "finance", "income", "profit", "profits", "profitable",
  "invest", "investment", "investing", "investor", "ROI", "return on investment", "earn", "earnings", "revenue", "make money",
  "business opportunity", "passive income", "wealth",
];

// Longest first, so "passive income" is reported as itself rather than as "income". A phrase's words may be split by any non-letters
// ("return-on-investment"); a letter right before or after is another word ("refunds", "learn"), a digit is not ("Loans4Less", review m6).
// R6b-1's SQL copy must read words the same way.
const PATTERNS = [...OB_WORDS_FL]
  .sort((a, b) => b.length - a.length)
  .map((word) => ({ word, re: new RegExp(`(?<!\\p{L})${word.toLowerCase().split(" ").join("\\P{L}+")}(?!\\p{L})`, "u") }));

/** The listed word or phrase the text holds, or null. */
export function bannedWordIn(text: string): string | null {
  const folded = normalise(text);
  return PATTERNS.find((p) => p.re.test(folded))?.word ?? null;
}

/** EN424: a business whose name or website domain (split on its punctuation) holds a listed word is not emailed. */
export function restrictedLead(lead: { name: string; domain: string | null }): { skip: "restricted_word"; word: string } | null {
  const word = bannedWordIn(lead.name) ?? (lead.domain ? bannedWordIn(lead.domain) : null);
  return word ? { skip: "restricted_word", word } : null;
}
