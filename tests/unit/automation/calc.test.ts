// "Calculate a value" (Task 76): one operation on a number, money or date field. Money stays whole cents (no float ever decides a cent),
// a month or year added to the 29th-31st lands on the month's last day when that day does not exist, and nothing that is not a number
// (NaN, Infinity) or a calendar day is ever the answer.
import { describe, expect, test } from "vitest";
import { CALC_OPS, type CalcOp, calcSentence, calculate, opsFor } from "@/lib/automation/calc";

test.each([
  ["2026-01-31", "add_months", 1, "2026-02-28"],
  ["2028-01-31", "add_months", 1, "2028-02-29"],
  ["2026-03-15", "add_years", 1, "2027-03-15"],
  ["2026-03-01", "subtract_days", 1, "2026-02-28"],
])("%s %s %d is %s", (value, op, amount, expected) => expect(calculate({ type: "date", value, op: op as CalcOp, amount })).toEqual({ ok: true, value: expected }));

test.each([
  ["2028-02-29", "add_years", 1, "2029-02-28"],
  ["2026-08-31", "add_months", 6, "2027-02-28"],
  ["2026-12-31", "add_days", 1, "2027-01-01"],
  ["2026-03-31", "subtract_months", 1, "2026-02-28"],
  ["2026-01-15", "subtract_years", 2, "2024-01-15"],
  ["2026-05-31", "add_months", 13, "2027-06-30"],
  ["2026-05-10", "add_months", 0, "2026-05-10"],
])("more dates: %s %s %d is %s", (value, op, amount, expected) => expect(calculate({ type: "date", value, op: op as CalcOp, amount })).toEqual({ ok: true, value: expected }));

test("money stays whole cents: 1000 cents divided by 3 is 333", () => expect(calculate({ type: "money", value: 1000, op: "divide", amount: 3 })).toEqual({ ok: true, value: 333 }));

describe("money", () => {
  test("adds and takes away whole cents", () => {
    expect(calculate({ type: "money", value: 12_500, op: "add", amount: 5_000 })).toEqual({ ok: true, value: 17_500 });
    expect(calculate({ type: "money", value: 12_500, op: "subtract", amount: 5_000 })).toEqual({ ok: true, value: 7_500 });
  });

  test("rounds half away from zero, from the exact decimal, never the float", () => {
    expect(calculate({ type: "money", value: 2_000, op: "divide", amount: 3 })).toEqual({ ok: true, value: 667 });
    expect(calculate({ type: "money", value: 1_001, op: "divide", amount: 2 })).toEqual({ ok: true, value: 501 });
    expect(calculate({ type: "money", value: -1_001, op: "divide", amount: 2 })).toEqual({ ok: true, value: -501 });
    // 100 x 1.005 is 100.5 exactly; as floats it is 100.49999999999999, which Math.round would take down to 100
    expect(100 * 1.005).toBeLessThan(100.5);
    expect(calculate({ type: "money", value: 100, op: "multiply", amount: 1.005 })).toEqual({ ok: true, value: 101 });
    expect(calculate({ type: "money", value: 1_005, op: "multiply", amount: 1.1 })).toEqual({ ok: true, value: 1_106 });
    expect(calculate({ type: "money", value: 10_000, op: "multiply", amount: 1.075 })).toEqual({ ok: true, value: 10_750 });
    expect(calculate({ type: "money", value: 333, op: "multiply", amount: 0.5 })).toEqual({ ok: true, value: 167 });
  });

  test("a result too large to keep as cents does not fit the field", () => {
    expect(calculate({ type: "money", value: Number.MAX_SAFE_INTEGER, op: "multiply", amount: 2 })).toEqual({ ok: false, code: "CALC_TYPE" });
  });
});

describe("numbers", () => {
  test("decimals read as written: 0.1 + 0.2 is 0.3", () => {
    expect(calculate({ type: "number", value: 0.1, op: "add", amount: 0.2 })).toEqual({ ok: true, value: 0.3 });
    expect(calculate({ type: "number", value: 10, op: "divide", amount: 4 })).toEqual({ ok: true, value: 2.5 });
    expect(calculate({ type: "number", value: 1, op: "divide", amount: 3 })).toEqual({ ok: true, value: 0.3333333333 });
    expect(calculate({ type: "number", value: 7, op: "subtract", amount: 9 })).toEqual({ ok: true, value: -2 });
    expect(calculate({ type: "number", value: 1.5e-7, op: "multiply", amount: 2 })).toEqual({ ok: true, value: 3e-7 });
  });

  test("a result too large for a number does not fit the field (never Infinity)", () => {
    expect(calculate({ type: "number", value: 1e308, op: "multiply", amount: 10 })).toEqual({ ok: false, code: "CALC_TYPE" });
  });
});

