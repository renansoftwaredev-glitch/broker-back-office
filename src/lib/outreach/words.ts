// Task R6a-4 (Rulings EN419, EN424): the words outreach never uses (purpose `outreach` only: drafts, answers, subjects, slot values, the footer,
// the sending name, area names, and the prospect's business name and domain). Whole word, any case. The one TypeScript list; the SQL copy is
// private.ob_words() (migration outreach_checks), parity-tested.
// Task R6b-1 fix round 1 (Ruling EN444, review M12 and I2): an entry ending in "*" is a stem and matches every word it begins ("credit*":
// credits, credited, creditable); every match runs on `canon` text.
// Fix round 2 (Ruling EN446, review N-4 and N-5): fund*, income*, revenue* and "more money" join; the short stems are their exact words
// ("earn", "lend" and their forms), so a name such as "Earnest" or "Lendl" passes; separators inside a word ("cred-it") come out and digits
// standing for letters ("cr7dit", "l0ans") read as the letters before the match. A word split by spaces ("cre dit") is the Fact check's.
import { fold } from "@/lib/proposals/modules";

export const OB_WORDS_FL: readonly string[] = [
  "fund*", "loan*", "lend", "lends", "lender", "lenders", "lending", "credit*", "financ*", "income*", "profit*", "invest*", "ROI", "return on investment",
  "earn", "earns", "earned", "earning", "earnings", "revenue*", "make money", "more money", "business opportunit*", "passive income", "wealth",
];

// Look-alike letters NFKD keeps apart from the Latin ones: small capitals, dotless i and j, and the Greek and Cyrillic letters that read as
// Latin. Each maps to its plain letter (an upper-case one to upper case), so small-capital "funding", a dotless "i" and a Cyrillic "o" are
// matched as what they show.
// ponytail: a hand list, not Unicode's whole confusables table; a letter not here is still refused by the Rules check's look-alike rule.
const LOOK_ALIKES: Readonly<Record<string, string>> = {
  "\u{1D00}": "a", "\u{299}": "b", "\u{1D04}": "c", "\u{1D05}": "d", "\u{1D07}": "e", "\u{A730}": "f", "\u{262}": "g", "\u{29C}": "h", "\u{26A}": "i",
  "\u{1D0A}": "j", "\u{1D0B}": "k", "\u{29F}": "l", "\u{1D0D}": "m", "\u{274}": "n", "\u{1D0F}": "o", "\u{1D18}": "p", "\u{A7AF}": "q", "\u{280}": "r",
  "\u{A731}": "s", "\u{1D1B}": "t", "\u{1D1C}": "u", "\u{1D20}": "v", "\u{1D21}": "w", "\u{28F}": "y", "\u{1D22}": "z",
  "\u{131}": "i", "\u{237}": "j", "\u{251}": "a", "\u{261}": "g",
  // Cyrillic
  "\u{430}": "a", "\u{432}": "b", "\u{435}": "e", "\u{43A}": "k", "\u{43C}": "m", "\u{43D}": "h", "\u{43E}": "o", "\u{440}": "p", "\u{441}": "c", "\u{442}": "t",
  "\u{443}": "y", "\u{445}": "x", "\u{455}": "s", "\u{456}": "i", "\u{458}": "j", "\u{501}": "d", "\u{51B}": "q", "\u{51D}": "w",
  // Greek
  "\u{3B1}": "a", "\u{3B2}": "b", "\u{3B5}": "e", "\u{3B9}": "i", "\u{3BA}": "k", "\u{3BD}": "v", "\u{3BF}": "o", "\u{3C1}": "p", "\u{3C4}": "t", "\u{3C5}": "u",
  "\u{3C7}": "x", "\u{3C9}": "w",
};
const LOOK_ALIKE = new RegExp(`[${[...new Set(Object.keys(LOOK_ALIKES).flatMap((c) => [c, c.toUpperCase()]))].join("")}]`, "gu");
const MARKS = /\p{M}/gu;

/**
 * The text every outreach check reads (review I2): folded as contentCheck folds (NFKC, hidden characters out, dashes), then NFKD with the
 * combining marks taken off ("crédit" is "credit"), look-alike letters mapped, and lower case. `cased` keeps the case, for the name rule.
 */
export function canon(text: string, cased = false): string {
  const plain = fold(text).normalize("NFKD").replace(MARKS, "");
  const mapped = plain.replace(LOOK_ALIKE, (c) => {
    const lower = c.toLowerCase();
    const latin = LOOK_ALIKES[lower] ?? LOOK_ALIKES[c] ?? c;
    return c === lower ? latin : latin.toUpperCase();
  });
  return cased ? mapped : mapped.toLowerCase();
}

// Longest first, so "passive income" is reported as itself rather than as "income". A phrase's words may be split by any non-letters
// ("return-on-investment"); a letter right before is another word ("refunds", "learn"), and so is a letter right after unless the entry is a
// stem; a digit is not a letter ("Loans4Less", review m6). The SQL copy must be read the same way.
const PATTERNS = [...OB_WORDS_FL]
  .sort((a, b) => b.length - a.length)
  .map((word) => {
    const body = word.replace("*", "").toLowerCase().split(" ").join("\\P{L}+");
    return { word, re: new RegExp(`(?<!\\p{L})${body}${word.endsWith("*") ? "" : "(?!\\p{L})"}`, "u") };
  });

// review N-4: "-", "'", "/", "." and "_" between two letters or digits, and the digits that stand for letters (7 is tried as "t" and as "e")
const SEPARATORS = /(?<=[\p{L}\p{N}])[-'\u{2019}/._](?=[\p{L}\p{N}])/gu;
const DIGIT_LETTERS: Readonly<Record<string, string>> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" };
const asLetters = (text: string, seven: string) =>
  text.replace(/[\p{L}\p{N}]+/gu, (token) => (/\p{L}/u.test(token) ? token.replace(/[013457]/g, (d) => (d === "7" ? seven : DIGIT_LETTERS[d]!)) : token));

/** The ways the text is read: as written (canon), with in-word separators out, and with digits inside words read as letters. */
function readings(text: string): string[] {
  const folded = canon(text);
  const joined = folded.replace(SEPARATORS, "");
  return [...new Set([folded, joined, asLetters(joined, "t"), asLetters(joined, "e")])];
}

/** The listed entry the text holds ("credit*" for "credits", "cred-it" or "cr7dit"), or null. */
export function bannedWordIn(text: string): string | null {
  const read = readings(text);
  return PATTERNS.find((p) => read.some((r) => p.re.test(r)))?.word ?? null;
}

/** EN424: a business whose name or website domain (split on its punctuation) holds a listed word is not emailed. */
export function restrictedLead(lead: { name: string; domain: string | null }): { skip: "restricted_word"; word: string } | null {
  const word = bannedWordIn(lead.name) ?? (lead.domain ? bannedWordIn(lead.domain) : null);
  return word ? { skip: "restricted_word", word } : null;
}
