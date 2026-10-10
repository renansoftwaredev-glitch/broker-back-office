import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { DEAL_FACT_FIELDS, dealFacts, submissionLenderIds } from "@/lib/funding/deal-facts";

// The deal's facts for lender matching (Funding Task 24, carry 10): the funding pack's own field keys, money in cents, the credit range as
// the pack's option string.
const pack = JSON.parse(readFileSync("packs/overlays/funding.json", "utf8")) as { fields: { object: string; key: string; type: string; options?: string[] }[] };
const dealFields = new Map(pack.fields.filter((f) => f.object === "opportunity").map((f) => [f.key, f]));

test("dealFacts reads the stated figures in cents and the range text", () => {
  const custom = {
    product: "Merchant cash advance", amount_requested: 5_000_050, months_in_business: 18, monthly_revenue_stated: 2_500_000,
    avg_monthly_deposits: 2_400_000, nsfs_90d: 2, negative_days_90d: 3, avg_daily_balance: 310_000, positions: 1, entity_type: "LLC",
    state: "TX", industry: "Restaurants", open_bankruptcy: false, credit_range_stated: "650-699",
  };
  expect(dealFacts(custom, [4], [9])).toEqual({
    product: "Merchant cash advance", amount_cents: 5_000_050, months_in_business: 18, monthly_revenue_cents: 2_500_000,
    avg_monthly_deposits_cents: 2_400_000, nsfs_90d: 2, negative_days_90d: 3, avg_daily_balance_cents: 310_000, positions: 1, entity_type: "LLC",
    state: "TX", industry: "Restaurants", open_bankruptcy: false, credit_range: "650-699", openSubmissionLenderIds: [4], declinedLenderIds: [9],
  });
});

test("a field that is missing or not of its type is null, never a guess; the range string is kept as stored", () => {
  const facts = dealFacts({ amount_requested: 50.5, months_in_business: "12", positions: null, open_bankruptcy: "no", product: "  ", credit_range_stated: "Good" }, [], []);
  expect(facts).toMatchObject({ amount_cents: null, months_in_business: null, positions: null, open_bankruptcy: null, product: null, credit_range: "Good", state: null });
  expect(dealFacts({}, [], [])).toMatchObject({ product: null, amount_cents: null, credit_range: null, openSubmissionLenderIds: [], declinedLenderIds: [] });
});

test("every key dealFacts reads is a deal field of the funding pack, of the type it reads", () => {
  const types: Record<keyof typeof DEAL_FACT_FIELDS, string> = {
    product: "dropdown", amount_cents: "money", months_in_business: "number", monthly_revenue_cents: "money", avg_monthly_deposits_cents: "money",
    nsfs_90d: "number", negative_days_90d: "number", avg_daily_balance_cents: "money", positions: "number", entity_type: "dropdown", state: "dropdown",
    industry: "text", open_bankruptcy: "boolean", credit_range: "dropdown",
  };
  for (const [fact, key] of Object.entries(DEAL_FACT_FIELDS)) {
    expect(dealFields.get(key)?.type, `${fact} reads ${key}`).toBe(types[fact as keyof typeof types]);
  }
});

test("open lenders are every submission not declined, funded or withdrawn; declined lenders are the declines (FR46)", () => {
  const rows = [
    { lender_id: 1, status: "packaged" },
    { lender_id: 2, status: "submitted" },
    { lender_id: 3, status: "declined" },
    { lender_id: 4, status: "funded" },
    { lender_id: 5, status: "withdrawn" },
    { lender_id: 2, status: "stips_requested" },
    { lender_id: 6, status: "offer" },
  ];
  expect(submissionLenderIds(rows)).toEqual({ open: [1, 2, 6], declined: [3] });
});
