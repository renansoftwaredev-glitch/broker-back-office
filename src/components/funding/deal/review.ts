// Phase 3 Review on the reader (F1-6b, spec §16.4, §16.5, §17.1 phase 3): the five cards holding the six numbers proposeFigures works out
// on every load, each with its source pages (a count with nothing found names the pages scanned), and whether a person confirmed it, it
// needs a check, or a newer read changed it; the statements' files and their reads; the "Check this" flags with the page to open. Pure:
// the page loads the rows (only a vault-grant holder reads any, G1). Staff words, no tool names.
import { CODE_MESSAGES } from "@/lib/actions/common"; // server code (it reaches next/headers): this file is the server view's only
import { dayWords } from "@/lib/format";
import { cap, money } from "@/lib/funding/headline";
import type { AdvanceSuggestion } from "@/lib/funding/advances";
import { figuresWaitingFrom } from "@/lib/funding/hq";
import { type FigureKey, type OpenPosition, pageRanges, payeeKey, payeeUnnamed, payeeWords, type Proposal, proposeFigures, READ_WORDS, type SavedPeriod } from "@/lib/funding/statements";
import { localDate } from "@/lib/time";

export type ReadRow = { id: number; vault_document_id: number; status: string; error_code: string | null; requested_at: string; read_at: string | null; discarded_at: string | null; page_count: number | null };
export type FlagRow = { read_id: number; kind: string; page: number | null; detail: string };
// read_ids: the reads saved on the deal when the number was confirmed (statement_figure_confirm); proposed (Task F1-8, C471): the server's
// proposal it was confirmed against (lane 1's F1-2h), null when none was proposed or the row is older than the column
export type ConfirmRow = { key: string; value: number; corrected: boolean; note: string | null; confirmed_by: string | null; confirmed_at: string; read_ids: number[]; proposed?: number | null };
// recheck (Task F1-10 fix round 1, EN745, I2, I3): a statement was read or removed since the number was confirmed, so it waits for a person
// (Funding HQ's rule); the value confirmed then stays, `now` is what the statements give now (null: no number). `changed` (C471): whether
// that differs from the proposal it was confirmed against; null when none was kept (today's words then)
export type NumberState = { kind: "confirmed"; words: string } | { kind: "check" } | { kind: "recheck"; words: string; now: string | null; changed: boolean | null } | { kind: "none" };
// kept: the confirmed value and its note, for Keep (Task F1-10, N4, M2); null while nothing is confirmed
export type ReviewNumber = {
  key: FigureKey;
  label: string;
  value: string;
  proposed: number | null;
  input: "money" | "count";
  source: string | null;
  detail: string[];
  state: NumberState;
  kept: { value: number; note: string | null } | null;
};
export type ReviewCard = { id: string; title: string; numbers: ReviewNumber[] };

const MONEY_KEYS: readonly FigureKey[] = ["avg_monthly_deposits", "lowest_monthly_deposits", "avg_daily_balance"];
const DAY = 86_400_000;
const time = (iso: string) => Date.parse(iso);
const month = (ym: string) => new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));
const pagesOf = (pages: number[]) => `${pages.length === 1 ? "page" : "pages"} ${pageRanges(pages)}`;

/**
 * FN008's p_seen_at (C455, the F1-3b review's M3): the newest read or discard time among the reads the page loaded, exactly as the
 * database wrote it (microseconds kept, never through the browser's clock or a Date), so a confirm is refused only when a read changed
 * after the page loaded. null when nothing was read or discarded (then nothing can be confirmed).
 */
export function seenAt(reads: ReadRow[]): string | null {
  const stamps = reads.flatMap((r) => [r.read_at, r.discarded_at].filter((t): t is string => t !== null));
  // the same millisecond: the longer fraction is the later (all in UTC, as PostgREST writes them)
  return stamps.reduce<string | null>((latest, t) => (latest === null || time(t) > time(latest) || (time(t) === time(latest) && t > latest) ? t : latest), null);
}

/** A failed read's words on its file's line: the reader's own (READ_WORDS), a code's own (FN005, FN006 …), else plain general words. */
export const readFailure = (code: string | null): string =>
  (code !== null && Object.hasOwn(READ_WORDS, code) ? READ_WORDS[code as keyof typeof READ_WORDS] : code !== null && Object.hasOwn(CODE_MESSAGES, code) ? CODE_MESSAGES[code] : null) ??
  "Something went wrong while reading. Use Read again, or type the numbers.";

