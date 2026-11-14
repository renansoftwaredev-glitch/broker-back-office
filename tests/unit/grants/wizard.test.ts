// Grant intelligence Task 10 (spec §9.2, §4.2.1; ruling T10-a, T10-d): the onboarding wizard's steps, the form's answers as typed fact
// values and back, and which answers write a fact (only the changed ones).
import { expect, test } from "vitest";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import type { ProfileEntry } from "@/lib/grants/profile";
import { claimFor, diffAnswers, FIELDS, formValues, noteErrors, readAnswer, showValue, wizardSteps } from "@/lib/grants/wizard";

const KEYS = Object.keys(FACT_CATALOGUE) as FactKey[];

test("the five steps in order; step 5 is the Documents tab and asks nothing", () => {
  const steps = wizardSteps();
  expect(steps.map((s) => s.key)).toEqual(["organization", "financial", "goals", "capacity", "documents"]);
  expect(steps.map((s) => s.path)).toEqual(["/onboarding/organization", "/onboarding/financial", "/onboarding/goals", "/onboarding/capacity", "/documents"]);
  expect(steps[4]!.keys).toEqual([]);
  // every catalogue key is asked once, at its own step, in the catalogue's order
  expect(steps.flatMap((s) => s.keys)).toEqual(KEYS);
  for (const step of steps.slice(0, 4)) for (const key of step.keys) expect(FACT_CATALOGUE[key].step).toBe(step.key);
});

test("T10-d: no question asks for an ID number", () => {
  const asked = wizardSteps().flatMap((s) => s.keys);
  expect(asked.filter((key) => /ssn|ein\b|uei|tax_id|account|routing|bank/i.test(key))).toEqual([]);
  // the yes/no answers hold a yes and a date, never a number: an ID in one is refused
  expect(FACT_CATALOGUE.registrations.schema.safeParse({ sam_gov: { yes: true, expires_on: null, uei: "ABCDEF123456" } }).success).toBe(false);
});

// One valid value per key, of every input kind.
const SAMPLES: Record<FactKey, unknown> = {
  legal_name: "Test Co (synthetic) LLC",
  entity_type: "llc",
  state: "TX",
  city: "Austin",
  service_area: ["TX", "OK"],
  naics: "541511",
  founded_on: "2019-03-01",
  website: "https://example.com/about",
  activities: "Builds software for clinics.\nTwo offices.",
  annual_revenue: { cents: 125_000_050, fiscal_year: 2025 },
  average_annual_receipts: { cents: 98_000_000, years: [2023, 2024, 2025] },
  employees: { count: 12, basis: "average of the last 24 months" },
  has_affiliates: false,
  affiliate_employees: { count: 3, basis: "current head count" },
  affiliate_receipts: 5_000_000,
  budget_capacity: "Can carry $50,000 of costs before reimbursement.",
  matching_funds: 2_500_000,
  financial_history: "Profitable since 2021.",
  existing_funding: "A bank line of credit.",
  desired_amount: 15_000_000,
  intended_use: "Equipment and training.",
  project_summary: "A rural clinic scheduling pilot.",
  project_start: "2027-01-01",
  project_end: "2027-12-31",
  expected_outcomes: "200 more visits a month.",
  beneficiaries: "Rural patients.",
  impact: "Shorter waits.",
  registrations: { sam_gov: { yes: true, expires_on: "2027-06-30" }, grants_gov: { yes: false, expires_on: null } },
  certifications: { woman_owned: { yes: true, expires_on: null }, hubzone: { yes: false, expires_on: null } },
  size_standard: { naics: "541511", basis: "receipts", limit: 3_450_000_000, effective_on: "2023-03-17", source_url: "https://www.sba.gov/document/support-table-size-standards" },
  past_grants: "None yet.",
  staff_experience: "Two staff have written grants.",
  prior_outcomes: "Served 1,000 patients in 2025.",
  resources: "A grant writer on contract.",
};

test("every sample is a valid value of its key", () => {
  for (const key of KEYS) expect(FACT_CATALOGUE[key].schema.safeParse(SAMPLES[key]).success, key).toBe(true);
});

test("a saved value shown in the form reads back as the same value (no answer looks changed by being shown)", () => {
  for (const key of KEYS) {
    const form = formValues(key, SAMPLES[key]);
    expect(readAnswer(key, (name) => form[name] ?? ""), key).toEqual(SAMPLES[key]);
  }
  // the receipts basis keeps its limit in dollars on the form
  expect(formValues("size_standard", SAMPLES.size_standard)["size_standard.limit"]).toBe("34500000.00");
  expect(readAnswer("service_area", () => " National ")).toBe("national");
});

