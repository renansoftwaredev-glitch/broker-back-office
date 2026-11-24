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
import { foldNumbers, mask, maskKeeping } from "@/lib/calls/transcript-text";

const REMOVED = "[removed]";
// fix round 2 (re-review R2, m1): funding only: so the digit runs below see a number whole however it was spaced
// (exported for the grant writer, ruling M-f: an edit's sentence is compared with the stored one through this fold only, never the strip)
export const fundingFold = (text: string): string =>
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
// Grant writer Phase 4 final merge fix round 1 (ruling M-e), round 2 (R-I1): grant work only: "NSF" on a line with an amount is the National
// Science Foundation, so it counts only as the bank's: a fee's words beside it ("NSF paid item fee", "Returned item NSF", "insufficient funds
// NSF"), or an amount under $1,000 beside it with no word or clause's end between ("NSF 35.00", "02/14 NSF $35", "35.00 NSF"), never a
// percentage, thousands or millions ("NSF $2.5 million"). Every other word of the rule above stays.
// shortcut: those shapes only; $1,000 or more with no fee's word beside NSF ("NSF 1,204.11") is kept. Widen it if a statement writes one so.
const GAP = "[ \\t/:()&*-]+";
const FEE = "(?:fees?|charges?|chgs?|checks?|cks?|items?)";
const STATE = "(?:paid|unpaid|return(?:ed)?|rtn|od|service|svc)";
const SHORT = "(?:insufficient|no[nt][ -]?sufficient|uncollected)";
const BESIDE = "(?![.,;]\\s)[^a-z$\\r\\n]{1,24}?";
const UNDER_1000 = "(?<!\\d|\\d\\.|\\d,(?=\\d{3}))\\d{1,3}\\.\\d{2}"; // with cents; never the end of a longer amount ("305,000.00")
const NOT_MORE = "(?!\\d| ?%|[\\d.]*(?:k|mm?|bn?|[ \\t-]?(?:thousand|million|billion))\\b)";
const BANK_NSF = [
  `nsf${GAP}(?:${STATE}${GAP})*(?:${FEE}|return(?:ed)?|${SHORT})`,
  `(?:returned|od|(?:return|rtn)(?=${GAP}${FEE})|(?:check|ck)[ \\t]+\\d+)${GAP}(?:(?:${FEE}|unpaid)${GAP})*nsf`,
  `${SHORT}[ \\t]+funds${GAP}nsf`,
  `nsf\\b(?:${GAP}${STATE})*${BESIDE}(?:\\$[ \\t(-]*\\d{1,3}(?!,\\d{3})|${UNDER_1000})${NOT_MORE}`,
  `${UNDER_1000}${NOT_MORE}${BESIDE}\\bnsf`,
].join("|");
// R-I2: an amount the mask took with the number after it ("Deposit $500 123456789") is an amount of its line still
const HIDDEN = "\\$\\s?\\[removed\\]";
const GRANT_TRANSACTION_LINE = new RegExp(TRANSACTION_LINE.source.replace(AMOUNT, () => `(?:${AMOUNT}|${HIDDEN})`).replace("|nsf|", () => `|${BANK_NSF}|`), "gim");
const GRANT_DATED_LINE = new RegExp(DATED_LINE.source.replace(CENTS.source, () => `(?:${CENTS.source}|${HIDDEN})`), "gim");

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

// a full date in a year of birth: 1900 to `age` years ago (15 for fundingSafe's backstop)
const birthYear = (date: string, age = 15, now = new Date().getUTCFullYear()) =>
  (date.match(/\d{4}/g) ?? []).some((y) => Number(y) >= 1900 && Number(y) <= now - age);