export type FileState = { id: number; name: string; state: "unread" | "waiting" | "read" | "failed"; line: string; readId: number | null };
/** Each bank statement on the deal with its newest read that still counts (a discarded read leaves the file unread). */
export function statementFiles(files: { id: number; name: string }[], reads: ReadRow[], timeZone: string): FileState[] {
  return files.map((f) => {
    const r = reads.filter((x) => x.vault_document_id === f.id && x.status !== "discarded").sort((a, b) => b.id - a.id)[0];
    if (!r) return { id: f.id, name: f.name, state: "unread", line: "Not read yet", readId: null };
    if (r.status === "read")
      return { id: f.id, name: f.name, state: "read", line: [`Read ${dayWords(localDate(new Date(r.read_at!), timeZone))}`, ...(r.page_count ? [`${r.page_count} ${r.page_count === 1 ? "page" : "pages"}`] : [])].join(" · "), readId: r.id };
    if (r.status === "failed") return { id: f.id, name: f.name, state: "failed", line: `Could not be read: ${readFailure(r.error_code)}`, readId: r.id };
    return { id: f.id, name: f.name, state: "waiting", line: r.status === "reading" ? "Being read now" : "Waiting to be read", readId: r.id };
  });
}

// the reads a confirmation rests on, when every one of them is still saved (a read discarded by Read again has no periods left)
const rebuildable = (ids: number[], reads: ReadRow[]) => ids.every((id) => reads.some((r) => r.id === id && r.status === "read"));

/**
 * The flags nobody has looked at yet (fix round 1, concern 4): every flag before any number is confirmed; after a confirmation, only the
 * flags of reads saved later, and the ones across files such a read made new (Task F1-10, N4: two accounts or a gap never go away on their
 * own, so a later read that changes nothing must not bring them all back). New means not among the flags of the reads the newest
 * confirmation rests on; when those reads cannot be rebuilt (one read again since), every flag across files counts. Review needs a person
 * while there is one.
 */
export function flagsToLook(p: Proposal, rows: FlagRow[], reads: ReadRow[], confirmations: ConfirmRow[], periods: SavedPeriod[]): number {
  const saved = reads.filter((r) => r.status === "read" && r.read_at !== null);
  const newest = confirmations.reduce<ConfirmRow | null>((n, c) => (n === null || time(c.confirmed_at) > time(n.confirmed_at) ? c : n), null);
  const fresh = newest === null ? saved : saved.filter((r) => time(r.read_at!) > time(newest.confirmed_at));
  if (fresh.length === 0) return 0;
  const then = newest !== null && rebuildable(newest.read_ids, reads) ? proposeFigures(periods.filter((q) => newest.read_ids.includes(q.read_id))).flags.map((f) => f.detail) : null;
  const across = then === null ? p.flags.length : p.flags.filter((f) => !then.includes(f.detail)).length;
  return rows.filter((f) => fresh.some((r) => r.id === f.read_id)).length + across;
}

/** The flags to check: each read's own (with its page to open in its file), then the ones across files. */
export function reviewFlags(p: Proposal, rows: FlagRow[], reads: ReadRow[], names: Map<number, string>): { detail: string; open: { documentId: number; file: string; page: number } | null }[] {
  const own = rows.flatMap((f) => {
    const r = reads.find((x) => x.id === f.read_id && x.status === "read");
    if (!r) return [];
    const file = names.get(r.vault_document_id);
    return [{ detail: f.detail, open: f.page !== null && file !== undefined ? { documentId: r.vault_document_id, file, page: f.page } : null }];
  });
  return [...own, ...p.flags.map((f) => ({ detail: f.detail, open: null }))];
}

