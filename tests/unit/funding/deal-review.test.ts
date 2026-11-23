import { describe, expect, test } from "vitest";
import { advanceSuggestions, type ConfirmRow, flagsToLook, type ReadRow, readFailure, review, reviewFlags, seenAt, statementFiles } from "@/components/funding/deal/review";
import { figuresWaitingFrom } from "@/lib/funding/hq";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { claimProblems } from "@/lib/funding/claims";
import { proposeFigures, READ_WORDS, type SavedPeriod } from "@/lib/funding/statements";

// F1-6b (spec §16.4, §16.5, §17.1 phase 3): Review on the reader. Five cards hold the six numbers, each with its source pages; a count card
// with nothing found names the pages scanned; each number is confirmed, needs a check, or changed since it was confirmed. FN008's seen_at
// is a database time the page received (C455). The client is in Chicago.

const period = (over: Partial<SavedPeriod>): SavedPeriod => ({
  account_last4: "1234",
  period_start: "2026-08-01",
  period_end: "2026-08-31",
  beginning_cents: 1_000_000,
  beginning_page: 1,
  ending_cents: 1_500_000,
  ending_page: 2,
  deposits_cents: 9_000_000,
  deposits_page: 1,
  withdrawals_cents: 8_500_000,
  withdrawals_page: 1,
  non_sales_cents: 600_000,
  non_sales_pages: [2],
  balance_sum_cents: 31 * 1_200_000,
  balance_days: 31,
  balance_pages: [2, 3],
  lowest_balance_cents: 200_000,
  nsf_dates: [],
  nsf_pages: [],
  negative_dates: [],
  negative_pages: [],
  positions: [],
  unread_pages: [],
  read_id: 1,
  file: "statement-aug.pdf",
  file_sha256: "aa",
  page_count: 4,
  pages_scanned: [1, 2, 3, 4],
  ...over,
});
const periods = [
  period({}),
  period({ read_id: 2, file: "statement-sep.pdf", file_sha256: "bb", period_start: "2026-09-01", period_end: "2026-09-30", deposits_cents: 8_000_000, non_sales_cents: 700_000, nsf_dates: ["2026-09-14"], nsf_pages: [3] }),
  period({ read_id: 3, file: "statement-oct.pdf", file_sha256: "cc", period_start: "2026-10-01", period_end: "2026-10-31", deposits_cents: 9_500_000, non_sales_cents: 500_000 }),
];
const read = (over: Partial<ReadRow>): ReadRow => ({ id: 1, vault_document_id: 101, status: "read", error_code: null, requested_at: "2026-11-02T14:00:00Z", read_at: "2026-11-02T15:00:00.123456+00:00", discarded_at: null, page_count: 4, ...over });
const reads = [read({}), read({ id: 2, vault_document_id: 102 }), read({ id: 3, vault_document_id: 103, read_at: "2026-11-02T15:00:01.5+00:00" })];
const proposal = proposeFigures(periods, { statedMonthlyCents: 10_000_000 });
const conf = (key: string, value: number, at = "2026-11-03T15:00:00Z", over: Partial<ConfirmRow> = {}): ConfirmRow => ({ key, value, corrected: false, note: null, confirmed_by: "u1", confirmed_at: at, read_ids: [1, 2, 3], ...over });
const emails = new Map([["u1", "maya@example.com"]]);
const r = (confirmations: ConfirmRow[] = [], over: Partial<Parameters<typeof review>[0]> = {}) =>
  review({ proposal, periods, confirmations, reads, emails, first: "Dana", timeZone: "America/Chicago", ...over });

describe("C455: seen_at is the newest database time the page loaded, as the database wrote it", () => {
  test("the newest read or discard, unchanged (microseconds kept)", () => {
    expect(seenAt(reads)).toBe("2026-11-02T15:00:01.5+00:00");
    expect(seenAt([...reads, read({ id: 4, status: "discarded", read_at: null, discarded_at: "2026-11-02T15:00:01.500001+00:00" })])).toBe("2026-11-02T15:00:01.500001+00:00");
    expect(seenAt([read({ status: "queued", read_at: null })])).toBeNull();
  });
});

