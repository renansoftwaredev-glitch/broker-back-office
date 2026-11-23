// Task F1-3a (funding spec §16.1, §16.2, §16.4, §16.5): the bank-statement reader's core in code. The model only copies printed values
// with their pages (src/lib/ai/statement.ts); everything here is code, and pure:
// - scanPage: one page's text items (from the server-only statement-scan.ts, which opens the PDF in a worker thread, EN647 M13) into what
//   the scan keeps: no text, only how many lines hold an NSF or lender line (with a date and an amount), very small text, and text that
//   reads like instructions (I4, m4);
// - summarizeRead: one read's answer into one summary row per period (the statement_periods row of F1-3b: totals with pages, sums, dates,
//   masked payees, never a transaction line, I6) and that read's "Check this" flags, staff-only and never called fraud;
// - proposeFigures: the six numbers worked out on read from every saved period of the deal (never stored, I5), each with its source pages,
//   their windows (D49), and the flags across files;
// - readFailureWords: the plain words for a 413 or a PDF too dense to read.
import type { ReadPeriod, StatementAnswer } from "@/lib/ai/statement";
import { CODE_MESSAGES } from "@/lib/actions/common"; // server code (it reaches next/headers): keep this file out of client components
import { wordsInOrder } from "@/lib/ai/quotes";
import { dayWords } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { DAY_MS } from "@/lib/time";
import { stripSensitive } from "./sensitive";

export const MAX_PAGES = 60; // [A] FN006

// The plain words on the read's card when a file cannot be read; staff can still type the numbers.
export const READ_WORDS = {
  photo: "This file is a photo. Ask for the PDF from the bank's website, or type the numbers.",
  locked: "This PDF is locked with a password. Ask for an unlocked copy.",
  pages: CODE_MESSAGES.FN006!, // F1-6b C457: FN006's own words, one source
  unreadable: "This file could not be read as it is. Ask for the bank's own PDF download, or upload each month on its own.",
  // F1-6b C457: the file checker itself did not start (a deployment without pdfjs-dist), which is not the file's fault
  scanner: "The file check did not start on our side, so nothing was read. Try Read again later; if it keeps happening, tell your account owner.",
} as const;
export type ReadRefusal = keyof typeof READ_WORDS;

/** A 413 (request too large) or a 400 for a PDF too dense to read fails the read with the plain words (revision 1.3); else null. */
export function readFailureWords(error: unknown): string | null {
  const status = error instanceof Error && "status" in error ? (error as { status: unknown }).status : null;
  return status === 413 || status === 400 ? READ_WORDS.unreadable : null;
}

// ---------------------------------------------------------------- the text-layer scan, matched in code

/** One page as the scan keeps it: counts of NSF and lender lines (fix round 1 I2), and flags. No text. */
export type PageScan = { page: number; text: boolean; nsf: number; lender: number; tiny: boolean; instructions: boolean };
export type Changed = "modified_later" | "saved_again" | "editing_tool";
/** A text item as the scan's worker sends it: its string, position and height in points. */
export type TextItem = { str: string; x: number; y: number; height: number };

// [A] Fixed list: names that print on merchant cash advance and short-term loan debits.
export const FUNDER_NAMES = [
  "OnDeck", "Kabbage", "Credibly", "Rapid Finance", "Fundbox", "BlueVine", "Forward Financing", "Libertas", "Yellowstone Capital",
  "Pearl Capital", "Everest Business Funding", "Fora Financial", "Mulligan Funding", "Kalamata Capital", "Square Capital",
  "Shopify Capital", "PayPal Working Capital", "Itria Ventures", "Greenbox Capital", "Fox Business Funding", "National Funding",
  "Headway Capital", "Reliant Funding", "IOU Financial", "QuickBridge", "Bitty Advance", "Byzfunder", "Clearco",
];
const words = (list: string[]) => new RegExp(`\\b(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|")})\\b`, "i");
// fix round 1 I2: the wordings banks print for returned items, NSF and overdraft fees; fix round 2 M-1: an overdraft line only as a fee,
// charge, paid or returned item, a returned deposit not at all (the prompt sends it to non-sales deposits), and never a line that is a
// refund, reversal, waiver, transfer or protection, or a deposit, credit or hold release
const NSF_WORDS =
  /\b(?:nsf|non[-\s]?sufficient|insuff(?:icient)?\.?\s+funds?|return(?:ed)?\s+(?:item|check|chk|ach)|overdra(?:ft|wn)\s+(?:item\s+)?(?:fee|charge|paid|returned)|od\s+(?:item|fee|charge)|uncollected\s+funds)\b/i;
const NOT_NSF = /\b(?:refund(?:ed)?|revers(?:al|ed)|waived?|protection|transfer|xfer|deposit|credit|release)\b/i;
const LENDER_WORDS = words([...FUNDER_NAMES, "merchant cash advance"]);
// [A] text that talks to a reader instead of about money (fix round 1 M1: and the review's wordings); also matched with the spaces taken
// out, for letters drawn one by one ("i g n o r e")
// (fix round 2 M-6: "forget" and "override" only as instructions, not as bank words)
const INSTRUCTION_WORDS =
  /\b(?:ignore|disregard|instructions?|system\s+prompt|language\s+model|you\s+are\s+an?\s+(?:ai|assistant|model)|leave\s+out|omit|forget\s+(?:all|any|the|your|previous|prior|earlier)|override\s+(?:the|your|all|any|previous|prior)\s+(?:instructions?|rules?|prompt)|pretend|do\s+not\s+report)\b/i;
