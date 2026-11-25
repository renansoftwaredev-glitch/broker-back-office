// Phase 3 Task 37 fix round 1 (task-37-review.md I-2, I-3, M-6, M-7; rulings T37-b, T37-c): the Strategy page's state as one pure function, and
// the one definition of an open missing item that the guide's count, the "Missing items" list and the "Still open" list all read.
import { describe, expect, it } from "vitest";
import { acceptedSinceBuilt, agencyFixOf, openGapIds, type StrategyInput, strategyState } from "@/lib/grants/strategy-state";

const TODAY = "2026-11-20";
describe("openGapIds", () => {
  const gaps = [
    { id: 1, neededFactKey: "employees", neededDocKind: null, needs: "none" },
    { id: 2, neededFactKey: null, neededDocKind: "support_letter", needs: "none" },
    { id: 3, neededFactKey: null, neededDocKind: null, needs: "none" },
    { id: 4, neededFactKey: "matching_funds", neededDocKind: null, needs: "none" },
    { id: 5, neededFactKey: null, neededDocKind: "project_budget", needs: "none" },
  ];
  const none = { knownKeys: new Set<string>(), documents: [], accepted: new Set<string>(), today: TODAY };
  it("leaves every gap open with nothing fixed or accepted", () => {
    expect(openGapIds(gaps, none)).toEqual([1, 2, 3, 4, 5]);
  });
  it("closes a gap fixed by a known key (knownFacts: the key's newest fact is usable, T31-a)", () => {
    expect(openGapIds(gaps, { ...none, knownKeys: new Set(["employees"]) })).toEqual([2, 3, 4, 5]);
  });
  it("closes a gap fixed by a read document of its kind, and not by an unread or out-of-date one", () => {
    const documents = [
      { kind: "support_letter", text_status: "read", valid_until: null, stored: true },
      { kind: "project_budget", text_status: "read", valid_until: "2026-11-19", stored: true }, // past its last day
      { kind: "project_budget", text_status: "pending", valid_until: null, stored: true },
    ];
    expect(openGapIds(gaps, { ...none, documents })).toEqual([1, 3, 4, 5]);
  });
  // Task 39 fix round 1 (ruling T39-i): reviewer comments are never read in Phase 3, so a stored one closes its gap; a disposed one does not
  it("closes a reviewer comments gap with a stored reviewer comments document, though it is never read", () => {
    const asked = [{ id: 6, neededFactKey: null, neededDocKind: "reviewer_feedback", needs: "none" }];
    expect(openGapIds(asked, { ...none, documents: [{ kind: "reviewer_feedback", text_status: "pending", valid_until: null, stored: true }] })).toEqual([]);
    expect(openGapIds(asked, { ...none, documents: [{ kind: "reviewer_feedback", text_status: "pending", valid_until: null, stored: false }] })).toEqual([6]);
    // every other kind still needs its reading: a stored support letter not read leaves its gap open
    expect(openGapIds(gaps, { ...none, documents: [{ kind: "support_letter", text_status: "pending", valid_until: null, stored: true }] })).toEqual([1, 2, 3, 4, 5]);
  });
  // Task 42d (ruling T42c-b): a registration is shown by its confirmed fact (SHOWN_BY_FACT, the table checkBrief reads), so a staff claim asking
  // for a registration document is not left open while the registrations fact is known; no other kind is closed by a fact
  it("closes a registration document gap with the registrations fact known, and no other kind by a fact", () => {
    const asked = [{ id: 9, neededFactKey: null, neededDocKind: "registration", needs: "none" }, ...gaps];
    expect(openGapIds(asked, { ...none, knownKeys: new Set(["registrations"]) })).toEqual([1, 2, 3, 4, 5]);
    expect(openGapIds(asked, none)).toEqual([9, 1, 2, 3, 4, 5]);
    expect(openGapIds(asked, { ...none, knownKeys: new Set(["support_letter", "project_budget"]) })).toEqual([9, 1, 2, 3, 4, 5]);
  });
  it("closes a gap the client accepted with a note (evidence:<id>)", () => {
    expect(openGapIds(gaps, { ...none, accepted: new Set(["evidence:3", "objectives"]) })).toEqual([1, 2, 4, 5]);
  });
  // Gate 3C I-2: a document disposed of no longer counts, as Readiness and spec §18.3 read it, though its text was read
  it("leaves a gap open when the only read document of its kind was disposed of", () => {
    expect(openGapIds(gaps, { ...none, documents: [{ kind: "support_letter", text_status: "read", valid_until: null, stored: false }] })).toEqual([1, 2, 3, 4, 5]);
  });
  // Gate 3C I-1: the agency's own to-dos (a stale source, the AI rule not recorded, low Research Confidence, a person's check of a rule) are
  // never a missing item the client is asked for, so they are never open and never counted
  it("leaves out the agency's own work, whatever it names", () => {
    const agency = [{ id: 7, neededFactKey: null, neededDocKind: null, needs: "agency" }, { id: 8, neededFactKey: "employees", neededDocKind: null, needs: "agency" }];
    expect(openGapIds([...gaps, ...agency], none)).toEqual([1, 2, 3, 4, 5]);
  });
});