describe("the five cards and six numbers", () => {
  test("the cards in order, the revenue card holding two numbers", () => {
    const { cards } = r();
    expect(cards.map((c) => [c.title, c.numbers.map((n) => n.key)])).toEqual([
      ["True monthly revenue", ["avg_monthly_deposits", "lowest_monthly_deposits"]],
      ["Average daily balance", ["avg_daily_balance"]],
      ["NSFs", ["nsfs_90d"]],
      ["Negative days", ["negative_days_90d"]],
      ["Existing advances", ["positions"]],
    ]);
  });

  test("each number with its value, its source pages and what it leaves out", () => {
    const [revenue, balance, nsfs, negative] = r().cards;
    const average = revenue!.numbers[0]!;
    expect(average).toMatchObject({ value: "$82,333.33", proposed: 8_233_333, input: "money" });
    expect(average.source).toBe("From pages 1–2 of statement-aug.pdf, Aug 2026; pages 1–2 of statement-sep.pdf, Sep 2026; pages 1–2 of statement-oct.pdf, Oct 2026");
    expect(average.detail).toEqual(["Leaves out $18,000 of deposits that are not sales"]);
    expect(revenue!.numbers[1]).toMatchObject({ value: "$73,000", detail: ["Sep 2026"] });
    expect(balance!.numbers[0]).toMatchObject({ value: "$12,000", input: "money" });
    expect(nsfs!.numbers[0]).toMatchObject({ value: "1", input: "count", detail: ["Sep 14, 2026"], source: "From page 3 of statement-sep.pdf, Sep 2026" });
    // a count with nothing found has no page to point at: the pages scanned instead (§16.4)
    expect(negative!.numbers[0]).toMatchObject({
      value: "0",
      source: null,
      detail: ["None found on pages 1–4 of statement-aug.pdf; pages 1–4 of statement-sep.pdf; pages 1–4 of statement-oct.pdf"],
    });
  });

  test("fewer than 3 statements, or fewer than 90 days: the card says so", () => {
    const two = periods.slice(1);
    const short = review({ proposal: proposeFigures(two), periods: two, confirmations: [], reads, emails, first: "Dana", timeZone: "America/Chicago" });
    expect(short.cards[0]!.numbers[0]!.detail).toContain("from 2 statements");
    expect(short.cards[2]!.numbers[0]!.detail).toContain("from 61 days");
  });

  test("open advances and possible stacking", () => {
    const pos = { payee: "SUMMIT RDG CAP", cadence: "daily" as const, typical_cents: 38_900, count: 20, first_date: "2026-10-12", last_date: "2026-10-30", min_gap_days: 1, max_gap_days: 3, pages: [3] };
    const withPositions = [...periods.slice(0, 2), period({ ...periods[2]!, positions: [pos] })];
    const out = review({ proposal: proposeFigures(withPositions), periods: withPositions, confirmations: [], reads, emails, first: "Dana", timeZone: "America/Chicago" });
    expect(out.cards[4]!.numbers[0]).toMatchObject({ value: "1", detail: ["$389 a business day to SUMMIT RDG CAP", "Possible stacking: a new position started Oct 12, 2026"] });
  });
});

