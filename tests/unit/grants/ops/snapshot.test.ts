// Grant platform Phase 5 (review T11 M6): the pure shaping of the operations snapshot. The lead (ruling T1-a), the current version, the
// client's decision in force on it, and the newest submission and decision.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data/team", () => ({ getClientTeam: async () => [] }));

import { releasedPackageOf, releaseUse, rewriteOf, shapeOps, withdrawnSourceOf } from "@/lib/grants/ops/snapshot";
import type { OpsSnapshot } from "@/lib/grants/ops/contract";

const OWNER = "11111111-1111-1111-1111-111111111111";
const STAFF = "22222222-2222-2222-2222-222222222222";
const GONE = "33333333-3333-3333-3333-333333333333";
const team = [
  { userId: OWNER, role: "owner", email: "owner@example.test" },
  { userId: STAFF, role: "staff", email: "staff@example.test" },
  { userId: GONE, role: "staff", email: "gone@example.test" }, // reaches the client account, not this workspace
];
const base = { leadUserId: null as string | null, team, staff: [{ user_id: STAFF }], versions: [] as { id: number; status: string }[], approvals: [], submissions: [], outcomes: [] };
const v2 = { id: 2, status: "internal_approved" };
const v1 = { id: 1, status: "superseded" };
const ap = (id: number, decision: string, over: { version_id?: number; revokes_id?: number | null } = {}) => ({ id, version_id: 2, decision, revokes_id: null, ...over });

describe("shapeOps", () => {
  it("T1-a: a lead who no longer reaches the workspace is no lead; an owner and workspace staff are", () => {
    expect(shapeOps({ ...base, leadUserId: GONE }).lead).toBeNull();
    expect(shapeOps({ ...base, leadUserId: STAFF }).lead).toEqual({ userId: STAFF, name: "staff@example.test" });
    expect(shapeOps({ ...base, leadUserId: OWNER }).lead).toEqual({ userId: OWNER, name: "owner@example.test" });
    expect([...shapeOps(base).reachable].sort()).toEqual([OWNER, STAFF].sort());
  });

  it("the current version is the newest neither superseded nor withdrawn", () => {
    expect(shapeOps({ ...base, versions: [{ id: 3, status: "withdrawn" }, v2, v1] }).current).toEqual(v2);
    expect(shapeOps({ ...base, versions: [v1] }).current).toBeNull();
  });

  it("approval: none, waiting, approved, changes requested, and revoked back to waiting", () => {
    expect(shapeOps({ ...base, versions: [{ id: 2, status: "registered" }] }).approval).toEqual({ state: "none", approvalId: null });
    expect(shapeOps({ ...base, versions: [v2] }).approval).toEqual({ state: "waiting", approvalId: null });
    expect(shapeOps({ ...base, versions: [v2], approvals: [ap(5, "approved")] })).toMatchObject({ approval: { state: "approved", approvalId: 5 }, inForce: { id: 5 } });
    expect(shapeOps({ ...base, versions: [v2], approvals: [ap(5, "changes_requested")] }).approval).toEqual({ state: "changes_requested", approvalId: 5 });
    const revoked = shapeOps({ ...base, versions: [v2], approvals: [ap(5, "approved"), ap(6, "revoked", { revokes_id: 5 })] });
    expect(revoked).toMatchObject({ approval: { state: "waiting", approvalId: null }, inForce: null });
  });

  it("approval: a decision on another version does not count for the current one", () => {
    expect(shapeOps({ ...base, versions: [v2, v1], approvals: [ap(5, "approved", { version_id: 1 })] }).approval).toEqual({ state: "waiting", approvalId: null });
  });

  it("newest: the submission and decision nothing supersedes", () => {
    const submissions = [{ id: 1, supersedes_id: null }, { id: 2, supersedes_id: 1 }, { id: 3, supersedes_id: 2 }];
    const outcomes = [{ id: 7, supersedes_id: null }];
    expect(shapeOps({ ...base, submissions, outcomes })).toMatchObject({ submission: { id: 3 }, outcome: { id: 7 } });
    expect(shapeOps(base)).toMatchObject({ submission: null, outcome: null });
  });
});