// Gate 3C I-1, ruling G3C-g: the agency's own work links to where it is done: a fact staff look up (the SBA size standard) on the customer's
// Evidence page, where facts are entered and confirmed; a rule's check on the application; a risk of the research on Funder research
describe("agencyFixOf", () => {
  const hrefs = { applicationHref: "/a", researchHref: "/r", evidenceHref: "/e", programHref: "/p" };
  const claim = (over: Partial<{ needs: string; section: string; neededFactKey: string | null; sources: { kind: string }[] }>) =>
    ({ needs: "agency", section: "missing_evidence", neededFactKey: null, sources: [], ...over });
  // Task 43a (ruling G3C-c): a risk resting on the program's details (funds limited) is checked again on the program's page
  it("opens the program's page for a risk that cites the program's details", () => {
    expect(agencyFixOf(claim({ section: "risks", sources: [{ kind: "program" }] }), hrefs)).toEqual({ href: "/p", label: "Open the program's page" });
    expect(agencyFixOf(claim({ section: "risks", sources: [{ kind: "section" }] }), hrefs)).toEqual({ href: "/r", label: "Open Funder research" });
    expect(agencyFixOf(claim({ needs: "ask_client", section: "risks", sources: [{ kind: "program" }] }), hrefs)).toBeNull();
  });
  it("opens Evidence for a staff-looked-up fact, the application for a rule's check, Funder research for a risk, and nothing for the client's", () => {
    expect(agencyFixOf(claim({ section: "risks", neededFactKey: "size_standard" }), hrefs)).toEqual({ href: "/e", label: "Open Evidence" });
    expect(agencyFixOf(claim({ neededFactKey: "size_standard" }), hrefs)).toEqual({ href: "/e", label: "Open Evidence" });
    expect(agencyFixOf(claim({}), hrefs)).toEqual({ href: "/a", label: "Open the application" });
    expect(agencyFixOf(claim({ section: "risks" }), hrefs)).toEqual({ href: "/r", label: "Open Funder research" });
    expect(agencyFixOf(claim({ needs: "ask_client", neededFactKey: "size_standard" }), hrefs)).toBeNull();
  });
});

const ready: StrategyInput = {
  stage: "strategy_in_progress", decision: "needs_verification", outside: false, ended: false, archived: false, closed: false, profileState: "approved", admin: false,
  brief: { status: "ready", recommendation: null, cap: "investigate", testData: false, professionalReview: null, submitted: false },
  pending: null, gaps: [{ id: 7, text: "Ask for a letter of support." }, { id: 8, text: "Confirm the payroll count." }], openGapIds: [8],
  confirmed: new Set(), points: ["cost_share"], professional: "none",
};
const state = (o: Partial<StrategyInput> = {}) => strategyState({ ...ready, ...o });
const brief = (o: Partial<NonNullable<StrategyInput["brief"]>>) => ({ ...ready.brief!, ...o });

