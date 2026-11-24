// Grant writer Phase 4 Task 4: startWriting and moveWritingStage say each database refusal in the house words, read by code.
import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// Task 26c: the service role is the same fake (its calls are recorded beside the member's), and Phase 3's packet read a stand-in
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});
const research = vi.hoisted(() => ({ take: vi.fn() }));
vi.mock("@/lib/grants/writer/contract/source", () => ({ phase3Source: { take: research.take } }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { confirmPlan, moveWritingStage, startWriting, takeNewResearch } from "@/lib/actions/grant-writing";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  research.take.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
  fake.ok("grant_proposals.select", { id: 11, input_id: 21 });
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null });
  fake.ok("grant_proposal_sections.select", []); // no section has text yet (FW-a reads them before the move into internal review)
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

// Task 26c (ruling T26a-c): a live application with no current input takes Phase 3's research first, read under the member's session and
// stored through the service-role take (scopedDb names the client) with the member as its actor; a fixture keeps the input the seed wrote
const INPUT = { contractVersion: "writer-packet/1", origin: "phase3", dataOrigin: "live", packet: { versions: {} } };
const STEP = { key: "strategy", title: "Approve the strategy", why: "w", state: "current", who: "you", action: null, blockedBy: null };
const order = () => fake.calls.map((c) => c.key).filter((k) => k.startsWith("rpc.grant_w"));
test("startWriting: a live application's first research is taken before the start, the member its actor (Task 26c)", async () => {
  fake.ok("grant_proposals.select", null); // the writing has not started
  fake.ok("grant_writer_inputs.select", null); // no current input
  fake.ok("grant_applications.select", { client_id: 7, grant_opportunities: { data_origin: "live" } });
  research.take.mockResolvedValue({ ok: true, input: INPUT });
  fake.ok("rpc.grant_writer_input_take", 31);
  fake.ok("rpc.grant_writing_start", 11);
  expect(await startWriting(7, 5)).toEqual({ ok: true, data: { proposal_id: 11 } });
  expect(research.take).toHaveBeenCalledWith(expect.anything(), 5);
  expect(fake.one("rpc.grant_writer_input_take").payload).toEqual({ p_application_id: 5, p_input: INPUT, p_actor: "user-1", p_client_id: 7 });
  expect(order()).toEqual(["rpc.grant_writer_input_take", "rpc.grant_writing_start"]);
  // Phase 3 blocks it: GR100 in its words, with its code and guide step, and nothing taken or started
  fake.reset();
  fake.allModulesOn(7);
  fake.ok("grant_writer_inputs.select", null);
  fake.ok("grant_applications.select", { client_id: 7, grant_opportunities: { data_origin: "live" } });
  research.take.mockResolvedValue({ ok: false, code: "GR100", blocked: "brief_not_approved", step: STEP });
  expect(await startWriting(7, 5)).toEqual({ ok: false, error: CODE_MESSAGES.GR100, code: "GR100", step: STEP });
  expect(order()).toEqual([]);
  // the take's own check refuses it (the rows changed since the read): GR100, nothing started
  research.take.mockResolvedValue({ ok: true, input: INPUT });
  fake.fail("rpc.grant_writer_input_take", { ...failure("GR100", "raw"), hint: "versions" } as never);
  expect(await startWriting(7, 5)).toEqual({ ok: false, error: CODE_MESSAGES.GR100, code: "GR100" });
  expect(order()).toEqual(["rpc.grant_writer_input_take"]);
});

// Task 26c fix round 1 (ruling T26c-a): a live application whose stored research is no longer current starts on fresh research (here a
// superseded row stands in for research inputCurrent calls not current); once the writing has started, the start takes nothing
test("startWriting: a live application whose stored research is not current takes fresh research first; a started one takes none", async () => {
  fake.ok("grant_proposals.select", null);
  fake.ok("grant_writer_inputs.select", { id: 21, application_id: 5, origin: "phase3", superseded_at: "2026-11-20T10:00:00Z" });
  research.take.mockResolvedValue({ ok: true, input: INPUT });
  fake.ok("rpc.grant_writer_input_take", 31);
  fake.ok("rpc.grant_writing_start", 11);
  expect(await startWriting(7, 5)).toEqual({ ok: true, data: { proposal_id: 11 } });
  expect(order()).toEqual(["rpc.grant_writer_input_take", "rpc.grant_writing_start"]);
  fake.calls = [];
  research.take.mockClear();
  fake.ok("grant_proposals.select", { id: 11 }); // the writing started: the start returns its proposal as it is
  expect(await startWriting(7, 5)).toEqual({ ok: true, data: { proposal_id: 11 } });
  expect(research.take).not.toHaveBeenCalled();
  expect(order()).toEqual(["rpc.grant_writing_start"]);
});

