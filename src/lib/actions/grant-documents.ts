"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { one } from "@/lib/data/load";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { GRANT_DOC_KINDS, type GrantDocKind, type LinkRefusal, linkRefusal, type UnscannedPolicy } from "@/lib/grants/documents";
import { requireModule } from "@/lib/plans/entitlements";
import { toBase64 } from "@/lib/vault/crypto";
import { GRANT_UPLOAD_TYPES } from "@/lib/vault/files";
import { newWrappedKey, signedUpload } from "@/lib/vault/server";
import { ADMIN_ONLY, attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, isDay, recordId, requireClientAdmin, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 11 (spec §4.3.1, §9.3, §11; rulings T11-a, T11-b, T11-d, T11-f, T11-h): the Documents tab. Anyone who reaches the
// workspace may upload, choose Read it anyway and Try again (spec §8, read here through row-level security, private.grant_workspace_ids(),
// and checked again by the grant_document_* functions); "Use an existing document" also needs the vault power, which the database checks.
// The upload is the vault's own browser encryption: grant_document_begin makes the pending grant_evidence row bound to the workspace's
// company and its link in one call, the browser seals and sends the file, and the vault's own finish (finishVaultUpload) stores it, which
// queues the extraction (private.grant_document_stored). Each refusal is said in its own words, never the database's text (T11-d).

const NOT_FOUND = "This grant workspace was not found. Open Grant customers again.";
const DOC_NOT_FOUND = "This document was not found. Open Documents again.";
const TYPE_WORDS = "Upload a PDF or a Word (DOCX) file";
const MB = LINK_MAX_FILE_BYTES / (1024 * 1024);
const LINK_WORDS: Record<LinkRefusal, string> = { company: CODE_MESSAGES.GR001!, disposed: CODE_MESSAGES.GR015!, class: CODE_MESSAGES.GR016! };

// The database's refusals of these functions in the house words, by code alone, never by its text (T11-d; fix wave B): GR001, GR009,
// GR010, GR014 to GR020 and PL001 are CODE_MESSAGES'; any 42501 is a workspace or link the caller does not reach.
function refused(error: { code?: string }, what: string, notFound = NOT_FOUND) {
  if (error.code === "23505") return fail("This document is already used as evidence in this workspace.");
  if (error.code === "42501") return fail(notFound);
  if (error.code && Object.hasOwn(CODE_MESSAGES, error.code)) return fail(CODE_MESSAGES[error.code]!);
  return dbFailure({ code: error.code }, what); // the code only: "Could not <what>. Please try again."
}

// The workspace through row-level security (none: the caller does not reach it), the grant desk on its plan, and still active.
async function activeWorkspace(supabase: Supabase, workspaceId: number) {
  const { data, error } = await supabase.from("grant_workspaces").select("id, client_id, company_id, status").eq("id", workspaceId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant workspace");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(data.client_id, "grant_desk");
  if (data.status !== "active") throw fail(CODE_MESSAGES.GR014!);
  return data;
}

// A linked document of this workspace, through row-level security.
async function workspaceDocument(supabase: Supabase, workspaceId: number, documentId: number): Promise<void> {
  await activeWorkspace(supabase, workspaceId);
  const { data, error } = await supabase.from("grant_documents").select("id, workspace_id").eq("id", documentId).eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw dbFailure(error, "read the document");
  if (!data) throw fail(DOC_NOT_FOUND);
}

const kind = z.enum(GRANT_DOC_KINDS, { error: "Choose what kind of document this is" });
const startSchema = z.object({
  workspace_id: recordId(),
  kind,
  // the type the browser read from the file's first bytes (sniffType), never the file's name
  mime: z.enum(Object.keys(GRANT_UPLOAD_TYPES) as [keyof typeof GRANT_UPLOAD_TYPES], { error: TYPE_WORDS }),
  size: z.int({ error: "Choose a file" }).min(1, "This file is empty").max(LINK_MAX_FILE_BYTES, `Files can be at most ${MB} MB`),
});

// Starts a grant upload (T11-a): the pending vault row of class grant_evidence, bound to the workspace's company and primary contact, with
// its link, made by grant_document_begin; then a signed upload URL for its path. Returns the data key the browser seals the file with
// (under documentContext(id, "grant_evidence")). The browser then calls finishVaultUpload, the vault's own finish.
export async function startGrantUpload(input: {
  workspace_id: number;
  kind: GrantDocKind;
  mime: string;
  size: number;
}): Promise<ActionResult<{ id: number; grant_document_id: number; path: string; uploadToken: string; key: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(startSchema, input);
    const workspace = await activeWorkspace(supabase, data.workspace_id);
    const { dataKey, wrapped, version } = await newWrappedKey();
    const { data: rows, error } = await supabase.rpc("grant_document_begin", {
      p_workspace_id: data.workspace_id,
      p_kind: data.kind,
      p_mime: data.mime,
      p_size: data.size,
      p_wrapped_key: `\\x${Buffer.from(wrapped).toString("hex")}`, // bytea as PostgREST takes it
      p_kek_version: version,
    });
    if (error?.code === "22023") throw invalid({ mime: TYPE_WORDS }); // grant_document_begin's one 22023: a type not on its list
    if (error) throw refused(error, "start the upload");
    const row = rows?.[0];
    if (!row) throw fail("Could not start the upload. Please try again.");
    const { path, uploadToken } = await signedUpload(workspace.client_id, row.storage_path);
    return { ok: true, data: { id: row.id, grant_document_id: row.grant_document_id, path, uploadToken, key: toBase64(dataKey) } };
  });
}