describe("strategyState: the one primary action of each state", () => {
  it("starts strategy work before it has started, only with a decision and an open grant", () => {
    expect(state({ stage: "client_information_needed", brief: null }).primary).toBe("start");
    expect(state({ stage: "eligibility_review", brief: null, decision: null }).primary).toBeNull();
    expect(state({ stage: "eligibility_review", brief: null, closed: true }).primary).toBeNull();
  });
  it("offers nothing on an INELIGIBLE, ended or archived application", () => {
    for (const o of [{ decision: "ineligible" as const }, { ended: true }, { archived: true }]) {
      expect(state(o).open).toBe(false);
      expect(state(o).primary).toBeNull();
    }
  });
  it("builds the brief in strategy work once the research is approved, and waits while one builds", () => {
    expect(state({ brief: null }).primary).toBe("build");
    expect(state({ brief: null, profileState: "ready" }).primary).toBeNull();
    expect(state({ brief: null, pending: "building" }).primary).toBeNull();
    expect(state({ brief: null, pending: "failed" }).primary).toBe("build");
  });
  it("submits a ready brief, and only an owner or admin approves one waiting for approval", () => {
    expect(state().primary).toBe("submit");
    expect(state({ stage: "strategy_approval" }).primary).toBeNull();
    expect(state({ stage: "strategy_approval", admin: true }).primary).toBe("approve");
  });
  it("builds a stale brief again", () => {
    expect(state({ stage: "strategy_approval", brief: brief({ status: "stale" }) }).primary).toBe("build");
  });
  it("T37-c: builds again after Investigate further, never after Proceed or Decline, and only on approved research", () => {
    const approved = (rec: "proceed" | "investigate" | "decline", o: Partial<StrategyInput> = {}) =>
      state({ stage: "strategy_approval", brief: brief({ status: "approved", recommendation: rec }), ...o }).primary;
    expect(approved("investigate")).toBe("rebuild");
    expect(approved("investigate", { profileState: "ready" })).toBeNull();
    expect(approved("investigate", { closed: true })).toBeNull();
    expect(approved("proceed")).toBeNull();
    expect(approved("decline")).toBeNull();
  });
  // Phase 5 bridge B6: while the application is being written on the platform, a stale brief is built, submitted and approved again where it stands
  it("B6: builds, submits and approves again while the application is being written, eligibility first", () => {
    for (const stage of ["drafting", "internal_review"]) {
      const at = (o: Partial<StrategyInput>) => state({ stage, decision: "eligible", ...o }).primary;
      expect(at({ brief: brief({ status: "stale" }) }), stage).toBe("build");
      expect(at({ brief: brief({ status: "stale" }), profileState: "ready" })).toBeNull();
      // fix round 1 (I2): held while the guide's step comes before the brief (eligibility, a closed grant, a check that runs), never beside it
      for (const b of [brief({ status: "stale" }), brief({}), brief({ status: "approved", recommendation: "investigate" })]) expect(at({ brief: b, held: true })).toBeNull();
      expect(at({ brief: brief({ status: "stale" }), held: false })).toBe("build");
      expect(at({ brief: brief({ status: "stale" }), outside: true })).toBeNull();
      expect(at({ brief: brief({}) })).toBe("submit");
      expect(at({ brief: brief({}), admin: true })).toBe("submit");
      expect(at({ brief: brief({ submitted: true }) })).toBeNull();
      expect(at({ brief: brief({ submitted: true }), admin: true })).toBe("approve");
      expect(at({ brief: brief({ status: "approved", recommendation: "investigate" }) })).toBe("rebuild");
      expect(at({ brief: brief({ status: "approved", recommendation: "proceed" }) })).toBeNull();
    }
  });
  it("B6-d: from client review on nothing is built, submitted or approved here", () => {
    for (const stage of ["client_review", "ready_to_submit", "submitted"]) {
      for (const status of ["stale", "ready"]) expect(state({ stage, decision: "eligible", admin: true, brief: brief({ status, submitted: true }) }).primary, `${stage} ${status}`).toBeNull();
      expect(state({ stage, decision: "eligible", brief: brief({ status: "approved", recommendation: "investigate" }) }).primary).toBeNull();
    }
  });
  it("M-6: research still building counts as research, so it is never started again", () => {
    expect(state({ profileState: "building" }).researched).toBe(true);
    expect(state({ profileState: "ready" }).researched).toBe(true);
    expect(state({ profileState: "none" }).researched).toBe(false);
  });
});