// Ruling FR-aw (merge review I-1), FR-5 fix round 1 (fr5-review.md F-1, F-4; ruling FR-az): the long digit runs the grant strip leaves as
// written: years alone (a range, a fiscal year, a year column), a full date with dashes or dots (ISO, or month first) and a range or column
// of them, an amount with cents or a whole one after "$", and an award number (a year, a dash and more digits) right after capitals and a dash
// ("CPO-2012-2003041") or after an award label ("Grant No. 2012-2003041"). None is kept within 24 characters after an ID, tax, account,
// loan or card word ("SSN-123-45-6789", "ACCT-2012-1234567"). Every other run (an unlabelled SSN, EIN or account number) is removed.
// Phase 4 final merge fix round 2 (R-I2): an amount and the number after it ("$500 123456789") are one run, so the run after "$" is kept only
// when it is one amount and no more: 8 to 11 digits, no 0 first (a routing number, a card). An amount and a year in one run go whole too.
// shortcut: shapes only; an award number of another shape ("FAIN 12345678", "5R01CA123456-03"), a day-first date and an amount with neither
// cents nor "$" are removed too (staff type them). Widen the shapes if one is needed.
const YEAR = "(?:19|20)\\d\\d";
const MD = "(?:0?[1-9]|1[0-2])[.-](?:0?[1-9]|[12]\\d|3[01])";
const DAY = `(?:${YEAR}[.-]${MD}|${MD}[.-]${YEAR})`;
const KEPT_RUN = new RegExp(`^(?:${YEAR}(?:[ .-]${YEAR})+|${DAY}(?:[ -]${DAY})*|\\d+\\.\\d\\d)$`);
const AMOUNT_RUN = /^[1-9]\d{7,10}$/;
// R-I2: a run that goes may hold a date's first number ("$500000 07/04/1969", "$27500000 14 July 1969"): the rest of the date goes with it
const RUN_TAIL = new RegExp(`(?<=\\$[ \\t]?\\[removed\\])(?:(?:/\\d+)+|(?:st|nd|rd|th)?[ \\t-]+(?:of[ \\t]+)?${MONTH}[ \\t,-]+\\d{2,4}\\b)`, "gi");
const AWARD_RUN = new RegExp(`^${YEAR}-\\d{3,}(?:-\\d+)*$`);
const AWARD_LABEL = /\b(?:award|grant|fain|agreement)(?:\s*(?:no\.?|number|#))?\s*:?\s*$/i;
const SENSITIVE = /\b(?:ssn|ss#|itin|tin|ein|tax ?id|acct|account|a\/c|aba|routing|iban|checking|savings|loan|card)(?![a-z])/i;
function keptRun(run: string, at: number, text: string): boolean {
  const before = text.slice(Math.max(0, at - 24), at);
  if (SENSITIVE.test(before)) return false;
  return KEPT_RUN.test(run) || (AMOUNT_RUN.test(run) && /\$[ \t]?$/.test(before)) || (AWARD_RUN.test(run) && (/[A-Z]{2,}-$/.test(before) || AWARD_LABEL.test(before)));
}
// FR-5 fix round 1 (F-2): with no full-date backstop in grant work, a birth label's date is found across a dotted leader (80 characters a
// line) and past an age in brackets ("Birth (age 55): 07/04/1969"), as a form's text reads; fix round 2 (ruling FR-bb): across up to two
// line breaks, so a blank line between them ("Date of birth:\n\n07/04/1969") or an age on its own line splits nothing
const GRANT_LABELLED_DATE = new RegExp(
  `\\b(${BIRTH_LABEL}\\b[^\\d\\n]{0,80}?(?:\\n[^\\d\\n]{0,80}?){0,2}(?:\\(\\s*age\\s*\\d{1,3}\\s*\\)[^\\d]{0,10})?)(?:${DATE}|\\d{6,8}\\b|\\d{1,2}\\s+\\d{1,2}\\s+\\d{2,4}\\b|${MONTH},?\\s+\\d{4}\\b)`,
  "gi",
);
// FR-5 fix round 1 (F-3, ruling FR-az): grant work only: a full date in an adult's year of birth (1900 to 18 years ago) within 60 characters
// after a person's role on its line, with no business event's word between them, is removed ("Owner: Jane Doe, 07/04/1969"); "Owner Jane
// Doe founded the bakery on 03/15/2004" stays. "Applicant" and "member" name the business as often as a person, so they are not roles.
// shortcut: English words only; an unworded founding date right after a role is removed too (fails closed: staff type it).
const ROLE = "(?:co-owner|owner|president|ceo|cfo|partner|principal|officer|director|guarantor|spouse|signer|signatory|shareholder)";
const EVENT =
  /\b(?:found|incorporat|establish|form|organi[sz]|regist|charter|since|effective|expir|issu|appoint|elect|hire|join|start|open|began|begin|file|dated|sign|award|renew|certif|licen|operat)/i;
const PERSON_DATE = new RegExp(`(\\b${ROLE}\\b)([^\\n]{0,60}?)\\b(${DATE})(?!\\d)`, "gi");
const personDates = (text: string) =>
  text.replace(PERSON_DATE, (whole: string, role: string, gap: string, date: string) => (!EVENT.test(gap) && birthYear(date, 18) ? `${role}${gap}${REMOVED}` : whole));

function strip(text: string, grant: boolean): string {
  // re-review R1: the dated amounts are counted before the mask, whose digit runs can join an amount to the next row's date ("120.00 10-06")
  const rows = fundingFold(text)
    .split("\n")
    .map((line) => (datedAmounts(line) >= 2 ? REMOVED : line))
    .join("\n");
  const labelled = (grant ? maskKeeping(rows, keptRun).replace(RUN_TAIL, "") : mask(rows))
    .replace(LABELLED_NUMBER, `$1${REMOVED}`)
    .replace(grant ? GRANT_LABELLED_DATE : LABELLED_DATE, `$1${REMOVED}`);
  // FR-aw: an unlabelled full date stays in grant work (a founding date, an expiry) unless it follows a person's role (F-3); a labelled
  // birth date went just above
  return (grant ? personDates(labelled) : labelled.replace(ANY_DATE, (date) => (birthYear(date) ? REMOVED : date)))
    .replace(STATEMENT_LINE, REMOVED)
    .replace(grant ? GRANT_DATED_LINE : DATED_LINE, REMOVED)
    .replace(grant ? GRANT_TRANSACTION_LINE : TRANSACTION_LINE, REMOVED);
}

export const fundingSafe = (text: string): string => strip(text, false);
/** Ruling FR-aw: fundingSafe for a funding client's grant documents and strategy briefs (step.ts GRANT_STRIP_KINDS), which are business
 *  records whose dates decide eligibility: unlabelled dates, years, award numbers and amounts stay; everything else fundingSafe removes goes. */
export const grantSafe = (text: string): string => strip(text, true);

/** `safe` (fundingSafe, or grantSafe) on every string of a JSON value (runAiStructured's input), the structure kept; re-review m6: a number
 *  is read as its text, and one that reads as sensitive ("123456789") becomes "[removed]". */
export function fundingSafeJson(value: unknown, safe: (text: string) => string = fundingSafe): unknown {
  if (typeof value === "string") return safe(value);
  if (typeof value === "number") return safe(String(value)) === String(value) ? value : REMOVED;
  if (Array.isArray(value)) return value.map((v) => fundingSafeJson(v, safe));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, fundingSafeJson(v, safe)]));
  return value;
}