describe("confirmed, needs a check, changed since it was confirmed", () => {
  test("none confirmed: every number with a proposal needs a check", () => {
    const out = r();
    expect(out.cards.flatMap((c) => c.numbers.map((n) => n.state.kind))).toEqual(["check", "check", "check", "check", "check", "check"]);
    expect(out).toMatchObject({ toCheck: 6, confirmed: 0, status: "6 to check · 0 of 6 confirmed" });
  });

  test("confirmed: by whom and when; the confirmed value shows, corrected or not", () => {
    const out = r([conf("avg_monthly_deposits", 8_000_000, "2026-11-03T15:00:00Z", { corrected: true }), conf("nsfs_90d", 1)]);
    const average = out.cards[0]!.numbers[0]!;
    expect(average).toMatchObject({ value: "$80,000", state: { kind: "confirmed", words: "Confirmed by maya@example.com, Nov 3, 2026 · corrected" } });
    expect(out).toMatchObject({ toCheck: 4, toType: 0, confirmed: 2 });
  });

  // Task F1-10 fix round 1 (EN745, I2, I3): a statement read after the confirmation brings the number back for a check, as Funding HQ
  // counts it; the card keeps the number confirmed then and says what the statements give now
  test("a newer read: the number confirmed then, what the statements give now, and it needs a check again", () => {
    const later = [...reads, read({ id: 4, vault_document_id: 104, read_at: "2026-11-04T15:00:00Z" })];
    const out = r([conf("avg_monthly_deposits", 8_000_000)], { reads: later });
    expect(out.cards[0]!.numbers[0]).toMatchObject({
      value: "$80,000",
      proposed: 8_233_333,
      kept: { value: 8_000_000, note: null },
      state: { kind: "recheck", words: "Statements read or removed since it was confirmed on Nov 3, 2026", now: "$82,333.33" },
    });
    expect(out.toCheck).toBe(6);
    // the same value: still back for a check (a person stamps it against the new read); no read after the confirmation: confirmed
    expect(r([conf("avg_monthly_deposits", 8_233_333)], { reads: later }).cards[0]!.numbers[0]!.state).toMatchObject({ kind: "recheck", now: "$82,333.33" });
    expect(r([conf("avg_monthly_deposits", 8_000_000)]).cards[0]!.numbers[0]!.state.kind).toBe("confirmed");
  });

  // fix round 1 (M4): a number with no proposal is still not confirmed: it counts, as one to type
  test("no number from the statements: each still to check, as one to type with Correct", () => {
    const empty = review({ proposal: proposeFigures([]), periods: [], confirmations: [], reads: [], emails, first: "Dana", timeZone: "America/Chicago" });
    expect(empty.cards[0]!.numbers[0]).toMatchObject({ value: "None proposed", proposed: null, state: { kind: "none" } });
    expect(empty).toMatchObject({ toCheck: 6, toType: 6, status: "6 to check · 0 of 6 confirmed" });
    const typed = review({ proposal: proposeFigures([]), periods: [], confirmations: [conf("nsfs_90d", 2, "2026-11-03T15:00:00Z", { corrected: true, read_ids: [] })], reads: [], emails, first: "Dana", timeZone: "America/Chicago" });
    expect(typed).toMatchObject({ toCheck: 5, toType: 5, confirmed: 1 });
  });

  // Task F1-10 fix round 1 (EN745, I2): one rule with Funding HQ: a confirmation older than the newest read saved or discarded is waiting,
  // whatever the read changed (a corrected number too); a read still waiting or failed changes nothing
  test("a corrected number after any later read or discard is back for a check, with the corrected value kept and the new one shown", () => {
    const sameNsf = [...reads, read({ id: 4, vault_document_id: 104, read_at: "2026-11-04T15:00:00Z" })];
    const extra = period({ read_id: 4, file: "statement-jul.pdf", file_sha256: "dd", period_start: "2026-07-01", period_end: "2026-07-31" });
    const corrected = conf("nsfs_90d", 2, "2026-11-03T15:00:00Z", { corrected: true });
    const out = review({ proposal: proposeFigures([...periods, extra]), periods: [...periods, extra], confirmations: [corrected], reads: sameNsf, emails, first: "Dana", timeZone: "America/Chicago" });
    expect(out.cards[2]!.numbers[0]).toMatchObject({ value: "2", state: { kind: "recheck", words: "Statements read or removed since it was corrected on Nov 3, 2026", now: "1" } });
    const discarded = [...reads, read({ id: 5, vault_document_id: 105, status: "discarded", read_at: null, discarded_at: "2026-11-05T15:00:00Z" })];
    expect(r([conf("avg_monthly_deposits", 8_000_000)], { reads: discarded }).cards[0]!.numbers[0]!.state.kind).toBe("recheck");
    const queued = [...reads, read({ id: 6, vault_document_id: 106, status: "queued", read_at: null })];
    expect(r([conf("avg_monthly_deposits", 8_000_000)], { reads: queued }).cards[0]!.numbers[0]!.state.kind).toBe("confirmed");
  });
});