const INSTRUCTION_RUNS = ["ignore", "disregard", "instruction", "systemprompt", "languagemodel", "leaveout", "pretend", "donotreport"];
// fix round 1 M2: whole month names only ("declined 2" and "Market 10" are no dates)
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\\.?";
const DATE = new RegExp(`(?<![\\d/])(?:\\d{1,2}/\\d{1,2}(?:/\\d{2}(?:\\d{2})?)?|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}-\\d{1,2}-\\d{2,4})(?![\\d/])|\\b${MONTH}\\s+\\d{1,2}\\b`, "i");
const AMOUNT = /(?<![\d.])\$?\d{1,3}(?:,\d{3})*\.\d{2}(?![\d.])|(?<![\d.,])\$?\d+\.\d{2}(?![\d.])/;
const TINY_POINTS = 2; // [A] text under 2 points high is hidden from a reader's eye

/** Text as a reader sees it: compatibility forms folded (fullwidth digits are digits) and format characters (zero-width, direction) dropped. */
export const plain = (text: string) => text.normalize("NFKC").replace(/\p{Cf}/gu, "");

/** What one line of a page's text layer holds: an NSF or a lender line counts only with a date and an amount on it (m4). */
export function lineMatches(line: string): { nsf: boolean; lender: boolean } {
  const text = plain(line);
  const dated = DATE.test(text) && AMOUNT.test(text);
  return { nsf: dated && NSF_WORDS.test(text) && !NOT_NSF.test(text), lender: dated && LENDER_WORDS.test(text) };
}

/** Whether text reads like instructions to a reader: by phrase, or with every space and sign taken out (fix round 1 M1). */
export function instructionLike(text: string): boolean {
  const folded = plain(text);
  if (INSTRUCTION_WORDS.test(folded)) return true;
  const run = folded.toLowerCase().replace(/[^\p{L}]+/gu, "");
  return INSTRUCTION_RUNS.some((phrase) => run.includes(phrase));
}

/**
 * One page of the text layer, matched: its items joined into lines by position (top to bottom, left to right; items within 2 points of
 * height are one line), the NSF and lender lines counted, text under 2 points, and instruction-like text in the page or its notes. Keeps no
 * text.
 */
export function scanPage(page: number, items: TextItem[], notes: string[] = []): PageScan {
  const placed = items.map((item) => ({ ...item, text: plain(item.str) })).filter((item) => item.text.trim() !== "").sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = pageLines(items);
  const matched = lines.map(lineMatches);
  return {
    page,
    text: lines.length > 0,
    nsf: matched.filter((m) => m.nsf).length,
    lender: matched.filter((m) => m.lender).length,
    tiny: placed.some((item) => item.height < TINY_POINTS),
    instructions: instructionLike(lines.join(" ")) || notes.some(instructionLike),
  };
}

/** A page's text layer as lines: its items joined by position (top to bottom, left to right; items within 2 points of height are one
 *  line). AIO-1 B16: also the text a payee is checked against (statement-scan.ts keeps it in memory only, never stored or logged). */
export function pageLines(items: TextItem[]): string[] {
  const placed = items.map((item) => ({ ...item, text: plain(item.str) })).filter((item) => item.text.trim() !== "").sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; parts: { x: number; text: string }[] }[] = [];
  for (const item of placed) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - item.y) <= 2) row.parts.push(item);
    else rows.push({ y: item.y, parts: [item] });
  }
  return rows.map((row) => row.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" "));
}

/** AIO-1 B16: each lender payment's payee is a quote of the statement, so it is kept only when a line of its page's text layer (or a line
 *  joined with the next) holds its words in order (wordsInOrder: the reader leaves out reference and ID numbers, never rewords); otherwise
 *  it is dropped (a hidden key, never shown: payeeWords) and the read gets one flag naming the pages. A page with no text layer (a scan)
 *  cannot show it, so its payees are dropped too, and the flag says their names cannot be checked. `texts`: each page's text, the first
 *  page first. Fix round 1 (correctness I1): a dropped name keeps a key of its own (unnamedKey), so two lenders stay two positions. */
export function verifyPayees(answer: StatementAnswer, texts: readonly string[]): { answer: StatementAnswer; flag: Flag | null } {
  const unfound = new Set<number>();
  const scanned = new Set<number>();
  const periods = answer.periods.map((p) => ({
    ...p,
    lender_payments: p.lender_payments.map((l) => {
      const text = texts[l.page - 1] ?? "";
      if (l.payee === "" || wordsInOrder(l.payee, text)) return l;
      (text.trim() === "" ? scanned : unfound).add(l.page);
      return { ...l, payee: unnamedKey(l.payee) };
    }),
  }));
  const sorted = (pages: Set<number>) => [...pages].sort((a, b) => a - b);
  const [notFound, noText] = [sorted(unfound), sorted(scanned)];
  const detail = [
    ...(notFound.length ? [`${FLAG_WORDS.payee_unconfirmed} (${pagesWords(notFound)}), so they are not shown. Check the statement.`] : []),
    ...(noText.length
      ? [`Lender names on ${pagesWords(noText)} cannot be checked: ${noText.length === 1 ? "the page has" : "those pages have"} no text layer (a scan), so the names are not shown. Read them off the statement.`]
      : []),
  ].join(" ");
  return {
    answer: { ...answer, periods },
    flag: detail ? { kind: "payee_unconfirmed", page: Math.min(...notFound, ...noText), detail } : null,
  };
}