const linkSchema = z.object({ workspace_id: recordId(), vault_document_id: recordId("Choose a document"), kind });

// "Use as grant evidence" on an existing vault document (spec §4.3.1): the company rule is checked here first, as the database checks it
// (linkRefusal, the picker's own rule), then grant_document_link links it and queues the extraction. Returns the link's id.
export async function linkVaultDocument(input: { workspace_id: number; vault_document_id: number; kind: GrantDocKind }): Promise<ActionResult<{ grant_document_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(linkSchema, input);
    const workspace = await activeWorkspace(supabase, data.workspace_id);
    const { data: doc, error: docError } = await supabase
      .from("vault_documents")
      .select("id, class, status, mime, company_id, contacts(company_id), opportunities(company_id)")
      .eq("client_id", workspace.client_id)
      .eq("id", data.vault_document_id)
      .maybeSingle();
    if (docError) throw dbFailure(docError, "read the document");
    // a document of another client, or one the caller cannot read, names no company of this one: GR001, as the database says
    const refusal = doc
      ? linkRefusal({ ...doc, contact_company: one(doc.contacts)?.company_id ?? null, deal_company: one(doc.opportunities)?.company_id ?? null }, workspace.company_id)
      : "company";
    if (refusal) throw fail(LINK_WORDS[refusal]);
    const { data: id, error } = await supabase.rpc("grant_document_link", { p_workspace_id: data.workspace_id, p_vault_document_id: data.vault_document_id, p_kind: data.kind });
    if (error) throw refused(error, "use the document as grant evidence");
    refresh();
    return { ok: true, data: { grant_document_id: id } };
  });
}

const documentSchema = z.object({ workspace_id: recordId(), document_id: recordId() });

// "Read it anyway" (F3): records who chose to read a file no scanner has checked, and queues its reading (grant_document_read_unscanned).
export async function readUnscanned(input: z.input<typeof documentSchema>): Promise<ActionResult<{ document_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(documentSchema, input);
    await workspaceDocument(supabase, data.workspace_id, data.document_id);
    const { error } = await supabase.rpc("grant_document_read_unscanned", { p_grant_document_id: data.document_id });
    if (error) throw refused(error, "record your choice", DOC_NOT_FOUND);
    refresh();
    return { ok: true, data: { document_id: data.document_id } };
  });
}

// "Try again" (T11-f) on a document that failed, had no text, or waits for a choice already made: grant_document_retry queues its reading
// again (GR009 under ask until someone chooses Read it anyway; GR010 under block), and the job's limit of billed calls with no answer counts
// from now.
export async function retryExtraction(input: z.input<typeof documentSchema>): Promise<ActionResult<{ document_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(documentSchema, input);
    await workspaceDocument(supabase, data.workspace_id, data.document_id);
    const { error } = await supabase.rpc("grant_document_retry", { p_grant_document_id: data.document_id });
    if (error) throw refused(error, "read the document again", DOC_NOT_FOUND);
    refresh();
    return { ok: true, data: { document_id: data.document_id } };
  });
}

