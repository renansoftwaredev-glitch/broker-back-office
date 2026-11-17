"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { fingerprintStoredObject } from "@/lib/grants/ops/fingerprint";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { checkPath } from "@/lib/vault/server";
import { attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant platform Phase 5 (spec §5.4, §5.9, §9.6, §9.7, D5-6; contract C-2): an application's versions. Registering one is the member's own
// grant_version_begin (reach, the workspace's document, the next number, older versions superseded); only then does the service role read
// that document's stored object for its client (scopedDb, checkPath), hash it, discard it and record the hash (grant_version_fingerprint_set).
// Owners and admins approve a version inside the agency; staff, owners and admins withdraw one. Each refusal is said in the house words, read
// by its code, never by the message text.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const VERSION_NOT_FOUND = "This version was not found. Open the application again.";

// The application or version through row-level security, with the grant desk on its client's plan. Returns the client.
async function reachable(supabase: Supabase, table: "grant_applications" | "grant_application_versions", id: number, notFound: string): Promise<number> {
  const { data, error } = await supabase.from(table).select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(notFound);
  await requireModule(data.client_id, "grant_desk");
  return data.client_id;
}

const registerSchema = z
  .object({
    applicationId: recordId(),
    grantDocumentId: recordId("Choose the file"),
    source: z.enum(["outside_upload", "platform_export"], { error: "Say where the file comes from" }),
    exportRef: blankText(200).nullish(),
  })
  .refine((v) => (v.source === "platform_export") === (v.exportRef != null), { error: "A platform export needs its export id; an upload has none", path: ["exportRef"] });

// Registers the file as the application's newest version (contract C-2) and fingerprints its stored object. When the object cannot be read or
// the hash not recorded, the version stays "being checked" and GR503's words say so; registering the file again makes a new version.
export async function registerVersion(input: {
  applicationId: number;
  grantDocumentId: number;
  source: "outside_upload" | "platform_export";
  exportRef?: string;
}): Promise<ActionResult<{ versionId: number; versionNo: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(registerSchema, input);
    const clientId = await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    const { data: versionId, error } = await supabase.rpc("grant_version_begin", {
      p_application_id: data.applicationId,
      p_grant_document_id: data.grantDocumentId,
      p_source: data.source,
      p_export_ref: (data.exportRef ?? null) as string, // the generated type says string; null is an upload's (undefined would drop the argument)
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "23503") throw invalid({ grantDocumentId: "Choose one of this customer's grant documents" }); // R1
    if (error?.code === "55000") throw invalid({ grantDocumentId: "This file has not finished uploading. Upload it again, then register it." });
    if (error?.code === "22023") throw fail("This application has ended, so it takes no new version."); // the schema checked the source
    if (error) throw dbFailure(error, "register the version");
    refresh(); // the version exists from here, hashed or not

    const { data: row, error: readError } = await supabase.from("grant_application_versions").select("version_no").eq("id", versionId).single();
    if (readError) throw dbFailure(readError, "read the version");
    const admin = createAdminSupabase();
    const { data: file, error: fileError } = await scopedDb(admin, clientId).select("vault_documents", "storage_path").eq("id", data.grantDocumentId).maybeSingle();
    if (fileError || !file) {
      console.error("grant version: could not find the stored file", { versionId, code: fileError?.code });
      throw fail(CODE_MESSAGES.GR503!);
    }
    const path = (file as { storage_path: string }).storage_path;
    checkPath(clientId, path);
    let hashed: { sha256: string; bytes: number };
    try {
      hashed = await fingerprintStoredObject(admin, path);
    } catch {
      console.error("grant version: could not read the stored file", { versionId });
      throw fail(CODE_MESSAGES.GR503!);
    }
    const { error: setError } = await admin.rpc("grant_version_fingerprint_set", { p_version_id: versionId, p_fingerprint: hashed.sha256, p_byte_size: hashed.bytes });
    if (setError) {
      console.error("grant version: could not record the fingerprint", { versionId, code: setError.code });
      throw fail(CODE_MESSAGES.GR503!);
    }
    refresh();
    return { ok: true, data: { versionId, versionNo: row.version_no } };
  });
}

const approveSchema = z.object({
  versionId: recordId(),
  note: blankText(1000).refine((note) => note === null || note.length >= 10, "Use at least 10 characters").nullish(),
});

// Approves the version inside the agency. GR004: owners and admins only; GR503: still being checked; GR504: superseded; GR516: the checklist
// is not complete and there is no note; GR513: the latest eligibility decision is INELIGIBLE; GR014: archived.
export async function approveVersionInside(input: { versionId: number; note?: string }): Promise<ActionResult<{ versionId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    await reachable(supabase, "grant_application_versions", data.versionId, VERSION_NOT_FOUND);
    const { error } = await supabase.rpc("grant_version_internal_approve", {
      p_version_id: data.versionId,
      p_note: (data.note ?? null) as string, // the generated type says string; null is no note (undefined would drop the argument)
    });
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error?.code === "22023") throw fail("This version was withdrawn. Use the newest version."); // the schema checked the note's length
    if (error) throw dbFailure(error, "approve the version"); // CR020 reads as a sensitive number
    refresh();
    return { ok: true, data: { versionId: data.versionId } };
  });
}

const withdrawSchema = z.object({
  versionId: recordId(),
  note: requiredText("Say why this version is withdrawn", 1000).min(10, "Use at least 10 characters"),
});

// Withdraws the version with the reason. GR504: superseded; GR014: archived.
export async function withdrawVersion(input: { versionId: number; note: string }): Promise<ActionResult<{ versionId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(withdrawSchema, input);
    await reachable(supabase, "grant_application_versions", data.versionId, VERSION_NOT_FOUND);
    const { error } = await supabase.rpc("grant_version_withdraw", { p_version_id: data.versionId, p_note: data.note });
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error) throw dbFailure(error, "withdraw the version");
    refresh();
    return { ok: true, data: { versionId: data.versionId } };
  });
}
