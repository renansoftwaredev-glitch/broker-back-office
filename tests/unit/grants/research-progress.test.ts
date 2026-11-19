// Phase 3 Task 26 (spec §8.3, §15.1, §15.2, §16.2): the Funder research page's states. One primary action per state ("Research this funder",
// then "Save review", then "Approve research"), each with one plain next step, and the removed-statements line.
import { expect, test } from "vitest";
import { removedWords, researchState } from "@/components/grants/research-progress";

const draft = { profile: true, approved: false, saved: false, changed: false };

test("before any research, the one primary action is Research this funder", () => {
  for (const role of ["owner", "admin", "staff"] as const) {
    expect(researchState({ ...draft, profile: false }, role)).toEqual({
      primary: "research", status: null, next: "Next: choose Research this funder to read this grant's official documents.",
    });
  }
});

test("draft research is not reviewed; its primary action is Save review, for staff and owners alike", () => {
  for (const role of ["owner", "staff"] as const) {
    expect(researchState(draft, role)).toEqual({
      primary: "save",
      status: "Draft research: not reviewed",
      next: "Next: review the research. Check each statement against its quote, remove any that is wrong, add any that is missing, then save the review.",
    });
  }
  // a statement added or removed since the save: the review is saved again before anyone approves it (GR033)
  expect(researchState({ ...draft, saved: true, changed: true }, "owner").primary).toBe("save");
});

test("a saved review: owners and admins approve it; staff wait, with no primary action", () => {
  const saved = { ...draft, saved: true };
  for (const role of ["owner", "admin"] as const) {
    expect(researchState(saved, role)).toEqual({
      primary: "approve", status: "Draft research: not reviewed", next: "Next: approve the research. Approving drafts this grant's eligibility rules for the requirement review.",
    });
  }
  expect(researchState(saved, "staff")).toEqual({ primary: null, status: "Draft research: not reviewed", next: "Next: an owner or admin approves the research." });
});

test("approved research has no primary action here; the next step is the strategy brief", () => {
  expect(researchState({ ...draft, saved: true, approved: true }, "staff")).toEqual({
    primary: null, status: null, next: "Next: build the strategy brief on each application of this grant.",
  });
});

test("the removed-statements line counts in words that fit the number, and says nothing for none", () => {
  expect(removedWords(0)).toBeNull();
  expect(removedWords(1)).toBe("1 statement was removed because it could not be traced to a source.");
  expect(removedWords(3)).toBe("3 statements were removed because they could not be traced to a source.");
});
