// Grant intelligence Task 19 (spec §7.1, R2, R3): the eligibility decision. INELIGIBLE needs a hard, approved rule not met on confirmed
// facts of a verified record. ELIGIBLE needs an approved complete review of this version, every hard rule met on confirmed facts and a
// verified record; finding no disqualifier is never enough. Anything else is NEEDS VERIFICATION, with its reasons. The opportunity status
// (open, closed, program only) and preparation readiness are separate results: only the record's verification is read here. Pure, and
// independent of input order: requirements are read and returned by id (fix round 1, I-3).
import type { Verification } from "../status";
import { compare, sizeIsDefinitionOnly } from "./comparators";
import { eligibilityTooLong, NV_REASONS, type EligibilityInput, type EligibilityResult, type Finding, type NvReason } from "./types";

// what staff can do when the record is not verified; test data is never a real opportunity, so it is never decided either (findings.ts links each)
export const SOURCE_ACTION: Record<Exclude<Verification, "verified">, string> = {
  stale: "Refresh the record from its source",
  unreviewed: "Review this grant record",
  no_close_date: "Find the close date on the official page",
  closes_today_time_unknown: "Check the closing time on the official page",
  test_data: "Check the live record of this grant",
};

/** Who may apply, recorded as a rule on the requirements page (findings.ts links it). */
export const WHO_MAY_APPLY = "Add a rule saying who may apply, quoted from the official documents";
/** Fix round 4 (rulings 2, 3): the review's approval, which owners and admins end, and a rule on who may apply that only can be adjusted (findings.ts).
 *  Fix round 5 (Known 2): that one ends when a rule that must be met is added (an approved rule can no longer be rejected), which any member adds. */
export const REVIEW_REQUIREMENTS = "Review the official requirements";
export const WHO_ADJUSTABLE = "Add a rule that must be met saying who may apply, quoted from the official documents";

