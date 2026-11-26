// Grant intelligence final review, fix wave A (decision safety: R2, F1, F2). The engine's own guards against a wrong ELIGIBLE: who may apply
// must be an approved rule (F-A1), a staff judgement goes stale when the workspace's confirmed facts change after it (F-A6), an SBA size rule
// always counts affiliates and a program one says whether they count (F-A7); and the minors: unique receipt years (4), a malformed newest
// confirmed fact skips its key (9), eligibility text too long to review is flagged, never cut (6), a stated deadline unlike the record's close
// date warns (8), an unknown origin is test data (1), and a check older than 36 hours may be out of date (F-A4).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkEligibility, type EligibilityInput, type Requirement, type RequirementKind, type ReviewSummary } from "@/lib/grants/eligibility";
import { compare } from "@/lib/grants/eligibility/comparators";
import { FACT_CATALOGUE, type FactKey, type FactRow } from "@/lib/grants/facts";
import { buildJudgements, buildProfile, type JudgementRow, type ProfileEntry } from "@/lib/grants/profile";
import { ruleSummary, rulesFromFields } from "@/lib/grants/rule-form";
import { ELIGIBILITY_MAX_CHARS, eligibilityTooLong, reviewSentences } from "@/lib/grants/sentences";
import { checkedWords, ENDED_STAGES, neverRechecked } from "@/lib/grants/status";
import { deadlineMismatch } from "@/lib/grants/time";

const TODAY = "2026-11-14";
const OPEN = { shown: "open", underlying: "open", reason: null, verification: "verified" } as const satisfies EligibilityInput["status"];
const URL = "https://www.grants.gov/search-results-detail/357305";
const profileOf = (values: Partial<Record<FactKey, unknown>>, unconfirmed: FactKey[] = []): Map<FactKey, ProfileEntry> =>
  new Map(Object.entries(values).map(([key, value], i) => [key as FactKey, { key: key as FactKey, factId: i + 1, value, confirmed: !unconfirmed.includes(key as FactKey) }]));
let nextId = 1;
const req = (kind: RequirementKind, rule: unknown, o: Partial<Requirement> = {}): Requirement => ({
  id: nextId++, kind, rule, requirement_text: `${kind} rule`, citation_url: "https://example.gov/nofo.pdf", citation_section: "NOFO p. 3", severity: "hard", approved: true, ...o,
});
const rv = (o: Partial<ReviewSummary> = {}): ReviewSummary => ({ approved: true, complete: true, missingSources: 0, textResolved: true, hashMatches: true, ...o });
const check = (o: Partial<EligibilityInput> = {}) => checkEligibility({
  requirements: [], profile: profileOf({ entity_type: "llc" }), status: OPEN, review: rv(), record: { official_url: URL, eligibility_text: null, applicant_codes: [] }, today: TODAY, ...o,
});

describe("F-A1 (C-1): ELIGIBLE needs an approved rule saying who may apply", () => {
  it("the final review's probe: no rule and no fact on a verified record with an approved complete review is NEEDS VERIFICATION, never ELIGIBLE", () => {
    const r = check({ profile: new Map() });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(r.findings).toContainEqual(expect.objectContaining({
      requirement_id: null, kind: "applicant_type", outcome: "unknown", severity: "hard", missing: "Who may apply is not recorded", citation_url: URL,
    }));
  });

  it("a pending applicant rule is not one, and neither is an adjustable one", () => {
    // fix round 6 (review-fix5.md I-1): the pending one holds the decision as a rule waiting for approval, and that approval is its step
    expect(check({ requirements: [req("applicant_type", { codes: ["22", "23"] }, { approved: false })] })).toMatchObject({ decision: "needs_verification", reasons: ["rule_pending"] });
    expect(check({ requirements: [req("applicant_type", { codes: ["22", "23"] }, { severity: "adjustable" })] }).reasons).toEqual(["text_unresolved"]);
  });

  it("an approved hard applicant rule, from the source's field or from staff, lets the other checks decide", () => {
    expect(check({ requirements: [req("applicant_type", { codes: ["22", "23"] })] })).toMatchObject({ decision: "eligible", reasons: [] });
  });

  it("a hard rule not met still gives INELIGIBLE without one", () => {
    expect(check({ requirements: [req("location", { states: ["TX"] })], profile: profileOf({ entity_type: "llc", state: "OK" }) }).decision).toBe("ineligible");
  });
});

