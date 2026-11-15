// Grant intelligence Task 19 (spec §7.1, R2, R3, F1): the eligibility decision. One test per §7.1 rule. ELIGIBLE is never given because no
// disqualifier was found; a deadline or a short preparation window never changes the decision.
import { describe, expect, it } from "vitest";
import { checkEligibility, ENGINE_VERSION, type EligibilityInput, type Requirement, type RequirementKind, type ReviewSummary } from "@/lib/grants/eligibility";
import type { FactKey } from "@/lib/grants/facts";
import type { ProfileEntry } from "@/lib/grants/profile";
import { grantStatus, readiness, type StatusInput } from "@/lib/grants/status";

const NOW = new Date("2026-11-14T22:00:00Z");
const TODAY = "2026-11-14";
const OPEN = { shown: "open", underlying: "open", reason: null, verification: "verified" } as const satisfies EligibilityInput["status"];
const URL = "https://grants.gov/search-results-detail/1";

const profileOf = (values: Partial<Record<FactKey, unknown>>, unconfirmed: FactKey[] = []): Map<FactKey, ProfileEntry> =>
  new Map(Object.entries(values).map(([key, value], i) => [key as FactKey, { key: key as FactKey, factId: i + 1, value, confirmed: !unconfirmed.includes(key as FactKey) }]));
let nextId = 1;
const req = (kind: RequirementKind, rule: unknown, o: Partial<Requirement> = {}): Requirement => ({
  id: nextId++, kind, rule, requirement_text: `${kind} rule`, citation_url: "https://example.gov/nofo.pdf", citation_section: "NOFO p. 3, C.1",
  severity: "hard", approved: true, ...o,
});
const rv = (o: Partial<ReviewSummary> = {}): ReviewSummary => ({ approved: true, complete: true, missingSources: 0, textResolved: true, hashMatches: true, ...o });
const FOR_PROFITS = req("applicant_type", { codes: ["22", "23"] });
const check = (o: Partial<EligibilityInput> = {}) => checkEligibility({
  requirements: [FOR_PROFITS], profile: profileOf({ entity_type: "llc" }), status: OPEN, review: rv(),
  record: { official_url: URL, eligibility_text: null, applicant_codes: ["22", "23"] }, today: TODAY, ...o,
});
const emp = (count: number) => ({ count, basis: "average of the last 12 months" });
const statusOf = (o: Partial<StatusInput>) => grantStatus({
  record_type: "opportunity", source_key: "grants_gov", source_status: "posted", data_origin: "live", close_date: "2026-12-31", close_at: null,
  close_tz: null, close_time_basis: "unknown", rolling: false, archive_date: null, last_verified_at: "2026-11-14T20:00:00Z", review_state: null,
  recheck_due: null, ...o,
}, NOW);