test("startWriting: an application with a current input, or a fixture one, starts on it with no take (Task 26c)", async () => {
  fake.ok("rpc.grant_writing_start", 11);
  expect(await startWriting(7, 5)).toEqual({ ok: true, data: { proposal_id: 11 } }); // beforeEach: a current input
  fake.ok("grant_writer_inputs.select", null);
  fake.ok("grant_applications.select", { client_id: 7, grant_opportunities: { data_origin: "fixture" } });
  fake.fail("rpc.grant_writing_start", failure("GR100", "raw")); // a fixture with no input: today's path, the start's own GR100
  expect(await startWriting(7, 5)).toEqual({ ok: false, error: CODE_MESSAGES.GR100 });
  expect(research.take).not.toHaveBeenCalled();
  expect(fake.all("rpc.grant_writer_input_take")).toEqual([]);
});

test("takeNewResearch: Phase 3's research is taken through the service role before the writing moves onto it (Task 26c)", async () => {
  fake.ok("grant_applications.select", { client_id: 7, stage: "drafting" });
  fake.ok("grant_writer_inputs.select", { origin: "phase3" });
  research.take.mockResolvedValue({ ok: true, input: INPUT });
  fake.ok("rpc.grant_writer_input_take", 31);
  fake.fail("rpc.grant_writing_input_move", failure("55000", "raw")); // a section is being written: the move waits
  expect(await takeNewResearch(7, 5)).toEqual({ ok: false, error: "A section is being written. Take the new research when it is ready." });
  expect(fake.one("rpc.grant_writer_input_take").payload).toEqual({ p_application_id: 5, p_input: INPUT, p_actor: "user-1", p_client_id: 7 });
  expect(order()).toEqual(["rpc.grant_writer_input_take", "rpc.grant_writing_input_move"]);
  // Phase 3 blocks it: GR100 in its words, with its code and guide step as startWriting gives them (fix round 1, M1); nothing taken or moved
  fake.calls = [];
  research.take.mockResolvedValue({ ok: false, code: "GR100", blocked: "brief_stale", step: STEP });
  expect(await takeNewResearch(7, 5)).toEqual({ ok: false, error: CODE_MESSAGES.GR100, code: "GR100", step: STEP });
  expect(order()).toEqual([]);
});

// Task 26c fix round 1 (review M2): while a section or its notes are being written (the move's own 55000), nothing is taken, so the paid
// write in flight is not refused at its save
test("takeNewResearch: while a section is being written, it refuses in the move's words before anything is taken", async () => {
  fake.ok("grant_applications.select", { client_id: 7, stage: "drafting" });
  fake.ok("grant_writer_inputs.select", { origin: "phase3" });
  fake.ok("grant_proposal_sections.select", [{ id: 3 }]);
  expect(await takeNewResearch(7, 5)).toEqual({ ok: false, error: "A section is being written. Take the new research when it is ready." });
  expect(research.take).not.toHaveBeenCalled();
  expect(order()).toEqual([]);
  expect(fake.one("grant_proposal_sections.select").filters).toContainEqual(["or", "write_requested_at.not.is.null,notes_requested_at.not.is.null"]);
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

// Task 23 fix round 1 (M9): research that is not current is refused before the move to internal review, as every approval is (spec §16.1)
test("moveWritingStage: to internal review only on current research (GR101); back to drafting asks nothing of it", async () => {
  fake.ok("grant_writer_inputs.select", { origin: "phase3", superseded_at: "2026-11-20T10:00:00Z" }); // newer research supersedes it: not current
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  expect(fake.all("rpc.grant_writing_stage_move")).toEqual([]);
  fake.ok("rpc.grant_writing_stage_move", null);
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: true, data: { application_id: 5 } });
});