describe("F-A6 (I-3): a confirmed judgement goes stale when a confirmed fact of its workspace changes after it", () => {
  const T = "2026-11-10T15:00:00.000Z"; // the judgement's confirmation
  const before = "2026-11-01T09:00:00.000Z";
  const after = "2026-11-12T09:00:00.000Z";
  const row = (id: number, o: Partial<JudgementRow>): JudgementRow => ({
    id, field_key: "state", value: "TX", state: "confirmed", created_at: before, valid_until: null, supersedes_id: null, requirement_id: null, claim: "Texas",
    confirmed_by: "u-owner", confirm_note: "Checked the filing", confirmed_at: before, rejected_at: null, ...o,
  });
  const judgement = row(100, { field_key: null, value: { outcome: "met" }, requirement_id: 7, claim: "The project is in a rural county", created_at: before, confirmed_at: T });
  const judge = (...facts: JudgementRow[]) => buildJudgements([judgement, ...facts], () => "owner@example.com", TODAY).get(7)!;

  it("stays confirmed while every fact it may rest on is as it was", () => {
    expect(judge(row(1, {}))).toMatchObject({ confirmed: true, stale: false });
    expect(judge(row(2, { state: "unconfirmed", confirmed_by: null, confirm_note: null, confirmed_at: null, created_at: after }))).toMatchObject({ confirmed: true, stale: false });
    expect(judge(row(3, { state: "rejected", confirmed_by: null, confirm_note: null, confirmed_at: null, rejected_at: after }))).toMatchObject({ confirmed: true, stale: false });
    expect(judge(row(4, { valid_until: "2026-11-01" }))).toMatchObject({ confirmed: true, stale: false }); // expired before the confirmation
  });

  it("reads as unconfirmed once a fact is confirmed, edited, rejected or expires after it was confirmed", () => {
    expect(judge(row(1, { confirmed_at: after })), "confirmed after").toMatchObject({ confirmed: false, stale: true });
    expect(judge(row(1, {}), row(2, { state: "unconfirmed", supersedes_id: 1, confirmed_at: null, created_at: after })), "edited after").toMatchObject({ confirmed: false, stale: true });
    expect(judge(row(1, { state: "rejected", rejected_at: after })), "rejected after").toMatchObject({ confirmed: false, stale: true });
    expect(judge(row(1, { valid_until: "2026-11-12" })), "expired after").toMatchObject({ confirmed: false, stale: true });
    expect(judge(row(1, { state: "expired", valid_until: "2026-11-11" })), "expired after, swept").toMatchObject({ confirmed: false, stale: true });
  });

  it("another judgement confirmed later does not stale it (they would stale each other)", () => {
    const other = row(101, { field_key: null, value: { outcome: "met" }, requirement_id: 8, claim: "x", confirmed_at: after });
    expect(judge(other)).toMatchObject({ confirmed: true, stale: false });
  });

  it("a stale judgement is unknown, facts to confirm, with the action to confirm it again", () => {
    const j = judge(row(1, { confirmed_at: after }));
    const rule = req("other", {});
    const out = compare(rule, { profile: new Map(), today: TODAY, requirements: [rule], textResolved: true, recordCodes: [], judgements: new Map([[rule.id, j]]) });
    expect(out).toMatchObject({ outcome: "unknown", cause: "facts_to_confirm", action: "Confirm the judgement again", fact_id: 100 });
    expect(out.explanation).toContain("the customer's facts changed after it was confirmed");
  });
});