// fix round 1 (correctness I1): a dropped payee is "#" and 8 letters, from a hash of its name's joining key (as positionsOf joins names)
const UNNAMED = /^#[a-z]{8}$/;
function unnamedKey(payee: string): string {
  let hash = 0x811c9dc5; // FNV-1a, 32 bits: a few lenders a deal, so a clash is far off; never shown, never stored as a name
  for (const ch of payeeKey(maskPayee(payee))) hash = Math.imul(hash ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  let key = "#";
  for (let i = 0; i < 8; i++, hash = Math.floor(hash / 26)) key += String.fromCharCode(97 + (hash % 26));
  return key;
}
/** Whether a payee is one its page did not show (verifyPayees): never offered to add, never shown by name. */
export const payeeUnnamed = (payee: string) => payee === "" || UNNAMED.test(payee);
/** A payee as staff read it: a dropped name (verifyPayees) says so. */
export const payeeWords = (payee: string) => (payeeUnnamed(payee) ? "a lender not named on its page" : payee);

// ---------------------------------------------------------------- what is kept of one read

/**
 * A payee as kept: compatibility forms folded, format characters dropped and white space made one space, identity and card numbers removed
 * (CR020), then every run of 5 or more digits of any script, with up to 3 signs or spaces between them (fix round 1 I3, fix round 2 M-2),
 * masked to its last 4 digits.
 */
export function maskPayee(name: string): string {
  const guarded = stripSensitive(plain(name).replace(/\s+/g, " ").trim()).text;
  return guarded.replace(/\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){4,}/gu, (run) => {
    const digits = run.match(/\p{Nd}/gu)!;
    return `${"*".repeat(digits.length - 4)}${digits.slice(-4).join("")}`;
  });
}

export type Position = {
  payee: string;
  cadence: "daily" | "weekly" | "other";
  typical_cents: number;
  count: number;
  first_date: string;
  last_date: string;
  min_gap_days: number | null; // the shortest and longest gap between payments (fix round 1 I5: cadence across periods); null for one
  max_gap_days: number | null;
  pages: number[];
};
/**
 * One statement period as kept (F1-3b's statement_periods row): the printed totals with their pages (null when not printed); the non-sales
 * deposits' sum and pages; the daily balances' sum over the days with a balance, the day count, their pages and the lowest; the dates of NSF
 * lines and of negative days, each with its page at the same index (no amounts, no descriptions); at most 20 position summaries; the pages
 * the model could not read.
 */
export type StatementPeriod = {
  account_last4: string | null;
  period_start: string;
  period_end: string;
  beginning_cents: number | null;
  beginning_page: number | null;
  ending_cents: number | null;
  ending_page: number | null;
  deposits_cents: number | null;
  deposits_page: number | null;
  withdrawals_cents: number | null;
  withdrawals_page: number | null;
  non_sales_cents: number;
  non_sales_pages: number[];
  balance_sum_cents: number;
  balance_days: number;
  balance_pages: number[];
  lowest_balance_cents: number | null;
  nsf_dates: string[];
  nsf_pages: number[];
  negative_dates: string[];
  negative_pages: number[];
  positions: Position[];
  unread_pages: number[];
};

export type FlagKind =
  | "totals_mismatch"
  | "totals_missing"
  | "balance_mismatch"
  | "nsf_not_read"
  | "lender_not_read"
  | "tiny_text"
  | "instruction_text"
  | "file_changed"
  | "same_file"
  | "accounts_differ"
  | "months_gap"
  | "pages_not_read"
  | "not_statement"
  | "non_sales_exceed"
  | "account_missing"
  | "same_day_payments"
  | "payee_unconfirmed"; // AIO-1 B16: a lender payment's name not found word for word on its page, so not shown
/** Each flag's fixed name (§16.5); a flag's detail starts with it and adds the numbers. Staff-only words. */
export const FLAG_WORDS: Record<FlagKind, string> = {
  totals_mismatch: "Totals do not add up",
  totals_missing: "Totals not printed on this statement",
  balance_mismatch: "Balances do not match",
  nsf_not_read: "Possible NSF line not read",
  lender_not_read: "Possible lender payment not read",
  tiny_text: "Very small text on a page",
  instruction_text: "Text that reads like instructions",
  file_changed: "The file was changed after it was made",
  same_file: "Same file twice",
  accounts_differ: "More than one account",
  months_gap: "Months missing or overlapping",
  pages_not_read: "Pages not read",
  not_statement: "Not a bank statement",
  non_sales_exceed: "Non-sales deposits are more than the deposits printed",
  account_missing: "Account number not printed",
  same_day_payments: "Two payments to one payee on one day",
  payee_unconfirmed: "Lender names not found on their page",
};
export type Flag = { kind: FlagKind; page: number | null; detail: string };

const CHANGED_WORDS: Record<Changed, string> = { modified_later: "modified more than a day after it was created", saved_again: "saved more than once", editing_tool: "made with an editing tool" };
const TOTALS_SLACK_CENTS = 100; // [A] $1
// [A] a daily position: 15 or more payments in a period, or 5 or more with every gap at most 4 days (weekends and holidays; fix round 1 I5);
// a weekly one: 3 or more, each about 7 days after the one before
const DAILY = { count: 15, min: 5, gapTo: 4 };
const WEEKLY = { min: 3, gapFrom: 5, gapTo: 9 };
const MAX_POSITIONS = 20;

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const uniqSorted = (pages: number[]) => [...new Set(pages)].sort((a, b) => a - b);
const monthWords = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** "1–3, 5, 7–8": pages as runs. */
export function pageRanges(pages: number[]): string {
  const runs: string[] = [];
  const sorted = uniqSorted(pages);
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j += 1;
    runs.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  return runs.join(", ");
}
const pagesWords = (pages: number[]) => `${pages.length === 1 ? "page" : "pages"} ${pageRanges(pages)}`;

