import "server-only";
import { CODE_MESSAGES, dbFailure, fail, type Supabase } from "@/lib/actions/common";
import { ActionError } from "@/lib/actions/result";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { checkPath } from "@/lib/vault/server";
import type { VersionStatus } from "./contract";
import { fingerprintStoredObject } from "./fingerprint";
import { FILE_NOT_CHECKED, PACKAGE_NOT_CHECKED, RELEASE_PENDING } from "./words";

// Grant platform Phase 5 (spec §5.4, D5-6; contract C-2; bridge B4): an application version's stored file, shared by the version actions
// (grant-versions.ts) and the release (grant-release.ts). Every caller ran the member's own session first.

export const VERSION_NOT_FOUND = "This version was not found. Open the application again.";

// The version through row-level security (with the grant desk on its client's plan), fingerprinted first when it is still being checked:
// the stored object of its document, read for its client only, hashed, discarded and its hash recorded. Returns the status after that (a
// newer version may have superseded it meanwhile: review M4). FILE_NOT_CHECKED when the object cannot be read (missing or unreadable):
// waiting never fixes that; a released package's own words for it (fix round 1, I5: no upload replaces it). GR503's words when only recording the
// hash failed: trying again retries. Logs hold ids and codes only.
// `justBegun`: the version was made in this call, so a failed read of it is GR503's too (review T4 M3: it exists, and Check again retries).
export async function fingerprinted(supabase: Supabase, versionId: number, justBegun = false): Promise<{ status: VersionStatus; versionNo: number }> {
  const read = async () => {
    const { data, error } = await supabase
      .from("grant_application_versions")
      .select("client_id, grant_document_id, status, version_no, source")
      .eq("id", versionId)
      .maybeSingle();
    if (error && justBegun) {
      console.error("grant version: could not read the new version", { versionId, code: error.code });
      throw fail(CODE_MESSAGES.GR503!);
    }
    if (error) throw dbFailure(error, "read the version");
    if (!data) throw fail(VERSION_NOT_FOUND);
    return { ...data, status: data.status as VersionStatus };
  };
  const version = await read();
  await requireModule(version.client_id, "grant_desk");
  if (version.status !== "fingerprinting") return { status: version.status, versionNo: version.version_no };

  const unreadable = version.source === "platform_export" ? PACKAGE_NOT_CHECKED : FILE_NOT_CHECKED;
  const admin = createAdminSupabase();
  const { data: file, error: fileError } = await scopedDb(admin, version.client_id)
    .select("vault_documents", "storage_path")
    .eq("id", version.grant_document_id)
    .maybeSingle();
  if (fileError) {
    console.error("grant version: could not find the stored file", { versionId, code: fileError.code });
    throw fail(CODE_MESSAGES.GR503!);
  }
  if (!file) throw fail(unreadable);
  const path = (file as { storage_path: string }).storage_path;
  checkPath(version.client_id, path);
  let hashed: { sha256: string; bytes: number };
  try {
    hashed = await fingerprintStoredObject(admin, path);
  } catch {
    console.error("grant version: could not read the stored file", { versionId });
    throw fail(unreadable);
  }
  const { error: setError } = await admin.rpc("grant_version_fingerprint_set", { p_version_id: versionId, p_fingerprint: hashed.sha256, p_byte_size: hashed.bytes });
  if (setError) {
    console.error("grant version: could not record the fingerprint", { versionId, code: setError.code });
    throw fail(CODE_MESSAGES.GR503!);
  }
  const after = await read();
  return { status: after.status, versionNo: after.version_no };
}

export type ReleasedVersion = { version: "approved" | "registered" | "pending"; words: string };

// Bridge B4 (B4-a to B4-c): the released client package p_export_id becomes the application's newest version (grant_version_from_release, the
// member's own: owners and admins, this application's newest released package only), its stored file is fingerprinted, and the version is approved
// inside the agency by the same person with the release's note (grant_version_internal_approve), or with none when they did not write it (fix round
// 1, S I-2: an incomplete checklist then asks them in their own words, GR516). Never throws, so it never undoes a release:
// "pending" when no version was made (with the database's error, for a caller that says its own words), "registered" when the version exists but
// its file could not be checked or its approval was refused, with the words that say what is left to do.
export async function versionFromRelease(supabase: Supabase, applicationId: number, exportId: number, note: string | null)
  : Promise<ReleasedVersion & { error?: { code?: string; hint?: string; message?: string } }> {
  const { data: versionId, error } = await supabase.rpc("grant_version_from_release", { p_application_id: applicationId, p_export_id: exportId });
  if (error) {
    console.error("grant release: could not register the package", { applicationId, exportId, code: error.code });
    return { version: "pending", words: RELEASE_PENDING, error };
  }
  try {
    const { status, versionNo } = await fingerprinted(supabase, versionId, true);
    const approved = { version: "approved" as const, words: `The released package is version ${versionNo}, approved inside the agency. Next: the client's written approval.` };
    if (status === "internal_approved") return approved;
    const { error: approveError } = await supabase.rpc("grant_version_internal_approve", {
      p_version_id: versionId,
      p_note: note as string, // the generated type says string; null is no note
    });
    if (!approveError) return approved;
    return { version: "registered", words: `The released package is version ${versionNo}, but it is not approved inside the agency yet. ${dbFailure(approveError, "approve the version").message} Then press Approve for the client on the application.` };
  } catch (e) {
    const why = e instanceof ActionError ? e.message : CODE_MESSAGES.GR503!;
    const again = why === PACKAGE_NOT_CHECKED ? "" : " Press Check again on the application.";
    return { version: "registered", words: `The released package is registered as a version. ${why}${again} Once it is checked, press Approve for the client.` };
  }
}
