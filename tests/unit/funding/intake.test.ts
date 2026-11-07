// The online application's schemas and warnings (Task F1-2a, funding spec §11.2, §11.3).
import { expect, test } from "vitest";
import {
  CREDIT_RANGES, ENTITY_TYPES, FUNDING_KINDS, INTAKE_WORDS, intakeFormText, intakeWarnings, type IntakeSummary, monthsInBusiness, STATES, step1Schema, step2Schema,
  step3Schema,
} from "@/lib/funding/intake";
import { claimProblems } from "@/lib/funding/claims";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import funding from "../../../packs/overlays/funding.json";

const TODAY = new Date("2026-11-07T12:00:00Z");
const options = (key: string) => (funding.fields as { key: string; options?: string[] }[]).find((f) => f.key === key)!.options;

test("the lists are the funding pack's options", () => {
  expect(ENTITY_TYPES).toEqual(options("entity_type"));
  expect(STATES).toEqual(options("state"));
  expect(CREDIT_RANGES).toEqual(options("credit_range_stated"));
  for (const product of Object.values(FUNDING_KINDS)) if (product !== null) expect(FUNDING_PRODUCTS as readonly string[]).toContain(product);
});

test("the pack declares the three new fields and Did not finish in business funding only (v18)", () => {
  expect(funding.version).toBeGreaterThanOrEqual(18);
  const field = (object: string, key: string) => (funding.fields as { object: string; key: string; type: string }[]).find((f) => f.object === object && f.key === key);
  expect(field("opportunity", "needed_by")?.type).toBe("date");
  expect(field("opportunity", "business_started_on")?.type).toBe("date");
  expect(field("contact", "ownership_percent")?.type).toBe("number");
  const lost = (pipeline: string) => funding.pipelines.find((p) => p.key === pipeline)!.stages.filter((s) => s.kind === "lost").map((s) => s.key);
  expect(lost("business_funding")).toContain("did_not_finish");
  expect(lost("personal_funding")).not.toContain("did_not_finish");
});

const STEP1 = { first_name: "Dana", last_name: "Whitfield", email: "Dana@Example.test", phone: "(212) 555-0142", ownership_percent: "60" };

test("step 1: a person, the phone in E.164, the email lower case, the boxes unticked unless sent, the honeypot kept as given", () => {
  const out = step1Schema.parse(STEP1);
  expect(out).toMatchObject({ email: "dana@example.test", phone: "+12125550142", ownership_percent: 60, texts: false, marketing: false, save: false, trap: "" });
  expect(step1Schema.parse({ ...STEP1, texts: "on", marketing: "on", save: "true", trap: "x" })).toMatchObject({ texts: true, marketing: true, save: true, trap: "x" });
});

test("step 1: every bound", () => {
  const bad = (change: Record<string, unknown>) => step1Schema.safeParse({ ...STEP1, ...change }).success;
  expect(bad({ first_name: "" })).toBe(false);
  expect(bad({ first_name: "x".repeat(101) })).toBe(false);
  expect(bad({ email: "not an email" })).toBe(false);
  expect(bad({ phone: "12" })).toBe(false);
  expect(bad({ ownership_percent: "0" })).toBe(false);
  expect(bad({ ownership_percent: "101" })).toBe(false);
  expect(bad({ ownership_percent: "33.5" })).toBe(false);
  expect(bad({ utm_source: "g".repeat(101) })).toBe(false);
  expect(bad({ utm_source: "g".repeat(100), utm_medium: "cpc", utm_campaign: "spring" })).toBe(true);
  // CR020: no identity or card number in any text
  expect(bad({ last_name: "123-45-6789" })).toBe(false);
  expect(bad({ utm_campaign: "4111 1111 1111 1111" })).toBe(false);
});

const STEP2 = {
  legal_name: "Brightline Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "FL", started: "2023-09", monthly_sales_cents: 4_200_000,
  existing_advances: 1, credit_range: "650-699",
};

test("step 2: the business, a start month not in the future, up to 3 other owners", () => {
  expect(step2Schema(TODAY).parse(STEP2)).toMatchObject({ dba: "", owners: [] });
  const bad = (change: Record<string, unknown>) => step2Schema(TODAY).safeParse({ ...STEP2, ...change }).success;
  expect(bad({ started: "2026-12" })).toBe(false);
  expect(bad({ started: "2026-11" })).toBe(true);
  expect(bad({ started: "2026-13" })).toBe(false);
  expect(bad({ state: "PR" })).toBe(false); // not on the pack's list
  expect(bad({ entity_type: "Trust" })).toBe(false);
  expect(bad({ credit_range: "800" })).toBe(false);
  expect(bad({ existing_advances: 3 })).toBe(false);
  expect(bad({ monthly_sales_cents: -1 })).toBe(false);
  expect(bad({ monthly_sales_cents: 100_000_000_001 })).toBe(false);
  const owner = { name: "Sam Lee", email: "sam@example.test", ownership_percent: 20 };
  expect(bad({ owners: [owner, owner, owner] })).toBe(true);
  expect(bad({ owners: [owner, owner, owner, owner] })).toBe(false);
  expect(bad({ legal_name: "SSN 123456789 LLC" })).toBe(false);
});

