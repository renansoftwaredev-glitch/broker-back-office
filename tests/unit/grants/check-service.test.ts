// Grant intelligence Task 20 (spec §7.1, §9.4, §9.6; rulings T13-l, T19): the pure parts of the eligibility check's service. What the
// engine is given (rules and the review), and the words of the missing-information task and the "What changed" notice.
import { describe, expect, it } from "vitest";
import { engineRequirements, missingTask, reviewSummary, whatChanged } from "@/lib/grants/check-service";
import type { Finding } from "@/lib/grants/eligibility";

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

describe("missingTask", () => {
  const finding = (o: Partial<Finding>): Finding => ({
    requirement_id: null, kind: "review", outcome: "unknown", severity: "hard", requirement_text: "A person reviews the complete eligibility requirements",
    citation_url: "https://grants.gov/x", citation_section: null, fact_id: null, explanation: "x", missing: null, action: null, ...o,
  });
  it("titles the task with the grant and lists what is missing, once each, then the application link", () => {
    const task = missingTask("Rural business grant", [
      finding({ action: "Review the official requirements" }),
      finding({ requirement_id: 3, kind: "max_employees", requirement_text: "Fewer than 50 employees.", missing: "Number of employees", action: "Add this fact" }),
      finding({ requirement_id: 4, kind: "min_years", requirement_text: "At least 2 years in business.", outcome: "not_met", action: "Confirm this fact" }),
      finding({ requirement_id: 5, kind: "naics", outcome: "met" }),
      finding({ requirement_id: 6, kind: "request_range", severity: "adjustable", missing: "Amount requested" }),
      finding({ requirement_id: 7, kind: "location", missing: "Number of employees" }),
    ], "/clients/1/grants/applications/2");
    expect(task.title).toBe("Get missing grant information for Rural business grant");
    expect(task.description).toBe([
      "Missing information for this grant application:",
      "- Review the official requirements",
      "- Number of employees",
      "- Confirm this fact (At least 2 years in business.)",
      "Open the application: /clients/1/grants/applications/2",
    ].join("\n"));
  });
  it("keeps the title within a task title's 200 characters and the description within 4,000", () => {
    const many = Array.from({ length: 200 }, (_, i) => finding({ missing: `Item ${i} ${"x".repeat(80)}` }));
    const task = missingTask("A".repeat(500), many, "/clients/1/grants/applications/2");
    expect(task.title.length).toBeLessThanOrEqual(200);
    expect(task.description.length).toBeLessThanOrEqual(4000);
    expect(task.description.endsWith("Open the application: /clients/1/grants/applications/2")).toBe(true);
  });
  it("names no AI tool and promises nothing", () => {
    const task = missingTask("Grant", [finding({ action: "Review the official requirements" })], "/x");
    expect(`${task.title} ${task.description}`).not.toMatch(/\b(AI|Claude|Anthropic|model|guarantee|will win|chance)\b/i);
  });
});

describe("whatChanged", () => {
  it("says what changed, in words, for each re-check", () => {
    expect(whatChanged("fact_change", null)).toBe("the customer's facts changed");
    expect(whatChanged("fact_expired", null)).toBe("a customer fact expired");
    expect(whatChanged("review_approved", null)).toBe("the grant's eligibility requirements were reviewed and approved");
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
