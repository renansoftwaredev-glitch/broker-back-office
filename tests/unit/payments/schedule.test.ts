import { describe, expect, it } from "vitest";
import { issueDate, nextIssueDate, splitInstallments, splitProblem } from "@/lib/payments/schedule";

const sum = (rows: { amount_cents: number }[]) => rows.reduce((total, row) => total + row.amount_cents, 0);

describe("splitInstallments", () => {
  it("installments add up exactly", () => {
    for (const total of [1000, 1001, 99_999, 313_70, 100_000_000_000]) {
      for (const count of [2, 3, 7, 12]) {
        const rows = splitInstallments(total, { count, firstDue: "2026-10-15", everyDays: 30 });
        expect(sum(rows)).toBe(total);
        expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
      }
    }
  });

  it("a 30% deposit rounds and the rest splits evenly", () => {
    expect(splitInstallments(300_000, { deposit: { percent_bp: 3000 }, count: 2, firstDue: "2026-10-15", everyDays: 30 })).toEqual([
      { seq: 1, due_on: "2026-10-15", amount_cents: 90_000 },
      { seq: 2, due_on: "2026-11-14", amount_cents: 105_000 },
      { seq: 3, due_on: "2026-12-14", amount_cents: 105_000 },
    ]);
    // 30% of $313.75 is $94.125: half up to $94.13; $219.62 left in two is $109.81 each
    const odd = splitInstallments(31_375, { deposit: { percent_bp: 3000 }, count: 2, firstDue: "2026-10-15", everyDays: 14 });
    expect(odd.map((r) => r.amount_cents)).toEqual([9413, 10981, 10981]);
    // the remainder goes to the last: $100.00 in three is 33.33, 33.33, 33.34
    expect(splitInstallments(10_000, { count: 3, firstDue: "2026-10-15", everyDays: 7 }).map((r) => [r.due_on, r.amount_cents])).toEqual([
      ["2026-10-15", 3333],
      ["2026-10-22", 3333],
      ["2026-10-29", 3334],
    ]);
  });

  it("says what is wrong with a plan", () => {
    expect(splitProblem(300_000, { deposit: { percent_bp: 3000 }, count: 2, firstDue: "2026-10-15", everyDays: 30 })).toBeNull();
    expect(splitProblem(300_000, { count: 1, firstDue: "2026-10-15", everyDays: 30 })).toMatch(/at least 2/);
    expect(splitProblem(300_000, { deposit: { percent_bp: 10_000 }, count: 1, firstDue: "2026-10-15", everyDays: 30 })).toMatch(/deposit/i);
    expect(splitProblem(300_000, { count: 25, firstDue: "2026-10-15", everyDays: 30 })).toMatch(/24/);
    expect(splitProblem(300_000, { count: 2, firstDue: "2026-10-15", everyDays: 0 })).toMatch(/days/);
    expect(splitProblem(2, { count: 3, firstDue: "2026-10-15", everyDays: 30 })).toMatch(/\$0\.01/);
    expect(splitProblem(300_000, { count: 2, firstDue: "2026-13-01", everyDays: 30 })).toMatch(/date/);
  });
});

describe("nextIssueDate", () => {
  it("monthly on the 31st falls on Feb 28 and Apr 30", () => {
    const rule = { frequency: "monthly", interval: 1, anchor: "2027-01-31" } as const;
    expect(nextIssueDate(rule, "2027-01-31")).toBe("2027-02-28");
    expect(nextIssueDate(rule, "2027-02-28")).toBe("2027-03-31");
    expect(nextIssueDate(rule, "2027-03-31")).toBe("2027-04-30");
    expect(issueDate({ ...rule, anchor: "2028-01-31" }, 1)).toBe("2028-02-29"); // a leap year
  });

  it("weekly, yearly and every n days count from the first date", () => {
    expect(nextIssueDate({ frequency: "weekly", interval: 2, anchor: "2026-10-15" }, "2026-10-15")).toBe("2026-10-29");
    expect(nextIssueDate({ frequency: "yearly", interval: 1, anchor: "2028-02-29" }, "2028-02-29")).toBe("2029-02-28");
    expect(nextIssueDate({ frequency: "every_n_days", interval: 10, anchor: "2026-10-15" }, "2026-10-20")).toBe("2026-10-25");
    expect(nextIssueDate({ frequency: "monthly", interval: 3, anchor: "2026-10-15" }, "2026-09-01")).toBe("2026-10-15");
  });
});