test("a blank question is no answer; a malformed one stays as typed, so the key's schema refuses it", () => {
  for (const key of KEYS) expect(readAnswer(key, () => ""), key).toBeNull();
  const typed = (key: FactKey, values: Record<string, string>) => readAnswer(key, (name) => values[name] ?? "");
  expect(typed("desired_amount", { desired_amount: "$150,000" })).toBe(15_000_000);
  for (const [key, values] of [
    ["desired_amount", { desired_amount: "12.345" }],
    ["annual_revenue", { "annual_revenue.amount": "1000" }],
    ["employees", { "employees.count": "twelve", "employees.basis": "now" }],
    ["registrations", { "registrations.sam_gov.expires_on": "2027-01-01" }],
    ["service_area", { service_area: "TX, ZZ" }],
  ] as const) {
    expect(FACT_CATALOGUE[key].schema.safeParse(typed(key, values)).success, key).toBe(false);
  }
});

const entry = (key: FactKey, factId: number, value: unknown, confirmed: boolean): [FactKey, ProfileEntry] => [key, { key, factId, value, confirmed }];
const profile = new Map<FactKey, ProfileEntry>([
  entry("legal_name", 1, "Test Co", false),
  entry("state", 2, "TX", true),
  entry("employees", 3, { count: 12, basis: "now" }, false),
]);

test("diffAnswers returns only the changed keys: a new answer, a changed one, a confirmation", () => {
  const changes = diffAnswers(profile, {
    legal_name: { value: "Test Co" }, // unchanged
    state: { value: "TX", confirmed: true, note: "x" }, // unchanged and already confirmed
    employees: { value: { basis: "now", count: 12 } }, // the same value, keys in another order
    city: { value: "Austin" }, // new
    entity_type: { value: null }, // blank
  });
  expect(changes.map((c) => c.key)).toEqual(["city"]);
  expect(changes[0]).toEqual({ key: "city", kind: "add", factId: null, value: "Austin", confirmed: false, note: "", savedConfirmed: false });

  expect(diffAnswers(profile, { legal_name: { value: "Test Co", confirmed: true, note: "articles" } })).toEqual([
    { key: "legal_name", kind: "confirm", factId: 1, value: "Test Co", confirmed: true, note: "articles", savedConfirmed: false },
  ]);
  expect(diffAnswers(profile, { legal_name: { value: "Test Co" }, state: { value: "TX" } })).toEqual([]);
});

test("T10-g: a changed answer is confirmed only when ticked, or when it replaces a confirmed one", () => {
  // the saved legal name is not confirmed: unticked, its replacement is not either
  expect(diffAnswers(profile, { legal_name: { value: "Test Co LLC", note: " checked the articles " } })).toEqual([
    { key: "legal_name", kind: "edit", factId: 1, value: "Test Co LLC", confirmed: false, note: "checked the articles", savedConfirmed: false },
  ]);
  expect(diffAnswers(profile, { legal_name: { value: "Test Co LLC", confirmed: true, note: "articles" } })[0]).toMatchObject({ kind: "edit", confirmed: true });
  // the saved state is confirmed: its replacement is confirmed, ticked or not
  expect(diffAnswers(profile, { state: { value: "OK", note: "the lease" } })[0]).toMatchObject({ kind: "edit", factId: 2, confirmed: true, savedConfirmed: true });
});

test("a note is needed when Confirmed is ticked, and when a confirmed answer is changed; an unticked change of an unconfirmed one needs none", () => {
  const changes = diffAnswers(profile, {
    legal_name: { value: "Test Co", confirmed: true, note: " " }, // confirm, no note
    state: { value: "OK" }, // replaces a confirmed answer, no note
    employees: { value: { count: 14, basis: "now" } }, // replaces an unconfirmed answer, unticked: no note needed
    city: { value: "Austin", confirmed: true }, // add confirmed, no note
    naics: { value: "5415" }, // add unconfirmed: no note needed
  });
  expect(noteErrors(changes)).toEqual({
    "legal_name.note": expect.stringMatching(/^Say how you checked it/),
    "state.note": expect.stringMatching(/^Say how you checked the new answer. It replaces a confirmed one/),
    "city.note": expect.stringMatching(/^Say how you checked it/),
  });
  expect(noteErrors(diffAnswers(profile, { employees: { value: { count: 14, basis: "now" }, confirmed: true } }))).toEqual({
    "employees.note": expect.stringMatching(/^Say how you checked it/),
  });
  expect(noteErrors(diffAnswers(profile, { state: { value: "OK", note: "the 2025 return" } }))).toEqual({});
});

test("every key has an input kind, and the claim is one line of at most 1,000 characters", () => {
  for (const key of KEYS) {
    expect(FIELDS[key], key).toBeDefined();
    expect(claimFor(key, SAMPLES[key]).length, key).toBeLessThanOrEqual(1000);
  }
  expect(claimFor("annual_revenue", SAMPLES.annual_revenue)).toBe("Annual revenue: $1,250,000.50 in fiscal year 2025");
  expect(showValue("registrations", SAMPLES.registrations)).toBe("Active in SAM.gov: yes, until 2027-06-30; Registered in Grants.gov: no");
  expect(claimFor("activities", "x".repeat(4000))).toHaveLength(1000);
  expect(showValue("state", 42)).toBe("Not a valid value");
});