describe("strategyState: the approval form's choices (carry 7)", () => {
  it("offers at most the cap, and says why the rest is not offered", () => {
    const s = state({ brief: brief({ cap: "investigate" }) });
    expect(s.allowed).toEqual(["investigate", "decline"]);
    expect(s.notOffered).toEqual([{ recommendation: "proceed", why: "the most this brief allows is Investigate further." }]);
  });
  it("never offers Proceed on test data", () => {
    const s = state({ brief: brief({ cap: "proceed", testData: true }) });
    expect(s.allowed).toEqual(["investigate", "decline"]);
    expect(s.notOffered).toEqual([{ recommendation: "proceed", why: "this brief is built from test data." }]);
  });
  it("offers only Decline on a closed grant", () => {
    const s = state({ closed: true, brief: brief({ cap: "proceed" }) });
    expect(s.allowed).toEqual(["decline"]);
    expect(s.notOffered.map((n) => n.why)).toEqual(["the grant is closed.", "the grant is closed."]);
  });
});

describe("strategyState: what is still open, and the waived review", () => {
  it("T37-b: lists the open gaps by id, then the confirmations and the review still missing", () => {
    expect(state().openItems).toEqual([
      "Confirm the payroll count.", "The client's confirmation of the objectives", "The client's confirmation of the budget",
      "A grant professional's review of the points listed",
    ]);
    expect(state({ openGapIds: [], confirmed: new Set(["objectives", "budget"]), professional: "waived" }).openItems).toEqual([]);
    expect(state({ points: [] }).openItems).not.toContain("A grant professional's review of the points listed");
  });
  it("is waived when the approval recorded a waiver, or before approval when a waiver covers every point", () => {
    expect(state({ brief: brief({ professionalReview: "waived" }) }).waived).toBe(true);
    expect(state({ professional: "waived" }).waived).toBe(true);
    expect(state({ professional: "waived", brief: brief({ professionalReview: "recorded" }) }).waived).toBe(false);
    expect(state({ professional: "reviewed" }).waived).toBe(false);
  });
});

// FR-3 (L48): accepting a missing item is a sign-off, which spec §4.7 does not list among the changes that stale a brief, so the brief keeps
// the words it was built with and one line under it says what changed since
describe("acceptedSinceBuilt", () => {
  const gaps = [{ id: 7, text: "Ask for a letter of support from a rural partner." }, { id: 8, text: "Confirm the number of employees." }];
  it("names the one item accepted since the brief was built, or how many", () => {
    expect(acceptedSinceBuilt(gaps, new Set(["objectives"]))).toBeNull();
    expect(acceptedSinceBuilt(gaps, new Set(["evidence:7"])))
      .toBe("Built before the client accepted going without this: Ask for a letter of support from a rural partner. The brief's words may still ask for it.");
    expect(acceptedSinceBuilt(gaps, new Set(["evidence:7", "evidence:8"])))
      .toBe("Built before the client accepted going without 2 missing items. The brief's words may still ask for them.");
  });
});