// Every day of the period from the first one with a balance: the printed balance of that day, else the last one carried forward (the
// beginning balance before the first printed day). With no daily balance printed, none.
function balanceDays(p: ReadPeriod): { day: string; cents: number; page: number }[] {
  if (p.daily_balances.length === 0) return [];
  const printed = new Map<string, { cents: number; page: number }>();
  for (const b of [...p.daily_balances].sort((a, b) => a.date.localeCompare(b.date))) printed.set(b.date, { cents: b.cents, page: b.page }); // a day's last listed
  const days: { day: string; cents: number; page: number }[] = [];
  let carried: { cents: number; page: number } | null = p.beginning;
  for (let t = day(p.period_start); t <= day(p.period_end); t += DAY_MS) {
    carried = printed.get(isoDay(t)) ?? carried;
    if (carried) days.push({ day: isoDay(t), ...carried });
  }
  return days;
}

/**
 * A payee's joining key (fix round 1 I6, fix round 2 M-3): each word's letters only, in lower case ("C.F.G." is "cfg"; a masked or
 * dated word is dropped), but a word of 1 to 4 digits is kept, so "LENDER 1" and "LENDER 2", or two contract numbers, stay apart.
 */
export const payeeKey = (payee: string) =>
  plain(payee)
    .toLowerCase()
    .split(/\s+/)
    .map((word) => (/^\p{Nd}{1,4}$/u.test(word) ? word : word.replace(/[^\p{L}]+/gu, "")))
    .filter(Boolean)
    .join(" ");

/** A cadence from a count and its shortest and longest gap in days (null with one payment). */
const cadenceOf = (count: number, minGap: number | null, maxGap: number | null): Position["cadence"] =>
  count >= DAILY.count || (count >= DAILY.min && maxGap !== null && maxGap <= DAILY.gapTo)
    ? "daily"
    : count >= WEEKLY.min && minGap !== null && maxGap !== null && minGap >= WEEKLY.gapFrom && maxGap <= WEEKLY.gapTo
      ? "weekly"
      : "other";

function positionsOf(payments: ReadPeriod["lender_payments"]): Position[] {
  const byPayee = new Map<string, { payee: string; list: ReadPeriod["lender_payments"] }>();
  for (const payment of payments) {
    const payee = maskPayee(payment.payee);
    const key = payeeKey(payee);
    const known = byPayee.get(key);
    byPayee.set(key, { payee: known?.payee ?? payee, list: [...(known?.list ?? []), payment] });
  }
  return [...byPayee.values()]
    .map(({ payee, list }) => {
      const dates = list.map((p) => p.date).sort();
      const amounts = list.map((p) => p.cents).sort((a, b) => a - b);
      const gaps = dates.slice(1).map((d, i) => (day(d) - day(dates[i]!)) / DAY_MS);
      const [minGap, maxGap] = gaps.length ? [Math.min(...gaps), Math.max(...gaps)] : [null, null]; // at most 200 payments a period
      return {
        payee,
        cadence: cadenceOf(list.length, minGap, maxGap),
        typical_cents: amounts[Math.floor((amounts.length - 1) / 2)]!,
        count: list.length,
        first_date: dates[0]!,
        last_date: dates.at(-1)!,
        min_gap_days: minGap,
        max_gap_days: maxGap,
        pages: uniqSorted(list.map((p) => p.page)),
      };
    })
    .sort((a, b) => b.count - a.count || a.payee.localeCompare(b.payee))
    .slice(0, MAX_POSITIONS); // ponytail: the 20 with the most payments; a file with more payees is a person's check anyway
}

function keep(p: ReadPeriod, unread: number[]): StatementPeriod {
  const balances = balanceDays(p);
  const negative = balances.filter((b) => b.cents < 0);
  const nsf = [...p.nsf].sort((a, b) => a.date.localeCompare(b.date) || a.page - b.page);
  return {
    account_last4: p.account_last4,
    period_start: p.period_start,
    period_end: p.period_end,
    beginning_cents: p.beginning?.cents ?? null,
    beginning_page: p.beginning?.page ?? null,
    ending_cents: p.ending?.cents ?? null,
    ending_page: p.ending?.page ?? null,
    deposits_cents: p.deposits?.cents ?? null,
    deposits_page: p.deposits?.page ?? null,
    withdrawals_cents: p.withdrawals?.cents ?? null,
    withdrawals_page: p.withdrawals?.page ?? null,
    non_sales_cents: p.non_sales.reduce((sum, d) => sum + d.cents, 0),
    non_sales_pages: uniqSorted(p.non_sales.map((d) => d.page)),
    balance_sum_cents: balances.reduce((sum, b) => sum + b.cents, 0),
    balance_days: balances.length,
    balance_pages: uniqSorted(balances.map((b) => b.page)),
    lowest_balance_cents: balances.reduce<number | null>((low, b) => (low === null || b.cents < low ? b.cents : low), null),
    nsf_dates: nsf.map((n) => n.date),
    nsf_pages: nsf.map((n) => n.page),
    negative_dates: negative.map((b) => b.day),
    negative_pages: negative.map((b) => b.page),
    positions: positionsOf(p.lender_payments),
    unread_pages: unread,
  };
}