describe("checkEligibility: §7.1 decision rules", () => {
  it("has a version", () => expect(ENGINE_VERSION).toBe("grants-eligibility-1"));

  // R2: never eligible by absence
  it("no disqualifier but no approved complete review is NEEDS VERIFICATION", () => expect(check({ review: null }).decision).toBe("needs_verification"));

  it("the missing review reads as the spec says, with its action and the record's citation", () => {
    const r = check({ review: null });
    expect(r.reasons).toEqual(["not_reviewed"]);
    expect(r.findings).toContainEqual(expect.objectContaining({
      kind: "review", outcome: "unknown", explanation: "The full eligibility rules of this grant have not been reviewed yet", action: "Review the official requirements",
      citation_url: URL, requirement_id: null,
    }));
  });

  it("an unapproved or incomplete review is not_reviewed", () => {
    expect(check({ review: rv({ approved: false }) }).reasons).toEqual(["not_reviewed"]);
    expect(check({ review: rv({ complete: false }) }).reasons).toEqual(["not_reviewed"]);
  });

  it("review with missing documents is NEEDS VERIFICATION with missing_documents", () => expect(check({ review: rv({ missingSources: 1 }) }).reasons).toContain("missing_documents"));

  it("changed record voids the review", () => expect(check({ review: rv({ hashMatches: false }) }).reasons).toContain("not_reviewed"));

  it("missing fact is unknown, never met", () => {
    const r = check({ requirements: [FOR_PROFITS, req("max_employees", { max: 50 })] });
    expect(r.findings.find((f) => f.kind === "max_employees")).toMatchObject({ outcome: "unknown", missing: "Employees", fact_id: null });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["missing_facts"] });
  });

  it("not met on an unconfirmed fact is NEEDS VERIFICATION with facts_to_confirm", () => {
    const r = check({ requirements: [FOR_PROFITS, req("max_employees", { max: 50 })], profile: profileOf({ entity_type: "llc", employees: emp(80) }, ["employees"]) });
    expect(r.findings.find((f) => f.kind === "max_employees")).toMatchObject({ outcome: "not_met", fact_id: 2, action: "Confirm this fact" });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["facts_to_confirm"] });
  });

  it("met on an unconfirmed fact is not enough for ELIGIBLE", () => {
    expect(check({ profile: profileOf({ entity_type: "llc" }, ["entity_type"]) })).toMatchObject({ decision: "needs_verification", reasons: ["facts_to_confirm"] });
  });

  it("not met on a confirmed fact with an approved rule on a verified record is INELIGIBLE", () => {
    const r = check({ requirements: [FOR_PROFITS, req("max_employees", { max: 50 })], profile: profileOf({ entity_type: "llc", employees: emp(80) }) });
    expect(r).toMatchObject({ decision: "ineligible", reasons: [] });
    expect(r.findings.find((f) => f.kind === "max_employees")).toMatchObject({ outcome: "not_met", explanation: "Needs at most 50 employees; this customer has 80 (average of the last 12 months)" });
  });

  it("INELIGIBLE does not wait for the review: an unqualified business fails a hard gate", () => {
    expect(check({ review: null, requirements: [req("applicant_type", { codes: ["12"] })] }).decision).toBe("ineligible");
  });

  it("a staff rule that awaits approval is rule_pending: it caps at NEEDS VERIFICATION and its miss cannot decide", () => {
    const r = check({ requirements: [FOR_PROFITS, req("max_employees", { max: 50 }, { approved: false })], profile: profileOf({ entity_type: "llc", employees: emp(80) }) });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["rule_pending"] });
    expect(r.findings.find((f) => f.kind === "max_employees")?.action).toBe("Approve or reject this rule");
    expect(check({ requirements: [FOR_PROFITS, req("request_range", { ceiling_cents: 100 }, { approved: false, severity: "adjustable" })] }).reasons).toEqual(["rule_pending"]);
  });

  it("request above the ceiling is adjustable and does not decide", () => {
    const r = check({ requirements: [FOR_PROFITS, req("request_range", { floor_cents: 1_000_00, ceiling_cents: 50_000_00 }, { severity: "adjustable" })],
      profile: profileOf({ entity_type: "llc", desired_amount: 90_000_00 }) });
    expect(r.decision).toBe("eligible");
    expect(r.findings.find((f) => f.kind === "request_range")).toMatchObject({ outcome: "not_met", severity: "adjustable" });
  });

  it("an adjustable finding on a missing or unconfirmed fact does not decide either", () => {
    const range = req("request_range", { ceiling_cents: 50_000_00 }, { severity: "adjustable" });
    expect(check({ requirements: [FOR_PROFITS, range] }).decision).toBe("eligible");
    expect(check({ requirements: [FOR_PROFITS, range], profile: profileOf({ entity_type: "llc", desired_amount: 1 }, ["desired_amount"]) }).decision).toBe("eligible");
  });

  it("stale record caps at NEEDS VERIFICATION", () => {
    const stale = statusOf({ last_verified_at: "2026-11-10T00:00:00Z" });
    expect(stale.verification).toBe("stale");
    expect(check({ status: stale })).toMatchObject({ decision: "needs_verification", reasons: ["source_stale"] });
    // a confirmed miss on a stale record is not INELIGIBLE either
    expect(check({ status: stale, requirements: [req("applicant_type", { codes: ["12"] })] })).toMatchObject({ decision: "needs_verification", reasons: ["source_stale"] });
    expect(check({ status: stale }).findings).toContainEqual(expect.objectContaining({ kind: "source", outcome: "unknown", citation_url: URL }));
  });

  it("every unverified state caps at NEEDS VERIFICATION: staff pending, no close date, closes today with the time unknown", () => {
    const states = [
      statusOf({ source_key: "staff", source_status: "open", review_state: "pending" }),
      statusOf({ close_date: null }),
      statusOf({ close_date: "2026-11-14" }),
    ];
    expect(states.map((s) => s.verification)).toEqual(["unreviewed", "no_close_date", "closes_today_time_unknown"]);
    for (const status of states) expect(check({ status })).toMatchObject({ decision: "needs_verification", reasons: ["source_stale"] });
  });

  it("test data is never ELIGIBLE or INELIGIBLE", () => {
    for (const data_origin of ["fixture", "simulated"] as const) {
      const status = statusOf({ data_origin });
      expect(status.shown).toBe("test_data");
      expect(check({ status })).toMatchObject({ decision: "needs_verification", reasons: ["source_stale"] });
      expect(check({ status, requirements: [req("applicant_type", { codes: ["12"] })] }).decision).toBe("needs_verification");
    }
  });

  it("ELIGIBLE needs approved complete review, all hard met, confirmed facts, verified record", () => {
    const requirements = [FOR_PROFITS, req("max_employees", { max: 50 }), req("location", { states: ["TX"] })];
    const profile = profileOf({ entity_type: "llc", employees: emp(12), state: "TX" });
    expect(check({ requirements, profile })).toMatchObject({ decision: "eligible", reasons: [] });
    expect(check({ requirements, profile, review: rv({ approved: false }) }).decision).toBe("needs_verification");
    expect(check({ requirements, profile: profileOf({ entity_type: "llc", employees: emp(12), state: "TX" }, ["state"]) }).decision).toBe("needs_verification");
    expect(check({ requirements, profile, status: statusOf({ last_verified_at: null }) }).decision).toBe("needs_verification");
    expect(check({ requirements, profile: profileOf({ entity_type: "llc", state: "TX" }) }).decision).toBe("needs_verification");
  });

  it("codes 25 or 99 with eligibility text and no resolved review is text_unresolved", () => {
    for (const code of ["25", "99"]) {
      const record = { official_url: URL, eligibility_text: "Other eligible applicants include faith-based organizations.", applicant_codes: ["12", code] };
      const r = check({ record, requirements: [req("applicant_type", { codes: ["12", code] })], profile: profileOf({ entity_type: "individual" }), review: rv({ textResolved: false, approved: false }) });
      expect(r.decision).toBe("needs_verification");
      expect(r.reasons).toContain("text_unresolved");
      expect(r.findings).toContainEqual(expect.objectContaining({ kind: "eligibility_text", requirement_text: record.eligibility_text, outcome: "unknown" }));
      expect(check({ record, requirements: [req("applicant_type", { codes: ["12", code] })], profile: profileOf({ entity_type: "individual" }), review: null }).reasons).toContain("text_unresolved");
    }
  });

  it("eligibility text resolved by a review of an older version does not count", () => {
    const record = { official_url: URL, eligibility_text: "Applicants must be located in Texas.", applicant_codes: ["22", "23"] };
    expect(check({ record, review: rv({ hashMatches: false }) }).reasons).toEqual(["not_reviewed", "text_unresolved"]);
    expect(check({ record }).decision).toBe("eligible");
  });

  // R3: status and readiness are separate results
  it("closed status does not change the decision", () => {
    const closed = statusOf({ close_date: "2026-11-01" });
    expect(closed.shown).toBe("closed");
    expect(check({ status: closed })).toMatchObject({ decision: "eligible", reasons: [] }); // the UI blocks applying (Task 23)
  });

  it("a short preparation window changes readiness, never the decision", () => {
    const soon = { close_date: "2026-11-17", close_at: null, close_time_basis: "unknown" as const };
    expect(readiness(soon, 21, NOW).level).toBe("not_enough_time");
    expect(check({ status: statusOf(soon) }).decision).toBe("eligible");
  });

  it("a program listing is checked by the same rules; its status stays a separate result", () => {
    const program = statusOf({ record_type: "program", source_key: "sam_listings", source_status: "active", close_date: null });
    expect(program.shown).toBe("program_only");
    expect(check({ status: program }).decision).toBe("eligible");
    expect(check({ status: program, review: null }).reasons).toEqual(["not_reviewed"]);
  });

  it("every finding carries its citation and the fact it used", () => {
    const r = check({ requirements: [FOR_PROFITS, req("max_employees", { max: 50 })], profile: profileOf({ entity_type: "llc", employees: emp(12) }) });
    expect(r.findings.map((f) => [f.requirement_id, f.citation_url, f.citation_section, f.fact_id])).toEqual([
      [FOR_PROFITS.id, "https://example.gov/nofo.pdf", "NOFO p. 3, C.1", 1],
      [expect.any(Number), "https://example.gov/nofo.pdf", "NOFO p. 3, C.1", 2],
    ]);
  });
});

