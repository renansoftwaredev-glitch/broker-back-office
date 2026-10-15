import { expect, test } from "vitest";
import { earningsCsv, lineName, lineWord, onFileWords, PAYOUT_METHODS, rateWords, yearEndCsv } from "@/lib/partners/commissions";

// Task 94d: the words and spreadsheets of partner commissions. Partners read amounts and words only (EN182): never a rate, a fee, a base,
// a deal value or a payout's reference.

test("a line reads one word, for the partner and for staff", () => {
  expect(lineWord({ kind: "earned", status: "pending" }, "partner")).toBe("In review");
  expect(lineWord({ kind: "earned", status: "pending" }, "staff")).toBe("To approve");
  expect(lineWord({ kind: "earned", status: "approved" }, "partner")).toBe("Approved");
  expect(lineWord({ kind: "earned", status: "paid" }, "partner")).toBe("Paid");
  expect(lineWord({ kind: "earned", status: "void" }, "partner")).toBe("Cancelled");
  expect(lineWord({ kind: "reversal", status: "pending" }, "partner")).toBe("Reversed");
  expect(lineWord({ kind: "reversal", status: "pending" }, "staff")).toBe("Reversal to approve");
  expect(lineWord({ kind: "reversal", status: "void" }, "partner")).toBe("Cancelled");
  // fix round 1 (I2): an adjustment reads its status like any line; its name is "Adjustment" (lineName)
  expect(lineWord({ kind: "adjustment", status: "pending" }, "partner")).toBe("In review");
  expect(lineName({ kind: "adjustment", business: null })).toBe("Adjustment");
  expect(lineName({ kind: "earned", business: "Harbor Street Bakery" })).toBe("Harbor Street Bakery");
});

test("a rate in words, for staff only", () => {
  expect(rateWords({ kind: "percent", rate_bp: 1000, flat_cents: null })).toBe("10% of the fee");
  expect(rateWords({ kind: "percent", rate_bp: 1250, flat_cents: null })).toBe("12.5% of the fee");
  expect(rateWords({ kind: "flat", rate_bp: null, flat_cents: 30000 })).toBe("$300.00 for each paid fee");
  expect(rateWords(null)).toBe("No rate set");
});

test("what is on file reads what a payout still needs", () => {
  expect(onFileWords({ agreement: true, w9: true, tin: true }, true)).toEqual({ ready: true, words: "Ready for payouts" });
  expect(onFileWords({ agreement: true, w9: false, tin: true }, true)).toEqual({ ready: false, words: "Needs the W-9" });
  expect(onFileWords({ agreement: false, w9: false, tin: false }, true)).toEqual({ ready: false, words: "Needs the agreement, the W-9 and the taxpayer ID" });
  expect(onFileWords({ agreement: true, w9: false, tin: false }, false)).toEqual({ ready: false, words: "Agreement signed" });
  expect(onFileWords({ agreement: false, w9: false, tin: false }, false)).toEqual({ ready: false, words: "Agreement not signed" });
  expect(onFileWords(undefined, true)).toEqual({ ready: false, words: "Needs the agreement, the W-9 and the taxpayer ID" });
});

test("the payout methods are the database's", () => {
  expect(PAYOUT_METHODS.map(([k]) => k)).toEqual(["check", "ach", "wire", "other"]);
});

test("the partner's statement is dates, businesses, amounts and words, with a total", () => {
  const csv = earningsCsv([
    { date: "2026-10-12", business: "=Ridgeline, Auto", kind: "earned", amount_cents: 30000, status: "pending", paid_on: null },
    { date: "2026-10-01", business: "Bayview", kind: "reversal", amount_cents: -30000, status: "approved", paid_on: null },
    { date: "2026-09-20", business: "Westfield", kind: "earned", amount_cents: 42000, status: "paid", paid_on: "2026-10-01" },
    { date: "2026-09-18", business: null, kind: "adjustment", amount_cents: -2000, status: "approved", paid_on: null },
  ]);
  expect(csv).toBe(
    'Date,Business,Amount,Status,Paid on\r\n2026-10-12,"\'=Ridgeline, Auto",300.00,In review,\r\n2026-10-01,Bayview,-300.00,Reversed,\r\n2026-09-20,Westfield,420.00,Paid,2026-10-01\r\n2026-09-18,Adjustment,-20.00,Approved,\r\n' +
      "Total,,400.00,,\r\n",
  );
  expect(csv).not.toMatch(/rate|fee|base|value/i);
});

test("the year-end report is one line per partner paid in the year, with whether a taxpayer ID is on file and never its digits", () => {
  const csv = yearEndCsv(2026, [
    { name: "Northgate Accounting", code: "P-0002", paid_cents: 102000, payouts: 3, tin: true },
    { name: "Lakeshore Capital", code: "P-0001", paid_cents: 55000, payouts: 1, tin: false },
  ]);
  expect(csv).toBe(
    "Partner,Partner code,Paid in 2026,Payouts,Taxpayer ID on file\r\nLakeshore Capital,P-0001,550.00,1,No\r\nNorthgate Accounting,P-0002,1020.00,3,Yes\r\n",
  );
});