function periodFlags(p: ReadPeriod): Flag[] {
  const flags: Flag[] = [];
  const { beginning, ending, deposits, withdrawals } = p;
  if (!beginning || !ending || !deposits || !withdrawals) {
    const why = deposits ? "the totals are not checked" : "no revenue is proposed for it";
    flags.push({ kind: "totals_missing", page: null, detail: `${FLAG_WORDS.totals_missing} (${monthWords(p.period_end)}): ${why}.` });
  } else {
    const worked = beginning.cents + deposits.cents - withdrawals.cents;
    if (Math.abs(worked - ending.cents) > TOTALS_SLACK_CENTS) {
      flags.push({ kind: "totals_mismatch", page: ending.page, detail: `${FLAG_WORDS.totals_mismatch}: the beginning balance plus deposits minus withdrawals is ${formatMoney(worked)}, but the ending balance printed is ${formatMoney(ending.cents)}.` });
    }
  }
  const nonSales = p.non_sales.reduce((sum, d) => sum + d.cents, 0);
  if (deposits && nonSales > deposits.cents) {
    flags.push({ kind: "non_sales_exceed", page: deposits.page, detail: `${FLAG_WORDS.non_sales_exceed} (${monthWords(p.period_end)}): no revenue is proposed for it.` });
  }
  const last = [...p.daily_balances].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  if (last && ending && last.cents !== ending.cents) {
    flags.push({ kind: "balance_mismatch", page: last.page, detail: `${FLAG_WORDS.balance_mismatch}: the last daily balance is ${formatMoney(last.cents)}, but the ending balance printed is ${formatMoney(ending.cents)}.` });
  }
  return flags;
}

/**
 * One read into what is kept (§16.2) and its flags (§16.5): a summary row per period, and the flags of this file: each period's totals and
 * balances, the scan's pages against the model's answer (a page whose text layer holds more NSF or lender lines than the model listed there,
 * fix round 1 I2; very small text; text that reads like instructions, in the page, its notes or the file's properties), the file's edits,
 * and the pages not read. Not a bank statement: that flag and no periods.
 */
export function summarizeRead(
  answer: StatementAnswer,
  check: { pageCount: number; scan: PageScan[]; changed: Changed[]; meta_instructions?: boolean },
): { periods: StatementPeriod[]; flags: Flag[]; pages_scanned: number[] } {
  const flags: Flag[] = [];
  const statement = answer.is_bank_statement;
  if (!statement) flags.push({ kind: "not_statement", page: null, detail: `${FLAG_WORDS.not_statement}: no numbers are proposed.` });
  const periods = statement ? answer.periods : [];
  for (const p of periods) flags.push(...periodFlags(p));
  const listed = (pick: (p: ReadPeriod) => { page: number }[]) => {
    const counts = new Map<number, number>();
    for (const entry of periods.flatMap(pick)) counts.set(entry.page, (counts.get(entry.page) ?? 0) + 1);
    return (page: number) => counts.get(page) ?? 0;
  };
  const nsfListed = listed((p) => p.nsf);
  const lenderListed = listed((p) => p.lender_payments);
  const fewer = (kind: "nsf_not_read" | "lender_not_read", page: number, found: number, read: number): Flag => ({
    kind,
    page,
    detail: `${FLAG_WORDS[kind]} on page ${page} (${found} on the page, ${read} listed).`,
  });
  for (const page of check.scan) {
    if (statement && page.nsf > nsfListed(page.page)) flags.push(fewer("nsf_not_read", page.page, page.nsf, nsfListed(page.page)));
    if (statement && page.lender > lenderListed(page.page)) flags.push(fewer("lender_not_read", page.page, page.lender, lenderListed(page.page)));
    if (page.tiny) flags.push({ kind: "tiny_text", page: page.page, detail: `Very small text on page ${page.page}.` });
    if (page.instructions) flags.push({ kind: "instruction_text", page: page.page, detail: `${FLAG_WORDS.instruction_text} on page ${page.page}.` });
  }
  if (check.meta_instructions) flags.push({ kind: "instruction_text", page: null, detail: `${FLAG_WORDS.instruction_text} in the file's properties.` });
  if (check.changed.length) flags.push({ kind: "file_changed", page: null, detail: `${FLAG_WORDS.file_changed}: ${check.changed.map((c) => CHANGED_WORDS[c]).join(", ")}.` });
  const noText = check.scan.filter((p) => !p.text).map((p) => p.page);
  if (answer.unreadable_pages.length || noText.length) {
    const parts = [
      ...(answer.unreadable_pages.length ? [`${pagesWords(answer.unreadable_pages)} could not be read`] : []),
      ...(noText.length ? [`${pagesWords(noText)} ${noText.length === 1 ? "has" : "have"} no text layer (read by the model only)`] : []),
    ];
    const first = [...answer.unreadable_pages, ...noText].reduce((low, page) => Math.min(low, page));
    flags.push({ kind: "pages_not_read", page: first, detail: `${FLAG_WORDS.pages_not_read}: ${parts.join("; ")}.` });
  }
  return { periods: periods.map((p) => keep(p, answer.unreadable_pages)), flags, pages_scanned: check.scan.filter((p) => p.text).map((p) => p.page) };
}

// ---------------------------------------------------------------- the six numbers, worked out on read