export function review(i: { proposal: Proposal; periods: SavedPeriod[]; confirmations: ConfirmRow[]; reads: ReadRow[]; emails: Map<string, string>; first: string; timeZone: string }): {
  cards: ReviewCard[];
  toCheck: number; // every number not confirmed (M4)
  toType: number; // of those, the ones with no number from the statements: Correct types them
  confirmed: number;
  status: string;
  sentence: string;
  figure: { value: string; words: string } | null;
} {
  const { proposal: p, periods } = i;
  const day = (iso: string) => dayWords(localDate(new Date(iso), i.timeZone));
  const say = (key: FigureKey, v: number) => (MONEY_KEYS.includes(key) ? money(v) : String(v));
  const scanned = p.scanned.map((s) => `${pagesOf(s.pages)} of ${s.file}`).join("; ");
  const noText = p.scanned.filter((s) => s.no_text.length > 0).map((s) => `${cap(pagesOf(s.no_text))} of ${s.file} ${s.no_text.length === 1 ? "has" : "have"} no text layer: read from the page image only`);
  // the 90 days the counts cover, ending on the newest period's end, as proposeFigures counts them
  const newest = periods.reduce((end, q) => (q.period_end > end ? q.period_end : end), "");
  const from = newest ? new Date(time(`${newest}T00:00:00Z`) - 89 * DAY).toISOString().slice(0, 10) : "";
  const datesIn = (pick: (q: SavedPeriod) => string[]) => [...new Set(periods.flatMap(pick).filter((d) => d >= from && d <= newest))].sort().map(dayWords);
  const inFigure = (key: FigureKey) => periods.filter((q) => p.figures[key].sources.some((s) => s.read_id === q.read_id && s.month === q.period_end.slice(0, 7)));
  const statements = (n: number | undefined) => (n !== undefined && n < 3 ? [`from ${n} ${n === 1 ? "statement" : "statements"}`] : []);
  const days = (n: number | undefined) => (n !== undefined && n < 90 ? [`from ${n} days`] : []);
  const counted = (dates: string[]) => (dates.length > 0 ? [dates.join("; ")] : scanned ? [`None found on ${scanned}`] : []);

  const detail: Record<FigureKey, string[]> = {
    avg_monthly_deposits: [
      ...statements(p.figures.avg_monthly_deposits.periods),
      ...(p.figures.avg_monthly_deposits.value === null ? [] : [`Leaves out ${money(inFigure("avg_monthly_deposits").reduce((sum, q) => sum + q.non_sales_cents, 0))} of deposits that are not sales`]),
    ],
    lowest_monthly_deposits: p.figures.lowest_monthly_deposits.sources[0] ? [month(p.figures.lowest_monthly_deposits.sources[0].month)] : [],
    avg_daily_balance: statements(p.figures.avg_daily_balance.periods),
    // the pages with no text layer, where the scan counts lines: NSFs and lender payments (M5)
    nsfs_90d: [...counted(datesIn((q) => q.nsf_dates)), ...days(p.figures.nsfs_90d.days), ...noText],
    negative_days_90d: [...counted(datesIn((q) => q.negative_dates)), ...days(p.figures.negative_days_90d.days)],
    positions: [
      ...p.open_positions.map((o) => `${money(o.typical_cents)} a ${o.cadence === "daily" ? "business day" : "week"} to ${payeeWords(o.payee)}`),
      ...p.stacking.map((s) => `Possible stacking: a new position started ${dayWords(s.first_date)}`),
      ...noText,
    ],
  };
  // Task F1-10 fix round 1 (EN745, I2): one rule with Funding HQ's card, lane 1's figuresWaitingFrom over the same rows: a number waits while
  // its confirmation is older than the deal's newest read saved or discarded, whatever that read changed, so the two pages always agree.
  // I3: a number back for a check keeps the value confirmed then and says what the statements give now; the panel offers Confirm (the new
  // number) and Keep (the kept one), never a silent stamp of a stale correction. M5: the words are true for a read again and for
  // a statement only removed.
  const [waiting] = figuresWaitingFrom(
    i.reads
      .filter((r) => r.status === "read" || r.status === "discarded")
      .map((r) => ({ opportunity_id: 0, name: "", status: r.status, read_at: r.read_at, discarded_at: r.discarded_at })),
    i.confirmations.map((c) => ({ opportunity_id: 0, confirmed_at: c.confirmed_at })),
  );
  const stale = (c: ConfirmRow) => waiting !== undefined && Date.parse(c.confirmed_at) < Date.parse(waiting.since);
  const number = (key: FigureKey, label: string): ReviewNumber => {
    const figure = p.figures[key];
    const proposed = figure.value;
    const c = i.confirmations.find((x) => x.key === key);
    // C471: Changed only against the proposal kept at confirm; none kept keeps today's words (every read since asks for a look)
    const changed = c?.proposed == null ? null : proposed !== c.proposed;
    const state: NumberState =
      c === undefined
        ? proposed === null ? { kind: "none" } : { kind: "check" }
        : stale(c)
          ? {
              kind: "recheck",
              words: `${changed ? "Changed" : "Statements read or removed"} since it was ${c.corrected ? "corrected" : "confirmed"} on ${day(c.confirmed_at)}`,
              now: proposed === null ? null : say(key, proposed),
              changed,
            }
          : { kind: "confirmed", words: `Confirmed by ${(c.confirmed_by && i.emails.get(c.confirmed_by)) || "a team member"}, ${day(c.confirmed_at)}${c.corrected ? " · corrected" : ""}` };
    const shown = c !== undefined ? c.value : proposed;
    // the source pages, per file and month: "From pages 2–4 of statement-1.pdf, Aug 2026; page 3 of statement-2.pdf, Sep 2026"
    const sources = figure.sources.filter((s) => s.pages.length > 0).map((s) => `${pagesOf(s.pages)} of ${s.file}, ${month(s.month)}`);
    return {
      key,
      label,
      value: shown === null ? "None proposed" : say(key, shown),
      proposed,
      input: MONEY_KEYS.includes(key) ? "money" : "count",
      source: sources.length > 0 ? `From ${sources.join("; ")}` : null,
      detail: detail[key],
      state,
      kept: c === undefined ? null : { value: c.value, note: c.note },
    };
  };
  const cards: ReviewCard[] = [
    { id: "revenue", title: "True monthly revenue", numbers: [number("avg_monthly_deposits", "Average"), number("lowest_monthly_deposits", "Lowest month")] },
    { id: "balance", title: "Average daily balance", numbers: [number("avg_daily_balance", "Average daily balance")] },
    { id: "nsfs", title: "NSFs", numbers: [number("nsfs_90d", "NSFs, last 90 days")] },
    { id: "negative", title: "Negative days", numbers: [number("negative_days_90d", "Negative days, last 90 days")] },
    { id: "positions", title: "Existing advances", numbers: [number("positions", "Open advances")] },
  ];
  const all = cards.flatMap((c) => c.numbers);
  const confirmed = all.filter((n) => n.state.kind === "confirmed").length;
  const toCheck = all.length - confirmed;
  const toType = all.filter((n) => n.state.kind === "none").length;
  const read = new Set(periods.map((q) => q.read_id)).size;
  const Who = cap(i.first || "the client");
  const revenue = all[0]!;
  const months = [...new Set(p.figures.avg_monthly_deposits.sources.map((s) => s.month))].sort();
  // "Aug–Oct 2026", "Dec 2025–Feb 2026", "Oct 2026"
  const [firstMonth, lastMonth] = [months[0], months.at(-1)];
  const span = !firstMonth || !lastMonth ? "" : firstMonth === lastMonth ? month(firstMonth) : firstMonth.slice(0, 4) === lastMonth.slice(0, 4) ? `${month(firstMonth).split(" ")[0]}–${month(lastMonth)}` : `${month(firstMonth)}–${month(lastMonth)}`;
  return {
    cards,
    toCheck,
    toType,
    confirmed,
    status: `${toCheck} to check · ${confirmed} of 6 confirmed`,
    sentence: [
      `Read from ${read} ${read === 1 ? "statement" : "statements"}. A person confirms each number before a lender sees it.`,
      ...(p.stated ? [`${Who} stated ${money(p.stated.stated_cents)} a month; the statements show ${p.stated.percent}% ${p.stated.direction === "lower" ? "less" : "more"}.`] : []),
    ].join(" "),
    figure: revenue.value === "None proposed" ? null : { value: revenue.value, words: `true monthly revenue${span ? `, ${span}` : ""}` },
  };
}

