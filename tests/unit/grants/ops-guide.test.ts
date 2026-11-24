// Grant platform Phase 5 bridge B2 (decisions B2-a to B2-c, B2-g): withOpsSteps puts Phase 5's next step at the end of Phase 3's guide. Pure.
import { describe, expect, it } from "vitest";
import { guideFor, type GuideSnapshot } from "@/lib/grants/guide/steps";
import type { OpsStep } from "@/lib/grants/ops/contract";
import { withOpsSteps } from "@/lib/grants/ops/guide";

const ready: GuideSnapshot = {
  base: "/clients/7/grants/applications/42", clientId: 7, applicationId: 42, opportunityId: 9, workspaceId: 3, stage: "strategy_approval", decision: "eligible",
  closed: false, missingFactKeys: [], unconfirmedRuleFacts: 0, reviewApproved: true, mayCoverServices: true, disclosureReviewed: true, profileState: "approved",
  brief: { state: "approved", recommendation: "proceed" }, signoffs: { objectives: true, budget: true, professional: "reviewed" }, openEvidence: 0,
  professionalPoints: [], testData: false,
};
const snap = (o: Partial<GuideSnapshot> = {}) => guideFor({ ...ready, ...o });
const lead: OpsStep = { key: "choose_lead", title: "Choose a lead", why: "One person is responsible.", who: "you", href: "#ops-team", blockedBy: null };
const last = <T>(xs: T[]) => xs[xs.length - 1]!;

describe("withOpsSteps", () => {
  it("keeps every Phase 3 step on the platform track and on no track yet", () => {
    for (const track of ["platform", null] as const) {
      expect(withOpsSteps(snap(), track, null).map((s) => s.key)).toEqual(snap().map((s) => s.key));
    }
  });
  it("drops the strategy steps on the outside track", () => {
    expect(withOpsSteps(snap(), "outside", null).map((s) => s.key)).toEqual(["profile", "documents", "rules", "eligibility", "disclosure"]);
  });
  it("appends nothing when there is no Phase 5 step (ended or closed out)", () => {
    expect(withOpsSteps(snap(), "platform", null)).toHaveLength(snap().length);
  });
  it("appends the step last, current, with its words and a link to its section, when every earlier step is done", () => {
    const ops = last(withOpsSteps(snap(), "platform", lead));
    expect(ops).toEqual({
      key: "ops", title: "Choose a lead", why: "One person is responsible.", state: "current", who: "you", blockedBy: null,
      action: { label: "Go to Team and dates", href: "#ops-team" },
    });
  });
  it("is blocked when the step has a blocker", () => {
    const ops = last(withOpsSteps(snap(), "platform", { ...lead, key: "register_version", href: "#ops-versions", blockedBy: "Writing has not started." }));
    expect(ops).toMatchObject({ state: "blocked", blockedBy: "Writing has not started.", action: { label: "Go to Versions and client approval" } });
  });
  it("is upcoming while an earlier step is not done", () => {
    expect(last(withOpsSteps(snap({ reviewApproved: false }), "platform", lead)).state).toBe("upcoming");
    expect(last(withOpsSteps(snap({ reviewApproved: false }), null, lead)).state).toBe("upcoming");
  });
  it("on the outside track waits only for eligibility (B2-g)", () => {
    expect(last(withOpsSteps(snap({ reviewApproved: false, missingFactKeys: ["annual_revenue"] }), "outside", lead)).state).toBe("current");
    expect(last(withOpsSteps(snap({ decision: null }), "outside", lead)).state).toBe("upcoming");
  });
  it("after submission drops Phase 3's writing step on the platform track, so the decision step is current", () => {
    const decide: OpsStep = { key: "record_decision", title: "Record the funder's decision", why: "The funder decides.", who: "you", href: "#ops-outcome", blockedBy: null };
    const after = snap({ stage: "submitted" }); // its brief is no longer in force, so Phase 3's writing step is not done
    expect(after.find((s) => s.key === "writing")?.state).not.toBe("done");
    expect(last(withOpsSteps(after, "platform", decide)).state).toBe("upcoming");
    const steps = withOpsSteps(after, "platform", decide, true);
    expect(steps.map((s) => s.key)).not.toContain("writing");
    expect(last(steps).state).toBe("current");
  });
  it("appends nothing to an ineligible application's guide, whose only step is Withdraw", () => {
    const only = snap({ decision: "ineligible" });
    expect(only).toHaveLength(1);
    for (const track of ["platform", "outside", null] as const) expect(withOpsSteps(only, track, lead)).toEqual(only);
  });
});