// bridge B4 (B4-c): the released client package that no version holds yet, and whether it comes before the version the application has
describe("releasedPackageOf", () => {
  const package1 = { id: 9, consumed_at: "2026-11-25T12:00:00.000000+00:00" };
  const version = (over: Partial<{ id: number; status: string; export_ref: number | null; created_at: string }>) => ({ id: 1, status: "registered", export_ref: null, created_at: "2026-11-25T11:00:00+00:00", ...over });
  it("is none without a release, or once a version holds it, withdrawn ones too", () => {
    expect(releasedPackageOf(null, [], null)).toBeNull();
    expect(releasedPackageOf(package1, [version({ export_ref: 9, status: "withdrawn" })], null)).toBeNull();
  });
  it("comes next before any version, or when the version was registered before the release; is none after a file uploaded by hand since (M-f)", () => {
    expect(releasedPackageOf(package1, [], null)).toEqual({ exportId: 9, next: true });
    const before = version({ export_ref: 8 });
    expect(releasedPackageOf(package1, [before], before)).toEqual({ exportId: 9, next: true });
    const after = version({ created_at: "2026-11-25T12:00:01+00:00" });
    expect(releasedPackageOf(package1, [after], after)).toBeNull(); // as grant_release_export refuses it
    expect(releasedPackageOf(package1, [after], null)).toEqual({ exportId: 9, next: true }); // until that file is withdrawn: then none is current
  });
});

// fix round 3 (ruling 3): the Release page's "Use the released package"
describe("releaseUse", () => {
  const released = { id: 9, consumed_at: "2026-11-25T12:00:00.000000+00:00" };
  const at = { stage: "client_review", outside: false, ineligible: false, archived: false };
  const upload = (created_at: string, status = "fingerprinting") => ({ export_ref: null, status, created_at });
  it("names no button once a file uploaded by hand at or after the release is the newest version (fix round 2, M-f)", () => {
    expect(releaseUse(at, released, [upload("2026-11-25T12:00:01+00:00")])).toBe("none");
    expect(releaseUse(at, released, [upload("2026-11-25T12:00:00+00:00")])).toBe("none"); // at the release itself
  });
  it("names the button before any version, after an earlier one or once the later upload is withdrawn; none once the release is a version", () => {
    expect(releaseUse(at, released, [])).toBe("button");
    expect(releaseUse(at, released, [upload("2026-11-25T11:00:00+00:00")])).toBe("button");
    expect(releaseUse(at, released, [upload("2026-11-25T12:00:01+00:00", "withdrawn")])).toBe("button");
    expect(releaseUse(at, released, [{ export_ref: 9, status: "superseded", created_at: "2026-11-25T12:00:01+00:00" }])).toBe("none"); // used already
  });
  it("is none off client review, on the outside track, for an ineligible application or with no release; archived in an archived workspace", () => {
    for (const over of [{ stage: "drafting" }, { outside: true }, { ineligible: true }]) expect(releaseUse({ ...at, ...over }, released, []), JSON.stringify(over)).toBe("none");
    expect(releaseUse(at, null, [])).toBe("none");
    expect(releaseUse({ ...at, archived: true }, released, [])).toBe("archived");
  });
});

// fix round 3 (m9): what was withdrawn after a release, and what sends staff back to the writing
describe("withdrawnSourceOf and rewriteOf", () => {
  const withdrawn = (source: string) => ({ status: "withdrawn", source });
  it("names the newest withdrawn version's source while no version is current (fix round 2, M-e)", () => {
    expect(withdrawnSourceOf([withdrawn("outside_upload"), withdrawn("platform_export")], null)).toBe("outside_upload");
    expect(withdrawnSourceOf([{ status: "superseded", source: "outside_upload" }, withdrawn("platform_export")], null)).toBe("platform_export");
    expect(withdrawnSourceOf([withdrawn("outside_upload")], { id: 3 })).toBeNull();
    expect(withdrawnSourceOf([], null)).toBeNull();
  });
  const s = (over: Partial<OpsSnapshot>) => ({ releasedHere: true, releasedPackage: null, withdrawnSource: null, approval: { state: "none", approvalId: null }, ...over }) as OpsSnapshot;
  const fromRelease = { source: "platform_export", status: "internal_approved" };
  it("sends the writing back after a withdrawn upload, a withdrawn release, changes asked for or a file not checked", () => {
    expect(rewriteOf(s({ withdrawnSource: "outside_upload" }), false, null)).toBe("upload_withdrawn");
    expect(rewriteOf(s({ withdrawnSource: "platform_export" }), false, null)).toBe("withdrawn");
    expect(rewriteOf(s({ approval: { state: "changes_requested", approvalId: 4 } }), false, fromRelease)).toBe("changes");
    expect(rewriteOf(s({}), false, { ...fromRelease, status: "fingerprinting" })).toBe("unchecked");
  });
  it("sends nothing back for an ineligible application, before a release, while the release is the next version, or for an upload in force", () => {
    expect(rewriteOf(s({ withdrawnSource: "outside_upload" }), true, null)).toBeNull();
    expect(rewriteOf(s({ releasedHere: false }), false, null)).toBeNull();
    expect(rewriteOf(s({ releasedPackage: { exportId: 9, next: true } }), false, null)).toBeNull();
    expect(rewriteOf(s({ approval: { state: "changes_requested", approvalId: 4 } }), false, { source: "outside_upload", status: "internal_approved" })).toBeNull();
    expect(rewriteOf(s({}), false, fromRelease)).toBeNull();
  });
});