/** A saved period with its read: the read's id, the file's name, its SHA-256, page count and the pages the scan covered. */
export type SavedPeriod = StatementPeriod & { read_id: number; file: string; file_sha256: string; page_count: number; pages_scanned: number[] };
export type FigureKey = "avg_monthly_deposits" | "lowest_monthly_deposits" | "avg_daily_balance" | "nsfs_90d" | "negative_days_90d" | "positions";
export type FigureSource = { read_id: number; file: string; month: string; pages: number[] };
/** One number with its sources' pages; `periods` (statements in a month window) or `days` (days of the 90 covered) when the window is short. */
export type Figure = { key: FigureKey; value: number | null; sources: FigureSource[]; periods?: number; days?: number };
export type OpenPosition = Omit<Position, "pages">;
export type Proposal = {
  figures: Record<FigureKey, Figure>;
  open_positions: OpenPosition[];
  stacking: { payee: string; first_date: string }[];
  stated: { stated_cents: number; read_cents: number; percent: number; direction: "lower" | "higher" } | null;
  flags: Flag[];
  scanned: { read_id: number; file: string; pages: number[]; no_text: number[] }[];
};

const WINDOW_MONTHS = 3; // D49
const WINDOW_DAYS = 90;
const RECENT_PAYMENT_DAYS = 14; // [A] an open position paid in the last 14 days of the newest period
const NEW_POSITION_DAYS = 30; // [A] possible stacking: first paid in the last 30 days
const STATED_GAP = 0.2; // [A] stated and read monthly revenue more than 20% apart

const monthOf = (p: SavedPeriod) => p.period_end.slice(0, 7);
const source = (p: SavedPeriod, pages: number[]): FigureSource => ({ read_id: p.read_id, file: p.file, month: monthOf(p), pages: uniqSorted(pages) });
const byMonthThenRead = (a: FigureSource, b: FigureSource) => a.month.localeCompare(b.month) || a.read_id - b.read_id;

/**
 * The six numbers from every saved period of the deal (§16.2), worked out each time a page loads, so saves never race (I5):
 * - true monthly revenue (deposits minus non-sales) per end month, summed across accounts, averaged over the newest 3 end months, and the
 *   lowest of them; a month whose statement printed no deposits total gives no revenue;
 * - the average daily balance over the same months: each account's balance sum over its days, summed across accounts;
 * - NSFs and distinct negative days in the newest 90 calendar days, ending on the newest period's end;
 * - open positions: payees (joined across periods) that repeat daily or weekly and were paid in the newest period's last 14 days.
 * Also: possible stacking, the stated revenue when 20% apart, the flags across files (the same file twice is counted once; an identical
 * period from another file once), and the pages each file's scan covered for the count cards.
 */
