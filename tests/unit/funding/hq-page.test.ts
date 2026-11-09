// Funding HQ's page in words (Task F1-9, funding spec §17.2): the period and the owner read from the address, the header's time, the
// headline's sentence and facts (C437), each stop's line, the commissions by month, the renewals and the scorecard's rows, from the reads
// F1-2c built. Money is words only for holders of the money grant: the reads leave its keys out for everyone else, and so do these.
import { describe, expect, test } from "vitest";
import {
  asOfWords, feesLine, HQ_WORDS, headlineFacts, headlineSentence, hqOwner, hqPeriod, ledgerRows, olderLine, periodWords, phaseLine, renewalWhen,
  scoreRows,
} from "@/components/funding/hq/words";
import { claimProblems } from "@/lib/funding/claims";
import type { Part } from "@/lib/funding/headline";
import type { HqMoney, HqRoute, HqScorecard } from "@/lib/funding/hq";

const TODAY = "2026-11-09";
const phase = (over: Partial<HqRoute["phases"][number]> & Pick<HqRoute["phases"][number], "phase">): HqRoute["phases"][number] => ({
  files: 0,
  asked_cents: 0,
  stages: [],
  stuck: 0,
  oldest_days: null,
  ...over,
});
const ROUTE: HqRoute = {
  today: TODAY,
  money: true,
  open: { files: 20, asked_cents: 132_000_000 },
  phases: [],
  funded_month: { files: 3, cents: 14_250_000 },
  stuck: { files: 1, oldest: { opportunity_id: 11, name: "Mesa Verde Tile", stage: "Docs Needed", phase: "documents", days: 9, reasons: ["stage"] } },
  late_commissions: {
    files: 1,
    newest: { opportunity_id: 12, name: "Coastal Auto Glass", lender: "Lakeshore", cents: 240_000, due_on: "2026-10-30", late_on: "2026-11-05" },
  },
  needs: { new_applications: 0, message_fallbacks: 0, broker_address_missing: false, renewals: [], renewals_older: 0 },
};
// what the route gives a member without the money grant: no dollars funded, no late commission (absent, never null)
const STAFF: HqRoute = { ...ROUTE, money: false, funded_month: { files: 3 } };
delete STAFF.late_commissions;
const text = (parts: Part[][]) => parts.map((line) => line.map((p) => p.text).join("")).join(" ");

describe("the address: the scorecard's period and All processors", () => {
  test("no period: Jan 1 to today on the client's calendar", () => {
    expect(hqPeriod(undefined, undefined, TODAY)).toEqual({ from: "2026-01-01", to: TODAY, refused: false });
    expect(hqPeriod("", "", TODAY)).toEqual({ from: "2026-01-01", to: TODAY, refused: false });
  });

  test("a period of real days, in order and at most ten years, is kept", () => {
    expect(hqPeriod("2025-03-01", "2025-06-30", TODAY)).toEqual({ from: "2025-03-01", to: "2025-06-30", refused: false });
    expect(hqPeriod("2025-03-01", "2025-03-01", TODAY)).toEqual({ from: "2025-03-01", to: "2025-03-01", refused: false });
    expect(hqPeriod("2016-01-01", "2026-01-08", TODAY).refused).toBe(false); // 3,660 days, the reads' own cap
  });

  test("anything else falls back to Jan 1 to today and says so (the reads would refuse it)", () => {
    const fallback = { from: "2026-01-01", to: TODAY, refused: true };
    for (const [from, to] of [
      ["2025-06-30", "2025-03-01"], // out of order
      ["2025-02-30", "2025-03-01"], // no such day
      ["2025-3-1", "2025-03-09"], // not YYYY-MM-DD
      ["2016-01-01", "2026-01-09"], // 3,661 days
      ["2025-03-01", ""], // one end only
      ["infinity", "2025-03-01"],
    ] as const) {
      expect(hqPeriod(from, to, TODAY), `${from} to ${to}`).toEqual(fallback);
    }
  });

  test("the period in words, one year named once", () => {
    expect(periodWords({ from: "2026-01-01", to: TODAY })).toBe("Jan 1 – Nov 9, 2026");
    expect(periodWords({ from: "2025-12-01", to: "2026-02-28" })).toBe("Dec 1, 2025 – Feb 28, 2026");
  });

  test("an owner is a user id or nobody (All processors)", () => {
    expect(hqOwner("6b3f1c2a-1d4e-4f5a-9b6c-7d8e9f0a1b2c")).toBe("6b3f1c2a-1d4e-4f5a-9b6c-7d8e9f0a1b2c");
    for (const raw of [undefined, "", "mine", "6b3f1c2a", "6b3f1c2a-1d4e-4f5a-9b6c-7d8e9f0a1b2c'; drop table x"]) expect(hqOwner(raw), String(raw)).toBeNull();
  });
});

