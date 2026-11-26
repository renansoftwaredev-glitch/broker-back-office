// Grant intelligence Task 19 (spec §7.1, R2, R3, F1): the eligibility decision. One test per §7.1 rule. ELIGIBLE is never given because no
// disqualifier was found; a deadline or a short preparation window never changes the decision.
import { describe, expect, it } from "vitest";
import { checkEligibility, ENGINE_VERSION, type EligibilityInput, type Judgement, type Requirement, type RequirementKind, type ReviewSummary } from "@/lib/grants/eligibility";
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
  it("has a version", () => expect(ENGINE_VERSION).toBe("grants-eligibility-3")); // fix round 6 (I-1): no "Add a rule" beside a pending one on who may apply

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

  it("a missing-documents count that is not a plain zero is never read as none (M-1)", () => {
    for (const missingSources of [Number.NaN, -1, 0.5]) expect(check({ review: rv({ missingSources }) }).reasons, String(missingSources)).toContain("missing_documents");
  });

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

  it("met on an unconfirmed fact is not enough for ELIGIBLE, and the finding is unknown, never met (I-1)", () => {
    const r = check({ profile: profileOf({ entity_type: "llc" }, ["entity_type"]) });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["facts_to_confirm"] });
    expect(r.findings[0]).toMatchObject({ outcome: "unknown", fact_id: 1, action: "Confirm this fact" });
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

  it("a request_range entered as hard is still adjustable (I-2)", () => {
    const r = check({ requirements: [FOR_PROFITS, req("request_range", { ceiling_cents: 50_000_00 })], profile: profileOf({ entity_type: "llc", desired_amount: 90_000_00 }) });
    expect(r.decision).toBe("eligible");
    expect(r.findings.find((f) => f.kind === "request_range")).toMatchObject({ outcome: "not_met", severity: "adjustable" });
  });

  it("an adjustable rule never decides through a hard rule linked to it (T19-a)", () => {
    const r = check({
      requirements: [FOR_PROFITS, req("cost_share", { required: true }), req("cost_share", { share_pct: 50 }, { severity: "adjustable" })],
      profile: profileOf({ entity_type: "llc", desired_amount: 10_000_00, matching_funds: 10_00 }),
    });
    expect(r.decision).toBe("eligible");
    // two checks (T19-d): the hard one finds matching funds on file; the adjustable share is a warning
    expect(r.findings.filter((f) => f.kind === "cost_share").map((f) => [f.outcome, f.severity])).toEqual([["met", "hard"], ["unknown", "adjustable"]]);
  });

  it("a required cost share with only an adjustable share still needs matching funds on file (T19-d)", () => {
    const requirements = [FOR_PROFITS, req("cost_share", { required: true }), req("cost_share", { share_pct: 50 }, { severity: "adjustable" })];
    expect(check({ requirements, profile: profileOf({ entity_type: "llc", desired_amount: 10_000_00 }) })).toMatchObject({ decision: "needs_verification", reasons: ["missing_facts"] });
    expect(check({ requirements, profile: profileOf({ entity_type: "llc", desired_amount: 10_000_00, matching_funds: 0 }) })).toMatchObject({ decision: "needs_verification", reasons: ["missing_facts"] });
  });

  it("under codes that allow only 22, a size rule of either severity is only the definition of small and gives no finding (T19-c)", () => {
    const only22 = req("applicant_type", { codes: ["22"] });
    const size = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false });
    const large = check({ requirements: [only22, size], profile: profileOf({ entity_type: "c_corp", employees: emp(900) }) });
    expect(large.decision).toBe("eligible");
    expect(large.findings.map((f) => f.kind)).toEqual(["applicant_type"]);
    expect(check({ requirements: [only22, size], profile: profileOf({ entity_type: "c_corp", employees: emp(90) }) }).decision).toBe("ineligible");
    // a size definition that awaits approval still holds the decision, and the applicant finding says so
    const pending = check({ requirements: [only22, { ...size, approved: false }], profile: profileOf({ entity_type: "c_corp", employees: emp(900) }) });
    expect(pending).toMatchObject({ decision: "needs_verification", reasons: ["rule_pending"] });
    expect(pending.findings[0]).toMatchObject({ outcome: "unknown", action: expect.stringContaining("Approve or reject") });
    // under only 23 a hard size rule keeps its own must-be-small finding
    expect(check({ requirements: [req("applicant_type", { codes: ["23"] }), size], profile: profileOf({ entity_type: "llc", employees: emp(90) }) }).findings).toHaveLength(2);
  });

  it("on a record with code 25, a staff applicant rule that leaves out listed codes cannot fail a customer they cover (T19-e)", () => {
    const record = { official_url: URL, eligibility_text: "Other eligible applicants include individual artists.", applicant_codes: ["12", "25"] };
    const requirements = [req("applicant_type", { codes: ["12", "25"] }), req("applicant_type", { codes: ["21"] })];
    const nonprofit = check({ record, requirements, profile: profileOf({ entity_type: "nonprofit_501c3" }) });
    expect(nonprofit).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(nonprofit.findings[1]).toMatchObject({ outcome: "unknown", explanation: expect.stringContaining("leaves out") });
    expect(check({ record, requirements, profile: profileOf({ entity_type: "individual" }) }).decision).toBe("eligible");
    expect(check({ record, requirements, profile: profileOf({ entity_type: "llc" }) }).decision).toBe("ineligible");
  });

  it("the T19-e guard fires unless the listed codes give not_met: an unknown cover never lets an incomplete rule fail the customer (NI2-1)", () => {
    const text = "Other eligible applicants include nonprofit organizations.";
    const rec2325 = { official_url: URL, eligibility_text: text, applicant_codes: ["23", "25"] };
    const s2325 = req("applicant_type", { codes: ["23", "25"] });
    const staff12 = req("applicant_type", { codes: ["12"] });
    const size = (o: object = {}, q: Partial<Requirement> = {}) => req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false, ...o }, q);
    const cases: [string, EligibilityInput["record"], Requirement[], Map<FactKey, ProfileEntry>][] = [
      ["E1 no size rule", rec2325, [s2325, staff12], profileOf({ entity_type: "llc" })],
      ["E2 size on unconfirmed employees", rec2325, [s2325, staff12, size()], profileOf({ entity_type: "llc", employees: emp(50) }, ["employees"])],
      ["E3 pending size", rec2325, [s2325, staff12, size({}, { approved: false })], profileOf({ entity_type: "llc", employees: emp(50) })],
      ["E4 size period mismatch", rec2325, [s2325, staff12, size({ employee_period: "average of the last 24 months" })], profileOf({ entity_type: "llc", employees: { count: 50, basis: "headcount today" } })],
      ["E5 control, confirmed", rec2325, [s2325, staff12, size()], profileOf({ entity_type: "llc", employees: emp(50) })],
      ["E6 government, level unknown", { ...rec2325, applicant_codes: ["00", "25"] }, [req("applicant_type", { codes: ["00", "25"] }), req("applicant_type", { codes: ["21"] })], profileOf({ entity_type: "government" })],
    ];
    for (const [name, record, requirements, profile] of cases) {
      const r = check({ record, requirements, profile });
      expect(r.decision, name).toBe("needs_verification");
      expect(r.reasons, name).toContain("text_unresolved");
      expect(r.findings.find((f) => f.requirement_id === requirements[1]!.id), name).toMatchObject({ outcome: "unknown", explanation: expect.stringContaining("leaves out") });
    }
  });

  it("only a hard applicant rule counts for the record's codes (Mi-2)", () => {
    const r = check({ requirements: [req("applicant_type", { codes: ["22", "23"] }, { severity: "adjustable" })], record: { official_url: URL, eligibility_text: null, applicant_codes: ["12"] } });
    // E2 (foundation check): the rule exists but can be adjusted, so the words say that, not "no rule was built", and the reason is the rules'
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(r.findings.find((f) => f.requirement_id === null && f.kind === "applicant_type")).toMatchObject({
      outcome: "unknown", severity: "hard",
      explanation: "The rule on who may apply is marked Can be adjusted, and a rule that can be adjusted never decides eligibility",
      // fix round 5 (Known 2): adding a rule that must be met ends it (an approved rule can no longer be rejected)
      missing: "Who may apply is not recorded as a rule that must be met", action: "Add a rule that must be met saying who may apply, quoted from the official documents",
    });
  });

  it("with no applicant rule at all, the record's codes still read as no rule built from them (M-2)", () => {
    const r = check({ requirements: [], record: { official_url: URL, eligibility_text: null, applicant_codes: ["12"] } });
    // fix round 3 (m2): reading the record again builds no rule, so the rules are what is unresolved, and the step is to record one
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(r.findings.find((f) => f.kind === "applicant_type")).toMatchObject({ explanation: "The record lists eligible applicant codes, but no rule was built from them",
      missing: "Who may apply is not recorded as a rule", action: "Add a rule saying who may apply, quoted from the official documents" });
  });

  // fix round 7 (review-fix6.md m-2): a grant with no codes whose only rule on who may apply can be adjusted says so, and asks for one that must be met (not
  // "no approved rule"), so a second adjustable rule is never the answer to it
  it("with no codes and only an adjustable rule on who may apply, the step is a rule that must be met", () => {
    const r = check({ requirements: [req("applicant_type", { codes: ["22", "23"] }, { severity: "adjustable" })], record: { official_url: URL, eligibility_text: null, applicant_codes: [] } });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(r.findings.filter((f) => f.requirement_id === null && f.kind === "applicant_type")).toEqual([expect.objectContaining({
      outcome: "unknown", severity: "hard", requirement_text: "Who may apply",
      explanation: "The rule on who may apply is marked Can be adjusted, and a rule that can be adjusted never decides eligibility",
      missing: "Who may apply is not recorded as a rule that must be met", action: "Add a rule that must be met saying who may apply, quoted from the official documents",
    })]);
  });

  // fix round 6 (review-fix5.md I-1): a rule that must be met on who may apply, waiting for approval, is the step itself, so no "Add a rule" sits beside it
  // (which would ask for another rule without end): after Known 2's step (beside the adjustable rule), with the record's codes, and on a grant with none
  it("a pending hard rule on who may apply leaves only its own approval to settle who may apply (I-1)", () => {
    const adjustable = req("applicant_type", { codes: ["22", "23"] }, { severity: "adjustable" });
    const pending = req("applicant_type", { codes: ["22", "23"] }, { approved: false });
    for (const [name, requirements, codes] of [["after Known 2", [adjustable, pending], ["22", "23"]], ["with codes", [pending], ["22", "23"]], ["no codes", [pending], []]] as const) {
      const r = check({ requirements: [...requirements], record: { official_url: URL, eligibility_text: null, applicant_codes: [...codes] } });
      expect(r, name).toMatchObject({ decision: "needs_verification", reasons: ["rule_pending"] });
      expect(r.findings.filter((f) => f.kind === "applicant_type" && f.requirement_id !== adjustable.id), name)
        .toEqual([expect.objectContaining({ requirement_id: pending.id, action: "Approve or reject this rule" })]);
    }
  });

  it("under only 22 or only 23, an approved size rule of either severity defines small for the hard applicant finding (T19-a)", () => {
    const size = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { severity: "adjustable" });
    const only22 = req("applicant_type", { codes: ["22"] });
    expect(check({ requirements: [only22, size], profile: profileOf({ entity_type: "c_corp", employees: emp(90) }) }).decision).toBe("ineligible");
    expect(check({ requirements: [only22, size], profile: profileOf({ entity_type: "c_corp", employees: emp(900) }) }).decision).toBe("eligible");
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

  it("under code 25 a resolved text admits nobody by itself: an individual, an LLC or a large company outside the codes is not ELIGIBLE (C-1)", () => {
    const record = { official_url: URL, eligibility_text: "Other eligible applicants include faith-based organizations.", applicant_codes: ["12", "25"] };
    const others = req("applicant_type", { codes: ["12", "25"] });
    for (const entity_type of ["individual", "llc", "other"]) {
      expect(check({ record, requirements: [others], profile: profileOf({ entity_type }) }), entity_type).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    }
    const smallOnly = req("applicant_type", { codes: ["23", "25"] });
    const size = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { severity: "adjustable" });
    expect(check({ record: { ...record, applicant_codes: ["23", "25"] }, requirements: [smallOnly, size], profile: profileOf({ entity_type: "c_corp", employees: emp(900) }) }).decision)
      .toBe("needs_verification");
    // an approved hard rule naming who the text admits decides
    const named = req("applicant_type", { codes: ["12", "21"] });
    expect(check({ record, requirements: [others, named], profile: profileOf({ entity_type: "individual" }) }).decision).toBe("eligible");
  });

  it("record applicant codes with no applicant rule passed are never read as no restriction (M-2)", () => {
    const r = check({ requirements: [], record: { official_url: URL, eligibility_text: null, applicant_codes: ["12"] } });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(r.findings).toContainEqual(expect.objectContaining({ kind: "applicant_type", requirement_id: null, outcome: "unknown" }));
  });

  it("today as a full timestamp reads as its date (M-6)", () => {
    const cert = req("certification", { name: "woman_owned" });
    const profile = profileOf({ entity_type: "llc", certifications: { woman_owned: { yes: true, expires_on: "2026-11-14" } } });
    expect(check({ requirements: [FOR_PROFITS, cert], profile, today: "2026-11-14T22:00:00Z" }).decision).toBe("eligible");
  });

  it("the same input in any order gives the identical result, findings sorted by requirement id (I-3)", () => {
    const requirements = [
      req("applicant_type", { codes: ["23"] }),
      req("small_business_size", { standard: "program", basis: "employees", max_employees: 500, include_affiliates: false }, { severity: "adjustable" }),
      req("small_business_size", { standard: "program", basis: "employees", max_employees: 100, include_affiliates: false }, { severity: "adjustable" }),
      req("cost_share", { required: true }), req("cost_share", { share_pct: 25 }), req("cost_share", { share_pct: 50 }),
      req("max_employees", { max: 400 }), req("request_range", { ceiling_cents: 10_000_00 }),
    ];
    const profile = profileOf({ entity_type: "llc", employees: emp(300), desired_amount: 20_000_00, matching_funds: 12_000_00 });
    const base = check({ requirements, profile });
    expect(base.findings.map((f) => f.requirement_id)).toEqual(requirements.map((q) => q.id));
    expect(base).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    let seed = 7;
    for (let n = 0; n < 20; n++) {
      const shuffled = [...requirements].sort(() => ((seed = (seed * 48271) % 2147483647) % 3) - 1);
      expect(check({ requirements: shuffled, profile })).toEqual(base);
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
  const sba = req("small_business_size", { standard: "sba_naics", basis: "receipts", receipts_years: 5, include_affiliates: false });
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
      check({ requirements: [ONLY_23, sba], profile: profileOf({ entity_type: "llc", naics: "541511", average_annual_receipts: receipts, has_affiliates: false, ...values }, unconfirmed) });
    expect(run({}).findings[1]).toMatchObject({ outcome: "unknown", missing: "SBA size standard" });
    expect(run({ size_standard: { ...STD, naics: "541512" } }).findings[1]).toMatchObject({ outcome: "unknown", explanation: expect.stringContaining("541512") });
    expect(run({ size_standard: STD }, ["size_standard"])).toMatchObject({ decision: "needs_verification", reasons: ["facts_to_confirm"] });
    const met = run({ size_standard: STD });
    expect(met.findings[1]).toMatchObject({ outcome: "met", explanation: expect.stringContaining("$12,000,000.00") });
    expect(met.decision).toBe("eligible");
    expect(run({ size_standard: STD, average_annual_receipts: { ...receipts, cents: 40_000_000_00 } }).decision).toBe("ineligible");
    // F-A7 (I-4): the SBA counts affiliates whatever the rule's box says; unknown affiliates are unknown, and theirs count toward the limit
    const unknownAffiliates = check({ requirements: [ONLY_23, sba], profile: profileOf({ entity_type: "llc", naics: "541511", average_annual_receipts: receipts, size_standard: STD }) });
    expect(unknownAffiliates.findings[1]).toMatchObject({ outcome: "unknown", missing: "Has affiliates" });
  });

  it("never assumes an employee count", () => {
    const r = check({ requirements: [ONLY_23, program({ include_affiliates: false })], profile: profileOf({ entity_type: "llc" }) });
    expect(r.findings.map((f) => f.outcome)).toEqual(["unknown", "unknown"]);
    expect(r.findings[1]?.missing).toBe("Employees");
    expect(r.decision).toBe("needs_verification");
  });
});

