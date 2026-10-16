// Task 100b: a deposit is the client's percent of the deal's value, never more than the state allows (template research 3.6).
import { expect, test } from "vitest";
import { DEFAULT_DEPOSIT_BP, DEPOSIT_CAPS, depositCents } from "@/lib/payments/deposit-caps";

test("California: the lesser of $1,000 or 10%", () => {
  expect(depositCents(500_000, 3000, "CA")).toBe(50_000); // 30% asked of $5,000: 10% is $500
  expect(depositCents(2_000_000, 3000, "CA")).toBe(100_000); // 10% of $20,000 is $2,000: $1,000 is less
  expect(depositCents(500_000, 500, "CA")).toBe(25_000); // under the cap, the client's own percent
});

test("Maryland and Pennsylvania: one third", () => {
  for (const state of ["MD", "PA"]) {
    expect(depositCents(900_000, 5000, state)).toBe(299_970); // 33.33% of $9,000
    expect(depositCents(900_000, 2500, state)).toBe(225_000);
  }
});

// Fix round 1 (M2): under a cap the cents round down, so the deposit never passes the cap by half a cent
test("under a cap the deposit rounds down: 10% of $9,999.95 is $999.99", () => {
  expect(depositCents(999_995, 1000, "CA")).toBe(99_999);
  expect(depositCents(999_995, 3000, "CA")).toBe(99_999);
  expect(depositCents(999_995, 1000, null)).toBe(99_999);
  expect(depositCents(100_001, 5000, "MD")).toBe(33_330); // 33.33% of $1,000.01 is $333.3033…
  expect(depositCents(999_995, 1000, "TX")).toBe(100_000); // no cap: half up
});

test("a state with no cap here takes the client's percent; no state takes the strictest cap", () => {
  expect(depositCents(2_000_000, 3000, "TX")).toBe(600_000);
  expect(depositCents(2_000_000, 3000, null)).toBe(100_000);
});

test("the default is inside every cap, and every cap names its source", () => {
  for (const [state, cap] of Object.entries(DEPOSIT_CAPS)) {
    expect(DEFAULT_DEPOSIT_BP, state).toBeLessThanOrEqual(cap.maxBp);
    expect(cap.source, state).toMatch(/https:\/\//);
  }
  expect(depositCents(1_001, DEFAULT_DEPOSIT_BP, "TX")).toBe(100); // rounded half up to the cent
});