const STEP3 = { amount_cents: 6_000_000, use_of_funds: "A second oven", needed_by: "2026-12-01", kind: "Equipment", business_purpose: true };

test("step 3: what is needed, the business-purpose box required", () => {
  expect(step3Schema(TODAY).parse(STEP3)).toMatchObject({ kind: "Equipment" });
  const bad = (change: Record<string, unknown>) => step3Schema(TODAY).safeParse({ ...STEP3, ...change }).success;
  expect(bad({ business_purpose: false })).toBe(false);
  expect(bad({ amount_cents: 0 })).toBe(false);
  expect(bad({ amount_cents: 100_000_000_001 })).toBe(false);
  expect(bad({ use_of_funds: "x".repeat(501) })).toBe(false);
  expect(bad({ needed_by: "2026-11-06" })).toBe(false);
  expect(bad({ needed_by: null })).toBe(true);
  expect(bad({ kind: "Personal loan" })).toBe(false); // business products only (§10)
  expect(FUNDING_KINDS["Not sure"]).toBeNull();
  expect(FUNDING_KINDS["Working capital (merchant cash advance or revenue-based)"]).toBeNull();
});

test("months in business from the start month", () => {
  expect(monthsInBusiness("2026-11", TODAY)).toBe(0);
  expect(monthsInBusiness("2023-09", TODAY)).toBe(38);
});

test("the consent words pass the claims check, and the form's text names its version and every box", () => {
  for (const w of Object.values(INTAKE_WORDS)) expect(claimProblems(w)).toEqual([]);
  expect(intakeFormText().split("\n")).toEqual(["1", ...Object.values(INTAKE_WORDS)]);
});

const SUMMARY: IntakeSummary = {
  lenders: 2, minMonths: 6, maxMinMonths: 24, minMonthlyRevenueCents: 1_000_000, minScore: 550, minMaxPositions: 0, excludedStates: ["ND"], excludedIndustries: ["Cannabis"],
};

test("a warning shows only where every lender's stated bar excludes the answer", () => {
  const words = (facts: Parameters<typeof intakeWarnings>[1], s = SUMMARY) => intakeWarnings(s, facts, TODAY).map((w) => w.text);
  expect(words({ started: "2026-08" })).toEqual(["The lenders we work with ask for at least 6 months in business. You can still apply, and we will tell you what you can do next."]);
  expect(words({ monthly_sales_cents: 900_000 })).toEqual(["The lenders we work with ask for at least $10,000 a month in sales. You can still apply, and we will tell you what you can do next."]);
  expect(words({ monthly_sales_cents: 1_000_000 })).toEqual([]);
  expect(words({ existing_advances: 1 })).toEqual(["That is common. Some lenders only take businesses with none, so we leave them out."]);
  expect(words({ existing_advances: 0 })).toEqual([]);
  expect(words({ credit_range: "Under 550" })).toEqual(["The lenders we work with ask for a score of at least 550."]);
  expect(words({ credit_range: "550-599" })).toEqual([]);
  expect(words({ state: "ND" })).toEqual(["We may not be able to place funding for this kind of business right now. You can still apply."]);
  expect(words({ industry: "cannabis " })).toHaveLength(1);
  // an unstated bar never warns, and no lender means no warning at all
  const unstated = { ...SUMMARY, minMonths: null, maxMinMonths: null, minMonthlyRevenueCents: null, minScore: null, minMaxPositions: null };
  expect(words({ started: "2026-10", monthly_sales_cents: 1, existing_advances: 2, credit_range: "Under 550" }, unstated)).toEqual([]);
  expect(words({ started: "2026-10", state: "ND" }, { ...SUMMARY, lenders: 0 })).toEqual([]);
  for (const w of intakeWarnings(SUMMARY, { started: "2026-08", monthly_sales_cents: 1, existing_advances: 2, credit_range: "Under 550", state: "ND" }, TODAY)) {
    expect(claimProblems(w.text)).toEqual([]);
    expect(w.text).not.toMatch(/registration|registered|license/i); // no state-rules words (revision 1.4)
  }
});

test("the positive note shows when the business meets every lender's stated minimum", () => {
  expect(intakeWarnings(SUMMARY, { started: "2023-09" }, TODAY)).toEqual([{ kind: "note", text: "3 years 2 months. Every lender we work with takes businesses this age." }]);
  expect(intakeWarnings(SUMMARY, { started: "2025-09" }, TODAY)).toEqual([]); // 14 months: over the lowest minimum, under the highest
  expect(intakeWarnings({ ...SUMMARY, maxMinMonths: null }, { started: "2020-01" }, TODAY)).toEqual([]);
});
