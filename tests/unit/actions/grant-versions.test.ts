// Grant platform Phase 5 (review T4 M3): registerVersion says each refusal in words that fit its path.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => { throw new Error("the service role is not used on these paths"); } }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { recordClientApproval, registerReleasedPackage, registerVersion, sendApprovalForSignature } from "@/lib/actions/grant-versions";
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
  // fix round 3 (m4): which package, in the database's own words (a file uploaded since is the newest version, or another release came after)
  const newer = "A file uploaded after this package was released is the newest version. To use the released package instead, withdraw that version first.";
  fake.fail("rpc.grant_version_from_release", { ...failure("22023", newer), hint: "package" });
  expect(await use()).toEqual({ ok: false, error: newer });
  // fix round 4 (review-fix3.md m-5): another release came after it: the words that say to open the application again
  fake.fail("rpc.grant_version_from_release", { ...failure("22023", "This is not the package released to the client."), hint: "package" });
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
  fake.ok("grant_writer_signoffs.select", { note: "Read every section.", recorded_by: "user-1" });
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

// Fix round 1 (S I-2): the release's note is the releaser's own words, so it is reused only when the releaser presses the button
test("registerReleasedPackage: another admin's press never carries the releaser's note; an incomplete checklist then asks for their own", async () => {
  fake.ok("grant_exports.select", { id: 9, proposal_id: 4 });
  fake.ok("grant_writer_signoffs.select", { note: "Read every section.", recorded_by: "user-2" });
  fake.ok("rpc.grant_version_from_release", 31);
  fake.ok("grant_application_versions.select", { client_id: 7, grant_document_id: 9, status: "registered", version_no: 1 });
  fake.fail("rpc.grant_version_internal_approve", failure("GR516", "raw"));
  expect(await registerReleasedPackage({ applicationId: 5, exportId: 9 })).toEqual({ ok: true, data: {
    version: "registered",
    words: `The released package is version 1, but it is not approved inside the agency yet. ${CODE_MESSAGES.GR516} Then press Approve for the client on the application.`,
  } });
  expect(fake.all("rpc.grant_version_internal_approve").at(-1)).toMatchObject({ payload: { p_version_id: 31, p_note: null } });
});

// Fix round 1 (S M-3): a tab left open on version 1 asks for its signature after a second release whose registration failed
const E_SIGN = { versionId: 31, approverContactId: 6, expiresDays: 14 };
const APPROVED = {
  client_id: 7, workspace_id: 3, application_id: 5, version_no: 1, status: "internal_approved", source: "platform_export", fingerprint: "a".repeat(64),
  file_name: "Rural-grant-client-package-v1.zip", grant_document_id: 9, created_at: "2026-11-25T10:00:00Z", grant_exports: { content_hash: "c".repeat(64) },
};
test("sendApprovalForSignature: an old version is refused in GR504's words, and nothing is sent, while a newer released package is no version", async () => {
  fake.okOnce("grant_application_versions.select", APPROVED);
  fake.ok("grant_exports.select", { id: 12, consumed_at: "2026-11-25T11:00:00Z" });
  fake.okOnce("grant_application_versions.select", null); // no version holds export 12
  expect(await sendApprovalForSignature(E_SIGN)).toEqual({ ok: false, error: CODE_MESSAGES.GR504 });
  expect(fake.calls.filter((c) => c.key.startsWith("rpc.signing") || c.key === "contacts.select")).toEqual([]);
});

test("sendApprovalForSignature: the newest release's own version, or a file uploaded after it, goes on to the next check", async () => {
  fake.ok("grant_applications.select", { client_id: 7, stage: "drafting", eligibility_decision: "eligible", opportunity_id: 2 });
  fake.ok("grant_workspaces.select", { company_id: 4 });
  fake.ok("clients.select", { agency_id: 1 });
  for (const [consumed_at, held] of [["2026-11-25T11:00:00Z", { id: 31 }], ["2026-11-25T09:00:00Z", null]] as const) {
    fake.okOnce("grant_application_versions.select", APPROVED);
    fake.ok("grant_exports.select", { id: 12, consumed_at });
    fake.okOnce("grant_application_versions.select", held);
    expect(await sendApprovalForSignature(E_SIGN), consumed_at).toMatchObject({ ok: false, error: expect.stringMatching(/^This version cannot take the client's decision now/) });
  }
});

// Fix round 1 (I4): the client decides on a released package from its release, whenever its registration came; both moments cut to the minute
const DECISION = {
  versionId: 31, decision: "approved" as const, approverContactId: 6, approverName: "Dana Xylo", authorityConfirmed: true, method: "signed_document" as const,
  evidenceDocumentId: 8, clientDecidedTz: "America/New_York",
};
test("recordClientApproval: a decision from the minute of the release on is taken, though the version was registered later", async () => {
  fake.ok("grant_application_versions.select", { client_id: 7, created_at: "2026-11-25T18:30:00Z", grant_exports: { consumed_at: "2026-11-25T15:04:45.6Z" } });
  fake.ok("rpc.grant_client_approval_record", 55);
  for (const clientDecidedAt of ["2026-11-25T15:04:00Z", "2026-11-25T16:00:00Z"]) {
    expect(await recordClientApproval({ ...DECISION, clientDecidedAt })).toEqual({ ok: true, data: { approvalId: 55 } });
  }
});

test("recordClientApproval: an earlier one is refused on the field, naming the release in the client's zone", async () => {
  fake.ok("grant_application_versions.select", { client_id: 7, created_at: "2026-11-25T18:30:00Z", grant_exports: { consumed_at: "2026-11-25T15:04:45.6Z" } });
  fake.ok("clients.select", { timezone: "America/Chicago" });
  expect(await recordClientApproval({ ...DECISION, clientDecidedAt: "2026-11-25T15:03:00Z" })).toMatchObject({ ok: false, fieldErrors: {
    clientDecidedAt: expect.stringMatching(/^The client decided before this package was released \(Nov 25, 2026, 9:04.AM CST\)\. Enter the date of their decision on this version$/) } });
  expect(fake.all("rpc.grant_client_approval_record")).toEqual([]);
});

test("recordClientApproval: an uploaded file counts from its registration, cut to the minute the form can say", async () => {
  fake.ok("grant_application_versions.select", { client_id: 7, created_at: "2026-11-25T15:04:45.6Z", grant_exports: null });
  fake.ok("rpc.grant_client_approval_record", 55);
  expect(await recordClientApproval({ ...DECISION, clientDecidedAt: "2026-11-25T15:04:00Z" })).toEqual({ ok: true, data: { approvalId: 55 } });
  expect(await recordClientApproval({ ...DECISION, clientDecidedAt: "2026-11-25T15:03:00Z" })).toMatchObject({ ok: false, fieldErrors: {
    clientDecidedAt: "The client decided before this version was uploaded. Enter the date of their decision on this version" } });
});
