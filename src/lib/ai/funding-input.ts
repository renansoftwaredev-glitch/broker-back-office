// Ruling EN970 (F2-P): what a funding client's AI input never holds: an SSN, an ITIN, an EIN, a date of birth, a bank account or routing
// number, or a line of a bank statement. runAiStep, runAiStructured, streamReceptionist and receptionistSystem pass every input through it
// when the caller says the client is on funding. First the text folded (the transcripts' foldNumbers for every client; then, for funding
// only, every dash between digits joined with its spaces, a dot only with spaces on both sides, and runs of spaces or tabs between digits made
// one), then the transcripts' mask (F's stripSensitive for card numbers, SSNs and ITINs, then any run of 8 or more digits or number words: an
// EIN, an account or a routing number), then what that misses: a number after an account, routing, tax, social or last-four label, a birth
// date (after a birth label, or any full date in a year someone of working age was born in), and each line that reads as a bank statement
// (its summary, a transaction, or two or more dated amounts on one line, as a pasted statement in a thread). Pure.
// shortcut: dates and statement lines are matched by shape and words in English; a birth date or a statement line written another way gets
// through. Widen the patterns if one is seen.
import { foldNumbers, mask } from "@/lib/calls/transcript-text";

const REMOVED = "[removed]";
// fix round 2 (re-review R2, m1): funding only: so the digit runs below see a number whole however it was spaced
const fundingFold = (text: string) =>
  foldNumbers(text)
    .replace(/(\d)[ \t]*-[ \t]*(?=\d)/g, "$1-")
    .replace(/(\d)[ \t]+\.[ \t]+(?=\d)/g, "$1.")
    .replace(/(\d)[ \t]{2,}(?=\d)/g, "$1 ");
// fix round 1 (review I1, M1), round 2 (m1, m3): the labels, what may come after one ("is", "are", "ends in", "ending with", ":"), and digit
// groups split by spaces, dashes, slashes, underscores, commas, dots or middle dots
const LABELLED_NUMBER = new RegExp(
  "\\b((?:account|acct|a/c|routing|aba|ein|tin|tax ?id|itin|ssn|ss#|social(?: security)?|soc\\.? ?sec\\.?|checking|savings)" +
    "(?:\\s*(?:number|num|no\\.?|#))?\\s*(?:(?:is|are|was|ends?(?: in)?|ending(?: in| with)?)\\s*:?\\s*|:\\s*|#\\s*)?)\\d[\\d \\t/_,.\\u00B7-]*\\d",
  "gi",
);
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
// review M1: day-Mon-year too ("15-Mar-1980")
const DATE =
  `(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+\\d{2,4}|\\d{1,2}[-\\s]${MONTH}[-\\s,]+\\d{2,4})`;
// review M1, re-review m2: a date within about 40 characters after a birth label (bday, b-day, birth, D/O/B too), and after a label also
// bare digits (031580), a date split by spaces (3 15 80) and a month and year (March 1980)
const BIRTH_LABEL = "(?:dob|d\\.?o\\.?b\\.?|d/o/b|date of birth|birth ?date|birthday|b-?day|birth|born(?: on)?)";
const LABELLED_DATE = new RegExp(
  `\\b(${BIRTH_LABEL}\\b[^\\d\\n]{0,40}?)(?:${DATE}|\\d{6,8}\\b|\\d{1,2}\\s+\\d{1,2}\\s+\\d{2,4}\\b|${MONTH},?\\s+\\d{4}\\b)`,
  "gi",
);
const ANY_DATE = new RegExp(`\\b${DATE}(?!\\d)`, "gi");
// re-review m4: no overdraft fee here (it counts only with an amount, below)
const STATEMENT_LINE =
  /^.*\b(?:(?:beginning|ending|opening|closing|available|ledger|average daily|daily) balance|statement period|account summary|deposits and (?:other )?credits|withdrawals and (?:other )?debits|checks paid)\b.*$/gim;
// fix round 1 (review I2), round 2 (re-review R1, m4): a transaction line: a short date first (after a thread's "Contact:" or "Team:"; m/d,
// m-d or a month and day) with a cents amount; debit card, check #, total deposits or withdrawals, ending balance; or POS, ACH, a wire, NSF,
// an overdraft, a deposit or a withdrawal with an amount on the line
const AMOUNT = "(?:\\$\\s?\\d|\\d[\\d,]*\\.\\d{2}\\b)";
const CENTS = /\d[\d,]*\.\d{2}\b/g;
const SHORT_DATE = new RegExp(`\\b(?:\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|${MONTH}\\s+\\d{1,2})\\b`, "gi");
const DATED_LINE = new RegExp(`^(?:(?:contact|team):\\s*)?\\W*(?:\\d{1,2}[/-]\\d{1,2}\\b|${MONTH}\\s+\\d{1,2}\\b).*\\d[\\d,]*\\.\\d{2}\\b.*$`, "gim");
const TRANSACTION_LINE = new RegExp(
  `^(?:.*(?:\\b(?:debit card|total (?:deposits|withdrawals)|ending balance)\\b|\\bcheck ?#)|(?=.*${AMOUNT}).*\\b(?:pos|ach|wires?|nsf|overdrafts?|deposits?|withdrawals?)\\b).*$`,
  "gim",
);

// re-review R1: how many "short date, then a cents amount before the next date" rows a line holds (a statement pasted into a message is
// one thread line). One pass over the dates and the amounts, so a long line costs no backtracking.
function datedAmounts(line: string): number {
  const dates = [...line.matchAll(SHORT_DATE)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const cents = [...line.matchAll(CENTS)].map((m) => m.index);
  let rows = 0;
  let c = 0;
  for (let i = 0; i < dates.length; i++) {
    while (c < cents.length && cents[c]! < dates[i]!.end) c++;
    if (c < cents.length && cents[c]! < (dates[i + 1]?.start ?? Infinity)) rows++;
  }
  return rows;
}

// a full date in a year of birth: 1900 to 15 years ago
const birthYear = (date: string, now = new Date().getUTCFullYear()) => (date.match(/\d{4}/g) ?? []).some((y) => Number(y) >= 1900 && Number(y) <= now - 15);

export function fundingSafe(text: string): string {
  // re-review R1: the dated amounts are counted before the mask, whose digit runs can join an amount to the next row's date ("120.00 10-06")
  const rows = fundingFold(text)
    .split("\n")
    .map((line) => (datedAmounts(line) >= 2 ? REMOVED : line))
    .join("\n");
  return mask(rows)
    .replace(LABELLED_NUMBER, `$1${REMOVED}`)
    .replace(LABELLED_DATE, `$1${REMOVED}`)
    .replace(ANY_DATE, (date) => (birthYear(date) ? REMOVED : date))
    .replace(STATEMENT_LINE, REMOVED)
    .replace(DATED_LINE, REMOVED)
    .replace(TRANSACTION_LINE, REMOVED);
}

/** fundingSafe on every string of a JSON value (runAiStructured's input), the structure kept; re-review m6: a number is read as its text, and
 *  one that reads as sensitive ("123456789") becomes "[removed]". */
export function fundingSafeJson(value: unknown): unknown {
  if (typeof value === "string") return fundingSafe(value);
  if (typeof value === "number") return fundingSafe(String(value)) === String(value) ? value : REMOVED;
  if (Array.isArray(value)) return value.map(fundingSafeJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, fundingSafeJson(v)]));
  return value;
}
