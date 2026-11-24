// Grant writer Phase 4 Task 17 fix round 1 (M2, M3): grant_review_request's refusals in words, read by code (SQLSTATE or GR code) and, for
// a form fault (22023), by hint; never by the message text. Any other error is the house's (dbFailure). Pure.

export const REVIEW_NOT_FOUND = "This review was not found. Open the application's Review page again.";
export const REVIEW_RESEARCH_CHANGED = "The research changed. Take the new research to go on."; // global constraints, fixed words

const WORDS: Record<string, string> = {
  "42501": REVIEW_NOT_FOUND,
  "55000": "A review of this application is running. Its findings appear here when it is done.",
  GR101: REVIEW_RESEARCH_CHANGED,
  // M3: a section was saved between the compliance pass and the request, so the round would cover text the pass never read
  "40001": "A section changed while the review was being set up. Ask for the review again.",
  "22023": "A review runs only while the application is at drafting or internal review, on the platform.",
};
const HINTS: Record<string, string> = {
  // M5: a section whose current version has no words (one started over by hand) is not reviewed
  no_text: "No section has any words yet. Write a section before asking for a review; a section with no words is not reviewed.",
  no_criteria: "The research lists the funder's scoring criteria, but none of them could be read. Check the criteria on the Funder research page.",
  code_findings: "The compliance check could not be saved with the review. Open the Review page again and ask once more.",
};

/** The words of a grant_review_request refusal, or null for an error the house's words cover. */
export function reviewRequestRefusal(error: { code?: string; hint?: string }): string | null {
  if (error.code === "22023" && error.hint !== undefined && Object.hasOwn(HINTS, error.hint)) return HINTS[error.hint]!;
  return error.code !== undefined && Object.hasOwn(WORDS, error.code) ? WORDS[error.code]! : null;
}
