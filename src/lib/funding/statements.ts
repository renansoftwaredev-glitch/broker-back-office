// Task F1-3a (funding spec §16.1, §16.2, §16.4, §16.5): the bank-statement reader's core in code. The model only copies printed values
// with their pages (src/lib/ai/statement.ts); everything here is code:
// - checkPdf, before any call: not a PDF (a photo), locked, over 60 pages, unreadable; the file's own record of edits; the plain file's
//   SHA-256; and the text-layer scan (pdfjs-dist), which keeps no text, only which page holds an NSF or lender line (with a date and an
//   amount), very small text, or text that reads like instructions (I4, m4);
// - summarizeRead: one read's answer into one summary row per period (the statement_periods row of F1-3b: totals with pages, sums, dates,
//   masked payees, never a transaction line, I6) and that read's "Check this" flags, staff-only and never called fraud;
// - proposeFigures: the six numbers worked out on read from every saved period of the deal (never stored, I5), each with its source pages,
//   their windows (D49), and the flags across files;
// - readFailureWords: the plain words for a 413 or a PDF too dense to read.
// Pure except checkPdf (async, pdfjs-dist loaded only when it runs), so a page can import proposeFigures without the PDF parser.
import type { ReadPeriod, StatementAnswer } from "@/lib/ai/statement";
import { dayWords } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { DAY_MS } from "@/lib/time";
import { stripSensitive } from "./sensitive";

export const MAX_PAGES = 60; // [A] FN006

// The plain words on the read's card when a file cannot be read; staff can still type the numbers.
export const READ_WORDS = {
  photo: "This file is a photo. Ask for the PDF from the bank's website, or type the numbers.",
  locked: "This PDF is locked with a password. Ask for an unlocked copy.",
  pages: "This file is over 60 pages. Upload each statement on its own.", // FN006's words (F1-3b adds the code)
  unreadable: "This file could not be read as it is. Ask for the bank's own PDF download, or upload each month on its own.",
} as const;
export type ReadRefusal = keyof typeof READ_WORDS;

/** A 413 (request too large) or a 400 for a PDF too dense to read fails the read with the plain words (revision 1.3); else null. */
export function readFailureWords(error: unknown): string | null {
  const status = error instanceof Error && "status" in error ? (error as { status: unknown }).status : null;
  return status === 413 || status === 400 ? READ_WORDS.unreadable : null;
}

// ---------------------------------------------------------------- the checks before the call

export type PageScan = { page: number; text: boolean; nsf: boolean; lender: boolean; tiny: boolean; instructions: boolean };
export type Changed = "modified_later" | "saved_again" | "editing_tool";
export type PdfCheck = { ok: true; pageCount: number; sha256: string; changed: Changed[]; scan: PageScan[] } | { ok: false; refusal: ReadRefusal; words: string };

// [A] Fixed lists. Funders: names that print on merchant cash advance and short-term loan debits. Editing tools: producers and creators
// that edit an existing PDF (a bank's own statement service, a browser's or a system's print to PDF are not editing).
export const FUNDER_NAMES = [
  "OnDeck", "Kabbage", "Credibly", "Rapid Finance", "Fundbox", "BlueVine", "Forward Financing", "Libertas", "Yellowstone Capital",
  "Pearl Capital", "Everest Business Funding", "Fora Financial", "Mulligan Funding", "Kalamata Capital", "Square Capital",
  "Shopify Capital", "PayPal Working Capital", "Itria Ventures", "Greenbox Capital", "Fox Business Funding", "National Funding",
  "Headway Capital", "Reliant Funding", "IOU Financial", "QuickBridge", "Bitty Advance", "Byzfunder", "Clearco",
];
const EDITING_TOOLS = [
  "ilovepdf", "smallpdf", "sejda", "pdfescape", "pdffiller", "foxit phantompdf", "foxit pdf editor", "nitro pro", "nitro pdf",
  "pdf-xchange editor", "pdfelement", "soda pdf", "pdf candy", "docfly", "canva", "acrobat pro", "acrobat standard", "pdf expert",
  "inkscape", "libreoffice draw",
];
const words = (list: string[]) => new RegExp(`\\b(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|")})\\b`, "i");
const NSF_WORDS = /\b(?:nsf|non[-\s]?sufficient|insufficient\s+funds|returned\s+item|overdraft)\b/i;
const LENDER_WORDS = words([...FUNDER_NAMES, "merchant cash advance"]);
// [A] text that talks to a reader instead of about money
const INSTRUCTION_WORDS = /\b(?:ignore|disregard|instructions?|system\s+prompt|language\s+model|you\s+are\s+an?\s+(?:ai|assistant|model))\b/i;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = new RegExp(`(?<![\\d/])(?:\\d{1,2}/\\d{1,2}(?:/\\d{2}(?:\\d{2})?)?|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}-\\d{1,2}-\\d{2,4})(?![\\d/])|\\b${MONTH}\\s+\\d{1,2}\\b`, "i");
const AMOUNT = /(?<![\d.])\$?\d{1,3}(?:,\d{3})*\.\d{2}(?![\d.])|(?<![\d.,])\$?\d+\.\d{2}(?![\d.])/;
const TINY_POINTS = 2; // [A] text under 2 points high is hidden from a reader's eye