describe("F-A7 (I-4): affiliates and the size standard", () => {
  const employees = { count: 900, basis: "average of the last 12 months" };
  const facts = {
    entity_type: "llc", naics: "334111", employees, has_affiliates: true, affiliate_employees: { count: 500, basis: "average of the last 12 months" },
    size_standard: { naics: "334111", basis: "employees", limit: 1250, effective_on: "2023-03-17", source_url: "https://www.sba.gov/document/support-table-size-standards" },
  };
  const sba = (o: object = {}) => req("small_business_size", { standard: "sba_naics", basis: "employees", employee_period: "average of the last 12 months", ...o });

  it("an SBA standard always counts affiliates (13 CFR 121.103), whatever the rule says", () => {
    const ctx = { profile: profileOf(facts), today: TODAY, requirements: [] as Requirement[], textResolved: true, recordCodes: [] };
    for (const r of [sba({ include_affiliates: false }), sba()]) {
      const out = compare(r, { ...ctx, requirements: [r] });
      expect(out).toMatchObject({ outcome: "not_met", confirmed: true });
      expect(out.explanation).toContain("plus 500 employees at affiliates (1400 employees in all)");
    }
  });

  it("a code-23-only grant fails the customer that its affiliates make large", () => {
    const r = check({ requirements: [req("applicant_type", { codes: ["23"] }), sba({ include_affiliates: false })], profile: profileOf(facts), record: { official_url: URL, eligibility_text: null, applicant_codes: ["23"] } });
    expect(r.decision).toBe("ineligible");
  });

  it("a program standard must say whether affiliates count: the form has no default", () => {
    const base = { standard: "program", basis: "employees", max_employees: "500" };
    expect(rulesFromFields("small_business_size", base, "hard").errors).toEqual({ include_affiliates: "Choose whether affiliates count toward the size" });
    expect(rulesFromFields("small_business_size", { ...base, include_affiliates: "no" }, "hard").rows[0]!.rule).toMatchObject({ include_affiliates: false });
    expect(rulesFromFields("small_business_size", { ...base, include_affiliates: "yes" }, "hard").rows[0]!.rule).toMatchObject({ include_affiliates: true });
    const unread = req("small_business_size", { standard: "program", basis: "employees", max_employees: 500 });
    expect(compare(unread, { profile: profileOf(facts), today: TODAY, requirements: [unread], textResolved: true, recordCodes: [] })).toMatchObject({ outcome: "unknown", cause: "text_unresolved" });
  });

  it("the SBA form asks nothing about affiliates and saves them as counted, and its words say why", () => {
    const sbaRule = rulesFromFields("small_business_size", { standard: "sba_naics", basis: "employees", employee_period: "average of the last 12 months", include_affiliates: "no" }, "hard");
    expect(sbaRule).toMatchObject({ errors: {}, rows: [{ rule: { standard: "sba_naics", include_affiliates: true } }] });
    expect(ruleSummary("small_business_size", { standard: "sba_naics", basis: "employees", employee_period: "average of the last 12 months" })).toContain("affiliates counted (13 CFR 121.103)");
  });
});

