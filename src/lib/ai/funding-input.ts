// Ruling EN970 (F2-P): what a funding client's AI input never holds: an SSN, an ITIN, an EIN, a date of birth, a bank account or routing
// number, or a line of a bank statement. runAiStep, runAiStructured and streamReceptionist pass every input through it when the caller says
// the client is on funding. First the transcripts' mask (the text folded: fullwidth digits, hidden characters, any dash, spaced dashes; then
// F's stripSensitive for card numbers, SSNs and ITINs, then any run of 8 or more digits or number words: an EIN, an account or a routing
// number), then what that misses: a number after an account, routing, tax or social label, a birth date (after a birth label, or any full
// date in a year someone of working age was born in), and each line that reads as a bank statement (its summary or a transaction). Pure.
// shortcut: dates and statement lines are matched by shape and words in English; a birth date or a statement line written another way gets
// through. Widen the patterns if one is seen.
import { mask } from "@/lib/calls/transcript-text";

const REMOVED = "[removed]";
// fix round 1 (review I1, M1): the social labels, and "ending", "ending in" and "is:" after a label
const LABELLED_NUMBER =
  /\b((?:account|acct|a\/c|routing|aba|ein|tin|tax ?id|itin|ssn|ss#|social(?: security)?)(?:\s*(?:number|num|no\.?|#))?\s*(?:(?:is|ending(?: in)?)\s*:?\s*|:\s*|#\s*)?)\d[\d -]*\d/gi;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
// review M1: day-Mon-year too ("15-Mar-1980")
const DATE =
  `(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+\\d{2,4}|\\d{1,2}[-\\s]${MONTH}[-\\s,]+\\d{2,4})`;
// review M1: a date within a few words after the label ("born in Tampa on 3/15/80"), so a short year counts there too
const LABELLED_DATE = new RegExp(`\\b((?:dob|d\\.o\\.b\\.?|date of birth|birth ?date|birthday|born(?: on)?)\\b[^\\d\\n]{0,24}?)${DATE}`, "gi");
const ANY_DATE = new RegExp(`\\b${DATE}(?!\\d)`, "gi");
const STATEMENT_LINE =
  /^.*\b(?:(?:beginning|ending|opening|closing|available|ledger|average daily|daily) balance|statement period|account summary|deposits and (?:other )?credits|withdrawals and (?:other )?debits|checks paid|overdraft fees?)\b.*$/gim;
// fix round 1 (review I2): a transaction line: a short date first (after a thread's "Contact:" or "Team:") with a cents amount, or a
// transaction word (a deposit or a withdrawal only with an amount)
const AMOUNT = "(?:\\$\\s?\\d|\\d[\\d,]*\\.\\d{2}\\b)";
const DATED_LINE = /^(?:(?:contact|team):\s*)?\W*\d{1,2}[/-]\d{1,2}\b.*\d[\d,]*\.\d{2}\b.*$/gim;
const TRANSACTION_LINE = new RegExp(
  `^.*(?:\\b(?:pos|ach|debit card|nsf|overdraft|wire|total (?:deposits|withdrawals)|ending balance)\\b|\\bcheck ?#|\\b(?:deposit|withdrawal)s?\\b.*${AMOUNT}).*$`,
  "gim",
);

// a full date in a year of birth: 1900 to 15 years ago
const birthYear = (date: string, now = new Date().getUTCFullYear()) => (date.match(/\d{4}/g) ?? []).some((y) => Number(y) >= 1900 && Number(y) <= now - 15);

export function fundingSafe(text: string): string {
  return mask(text)
    .replace(LABELLED_NUMBER, `$1${REMOVED}`)
    .replace(LABELLED_DATE, `$1${REMOVED}`)
    .replace(ANY_DATE, (date) => (birthYear(date) ? REMOVED : date))
    .replace(STATEMENT_LINE, REMOVED)
    .replace(DATED_LINE, REMOVED)
    .replace(TRANSACTION_LINE, REMOVED);
}

/** fundingSafe on every string of a JSON value (runAiStructured's input), the structure kept. */
export function fundingSafeJson(value: unknown): unknown {
  if (typeof value === "string") return fundingSafe(value);
  if (Array.isArray(value)) return value.map(fundingSafeJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, fundingSafeJson(v)]));
  return value;
}