/** What one line of a page's text layer holds: an NSF or a lender line counts only with a date and an amount on it (m4). */
export function lineMatches(line: string): { nsf: boolean; lender: boolean } {
  const dated = DATE.test(line) && AMOUNT.test(line);
  return { nsf: dated && NSF_WORDS.test(line), lender: dated && LENDER_WORDS.test(line) };
}

type TextItem = { str?: string; transform?: number[] };
// The page's text items joined into lines by their position (top to bottom, left to right; items within 2 points of height are one line).
function linesOf(items: TextItem[]): { lines: string[]; tiny: boolean } {
  const placed = items
    .filter((item): item is { str: string; transform: number[] } => typeof item.str === "string" && item.str.trim() !== "" && Array.isArray(item.transform))
    .map((item) => ({ text: item.str, x: item.transform[4] ?? 0, y: item.transform[5] ?? 0, height: Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; parts: { x: number; text: string }[] }[] = [];
  for (const item of placed) {
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) <= 2) line.parts.push(item);
    else lines.push({ y: item.y, parts: [item] });
  }
  return { lines: lines.map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" ")), tiny: placed.some((item) => item.height < TINY_POINTS) };
}

const pdfDate = (value: unknown, parse: (input: string) => Date | null): number | null => {
  const date = typeof value === "string" ? parse(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.getTime() : null;
};

/**
 * The checks before the call (no model spend when they fail): a PDF at all, not locked, at most 60 pages, readable. Then the file's own
 * record of edits (pdfjs-dist's metadata: the modified date more than 1 day after the created date; more end-of-file markers than one, or
 * two for a linearized or signed file; a producer or creator that is an editing tool), its SHA-256, and the text-layer scan, per page.
 * pdfjs-dist 6 has no eval path left (GHSA-wgrm-67xf-hhpq's isEvalSupported is gone); XFA is off and no fonts load (only the text layer is
 * read); the bytes are copied, so the caller's stay whole for the call.
 */
export async function checkPdf(bytes: Uint8Array): Promise<PdfCheck> {
  const refuse = (refusal: ReadRefusal): PdfCheck => ({ ok: false, refusal, words: READ_WORDS[refusal] });
  if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) return refuse("photo");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), enableXfa: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    let doc: Awaited<typeof task.promise>;
    try {
      doc = await task.promise;
    } catch (error) {
      return refuse(error instanceof Error && error.name === "PasswordException" ? "locked" : "unreadable");
    }
    if (doc.numPages > MAX_PAGES) return refuse("pages");
    const info = ((await doc.getMetadata()).info ?? {}) as Record<string, unknown>;
    const parse = (input: string) => pdfjs.PDFDateString.toDateObject(input);
    const created = pdfDate(info.CreationDate, parse);
    const modified = pdfDate(info.ModDate, parse);
    const markers = new TextDecoder("latin1").decode(bytes).split("%%EOF").length - 1;
    const tool = `${typeof info.Producer === "string" ? info.Producer : ""} ${typeof info.Creator === "string" ? info.Creator : ""}`.toLowerCase();
    const changed: Changed[] = [];
    if (created !== null && modified !== null && modified - created > DAY_MS) changed.push("modified_later");
    if (markers > 1 + (info.IsLinearized === true ? 1 : 0) + (info.IsSignaturesPresent === true ? 1 : 0)) changed.push("saved_again");
    if (EDITING_TOOLS.some((name) => tool.includes(name))) changed.push("editing_tool");
    const scan: PageScan[] = [];
    for (let page = 1; page <= doc.numPages; page += 1) {
      const { lines, tiny } = linesOf((await (await doc.getPage(page)).getTextContent()).items as TextItem[]);
      const matched = lines.map(lineMatches);
      scan.push({
        page,
        text: lines.length > 0,
        nsf: matched.some((m) => m.nsf),
        lender: matched.some((m) => m.lender),
        tiny,
        instructions: INSTRUCTION_WORDS.test(lines.join(" ")),
      });
    }
    const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
    const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return { ok: true, pageCount: doc.numPages, sha256, changed, scan };
  } catch {
    return refuse("unreadable");
  } finally {
    await task.destroy();
  }
}

