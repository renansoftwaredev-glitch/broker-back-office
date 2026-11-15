// Grant intelligence Task 19 (spec §7.1, R2, R3): the eligibility decision. INELIGIBLE needs a hard, approved rule not met on confirmed
// facts of a verified record. ELIGIBLE needs an approved complete review of this version, every hard rule met on confirmed facts and a
// verified record; finding no disqualifier is never enough. Anything else is NEEDS VERIFICATION, with its reasons. The opportunity status
// (open, closed, program only) and preparation readiness are separate results: only the record's verification is read here. Pure.
import type { Verification } from "../status";
import { compare } from "./comparators";
import { NV_REASONS, type EligibilityInput, type EligibilityResult, type Finding, type NvReason } from "./types";

// what staff can do when the record is not verified; test data is never a real opportunity, so it is never decided either
const SOURCE_ACTION: Record<Exclude<Verification, "verified">, string> = {
  stale: "Refresh the record from its source",
  unreviewed: "Review this grant record",
  no_close_date: "Find the close date on the official page",
  closes_today_time_unknown: "Check the closing time on the official page",
  test_data: "Check the live record of this grant",
};

export function checkEligibility(input: EligibilityInput): EligibilityResult {
  const { requirements, profile, status, review, record, today } = input;
  const current = review !== null && review.hashMatches; // a review of another version is void
  const textResolved = current && review.textResolved;
  const verified = status.verification === "verified";
  const reasons = new Set<NvReason>();
  const findings: Finding[] = [];
  const note = (kind: "review" | "eligibility_text" | "source", requirement_text: string, citation_section: string, explanation: string, missing: string | null, action: string) =>
    findings.push({ requirement_id: null, kind, outcome: "unknown", severity: "hard", requirement_text, citation_url: record.official_url, citation_section, fact_id: null, explanation, missing, action });

  if (!(current && review.approved && review.complete)) {
    reasons.add("not_reviewed");
    note("review", "A person reviews the complete eligibility requirements of this version of the grant", "Requirement review",
      review !== null && !review.hashMatches ? "This grant changed after its requirements were reviewed, so that review no longer applies" : "The full eligibility rules of this grant have not been reviewed yet",
      null, "Review the official requirements");
  }
  if (current && review.missingSources > 0) {
    reasons.add("missing_documents");
    note("review", "Every official document on eligibility is read", "Requirement review", `${review.missingSources} official document${review.missingSources === 1 ? "" : "s"} on eligibility not yet read`,
      "The official documents the review could not get", "Get the missing official documents and finish the review");
  }
  if (record.eligibility_text?.trim() && !textResolved) {
    reasons.add("text_unresolved");
    note("eligibility_text", record.eligibility_text, "Eligibility text", "The funder's eligibility text is not yet fully turned into rules", null,
      "Turn each eligibility sentence into a rule, or mark it as no requirement");
  }
  if (status.verification !== "verified") {
    reasons.add("source_stale");
    note("source", "The grant's record is current and verified", "Record status",
      status.verification === "test_data" ? "This is test data, not a real funding opportunity" : `This record is not verified${status.reason ? `: ${status.reason}` : ""}`,
      null, SOURCE_ACTION[status.verification]);
  }

  let ineligible = false;
  const ctx = { profile, today, requirements, textResolved };
  for (const req of requirements) {
    const c = compare(req, ctx);
    findings.push({
      requirement_id: req.id, kind: req.kind, outcome: c.outcome, severity: req.severity, requirement_text: req.requirement_text, citation_url: req.citation_url,
      citation_section: req.citation_section, fact_id: c.fact_id, explanation: c.explanation, missing: c.missing,
      action: [req.approved ? null : "Approve or reject this rule", c.action].filter(Boolean).join("; ") || null,
    });
    if (!req.approved) reasons.add("rule_pending");
    if (req.severity !== "hard") continue; // adjustable findings are shown and never decide
    if (c.outcome === "unknown") reasons.add(c.cause);
    else if (!c.confirmed) reasons.add("facts_to_confirm");
    else if (c.outcome === "not_met" && req.approved && verified) ineligible = true;
  }

  if (ineligible) return { decision: "ineligible", findings, reasons: [] };
  return reasons.size > 0 ? { decision: "needs_verification", findings, reasons: NV_REASONS.filter((r) => reasons.has(r)) } : { decision: "eligible", findings, reasons: [] };
}