describe("the header and the headline card", () => {
  test("the date and time on the client's calendar, with its city", () => {
    const now = new Date("2026-11-06T14:40:00Z");
    expect(asOfWords(now, "America/New_York")).toBe("Nov 6, 2026, 9:40 AM · New York time");
    expect(asOfWords(now, "America/Los_Angeles")).toBe("Nov 6, 2026, 6:40 AM · Los Angeles time");
  });

  test("the sentence: dollars for money holders, a count for everyone else", () => {
    expect(headlineSentence(ROUTE)).toBe("$142,500 funded so far in November.");
    expect(headlineSentence(STAFF)).toBe("3 files funded so far in November.");
    expect(headlineSentence({ ...STAFF, funded_month: { files: 1 } })).toBe("1 file funded so far in November.");
    expect(headlineSentence({ ...ROUTE, funded_month: { files: 0, cents: 0 } })).toBe("Nothing funded yet in November.");
    expect(headlineSentence({ ...STAFF, funded_month: { files: 0 } })).toBe("Nothing funded yet in November.");
  });

  test("the facts: open files and dollars asked, the oldest stuck file in its stage (C437), the newest late commission", () => {
    expect(text(headlineFacts(7, ROUTE))).toBe(
      "20 files are open with $1,320,000 asked. One has sat 9 days in Docs Needed. Lakeshore owes a $2,400 commission, late since Nov 6, 2026.",
    );
    const facts = headlineFacts(7, ROUTE);
    expect(facts[0]!.filter((p) => p.strong).map((p) => p.text)).toEqual(["20 files", "$1,320,000"]);
  });

  test("C437: 'sat N days' only when the stage is a reason; else that reason's words from the needs-you card", () => {
    const decision: HqRoute = {
      ...ROUTE,
      stuck: { files: 3, oldest: { opportunity_id: 11, name: "Mesa Verde Tile", stage: "Submitted", phase: "lenders", days: 2, reasons: ["no_decision"] } },
    };
    expect(text(headlineFacts(7, decision))).toContain("3 are stuck. The oldest is stuck: no lender decision after the follow-up time.");
    expect(text(headlineFacts(7, decision))).not.toContain("sat");
    const both: HqRoute = { ...decision, stuck: { files: 2, oldest: { ...decision.stuck.oldest!, days: 12, stage: "Matching", reasons: ["stage", "no_decision"] } } };
    expect(text(headlineFacts(7, both))).toContain("2 are stuck. The oldest has sat 12 days in Matching.");
    const one: HqRoute = { ...decision, stuck: { files: 1, oldest: { ...decision.stuck.oldest!, days: null, reasons: ["stip"] } } };
    expect(text(headlineFacts(7, one))).toContain("One is stuck: a lender condition is overdue.");
  });

  test("the facts drop what has no data; no commission words without the money grant", () => {
    expect(text(headlineFacts(7, { ...STAFF, stuck: { files: 0, oldest: null } }))).toBe("20 files are open with $1,320,000 asked.");
    expect(text(headlineFacts(7, { ...STAFF, open: { files: 1, asked_cents: 0 }, stuck: { files: 0, oldest: null } }))).toBe("1 file is open.");
    expect(text(headlineFacts(7, { ...STAFF, open: { files: 0, asked_cents: 0 }, stuck: { files: 0, oldest: null } }))).toBe("No files are open.");
    expect(text(headlineFacts(7, STAFF))).not.toMatch(/commission|owes/);
    expect(text(headlineFacts(7, { ...ROUTE, late_commissions: { files: 0, newest: null } }))).not.toMatch(/owes/);
  });

  test("each stop's line, MC's examples", () => {
    const stages = (...list: [string, string, number][]) => list.map(([key, name, files]) => ({ key, name, files }));
    expect(phaseLine(phase({ phase: "apply", files: 5, stages: stages(["new_application", "New Application", 3], ["pre_qualified", "Pre-qualified", 2]), oldest_days: 3 }), 3)).toBe(
      "3 new, 2 pre-qualified",
    );
    expect(phaseLine(phase({ phase: "documents", files: 5, stuck: 1, oldest_days: 9, stages: stages(["docs_needed", "Docs Needed", 5]) }), 3)).toBe("1 stuck, 9 days");
    expect(phaseLine(phase({ phase: "review", files: 2, oldest_days: 3, stages: stages(["in_review", "In Review", 2]) }), 3)).toBe("oldest 3 days");
    expect(phaseLine(phase({ phase: "lenders", files: 4, oldest_days: 1, stages: stages(["matching", "Matching", 1], ["submitted", "Submitted", 3]) }), 3)).toBe(
      "1 matching, 3 sent",
    );
    expect(phaseLine(phase({ phase: "offers", files: 3, oldest_days: 1, stages: stages(["decisions_in", "Decisions In", 2], ["offer_accepted", "Offer Accepted", 1]) }), 3)).toBe(
      "2 choosing, 1 accepted",
    );
    expect(phaseLine(phase({ phase: "funded", files: 1, oldest_days: 1, stages: stages(["closing", "Closing", 1]) }), 3)).toBe("1 closing; 3 funded this month");
    expect(phaseLine(phase({ phase: "funded" }), 1)).toBe("None open; 1 funded this month");
    expect(phaseLine(phase({ phase: "review" }), 0)).toBe("None open");
    // a file that moved in today has no "oldest 0 days": its stage says where it is
    expect(phaseLine(phase({ phase: "apply", files: 1, oldest_days: 0, stages: stages(["new_application", "New Application", 1]) }), 0)).toBe("1 new");
    // a stage a client added keeps its own name
    expect(phaseLine(phase({ phase: "lenders", files: 3, stages: stages(["matching", "Matching", 1], ["waiting_on_bank", "Waiting on bank", 2]) }), 0)).toBe(
      "1 matching, 2 waiting on bank",
    );
  });
});