// Ruling T23-e: a hard `other` rule decides only through a staff judgement, a grant fact linked to the requirement by its id; a not_met one
// gives INELIGIBLE only through the existing conditions (confirmed, approved rule, verified record).
describe("checkEligibility: staff judgements of other rules (T23-e)", () => {
  const RURAL = req("other", {}, { requirement_text: "The project must be in a rural area." });
  const judgement = (o: Partial<Judgement> = {}, id = RURAL.id) => new Map<number, Judgement>([[id, {
    factId: 90, outcome: "met", note: "Lake County is rural on the USDA map", confirmed: true, confirmedBy: "owner@example.com", confirmNote: "Checked the map", ...o,
  }]]);
  const judged = (o: Partial<EligibilityInput> = {}) => check({ requirements: [FOR_PROFITS, RURAL], ...o });

  it("with no judgement the rule is unresolved text, as before", () => expect(judged()).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] }));

  it("a confirmed met judgement on an approved hard rule lets the decision be ELIGIBLE", () => {
    const r = judged({ judgements: judgement() });
    expect(r).toMatchObject({ decision: "eligible", reasons: [] });
    expect(r.findings.find((f) => f.kind === "other")).toMatchObject({ outcome: "met", fact_id: 90, requirement_id: RURAL.id });
  });

  it("a confirmed not_met judgement on an approved hard rule of a verified record is INELIGIBLE", () =>
    expect(judged({ judgements: judgement({ outcome: "not_met" }) })).toMatchObject({ decision: "ineligible", reasons: [] }));

  it("an unconfirmed judgement is NEEDS VERIFICATION with facts_to_confirm, never a decision", () => {
    for (const outcome of ["met", "not_met"] as const) {
      expect(judged({ judgements: judgement({ outcome, confirmed: false, confirmedBy: null, confirmNote: null }) }), outcome).toMatchObject({ decision: "needs_verification", reasons: ["facts_to_confirm"] });
    }
  });

  it("a confirmed not_met judgement cannot give INELIGIBLE on a pending rule or an unverified record", () => {
    const pending = { ...RURAL, approved: false };
    expect(check({ requirements: [FOR_PROFITS, pending], judgements: judgement({ outcome: "not_met" }) })).toMatchObject({ decision: "needs_verification", reasons: ["rule_pending"] });
    expect(judged({ judgements: judgement({ outcome: "not_met" }), status: statusOf({ last_verified_at: "2026-11-01T00:00:00Z" }) }))
      .toMatchObject({ decision: "needs_verification", reasons: ["source_stale"] });
  });

  it("an adjustable other rule is shown and never decides", () => {
    const soft = { ...RURAL, severity: "adjustable" as const };
    expect(check({ requirements: [FOR_PROFITS, soft], judgements: judgement({ outcome: "not_met" }) }).decision).toBe("eligible");
  });

  it("a judgement of another requirement id is not this rule's (a rebuilt rule needs a new judgement)", () =>
    expect(judged({ judgements: judgement({}, RURAL.id + 1000) })).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] }));
});
