// Grant intelligence Task 3 (spec §4.2, §4.2.1): the fact catalogue. Each key's value is checked by its schema on write (the server actions,
// Task 10; extraction, Task 7) and again when the profile is built (a direct call could store any jsonb). The keys are also the
// grant_facts.field_key check list, and `expires` mirrors private.grant_fact_valid_until (tests/unit/grants/facts.test.ts keeps all three
// equal). No SSN, EIN, UEI or account number is collected (spec §4.2.1).
import { z } from "zod";
import { MAX_VALUE_CENTS } from "@/lib/money";

export type WizardStep = "organization" | "financial" | "goals" | "capacity";

export const ENTITY_TYPES = [
  "sole_prop", "llc", "s_corp", "c_corp", "partnership", "cooperative", "nonprofit_501c3", "nonprofit_other",
  "tribal_government", "tribal_org", "government", "school_district", "college_public", "college_private", "individual", "other",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

// the states, DC and the five inhabited territories, all eligible for federal grants
export const STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS",
  "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI",
  "WY", "PR", "GU", "VI", "AS", "MP",
] as const;

const text = z.string().trim().min(1).max(4000);
const short = z.string().trim().min(1).max(200);
const cents = z.number().int().min(0).max(MAX_VALUE_CENTS);
const count = z.number().int().min(0).max(10_000_000);
const day = z.iso.date();
const year = z.number().int().min(1900).max(2100);
const state = z.enum(STATES);
const web = z.url({ protocol: /^https?$/ }).max(500);
// a count and what it counts, e.g. "average of the last 24 months" (the size check needs the basis, spec §7.1)
const headcount = z.strictObject({ count, basis: short });
// yes or no, with the date it ends when it has one; never an ID number
const yesNo = z.strictObject({ yes: z.boolean(), expires_on: day.nullable() });

type FactSpec = { step: WizardStep; label: string; schema: z.ZodType; expires?: "fiscal_year" | "date_field" };

const catalogue = {
  legal_name: { step: "organization", label: "Legal name", schema: short },
  entity_type: { step: "organization", label: "Type of organization", schema: z.enum(ENTITY_TYPES) },
  state: { step: "organization", label: "State", schema: state },
  city: { step: "organization", label: "City", schema: short },
  service_area: { step: "organization", label: "Service area", schema: z.union([z.literal("national"), z.array(state).min(1).max(STATES.length)]) },
  naics: { step: "organization", label: "NAICS code", schema: z.string().regex(/^[0-9]{2,6}$/) },
  founded_on: { step: "organization", label: "Founded on", schema: day },
  website: { step: "organization", label: "Website", schema: web },
  activities: { step: "organization", label: "What the organization does", schema: text },

  // fiscal_year: the year the financial year ends in
  annual_revenue: { step: "financial", label: "Annual revenue", schema: z.strictObject({ cents, fiscal_year: year }), expires: "fiscal_year" },
  average_annual_receipts: {
    // each year once (fix wave A, Minor 4): a repeated year would pass the size rule's "averaged over N years" check
    step: "financial", label: "Average annual receipts", expires: "fiscal_year",
    schema: z.strictObject({ cents, years: z.array(year).min(1).max(10).refine((ys) => new Set(ys).size === ys.length, "Name each year once") }),
  },
  employees: { step: "financial", label: "Employees", schema: headcount },
  has_affiliates: { step: "financial", label: "Has affiliates", schema: z.boolean() },
  affiliate_employees: { step: "financial", label: "Affiliates' employees", schema: headcount },
  affiliate_receipts: { step: "financial", label: "Affiliates' receipts", schema: cents },
  budget_capacity: { step: "financial", label: "Budget capacity", schema: text },
  matching_funds: { step: "financial", label: "Matching funds available", schema: cents },
  financial_history: { step: "financial", label: "Financial history", schema: text },
  existing_funding: { step: "financial", label: "Existing funding", schema: text },

  desired_amount: { step: "goals", label: "Amount wanted", schema: cents },
  intended_use: { step: "goals", label: "Intended use of the funds", schema: text },
  project_summary: { step: "goals", label: "Project summary", schema: text },
  project_start: { step: "goals", label: "Project start", schema: day },
  project_end: { step: "goals", label: "Project end", schema: day },
  expected_outcomes: { step: "goals", label: "Expected outcomes", schema: text },
  beneficiaries: { step: "goals", label: "Who benefits", schema: text },
  impact: { step: "goals", label: "Impact", schema: text },

  registrations: {
    step: "capacity", label: "Registrations",
    schema: z.strictObject({ sam_gov: yesNo, grants_gov: yesNo, state_good_standing: yesNo }).partial(), expires: "date_field",
  },
  certifications: {
    step: "capacity", label: "Certifications",
    schema: z.strictObject({
      woman_owned: yesNo, minority_owned: yesNo, veteran_owned: yesNo, service_disabled_veteran_owned: yesNo, sba_8a: yesNo, hubzone: yesNo, dbe: yesNo,
    }).partial(),
    expires: "date_field",
  },
  // looked up and cited by staff (spec §7.1): limit is a head count for employees, cents for receipts
  size_standard: {
    step: "capacity", label: "SBA size standard",
    schema: z.strictObject({ naics: z.string().regex(/^[0-9]{6}$/), basis: z.enum(["employees", "receipts"]), limit: z.number().int().positive(), effective_on: day, source_url: z.url({ protocol: /^https$/ }).max(500) }),
  },
  past_grants: { step: "capacity", label: "Past grants", schema: text },
  staff_experience: { step: "capacity", label: "Staff experience", schema: text },
  prior_outcomes: { step: "capacity", label: "Prior outcomes", schema: text },
  resources: { step: "capacity", label: "Resources", schema: text },
} satisfies Record<string, FactSpec>;

export type FactKey = keyof typeof catalogue;
export const FACT_CATALOGUE: Readonly<Record<FactKey, FactSpec>> = catalogue;
/** The facts staff look up and cite, never the customer (spec §7.1): extraction never reads them (facts-prompt.ts), and a gap in one is the
 *  agency's work, never asked of the client (Task 42d fix round 1, ruling T42b-a; brief.ts codeClaims). */
export const STAFF_LOOKED_UP = ["size_standard"] as const satisfies readonly FactKey[];

// the facts the eligibility engine reads directly (Task 19)
export const ELIGIBILITY_KEYS = ["entity_type", "state", "employees", "annual_revenue", "founded_on", "desired_amount"] as const satisfies readonly FactKey[];

export type FactRow = {
  id: number;
  field_key: FactKey | null;
  value: unknown;
  state: "unconfirmed" | "confirmed" | "rejected" | "expired";
  created_at: string;
  valid_until: string | null;
  supersedes_id: number | null; // the row this one replaced by an edit; that row never counts again
};
