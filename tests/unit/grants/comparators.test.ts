// Grant intelligence Task 19 (spec §7.1, F1): one comparator per requirement kind. A missing, unconfirmed or expired fact is never met.
import { describe, expect, it } from "vitest";
import { compare, type CompareContext } from "@/lib/grants/eligibility/comparators";
import type { Judgement, Requirement, RequirementKind } from "@/lib/grants/eligibility/types";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import type { ProfileEntry } from "@/lib/grants/profile";
import { FLAG_PARTS } from "@/lib/grants/wizard";

// facts with ids from 1 in order; every key is confirmed unless listed in `unconfirmed`
const profileOf = (values: Partial<Record<FactKey, unknown>>, unconfirmed: FactKey[] = []): Map<FactKey, ProfileEntry> =>
  new Map(Object.entries(values).map(([key, value], i) => [key as FactKey, { key: key as FactKey, factId: i + 1, value, confirmed: !unconfirmed.includes(key as FactKey) }]));

let nextId = 1;
const req = (kind: RequirementKind, rule: unknown, o: Partial<Requirement> = {}): Requirement => ({
  id: nextId++, kind, rule, requirement_text: `${kind} rule`, citation_url: "https://example.gov/nofo.pdf", citation_section: "NOFO p. 3, C.1",
  severity: "hard", approved: true, ...o,
});
const ctx = (values: Partial<Record<FactKey, unknown>>, o: Partial<CompareContext> & { unconfirmed?: FactKey[] } = {}): CompareContext => ({
  profile: profileOf(values, o.unconfirmed), today: "2026-11-14", requirements: [], textResolved: false, recordCodes: [], ...o,
});
const run = (r: Requirement, c: CompareContext) => compare(r, { ...c, requirements: c.requirements.length ? c.requirements : [r] });
const emp = (count: number) => ({ count, basis: "average of the last 12 months" });

