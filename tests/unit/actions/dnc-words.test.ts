import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

const { addDncNumbers, checkDncImport, finishDncArea, startDncImport } = await import("@/lib/actions/calls");
const { fake } = await import("./fake-supabase");

// QF-3 fix round 1 (review Minor 9; SA4): the do-not-call upload is for owners only, so the database's CR007 reads as the owner-only
// words, never the owners-and-admins words every other refusal uses
const OWNER_ONLY = "Only an owner can upload the do-not-call lists.";
const refused = { code: "CR007", message: "raw database text" };
const today = new Date().toISOString().slice(0, 10);

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("each step of the DNC upload says an admin's refusal in the owner-only words", async () => {
  fake.fail("rpc.dnc_import_start", refused);
  expect(await startDncImport({ clientId: 3, downloadedOn: today })).toEqual({ ok: false, error: OWNER_ONLY });
  fake.fail("rpc.dnc_import_add", refused);
  expect(await addDncNumbers({ clientId: 3, importId: 7, numbers: ["8135550105"] })).toEqual({ ok: false, error: OWNER_ONLY });
  fake.fail("rpc.dnc_import_check", refused);
  expect(await checkDncImport({ clientId: 3, importId: 7 })).toEqual({ ok: false, error: OWNER_ONLY });
  fake.fail("rpc.dnc_import_finish", refused);
  expect(await finishDncArea({ clientId: 3, importId: 7, areaCode: "813" })).toEqual({ ok: false, error: OWNER_ONLY });
});
