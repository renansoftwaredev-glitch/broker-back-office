// Grant platform Phase 5 (review T11 M6): the pure shaping of the operations snapshot. The lead (ruling T1-a), the current version, the
// client's decision in force on it, and the newest submission and decision.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data/team", () => ({ getClientTeam: async () => [] }));

import { shapeOps } from "@/lib/grants/ops/snapshot";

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