describe("the figure, the sentence and the status", () => {
  test("the large number is the true monthly revenue with its months; the stated figure when 20% apart", () => {
    const out = r();
    expect(out.figure).toEqual({ value: "$82,333.33", words: "true monthly revenue, Aug–Oct 2026" });
    expect(out.sentence).toBe("Read from 3 statements. A person confirms each number before a lender sees it.");
    const stated = review({ proposal: proposeFigures(periods, { statedMonthlyCents: 12_000_000 }), periods, confirmations: [], reads, emails, first: "Dana", timeZone: "America/Chicago" });
    expect(stated.sentence).toBe("Read from 3 statements. A person confirms each number before a lender sees it. Dana stated $120,000 a month; the statements show 31% less.");
  });
});

describe("the files: what was read, what waits, what failed", () => {
  const files = [
    { id: 101, name: "statement-aug.pdf" },
    { id: 102, name: "statement-sep.pdf" },
    { id: 103, name: "statement-oct.pdf" },
    { id: 104, name: "statement-nov.pdf" },
    { id: 105, name: "photo.jpg.pdf" },
  ];
  test("each file's newest read decides; a discarded read leaves the file unread", () => {
    const rows = [
      read({}),
      read({ id: 2, vault_document_id: 102, status: "queued", read_at: null }),
      read({ id: 5, vault_document_id: 103, status: "discarded", read_at: null, discarded_at: "2026-11-02T16:00:00Z" }),
      read({ id: 6, vault_document_id: 105, status: "failed", read_at: null, error_code: "photo" }),
    ];
    expect(statementFiles(files, rows, "America/Chicago").map((f) => [f.name, f.state, f.line, f.readId])).toEqual([
      ["statement-aug.pdf", "read", "Read Nov 2, 2026 · 4 pages", 1],
      ["statement-sep.pdf", "waiting", "Waiting to be read", 2],
      ["statement-oct.pdf", "unread", "Not read yet", null],
      ["statement-nov.pdf", "unread", "Not read yet", null],
      ["photo.jpg.pdf", "failed", `Could not be read: ${READ_WORDS.photo}`, 6],
    ]);
  });

  test("a failure's words: the reader's own, the codes' own, else plain general words", () => {
    expect(readFailure("locked")).toBe(READ_WORDS.locked);
    expect(readFailure("FN006")).toBe(CODE_MESSAGES.FN006);
    expect(readFailure("AI_HTTP_500")).toBe("Something went wrong while reading. Use Read again, or type the numbers.");
  });
});

test("flags: each with its page to open, the file's own flags first", () => {
  const rows = [{ read_id: 2, kind: "nsf_not_read", page: 3, detail: "Possible NSF line not read on page 3 (1 on the page, 0 listed)." }];
  const names = new Map([[102, "statement-sep.pdf"]]);
  const list = reviewFlags({ ...proposal, flags: [{ kind: "accounts_differ", page: null, detail: "More than one account (ending 1234, 9876): check that each belongs to the business." }] }, rows, reads, names);
  // a discarded read's flags are gone with it (mutant R8)
  expect(reviewFlags({ ...proposal, flags: [] }, rows, [read({ id: 2, vault_document_id: 102, status: "discarded", read_at: null, discarded_at: "2026-11-03T15:00:00Z" })], names)).toEqual([]);
  expect(list).toEqual([
    { detail: "Possible NSF line not read on page 3 (1 on the page, 0 listed).", open: { documentId: 102, file: "statement-sep.pdf", page: 3 } },
    { detail: "More than one account (ending 1234, 9876): check that each belongs to the business.", open: null },
  ]);
});

