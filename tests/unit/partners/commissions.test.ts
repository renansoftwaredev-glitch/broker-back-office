import { expect, test } from "vitest";
import { earningsCsv, firstPerson, paidWithoutLine, lineName, lineWord, onFileWords, PAYOUT_METHODS, rateWords, yearEndCsv } from "@/lib/partners/commissions";
import { bulkWords } from "@/components/funding/partner-forms";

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

// Task 92-7
test("the person a payout's documents must be signed by is the lowest id, as the database reads it (C53)", () => {
  expect(firstPerson([{ id: 9, email: "b@example.com" }, { id: 4, email: "a@example.com" }])?.email).toBe("a@example.com");
  expect(firstPerson([])).toBeNull();
});

test("sending a link to all active partners counts a partner with no one to sign in (C60)", () => {
  expect(bulkWords({ sent: 3, limited: 0, failed: 0, noSender: false, noPerson: 1 })).toBe("Sent 3 sign-in links. 1 partner has no one to sign in, so got none: add a person on its page.");
  expect(bulkWords({ sent: 2, limited: 0, failed: 0, noSender: false, noPerson: 0 })).toBe("Sent 2 sign-in links.");
});

test("paid fees with no live line: a line staff cancelled on purpose is set apart with its reason (C55)", () => {
  const referrals = [
    { id: 1, business_name: "Harbor Street Bakery", partner_id: 7, opportunity_id: 101 },
    { id: 2, business_name: "Ortega Plumbing", partner_id: 7, opportunity_id: 102 },
    { id: 3, business_name: "Live Line Co", partner_id: 7, opportunity_id: 103 },
    { id: 4, business_name: "Unpaid Co", partner_id: 7, opportunity_id: 104 },
    { id: 5, business_name: "No Commission Co", partner_id: 8, opportunity_id: 105 },
  ];
  const voids = [
    { referral_id: 2, void_reason: "Wrong partner", created_at: "2026-10-02T00:00:00Z" },
    { referral_id: 2, void_reason: "Older reason", created_at: "2026-10-01T00:00:00Z" },
  ];
  const result = paidWithoutLine(referrals, new Set([7]), new Set([101, 102, 103, 105]), new Set([3]), voids);
  expect(result.open.map((r) => r.id)).toEqual([1]);
  expect(result.cancelled).toEqual([{ ...referrals[1], reason: "Wrong partner" }]);
});
