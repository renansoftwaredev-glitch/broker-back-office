import { describe, expect, it } from "vitest";
import type { OpsSnapshot } from "@/lib/grants/ops/contract";
import { opsNextStep, writesHere } from "@/lib/grants/ops/next-step";
import { SUBMISSION_LINE } from "@/lib/grants/ops/words";

// Contract C-3 (spec §9, §10): "What happens next" on the application page, one case per OpsStepKey in order.
const DUE = { id: 1, dueAt: "2029-06-15T13:00:00.000Z", dueTz: "America/New_York", done: false, assigneeId: "u-1" };
const base: OpsSnapshot = {
  applicationId: 7,
  lead: { userId: "u-1", name: "lead@example.com" },
  prepTrack: "outside",
  milestones: [{ ...DUE, kind: "client_documents" }],
  checklist: { required: 2, ready: 0, missing: 2, expiring: 0 },
  currentVersion: null,
  approval: { state: "none", approvalId: null },
  submission: null,
  outcome: null,
  closedOutOn: null,
  testData: false,
  deadline: { at: null, date: "2029-06-29", tz: "America/New_York" },
  releasedPackage: null,
  releasedHere: false,
  withdrawnSource: null,
};
const snap = (over: Partial<OpsSnapshot>): OpsSnapshot => ({ ...base, ...over });
const approved = { id: 3, versionNo: 1, status: "internal_approved" as const, fingerprint: "a".repeat(64), source: "outside_upload" as const };

