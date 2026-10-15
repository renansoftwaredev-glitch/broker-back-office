import { describe, expect, test } from "vitest";
import { couponApplies, couponCode, invoiceTotals, lateFeeDue, lateFeeWords, type Line } from "@/lib/payments/invoice-math";

const tuneUp: Line = { description: "Furnace tune-up", quantity: 2, unit_cents: 15000, taxable: true };
const filter: Line = { description: "Filter", quantity: 1, unit_cents: 2500, taxable: false };

describe("invoiceTotals", () => {
  test("two lines, a 10% discount, a $5 coupon and two tax rates (8.875% and 1%) total exactly", () => {
    const totals = invoiceTotals({
      lines: [tuneUp, filter],
      discount: { kind: "percent", bp: 1000 },
      coupon: { kind: "fixed", cents: 500 },
      taxes: [{ label: "State", rate_ppm: 88_750 }, { label: "City", rate_ppm: 10_000 }],
    });
    // taxable base: $300.00 of $325.00, after $32.50 + $5.00 off: 30000 × 28750 / 32500 = 26538.46…
    expect(totals).toEqual({
      subtotal: 32500,
      discount: 3250,
      coupon: 500,
      taxes: [{ label: "State", rate_ppm: 88_750, cents: 2355 }, { label: "City", rate_ppm: 10_000, cents: 265 }],
      tax: 2620,
      total: 31370,
    });
  });

  test("tax rounds half up once per rate", () => {
    const totals = invoiceTotals({ lines: [{ description: "x", quantity: 1, unit_cents: 1010, taxable: true }], taxes: [{ label: "A", rate_ppm: 50_000 }, { label: "B", rate_ppm: 50_000 }] });
    expect(totals.taxes.map((t) => t.cents)).toEqual([51, 51]); // 50.5 each, half up: never one rounding of 101
    expect(totals.total).toBe(1112);
    expect(invoiceTotals({ lines: [{ description: "x", quantity: 1, unit_cents: 1009, taxable: true }], taxes: [{ label: "A", rate_ppm: 50_000 }] }).tax).toBe(50); // 50.45
  });

  test("prices that include tax: the tax is the part already inside, and the total is unchanged", () => {
    const totals = invoiceTotals({ lines: [{ description: "x", quantity: 1, unit_cents: 10_875, taxable: true }], taxes: [{ label: "State", rate_ppm: 88_750 }], taxInclusive: true });
    expect(totals).toMatchObject({ subtotal: 10_875, tax: 886, total: 10_875 }); // 10875 × 0.08875 / 1.08875 = 886.48
  });

  test("a coupon applies after the invoice discount, and discounts never go below zero", () => {
    expect(invoiceTotals({ lines: [filter], discount: { kind: "fixed", cents: 2000 }, coupon: { kind: "percent", bp: 1000 }, taxes: [] })).toMatchObject({ discount: 2000, coupon: 50, total: 450 });
    expect(invoiceTotals({ lines: [filter], discount: { kind: "fixed", cents: 9000 }, coupon: { kind: "fixed", cents: 500 }, taxes: [] })).toMatchObject({ discount: 2500, coupon: 0, total: 0 });
  });

  test("untaxed lines and no lines", () => {
    expect(invoiceTotals({ lines: [filter], taxes: [{ label: "State", rate_ppm: 88_750 }] })).toMatchObject({ tax: 0, total: 2500 });
    expect(invoiceTotals({ lines: [], taxes: [] })).toMatchObject({ subtotal: 0, total: 0 });
  });

  test("large amounts stay exact (no floating point)", () => {
    const totals = invoiceTotals({ lines: [{ description: "x", quantity: 9999, unit_cents: 9_999_999, taxable: true }], discount: { kind: "percent", bp: 333 }, taxes: [{ label: "A", rate_ppm: 88_750 }] });
    expect(Number.isSafeInteger(totals.total)).toBe(true);
    expect(totals.subtotal).toBe(99_989_990_001);
  });
});

describe("lateFeeDue", () => {
  const policy = { kind: "flat" as const, cents: 2500, grace_days: 5, every_days: 30, max_count: 2, cap_cents: 4000 };
  test("a late fee waits for the grace days and stops at the cap", () => {
    const at = (today: string, chargedCount: number, chargedCents: number) => lateFeeDue({ due: 50_000, dueOn: "2026-10-01", today, policy, chargedCount, chargedCents });
    expect(at("2026-10-06", 0, 0)).toBe(0); // 5 days late: within the grace days
    expect(at("2026-10-07", 0, 0)).toBe(2500);
    expect(at("2026-11-05", 1, 2500)).toBe(0); // the next waits 30 days
    expect(at("2026-11-06", 1, 2500)).toBe(1500); // stops at the $40.00 cap
    expect(at("2027-01-01", 2, 4000)).toBe(0); // and at the count
  });
  test("a percent of what is still due, half up; once when it does not repeat", () => {
    expect(lateFeeDue({ due: 50_000, dueOn: "2026-10-01", today: "2026-10-07", policy: { kind: "percent", bp: 150, grace_days: 5 }, chargedCount: 0, chargedCents: 0 })).toBe(750);
    expect(lateFeeDue({ due: 333, dueOn: "2026-10-01", today: "2026-10-02", policy: { kind: "percent", bp: 150, grace_days: 0 }, chargedCount: 0, chargedCents: 0 })).toBe(5); // 4.995
    expect(lateFeeDue({ due: 50_000, dueOn: "2026-10-01", today: "2027-10-01", policy: { kind: "percent", bp: 150, grace_days: 0 }, chargedCount: 1, chargedCents: 750 })).toBe(0);
    expect(lateFeeDue({ due: 0, dueOn: "2026-10-01", today: "2026-12-01", policy: { kind: "flat", cents: 100, grace_days: 0 }, chargedCount: 0, chargedCents: 0 })).toBe(0);
  });
  test("the policy in words", () => {
    expect(lateFeeWords(policy)).toBe("$25.00, 5 days after the due date, then every 30 days, at most 2 times and $40.00 in all");
    expect(lateFeeWords({ kind: "percent", bp: 150, grace_days: 0 })).toBe("1.5% of the amount still due, the day after the due date");
  });
});

describe("couponApplies", () => {
  const coupon = { kind: "fixed" as const, value: 500, active: true, starts_on: "2026-10-01", ends_on: "2026-10-31", max_redemptions: 2, limit_per_contact: 1 };
  const ctx = { today: "2026-10-15", redemptions: 0, contactRedemptions: 0 };
  test("a coupon past its end date, over its redemptions, or reused by the same contact does not apply", () => {
    expect(couponApplies(coupon, ctx)).toBe(true);
    expect(couponApplies(coupon, { ...ctx, today: "2026-11-01" })).toBe(false);
    expect(couponApplies(coupon, { ...ctx, today: "2026-09-30" })).toBe(false);
    expect(couponApplies(coupon, { ...ctx, redemptions: 2 })).toBe(false);
    expect(couponApplies(coupon, { ...ctx, contactRedemptions: 1 })).toBe(false);
    expect(couponApplies({ ...coupon, active: false }, ctx)).toBe(false);
    expect(couponApplies({ ...coupon, max_redemptions: null, limit_per_contact: null, starts_on: null, ends_on: null }, { ...ctx, redemptions: 99, contactRedemptions: 9 })).toBe(true);
  });
  test("a typed code is read without spaces and in any case", () => {
    expect(couponCode(" save5 ")).toBe("SAVE5");
    expect(couponCode("save 5")).toBeNull();
    expect(couponCode("")).toBeNull();
  });
});
