// Ruling EN970 (F2-P): what a funding client's AI input never holds: an SSN, an ITIN, an EIN, a date of birth, a bank account or routing
// number, or a line of a bank statement. runAiStep passes every input value through it when the caller says the client is on funding.
// First the transcripts' mask (F's stripSensitive for card numbers, SSNs and ITINs, then any run of 8 or more digits or number words: an
// EIN, an account or a routing number), then what that misses: a number after an account, routing or tax label, a birth date (after a birth
// label, or any full date in a year someone of working age was born in), and each line that reads as a bank statement. Pure.
// shortcut: dates and statement lines are matched by shape and words in English; a birth date written another way gets through. Widen the
// patterns if one is seen.
import { mask } from "@/lib/calls/transcript-text";

const REMOVED = "[removed]";
const LABELLED_NUMBER = /\b((?:account|acct|a\/c|routing|aba|ein|tin|tax ?id|itin|ssn)(?:\s*(?:number|num|no\.?|#))?\s*(?:is\s*|:\s*|#\s*)?)\d[\d -]*\d/gi;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE = `(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+\\d{2,4})`;
const LABELLED_DATE = new RegExp(`\\b((?:dob|d\\.o\\.b\\.?|date of birth|birth ?date|birthday|born(?: on)?)\\s*(?:is\\s+|was\\s+|:\\s*|-\\s*)?)${DATE}`, "gi");
const ANY_DATE = new RegExp(`\\b${DATE}(?!\\d)`, "gi");
const STATEMENT_LINE =
  /^.*\b(?:(?:beginning|ending|opening|closing|available|ledger|average daily|daily) balance|statement period|account summary|deposits and (?:other )?credits|withdrawals and (?:other )?debits|checks paid|overdraft fees?)\b.*$/gim;

// a full date in a year of birth: 1900 to 15 years ago
const birthYear = (date: string, now = new Date().getUTCFullYear()) => (date.match(/\d{4}/g) ?? []).some((y) => Number(y) >= 1900 && Number(y) <= now - 15);

export function fundingSafe(text: string): string {
  return mask(text)
    .replace(LABELLED_NUMBER, `$1${REMOVED}`)
    .replace(LABELLED_DATE, `$1${REMOVED}`)
    .replace(ANY_DATE, (date) => (birthYear(date) ? REMOVED : date))
    .replace(STATEMENT_LINE, REMOVED);
}
