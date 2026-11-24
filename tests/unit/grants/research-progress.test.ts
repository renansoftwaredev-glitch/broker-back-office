// Phase 3 Task 26 (spec §8.3, §15.1, §15.2, §16.2): the Funder research page's states. One primary action per state ("Research this funder",
// then "Save review", then "Approve research"), each with one plain next step, and the removed-statements line.
import { expect, test } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

vi.mock("@/lib/actions/grant-research", () => ({ removeProfileItem: vi.fn(), saveProfileReview: vi.fn(), approveProfileReview: vi.fn(), addProfileItem: vi.fn() }));

import { NO_LINKS } from "@/components/grants/award-records";
import { PatternSection, PublishedSection } from "@/components/grants/profile-items";
import { ProfileReviewForm } from "@/components/grants/profile-review-form";
import { nothingToReport, removedWords, researchState } from "@/components/grants/research-progress";
import { TestDataNote } from "@/components/grants/test-data-note";
import type { ProfileItemView } from "@/lib/grants/data";

const draft = { profile: true, approved: false, saved: false, changed: false, licence: true, paused: false };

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

// Task 28c (task-26-review.md M-2, spec §8.3 step 3): approving research counts as the licence review, so a review saved without the licence
// tick is saved again with it first, by anyone; Approve research stays disabled until then and says why
test("a review saved without the license tick is saved again with it before anyone approves it", () => {
  for (const role of ["owner", "admin", "staff"] as const) {
    expect(researchState({ ...draft, saved: true, licence: false }, role)).toEqual({
      primary: "save", status: "Draft research: not reviewed",
      next: "Next: tick that each source listed is the funder's own official document, then save the review again.",
    });
  }
});

test("Approve research is disabled until the saved review's license box is ticked, and its words say why", () => {
  const form = (licenceChecked: boolean) =>
    renderToStaticMarkup(createElement(ProfileReviewForm, { clientId: 1, profileId: 2, licenceChecked, primary: !licenceChecked, approve: true, approvePrimary: licenceChecked }))
      .replaceAll("&#x27;", "'");
  const approve = (markup: string) => markup.match(/<button[^>]*>Approve research<\/button>/)?.[0] ?? "";
  const why = "Approve research opens once the saved review confirms that each source listed is the funder's own official document.";
  expect(approve(form(false))).toMatch(/aria-disabled="true"|disabled=""/);
  expect(approve(form(false))).not.toContain("bg-primary");
  expect(form(false)).toContain(why);
  expect(approve(form(true))).not.toMatch(/aria-disabled="true"|disabled=""/);
  expect(approve(form(true))).toContain("bg-primary");
  expect(form(true)).not.toContain(why);
});

// Task 28c (task-26-review.md M-5): while research is paused at the limit, the one next step is the pause's, whatever the review's state
test("paused research: owners and admins raise the limit and start again, staff ask one; no other next step", () => {
  for (const s of [{ profile: false }, {}, { saved: true }, { saved: true, approved: true }]) {
    for (const role of ["owner", "admin"] as const) {
      expect(researchState({ ...draft, ...s, paused: true }, role), JSON.stringify(s)).toMatchObject({
        primary: "research", next: "Next: raise the limit, then start the research again.",
      });
    }
    expect(researchState({ ...draft, ...s, paused: true }, "staff"), JSON.stringify(s)).toMatchObject({ primary: null, next: "Next: ask an owner or admin to raise the limit." });
  }
});

// Task 28c (task-26-review.md M-3): the pattern empty line states its count truthfully: too few linked now, or enough linked now but none
// computed at this version's build (Refresh analysis is offered), or enough and computed, with too few sharing a detail
test("the pattern empty line says why there is no pattern, in a count that is true", () => {
  const empty = (linked: number, refresh: boolean) =>
    renderToStaticMarkup(createElement(PatternSection, { items: [], asOf: null, linked, refresh: refresh ? createElement("button", null, "Refresh analysis") : null }));
  expect(empty(0, false)).toContain(NO_LINKS);
  expect(empty(2, false)).toContain("Too few award records to describe a pattern (2 found).");
  expect(empty(3, true)).toContain("No pattern was computed when this version was built. 3 award records are linked now.");
  expect(empty(3, true)).not.toContain("Too few");
  expect(empty(4, false)).toContain("No pattern can be described from the 4 award records linked: too few of them record the same details.");
  expect(empty(4, false)).not.toContain("Too few award records");
});

// Task 28c (task-26-review.md M-10): the empty line follows the reading, and a part's line is not headed by the part it names
test("What the funder published: no statement found says so far only while sections are unread, and a missing part is not named twice", () => {
  const section = (complete: boolean, items: ProfileItemView[] = []) =>
    renderToStaticMarkup(createElement(PublishedSection, { items, unclear: [], clientId: 1, timeZone: "UTC", add: null, complete }));
  expect(section(false)).toContain("No statement was found in the sections read so far.");
  expect(section(true)).toContain("No statement was found in the documents read.");
  expect(section(true)).not.toContain("so far");
  const missing = (part: ProfileItemView["part"], text: string): ProfileItemView => ({
    id: 1, part, claimType: "missing_evidence", origin: "code", text, citation: null, stale: false, checkAgain: false, buildsOn: [], confidence: null, m: null, documentId: null,
  });
  const list = section(false, [missing("budget_rule", "No budget rules found in the sections read so far (6 of 8).")]).match(/<ul aria-label="What these documents do not say"[\s\S]*?<\/ul>/)?.[0] ?? "";
  expect(list).toContain("No budget rules found in the sections read so far (6 of 8).");
  expect(list).not.toContain("Budget rules:");
});

