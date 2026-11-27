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

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addClaim, approveBrief, removeClaim, requestBrief, startStrategy, submitBrief } from "@/lib/actions/grant-briefs";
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
    ok: true, data: { research: { ok: false, error: "We could not check the grant's research. Open this page again to see what to do next." } },
  });
  expect(research).not.toHaveBeenCalled();
  expect(refreshed.n).toBe(1);

  fake.ok("rpc.grant_profile_current", null);
  fake.fail("grant_funder_profiles.select", failure("57014")); // the read of research still building
  expect(await startStrategy({ application_id: 5 })).toMatchObject({ ok: true, data: { research: { ok: false } } });
  expect(refreshed.n).toBe(2);
});

// Task 42d fix round 1 (M-3): grant_brief_claim_add refuses a statement whose sources do not fit its label (23514) with the reason in its
// words; the reasons Task 42d added are said plainly, with what to do instead, and every other reason in the general words
test("addClaim: a statement asking for what is in hand, or resting on an older value, is refused in plain words on its own field", async () => {
  fake.ok("grant_strategy_briefs.select", { id: 9, application_id: 5, status: "ready" });
  const add = async (reason: string, claim_type: "missing_evidence" | "verified_fact" = "missing_evidence") => {
    fake.fail("rpc.grant_brief_claim_add", failure("23514", `This statement's sources do not fit its label (${reason}).`));
    return addClaim({ brief_id: 9, section: claim_type === "missing_evidence" ? "missing_evidence" : "strengths", claim_type, text: "Ask the customer for it.",
      needed_other: claim_type === "missing_evidence" ? "Amount wanted" : null, refs: [{ kind: "requirement", id: 3 }] });
  };
  expect(await add("fact_already_usable")).toMatchObject({ ok: false, fieldErrors: { needed_other: "The customer already gave this: it is a confirmed fact. Cite the fact instead of asking for it." } });
  expect(await add("document_already_held")).toMatchObject({ ok: false, fieldErrors: { needed_other: "This document is already in hand, so it is not missing. Say what is still missing instead." } });
  expect(await add("fact_not_usable", "verified_fact")).toMatchObject({ ok: false, fieldErrors: { refs: "This fact is not the customer's current confirmed value. Tick the newest confirmed fact instead." } });
  expect(await add("missing_cause")).toMatchObject({ ok: false, fieldErrors: { refs: expect.stringMatching(/^What it rests on does not fit this label\./) } });
});

// Release 10.23 gate finding 1: removing a statement checks the grant desk on the claim's client's plan before the database is asked
test("removeClaim: without the grant desk on the plan, or with no statement in reach, nothing is removed", async () => {
  fake.ok("grant_brief_claims.select", { client_id: 7 });
  fake.ok("rpc.grant_brief_claim_remove", null);
  expect(await removeClaim({ claim_id: 4, note: "Wrong source" })).toEqual({ ok: true, data: { id: 4 } });
  expect(fake.all("rpc.grant_brief_claim_remove")).toHaveLength(1);

  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: [], usage: {} }]);
  expect(await removeClaim({ claim_id: 4, note: "Wrong source" })).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  fake.ok("grant_brief_claims.select", null);
  expect(await removeClaim({ claim_id: 4, note: "Wrong source" })).toEqual({ ok: false, error: "This strategy brief was not found. Open the Strategy page again." });
  expect(fake.all("rpc.grant_brief_claim_remove")).toHaveLength(1);
});

test("startStrategy: a refused move moves nothing and reads nothing after it", async () => {
  fake.fail("rpc.grant_application_stage_move", failure("GR034"));
  expect(await startStrategy({ application_id: 5 })).toMatchObject({ ok: false });
  expect(fake.all("rpc.grant_profile_current")).toHaveLength(0);
  expect(refreshed.n).toBe(0);
});

// Phase 5 bridge B6: the database refuses a request, a submission or an approval it does not take (22023) for several reasons; the words name the one
// that applies at the application's stage, with the step that works
test("a brief refused while the application is being written, or after the release, says why and what to do", async () => {
  const at = (stage: string) => {
    fake.ok("grant_applications.select", { id: 5, client_id: 7, workspace_id: 6, opportunity_id: 11, stage, eligibility_decision: "eligible" });
    fake.ok("grant_strategy_briefs.select", { id: 9, application_id: 5, status: "ready" });
    for (const name of ["grant_brief_request", "grant_brief_submit", "grant_brief_approve"]) fake.fail(`rpc.${name}`, failure("22023"));
  };
  const approve = () => approveBrief({ brief_id: 9, recommendation: "proceed", note: "" });
  for (const stage of ["drafting", "internal_review"]) {
    at(stage);
    expect(await requestBrief({ application_id: 5 })).toMatchObject({ error: "The strategy brief is in force, or waits for its approval. It is built again only once it is out of date or approved as Investigate further." });
    expect(await submitBrief({ brief_id: 9 })).toMatchObject({ error: "Only a ready brief of an application in strategy work, or being written, is submitted for approval, and only once." });
    expect(await approve()).toMatchObject({ error: "Submit the brief for approval first." });
  }
  for (const stage of ["client_review", "ready_to_submit"]) {
    at(stage);
    expect(await requestBrief({ application_id: 5 })).toMatchObject({ error: "The client package was made from the earlier brief. Send the writing back to drafting first." });
    expect(await approve()).toMatchObject({ error: "The client package was made from the earlier brief. Send the writing back to drafting first." });
  }
});
