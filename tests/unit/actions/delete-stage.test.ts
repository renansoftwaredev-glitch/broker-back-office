import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { deleteStage } from "@/lib/actions/settings";
import { fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const stage = (id: number, kind: string) => ({ id, kind });
// The queries run in this order: the stage, the deals in it, the stages of its pipeline.
function setup(target: { id: number; kind: string }, deals: number, siblings: { id: number; kind: string }[]) {
  fake.okOnce("pipeline_stages.select", { ...target, client_id: 7, pipeline_id: 4 });
  fake.count("opportunities.select", deals);
  fake.okOnce("pipeline_stages.select", siblings);
  fake.ok("pipeline_stages.delete", [{ id: target.id }]);
}
const pipeline = [stage(1, "open"), stage(2, "open"), stage(3, "won"), stage(4, "lost")];

test("deletes an empty stage, scoped to its client", async () => {
  setup(stage(1, "open"), 0, pipeline);
  expect(await deleteStage(1)).toEqual({ ok: true, data: { id: 1 } });
  const call = fake.one("pipeline_stages.delete");
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 1], ["eq", "client_id", 7]]));
  expect(fake.one("opportunities.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "stage_id", 1]]));
});

test("a stage that holds deals is refused, with how many to move", async () => {
  setup(stage(1, "open"), 3, pipeline);
  expect(await deleteStage(1)).toEqual({ ok: false, error: "Move the 3 deals out of this stage first." });
  expect(fake.all("pipeline_stages.delete")).toHaveLength(0);
  fake.reset(); // the stage's siblings were never asked for
  setup(stage(1, "open"), 1, pipeline);
  expect(await deleteStage(1)).toEqual({ ok: false, error: "Move the 1 deal out of this stage first." });
});

test.each([
  ["open", stage(1, "open"), [stage(1, "open"), stage(3, "won"), stage(4, "lost")], /last open stage/],
  ["won", stage(3, "won"), pipeline, /only won stage/],
  ["lost", stage(4, "lost"), [stage(1, "open"), stage(3, "won"), stage(4, "lost")], /last lost stage/],
])("the only %s stage of a pipeline stays", async (_kind, target, siblings, message) => {
  setup(target, 0, siblings);
  expect(await deleteStage(target.id)).toMatchObject({ ok: false, error: expect.stringMatching(message) });
  expect(fake.all("pipeline_stages.delete")).toHaveLength(0);
});

test("one of several lost stages can go", async () => {
  setup(stage(5, "lost"), 0, [...pipeline, stage(5, "lost")]);
  expect(await deleteStage(5)).toEqual({ ok: true, data: { id: 5 } });
});

test("a stage that is not there (or not the caller's) is not found", async () => {
  fake.okOnce("pipeline_stages.select", null);
  expect(await deleteStage(9)).toEqual({ ok: false, error: "Stage not found." });
  expect(fake.all("opportunities.select")).toHaveLength(0);
  expect(fake.all("pipeline_stages.delete")).toHaveLength(0);
});

test("a deal that arrives between the check and the delete is still refused, in plain words", async () => {
  setup(stage(1, "open"), 0, pipeline);
  fake.fail("pipeline_stages.delete", { code: "23503", message: 'violates foreign key constraint "opportunities_pipeline_id_stage_id_fkey"' });
  expect(await deleteStage(1)).toEqual({ ok: false, error: "Move the deals out of this stage first." });
});

test("other database errors are plain words, and the id and session are checked first", async () => {
  fake.fail("pipeline_stages.select", { code: "XX000", message: "secret" });
  expect(await deleteStage(1)).toEqual({ ok: false, error: "Could not delete the stage. Please try again." });
  expect(await deleteStage(0)).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  fake.reset();
  fake.user = null;
  expect(await deleteStage(1)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});
