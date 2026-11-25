// Grant platform Phase 5 (review T4 M3): registerVersion says each refusal in words that fit its path.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => { throw new Error("the service role is not used on these paths"); } }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { registerReleasedPackage, registerVersion } from "@/lib/actions/grant-versions";
import { failure, fake } from "./fake-supabase";

const INPUT = { applicationId: 5, grantDocumentId: 9, source: "outside_upload" as const };

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
});

test("registerVersion: 55000 says the file is not stored, which covers a removed file as well as an unfinished upload", async () => {
  fake.fail("rpc.grant_version_begin", failure("55000", "raw"));
  expect(await registerVersion(INPUT)).toMatchObject({
    ok: false,
    fieldErrors: { grantDocumentId: "This file is not stored: its upload did not finish, or it was removed. Upload it again, then register it." },
  });
});

test("registerVersion: once the version exists, a failed read of it says to try again (GR503), not that it could not be read", async () => {
  fake.ok("rpc.grant_version_begin", 31);
  fake.fail("grant_application_versions.select", failure("XX000", "raw"));
  expect(await registerVersion(INPUT)).toEqual({ ok: false, error: CODE_MESSAGES.GR503 });
});

// Phase 5 bridge B4 (B4-c): "Use the released package", for the release whose registration failed
test("registerReleasedPackage: each refusal in words that fit it", async () => {
  fake.ok("grant_exports.select", { id: 9, proposal_id: 4 });
  fake.ok("grant_writer_signoffs.select", { note: "Read every section." });
  const use = () => registerReleasedPackage({ applicationId: 5, exportId: 9 });
  fake.fail("rpc.grant_version_from_release", failure("GR004", "raw"));
  expect(await use()).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
  fake.fail("rpc.grant_version_from_release", failure("22023", "raw"));
  expect(await use()).toEqual({ ok: false, error: "This package is not the one released last, or the application is no longer at client review. Open the application again." });
  fake.fail("rpc.grant_version_from_release", failure("42501", "raw"));
  expect(await use()).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
});

test("registerReleasedPackage: an export of another application is not found, and nothing is registered", async () => {
  fake.ok("grant_exports.select", null);
  expect(await registerReleasedPackage({ applicationId: 5, exportId: 9 })).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
  expect(fake.all("rpc.grant_version_from_release")).toEqual([]);
});

test("registerReleasedPackage: a version whose approval inside the agency is refused stays registered, and the words say what to do", async () => {
  fake.ok("grant_exports.select", { id: 9, proposal_id: 4 });
  fake.ok("grant_writer_signoffs.select", { note: "Read every section." });
  fake.ok("rpc.grant_version_from_release", 31);
  fake.ok("grant_application_versions.select", { client_id: 7, grant_document_id: 9, status: "registered", version_no: 1 });
  fake.fail("rpc.grant_version_internal_approve", failure("GR513", "raw"));
  expect(await registerReleasedPackage({ applicationId: 5, exportId: 9 })).toEqual({ ok: true, data: {
    version: "registered",
    words: `The released package is version 1, but it is not approved inside the agency yet. ${CODE_MESSAGES.GR513} Then press Approve for the client on the application.`,
  } });
  fake.ok("rpc.grant_version_internal_approve", null);
  expect(await registerReleasedPackage({ applicationId: 5, exportId: 9 })).toEqual({ ok: true, data: { version: "approved", words: "The released package is version 1, approved inside the agency. Next: the client's written approval." } });
  expect(fake.all("rpc.grant_version_internal_approve").at(-1)).toMatchObject({ payload: { p_version_id: 31, p_note: "Read every section." } });
});

test("registerVersion: a package made here is never registered as an upload", async () => {
  fake.fail("rpc.grant_version_begin", { ...failure("22023", "raw"), hint: "package" } as ReturnType<typeof failure>);
  expect(await registerVersion(INPUT)).toMatchObject({ ok: false, fieldErrors: { grantDocumentId: "This is a client package made here. It becomes a version through its release. Choose another file." } });
});