describe("checkEligibility: F1, size never defaults", () => {
  const ONLY_23 = req("applicant_type", { codes: ["23"] });
  const program = (o: object) => req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: true, ...o });
  const sba = req("small_business_size", { standard: "sba_naics", basis: "receipts", include_affiliates: false });
  const STD = { naics: "541511", basis: "receipts", limit: 34_000_000_00, effective_on: "2023-03-17", source_url: "https://www.sba.gov/document/support-table-size-standards" };
  const receipts = { cents: 12_000_000_00, years: [2021, 2022, 2023, 2024, 2025] };

  it("codes allowing only 23 with no small_business_size rule is unknown: size standard not identified", () => {
    const r = check({ requirements: [ONLY_23], profile: profileOf({ entity_type: "llc", employees: emp(12) }) });
    expect(r.decision).toBe("needs_verification");
    expect(r.findings[0]).toMatchObject({ outcome: "unknown", explanation: expect.stringContaining("size standard is not identified"), missing: expect.stringContaining("size standard") });
  });

  it("codes allowing 22 and 23 ignore size", () => {
    const r = check({ requirements: [FOR_PROFITS], profile: profileOf({ entity_type: "llc" }) });
    expect(r.findings[0]?.outcome).toBe("met");
    expect(r.decision).toBe("eligible");
  });

  it("program standard on employees with affiliates counted adds affiliate_employees", () => {
    const r = check({ requirements: [ONLY_23, program({})], profile: profileOf({ entity_type: "llc", employees: emp(300), has_affiliates: true, affiliate_employees: emp(250) }) });
    expect(r.findings.map((f) => f.outcome)).toEqual(["not_met", "not_met"]);
    expect(r.findings[1]?.explanation).toContain("550");
    expect(r.decision).toBe("ineligible");
    expect(check({ requirements: [ONLY_23, program({})], profile: profileOf({ entity_type: "llc", employees: emp(300), has_affiliates: false }) }).decision).toBe("eligible");
  });

  it("affiliates counted but has_affiliates unknown is unknown", () => {
    const r = check({ requirements: [ONLY_23, program({})], profile: profileOf({ entity_type: "llc", employees: emp(300) }) });
    expect(r.findings[1]).toMatchObject({ outcome: "unknown", missing: "Has affiliates" });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["missing_facts"] });
  });

  it("sba_naics uses only a confirmed, cited size_standard fact for the customer's NAICS", () => {
    const run = (values: Partial<Record<FactKey, unknown>>, unconfirmed: FactKey[] = []) =>
      check({ requirements: [ONLY_23, sba], profile: profileOf({ entity_type: "llc", naics: "541511", average_annual_receipts: receipts, ...values }, unconfirmed) });
    expect(run({}).findings[1]).toMatchObject({ outcome: "unknown", missing: "SBA size standard" });
    expect(run({ size_standard: { ...STD, naics: "541512" } }).findings[1]).toMatchObject({ outcome: "unknown", explanation: expect.stringContaining("541512") });
    expect(run({ size_standard: STD }, ["size_standard"])).toMatchObject({ decision: "needs_verification", reasons: ["facts_to_confirm"] });
    const met = run({ size_standard: STD });
    expect(met.findings[1]).toMatchObject({ outcome: "met", explanation: expect.stringContaining("$12,000,000.00") });
    expect(met.decision).toBe("eligible");
    expect(run({ size_standard: STD, average_annual_receipts: { ...receipts, cents: 40_000_000_00 } }).decision).toBe("ineligible");
  });

  it("never assumes an employee count", () => {
    const r = check({ requirements: [ONLY_23, program({ include_affiliates: false })], profile: profileOf({ entity_type: "llc" }) });
    expect(r.findings.map((f) => f.outcome)).toEqual(["unknown", "unknown"]);
    expect(r.findings[1]?.missing).toBe("Employees");
    expect(r.decision).toBe("needs_verification");
  });
});