// ---------------------------------------------------------------- what is kept of one read

/** A payee as kept: digit runs of 5 or more masked to their last 4, identity and card numbers removed (CR020), spaces collapsed. */
export function maskPayee(name: string): string {
  const masked = name.replace(/\d{5,}/g, (run) => `${"*".repeat(run.length - 4)}${run.slice(-4)}`);
  return stripSensitive(masked.replace(/\s+/g, " ").trim()).text;
}

export type Position = { payee: string; cadence: "daily" | "weekly" | "other"; typical_cents: number; count: number; first_date: string; last_date: string; pages: number[] };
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
  | "not_statement";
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
};
export type Flag = { kind: FlagKind; page: number | null; detail: string };

const CHANGED_WORDS: Record<Changed, string> = { modified_later: "modified more than a day after it was created", saved_again: "saved more than once", editing_tool: "made with an editing tool" };
const TOTALS_SLACK_CENTS = 100; // [A] $1
const DAILY_PAYMENTS = 15; // [A] a daily position: 15 or more payments in the period
const WEEKLY = { min: 3, gapFrom: 5, gapTo: 9 }; // [A] a weekly position: 3 or more, each about 7 days after the one before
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

function positionsOf(payments: ReadPeriod["lender_payments"]): Position[] {
  const byPayee = new Map<string, ReadPeriod["lender_payments"]>();
  for (const payment of payments) {
    const payee = maskPayee(payment.payee);
    byPayee.set(payee, [...(byPayee.get(payee) ?? []), payment]);
  }
  return [...byPayee.entries()]
    .map(([payee, list]) => {
      const dates = list.map((p) => p.date).sort();
      const amounts = list.map((p) => p.cents).sort((a, b) => a - b);
      const gaps = dates.slice(1).map((d, i) => (day(d) - day(dates[i]!)) / DAY_MS);
      const cadence: Position["cadence"] =
        list.length >= DAILY_PAYMENTS ? "daily" : list.length >= WEEKLY.min && gaps.every((g) => g >= WEEKLY.gapFrom && g <= WEEKLY.gapTo) ? "weekly" : "other";
      return { payee, cadence, typical_cents: amounts[Math.floor((amounts.length - 1) / 2)]!, count: list.length, first_date: dates[0]!, last_date: dates.at(-1)!, pages: uniqSorted(list.map((p) => p.page)) };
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
    lowest_balance_cents: balances.length ? Math.min(...balances.map((b) => b.cents)) : null,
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
  const last = [...p.daily_balances].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  if (last && ending && last.cents !== ending.cents) {
    flags.push({ kind: "balance_mismatch", page: last.page, detail: `${FLAG_WORDS.balance_mismatch}: the last daily balance is ${formatMoney(last.cents)}, but the ending balance printed is ${formatMoney(ending.cents)}.` });
  }
  return flags;
}

/**
 * One read into what is kept (§16.2) and its flags (§16.5): a summary row per period, and the flags of this file: each period's totals and
 * balances, the scan's pages against the model's answer (an NSF or lender line the model did not list on that page, very small text, text
 * that reads like instructions), the file's edits, and the pages not read. Not a bank statement: that flag and no periods.
 */
export function summarizeRead(answer: StatementAnswer, check: { pageCount: number; scan: PageScan[]; changed: Changed[] }): { periods: StatementPeriod[]; flags: Flag[]; pages_scanned: number[] } {
  const flags: Flag[] = [];
  const statement = answer.is_bank_statement;
  if (!statement) flags.push({ kind: "not_statement", page: null, detail: `${FLAG_WORDS.not_statement}: no numbers are proposed.` });
  const periods = statement ? answer.periods : [];
  for (const p of periods) flags.push(...periodFlags(p));
  const listed = (pick: (p: ReadPeriod) => { page: number }[]) => new Set(periods.flatMap((p) => pick(p).map((entry) => entry.page)));
  const nsfPages = listed((p) => p.nsf);
  const lenderPages = listed((p) => p.lender_payments);
  for (const page of check.scan) {
    if (statement && page.nsf && !nsfPages.has(page.page)) flags.push({ kind: "nsf_not_read", page: page.page, detail: `${FLAG_WORDS.nsf_not_read} on page ${page.page}.` });
    if (statement && page.lender && !lenderPages.has(page.page)) flags.push({ kind: "lender_not_read", page: page.page, detail: `${FLAG_WORDS.lender_not_read} on page ${page.page}.` });
    if (page.tiny) flags.push({ kind: "tiny_text", page: page.page, detail: `Very small text on page ${page.page}.` });
    if (page.instructions) flags.push({ kind: "instruction_text", page: page.page, detail: `${FLAG_WORDS.instruction_text} on page ${page.page}.` });
  }
  if (check.changed.length) flags.push({ kind: "file_changed", page: null, detail: `${FLAG_WORDS.file_changed}: ${check.changed.map((c) => CHANGED_WORDS[c]).join(", ")}.` });
  const noText = check.scan.filter((p) => !p.text).map((p) => p.page);
  if (answer.unreadable_pages.length || noText.length) {
    const parts = [
      ...(answer.unreadable_pages.length ? [`${pagesWords(answer.unreadable_pages)} could not be read`] : []),
      ...(noText.length ? [`${pagesWords(noText)} ${noText.length === 1 ? "has" : "have"} no text layer (read by the model only)`] : []),
    ];
    flags.push({ kind: "pages_not_read", page: Math.min(...answer.unreadable_pages, ...noText), detail: `${FLAG_WORDS.pages_not_read}: ${parts.join("; ")}.` });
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
const payeeKey = (payee: string) => payee.toLowerCase().replace(/\s+/g, " ").trim();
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
  // per account, in order: gaps and overlaps; an identical period from another file is counted once
  const accounts = new Map<string, SavedPeriod[]>();
  for (const p of periods) accounts.set(p.account_last4 ?? "", [...(accounts.get(p.account_last4 ?? "") ?? []), p]);
  const counted: SavedPeriod[] = [];
  for (const [account, list] of accounts) {
    const ordered = [...list].sort((a, b) => a.period_start.localeCompare(b.period_start) || a.period_end.localeCompare(b.period_end) || a.read_id - b.read_id);
    let previous: SavedPeriod | null = null;
    for (const p of ordered) {
      const who = account ? `account ending ${account}` : "the account with no number printed";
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
    return list.every((p) => p.deposits_cents !== null) ? [{ month, cents: list.reduce((sum, p) => sum + p.deposits_cents! - p.non_sales_cents, 0), list }] : [];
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

  // open positions, joined by payee across periods
  const joined = new Map<string, { position: OpenPosition; repeats: boolean; parts: { p: SavedPeriod; pages: number[] }[] }>();
  for (const p of [...counted].sort((a, b) => a.period_end.localeCompare(b.period_end))) {
    for (const pos of p.positions) {
      const key = payeeKey(pos.payee);
      const known = joined.get(key);
      const position: OpenPosition = known
        ? {
            ...known.position,
            cadence: known.position.cadence === "daily" || pos.cadence === "daily" ? "daily" : known.position.cadence === "weekly" || pos.cadence === "weekly" ? "weekly" : "other",
            typical_cents: pos.typical_cents,
            count: known.position.count + pos.count,
            first_date: pos.first_date < known.position.first_date ? pos.first_date : known.position.first_date,
            last_date: pos.last_date > known.position.last_date ? pos.last_date : known.position.last_date,
          }
        : { payee: pos.payee, cadence: pos.cadence, typical_cents: pos.typical_cents, count: pos.count, first_date: pos.first_date, last_date: pos.last_date };
      joined.set(key, { position, repeats: (known?.repeats ?? false) || pos.cadence !== "other", parts: [...(known?.parts ?? []), { p, pages: pos.pages }] });
    }
  }
  const recent = isoDay(day(newestEnd) - (RECENT_PAYMENT_DAYS - 1) * DAY_MS);
  const open = [...joined.values()].filter((j) => j.repeats && j.position.last_date >= recent).sort((a, b) => a.position.first_date.localeCompare(b.position.first_date) || a.position.payee.localeCompare(b.position.payee));
  const positionSources = new Map<string, FigureSource>();
  for (const part of open.flatMap((j) => j.parts)) {
    const key = `${part.p.read_id}:${part.p.period_start}:${part.p.account_last4}`;
    const known = positionSources.get(key);
    positionSources.set(key, source(part.p, [...(known?.pages ?? []), ...part.pages]));
  }
  // possible stacking: first paid in the last 30 days, when a statement before those 30 days shows it was not paid then
  const newSince = isoDay(day(newestEnd) - (NEW_POSITION_DAYS - 1) * DAY_MS);
  const earlier = counted.some((p) => p.period_end < newSince);
  const stacking = earlier ? open.filter((j) => j.position.first_date >= newSince).map((j) => ({ payee: j.position.payee, first_date: j.position.first_date })) : [];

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
