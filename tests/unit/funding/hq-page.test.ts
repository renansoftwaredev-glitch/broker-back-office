// Funding HQ's page in words (Task F1-9, funding spec §17.2): the period and the owner read from the address, the header's time, the
// headline's sentence and facts (C437), each stop's line, the commissions by month, the renewals and the scorecard's rows, from the reads
// F1-2c built. Money is words only for holders of the money grant: the reads leave its keys out for everyone else, and so do these.
import { describe, expect, test } from "vitest";
import { scoreColumns } from "@/components/funding/hq/scorecard";
import {
  asOfWords, type FeeOwed, feesOwedCard, feesOwedRows, figuresCard, HQ_WORDS, headlineFacts, headlineSentence, hqOwner, hqPeriod, ledgerRows, nextProgram, olderLine, periodWords, phaseLine,
  renewalWhen, scoreRows, upkeepLines, withFigures,
} from "@/components/funding/hq/words";
import { claimProblems } from "@/lib/funding/claims";
import type { Part } from "@/lib/funding/headline";
import { type HqMoney, type HqRoute, type HqScorecard, hqNeeds, type LenderStat } from "@/lib/funding/hq";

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
    expect(hqPeriod("0001-01-01", "0001-12-31", TODAY).refused).toBe(false); // the first day Postgres takes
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
      ["0000-01-01", "0000-12-31"], // fix round 1 M1: Postgres has no year 0 ("date/time field value out of range")
      ["0000-12-31", "0001-01-01"],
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

  // UI-1 (EN858), fix round 1 (EN860, M1): the open files' count opens a board whose count matches it: one board when it holds every open
  // file, else a count per funding pipeline, each with its own link; no files, no link
  test("the open files' count links to the board that holds them, or splits by pipeline", () => {
    const business = { href: "/clients/7/pipelines?pipeline=3", files: 20, word: "business" };
    const personal = { href: "/clients/7/pipelines?pipeline=4", files: 0, word: "personal" };
    expect(headlineFacts(7, ROUTE, [business, personal])[0]![0]).toEqual({ text: "20 files", strong: true, href: business.href });
    const one = { ...STAFF, open: { files: 1, asked_cents: 0 }, stuck: { files: 0, oldest: null } };
    expect(headlineFacts(7, one, [{ ...personal, files: 1 }, { ...business, files: 0 }])[0]![0]).toEqual({ text: "1 file", strong: true, href: personal.href });
    const split = headlineFacts(7, ROUTE, [{ ...business, files: 14 }, { ...personal, files: 6 }]);
    expect(text(split)).toContain("20 files are open (14 business, 6 personal) with $1,320,000 asked.");
    expect(split[0]!.filter((p) => p.href).map((p) => [p.text, p.href])).toEqual([["14 business", business.href], ["6 personal", personal.href]]);
    const none = { ...STAFF, open: { files: 0, asked_cents: 0 }, stuck: { files: 0, oldest: null } };
    expect(headlineFacts(7, none, [{ ...business, files: 0 }, personal]).flat().some((p) => p.href)).toBe(false);
    expect(headlineFacts(7, ROUTE).flat().some((p) => p.href)).toBe(false);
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
    // Task QF-4 (QA-2 SC11): big counts keep their thousands separator ("1157 files are open. 1112 are stuck." before)
    const many: HqRoute = { ...decision, open: { ...decision.open, files: 1157 }, stuck: { ...decision.stuck, files: 1112 } };
    expect(text(headlineFacts(7, many))).toContain("1,157 files are open");
    expect(text(headlineFacts(7, many))).toContain("1,112 are stuck.");
    expect(headlineSentence({ ...STAFF, funded_month: { files: 2048 } })).toBe("2,048 files funded so far in November.");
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
    // Task QF-4 (QA-2 SC11): big counts keep their thousands separator (the volume run's Apply stop said "1157 new")
    expect(phaseLine(phase({ phase: "apply", files: 1157, oldest_days: 0, stages: stages(["new_application", "New Application", 1157]) }), 3)).toBe("1,157 new");
    expect(phaseLine(phase({ phase: "documents", files: 1500, stuck: 1112, oldest_days: 40, stages: stages(["docs_needed", "Docs Needed", 1500]) }), 3)).toBe("1,112 stuck, 40 days");
    expect(phaseLine(phase({ phase: "funded" }), 2048)).toBe("None open; 2,048 funded this month");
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

});