/**
 * Task F2-D (funding F-2 spec §7.2, §7.3 step 2): the open positions the statements show that the deal's list does not hold yet (by the
 * payee's joining key, so "Summit Ridge Cap." is "SUMMIT RIDGE CAP"), each in words with what Add to the list saves: the payee, its
 * typical payment and how often, as of its newest payment. A person adds each one; nothing is added without one. Fix rounds 1 and 2
 * (EN918 I2, EN919): a statement cuts names short, so two names are the same lender when, word by word, each word of the shorter one (fewer
 * words, then fewer letters) is the longer one's word in the same place, its last word only a start of that word when it has 2 or more
 * words: "Summit" is "SUMMIT RIDGE CAP" and "Summit Ridge Cap" is "Summit Ridge Capital", but "Cap" is not "CAPIFY".
 */
export function advanceSuggestions(open: OpenPosition[], listed: string[]): AdvanceSuggestion[] {
  const known = listed.map(payeeKey).filter(Boolean);
  const same = (a: string, b: string) => {
    if (a === "") return false;
    const [short, long] = [a, b].map((k) => k.split(" ")).sort((x, y) => x.length - y.length || x.join(" ").length - y.join(" ").length) as [string[], string[]];
    return short.every((word, i) => word === long[i] || (i === short.length - 1 && short.length >= 2 && long[i]?.startsWith(word) === true));
  };
  return open
    // AIO-1 B16: a payee dropped as unconfirmed is never offered to add (it has no name to save)
    .filter((o) => !payeeUnnamed(o.payee) && (o.cadence === "daily" || o.cadence === "weekly") && !known.some((k) => same(payeeKey(o.payee), k)))
    .map((o) => ({
      payee: o.payee,
      line: `From the statements: ${o.payee}, about ${money(o.typical_cents)} a ${o.cadence === "daily" ? "business day" : "week"} since ${dayWords(o.first_date)}`,
      payment_cents: o.typical_cents,
      every: o.cadence as "daily" | "weekly",
      as_of: o.last_date,
    }));
}