describe("applicant_type", () => {
  it("is met when every code of the customer is allowed, and not met when none is", () => {
    expect(run(req("applicant_type", { codes: ["12", "13"] }), ctx({ entity_type: "nonprofit_501c3" }))).toMatchObject({ outcome: "met", fact_id: 1, confirmed: true });
    const miss = run(req("applicant_type", { codes: ["06", "20"] }), ctx({ entity_type: "nonprofit_501c3" }));
    expect(miss).toMatchObject({ outcome: "not_met", fact_id: 1 });
    expect(miss.explanation).toContain("this customer's type is Nonprofit, 501(c)(3)");
  });

  it("a government customer is met only when all five government codes are allowed; a partial overlap is unknown, never met", () => {
    expect(run(req("applicant_type", { codes: ["00", "01", "02", "04", "08"] }), ctx({ entity_type: "government" })).outcome).toBe("met");
    expect(run(req("applicant_type", { codes: ["00", "12"] }), ctx({ entity_type: "government" }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
  });

  // FR-7 (WL2): the one rule a list of who may apply drafts (grants_p3_drafted_rule_groups.test.sql) admits an applicant of any listed type
  it("a drafted list's one rule is met by any type it lists, and with 25 it refuses no type the list names in words", () => {
    const list = req("applicant_type", { codes: ["00", "01", "02", "04", "05", "06", "07", "08", "11", "12"] });
    for (const type of ["government", "school_district", "college_public", "tribal_government", "tribal_org", "nonprofit_501c3"]) {
      expect(run(list, ctx({ entity_type: type })).outcome, type).toBe("met");
    }
    for (const type of ["nonprofit_other", "llc", "individual"]) expect(run(list, ctx({ entity_type: type })).outcome, type).toBe("not_met");
    const wl2 = req("applicant_type", { codes: ["07", "11", "12", "25"] });
    for (const type of ["tribal_government", "tribal_org", "nonprofit_501c3"]) expect(run(wl2, ctx({ entity_type: type })).outcome, type).toBe("met");
    for (const type of ["government", "other"]) expect(run(wl2, ctx({ entity_type: type })).outcome, type).toBe("unknown");
  });

  it("codes 25 and 99 send the check to the eligibility text: unknown until it is resolved", () => {
    for (const open of ["25", "99"]) {
      expect(run(req("applicant_type", { codes: ["12", open] }), ctx({ entity_type: "individual" }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
    }
  });

  it("code 99 (unrestricted) is met once a current review has resolved the text", () => {
    expect(run(req("applicant_type", { codes: ["12", "99"] }), ctx({ entity_type: "individual" }, { textResolved: true })).outcome).toBe("met");
  });

  it("code 25 (others) admits a customer the listed codes miss only through an approved hard applicant rule that names its type (C-1)", () => {
    const others = req("applicant_type", { codes: ["12", "25"] });
    const facts = { entity_type: "individual" };
    // the text resolved and marked "no requirement" admits nobody by itself
    const none = compare(others, ctx(facts, { textResolved: true, requirements: [others] }));
    expect(none).toMatchObject({ outcome: "unknown", cause: "text_unresolved", action: expect.stringContaining("applicant rule") });
    expect(none.explanation).toContain("does not name");
    const names = req("applicant_type", { codes: ["12", "21"] });
    expect(compare(others, ctx(facts, { textResolved: true, requirements: [others, names] })).outcome).toBe("met");
    expect(compare(others, ctx(facts, { textResolved: true, requirements: [others, { ...names, approved: false }] })).outcome).toBe("unknown");
    expect(compare(others, ctx(facts, { textResolved: true, requirements: [others, { ...names, severity: "adjustable" }] })).outcome).toBe("unknown");
    expect(compare(others, ctx(facts, { textResolved: true, requirements: [others, req("applicant_type", { codes: ["12", "20"] })] })).outcome).toBe("not_met");
    // an organization of type other is never named by a code
    expect(compare(others, ctx({ entity_type: "other" }, { textResolved: true, requirements: [others, names] })).outcome).toBe("unknown");
    // a large for-profit under 23 and 25 that the size definition finds not small is not admitted by 25 alone
    const smallOnly = req("applicant_type", { codes: ["23", "25"] });
    const size = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { severity: "adjustable" });
    expect(compare(smallOnly, ctx({ entity_type: "c_corp", employees: emp(900) }, { textResolved: true, requirements: [smallOnly, size] })).outcome).toBe("unknown");
  });

  it("an organization of type other is never matched by a code: unknown, or the text decides", () => {
    expect(run(req("applicant_type", { codes: ["12"] }), ctx({ entity_type: "other" }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
    expect(run(req("applicant_type", { codes: ["25"] }), ctx({ entity_type: "other" }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
  });

  it("no entity type is unknown and names the fact; an unconfirmed one is never met (I-1), but a miss on it is shown", () => {
    expect(run(req("applicant_type", { codes: ["12"] }), ctx({}))).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: "Type of organization" });
    expect(run(req("applicant_type", { codes: ["12"] }), ctx({ entity_type: "nonprofit_501c3" }, { unconfirmed: ["entity_type"] })))
      .toMatchObject({ outcome: "unknown", cause: "facts_to_confirm", fact_id: 1, action: "Confirm this fact" });
    expect(run(req("applicant_type", { codes: ["06"] }), ctx({ entity_type: "nonprofit_501c3" }, { unconfirmed: ["entity_type"] }))).toMatchObject({ outcome: "not_met", confirmed: false });
  });

  it("no kind gives met on an unconfirmed fact (I-1)", () => {
    const cases: [Requirement, Partial<Record<FactKey, unknown>>, FactKey][] = [
      [req("for_profit", { for_profit: true }), { entity_type: "llc" }, "entity_type"],
      [req("location", { states: ["TX"] }), { state: "TX" }, "state"],
      [req("naics", { prefixes: ["54"] }), { naics: "541511" }, "naics"],
      [req("max_employees", { max: 50 }), { employees: emp(5) }, "employees"],
      [req("min_years", { years: 1 }), { founded_on: "2020-01-01" }, "founded_on"],
      [req("min_revenue", { cents: 1 }), { annual_revenue: { cents: 5, fiscal_year: 2025 } }, "annual_revenue"],
      [req("certification", { name: "woman_owned" }), { certifications: { woman_owned: { yes: true, expires_on: null } } }, "certifications"],
      [req("cost_share", { share_pct: 10 }), { matching_funds: 100, desired_amount: 100 }, "matching_funds"],
      [req("request_range", { ceiling_cents: 100 }), { desired_amount: 50 }, "desired_amount"],
    ];
    for (const [r, facts, key] of cases) expect(run(r, ctx(facts, { unconfirmed: [key] })), r.kind).toMatchObject({ outcome: "unknown", cause: "facts_to_confirm" });
  });

  it("a for-profit under only 22 is met when the size rule finds it is not small", () => {
    const size = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { severity: "adjustable" });
    const codes = req("applicant_type", { codes: ["22"] });
    expect(compare(codes, ctx({ entity_type: "c_corp", employees: emp(900) }, { requirements: [codes, size] })).outcome).toBe("met");
    expect(compare(codes, ctx({ entity_type: "c_corp", employees: emp(90) }, { requirements: [codes, size] })).outcome).toBe("not_met");
  });

  it("several approved size definitions: all agreeing decide, disagreeing ones are unknown, in any order (I-3)", () => {
    const codes = req("applicant_type", { codes: ["23"] });
    const big = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { severity: "adjustable" });
    const small = req("small_business_size", { standard: "program", basis: "employees", max_employees: 100, include_affiliates: false }, { severity: "adjustable" });
    for (const requirements of [[codes, big, small], [codes, small, big]]) {
      expect(compare(codes, ctx({ entity_type: "llc", employees: emp(300) }, { requirements }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
      expect(compare(codes, ctx({ entity_type: "llc", employees: emp(50) }, { requirements })).outcome).toBe("met");
      expect(compare(codes, ctx({ entity_type: "llc", employees: emp(600) }, { requirements })).outcome).toBe("not_met");
    }
  });

  it("a size rule that awaits approval does not settle 22 or 23: the applicant finding waits for its approval (T19-c)", () => {
    const size = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { approved: false });
    const codes = req("applicant_type", { codes: ["23"] });
    expect(compare(codes, ctx({ entity_type: "llc", employees: emp(12) }, { requirements: [codes, size] }))).toMatchObject({ outcome: "unknown", cause: "rule_pending", action: "Approve or reject the size standard rule" });
  });
});

describe("small_business_size (F1)", () => {
  const program = (o: object) => req("small_business_size", { standard: "program", include_affiliates: false, ...o });

  it("either basis: met when one limit is met, not met only when both fail, unknown otherwise", () => {
    const r = program({ basis: "either", max_employees: 100, max_receipts_cents: 1_000_000_00 });
    const receipts = (cents: number) => ({ cents, years: [2023, 2024, 2025] });
    expect(run(r, ctx({ employees: emp(50) })).outcome).toBe("met");
    expect(run(r, ctx({ employees: emp(150), average_annual_receipts: receipts(2_000_000_00) })).outcome).toBe("not_met");
    expect(run(r, ctx({ employees: emp(150) })).outcome).toBe("unknown");
  });

  it("both bases: not met when one limit fails, met only when both hold", () => {
    const r = program({ basis: "both", max_employees: 100, max_receipts_cents: 1_000_000_00 });
    const receipts = (cents: number) => ({ cents, years: [2025] });
    expect(run(r, ctx({ employees: emp(150) })).outcome).toBe("not_met");
    expect(run(r, ctx({ employees: emp(50) })).outcome).toBe("unknown");
    expect(run(r, ctx({ employees: emp(50), average_annual_receipts: receipts(5_000_00) })).outcome).toBe("met");
  });

  it("an unconfirmed input is unknown with facts_to_confirm, never judged", () => {
    expect(run(program({ basis: "employees", max_employees: 500 }), ctx({ employees: emp(12) }, { unconfirmed: ["employees"] })))
      .toMatchObject({ outcome: "unknown", cause: "facts_to_confirm", fact_id: 1 });
  });

  it("receipts averaged over other years than the program counts are unknown", () => {
    const r = program({ basis: "receipts", max_receipts_cents: 1_000_000_00, receipts_years: 5 });
    expect(run(r, ctx({ average_annual_receipts: { cents: 100_00, years: [2024, 2025] } }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
  });

  it("a program rule without the limit its basis needs cannot be read", () => {
    expect(run(program({ basis: "employees" }), ctx({ employees: emp(12) }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
  });

  it("an SBA standard says when it took effect, and says so when the rule names another basis (M-5)", () => {
    const r = req("small_business_size", { standard: "sba_naics", basis: "employees", receipts_years: 1, include_affiliates: false });
    const std = { naics: "541511", basis: "receipts", limit: 34_000_000_00, effective_on: "2023-03-17", source_url: "https://www.sba.gov/document/support-table-size-standards" };
    const out = run(r, ctx({ naics: "541511", size_standard: std, average_annual_receipts: { cents: 1_00, years: [2025] }, has_affiliates: false })); // the SBA counts affiliates (F-A7)
    expect(out.outcome).toBe("met");
    expect(out.explanation).toContain("in effect since 2023-03-17");
    expect(out.explanation).toContain("the rule names employees, but the SBA standard for this NAICS code counts receipts");
  });

  it("an SBA size standard that is not yet in effect is unknown", () => {
    const r = req("small_business_size", { standard: "sba_naics", basis: "employees", employee_period: "average of the last 12 months", include_affiliates: false });
    const std = { naics: "333111", basis: "employees", limit: 1000, effective_on: "2027-01-01", source_url: "https://www.sba.gov/document/support-table-size-standards" };
    expect(run(r, ctx({ naics: "333111", size_standard: std, employees: emp(10) }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
    expect(run(r, ctx({ naics: "333111", size_standard: { ...std, effective_on: "2023-03-17" }, employees: emp(10), has_affiliates: false })).outcome).toBe("met");
  });

  it("compares employees only on the period the standard counts over (NI-3)", () => {
    const r = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, employee_period: "Average of the last 24 months", include_affiliates: true });
    const facts = (basis: string, aff = "average of the last 24 months") =>
      ({ employees: { count: 480, basis }, has_affiliates: true, affiliate_employees: { count: 10, basis: aff } });
    expect(run(r, ctx(facts("average of the last 12 months")))).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: "Employees counted as Average of the last 24 months" });
    expect(run(r, ctx(facts("headcount today")))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
    expect(run(r, ctx(facts(" average of the last 24  months ", "headcount today")))).toMatchObject({ outcome: "unknown", missing: "Affiliates' employees counted as Average of the last 24 months" });
    expect(run(r, ctx(facts(" average of the last 24  months ")))).toMatchObject({ outcome: "met" });
  });

  it("an SBA standard is compared only when the rule states the period it counts over; the size_standard fact has none (NI-3)", () => {
    const std = { naics: "333111", basis: "employees", limit: 1000, effective_on: "2023-03-17", source_url: "https://www.sba.gov/document/support-table-size-standards" };
    const noPeriod = req("small_business_size", { standard: "sba_naics", basis: "employees", include_affiliates: false });
    expect(run(noPeriod, ctx({ naics: "333111", size_standard: std, employees: emp(990) }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved", missing: expect.stringContaining("period") });
    const receipts = req("small_business_size", { standard: "sba_naics", basis: "receipts", include_affiliates: false });
    expect(run(receipts, ctx({ naics: "333111", size_standard: { ...std, basis: "receipts", limit: 1_000_00 }, average_annual_receipts: { cents: 1, years: [2025] } })).outcome).toBe("unknown");
  });

  it("a program rule whose funder states no counting period compares the count as stated, and says so (T19-g)", () => {
    const out = run(req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }), ctx({ employees: { count: 480, basis: "headcount today" } }));
    expect(out).toMatchObject({ outcome: "met", explanation: expect.stringContaining("the funder states no counting period") });
    const receipts = run(req("small_business_size", { standard: "program", basis: "receipts", max_receipts_cents: 100_00, include_affiliates: false }), ctx({ average_annual_receipts: { cents: 1, years: [2025] } }));
    expect(receipts).toMatchObject({ outcome: "met", explanation: expect.stringContaining("the funder states no counting period") });
    const stated = run(req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, employee_period: "headcount today", include_affiliates: false }), ctx({ employees: { count: 480, basis: "headcount today" } }));
    expect(stated.explanation).not.toContain("states no counting period");
  });

  it("affiliates' receipts carry no period, so a stated period makes them unknown (NI-3)", () => {
    const r = req("small_business_size", { standard: "program", basis: "receipts", max_receipts_cents: 1_000_000_00, receipts_years: 3, include_affiliates: true });
    const facts = { average_annual_receipts: { cents: 100_00, years: [2023, 2024, 2025] }, has_affiliates: true, affiliate_receipts: 50_00 };
    expect(run(r, ctx(facts))).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: "Affiliates' receipts averaged over 3 years" });
    expect(run(r, ctx({ ...facts, has_affiliates: false })).outcome).toBe("met");
  });
});

describe("for_profit", () => {
  it("is derived from entity_type, in plain words; type other is unknown", () => {
    expect(run(req("for_profit", { for_profit: false }), ctx({ entity_type: "individual" })).explanation).toContain("this customer's type is Individual");
    expect(run(req("for_profit", { for_profit: true }), ctx({ entity_type: "llc" })).outcome).toBe("met");
    expect(run(req("for_profit", { for_profit: false }), ctx({ entity_type: "llc" })).outcome).toBe("not_met");
    expect(run(req("for_profit", { for_profit: true }), ctx({ entity_type: "other" }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
  });
});

describe("location", () => {
  it("checks the state, or the service area when the rule says so", () => {
    expect(run(req("location", { states: ["TX", "OK"] }), ctx({ state: "TX" })).outcome).toBe("met");
    expect(run(req("location", { states: ["TX"] }), ctx({ state: "CA" })).outcome).toBe("not_met");
    expect(run(req("location", { states: ["AK"], basis: "service_area" }), ctx({ service_area: "national" })).outcome).toBe("met");
    expect(run(req("location", { states: ["AK"], basis: "service_area" }), ctx({ service_area: ["WA", "OR"] })).outcome).toBe("not_met");
    expect(run(req("location", { states: ["AK"] }), ctx({}))).toMatchObject({ outcome: "unknown", missing: "State" });
  });
});

describe("naics", () => {
  it("matches by prefix; a code shorter than the prefix is unknown", () => {
    expect(run(req("naics", { prefixes: ["5415"] }), ctx({ naics: "541511" })).outcome).toBe("met");
    expect(run(req("naics", { prefixes: ["5415"] }), ctx({ naics: "236220" })).outcome).toBe("not_met");
    expect(run(req("naics", { prefixes: ["5415"] }), ctx({ naics: "54" }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
  });
});

describe("number comparisons", () => {
  it("max_employees compares the count", () => {
    expect(run(req("max_employees", { max: 50 }), ctx({ employees: emp(50) })).outcome).toBe("met");
    expect(run(req("max_employees", { max: 50 }), ctx({ employees: emp(51) })).outcome).toBe("not_met");
    expect(run(req("max_employees", { max: 50 }), ctx({}))).toMatchObject({ outcome: "unknown", missing: "Employees" });
  });

  it("min_years counts whole years from founded_on to today, and says so", () => {
    const r = run(req("min_years", { years: 2 }), ctx({ founded_on: "2025-03-01" }));
    expect(r).toMatchObject({ outcome: "not_met", explanation: "Needs 2 years in business; this customer was founded 2025-03-01 (1 year)" });
    expect(run(req("min_years", { years: 2 }), ctx({ founded_on: "2024-11-14" })).outcome).toBe("met");
    expect(run(req("min_years", { years: 2 }), ctx({ founded_on: "2024-11-15" })).outcome).toBe("not_met");
  });

  it("min_revenue and max_revenue compare cents", () => {
    const revenue = { annual_revenue: { cents: 800_000_00, fiscal_year: 2025 } };
    expect(run(req("min_revenue", { cents: 100_000_00 }), ctx(revenue)).outcome).toBe("met");
    expect(run(req("max_revenue", { cents: 500_000_00 }), ctx(revenue)).outcome).toBe("not_met");
    expect(run(req("max_revenue", { cents: 800_000_00 }), ctx(revenue)).outcome).toBe("met");
  });
});

describe("certification and registration", () => {
  it("need a yes that has not expired; an expired or absent one is unknown", () => {
    const certs = (part: object) => ({ certifications: { woman_owned: part } });
    const r = req("certification", { name: "woman_owned" });
    expect(run(r, ctx(certs({ yes: true, expires_on: null }))).outcome).toBe("met");
    expect(run(r, ctx(certs({ yes: true, expires_on: "2026-11-14" }))).outcome).toBe("met");
    expect(run(r, ctx(certs({ yes: true, expires_on: "2026-11-13" })))).toMatchObject({ outcome: "unknown", cause: "missing_facts", fact_id: 1 });
    expect(run(r, ctx(certs({ yes: false, expires_on: null }))).outcome).toBe("not_met");
    expect(run(r, ctx({ certifications: {} }))).toMatchObject({ outcome: "unknown", cause: "missing_facts" });
    expect(run(req("registration", { name: "sam_gov" }), ctx({ registrations: { sam_gov: { yes: true, expires_on: "2027-05-01" } } })).outcome).toBe("met");
  });

  it("names only the parts the catalogue knows", () => {
    for (const key of ["certifications", "registrations"] as const) {
      for (const name of Object.keys(FLAG_PARTS[key])) expect(FACT_CATALOGUE[key].schema.safeParse({ [name]: { yes: true, expires_on: null } }).success, name).toBe(true);
    }
    expect(run(req("certification", { name: "made_up" }), ctx({ certifications: {} }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
  });
});

describe("cost_share", () => {
  it("compares the share of the request with the matching funds", () => {
    const r = req("cost_share", { required: true, share_pct: 25 });
    expect(run(r, ctx({ desired_amount: 400_000_00, matching_funds: 100_000_00 })).outcome).toBe("met");
    // the fact is cash only: a cash shortfall is not proof of a missing match while in-kind contributions are not on file (T19-d)
    expect(run(r, ctx({ desired_amount: 400_000_00, matching_funds: 99_999_99 }))).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: "In-kind contributions toward the match" });
    expect(run(r, ctx({ desired_amount: 400_000_00 }))).toMatchObject({ outcome: "unknown", missing: "Matching funds available" });
  });

  it("required checks that the customer has matching funds, whatever the stated shares say (T19-d)", () => {
    const bare = req("cost_share", { required: true });
    const share = req("cost_share", { share_pct: 50 }, { severity: "adjustable" });
    const with_ = (facts: Partial<Record<FactKey, unknown>>, unconfirmed: FactKey[] = []) => compare(bare, ctx(facts, { requirements: [bare, share], unconfirmed }));
    expect(with_({ desired_amount: 100_000_00, matching_funds: 1_00 }).outcome).toBe("met");
    expect(with_({ desired_amount: 100_000_00 })).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: "Matching funds available" });
    expect(with_({ desired_amount: 100_000_00, matching_funds: 1_00 }, ["matching_funds"])).toMatchObject({ outcome: "unknown", cause: "facts_to_confirm" });
    // the catalogue's matching funds are the cash on hand: a confirmed $0 says nothing about in-kind contributions
    expect(with_({ desired_amount: 100_000_00, matching_funds: 0 })).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: "In-kind contributions toward the match" });
    expect(FACT_CATALOGUE.matching_funds.label).toBe("Matching funds available");
  });

  it("required with no share stated is unknown, unless an approved rule states the share", () => {
    const bare = req("cost_share", { required: true });
    const share = req("cost_share", { share_pct: 50 });
    const facts = { desired_amount: 100_000_00, matching_funds: 60_000_00 };
    expect(run(bare, ctx(facts))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
    expect(compare(bare, ctx(facts, { requirements: [bare, share] })).outcome).toBe("met");
    expect(compare(bare, ctx(facts, { requirements: [bare, { ...share, approved: false }] })).outcome).toBe("unknown");
  });
});

describe("request_range", () => {
  it("compares the amount wanted with the floor and the ceiling", () => {
    const r = req("request_range", { floor_cents: 10_000_00, ceiling_cents: 50_000_00 }, { severity: "adjustable" });
    expect(run(r, ctx({ desired_amount: 20_000_00 })).outcome).toBe("met");
    expect(run(r, ctx({ desired_amount: 60_000_00 })).outcome).toBe("not_met");
    expect(run(r, ctx({ desired_amount: 5_000_00 })).outcome).toBe("not_met");
    expect(run(req("request_range", { floor_cents: null, ceiling_cents: 50_000_00 }), ctx({ desired_amount: 1 })).outcome).toBe("met");
    expect(run(r, ctx({}))).toMatchObject({ outcome: "unknown", missing: "Amount wanted" });
  });
});

describe("other and unreadable rules", () => {
  it("other is judged by staff by hand: unknown until then, as agency work (M-4)", () => {
    expect(run(req("other", {}), ctx({ entity_type: "llc" }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
  });

  // Ruling T23-e: a staff judgement of the rule, a grant fact linked to the requirement by its id
  const judged = (requirement: Requirement, o: Partial<Judgement> = {}) => new Map<number, Judgement>([[requirement.id, {
    factId: 40, outcome: "met", note: "The project site is in Lake County, which USDA lists as rural", confirmed: true, confirmedBy: "owner@example.com",
    confirmNote: "Checked the USDA eligibility map", ...o,
  }]]);
  it("a confirmed judgement is the finding's outcome, and its words cite the judgement and who confirmed it (T23-e)", () => {
    const rural = req("other", {});
    const met = run(rural, ctx({}, { judgements: judged(rural) }));
    expect(met).toMatchObject({ outcome: "met", confirmed: true, fact_id: 40, action: null, missing: null });
    expect(met.explanation).toContain("The project site is in Lake County, which USDA lists as rural");
    expect(met.explanation).toContain("Confirmed by owner@example.com: Checked the USDA eligibility map");
    expect(run(rural, ctx({}, { judgements: judged(rural, { outcome: "not_met" }) }))).toMatchObject({ outcome: "not_met", confirmed: true, fact_id: 40 });
    // a note that ends its own sentence is not given a second full stop
    expect(run(rural, ctx({}, { judgements: judged(rural, { note: "Lake County is rural." }) })).explanation).toBe(
      "A staff judgement says this is met: Lake County is rural. Confirmed by owner@example.com: Checked the USDA eligibility map");
  });

  it("an unconfirmed judgement is unknown with facts to confirm, whichever way it judged (T23-e)", () => {
    const rural = req("other", {});
    for (const outcome of ["met", "not_met"] as const) {
      const out = run(rural, ctx({}, { judgements: judged(rural, { outcome, confirmed: false, confirmedBy: null, confirmNote: null }) }));
      expect(out, outcome).toMatchObject({ outcome: "unknown", cause: "facts_to_confirm", fact_id: 40, action: "An owner or admin confirms or rejects this judgement" });
      expect(out.explanation).toContain("not confirmed yet");
    }
  });

  it("a judgement applies to its own requirement id only: a rule rebuilt under a new id needs a new one (T23-e)", () => {
    const rebuilt = req("other", {});
    expect(run(rebuilt, ctx({}, { judgements: new Map([[rebuilt.id + 1000, judged(rebuilt).get(rebuilt.id)!]]) }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
  });

  it("a rule its kind's schema refuses is unknown, never met", () => {
    expect(run(req("max_employees", { max: "fifty" }), ctx({ employees: emp(1) }))).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
    expect(run(req("applicant_type", { codes: [] }), ctx({ entity_type: "llc" })).outcome).toBe("unknown");
  });
});