describe("commissions, promised and paid (money grant)", () => {
  const month = (over: Partial<HqMoney["months"][number]> & Pick<HqMoney["months"][number], "month">): HqMoney["months"][number] => ({
    files: 0, funded_cents: 0, promised_cents: 0, not_stated: 0, paid_cents: 0, late_files: 0, late_cents: 0, clawback_cents: 0, not_due_cents: 0, ...over,
  });
  const MONEY: HqMoney = {
    months: [
      month({ month: "2026-08", files: 4, funded_cents: 31_000_000, promised_cents: 1_840_000, paid_cents: 1_840_000 }),
      month({ month: "2026-09", files: 5, funded_cents: 40_200_000, promised_cents: 2_480_000, paid_cents: 2_360_000, clawback_cents: 120_000 }),
      month({ month: "2026-10", files: 5, funded_cents: 38_800_000, promised_cents: 2_160_000, paid_cents: 1_710_000, late_files: 1, late_cents: 240_000, not_due_cents: 210_000 }),
      month({ month: "2026-11", files: 2, funded_cents: 14_250_000, promised_cents: 798_000, not_due_cents: 798_000, not_stated: 1 }),
    ],
    to_invoice: { files: 3, cents: 427_500 },
  };

  test("one row a month: funded, promised (an estimate until paid, or not stated), paid with what is late, clawed back or not due", () => {
    const rows = ledgerRows(MONEY, TODAY);
    expect(rows.map((r) => [r.label, r.note, r.funded, r.promised, r.promisedNotes, r.paid, r.paidNotes.map((n) => n.text)])).toEqual([
      ["August", null, "$310,000", "$18,400", [], "$18,400", ["all"]],
      ["September", null, "$402,000", "$24,800", ["estimate"], "$23,600", ["$1,200 clawback"]],
      ["October", null, "$388,000", "$21,600", ["estimate"], "$17,100", ["$2,400 late", "$2,100 not due yet"]],
      ["November", "so far", "$142,500", "$7,980", ["estimate", "1 not stated"], "$0", ["$7,980 not due yet"]],
    ]);
    expect(rows[2]!.paidNotes[0]!.late).toBe(true);
    expect(rows[2]!.paidNotes[1]!.late).toBe(false);
  });

  test("the bars: promised over paid, on one scale, as words beside them", () => {
    const rows = ledgerRows(MONEY, TODAY);
    expect(rows.map((r) => [r.bars.promised, r.bars.paid])).toEqual([
      [74, 74],
      [100, 95],
      [87, 69],
      [32, 0],
    ]);
    expect(ledgerRows({ months: [month({ month: "2026-01", files: 1, funded_cents: 100 })], to_invoice: { files: 0, cents: 0 } }, TODAY)[0]!.bars).toEqual({ promised: 0, paid: 0 });
  });

  test("the months before the first with a file or a figure are left out; a quiet month after it stays; none at all is no rows", () => {
    const year = ledgerRows({ months: [month({ month: "2026-01" }), month({ month: "2026-02" }), ...MONEY.months.slice(0, 1), month({ month: "2026-09" }), ...MONEY.months.slice(3)], to_invoice: MONEY.to_invoice }, TODAY);
    expect(year.map((r) => [r.label, r.funded])).toEqual([
      ["August", "$310,000"],
      ["September", "$0"],
      ["November", "$142,500"],
    ]);
    expect(ledgerRows({ months: [month({ month: "2026-01" }), month({ month: "2026-02" })], to_invoice: { files: 0, cents: 0 } }, TODAY)).toEqual([]);
  });

  test("a month with only unstated commissions says so; a period over two years names them", () => {
    const rows = ledgerRows({ months: [month({ month: "2025-12", not_stated: 2 }), month({ month: "2026-01", files: 1, funded_cents: 100 })], to_invoice: { files: 0, cents: 0 } }, TODAY);
    expect(rows.map((r) => [r.label, r.promised, r.promisedNotes])).toEqual([
      ["December 2025", "Not stated", []],
      ["January 2026", "$0", []],
    ]);
  });

  test("the fees still to invoice, from the period's first month", () => {
    expect(feesLine(MONEY, "2026-01-01")).toBe("Fees to invoice from January: $4,275");
    expect(feesLine({ ...MONEY, to_invoice: { files: 0, cents: 0 } }, "2026-08-01")).toBe("Fees to invoice from August: none");
  });
});