test("every word on the cards passes the claims check and names no tool", () => {
  const out = r([conf("avg_monthly_deposits", 8_000_000)]);
  const words = [out.sentence, out.status, out.figure!.words, ...out.cards.flatMap((c) => [c.title, ...c.numbers.flatMap((n) => [n.label, n.value, n.source ?? "", ...n.detail, "words" in n.state ? n.state.words : ""])])];
  expect(words.flatMap((w) => claimProblems(w))).toEqual([]);
  expect(words.join(" ")).not.toMatch(/\b(?:AI|model|Claude|Anthropic)\b/);
});

// Fix round 1 (M5): the pages with no text layer are told where the scan's counts are (NSFs, existing advances), not on Negative days
test("pages with no text layer are said on the NSFs and Existing advances cards", () => {
  const scanned = periods.map((p) => ({ ...p, pages_scanned: [1, 2] }));
  const out = review({ proposal: proposeFigures(scanned), periods: scanned, confirmations: [], reads, emails, first: "Dana", timeZone: "America/Chicago" });
  const note = "Pages 3–4 of statement-aug.pdf have no text layer: read from the page image only";
  expect(out.cards[2]!.numbers[0]!.detail).toContain(note);
  expect(out.cards[4]!.numbers[0]!.detail).toContain(note);
  expect(out.cards[3]!.numbers[0]!.detail).not.toContain(note);
});

// Fix round 1 (concern 4): the flags a person has not looked at: every flag before any confirmation; after one, only those of reads saved
// later (and the ones across files, which such a read can change)
test("flags to look at: all before a confirmation, then only the ones a later read brings", () => {
  const rows = [{ read_id: 2, kind: "nsf_not_read", page: 3, detail: "Possible NSF line not read on page 3 (1 on the page, 0 listed)." }];
  const across = { ...proposal, flags: [{ kind: "accounts_differ" as const, page: null, detail: "More than one account" }] };
  expect(flagsToLook(across, rows, reads, [], periods)).toBe(2);
  expect(flagsToLook(across, rows, reads, [conf("nsfs_90d", 1)], periods)).toBe(0); // confirmed after every read
  const later = [...reads, read({ id: 4, vault_document_id: 104, read_at: "2026-11-04T15:00:00Z" })];
  const newRow = { read_id: 4, kind: "tiny_text", page: 1, detail: "Very small text on page 1." };
  expect(flagsToLook(across, [...rows, newRow], later, [conf("nsfs_90d", 1)], periods)).toBe(2); // the new read's flag and the new one across files
});

// Task F1-10, N4 (EN731, F1-6b re-review): once the numbers are confirmed, a later read brings back only the flags across files it made new,
// never every one again (two accounts, a gap: such flags never go away on their own)
describe("N4: flags across files after the numbers are confirmed", () => {
  const two = [
    period({}), // Aug, account 1234
    period({ read_id: 2, file: "statement-sep.pdf", file_sha256: "bb", account_last4: "9876", period_start: "2026-09-01", period_end: "2026-09-30" }),
    period({ read_id: 3, file: "statement-oct.pdf", file_sha256: "cc", period_start: "2026-10-01", period_end: "2026-10-31" }),
  ];
  const all6 = ["avg_monthly_deposits", "lowest_monthly_deposits", "avg_daily_balance", "nsfs_90d", "negative_days_90d", "positions"].map((key) => conf(key, 1));
  const withRead = (p: SavedPeriod) => [...two, p];
  const later = [...reads, read({ id: 4, vault_document_id: 104, read_at: "2026-11-04T15:00:00Z" })];
  test("the two accounts and the gap were there when the numbers were confirmed", () => {
    expect(proposeFigures(two).flags.map((f) => f.kind).sort()).toEqual(["accounts_differ", "months_gap"]);
    expect(flagsToLook(proposeFigures(two), [], reads, all6, two)).toBe(0);
  });
  test("an older statement read later, with no flag of its own and no new one across files: nothing to look at", () => {
    const july = period({ read_id: 4, file: "statement-jul.pdf", file_sha256: "dd", period_start: "2026-07-01", period_end: "2026-07-31" });
    expect(flagsToLook(proposeFigures(withRead(july)), [], later, all6, withRead(july))).toBe(0);
  });
  test("a later read that makes a new flag across files: only that one", () => {
    const may = period({ read_id: 4, file: "statement-may.pdf", file_sha256: "dd", period_start: "2026-05-01", period_end: "2026-05-31" }); // Jun and Jul missing
    expect(proposeFigures(withRead(may)).flags).toHaveLength(3);
    expect(flagsToLook(proposeFigures(withRead(may)), [], later, all6, withRead(may))).toBe(1);
  });
  test("a read behind the numbers is gone (read again): what they rested on cannot be rebuilt, so every flag across files counts", () => {
    const again = [read({ status: "discarded", read_at: null, discarded_at: "2026-11-04T14:00:00Z" }), reads[1]!, reads[2]!, read({ id: 4, vault_document_id: 101, read_at: "2026-11-04T15:00:00Z" })];
    const now = [period({ read_id: 4 }), two[1]!, two[2]!];
    expect(flagsToLook(proposeFigures(now), [], again, all6, now)).toBe(2);
  });
});

