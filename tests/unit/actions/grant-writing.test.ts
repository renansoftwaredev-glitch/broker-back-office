// Grant writer Phase 4 Task 4: startWriting and moveWritingStage say each database refusal in the house words, read by code.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { moveWritingStage, startWriting } from "@/lib/actions/grant-writing";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
});

test("startWriting: returns the proposal; GR100 in its words, 42501 not found, 22023 outside the platform", async () => {
  fake.ok("rpc.grant_writing_start", 11);
  expect(await startWriting(7, 5)).toEqual({ ok: true, data: { proposal_id: 11 } });
  fake.fail("rpc.grant_writing_start", failure("GR100", "any text"));
  expect(await startWriting(7, 5)).toEqual({ ok: false, error: CODE_MESSAGES.GR100 });
  fake.fail("rpc.grant_writing_start", failure("42501", "raw"));
  expect(await startWriting(7, 5)).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
  fake.fail("rpc.grant_writing_start", failure("22023", "raw"));
  expect(await startWriting(7, 5)).toEqual({ ok: false, error: "This application is prepared outside the platform." });
});

// Task 23 (Task 4 M1): each refusal in its own words, by code and hint; lists named in the detail come back as titles or points
const refused = (code: string, hint: string | null = null, details: string | null = null) => ({ ...failure(code, "raw"), hint, details });

test("moveWritingStage: drafting and internal review only; a refused move is said in words", async () => {
  expect(await moveWritingStage(7, 5, "client_review", "Release it")).toMatchObject({ ok: false, fieldErrors: { to_stage: expect.stringContaining("Release page") } });
  expect(await moveWritingStage(7, 5, "ready_to_submit", "Needs another pass")).toMatchObject({ ok: false, fieldErrors: { to_stage: expect.any(String) } });
  fake.fail("rpc.grant_writing_stage_move", refused("22023", "stage"));
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: false, error: "This move is not allowed from the application's stage. Open the Writing page again." });
  fake.fail("rpc.grant_writing_stage_move", refused("22023", "not_writing"));
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: false, error: "This application is not at a writing stage, so its writing cannot move." });
  fake.fail("rpc.grant_writing_stage_move", refused("22023", "outside"));
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: false, error: "This application is prepared outside the platform." });
  fake.fail("rpc.grant_writing_stage_move", failure("42501", "raw"));
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
  fake.ok("rpc.grant_writing_stage_move", null);
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: true, data: { application_id: 5 } });
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: true, data: { application_id: 5 } });
  expect(fake.all("rpc.grant_writing_stage_move").at(-1)!.payload).toMatchObject({ p_to_stage: "internal_review", p_note: null });
});

test("moveWritingStage: each note refusal is its own field error (Task 4 M1)", async () => {
  for (const [hint, words] of [["note", "Say why, in 10 to 500 characters"], ["note_long", "Use 500 characters or fewer"],
    ["note_sensitive", "Take the ID, card or tax number out of the note"]] as const) {
    fake.fail("rpc.grant_writing_stage_move", refused("22023", hint));
    expect(await moveWritingStage(7, 5, "drafting", "The note as typed"), hint).toMatchObject({ ok: false, fieldErrors: { note: words } });
  }
  expect(await moveWritingStage(7, 5, "drafting", "x".repeat(501))).toMatchObject({ ok: false, fieldErrors: { note: "Use 500 characters or fewer" } });
});

test("moveWritingStage: the guards name the sections, the points and the items", async () => {
  fake.ok("grant_proposals.select", { id: 11 });
  fake.ok("grant_proposal_sections.select", [{ id: 3, title: "Project Summary" }, { id: 4, title: "Budget Narrative" }]);
  fake.fail("rpc.grant_writing_stage_move", refused("GR105", "missing", "3,4"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: `${CODE_MESSAGES.GR105} Sections: "Project Summary", "Budget Narrative".` });
  fake.fail("rpc.grant_writing_stage_move", refused("GR107", "links", "8"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false,
    error: "A budget line is no longer explained by the text (1 line). Link it again or note it, then confirm the budget again." });
  fake.fail("rpc.grant_writing_stage_move", refused("GR107", "no_budget"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toMatchObject({ ok: false, error: expect.stringContaining("needs a confirmed budget") });
  fake.fail("rpc.grant_writing_stage_move", refused("GR107", "not_confirmed"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: "Confirm the budget on the Budget page before this step." });
  fake.fail("rpc.grant_writing_stage_move", refused("GR103"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: CODE_MESSAGES.GR103 });
  fake.fail("rpc.grant_writing_stage_move", refused("GR112", null, "budget"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toMatchObject({ ok: false, error: expect.stringContaining(`${CODE_MESSAGES.GR112} Still to cover: The application has a budget.`) });
  fake.fail("rpc.grant_writing_stage_move", refused("GR119", null, "pages:4,plan:item:-2"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: `${CODE_MESSAGES.GR119} 2 items are not ticked.` });
});
