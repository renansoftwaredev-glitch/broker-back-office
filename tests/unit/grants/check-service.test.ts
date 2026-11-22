// Grant intelligence Task 20 (spec §7.1, §9.4, §9.6; rulings T13-l, T19): the pure parts of the eligibility check's service. What the
// engine is given (rules and the review), and the words of the "What changed" notice. The missing-information task's words are the
// database's (grants_applications.test.sql: ruling T20-b).
import { describe, expect, it } from "vitest";
import { engineRequirements, findingCauses, reviewSummary, whatChanged } from "@/lib/grants/check-service";
import { checkEligibility, type EligibilityInput } from "@/lib/grants/eligibility";
import { buildProfile } from "@/lib/grants/profile";

const rule = (o: Record<string, unknown> = {}) => ({
  id: 1, kind: "max_employees", rule: { max: 50 }, requirement_text: "Fewer than 50 employees.", citation_url: "https://grants.gov/nofo.pdf",
  citation_section: "NOFO p. 3", severity: "hard", origin: "staff", review_state: "approved", approved_hash: "h2", ...o,
});

describe("engineRequirements", () => {
  it("leaves rejected rules out and passes pending ones as not approved", () => {
    const out = engineRequirements([rule({ id: 1, review_state: "rejected" }), rule({ id: 2, review_state: "pending", approved_hash: null })] as never, "h2");
    expect(out.map((r) => [r.id, r.approved])).toEqual([[2, false]]);
  });
  it("a staff rule approved for an older version of the record counts as pending (T13-l)", () => {
    const out = engineRequirements([rule({ id: 1, approved_hash: "h1" }), rule({ id: 2 }), rule({ id: 3, approved_hash: null })] as never, "h2");
    expect(out.map((r) => [r.id, r.approved])).toEqual([[1, false], [2, true], [3, false]]);
  });
  it("a source-field rule is approved by construction (the sync rebuilds it for each version)", () => {
    const out = engineRequirements([rule({ origin: "source_field", approved_hash: null, kind: "applicant_type", rule: { codes: ["22"] } })] as never, "h2");
    expect(out[0]).toMatchObject({ kind: "applicant_type", approved: true, severity: "hard", citation_section: "NOFO p. 3" });
  });
});

describe("reviewSummary", () => {
  const record = { content_hash: "h2", additional_info_url: null as string | null, attachments: [] as unknown };
  const review = (o: Record<string, unknown> = {}) => ({
    id: 9, content_hash: "h2", sources_read: [{ url: "https://grants.gov/a", retrieved_on: "2026-11-14" }], missing_sources: [],
    eligibility_text_resolved: true, outcome: "complete", approved_at: "2026-11-14T10:00:00Z", ...o,
  });
  it("no review is none", () => expect(reviewSummary(null, record)).toBeNull());
  it("reads the review's state and whether it is for this version", () => {
    expect(reviewSummary(review() as never, record)).toEqual({ approved: true, complete: true, missingSources: 0, textResolved: true, hashMatches: true });
    expect(reviewSummary(review({ content_hash: "h1", approved_at: null, outcome: "incomplete", eligibility_text_resolved: false }) as never, record))
      .toEqual({ approved: false, complete: false, missingSources: 0, textResolved: false, hashMatches: false });
  });
  it("counts the missing sources, and every attachment or linked page of the record the review did not read (T19)", () => {
    const withFiles = {
      content_hash: "h2", additional_info_url: "https://agency.gov/eligibility",
      attachments: [{ name: "NOFO", url: "https://grants.gov/nofo.pdf" }, { name: "Guide", url: "https://grants.gov/guide.pdf" }, { name: "Form", url: "https://grants.gov/form.pdf" }],
    };
    const read = review({ sources_read: [{ url: "https://grants.gov/nofo.pdf", retrieved_on: "2026-11-14" }], missing_sources: [{ name: "Guide", url: "https://grants.gov/guide.pdf", reason: "404" }] });
    // the guide is counted once (missing), the form and the linked page were never read
    expect(reviewSummary(read as never, withFiles)?.missingSources).toBe(3);
  });
  it("an odd attachments value is never read as no attachments", () => {
    expect(reviewSummary(review() as never, { ...record, attachments: [{ name: "No link" }, "x"] })?.missingSources).toBe(2);
  });
});