// Task F1-10, M2 and fix round 1 (EN745, I3, M5): a corrected number after Read again shows the corrected value and what the statements
// give now, in words true for a read again and a statement only disposed of; every number with a confirmation carries its value and note
describe("M2, I3, M5: a corrected number after Read again", () => {
  const corrected = conf("nsfs_90d", 2, "2026-11-03T15:00:00Z", { corrected: true, note: "One more on page 3" });
  // Read again on statement-aug: read 1 discarded, read 4 of the same file saved with the same period
  const again = [read({ status: "discarded", read_at: null, discarded_at: "2026-11-04T14:00:00Z" }), reads[1]!, reads[2]!, read({ id: 4, vault_document_id: 101, read_at: "2026-11-04T15:00:00Z" })];
  const now = [period({ read_id: 4 }), periods[1]!, periods[2]!];
  const at = (confirmations: ConfirmRow[], list = again, p = now) => review({ proposal: proposeFigures(p), periods: p, confirmations, reads: list, emails, first: "Dana", timeZone: "America/Chicago" });

  test("the corrected value kept, the statements' number now beside it, in words that are true", () => {
    const nsf = at([corrected]).cards[2]!.numbers[0]!;
    expect(nsf).toMatchObject({
      value: "2",
      proposed: 1,
      kept: { value: 2, note: "One more on page 3" },
      state: { kind: "recheck", words: "Statements read or removed since it was corrected on Nov 3, 2026", now: "1" },
    });
    expect(at([corrected]).toCheck).toBe(6);
  });
  test("only disposed of, with no new read yet: the same true words, and no number from the statements now", () => {
    const disposed = [again[0]!, reads[1]!, reads[2]!];
    const nsf = review({ proposal: proposeFigures([]), periods: [], confirmations: [corrected], reads: disposed, emails, first: "Dana", timeZone: "America/Chicago" }).cards[2]!.numbers[0]!;
    expect(nsf.state).toEqual({ kind: "recheck", words: "Statements read or removed since it was corrected on Nov 3, 2026", now: null, changed: null });
    expect(nsf.value).toBe("2");
  });
  test("every number with a confirmation carries its value and note; one with none carries nothing", () => {
    expect(at([conf("nsfs_90d", 1)]).cards[2]!.numbers[0]!.kept).toEqual({ value: 1, note: null });
    expect(at([]).cards[2]!.numbers[0]!.kept).toBeNull();
  });
  test("its words pass the claims check", () => {
    for (const words of ["Statements read or removed since it was corrected on Nov 3, 2026", "The statements now give $86,400"]) expect(claimProblems(words)).toEqual([]);
  });
});

