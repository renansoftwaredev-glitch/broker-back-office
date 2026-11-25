// Grant platform Phase 5 (bridge B4, fix round 1, I5): what is said when a version's stored file cannot be read. An uploaded file is uploaded again; a
// released package is checked again, and released again when its file is gone, never uploaded.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => { throw new Error("every caller hands its session in"); } }));
vi.mock("@/lib/plans/entitlements", () => ({ requireModule: async () => {} }));
vi.mock("@/lib/vault/server", () => ({ checkPath: () => {} }));
const stored = vi.hoisted(() => ({ readable: true }));
vi.mock("@/lib/grants/ops/fingerprint", () => ({
  fingerprintStoredObject: async () => {
    if (!stored.readable) throw new Error("The stored file could not be read");
    return { sha256: "a".repeat(64), bytes: 10 };
  },
}));
vi.mock("@/lib/supabase/admin", async () => {
  const { FakeSupabase } = await import("../../actions/fake-supabase");
  const admin = new FakeSupabase();
  admin.ok("rpc.grant_version_fingerprint_set", null);
  return { createAdminSupabase: () => admin.client() };
});
vi.mock("@/lib/sync/scoped-db", () => ({
  scopedDb: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { storage_path: "7/x" }, error: null }) }) }) }),
}));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { fingerprinted, versionFromRelease } from "@/lib/grants/ops/version-file";
import { fake } from "../../actions/fake-supabase";

const session = () => fake.client() as never;
const version = (source: string) => ({ client_id: 7, grant_document_id: 9, status: "fingerprinting", version_no: 2, source });
const PACKAGE = "The released package could not be read, so it is not checked yet. Press Check again on its version. If it still cannot be read, send the writing back to drafting and release it again.";

beforeEach(() => {
  fake.reset();
  stored.readable = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("an uploaded file that cannot be read says to upload it again; a released package never does", async () => {
  stored.readable = false;
  fake.ok("grant_application_versions.select", version("outside_upload"));
  await expect(fingerprinted(session(), 31)).rejects.toMatchObject({ message: "This file could not be checked. Upload the final file again." });
  fake.ok("grant_application_versions.select", version("platform_export"));
  await expect(fingerprinted(session(), 31)).rejects.toMatchObject({ message: PACKAGE });
});

test("the release whose package cannot be read says it is a version, what happened, and what to press first", async () => {
  stored.readable = false;
  fake.ok("rpc.grant_version_from_release", 31);
  fake.ok("grant_application_versions.select", version("platform_export"));
  expect(await versionFromRelease(session(), 5, 9, null)).toEqual({ version: "registered",
    words: `The released package is registered as a version. ${PACKAGE} Once it is checked, press Approve for the client.` });
});

test("one whose hash could not be recorded says to check it again", async () => {
  fake.ok("rpc.grant_version_from_release", 31);
  fake.failOnce("grant_application_versions.select", { code: "XX000", message: "raw" });
  expect(await versionFromRelease(session(), 5, 9, null)).toEqual({ version: "registered",
    words: `The released package is registered as a version. ${CODE_MESSAGES.GR503} Press Check again on the application. Once it is checked, press Approve for the client.` });
});