describe("opsNextStep", () => {
  it("no lead: choose_lead", () => {
    expect(opsNextStep(snap({ lead: null }), "client_information_needed", "admin")).toMatchObject({ key: "choose_lead", who: "you", blockedBy: null });
  });

  it("no milestones and a deadline: plan_dates; no deadline skips it", () => {
    expect(opsNextStep(snap({ milestones: [] }), "client_information_needed", "admin")).toMatchObject({ key: "plan_dates", who: "you" });
    const empty = { required: 0, ready: 0, missing: 0, expiring: 0 };
    expect(opsNextStep(snap({ milestones: [], deadline: null, checklist: empty }), "client_information_needed", "admin")?.key).toBe("build_checklist");
  });

  it("fix wave (T11 M3): when every planned date is already past, Plan the dates does not stick; the checklist or the upload is next", () => {
    const none = { required: 0, ready: 0, missing: 0, expiring: 0 };
    const stated = { at: "2029-06-29T21:00:00.000Z", date: "2029-06-29", tz: "America/New_York" }; // 5:00 PM EDT; submit by is Jun 27, 5:00 PM
    const dayBefore = new Date("2029-06-28T12:00:00Z");
    expect(opsNextStep(snap({ milestones: [], deadline: stated }), "drafting", "admin", dayBefore)?.key).toBe("register_version");
    expect(opsNextStep(snap({ milestones: [], deadline: stated, checklist: none }), "drafting", "admin", dayBefore)?.key).toBe("build_checklist");
    expect(opsNextStep(snap({ milestones: [], deadline: stated }), "drafting", "admin", new Date("2029-06-27T20:00:00Z"))?.key).toBe("plan_dates");
    // a deadline with no stated time plans at 9:00 AM on each day: submit by is Jun 27, 9:00 AM EDT (13:00 UTC)
    const dayOnly = { at: null, date: "2029-06-29", tz: "America/New_York" };
    expect(opsNextStep(snap({ milestones: [], deadline: dayOnly }), "client_information_needed", "admin", new Date("2029-06-27T13:01:00Z"))?.key).not.toBe("plan_dates");
    expect(opsNextStep(snap({ milestones: [], deadline: dayOnly }), "client_information_needed", "admin", new Date("2029-06-27T12:59:00Z"))?.key).toBe("plan_dates");
  });

  it("no checklist: build_checklist", () => {
    expect(opsNextStep(snap({ checklist: { required: 0, ready: 0, missing: 0, expiring: 0 } }), "client_information_needed", "staff")).toMatchObject({
      key: "build_checklist", who: "you",
    });
  });

  it("no version yet: register_version on the outside track; on the platform track the writing comes first, so nothing until the release (Phase 4 merge)", () => {
    expect(opsNextStep(snap({}), "drafting", "staff")).toMatchObject({ key: "register_version", who: "you", blockedBy: null });
    for (const prepTrack of [null, "platform"] as const) {
      for (const stage of ["eligibility_review", "client_information_needed", "strategy_in_progress", "strategy_approval", "drafting", "internal_review"] as const) {
        expect(writesHere(prepTrack, stage), stage).toBe(true);
        expect(opsNextStep(snap({ prepTrack }), stage, "owner"), stage).toBeNull();
        expect(opsNextStep(snap({ prepTrack, lead: null }), stage, "owner")?.key, stage).toBe("choose_lead"); // the preparation still leads
      }
      expect(writesHere(prepTrack, "client_review")).toBe(false);
      expect(opsNextStep(snap({ prepTrack }), "client_review", "staff")).toMatchObject({ key: "register_version", blockedBy: null });
    }
  });

  it("registered version and staff role: approve_inside by an owner or admin; a file still being checked says so", () => {
    const registered = { ...approved, status: "registered" as const };
    expect(opsNextStep(snap({ currentVersion: registered }), "drafting", "staff")).toMatchObject({ key: "approve_inside", who: "owner_or_admin", blockedBy: null });
    expect(opsNextStep(snap({ currentVersion: registered }), "drafting", "admin")?.who).toBe("you");
    const checking = opsNextStep(snap({ currentVersion: { ...registered, status: "fingerprinting", fingerprint: null } }), "drafting", "admin");
    expect(checking).toMatchObject({ key: "approve_inside" });
    expect(checking?.blockedBy).toMatch(/Check again/);
  });

  it("fix round 1 (I1): once the final file is in, a checklist with no required item or no dates no longer hides the agency's approval", () => {
    const registered = { ...approved, status: "registered" as const };
    const none = { required: 0, ready: 0, missing: 0, expiring: 0 };
    for (const stage of ["drafting", "internal_review"] as const) {
      expect(opsNextStep(snap({ currentVersion: registered, checklist: none }), stage, "admin")?.key).toBe("approve_inside");
      expect(opsNextStep(snap({ currentVersion: registered, milestones: [] }), stage, "admin")?.key).toBe("approve_inside");
    }
    expect(opsNextStep(snap({ checklist: none }), "drafting", "admin")?.key).toBe("build_checklist"); // no file yet: still asked for
  });

  it("client_review: get_client_approval from the client; changes asked for need a new file", () => {
    expect(opsNextStep(snap({ currentVersion: approved, approval: { state: "waiting", approvalId: null } }), "client_review", "staff")).toMatchObject({
      key: "get_client_approval", who: "ask_client",
    });
    expect(opsNextStep(snap({ currentVersion: approved, approval: { state: "changes_requested", approvalId: null } }), "client_review", "staff")).toMatchObject({
      key: "register_version", title: "Upload the changed file",
    });
  });

  it("client_review without a checklist or dates still asks for the approval: those steps belong before it", () => {
    const late = snap({ currentVersion: approved, milestones: [], checklist: { required: 0, ready: 0, missing: 0, expiring: 0 } });
    expect(opsNextStep(late, "client_review", "staff")?.key).toBe("get_client_approval");
  });

  it("ready_to_submit: record_submission, said with the fixed line", () => {
    const step = opsNextStep(snap({ currentVersion: approved, approval: { state: "approved", approvalId: 9 } }), "ready_to_submit", "staff");
    expect(step).toMatchObject({ key: "record_submission", who: "you", why: SUBMISSION_LINE });
  });

  it("submitted: record_decision", () => {
    const submitted = snap({ currentVersion: approved, approval: { state: "approved", approvalId: 9 }, submission: { id: 4, submittedAt: "2029-06-20T15:00:00Z", onTime: true } });
    expect(opsNextStep(submitted, "submitted", "staff")).toMatchObject({ key: "record_decision", href: "#ops-outcome" });
  });

  const award = { decision: "awarded" as const, decidedOn: "2029-09-01", amountAwardedCents: 15_000_000 };
  it("awarded with no report_due milestone: add_reporting_dates", () => {
    expect(opsNextStep(snap({ outcome: award }), "awarded", "staff")).toMatchObject({ key: "add_reporting_dates", who: "you" });
  });

  it("awarded with the final report dated: record_closeout by an owner or admin", () => {
    const reported = snap({ outcome: award, milestones: [{ ...DUE, id: 2, kind: "report_due" }] });
    expect(opsNextStep(reported, "awarded", "staff")).toMatchObject({ key: "record_closeout", who: "owner_or_admin" });
    expect(opsNextStep(reported, "awarded", "owner")?.who).toBe("you");
    // T11 M10 (ruling T10-a): only this application's own keep rules start, not every document's
    expect(opsNextStep(reported, "awarded", "owner")?.why).toContain("keep periods of this application's documents");
  });

  it("closed out, declined or withdrawn: nothing is next", () => {
    expect(opsNextStep(snap({ outcome: award, closedOutOn: "2030-01-15" }), "awarded", "admin")).toBeNull();
    expect(opsNextStep(snap({ lead: null }), "declined", "admin")).toBeNull();
    expect(opsNextStep(snap({ lead: null }), "withdrawn", "admin")).toBeNull();
  });

  it("a test-data snapshot keeps the same steps", () => {
    const cases: [Partial<OpsSnapshot>, Parameters<typeof opsNextStep>[1]][] = [
      [{ lead: null }, "eligibility_review"], [{ milestones: [] }, "eligibility_review"], [{}, "drafting"],
      [{ currentVersion: approved }, "client_review"], [{ outcome: award }, "awarded"],
    ];
    for (const [over, stage] of cases) expect(opsNextStep(snap({ ...over, testData: true }), stage, "staff")).toEqual(opsNextStep(snap(over), stage, "staff"));
  });

  it("every step has plain words and a section of the page", () => {
    // T11 M15: all ten steps, not three
    const award = { decision: "awarded" as const, decidedOn: "2029-09-01", amountAwardedCents: 15_000_000 };
    const cases: [Partial<OpsSnapshot>, Parameters<typeof opsNextStep>[1]][] = [
      [{ lead: null }, "drafting"], [{ milestones: [] }, "drafting"], [{ checklist: { required: 0, ready: 0, missing: 0, expiring: 0 } }, "drafting"],
      [{}, "drafting"], [{ currentVersion: { ...approved, status: "registered" } }, "drafting"], [{ currentVersion: approved }, "client_review"],
      [{ currentVersion: approved }, "ready_to_submit"], [{ currentVersion: approved }, "submitted"], [{ outcome: award }, "awarded"],
      [{ outcome: award, milestones: [{ ...DUE, kind: "report_due" }] }, "awarded"],
    ];
    const steps = cases.map(([over, stage]) => opsNextStep(snap(over), stage, "admin")!);
    expect(new Set(steps.map((s) => s.key)).size).toBe(10);
    for (const s of steps) {
      expect(s.title).toMatch(/^[A-Z]/);
      expect(s.why.length).toBeGreaterThan(20);
      expect(s.href).toMatch(/^#ops-[a-z]+$/);
      expect(`${s.title} ${s.why}`).not.toMatch(/\b(promise|chance|odds|likely|guarantee|AI)\b/i);
    }
  });
});

// bridge B4: the released client package is the version the client approves
describe("opsNextStep after Phase 4's release", () => {
  const released = { ...approved, source: "platform_export" as const };
  const waiting = { exportId: 9, next: true };
  it("B4-c: the released package that is no version yet comes before anything else, for an owner or admin", () => {
    for (const currentVersion of [null, released]) { // none yet, or the version of an earlier release
      const s = snap({ prepTrack: null, currentVersion, releasedPackage: waiting });
      expect(opsNextStep(s, "client_review", "owner")).toMatchObject({ key: "register_version", title: "Use the released package", who: "you", href: "#ops-versions" });
      expect(opsNextStep(s, "client_review", "staff")).toMatchObject({ title: "Use the released package", who: "owner_or_admin" });
    }
    // a file uploaded by hand after the release stays the client's file (B4-f)
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: approved, releasedPackage: { exportId: 9, next: false } }), "client_review", "owner")).toMatchObject({ key: "get_client_approval" });
    // only at client review: the stage is gone once the writing went back
    expect(opsNextStep(snap({ prepTrack: null, releasedPackage: waiting }), "drafting", "owner")).toBeNull();
  });
  it("B4-a: a registered package goes straight to the client's written approval", () => {
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: released }), "client_review", "staff")).toMatchObject({ key: "get_client_approval", who: "ask_client" });
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: { ...released, status: "registered" } }), "client_review", "owner")).toMatchObject({ key: "approve_inside" });
  });
  // fix round 1 (I3): the version the release made was withdrawn: the way on is the writing, never an upload as the step (B4-f keeps it lower down)
  it("a released package whose version was withdrawn is changed and released again; with no release the file is uploaded", () => {
    for (const prepTrack of [null, "platform"] as const) {
      for (const role of ["owner", "staff"] as const) {
        expect(opsNextStep(snap({ prepTrack, releasedHere: true }), "client_review", role)).toEqual({
          key: "register_version", title: "Change the text and release it again", who: "you", href: "#ops-versions", blockedBy: null,
          why: "The version the release made was withdrawn. Send the writing back to drafting, change it and release it again. The new package becomes the next version and needs its own approvals.",
        });
      }
    }
    // fix round 2 (M-e): a file uploaded by hand after the release, then withdrawn, is named as what it was
    expect(opsNextStep(snap({ prepTrack: null, releasedHere: true, withdrawnSource: "outside_upload" }), "client_review", "owner")).toMatchObject({
      title: "Change the text and release it again", why: expect.stringMatching(/^The file uploaded by hand was withdrawn\. Send the writing back to drafting/) });
    expect(opsNextStep(snap({ prepTrack: null, releasedHere: true, releasedPackage: waiting }), "client_review", "owner")).toMatchObject({ title: "Use the released package" });
    expect(opsNextStep(snap({ prepTrack: null }), "client_review", "owner")).toMatchObject({ title: "Upload the final file" }); // a file prepared by hand, nothing released here
    expect(opsNextStep(snap({ prepTrack: "outside" }), "client_review", "owner")).toMatchObject({ title: "Upload the final file" });
  });
  // fix round 1 (I5): what happened, Check again first, then the writing; never an upload
  it("a released package whose stored file is not checked yet: Check again, then a new release when its file is gone", () => {
    const s = snap({ prepTrack: null, releasedHere: true, currentVersion: { ...released, status: "fingerprinting", fingerprint: null } });
    for (const role of ["owner", "staff"] as const) {
      expect(opsNextStep(s, "client_review", role)).toEqual({
        key: "approve_inside", title: "Check the released package again", who: "you", href: "#ops-versions", blockedBy: null,
        why: "The released package is stored but is not checked yet, so it has no fingerprint. Press Check again on its version. If it still cannot be read, send the writing back to drafting and release it again.",
      });
    }
    // an uploaded file keeps its own words
    expect(opsNextStep(snap({ currentVersion: { ...approved, status: "fingerprinting", fingerprint: null } }), "client_review", "owner")?.blockedBy).toMatch(/Check again/);
  });
  it("changes the client asks for on a released package are made in the writing, then released again", () => {
    const asked = { state: "changes_requested" as const, approvalId: 4 };
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: released, approval: asked }), "client_review", "staff"))
      .toMatchObject({ key: "register_version", title: "Change the text and release it again", who: "you" });
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: approved, approval: asked }), "client_review", "staff")).toMatchObject({ title: "Upload the changed file" });
    // back at drafting the writing steps lead; the earlier release's version says nothing there
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: released, approval: asked }), "drafting", "staff")).toBeNull();
    expect(opsNextStep(snap({ prepTrack: null, currentVersion: released }), "internal_review", "staff")).toBeNull();
  });
});
