// The online application's schemas and warnings (Task F1-2a, funding spec §11.2, §11.3).
import { expect, test } from "vitest";
import {
  ADVANCE_EVERY, CREDIT_RANGES, ENTITY_TYPES, FUNDING_KINDS, homeSchema, INTAKE_WORDS, intakeFormText, intakeWarnings, type IntakeSummary, MAX_ADVANCES, monthsInBusiness,
  PROPERTY_TYPES, STATES, step1Schema, step2Schema, step3Schema, websiteHost,
} from "@/lib/funding/intake";
import { claimProblems } from "@/lib/funding/claims";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { PAYMENT_EVERY } from "@/lib/funding/offers";
import funding from "../../../packs/overlays/funding.json";
import MORE from "../../fixtures/funding/step2-more.json";

const TODAY = new Date("2026-11-07T12:00:00Z");
const options = (key: string) => (funding.fields as { key: string; options?: string[] }[]).find((f) => f.key === key)!.options;

test("the lists are the funding pack's options", () => {
  expect(ENTITY_TYPES).toEqual(options("entity_type"));
  expect(STATES).toEqual(options("state"));
  expect(CREDIT_RANGES).toEqual(options("credit_range_stated"));
  // F2-C1: the place of business, and every state question of v19 on the same list
  expect(PROPERTY_TYPES).toEqual(options("property_type"));
  for (const key of ["business_state", "incorporation_state", "home_state"]) expect(options(key), key).toEqual(STATES);
  expect(ADVANCE_EVERY).toEqual(PAYMENT_EVERY); // the offer form's four (F2-2a)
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

// Task F2-C1 (funding F-2 spec §6.2): pack v19's 21 fields (company 6, deal 10, contact 5; the spec's "20" miscounts its own table)
test("pack v19 declares the application's new fields, each on its record with its type", () => {
  expect(funding.version).toBeGreaterThanOrEqual(19);
  const fields = funding.fields as { object: string; key: string; type: string; required: boolean }[];
  const added = `company.business_street:text company.business_city:text company.business_state:dropdown company.business_zip:text company.location_phone:phone
    company.incorporation_state:dropdown opportunity.annual_revenue_stated:money opportunity.monthly_card_sales_stated:money opportunity.property_type:dropdown
    opportunity.property_current:boolean opportunity.property_payment:money opportunity.landlord_name:text opportunity.landlord_contact:text
    opportunity.landlord_phone:phone opportunity.seasonal_business:boolean opportunity.renewal_of_deal:number contact.home_street:text contact.home_city:text
    contact.home_state:dropdown contact.home_zip:text contact.home_phone:phone`.split(/\s+/);
  expect(added).toHaveLength(21);
  for (const want of added) {
    const [object, rest] = want.split(".") as [string, string];
    const [key, type] = rest.split(":");
    const f = fields.find((x) => x.object === object && x.key === key);
    expect(f?.type, want).toBe(type);
    expect(f?.required, want).toBe(false); // a staff record never needs them; the online application asks what lenders need
  }
});

const STEP2 = {
  legal_name: "Brightline Bakery LLC", entity_type: "LLC", industry: "Bakery", state: "FL", started: "2023-09", monthly_sales_cents: 4_200_000,
  credit_range: "650-699", ...MORE,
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

// ---------------------------------------------------------------- Task F2-C1: step 2's new questions and step 4's home address (§6.2)

const two = (change: Record<string, unknown> = {}) => step2Schema(TODAY).safeParse({ ...STEP2, ...change });
const errorsOf = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  r.success ? {} : Object.fromEntries(r.error!.issues.map((i) => [i.path.map(String).join("."), i.message]));

test("F2-C1 step 2: the questions lenders need are required, each refusal in plain words", () => {
  expect(two().success).toBe(true);
  for (const key of ["business_street", "business_city", "business_zip", "incorporation_state", "annual_sales_cents", "property_type", "seasonal", "has_advances"]) {
    const rest: Record<string, unknown> = { ...STEP2 };
    delete rest[key];
    const r = step2Schema(TODAY).safeParse(rest);
    expect(r.success, key).toBe(false);
    expect(errorsOf(r)[key], key).toMatch(/^(Enter|Choose)/);
  }
  expect(errorsOf(two({ business_zip: "3360" })).business_zip).toBe("Enter a 5-digit ZIP code");
  expect(two({ business_zip: "33602-1234" }).success).toBe(true);
  expect(two({ incorporation_state: "PR" }).success).toBe(false);
  expect(two({ annual_sales_cents: -1 }).success).toBe(false);
  expect(two({ annual_sales_cents: 100_000_000_001 }).success).toBe(false);
  expect(two({ property_type: "Owned" }).success).toBe(false);
  expect(two({ business_street: "x".repeat(201) }).success).toBe(false);
});

test("F2-C1 step 2: the optional ones may be blank and are then null", () => {
  const out = step2Schema(TODAY).parse(STEP2);
  expect(out).toMatchObject({
    location_phone: null, website: null, card_sales_cents: null, property_payment_cents: null, landlord_name: "", landlord_contact: "", landlord_phone: null, advances: [],
  });
  expect(step2Schema(TODAY).parse({ ...STEP2, location_phone: "", website: "", landlord_phone: "" })).toMatchObject({ location_phone: null, website: null, landlord_phone: null });
  // the page posts what it parsed; the route parses it again, nulls included
  expect(step2Schema(TODAY).parse(out)).toEqual(out);
});

test("F2-C1 step 2: phones as step 1's, the website as its host only", () => {
  expect(step2Schema(TODAY).parse({ ...STEP2, location_phone: "(813) 555-0110", landlord_phone: "813.555.0199" })).toMatchObject({ location_phone: "+18135550110", landlord_phone: "+18135550199" });
  expect(errorsOf(two({ location_phone: "12" })).location_phone).toBe("Enter a phone number we can reach");
  expect(websiteHost("brightline.com")).toBe("brightline.com");
  expect(websiteHost("https://www.Brightline.com/about?x=1")).toBe("brightline.com");
  expect(websiteHost("http://shop.brightline.co.uk:8080/")).toBe("shop.brightline.co.uk");
  expect(websiteHost("brightline")).toBeNull();
  expect(websiteHost("not a site")).toBeNull();
  expect(websiteHost("javascript:alert(1)")).toBeNull();
  expect(websiteHost(`${"a".repeat(64)}.com`)).toBeNull(); // a label over 63
  expect(websiteHost("123-45-6789.com")).toBeNull(); // EN897 M1: an identity number shaped as a host is refused (CR020)
  expect(step2Schema(TODAY).parse({ ...STEP2, website: "https://www.brightline.com/" }).website).toBe("brightline.com");
  expect(errorsOf(two({ website: "brightline" })).website).toBe("Enter a website like brightline.com");
});

test("F2-C1 step 2: rent or a mortgage asks if the payments are up to date; Neither drops the payment and the landlord", () => {
  expect(errorsOf(two({ property_current: undefined })).property_current).toBe("Choose yes or no");
  expect(two({ property_type: "Mortgage", property_current: false }).success).toBe(true);
  const neither = step2Schema(TODAY).parse({ ...STEP2, property_type: "Neither", property_current: undefined, property_payment_cents: 250_000, landlord_name: "Bay Realty" });
  expect(neither).toMatchObject({ property_current: null, property_payment_cents: null, landlord_name: "", landlord_contact: "", landlord_phone: null });
  const rent = step2Schema(TODAY).parse({ ...STEP2, property_payment_cents: 250_000, landlord_name: "Bay Realty", landlord_contact: "Ann Bay", landlord_phone: "8135550199" });
  expect(rent).toMatchObject({ property_current: true, property_payment_cents: 250_000, landlord_name: "Bay Realty", landlord_contact: "Ann Bay", landlord_phone: "+18135550199" });
  expect(step2Schema(TODAY).parse({ ...STEP2, seasonal: "yes" }).seasonal).toBe(true);
  expect(step2Schema(TODAY).parse({ ...STEP2, seasonal: "no" }).seasonal).toBe(false);
});

test("F2-C1 step 2: loans or advances now, up to 4 rows, only the lender and the balance required; the count follows the rows", () => {
  const row = { lender: "Summit Ridge Capital", balance_cents: 1_420_000 };
  expect(errorsOf(two({ has_advances: true })).advances).toBe("Add the lender and balance, or choose No");
  const one = step2Schema(TODAY).parse({ ...STEP2, has_advances: true, advances: [row] });
  expect(one).toMatchObject({ existing_advances: 1, advances: [{ ...row, payment_cents: null, payment_every: null }] });
  expect(step2Schema(TODAY).parse({ ...STEP2, has_advances: true, advances: [row, row, row] }).existing_advances).toBe(2); // 2 or more
  expect(step2Schema(TODAY).parse({ ...STEP2, has_advances: false, advances: [row] })).toMatchObject({ existing_advances: 0, advances: [] });
  expect(two({ has_advances: true, advances: Array(MAX_ADVANCES).fill(row) }).success).toBe(true);
  expect(two({ has_advances: true, advances: Array(MAX_ADVANCES + 1).fill(row) }).success).toBe(false);
  expect(errorsOf(two({ has_advances: true, advances: [{ ...row, lender: "" }] }))["advances.0.lender"]).toBe("Enter the lender's name");
  expect(errorsOf(two({ has_advances: true, advances: [{ lender: "Summit" }] }))["advances.0.balance_cents"]).toBeDefined();
  expect(two({ has_advances: true, advances: [{ ...row, payment_cents: 38_900, payment_every: "daily" }] }).success).toBe(true);
  expect(two({ has_advances: true, advances: [{ ...row, payment_every: "yearly" }] }).success).toBe(false);
  expect(two({ has_advances: true, advances: [{ ...row, lender: "x".repeat(121) }] }).success).toBe(false);
});

test("F2-C1: no identity or card number in the address, the landlord or a lender's name (CR020)", () => {
  for (const change of [
    { business_street: "SSN 123-45-6789" }, { business_city: "4111 1111 1111 1111" }, { landlord_name: "123-45-6789 Realty" }, { landlord_contact: "Ann, SSN 123456789" },
    { has_advances: true, advances: [{ lender: "Card 4111 1111 1111 1111", balance_cents: 1 }] },
  ]) {
    expect(Object.values(errorsOf(two(change))), JSON.stringify(change)).toContain("Keep identity and card numbers out of this field");
  }
});

const HOME = { home_street: "8 Palm Court", home_city: "Tampa", home_state: "FL", home_zip: "33606" };

test("F2-C1 step 4: the applicant's home address is required, the home phone optional", () => {
  expect(homeSchema.parse(HOME)).toEqual({ ...HOME, home_phone: null });
  expect(homeSchema.parse({ ...HOME, home_phone: "(813) 555-0123" }).home_phone).toBe("+18135550123");
  for (const key of Object.keys(HOME)) expect(homeSchema.safeParse({ ...HOME, [key]: "" }).success, key).toBe(false);
  expect(homeSchema.safeParse({ ...HOME, home_zip: "ABCDE" }).success).toBe(false);
  expect(homeSchema.safeParse({ ...HOME, home_state: "PR" }).success).toBe(false);
  expect(homeSchema.safeParse({ ...HOME, home_street: "123-45-6789 Palm" }).success).toBe(false);
  expect(homeSchema.safeParse({ ...HOME, home_phone: "12" }).success).toBe(false);
});
