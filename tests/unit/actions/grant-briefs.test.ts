// Phase 3 Task 42c (Gate 3C carry T37-m6-a): Start strategy research moves the application before it reads the grant's research. Once the
// move is committed, a failed read is no failed start: the page is read again (refresh), so Start is gone and the Strategy page offers
// Research this funder, and the dialog says the research did not start, in our words.
import { beforeEach, expect, test, vi } from "vitest";

const refreshed = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => void refreshed.n++ }));
vi.mock("@/lib/actions/grant-research", () => ({ startFunderResearch: vi.fn(async () => ({ ok: true, data: { documents: true, listings: 0, awardsBlocked: false, incomplete: false, limitReached: false } })) }));

import { startStrategy } from "@/lib/actions/grant-briefs";
import { startFunderResearch } from "@/lib/actions/grant-research";
import { failure, fake } from "./fake-supabase";

const research = vi.mocked(startFunderResearch);

beforeEach(() => {
  fake.reset();
  refreshed.n = 0;
  research.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { id: 5, client_id: 7, workspace_id: 6, opportunity_id: 11, stage: "eligibility_review", eligibility_decision: "needs_verification" });
  fake.ok("grant_workspaces.select", { status: "active" });
  fake.ok("rpc.grant_application_stage_move", null);
  fake.ok("rpc.grant_profile_current", null);
  fake.count("grant_funder_profiles.select", 0);
});

test("startStrategy: with no research on the grant, the move and the research start together, and the page is read again", async () => {
  expect(await startStrategy({ application_id: 5 })).toMatchObject({ ok: true, data: { research: { ok: true } } });
  expect(research).toHaveBeenCalledWith({ clientId: 7, opportunityId: 11 });
  expect(refreshed.n).toBe(1);
});

test("startStrategy: a failed read after the move still reads the page again and says the research did not start", async () => {
  fake.fail("rpc.grant_profile_current", failure("57014"));
  expect(await startStrategy({ application_id: 5 })).toEqual({
    ok: true, data: { research: { ok: false, error: "We could not check the grant's research. Choose Research this funder on this page to start it." } },
  });
  expect(research).not.toHaveBeenCalled();
  expect(refreshed.n).toBe(1);

  fake.ok("rpc.grant_profile_current", null);
  fake.fail("grant_funder_profiles.select", failure("57014")); // the read of research still building
  expect(await startStrategy({ application_id: 5 })).toMatchObject({ ok: true, data: { research: { ok: false } } });
  expect(refreshed.n).toBe(2);
});

test("startStrategy: a refused move moves nothing and reads nothing after it", async () => {
  fake.fail("rpc.grant_application_stage_move", failure("GR034"));
  expect(await startStrategy({ application_id: 5 })).toMatchObject({ ok: false });
  expect(fake.all("rpc.grant_profile_current")).toHaveLength(0);
  expect(refreshed.n).toBe(0);
});
