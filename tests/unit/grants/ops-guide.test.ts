// Grant platform Phase 5 bridge B2 (decisions B2-a to B2-c, B2-g) and the Phase 4 merge: withOpsSteps puts Phase 4's writing and Phase 5's next
// step after Phase 3's guide, in one flow with one current step. Pure.
import { describe, expect, it } from "vitest";
import { guideFor, type GuideSnapshot } from "@/lib/grants/guide/steps";
import { PACKET_BLOCK_WORDS } from "@/lib/grants/guide/words";
import type { OpsStep } from "@/lib/grants/ops/contract";
import { APPLICATION_ANCHORS, fromAnotherPage, type GuideOf, withOpsSteps } from "@/lib/grants/ops/guide";
import { writerGuide, type WriterSnapshot } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";

const base = "/clients/7/grants/applications/42";
const ready: GuideSnapshot = {
  base, clientId: 7, applicationId: 42, opportunityId: 9, workspaceId: 3, stage: "strategy_approval", decision: "eligible",
  closed: false, missingFactKeys: [], unconfirmedRuleFacts: 0, reviewApproved: true, mayCoverServices: true, disclosureReviewed: true, profileState: "approved",
  brief: { state: "approved", recommendation: "proceed" }, signoffs: { objectives: true, budget: true, professional: "reviewed" }, openEvidence: 0,
  professionalPoints: [], testData: false,
};
const snap = (o: Partial<GuideSnapshot> = {}) => guideFor({ ...ready, ...o });
const lead: OpsStep = { key: "choose_lead", title: "Choose a lead", why: "One person is responsible.", who: "you", href: "#ops-team", blockedBy: null };
const checklist: OpsStep = { ...lead, key: "build_checklist", title: "Add what the funder asks for", href: "#ops-checklist" };
const upload: OpsStep = { ...lead, key: "register_version", title: "Upload the final file", href: "#ops-versions" };
const last = <T>(xs: T[]) => xs[xs.length - 1]!;

// Phase 4's guide over one application's writing, as guide.test.ts scripts it
const START: WriterSnapshot = {
  base, stage: "strategy_approval", outside: false, testData: false, input: { current: true }, started: false, scope: "full_drafting", planConfirmed: false,
  sections: [], budget: { needed: false, state: "none", earlierResearch: false, askClient: false },
  review: { state: "none", roundNo: 0, onCurrentText: false, openCritical: 0, codeCritical: [], openJudgement: 0 }, pointsOpen: 1, handChecksOpen: 1, released: false,
};
const WAITS: WriterSnapshot = { ...START, input: null, blocked: { block: "brief_not_approved", way: null, words: null } };
const DRAFT: WriterSnapshot = { ...START, stage: "drafting", started: true, planConfirmed: true, sections: [{ id: 31, title: "Project Summary", required: true, status: "Not started" }] };
const REVIEW: WriterSnapshot = {
  ...DRAFT, stage: "internal_review", sections: [{ id: 31, title: "Project Summary", required: true, status: "Done" }],
  review: { state: "done", roundNo: 1, onCurrentText: true, openCritical: 0, codeCritical: [], openJudgement: 0 },
};
const RELEASE: WriterSnapshot = { ...REVIEW, pointsOpen: 0, handChecksOpen: 0 };
const on = (w: WriterSnapshot, track: GuideOf["track"] = null): GuideOf => ({ track, stage: w.stage as GuideOf["stage"], base, writer: writerGuide(w) });
const outside: GuideOf = { track: "outside", stage: "drafting", base };
const PHASE_3 = snap().map((s) => s.key).filter((k) => k !== "writing");
const current = (steps: ReturnType<typeof withOpsSteps>) => steps.filter((s) => s.state === "current");

describe("withOpsSteps on the outside track", () => {
  it("keeps Phase 3's steps that apply and ends with Phase 5's step", () => {
    expect(withOpsSteps(snap(), outside, null).map((s) => s.key)).toEqual(["profile", "documents", "rules", "eligibility", "disclosure"]);
    expect(last(withOpsSteps(snap(), outside, upload))).toEqual({
      key: "ops", title: "Upload the final file", why: "One person is responsible.", state: "current", who: "you", blockedBy: null,
      action: { label: "Go to Versions and client approval", href: "#ops-versions" },
    });
    expect(last(withOpsSteps(snap(), outside, { ...upload, blockedBy: "The file is still being checked." }))).toMatchObject({ state: "blocked", blockedBy: "The file is still being checked." });
  });
  it("waits only for eligibility (B2-g)", () => {
    expect(last(withOpsSteps(snap({ reviewApproved: false, missingFactKeys: ["annual_revenue"] }), outside, lead)).state).toBe("current");
    expect(last(withOpsSteps(snap({ decision: null }), outside, lead)).state).toBe("upcoming");
  });
});