// Phase 3 Task 39 (spec §4.8, §15.9; rulings T39-a, T39-b, T39-d, T39-g): the client's signed permission for reviewer comments or a past
// application, recorded and revoked by anyone who reaches the workspace (grant_consent_record and grant_consent_revoke check it again).
// Every bad input the database refuses is GR052's one sentence; the form's own checks say each field's problem first.
const TICK_WORDS = "Tick this to record the permission.";
const CONSENT_NOT_FOUND = "This permission was not found. Open Documents again.";
const consentSchema = z
  .strictObject({
    workspace_id: recordId(),
    document_id: recordId(),
    purpose: z.enum(["reviewer_feedback_use", "past_application_reuse"]),
    scope: z.enum(["this_application", "future_applications"], { error: "Choose what the permission covers" }),
    application_id: recordId("Choose the application").nullable(),
    signer_name: requiredText("Say who signed it", 200),
    signer_role: requiredText("Say their role or title", 200),
    // a client's own day may be ahead of UTC, so tomorrow (UTC) is the latest, as the database allows
    signed_on: z.string().refine(isDay, "Enter the day it was signed")
      .refine((day) => day <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), "The day it was signed cannot be later than today"),
    applicant_not_reviewer: z.boolean().refine((ticked) => ticked, TICK_WORDS),
    evidence_document_id: recordId("Choose the signed permission form"),
  })
  .refine((c) => c.scope !== "this_application" || c.application_id !== null, { path: ["application_id"], error: "Choose the application" });

export async function recordConsent(input: z.input<typeof consentSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(consentSchema, input);
    await workspaceDocument(supabase, data.workspace_id, data.document_id);
    const { data: id, error } = await supabase.rpc("grant_consent_record", {
      p: {
        document_id: data.document_id, purpose: data.purpose, scope: data.scope,
        application_id: data.scope === "this_application" ? data.application_id : null, // the database refuses one with any other scope
        signer_name: data.signer_name, signer_role: data.signer_role, signed_on: data.signed_on,
        applicant_not_reviewer: data.applicant_not_reviewer, evidence_document_id: data.evidence_document_id,
      },
    });
    if (error) throw refused(error, "record the permission", DOC_NOT_FOUND); // GR052, GR011, GR014, GR015, CR020 in their words
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

const revokeSchema = z.object({ workspace_id: recordId(), consent_id: recordId() });

export async function revokeConsent(input: z.input<typeof revokeSchema>): Promise<ActionResult<{ consent_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(revokeSchema, input);
    await activeWorkspace(supabase, data.workspace_id);
    // a permission of this workspace, through row-level security
    const { data: found, error: readError } = await supabase.from("grant_document_consents").select("id").eq("id", data.consent_id).eq("workspace_id", data.workspace_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the permission");
    if (!found) throw fail(CONSENT_NOT_FOUND);
    const { error } = await supabase.rpc("grant_consent_revoke", { p_id: data.consent_id });
    if (error?.code === "22023") throw fail("This permission was revoked already. Open Documents again.");
    if (error) throw refused(error, "revoke the permission", CONSENT_NOT_FOUND);
    refresh();
    return { ok: true, data: { consent_id: data.consent_id } };
  });
}

const UNSCANNED_POLICIES = ["ask", "allow", "block"] as const satisfies readonly UnscannedPolicy[];
const policySchema = z.object({
  client_id: recordId(),
  policy: z.enum(UNSCANNED_POLICIES, { error: "Choose what happens to files not scanned for malware" }),
});

// Task 24 (spec §4.3.1, §10, §11; F3): the agency's rule for files no scanner has checked, on the Sources page. Owners and admins of the
// client's agency, with the grant desk on its plan, checked here and again by grant_settings_save (GR004), which audits a change.
export async function saveUnscannedPolicy(input: z.input<typeof policySchema>): Promise<ActionResult<{ policy: UnscannedPolicy }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(policySchema, input);
    await requireModule(data.client_id, "grant_desk");
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: client, error: readError } = await supabase.from("clients").select("agency_id").eq("id", data.client_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the client");
    if (!client) throw fail(ADMIN_ONLY);
    const { error } = await supabase.rpc("grant_settings_save", { p_agency_id: client.agency_id, p_unscanned_policy: data.policy });
    if (error) throw dbFailure(error, "save the rule for unscanned files");
    refresh();
    return { ok: true, data: { policy: data.policy } };
  });
}