// Task F1-8 (C471): with the proposal kept at confirm (lane 1's statement_figures.proposed, F1-2h), a number back for a check says Changed
// only when the statements now give another number than the one proposed then; the same number says so; none kept (a row from before the
// column, or nothing proposed then) keeps today's words. Every one of them still waits for a person (Funding HQ's rule, I2).
describe("C471: Changed only when the statements now give another number than the one proposed at confirm", () => {
  const later = [...reads, read({ id: 4, vault_document_id: 104, read_at: "2026-11-04T15:00:00Z" })];
  const average = (c: ConfirmRow) => r([c], { reads: later }).cards[0]!.numbers[0]!.state;
  test("another number now: Changed", () =>
    expect(average(conf("avg_monthly_deposits", 8_000_000, undefined, { proposed: 8_000_000 }))).toEqual({
      kind: "recheck",
      words: "Changed since it was confirmed on Nov 3, 2026",
      now: "$82,333.33",
      changed: true,
    }));
  test("the same number now, confirmed or corrected: not Changed, still back for a check", () => {
    expect(average(conf("avg_monthly_deposits", 8_233_333, undefined, { proposed: 8_233_333 }))).toEqual({
      kind: "recheck",
      words: "Statements read or removed since it was confirmed on Nov 3, 2026",
      now: "$82,333.33",
      changed: false,
    });
    // corrected to $80,000 when the statements gave $82,333.33, and they still do
    expect(average(conf("avg_monthly_deposits", 8_000_000, undefined, { corrected: true, proposed: 8_233_333 }))).toMatchObject({ changed: false, words: "Statements read or removed since it was corrected on Nov 3, 2026" });
  });
  test("a number proposed then and none now: Changed", () => {
    const none = review({ proposal: proposeFigures([]), periods: [], confirmations: [conf("nsfs_90d", 1, undefined, { proposed: 1 })], reads: later, emails, first: "Dana", timeZone: "America/Chicago" });
    expect(none.cards[2]!.numbers[0]!.state).toEqual({ kind: "recheck", words: "Changed since it was confirmed on Nov 3, 2026", now: null, changed: true });
  });
  test("none kept (a row from before the column, or nothing proposed then): today's words", () => {
    for (const c of [conf("avg_monthly_deposits", 8_000_000, undefined, { proposed: null }), conf("avg_monthly_deposits", 8_000_000)])
      expect(average(c)).toEqual({ kind: "recheck", words: "Statements read or removed since it was confirmed on Nov 3, 2026", now: "$82,333.33", changed: null });
  });
  test("no read since: confirmed, whatever was kept", () => expect(r([conf("avg_monthly_deposits", 8_000_000, undefined, { proposed: 1 })]).cards[0]!.numbers[0]!.state.kind).toBe("confirmed"));
  test("its words pass the claims check", () => {
    for (const words of ["Changed since it was confirmed on Nov 3, 2026", "The statements still give $82,333.33"]) expect(claimProblems(words)).toEqual([]);
  });
});