describe("whatChanged", () => {
  it("says what changed, in words, for each re-check", () => {
    expect(whatChanged("fact_change", null)).toBe("the customer's facts changed");
    expect(whatChanged("fact_expired", null)).toBe("a customer fact expired");
    // a rule decision fires it too, and a rejected rule is never "approved" (review 1, M-3)
    expect(whatChanged("review_approved", null)).toBe("the grant's eligibility rules were reviewed");
    expect(whatChanged("opportunity_change", null)).toBe("the grant's record changed");
    expect(whatChanged("manual", null)).toBe("the check was run again");
  });
  it("names the fields a record change touched and the day, from its source", () => {
    expect(whatChanged("opportunity_change", { fields: ["close_date", "close_at", "close_tz", "applicant_codes"], detected_at: "2026-11-13T07:02:00Z", source: "Grants.gov" }))
      .toBe("Grants.gov changed the close date, closing time and eligible applicant types on Nov 13, 2026");
    expect(whatChanged("opportunity_change", { fields: ["submission_text"], detected_at: "2026-11-13T07:02:00Z", source: "Grants.gov" }))
      .toBe("Grants.gov changed the submission text on Nov 13, 2026");
  });
});

// Task 42d (ruling T42b-a): runCheck stores each finding's cause (its NvReason) so the brief can tell the agency's gaps from the client's
describe("findingCauses", () => {
  const review = { approved: true, complete: true, missingSources: 0, textResolved: true, hashMatches: true };
  const input = (over: Partial<EligibilityInput>): EligibilityInput => ({
    requirements: [], profile: new Map(), review, today: "2026-11-20", record: { official_url: "https://grants.gov/x", eligibility_text: null, applicant_codes: [] },
    status: { verification: "verified", reason: null, shown: "open" } as unknown as EligibilityInput["status"], ...over,
  });
  const causesOf = (i: EligibilityInput) => {
    const { findings } = checkEligibility(i);
    return findings.map((f, n) => [f.missing ?? f.requirement_text, findingCauses(i, findings)[n]]);
  };
  const req = (id: number, kind: string, rule: unknown, approved = true) =>
    ({ id, kind, rule, requirement_text: kind, citation_url: "https://grants.gov/x", citation_section: null, severity: "hard", approved }) as EligibilityInput["requirements"][number];

  it("gives who may apply not recorded the rule's cause, and a missing fact the client's", () => {
    expect(causesOf(input({ requirements: [req(1, "max_employees", { max: 50 })] }))).toEqual([
      ["Who may apply is not recorded", "text_unresolved"], ["Employees", "missing_facts"],
    ]);
  });
  it("gives the check's notes their own reasons, a pending rule its comparator's cause, and a decided finding none", () => {
    const profile = buildProfile([{ id: 1, field_key: "employees", value: { count: 12, basis: "employees" }, state: "confirmed", created_at: "2026-11-01T00:00:00Z", valid_until: null, supersedes_id: null }], "2026-11-20");
    const got = causesOf(input({
      review: { ...review, approved: false, missingSources: 2, textResolved: false }, profile,
      record: { official_url: "https://grants.gov/x", eligibility_text: "Small businesses only.", applicant_codes: [] },
      status: { verification: "stale", reason: "not checked lately", shown: "open" } as unknown as EligibilityInput["status"],
      requirements: [req(1, "applicant_type", { codes: ["23"] }), req(2, "max_employees", { max: 50 }), req(3, "other", {}, false)],
    }));
    expect(got.map(([, cause]) => cause)).toEqual(["not_reviewed", "missing_documents", "text_unresolved", "source_stale", "missing_facts", null, "text_unresolved"]);
  });
});