describe("renewals coming due", () => {
  test("a check past or ahead, and the older ones counted", () => {
    expect(renewalWhen("2026-11-03", TODAY)).toBe("Check was due Nov 3, 2026");
    expect(renewalWhen(TODAY, TODAY)).toBe("Check Nov 9, 2026");
    expect(renewalWhen("2026-11-20", TODAY)).toBe("Check Nov 20, 2026");
    expect(olderLine(0)).toBeNull();
    expect(olderLine(1)).toBe("and 1 older check, more than 90 days past due");
    expect(olderLine(4)).toBe("and 4 older checks, more than 90 days past due");
  });
});

describe("the lender scorecard", () => {
  const lender = { lender_id: 1, name: "Harbor Capital", status: "active" as const, sent: 24, approved: 15, median_days_to_decision: 1, funded_files: 11 };
  const money = {
    funded_cents: 68_400_000, promised_cents: 4_104_000, not_stated: 0, paid_cents: 4_104_000, late_files: 0, late_cents: 0, short_files: 0, short_cents: 0, clawback_cents: 0,
  };

  test("the components only: approval rate with its counts, median days to a decision, files funded", () => {
    const [row] = scoreRows({ lenders: [lender] });
    expect(row).toEqual({ lenderId: 1, name: "Harbor Capital", rate: "63%", rateOf: "15 of 24", ratePercent: 63, days: "1 day", funded: "11 files" });
    const [quiet] = scoreRows({ lenders: [{ ...lender, sent: 0, approved: 0, median_days_to_decision: null, funded_files: 0 }] });
    expect([quiet!.rate, quiet!.rateOf, quiet!.ratePercent, quiet!.days, quiet!.funded]).toEqual(["No submissions", null, 0, "No decisions yet", "None"]);
    expect(scoreRows({ lenders: [{ ...lender, median_days_to_decision: 2.5 }] })[0]!.days).toBe("2.5 days");
  });

  test("money columns only when the read gave them (absent, not blank, for everyone else)", () => {
    expect(Object.keys(scoreRows({ lenders: [lender] })[0]!)).not.toContain("money");
    const [row] = scoreRows({ lenders: [{ ...lender, ...money }] } as HqScorecard);
    expect(row!.money).toEqual({ funded: "$684,000", promised: "$41,040", paid: "$41,040", lateOrShort: [], clawbacks: "None" });
    const [owed] = scoreRows({
      lenders: [{ ...lender, ...money, late_files: 1, late_cents: 240_000, short_files: 1, short_cents: 100_000, clawback_cents: 120_000, not_stated: 2, promised_cents: 0 }],
    } as HqScorecard);
    expect(owed!.money).toEqual({
      funded: "$684,000",
      promised: "Not stated",
      paid: "$41,040",
      lateOrShort: [
        { text: "$2,400 late", late: true },
        { text: "$1,000 short", late: true },
      ],
      clawbacks: "$1,200",
    });
  });
});

test("every fixed word and every built line passes the claims check (no AI, tool or vendor names, no promised results)", () => {
  const lines = [
    ...Object.values(HQ_WORDS),
    headlineSentence(ROUTE),
    headlineSentence(STAFF),
    text(headlineFacts(7, ROUTE)),
    feesLine({ months: [], to_invoice: { files: 1, cents: 100 } }, "2026-01-01"),
    olderLine(3)!,
    renewalWhen("2026-11-03", TODAY),
    phaseLine(phase({ phase: "funded", files: 1, stages: [{ key: "closing", name: "Closing", files: 1 }] }), 2),
  ];
  for (const line of lines) expect(claimProblems(line), line).toEqual([]);
  for (const line of lines) expect(line).not.toMatch(/registration|state deadline|guarantee|pre-approved/i);
});
