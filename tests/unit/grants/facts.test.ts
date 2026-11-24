// Grant intelligence Task 3 (spec §4.2.1): the fact catalogue's schemas, and its keys kept equal to the database's own copies.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ELIGIBILITY_KEYS, FACT_CATALOGUE } from "@/lib/grants/facts";

const MIGRATION = "supabase/migrations/20261124100003_grants_facts.sql";
const keysIn = (block: string) => [...block.matchAll(/'([a-z_0-9]+)'/g)].map((k) => k[1]);

describe("FACT_CATALOGUE", () => {
  it("rejects a bad value for a typed key", () => {
    expect(FACT_CATALOGUE.employees.schema.safeParse(-1).success).toBe(false);
    expect(FACT_CATALOGUE.naics.schema.safeParse("54").success).toBe(true);
    expect(FACT_CATALOGUE.naics.schema.safeParse("5a").success).toBe(false);
    expect(FACT_CATALOGUE.state.schema.safeParse("TX").success).toBe(true);
  });

  it("takes the states, DC and the five inhabited territories", () => {
    for (const code of ["PR", "GU", "VI", "AS", "MP", "DC", "WY"]) expect(FACT_CATALOGUE.state.schema.safeParse(code).success, code).toBe(true);
    expect(FACT_CATALOGUE.state.schema.safeParse("XX").success).toBe(false);
    expect(FACT_CATALOGUE.service_area.schema.safeParse(["PR", "VI"]).success).toBe(true);
  });

  it("types the size keys: counts with their basis, cents with their years, and a cited size standard", () => {
    expect(FACT_CATALOGUE.employees.schema.safeParse({ count: 12, basis: "average of the last 24 months" }).success).toBe(true);
    expect(FACT_CATALOGUE.employees.schema.safeParse({ count: -1, basis: "payroll" }).success).toBe(false);
    expect(FACT_CATALOGUE.employees.schema.safeParse({ count: 12 }).success).toBe(false); // no basis, no count
    expect(FACT_CATALOGUE.average_annual_receipts.schema.safeParse({ cents: 150_000_000, years: [2021, 2022, 2023] }).success).toBe(true);
    expect(FACT_CATALOGUE.has_affiliates.schema.safeParse("yes").success).toBe(false);
    expect(FACT_CATALOGUE.affiliate_receipts.schema.safeParse(1.5).success).toBe(false);
    const standard = { naics: "541511", basis: "receipts", limit: 3_400_000_000, effective_on: "2023-03-17", source_url: "https://www.sba.gov/document/support-table-size-standards" };
    expect(FACT_CATALOGUE.size_standard.schema.safeParse(standard).success).toBe(true);
    expect(FACT_CATALOGUE.size_standard.schema.safeParse({ ...standard, source_url: "javascript:alert(1)" }).success).toBe(false);
    expect(FACT_CATALOGUE.size_standard.schema.safeParse({ ...standard, basis: "vibes" }).success).toBe(false);
  });

  it("takes yes/no registrations and certifications with dates, and no ID numbers", () => {
    expect(FACT_CATALOGUE.registrations.schema.safeParse({ sam_gov: { yes: true, expires_on: "2027-03-01" } }).success).toBe(true);
    expect(FACT_CATALOGUE.registrations.schema.safeParse({ sam_gov: { yes: true, expires_on: null, uei: "ABC123" } }).success).toBe(false);
    expect(FACT_CATALOGUE.certifications.schema.safeParse({ hubzone: { yes: false, expires_on: null } }).success).toBe(true);
    expect(FACT_CATALOGUE.certifications.schema.safeParse({ gold_star: { yes: true, expires_on: null } }).success).toBe(false);
    expect(Object.keys(FACT_CATALOGUE).filter((k) => /ssn|ein|uei|account|tax_id/.test(k))).toEqual([]);
  });

  it("refuses a website that is not a web address", () => {
    expect(FACT_CATALOGUE.website.schema.safeParse("https://example.org").success).toBe(true);
    expect(FACT_CATALOGUE.website.schema.safeParse("javascript:alert(1)").success).toBe(false);
  });

  it("lists the eligibility keys the engine reads, each a catalogue key", () => {
    expect(ELIGIBILITY_KEYS).toEqual(["entity_type", "state", "employees", "annual_revenue", "founded_on", "desired_amount"]);
    for (const key of ELIGIBILITY_KEYS) expect(Object.hasOwn(FACT_CATALOGUE, key)).toBe(true);
  });
});

describe("the database's copies of the keys", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  it("grant_facts.field_key's check lists exactly the catalogue's keys, in order", () => {
    const lists = [...sql.matchAll(/-- the fact keys\r?\n\s*constraint grant_facts_field_key_check check \(field_key in \(([^)]*)\)\)/g)].map((m) => keysIn(m[1]!));
    expect(lists, "the migration holds the key list once").toHaveLength(1);
    expect(lists[0]).toEqual(Object.keys(FACT_CATALOGUE));
  });

  it("private.grant_fact_valid_until's two key lists equal the catalogue's keys with expires fiscal_year and date_field, in order", () => {
    const rule = (kind: string) => {
      const m = sql.match(new RegExp(`-- expires: ${kind}\\r?\\n\\s*when p_key in \\(([^)]*)\\)`));
      expect(m, kind).not.toBeNull();
      return keysIn(m![1]!);
    };
    const byKind = (kind: string) => Object.entries(FACT_CATALOGUE).filter(([, spec]) => spec.expires === kind).map(([key]) => key);
    expect(rule("fiscal_year")).toEqual(byKind("fiscal_year"));
    expect(rule("date_field")).toEqual(byKind("date_field"));
  });
});