export function checkEligibility(input: EligibilityInput): EligibilityResult {
  const { profile, status, review, record } = input;
  const requirements = [...input.requirements].sort((a, b) => a.id - b.id);
  const today = input.today.slice(0, 10); // a full ISO timestamp reads as its date (M-6)
  const current = review !== null && review.hashMatches; // a review of another version is void
  const tooLong = eligibilityTooLong(record.eligibility_text); // Minor 6: never reviewed from a cut copy
  const textResolved = current && review.textResolved && !tooLong;
  const verified = status.verification === "verified";
  const reasons = new Set<NvReason>();
  const findings: Finding[] = [];
  const note = (kind: "review" | "eligibility_text" | "source", requirement_text: string, citation_section: string, explanation: string, missing: string | null, action: string) =>
    findings.push({ requirement_id: null, kind, outcome: "unknown", severity: "hard", requirement_text, citation_url: record.official_url, citation_section, fact_id: null, explanation, missing, action });

  if (!(current && review.approved && review.complete)) {
    reasons.add("not_reviewed");
    note("review", "A person reviews the complete eligibility requirements of this version of the grant", "Requirement review",
      review !== null && !review.hashMatches ? "This grant changed after its requirements were reviewed, so that review no longer applies" : "The full eligibility rules of this grant have not been reviewed yet",
      null, REVIEW_REQUIREMENTS);
  }
  if (current && review.missingSources !== 0) { // a count that is not a plain zero (NaN, negative) is never read as none (M-1)
    reasons.add("missing_documents");
    note("review", "Every official document on eligibility is read", "Requirement review", `${Number.isInteger(review.missingSources) && review.missingSources > 0 ? `${review.missingSources} official document${review.missingSources === 1 ? "" : "s"}` : "Official documents"} on eligibility not yet read`,
      "The official documents the review could not get", "Get the missing official documents and finish the review");
  }
  if (record.eligibility_text?.trim() && !textResolved) {
    reasons.add("text_unresolved");
    note("eligibility_text", record.eligibility_text, "Eligibility text",
      tooLong ? "The funder's eligibility text is too long to review here" : "The funder's eligibility text is not yet fully turned into rules", null,
      tooLong ? "Review the eligibility text in the official documents and record each rule it sets" : "Turn each eligibility sentence into a rule, or mark it as no requirement");
  }
  if (status.verification !== "verified") {
    reasons.add("source_stale");
    note("source", "The grant's record is current and verified", "Record status",
      status.verification === "test_data" ? "This is test data, not a real funding opportunity" : `This record is not verified${status.reason ? `: ${status.reason}` : ""}`,
      null, SOURCE_ACTION[status.verification]);
  }

  // E2 (foundation check): a rule on who may apply that only can be adjusted is there but never decides, so the rules are what is unresolved
  const adjustable = requirements.some((q) => q.kind === "applicant_type")
    ? { explanation: "The rule on who may apply is marked Can be adjusted, and a rule that can be adjusted never decides eligibility",
        missing: "Who may apply is not recorded as a rule that must be met", action: WHO_ADJUSTABLE }
    : null;
  // the record's applicant codes always come with their rule; without it they are never read as no restriction (M-2)
  if (record.applicant_codes.length > 0 && !requirements.some((q) => q.kind === "applicant_type" && q.severity === "hard")) {
    // fix round 3 (m2): with none built from the codes too, since reading the record again builds none
    reasons.add("text_unresolved");
    findings.push({
      requirement_id: null, kind: "applicant_type", outcome: "unknown", severity: "hard", requirement_text: `Eligible applicant codes: ${record.applicant_codes.join(", ")}`,
      citation_url: record.official_url, citation_section: "Eligible applicants", fact_id: null,
      ...(adjustable ?? { explanation: "The record lists eligible applicant codes, but no rule was built from them", missing: "Who may apply is not recorded as a rule", action: WHO_MAY_APPLY }),
    });
  } else if (!requirements.some((q) => q.kind === "applicant_type" && q.severity === "hard")) {
    // fix wave A, F-A1 (C-1, R2): who may apply is part of every grant's rules; with no hard rule saying it (a search-only record
    // has no codes to build one from) the rules were not fully recorded, so never ELIGIBLE. Fix round 6 (review-fix5.md I-1): a pending one is not
    // ELIGIBLE either (rule_pending, below), and its approval is the step, so no "Add a rule" here asks for another without end. Fix round 7 (review-fix6.md
    // m-2): beside one that can be adjusted, the words say so and ask for one that must be met
    reasons.add("text_unresolved");
    findings.push({
      requirement_id: null, kind: "applicant_type", outcome: "unknown", severity: "hard", requirement_text: "Who may apply", citation_url: record.official_url,
      citation_section: "Eligible applicants", fact_id: null,
      ...(adjustable ?? { explanation: "No approved rule of this grant says who may apply", missing: "Who may apply is not recorded", action: WHO_MAY_APPLY }),
    });
  }

  let ineligible = false;
  const ctx = { profile, today, requirements, textResolved, recordCodes: record.applicant_codes, judgements: input.judgements };
  const sizeDefinition = sizeIsDefinitionOnly(requirements);
  for (const req of requirements) {
    if (req.kind === "small_business_size" && sizeDefinition) {
      // only the definition of small for the applicant finding, which carries it (T19-c); a pending one still holds the decision
      if (!req.approved) reasons.add("rule_pending");
      continue;
    }
    const c = compare(req, ctx);
    const severity = req.kind === "request_range" ? "adjustable" : req.severity; // spec §7.1, I-2: whatever the row says
    findings.push({
      requirement_id: req.id, kind: req.kind, outcome: c.outcome, severity, requirement_text: req.requirement_text, citation_url: req.citation_url,
      citation_section: req.citation_section, fact_id: c.fact_id, explanation: c.explanation, missing: c.missing,
      action: [req.approved ? null : "Approve or reject this rule", c.action].filter(Boolean).join("; ") || null,
    });
    if (!req.approved) reasons.add("rule_pending");
    if (severity !== "hard") continue; // adjustable findings are shown and never decide
    if (c.outcome === "unknown") reasons.add(c.cause);
    else if (!c.confirmed) reasons.add("facts_to_confirm");
    else if (c.outcome === "not_met" && req.approved && verified) ineligible = true;
  }

  if (ineligible) return { decision: "ineligible", findings, reasons: [] };
  return reasons.size > 0 ? { decision: "needs_verification", findings, reasons: NV_REASONS.filter((r) => reasons.has(r)) } : { decision: "eligible", findings, reasons: [] };
}