// Fix wave FW-a (whole-branch review I1, security review M3): the full sentence check runs again before the move into internal review, on
// every current version on the proposal's research, with the current budget, whatever flags each version stored when it was saved
test("moveWritingStage: to internal review only when the sentence check passes on the current text and budget (GR105, the flags in words)", async () => {
  const packet = JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8"));
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null, packet });
  fake.ok("grant_proposal_sections.select", [{ id: 3, title: "Project Summary", current_version_id: 30 }, { id: 4, title: "Budget Narrative", current_version_id: null }]);
  fake.ok("grant_section_versions.select", [{ id: 30, body: { paragraphs: [{ sentences: [
    { id: 1, text: "The company has 41 employees.", kind: "fact", cites: ["fact:-1105"] }, // rule 3: the fact says 14
    { id: 2, text: "We request $50,000 for outreach staff.", kind: "fact", cites: ["budget:71"] }, // a line of a budget since rebuilt
  ] }] } }]);
  const moved = await moveWritingStage(7, 5, "internal_review", "");
  expect(moved).toMatchObject({ ok: false, error: expect.stringContaining(CODE_MESSAGES.GR105!) });
  expect((moved as { error: string }).error).toMatch(/"Project Summary": .*41/);
  expect((moved as { error: string }).error).toContain("budget:71");
  expect(fake.all("rpc.grant_writing_stage_move")).toEqual([]); // nothing moved
  // the current budget holds the line: the amount traces, the number still does not
  fake.ok("grant_budgets.select", { id: 61 });
  fake.ok("grant_budget_lines.select", [{ id: 71, period: 1, category: "personnel", funding_source: "request", amount_cents: 5_000_000 }]);
  expect((await moveWritingStage(7, 5, "internal_review", "") as { error: string }).error).not.toContain("budget:71");
  // a version on other research is SQL's to refuse (GR101); text with nothing flagged moves
  fake.ok("grant_section_versions.select", []);
  fake.ok("rpc.grant_writing_stage_move", null);
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: true, data: { application_id: 5 } });
});

test("moveWritingStage: the guards name the sections, the points and the items", async () => {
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
  // fix round 1 (T23-b, M4): the AI-derived text a funder's rule no longer allows, sections and budget lines; GR046 in its own words
  fake.fail("rpc.grant_writing_stage_move", refused("GR114", null, "section:3,line:8,line:9"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false,
    error: `${CODE_MESSAGES.GR114} Sections: "Project Summary", "Budget Narrative". Budget lines: 2.` });
  fake.fail("rpc.grant_writing_stage_move", refused("GR046", null, "section:3"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: `${CODE_MESSAGES.GR046} Sections: "Project Summary", "Budget Narrative".` });
  // Task 26c (S3-h): research no longer current at an approval (hint versions; T23-c's own ai_rule words are gone, ruling T26c-b); T23-a: a
  // package the release did not just make
  fake.fail("rpc.grant_writing_stage_move", refused("GR101", "versions"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  fake.fail("rpc.grant_writing_stage_move", refused("GR101", "ai_rule"));
  expect(await moveWritingStage(7, 5, "internal_review", "")).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  for (const hint of ["package_other", "package_old", "package_used"]) {
    fake.fail("rpc.grant_writing_stage_move", refused("GR111", hint));
    expect(await moveWritingStage(7, 5, "internal_review", ""), hint).toMatchObject({ ok: false, error: expect.stringContaining("Release it again") });
  }
});

// Fix wave FW-e M4 (contract §8.2): every approval asks whether the research is current; confirming the plan is one
test("confirmPlan: refused while the research is not current (GR101), before anything is confirmed", async () => {
  fake.ok("grant_applications.select", { client_id: 7, stage: "drafting" });
  fake.ok("grant_writer_inputs.select", { origin: "phase3", superseded_at: "2026-11-20T10:00:00Z" }); // newer research supersedes it: not current
  expect(await confirmPlan(7, 5)).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  expect(fake.all("rpc.grant_plan_confirm")).toEqual([]);
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null });
  fake.ok("rpc.grant_plan_confirm", null);
  expect(await confirmPlan(7, 5)).toEqual({ ok: true, data: { proposal_id: 11 } });
});