test("the removed-statements line counts in words that fit the number, and says nothing for none", () => {
  expect(removedWords(0)).toBeNull();
  expect(removedWords(1)).toBe("1 statement was removed because it could not be traced to a source.");
  expect(removedWords(3)).toBe("3 statements were removed because they could not be traced to a source.");
});

// Fix round 1 (I-2, ruling T26-b): "No research yet." never stands in for the research status while the status has something to say: a stop at
// the monthly limit, a document that could not be read, or documents being read.
test("No research yet only when there is no research, no award record and nothing to report", () => {
  const quiet = { versions: 0, awards: 0, paused: false, unreadable: 0, documents: 0 };
  expect(nothingToReport(quiet)).toBe(true);
  for (const change of [{ versions: 1 }, { awards: 2 }, { paused: true }, { unreadable: 1 }, { documents: 1 }]) expect(nothingToReport({ ...quiet, ...change }), JSON.stringify(change)).toBe(false);
});

// Fix round 1 (I-5, spec §6.1 S5): a gating statement the support check did not confirm is listed for staff under its part, with its quote, and a
// gating part that has only such statements shows them, never a blank
test("What the funder published lists the statements the support check did not confirm, under their part", () => {
  const markup = renderToStaticMarkup(createElement(PublishedSection, {
    items: [], clientId: 1, timeZone: "UTC", add: null, complete: true,
    unclear: [{ part: "submission_rule", text: "The narrative is at most 10 pages.", quote: "The narrative is at most 10 pages.", title: "NOFO", url: "https://www.grants.gov/n.pdf", page: 2 }],
  }));
  expect(markup).toContain("Submission rules");
  expect(markup).toContain("The narrative is at most 10 pages.");
  expect(markup).toContain("Our check could not match this to the quote"); // FR-3 (L30)
  expect(markup).toContain("“The narrative is at most 10 pages.”");
  expect(markup).toContain("Page 2");
});

// Fix round 1 (I-6, F4): research built from test documents or by a test model is marked, as test grants are
test("research that is not live carries the test data note; live research none", () => {
  const markup = renderToStaticMarkup(createElement(TestDataNote, { dataOrigin: "simulated", source: "", research: true }));
  expect(markup).toContain('role="note"');
  expect(markup).toContain("This research was built in a test, not from live sources. It is never used for client work.");
  expect(renderToStaticMarkup(createElement(TestDataNote, { dataOrigin: "live", source: "", research: true }))).toBe("");
});

// Task 28b: a part whose every extracted statement the checks dropped is listed as not confirmed, apart from what the documents do not say;
// and a statement quoting a replaced document says what replaced it
test("What the funder published keeps could-not-confirm lines apart from publishes-no lines, and marks a statement from a replaced document", () => {
  const view = (over: Partial<ProfileItemView>): ProfileItemView => ({
    id: 1, part: "criterion", claimType: "missing_evidence", origin: "code", text: "", citation: null, stale: false, checkAgain: false, buildsOn: [], confidence: null,
    m: null, documentId: null, ...over,
  });
  const markup = renderToStaticMarkup(createElement(PublishedSection, {
    clientId: 1, timeZone: "UTC", add: null, unclear: [], complete: true,
    items: [
      view({ id: 1, text: "Could not confirm scoring criteria from the documents read. Check the official documents." }),
      view({ id: 2, part: "budget_rule", text: "This funder publishes no budget rules in the documents read (NOFO)." }),
      view({
        id: 3, part: "eligibility", claimType: "official_requirement", origin: "extract", text: "Small firms may apply.", documentId: 9,
        citation: { quote: "Small businesses may apply.", page: 2, title: "PAPPG 23-1", url: "https://www.nsf.gov/a.pdf", retrievedAt: "2026-01-05T00:00:00Z", replacedBy: "PAPPG 24-1" },
      }),
    ],
  }));
  const list = (name: string) => markup.match(new RegExp(`<ul aria-label="${name}"[\\s\\S]*?</ul>`))?.[0] ?? "";
  expect(list("What our checks could not confirm")).toContain("Could not confirm scoring criteria from the documents read. Check the official documents.");
  expect(list("What our checks could not confirm")).not.toContain("budget rules");
  expect(list("What these documents do not say")).toContain("This funder publishes no budget rules");
  expect(list("What these documents do not say")).not.toContain("Could not confirm");
  expect(markup).toContain("Replaced by PAPPG 24-1. Check the newer document before relying on this.");
});