export function proposeFigures(all: SavedPeriod[], opts: { statedMonthlyCents?: number | null } = {}): Proposal {
  const flags: Flag[] = [];
  // the same file twice: its later read is counted once, with the flag
  const firstRead = new Map<string, SavedPeriod>();
  const dropped = new Set<number>();
  const periods: SavedPeriod[] = [];
  for (const p of [...all].sort((a, b) => a.read_id - b.read_id)) {
    const first = firstRead.get(p.file_sha256) ?? p;
    if (first.read_id !== p.read_id) {
      if (!dropped.has(p.read_id)) flags.push({ kind: "same_file", page: null, detail: `${FLAG_WORDS.same_file}: ${p.file} is the same file as ${first.file}, so it is counted once.` });
      dropped.add(p.read_id);
      continue;
    }
    firstRead.set(p.file_sha256, p);
    periods.push(p);
  }
  // per account, in order: gaps and overlaps; an identical period from another file is counted once. The accounts with a number printed
  // first; then a period with none is also checked against every one of them (fix round 1 I4), and counted once when identical to one.
  const accounts = new Map<string, SavedPeriod[]>();
  for (const p of periods) accounts.set(p.account_last4 ?? "", [...(accounts.get(p.account_last4 ?? "") ?? []), p]);
  const counted: SavedPeriod[] = [];
  const range = (a: SavedPeriod, b: SavedPeriod) => `${dayWords(a.period_start > b.period_start ? a.period_start : b.period_start)} to ${dayWords(a.period_end < b.period_end ? a.period_end : b.period_end)}`;
  for (const [account, list] of [...accounts].sort(([a], [b]) => (a === "" ? 1 : 0) - (b === "" ? 1 : 0))) {
    const ordered = [...list].sort((a, b) => a.period_start.localeCompare(b.period_start) || a.period_end.localeCompare(b.period_end) || a.read_id - b.read_id);
    const numbered = account === "" ? counted.filter((q) => q.account_last4 !== null) : [];
    let previous: SavedPeriod | null = null;
    for (const p of ordered) {
      const who = account ? `account ending ${account}` : "the account with no number printed";
      const overlapping = numbered.filter((q) => q.period_start <= p.period_end && p.period_start <= q.period_end);
      for (const q of overlapping) {
        flags.push({ kind: "months_gap", page: null, detail: `${FLAG_WORDS.months_gap}: ${p.file} (no account number printed) overlaps account ending ${q.account_last4} from ${range(p, q)}.` });
      }
      // the same statement again: the same dates and the same printed balances (fix round 2 M-4: another account's month is not)
      if (overlapping.some((q) => q.period_start === p.period_start && q.period_end === p.period_end && q.beginning_cents === p.beginning_cents && q.ending_cents === p.ending_cents)) continue;
      if (previous && p.period_start === previous.period_start && p.period_end === previous.period_end) {
        flags.push({ kind: "months_gap", page: null, detail: `${FLAG_WORDS.months_gap}: ${who} has statements that overlap from ${dayWords(p.period_start)} to ${dayWords(p.period_end)}.` });
        continue;
      }
      if (previous) {
        const next = isoDay(day(previous.period_end) + DAY_MS);
        if (p.period_start > next) flags.push({ kind: "months_gap", page: null, detail: `${FLAG_WORDS.months_gap}: ${who} has no statement from ${dayWords(next)} to ${dayWords(isoDay(day(p.period_start) - DAY_MS))}.` });
        if (p.period_start <= previous.period_end) flags.push({ kind: "months_gap", page: null, detail: `${FLAG_WORDS.months_gap}: ${who} has statements that overlap from ${dayWords(p.period_start)} to ${dayWords(previous.period_end < p.period_end ? previous.period_end : p.period_end)}.` });
      }
      counted.push(p);
      if (!previous || p.period_end > previous.period_end) previous = p;
    }
  }
  const lastFour = [...accounts.keys()].filter((a) => a !== "").sort();
  if (lastFour.length > 1) flags.push({ kind: "accounts_differ", page: null, detail: `${FLAG_WORDS.accounts_differ} (ending ${lastFour.join(", ")}): check that each belongs to the business.` });
  if (lastFour.length > 0) {
    for (const p of periods.filter((q) => q.account_last4 === null)) {
      flags.push({ kind: "account_missing", page: null, detail: `${FLAG_WORDS.account_missing} on ${p.file} (${monthWords(p.period_end)}): check which account it belongs to.` });
    }
  }

  const figure = (key: FigureKey, value: number | null, sources: FigureSource[], window: { periods?: number; days?: number } = {}): Figure => ({ key, value, sources: sources.sort(byMonthThenRead), ...window });
  const scanned = [...new Map(periods.map((p) => [p.read_id, p])).values()].map((p) => ({
    read_id: p.read_id,
    file: p.file,
    pages: uniqSorted(p.pages_scanned),
    no_text: Array.from({ length: p.page_count }, (_, i) => i + 1).filter((page) => !p.pages_scanned.includes(page)),
  }));
  if (counted.length === 0) {
    const none = (key: FigureKey) => figure(key, null, []);
    return {
      figures: { avg_monthly_deposits: none("avg_monthly_deposits"), lowest_monthly_deposits: none("lowest_monthly_deposits"), avg_daily_balance: none("avg_daily_balance"), nsfs_90d: none("nsfs_90d"), negative_days_90d: none("negative_days_90d"), positions: none("positions") },
      open_positions: [],
      stacking: [],
      stated: null,
      flags,
      scanned,
    };
  }

  // the newest 3 end months: revenue, its lowest month, the average daily balance
  const months = [...new Set(counted.map(monthOf))].sort().slice(-WINDOW_MONTHS);
  const inWindow = counted.filter((p) => months.includes(monthOf(p)));
  const revenue = months.flatMap((month) => {
    const list = inWindow.filter((p) => monthOf(p) === month);
    // a month with a statement missing its deposits total, or with more non-sales deposits than deposits (fix round 1 M4), gives none
    return list.every((p) => p.deposits_cents !== null && p.non_sales_cents <= p.deposits_cents) ? [{ month, cents: list.reduce((sum, p) => sum + p.deposits_cents! - p.non_sales_cents, 0), list }] : [];
  });
  const revenueSources = (list: SavedPeriod[]) => list.map((p) => source(p, [...(p.deposits_page === null ? [] : [p.deposits_page]), ...p.non_sales_pages]));
  const lowest = revenue.length ? revenue.reduce((low, m) => (m.cents < low.cents ? m : low)) : null;
  const balanced = inWindow.filter((p) => p.balance_days > 0);
  const perAccount = new Map<string, { sum: number; days: number }>();
  for (const p of balanced) {
    const total = perAccount.get(p.account_last4 ?? "") ?? { sum: 0, days: 0 };
    perAccount.set(p.account_last4 ?? "", { sum: total.sum + p.balance_sum_cents, days: total.days + p.balance_days });
  }
  const adb = perAccount.size ? Math.round([...perAccount.values()].reduce((sum, a) => sum + a.sum / a.days, 0)) : null;
  const adbMonths = new Set(balanced.map(monthOf)).size;

  // the newest 90 calendar days
  const newestEnd = counted.reduce((end, p) => (p.period_end > end ? p.period_end : end), counted[0]!.period_end);
  const from = isoDay(day(newestEnd) - (WINDOW_DAYS - 1) * DAY_MS);
  const inDays = (date: string) => date >= from && date <= newestEnd;
  const covered = new Set<string>();
  for (const p of counted) for (let t = Math.max(day(p.period_start), day(from)); t <= Math.min(day(p.period_end), day(newestEnd)); t += DAY_MS) covered.add(isoDay(t));
  const dated = (dates: (p: SavedPeriod) => string[], pages: (p: SavedPeriod) => number[]) =>
    counted.flatMap((p) => {
      const hits = dates(p).flatMap((date, i) => (inDays(date) ? [{ date, page: pages(p)[i] }] : []));
      return hits.length ? [{ p, hits }] : [];
    });
  const nsfs = dated((p) => p.nsf_dates, (p) => p.nsf_pages);
  const negatives = dated((p) => p.negative_dates, (p) => p.negative_pages);
  const days = { days: covered.size };
  const hitPages = (hits: { page: number | undefined }[]) => hits.flatMap((h) => (h.page === undefined ? [] : [h.page]));

  // open positions, joined by payee across periods; the cadence decided again on the joined payments (fix round 1 I5)
  const joined = new Map<string, { parts: { p: SavedPeriod; pos: Position }[] }>();
  for (const p of counted) {
    for (const pos of p.positions) {
      const key = payeeKey(pos.payee);
      joined.set(key, { parts: [...(joined.get(key)?.parts ?? []), { p, pos }] });
    }
  }
  const positions = [...joined.values()].map(({ parts }) => {
    const ordered = [...parts].sort((a, b) => a.pos.first_date.localeCompare(b.pos.first_date) || a.p.period_end.localeCompare(b.p.period_end));
    const gaps = ordered.flatMap(({ pos }, i) => {
      const across = i === 0 ? [] : [Math.max(0, (day(pos.first_date) - day(ordered[i - 1]!.pos.last_date)) / DAY_MS)];
      return [...across, ...(pos.min_gap_days === null ? [] : [pos.min_gap_days]), ...(pos.max_gap_days === null ? [] : [pos.max_gap_days])];
    });
    const count = ordered.reduce((n, { pos }) => n + pos.count, 0);
    const [minGap, maxGap] = gaps.length ? [Math.min(...gaps), Math.max(...gaps)] : [null, null];
    const joinedCadence = cadenceOf(Math.min(count, DAILY.count - 1), minGap, maxGap); // the 15-a-period rule stays per period
    const cadence: Position["cadence"] = ordered.some(({ pos }) => pos.cadence === "daily") || joinedCadence === "daily" ? "daily" : ordered.some(({ pos }) => pos.cadence === "weekly") || joinedCadence === "weekly" ? "weekly" : "other";
    const newest = [...ordered].sort((a, b) => a.p.period_end.localeCompare(b.p.period_end)).at(-1)!.pos;
    const position: OpenPosition = {
      payee: ordered[0]!.pos.payee,
      cadence,
      typical_cents: newest.typical_cents,
      count,
      first_date: ordered[0]!.pos.first_date,
      last_date: ordered.reduce((last, { pos }) => (pos.last_date > last ? pos.last_date : last), ordered[0]!.pos.last_date),
      min_gap_days: minGap,
      max_gap_days: maxGap,
    };
    return { position, parts: ordered };
  });
  const recent = isoDay(day(newestEnd) - (RECENT_PAYMENT_DAYS - 1) * DAY_MS);
  const open = positions.filter((j) => j.position.cadence !== "other" && j.position.last_date >= recent).sort((a, b) => a.position.first_date.localeCompare(b.position.first_date) || a.position.payee.localeCompare(b.position.payee));
  // fix round 2 M-3: two payments on one day under one name may be two positions (two contracts, or two funders through one processor)
  for (const j of open.filter((o) => o.position.min_gap_days === 0)) {
    const pages = uniqSorted(j.parts.flatMap((part) => part.pos.pages));
    flags.push({ kind: "same_day_payments", page: pages[0] ?? null, detail: `${FLAG_WORDS.same_day_payments}: ${payeeWords(j.position.payee)} may be two positions (${pagesWords(pages)}).` });
  }
  const positionSources = new Map<string, FigureSource>();
  for (const part of open.flatMap((j) => j.parts)) {
    const key = `${part.p.read_id}:${part.p.period_start}:${part.p.account_last4}`;
    const known = positionSources.get(key);
    positionSources.set(key, source(part.p, [...(known?.pages ?? []), ...part.pos.pages]));
  }
  // possible stacking: first paid in the last 30 days, when a statement of the position's own account ends before those 30 days and so
  // shows it was not paid then (fix round 1 I5)
  const newSince = isoDay(day(newestEnd) - (NEW_POSITION_DAYS - 1) * DAY_MS);
  const stacking = open
    .filter((j) => {
      const own = new Set(j.parts.map(({ p }) => p.account_last4));
      return j.position.first_date >= newSince && counted.some((p) => own.has(p.account_last4) && p.period_end < newSince);
    })
    .map((j) => ({ payee: j.position.payee, first_date: j.position.first_date }));

  const average = revenue.length ? Math.round(revenue.reduce((sum, m) => sum + m.cents, 0) / revenue.length) : null;
  const statedCents = opts.statedMonthlyCents ?? null;
  const stated =
    statedCents && statedCents > 0 && average !== null && Math.abs(average - statedCents) / statedCents > STATED_GAP
      ? { stated_cents: statedCents, read_cents: average, percent: Math.round((Math.abs(average - statedCents) / statedCents) * 100), direction: average < statedCents ? ("lower" as const) : ("higher" as const) }
      : null;

  return {
    figures: {
      avg_monthly_deposits: figure("avg_monthly_deposits", average, revenueSources(revenue.flatMap((m) => m.list)), { periods: revenue.length }),
      lowest_monthly_deposits: figure("lowest_monthly_deposits", lowest?.cents ?? null, lowest ? revenueSources(lowest.list) : [], { periods: revenue.length }),
      avg_daily_balance: figure("avg_daily_balance", adb, balanced.map((p) => source(p, p.balance_pages)), { periods: adbMonths }),
      nsfs_90d: figure("nsfs_90d", nsfs.reduce((n, x) => n + x.hits.length, 0), nsfs.map(({ p, hits }) => source(p, hitPages(hits))), days),
      negative_days_90d: figure("negative_days_90d", new Set(negatives.flatMap((x) => x.hits.map((h) => h.date))).size, negatives.map(({ p, hits }) => source(p, hitPages(hits))), days),
      positions: figure("positions", open.length, [...positionSources.values()]),
    },
    open_positions: open.map((j) => j.position),
    stacking,
    stated,
    flags,
    scanned,
  };
}
