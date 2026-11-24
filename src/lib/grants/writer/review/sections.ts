/**
 * The sections one job judges, from every section of the plan and those with words in the round (Task 28 fix round 1, M9: taken out of
 * the handler as it was, for eval W5; moved here from `jobs/review-proposal.ts` so scripts can use it without the job's server imports).
 * With no published rubric (criterionRefKey null), the one section. Else the sections mapped to the criterion; a criterion no section maps
 * to is judged against the whole text; "not_judged" when every section mapped to it has no words yet (Task 18, carried from the Task 17
 * re-review): it is never judged against the other sections' text, and no call is made.
 */
export function sectionsToJudge<S extends { id: number; criterion_ref_keys: string[] }>(
  all: { criterion_ref_keys: string[] }[], reviewed: S[], criterionRefKey: string | null, sectionId: number | null,
): S[] | "not_judged" {
  const mapped = criterionRefKey === null ? reviewed.filter((s) => s.id === sectionId) : reviewed.filter((s) => s.criterion_ref_keys.includes(criterionRefKey));
  if (criterionRefKey !== null && mapped.length === 0 && all.some((s) => s.criterion_ref_keys.includes(criterionRefKey))) return "not_judged";
  return mapped.length > 0 || criterionRefKey === null ? mapped : reviewed;
}
