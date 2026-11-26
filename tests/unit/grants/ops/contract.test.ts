import { describe, expect, it } from "vitest";
import { OPS_CONTRACT_VERSION, type OpsSnapshot, type OpsStep } from "@/lib/grants/ops/contract";
import { FixtureChecklistSource } from "@/lib/grants/ops/sources/checklist-source";

// Contract C-3 (v1.4): other phases read these shapes. `satisfies Record<keyof T, true>` makes the compiler refuse a key set that drifts from
// the type; the runtime lists make a removed or renamed key fail this test.
const SNAPSHOT_KEYS = {
  applicationId: true, lead: true, prepTrack: true, milestones: true, checklist: true, currentVersion: true, approval: true, submission: true,
  outcome: true, closedOutOn: true, testData: true, deadline: true, releasedPackage: true, releasedHere: true, withdrawnSource: true,
} satisfies Record<keyof OpsSnapshot, true>;
const STEP_KEYS = { key: true, title: true, why: true, who: true, href: true, blockedBy: true } satisfies Record<keyof OpsStep, true>;

describe("Phase 5 read model contract (C-3)", () => {
  it("is version 1.4", () => expect(OPS_CONTRACT_VERSION).toBe("1.4"));
  it("OpsSnapshot has exactly these keys", () => {
    expect(Object.keys(SNAPSHOT_KEYS).sort()).toEqual(
      ["applicationId", "approval", "checklist", "closedOutOn", "currentVersion", "deadline", "lead", "milestones", "outcome", "prepTrack", "releasedHere", "releasedPackage", "submission", "testData", "withdrawnSource"],
    );
  });
  it("OpsStep has exactly these keys", () => {
    expect(Object.keys(STEP_KEYS).sort()).toEqual(["blockedBy", "href", "key", "title", "who", "why"]);
  });
});

describe("FixtureChecklistSource (C-4)", () => {
  it("reads the Phase 3 stand-in: 3 to 5 items shaped as C-4 gives them, the first with a citation", async () => {
    const items = await new FixtureChecklistSource().items();
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.length).toBeLessThanOrEqual(5);
    for (const i of items) expect(Object.keys(i).sort()).toEqual(["citationQuote", "citationUrl", "kind", "ref", "required", "title"]); // C-4 1.1: ref (bridge B1)
    expect(items[0]!.citationUrl).toMatch(/^https:\/\//);
    expect(new FixtureChecklistSource().kind).toBe("fixture");
  });
});