describe("minors", () => {
  it("Minor 4: average annual receipts name each year once", () => {
    expect(FACT_CATALOGUE.average_annual_receipts.schema.safeParse({ cents: 100, years: [2023, 2023, 2024] }).success).toBe(false);
    expect(FACT_CATALOGUE.average_annual_receipts.schema.safeParse({ cents: 100, years: [2022, 2023, 2024] }).success).toBe(true);
  });

  it("Minor 9: when the newest confirmed fact of a key fails its schema, the key is skipped, not read from an older one", () => {
    const f = (id: number, value: unknown, state: FactRow["state"], created_at: string): FactRow => ({ id, field_key: "employees", value, state, created_at, valid_until: null, supersedes_id: null });
    const p = buildProfile([f(1, { count: 40, basis: "headcount today" }, "confirmed", "2026-01-01"), f(2, { count: "lots" }, "confirmed", "2026-02-01"),
      f(3, { count: 45, basis: "headcount today" }, "unconfirmed", "2026-03-01")], TODAY);
    expect(p.has("employees")).toBe(false);
  });

  it("Minor 6: eligibility text over the limit is flagged too long to review here, never cut", () => {
    const long = `Applicants must be located in Texas. ${"x".repeat(ELIGIBILITY_MAX_CHARS)}`;
    expect(eligibilityTooLong(long)).toBe(true);
    expect(eligibilityTooLong("Applicants must be located in Texas.")).toBe(false);
    expect(reviewSentences(long)).toEqual([]);
    const r = check({ requirements: [req("applicant_type", { codes: ["22", "23"] })], record: { official_url: URL, eligibility_text: long, applicant_codes: [] } });
    expect(r).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"] });
    expect(r.findings).toContainEqual(expect.objectContaining({ kind: "eligibility_text", explanation: "The funder's eligibility text is too long to review here" }));
  });

  it("Minor 8: a stated deadline on another day than the record's close date warns", () => {
    expect(deadlineMismatch("2027-03-01", "2027-03-01")).toBeNull();
    expect(deadlineMismatch("", "2027-03-01")).toBeNull();
    expect(deadlineMismatch("2028-03-01", null)).toBeNull();
    expect(deadlineMismatch("2028-03-01", "2027-03-01")).toBe("This date is not the record's close date, Mar 1, 2027. Check the day and the year before saving.");
  });

  it("F-A4: a check older than 36 hours may be out of date", () => {
    const now = new Date("2026-11-14T22:00:00Z");
    expect(checkedWords("2026-11-13T22:00:00Z", now, "America/Chicago")).toEqual({ words: "Checked Nov 13, 2026", stale: false });
    expect(checkedWords("2026-11-13T10:00:00Z", now, "America/Chicago").stale).toBe(false); // 36 hours exactly
    expect(checkedWords("2026-11-13T09:59:59Z", now, "America/Chicago")).toEqual({ words: "This result may be out of date", stale: true });
    expect(checkedWords(null, now, "America/Chicago")).toEqual({ words: "Not checked yet", stale: false });
  });

  it("I-N3: a result the daily re-check leaves alone by design (an ended application, a closed grant) shows its date, never out of date", () => {
    const now = new Date("2026-11-14T22:00:00Z");
    expect(checkedWords("2026-11-01T22:00:00Z", now, "America/Chicago", true)).toEqual({ words: "Checked Nov 1, 2026", stale: false });
    expect(checkedWords("2026-11-01T22:00:00Z", now, "America/Chicago", false).stale).toBe(true);
    for (const stage of ["submitted", "awarded", "declined", "withdrawn"]) expect(neverRechecked(stage, false), stage).toBe(true);
    for (const stage of ["discovered", "eligibility_review", "client_information_needed"]) expect(neverRechecked(stage, false), stage).toBe(false);
    expect(neverRechecked("eligibility_review", true)).toBe(true); // its grant is certainly closed (T23-c)
  });

  it("I-N3: the ended stages are the ones private.grant_stage_open (the daily re-check's skip) names", () => {
    const sql = readFileSync("supabase/migrations/20261124100015_grants_applications.sql", "utf8");
    const listed = sql.match(/grant_stage_open\(p_stage text\)[\s\S]*?not in \(([^)]*)\)/)?.[1];
    expect(listed?.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...ENDED_STAGES]);
  });
});

describe("Minor 1: a waiting judgement whose grant's origin is not known is test data (F4: fail closed)", () => {
  it("loadReviewQueue marks it test data", async () => {
    const { loadReviewQueue } = await import("@/lib/grants/data");
    const results: Record<string, unknown[]> = {
      grant_judgements_waiting: [{ fact_id: 9, application_id: 5, requirement_id: 7 }],
      grant_applications: [], // the application's grant could not be read
    };
    const chain = (name: string): unknown => new Proxy(() => undefined, {
      get: (_, prop) => (prop === "then" ? (resolve: (v: unknown) => void) => resolve({ data: results[name] ?? [], error: null }) : () => chain(name)),
      apply: () => chain(name),
    });
    const fake = { from: (table: string) => chain(table), rpc: (fn: string) => chain(fn) };
    const queue = await loadReviewQueue(fake as never, 1, 2);
    expect(queue.judgements).toEqual([expect.objectContaining({ application_id: 5, testData: true })]);
  });
});