test("dividing by zero is CALC_DIVIDE_BY_ZERO; an empty source value is MISSING_VALUE", () => {
  expect(calculate({ type: "money", value: 1_000, op: "divide", amount: 0 })).toEqual({ ok: false, code: "CALC_DIVIDE_BY_ZERO" });
  expect(calculate({ type: "number", value: 5, op: "divide", amount: 0 })).toEqual({ ok: false, code: "CALC_DIVIDE_BY_ZERO" });
  expect(calculate({ type: "number", value: null, op: "add", amount: 1 })).toEqual({ ok: false, code: "MISSING_VALUE" });
  expect(calculate({ type: "date", value: null, op: "add_days", amount: 1 })).toEqual({ ok: false, code: "MISSING_VALUE" });
  expect(calculate({ type: "date", value: "", op: "add_days", amount: 1 })).toEqual({ ok: false, code: "MISSING_VALUE" });
});

test("a date operation on a money field is CALC_TYPE", () => {
  expect(calculate({ type: "money", value: 1_000, op: "add_months", amount: 1 })).toEqual({ ok: false, code: "CALC_TYPE" });
  // and the reverse, and values that are not what the field's type holds
  expect(calculate({ type: "date", value: "2026-01-31", op: "add", amount: 1 })).toEqual({ ok: false, code: "CALC_TYPE" });
  expect(calculate({ type: "number", value: "12", op: "add", amount: 1 })).toEqual({ ok: false, code: "CALC_TYPE" });
  expect(calculate({ type: "date", value: "2026-02-30", op: "add_days", amount: 1 })).toEqual({ ok: false, code: "CALC_TYPE" });
  expect(calculate({ type: "date", value: "2026-01-31", op: "add_months", amount: 1.5 })).toEqual({ ok: false, code: "CALC_TYPE" });
  expect(calculate({ type: "date", value: "9999-12-31", op: "add_days", amount: 1 })).toEqual({ ok: false, code: "CALC_TYPE" });
  expect(calculate({ type: "number", value: 1, op: "add", amount: Number.NaN })).toEqual({ ok: false, code: "CALC_TYPE" });
});

test("the operations offered follow the field's type", () => {
  expect(opsFor("date")).toEqual(["add_days", "add_months", "add_years", "subtract_days", "subtract_months", "subtract_years"]);
  expect(opsFor("money")).toEqual(["add", "subtract", "multiply", "divide"]);
  expect(opsFor("number")).toEqual(opsFor("money"));
  expect(opsFor(undefined)).toEqual([...CALC_OPS]);
});

test("the card reads as a sentence", () => {
  const field = (label: string, type: string) => ({ label, type });
  expect(calcSentence("add_months", 6, field("Next service date", "date"))).toBe("Add 6 months to Next service date");
  expect(calcSentence("add_days", 1, field("Next service date", "date"))).toBe("Add 1 day to Next service date");
  expect(calcSentence("subtract_years", 2, field("Renewal", "date"))).toBe("Subtract 2 years from Renewal");
  expect(calcSentence("add", 5_000, field("Balance", "money"))).toBe("Add $50.00 to Balance");
  expect(calcSentence("subtract", 5_000, field("Balance", "money"))).toBe("Subtract $50.00 from Balance");
  expect(calcSentence("multiply", 1.5, field("Balance", "money"))).toBe("Multiply Balance by 1.5");
  expect(calcSentence("divide", 3, field("Visits", "number"))).toBe("Divide Visits by 3");
  expect(calcSentence("add", 2, field("Visits", "number"))).toBe("Add 2 to Visits");
  expect(calcSentence("add", { label: "Deposit" }, field("Balance", "money"))).toBe("Add the value of Deposit to Balance");
  expect(calcSentence("add_months", { label: "Term" }, field("Renewal", "date"))).toBe("Add as many months as Term to Renewal");
});