// F2-A (funding F-2 spec §5.2 (g), §5.4): Fees owed replaces "Fees to invoice from ...", money-grant holders only (the page reads
// funding_fees_owed for them alone); the needs-you card counts the fees late or not billed yet
describe("Fees owed", () => {
  const owed = (over: Partial<FeeOwed>): FeeOwed => ({
    fee_id: 1, opportunity_id: 31, business: "Brightline", status: "invoiced", amount_cents: 600_000, late_fee_cents: 0, paid_cents: null, owed_cents: 600_000,
    due_on: "2026-11-25", invoiced_on: "2026-11-23", late_days: 0, late_so_far_cents: 0, ...over,
  });
  const late = owed({ fee_id: 3, late_days: 3, late_so_far_cents: 7500 });
  const unbilled = owed({ fee_id: 2, opportunity_id: 32, business: "Lakeshore", status: "to_invoice", amount_cents: 420_000, owed_cents: 420_000, invoiced_on: null });

  test("a row: the business, the fee, due or late or not billed, the late fee so far, and its next action on the deal", () => {
    expect(feesOwedRows(7, [owed({}), late, unbilled, owed({ fee_id: 4, due_on: null })])).toEqual([
      { key: 1, business: "Brightline", fee: "$6,000 fee", when: "Due Nov 25, 2026", late: null, action: { label: "Mark paid", href: "/clients/7/opportunities/31#phase-funded" } },
      { key: 3, business: "Brightline", fee: "$6,000 fee", when: "Late 3 business days", late: "Late fee so far $75 · not added yet", action: { label: "Mark paid", href: "/clients/7/opportunities/31#phase-funded" } },
      { key: 2, business: "Lakeshore", fee: "$4,200 fee", when: "Not billed yet", late: null, action: { label: "Record the bill you sent", href: "/clients/7/opportunities/32#phase-funded" } },
      { key: 4, business: "Brightline", fee: "$6,000 fee", when: "No due date", late: null, action: { label: "Mark paid", href: "/clients/7/opportunities/31#phase-funded" } },
    ]);
    // fix round 1 (EN894, minor 6): the fee itself paid, its late fee still owed: Part paid, as the headline and the Money section say
    expect(feesOwedRows(7, [owed({ late_days: 1, late_so_far_cents: 2500, late_fee_cents: 2500, paid_cents: 600_000, owed_cents: 2500 })])[0]).toMatchObject({
      fee: "$6,000 fee · $25 owed", when: "Part paid", late: "Late fee so far $25",
    });
    expect(feesOwedRows(7, [])).toEqual([]);
  });

  test("the card counts the fees late or not billed yet, and names the most pressing", () => {
    expect(feesOwedCard([owed({}), unbilled, late])).toEqual({
      key: "fees-owed", kind: "overdue_work", tone: "warning", who: "Fees owed", title: "2 fees to bill or collect", sentence: "Brightline's $6,000 fee is 3 business days late.",
      action: { label: "See the fees", href: "#fees-owed" },
    });
    expect(feesOwedCard([unbilled])).toMatchObject({ tone: "info", title: "1 fee to bill or collect", sentence: "Lakeshore's $4,200 fee is not billed yet." });
    expect(feesOwedCard([owed({})])).toBeNull(); // billed and not late: nothing to do yet
    expect(feesOwedCard([])).toBeNull();
  });

  test("its words", () => {
    expect([HQ_WORDS.feesOwed, HQ_WORDS.feesOwedLead, HQ_WORDS.feesOwedEmpty]).toEqual(["Fees owed", "Fees from funded files not paid yet, oldest due first.", "No fee is waiting for payment."]);
    // fix round 1 (EN894, minor 10): the late fee so far has its one-line meaning on the list
    expect(HQ_WORDS.lateMeaning).toBe("Late fee so far: the business days late times the agreed late fee, up to its cap. It is owed once added on the deal.");
    expect(claimProblems(HQ_WORDS.lateMeaning)).toEqual([]);
    for (const words of [...feesOwedRows(7, [late, unbilled]).flatMap((r) => [r.fee, r.when, r.late ?? "", r.action.label]), feesOwedCard([late])!.sentence, feesOwedCard([late])!.title]) {
      expect(claimProblems(words), words).toEqual([]);
    }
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
    olderLine(3)!,
    renewalWhen("2026-11-03", TODAY),
    phaseLine(phase({ phase: "funded", files: 1, stages: [{ key: "closing", name: "Closing", files: 1 }] }), 2),
  ];
  for (const line of lines) expect(claimProblems(line), line).toEqual([]);
  for (const line of lines) expect(line).not.toMatch(/registration|state deadline|guarantee|pre-approved/i);
});

// Fix round 1 (EN719)

describe("I2: next lender to join, from Programs' Open now group in its own order", () => {
  type Program = Parameters<typeof nextProgram>[0][number];
  const program = (id: number, over: Partial<Program> = {}): Program => ({ id, name: `Program ${id}`, opportunity_id: null, lender: { name: `Lender ${id}`, status: "prospect" }, ...over });

  test("the first program whose application is not started and whose lender is a prospect, and how many more such", () => {
    expect(nextProgram([program(1), program(2), program(3)])).toEqual({ program: { id: 1, name: "Program 1", lender: "Lender 1" }, more: 2 });
    expect(nextProgram([program(3), program(1)]).program?.id).toBe(3); // Programs' order, never re-sorted
  });

  test("never a started program, nor a lender the client is applying to, works with, has paused or offboarded", () => {
    const skipped: [string, Program][] = [
      ["started", program(1, { opportunity_id: 99 })],
      ...(["applying", "active", "paused", "offboarded"] as const).map((status): [string, Program] => [status, program(1, { lender: { name: "Lakeshore", status } })]),
    ];
    for (const [why, p] of skipped) expect(nextProgram([p, program(2)]), why).toEqual({ program: { id: 2, name: "Program 2", lender: "Lender 2" }, more: 0 });
  });

  test("a program whose lender row the viewer cannot read names itself; none to offer is none", () => {
    expect(nextProgram([program(4, { lender: null })])).toEqual({ program: { id: 4, name: "Program 4", lender: "Program 4" }, more: 0 });
    expect(nextProgram([program(1, { opportunity_id: 9 })])).toEqual({ program: null, more: 0 });
    expect(nextProgram([])).toEqual({ program: null, more: 0 });
  });
});

describe("M4: lender upkeep, money figures only for money-grant holders", () => {
  const stat = (over: Partial<LenderStat>): LenderStat => ({
    lender_id: 1, name: "Lakeshore", status: "active", has_active_agreement: true, submitted: 0, approved: 0, offers: 0, funded: 0, withdrawn: 0,
    median_days_to_decision: null, median_days_to_funding: null, stips_per_deal: null, decline_codes: {}, last_contact_on: "2026-11-01", next_review_on: null,
    volume_minimum_cents: 5_000_000, funded_30d_cents: 1_200_000, open_commissions: 0, ...over,
  });
  const profile = { insurance_expires_on: "2026-11-20" };

  test("a holder reads the lender's 30-day funded dollars against its minimum", () => {
    expect(upkeepLines([stat({})], profile, TODAY, true).map((u) => u.text)).toEqual([
      "$12,000 funded with Lakeshore in the last 30 days, below the agreement's volume minimum of $50,000",
      "Insurance expires Nov 20, 2026",
    ]);
  });

  test("everyone else reads that it is below the minimum, with no dollar; the other upkeep lines are the same", () => {
    const lines = upkeepLines([stat({ last_contact_on: null })], profile, TODAY, false);
    expect(lines.map((u) => [u.lender, u.lenderId, u.text])).toEqual([
      ["Lakeshore", 1, "No contact with Lakeshore on record"],
      ["Lakeshore", 1, "Funding with Lakeshore in the last 30 days is below the agreement's volume minimum"],
      [null, null, "Insurance expires Nov 20, 2026"],
    ]);
    for (const line of lines) expect(line.text).not.toMatch(/\$|\d{2},\d{3}/);
    expect(upkeepLines([stat({ funded_30d_cents: 5_000_000 })], { insurance_expires_on: null }, TODAY, false)).toEqual([]); // at the minimum: no line
    expect(upkeepLines([stat({ status: "paused" })], { insurance_expires_on: null }, TODAY, false)).toEqual([]); // active lenders only, as upkeepAlerts
  });
});

describe("M5: on a phone every scorecard value keeps its label", () => {
  const quiet = scoreRows({
    lenders: [{ lender_id: 1, name: "Quiet", status: "active", sent: 0, approved: 0, median_days_to_decision: null, funded_files: 0, funded_cents: 0, promised_cents: 0, not_stated: 0, paid_cents: 0, late_files: 0, late_cents: 0, short_files: 0, short_cents: 0, clawback_cents: 0 }],
  } as HqScorecard)[0]!;

  test("every column but the lender's name says what its value is on the phone's line, \"None\" never bare", () => {
    for (const money of [true, false]) {
      for (const column of scoreColumns(7, money).filter((c) => c.phone !== "title")) {
        const unit = typeof column.unit === "function" ? column.unit(quiet) : column.unit;
        expect(unit, String(column.header)).toBeDefined();
      }
    }
    const late = scoreColumns(7, true).find((c) => c.header === "Late or short")!;
    expect(typeof late.unit === "function" ? late.unit(quiet) : late.unit).toBe("late or short");
  });
});

// Task F1-10 (§17.2 item 3, F1-3b's figuresWaiting): numbers waiting to be confirmed, one card for the file that has waited longest, with one
// action that opens that deal's Review; placed in the spec's order, before a missing business address
describe("numbers waiting to be confirmed (F1-10)", () => {
  const waiting = [
    { opportunity_id: 31, name: "Brightline Plumbing", waiting: 6, since: "2026-11-03T03:00:00Z" },
    { opportunity_id: 32, name: "Coastal Auto Glass", waiting: 1, since: "2026-11-05T15:00:00Z" },
  ];
  test("the oldest file waiting: how many numbers, since when on the client's calendar, how many more files; Review the numbers", () => {
    expect(figuresCard(7, waiting, "America/Chicago")).toEqual({
      key: "figures-31",
      kind: "overdue_work",
      tone: "info",
      who: "Statement numbers",
      title: "Brightline Plumbing",
      sentence: "6 numbers wait to be confirmed since Nov 2, 2026. 1 more file waits.",
      action: { label: "Review the numbers", href: "/clients/7/opportunities/31#phase-review" },
    });
    expect(figuresCard(7, waiting.slice(1), "America/Chicago")?.sentence).toBe("1 number waits to be confirmed since Nov 5, 2026.");
  });
  test("nothing waiting: no card", () => expect(figuresCard(7, [], "America/Chicago")).toBeNull());
  test("in §17.2's order: after the other needs, before a missing business address; nothing added without a card", () => {
    const card = figuresCard(7, waiting, "America/Chicago")!;
    const needs = hqNeeds(7, { ...ROUTE, needs: { ...ROUTE.needs, message_fallbacks: 2, broker_address_missing: true } });
    expect(withFigures(needs, card).map((n) => n.key)).toEqual(["stuck-11", "late-12", "message-fallbacks", "figures-31", "broker-address"]);
    expect(withFigures(needs.slice(0, 2), card).map((n) => n.key)).toEqual(["stuck-11", "late-12", "figures-31"]);
    expect(withFigures(needs, null)).toEqual(needs);
  });
  test("its words pass the claims check and name no tool", () => {
    const card = figuresCard(7, waiting, "America/Chicago")!;
    for (const words of [card.who!, card.sentence, card.action.label]) expect(claimProblems(words), words).toEqual([]);
  });
});

test("fix round 1's words pass the claims check", () => {
  const lines = [
    "Funding with Lakeshore in the last 30 days is below the agreement's volume minimum",
    HQ_WORDS.join,
    HQ_WORDS.joinLead,
  ];
  expect(HQ_WORDS.joinLead).toBe("Its requirements match your broker profile."); // UI-1: no "entry gates"
  for (const line of lines) expect(claimProblems(line), line).toEqual([]);
});