describe("withOpsSteps on the platform track", () => {
  it("lists Phase 3's steps, then the writing, our own review, the release and the client's part, with one current step at each stage", () => {
    const stages: [WriterSnapshot, string, string][] = [
      [START, "write", `${base}/writing#start`], [DRAFT, "write", `${base}/writing/sections/31`],
      [REVIEW, "own_review", `${base}/writing/approve#points-heading`], [RELEASE, "release", `${base}/writing/approve#release-heading`],
    ];
    for (const [w, key, href] of stages) {
      const steps = withOpsSteps(snap({ stage: w.stage }), on(w), null);
      expect(steps.map((s) => s.key)).toEqual([...PHASE_3, "write", "own_review", "release", "client"]);
      expect(current(steps).map((s) => [s.key, s.action?.href])).toEqual([[key, href]]);
      const at = steps.findIndex((s) => s.state === "current");
      expect(steps.slice(0, at).every((s) => s.state === "done")).toBe(true);
      expect(steps.slice(at + 1).every((s) => s.state === "upcoming" && s.action === null && s.blockedBy === null)).toBe(true);
    }
  });
  it("says Phase 4's own step, its reason and what stops it under the part's title", () => {
    const changed = withOpsSteps(snap({ stage: "drafting" }), on({ ...DRAFT, input: { current: false } }), null).find((s) => s.key === "write")!;
    expect(changed).toMatchObject({ title: "Write the application", state: "current", blockedBy: WRITER_WORDS.researchChanged, action: { label: "Take the new research" } });
    expect(changed.why).toBe(`${WRITER_WORDS.steps[14].title}. ${WRITER_WORDS.steps[14].why}`);
  });
  it("keeps Phase 3's writing step, not ready, until Phase 4 offers Start writing; nothing after it is current", () => {
    const steps = withOpsSteps(snap({ brief: { state: "ready", recommendation: null } }), on(WAITS), lead);
    expect(steps.map((s) => s.key)).toEqual([...PHASE_3, "writing", "ops", "write", "own_review", "release", "client"]);
    expect(current(steps).map((s) => s.key)).toEqual(["decide"]);
    expect(steps.slice(steps.findIndex((s) => s.key === "ops")).every((s) => s.state === "upcoming")).toBe(true);
  });
  it("a grant that closed while it was written: the guide is Phase 3's one Withdraw step, on the application page and in the lists (I1)", () => {
    for (const stage of ["drafting", "internal_review"] as const) {
      const only = snap({ stage, closed: true, brief: { state: "stale", recommendation: null } });
      expect(only.map((s) => [s.why, s.action?.label])).toEqual([[`${PACKET_BLOCK_WORDS.grant_closed} Withdraw the application and tell the client.`, "Withdraw"]]);
      expect(withOpsSteps(only, on({ ...DRAFT, stage, input: { current: false } }), lead)).toEqual(only);
      expect(withOpsSteps(only, { track: null, stage, base }, null)).toEqual(only);
    }
  });
  it("a fact to confirm while the writing runs comes first, and Ready for writing is not listed beside it", () => {
    const steps = withOpsSteps(snap({ stage: "drafting", unconfirmedRuleFacts: 1 }), on(DRAFT), null);
    expect(current(steps).map((s) => s.key)).toEqual(["documents"]);
    expect(steps.map((s) => s.key)).not.toContain("writing");
  });
  // bridge B6-c: a fact changed while the application is written: eligibility, then the brief, then the research, one current step at a time
  it("a fact changed while the application is written: eligibility again, then the brief, then the new research", () => {
    for (const [w, way, words] of [[DRAFT, "Take the new research", WRITER_WORDS.researchChanged], [REVIEW, "Send back to drafting", WRITER_WORDS.researchChangedAtReview]] as const) {
      const held = (block: NonNullable<WriterSnapshot["blocked"]>["block"]) => on({ ...w, input: { current: false }, blocked: { block, way: null, words: null } });
      const stale = { state: "stale", recommendation: null } as const;
      const first = withOpsSteps(snap({ stage: w.stage, decision: "needs_verification", brief: stale, check: { queued: false, outdated: true, needs: {} } }), held("not_eligible"), null);
      expect(current(first).map((s) => [s.key, s.action?.label]), w.stage).toEqual([["eligibility", "Check eligibility again"]]);
      const second = withOpsSteps(snap({ stage: w.stage, brief: stale }), held("brief_stale"), null);
      expect(current(second).map((s) => [s.key, s.action?.label])).toEqual([["brief", "Build the brief again"]]);
      const third = withOpsSteps(snap({ stage: w.stage }), on({ ...w, input: { current: false } }), null);
      expect(current(third).map((s) => [s.blockedBy, s.action?.label])).toEqual([[words, way]]);
    }
  });
  it("an ineligible application being written keeps its one step, Withdraw", () => {
    const only = snap({ stage: "drafting", decision: "ineligible" });
    expect(withOpsSteps(only, on({ ...DRAFT, input: { current: false } }), lead)).toEqual(only);
    expect(only[0]!.action?.label).toBe("Withdraw");
  });
  it("a strategy approved as Decline keeps Phase 3's guide, which ends with Withdraw", () => {
    const declined = snap({ brief: { state: "approved", recommendation: "decline" } });
    expect(withOpsSteps(declined, on({ ...WAITS, blocked: { block: "recommendation_not_proceed", way: null, words: null } }), lead)).toEqual(declined);
    expect(last(declined).action?.label).toBe("Withdraw");
  });
  it("asks for the lead, the dates and the checklist before the writing starts", () => {
    for (const ops of [lead, checklist]) {
      const steps = withOpsSteps(snap(), on(START), ops);
      expect(steps.map((s) => s.key)).toEqual([...PHASE_3, "ops", "write", "own_review", "release", "client"]);
      expect(current(steps).map((s) => s.title)).toEqual([ops.title]);
    }
  });
  it("an empty checklist waits beside the writing once it started, and never holds it, the review or the release", () => {
    for (const [w, key] of [[DRAFT, "write"], [REVIEW, "own_review"], [RELEASE, "release"]] as const) {
      const steps = withOpsSteps(snap({ stage: w.stage }), on(w), checklist);
      expect(current(steps).map((s) => s.key)).toEqual([key]);
      expect(steps.find((s) => s.key === "ops")).toMatchObject({ title: checklist.title, state: "upcoming" });
    }
    expect(current(withOpsSteps(snap({ stage: "drafting" }), on(DRAFT), lead)).map((s) => s.title)).toEqual(["Choose a lead"]); // a lead always leads
  });
  it("a file uploaded by hand before the release waits for it (B4-f)", () => {
    const approve: OpsStep = { ...upload, key: "approve_inside", title: "Approve the file inside the agency" };
    const steps = withOpsSteps(snap({ stage: "drafting" }), on(DRAFT), approve);
    expect(last(steps)).toMatchObject({ key: "ops", title: approve.title, state: "upcoming" });
    expect(current(steps).map((s) => s.key)).toEqual(["write"]);
  });
  it("test data: Phase 3's block stands until the writing opens; the release and the client's part are blocked (GR102)", () => {
    const waits = withOpsSteps(snap({ testData: true }), on({ ...WAITS, blocked: undefined, testData: true }), lead);
    expect(current(waits).map((s) => [s.key, s.title])).toEqual([["writing", "Not ready for writing"]]);
    expect(waits.slice(-2).map((s) => [s.key, s.state, s.blockedBy])).toEqual([["release", "blocked", WRITER_WORDS.testData], ["client", "blocked", WRITER_WORDS.testData]]);
    const written = withOpsSteps(snap({ testData: true, stage: "drafting" }), on({ ...DRAFT, testData: true }), null);
    expect(current(written).map((s) => s.key)).toEqual(["write"]);
    expect(written.map((s) => s.key)).not.toContain("writing");
  });
  it("from the release on, everything before is done and Phase 5's step is current, whatever Phase 3 reads by then", () => {
    const decide: OpsStep = { ...lead, key: "record_decision", title: "Record the funder's decision", href: "#ops-outcome" };
    for (const stage of ["client_review", "ready_to_submit", "submitted", "awarded"] as const) {
      const late = snap({ stage, closed: true, brief: { state: "stale", recommendation: null } });
      const steps = withOpsSteps(late, { track: null, stage, base }, decide);
      expect(steps.map((s) => s.key)).toEqual([...PHASE_3, "write", "own_review", "release", "ops"]);
      expect(steps.slice(0, -1).every((s) => s.state === "done" && s.action === null && s.blockedBy === null)).toBe(true);
      expect(last(steps)).toMatchObject({ title: decide.title, state: "current" });
    }
  });
  // the customers' list and the Strategy page, which read neither Phase 4's guide nor Phase 5's step
  it("without Phase 4's guide it names the writing stages by the application page's own titles (M2), then With the client; before the writing Phase 3's guide stands", () => {
    const titles = (w: WriterSnapshot) => withOpsSteps(snap({ stage: w.stage }), on(w), null).map((s) => s.title);
    const listed = (stage: GuideOf["stage"], over: Partial<GuideSnapshot> = {}) => withOpsSteps(snap({ stage, ...over }), { track: null, stage, base }, null);
    expect(last(listed("drafting"))).toMatchObject({ key: "write", title: "Write the application", state: "current", who: "you", action: { label: "Open Writing", href: `${base}/writing` } });
    for (const w of [DRAFT, REVIEW]) expect(titles(w)).toContain(last(listed(w.stage as "drafting")).title);
    expect(last(listed("internal_review"))).toMatchObject({ key: "own_review", title: "Our own review", state: "current", action: { label: "Open Writing", href: `${base}/writing` } });
    for (const stage of ["client_review", "ready_to_submit"] as const) {
      expect(last(listed(stage))).toMatchObject({ key: "client", title: "With the client", state: "current", who: "ask_client", action: null });
    }
    for (const stage of ["drafting", "internal_review", "client_review"] as const) {
      expect(current(listed(stage))).toHaveLength(1);
      expect(listed(stage).some((s) => s.title.includes("eady for writing")), stage).toBe(false);
    }
    // what Phase 3 holds comes first; test data's own block never stops its writing
    expect(current(listed("drafting", { brief: { state: "stale", recommendation: null } })).map((s) => s.key)).toEqual(["brief"]);
    expect(last(listed("drafting", { brief: { state: "stale", recommendation: null } }))).toMatchObject({ title: "Write the application", state: "upcoming", action: null });
    expect(listed("drafting", { closed: true }).map((s) => [s.title, s.action?.label])).toEqual([["Not ready for writing", "Withdraw"]]);
    expect(current(listed("drafting", { testData: true })).map((s) => s.title)).toEqual(["Write the application"]);
    expect(withOpsSteps(snap(), { track: null, stage: "strategy_approval" }, null)).toEqual(snap());
  });
  it("appends nothing to a withdrawn or closed-out application, nor to an ineligible one, whose only step is Withdraw", () => {
    expect(withOpsSteps(snap({ stage: "withdrawn" }), { track: null, stage: "withdrawn" }, null)).toEqual(snap({ stage: "withdrawn" }));
    expect(last(withOpsSteps(snap({ stage: "awarded" }), { track: null, stage: "awarded" }, null)).key).toBe("release");
    const only = snap({ decision: "ineligible" });
    expect(only).toHaveLength(1);
    for (const app of [on(START, "platform"), on(START), outside]) expect(withOpsSteps(only, app, lead)).toEqual(only);
  });
});

describe("fromAnotherPage", () => {
  it("links the application page's steps from another page to the places they are done there (fix round 2, M-g)", () => {
    const step = (href: string, key = "eligibility") => ({ key, action: { label: "x", href } });
    // Withdraw and Check eligibility again are its buttons under #application-actions; a section's step goes to the section; other pages stay
    expect([base, "#ops-versions", `${base}/strategy`, "/clients/7/grants/9"].map((h) => fromAnotherPage(step(h), base).action.href))
      .toEqual([`${base}#application-actions`, `${base}#ops-versions`, `${base}/strategy`, "/clients/7/grants/9"]);
    expect(fromAnotherPage({ key: "eligibility", action: null }, base)).toEqual({ key: "eligibility", action: null });
    // fix round 3 (I1): the disclosure step to its own section there, as the page's own list anchors it (APPLICATION_ANCHORS)
    expect(fromAnotherPage(step(base, "disclosure"), base).action.href).toBe(`${base}#disclosure`);
    expect(APPLICATION_ANCHORS).toEqual({ disclosure: "#disclosure", "*": "#application-actions" });
  });
});
