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

test("moveWritingStage: a missing note is a field error, a refused move is said in words", async () => {
  expect(await moveWritingStage(7, 5, "drafting", "")).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  fake.fail("rpc.grant_writing_stage_move", failure("22023", "raw"));
  expect(await moveWritingStage(7, 5, "submitted", "Needs another pass")).toMatchObject({ ok: false, error: expect.stringContaining("This move is not allowed") });
  fake.fail("rpc.grant_writing_stage_move", failure("42501", "raw"));
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
  fake.ok("rpc.grant_writing_stage_move", null);
  expect(await moveWritingStage(7, 5, "drafting", "Needs another pass")).toEqual({ ok: true, data: { application_id: 5 } });
});