// Task F1-10 fix round 1 (EN745, I2): Funding HQ's "numbers waiting" card and the deal page's Review read the same rows by one rule,
// lane 1's figuresWaitingFrom: whatever HQ counts as waiting, the deal page counts as to check, so the two always agree
describe("I2: Funding HQ and the deal page agree on the numbers waiting", () => {
  const all6 = (at: string, over: Partial<ConfirmRow> = {}) =>
    ["avg_monthly_deposits", "lowest_monthly_deposits", "avg_daily_balance", "nsfs_90d", "negative_days_90d", "positions"].map((key) => conf(key, 1, at, over));
  const hq = (list: ReadRow[], confirmations: ConfirmRow[]) =>
    figuresWaitingFrom(
      list.filter((x) => x.status === "read" || x.status === "discarded").map((x) => ({ opportunity_id: 5, name: "Brightline", status: x.status, read_at: x.read_at, discarded_at: x.discarded_at })),
      confirmations.map((c) => ({ opportunity_id: 5, confirmed_at: c.confirmed_at })),
    )[0]?.waiting ?? 0;
  const later = read({ id: 4, vault_document_id: 104, read_at: "2026-11-04T15:00:00Z" });
  const cases: [string, ReadRow[], ConfirmRow[]][] = [
    ["none confirmed", reads, []],
    ["all six after the reads", reads, all6("2026-11-03T15:00:00Z")],
    ["all six, then a later read that moves nothing", [...reads, later], all6("2026-11-03T15:00:00Z")],
    ["all six corrected, then Read again", [read({ status: "discarded", read_at: null, discarded_at: "2026-11-04T14:00:00Z" }), reads[1]!, reads[2]!, later], all6("2026-11-03T15:00:00Z", { corrected: true })],
    ["two after the newest read, four before it", [...reads, later], [...all6("2026-11-03T15:00:00Z").slice(2), ...all6("2026-11-05T15:00:00Z").slice(0, 2)]],
    ["a read still waiting changes nothing", [...reads, read({ id: 6, vault_document_id: 106, status: "queued", read_at: null })], all6("2026-11-03T15:00:00Z")],
  ];
  test.each(cases)("%s", (_, list, confirmations) => {
    const deal = r(confirmations, { reads: list });
    expect(deal.toCheck).toBe(hq(list, confirmations));
    // and every number waiting has something to press: the statements' number to Confirm, or the kept value to Confirm again
    for (const n of deal.cards.flatMap((c) => c.numbers).filter((x) => x.state.kind !== "confirmed")) expect(n.proposed !== null || n.kept !== null, n.key).toBe(true);
  });
});

// Task F2-D (funding F-2 spec §7.2, §7.3 step 2): each open position the statements show and the list does not hold yet is offered, for a
// person to add (never added without one)
test("F2-D: the statements' payees not on the list yet, each in words with what Add to the list saves", () => {
  const open = [
    { payee: "CEDAR FUNDING", cadence: "daily" as const, typical_cents: 21_000, count: 40, first_date: "2026-09-04", last_date: "2026-10-28", min_gap_days: 1, max_gap_days: 3 },
    { payee: "Summit Ridge Cap.", cadence: "weekly" as const, typical_cents: 125_000, count: 8, first_date: "2026-08-03", last_date: "2026-10-26", min_gap_days: 7, max_gap_days: 7 },
  ];
  expect(advanceSuggestions(open, ["SUMMIT RIDGE CAP"])).toEqual([
    { payee: "CEDAR FUNDING", line: "From the statements: CEDAR FUNDING, about $210 a business day since Sep 4, 2026", payment_cents: 21_000, every: "daily", as_of: "2026-10-28" },
  ]);
  expect(advanceSuggestions(open, [])[1]!.line).toBe("From the statements: Summit Ridge Cap., about $1,250 a week since Aug 3, 2026");
  expect(advanceSuggestions([], ["CEDAR FUNDING"])).toEqual([]);
  // EN918 (I2), EN919: a statement cuts a name short; word by word, the shorter name's words are the longer's first ones, its last word
  // only a start of the longer's when it has 2 or more words; either way round
  expect(advanceSuggestions(open, ["Summit Ridge Capital", "Cedar Funding LLC"])).toEqual([]);
  expect(advanceSuggestions(open, ["Summit"]).map((s) => s.payee)).toEqual(["CEDAR FUNDING"]);
  expect(advanceSuggestions(open, ["Summit Ridge Partners"]).map((s) => s.payee)).toEqual(["CEDAR FUNDING", "Summit Ridge Cap."]);
  const one = (payee: string, listed: string) => advanceSuggestions([{ ...open[0]!, payee }], [listed]).length === 0; // true: already listed
  expect(one("SUMMIT RIDGE CAP", "Summit")).toBe(true);
  expect(one("Summit Ridge Capital", "Summit Ridge Cap")).toBe(true);
  expect(one("SUMMIT RIDGE CAPITAL", "Summit Ridge Cap")).toBe(true);
  expect(one("CAPIFY", "Cap")).toBe(false); // one word: never a start
  expect(one("SUMMIT RIDGE", "Summ")).toBe(false);
  expect(advanceSuggestions(open, ["A"])).toHaveLength(2); // "A" matches nothing
});
