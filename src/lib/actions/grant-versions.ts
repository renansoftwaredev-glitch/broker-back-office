"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { one } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { approvalStatement, clientFingerprint } from "@/lib/grants/ops/approval";
import type { ApprovalMethod, VersionStatus } from "@/lib/grants/ops/contract";
import { newestRelease } from "@/lib/grants/ops/snapshot";
import { fingerprinted, type ReleasedVersion, VERSION_NOT_FOUND, versionFromRelease } from "@/lib/grants/ops/version-file";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, optionalText, recordId, requiredText, timeZone, type Supabase } from "./common";
import type { ActionResult } from "./result";
import { sendForSignature } from "./signing";

// Grant platform Phase 5 (spec §5.4, §5.5, §5.9, §9.6 to §9.8, D5-3, D5-6; contract C-2): an application's versions. Registering one is the
// member's own grant_version_begin (reach, the workspace's document, the next number, older versions superseded); only then does the service
// role read that document's stored object for its client (scopedDb, checkPath), hash it, discard it and record the hash
// (fingerprinted, src/lib/grants/ops/version-file.ts). A version still being checked is checked again by checkVersionFile and before every approval (ruling T4-b),
// so "try again" retries. Owners and admins approve a version inside the agency; staff, owners and admins withdraw one, and record or revoke
// the client's written decision on it, or send it for the CRM's e-signature and record it once signed (Task 8) (grant_client_approval_record
// and _revoke decide every rule). Each refusal is said in the house words, read by its code, never by the message text.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const APPROVAL_NOT_FOUND = "This approval was not found. Open the application again.";
const WITHDRAWN = "This version was withdrawn. Use the newest version.";
const NOT_AT_REVIEW = "This version cannot take the client's decision now. If an approval is in force, revoke it first; otherwise open the application again to see its stage.";
// P0002 from changes requested: the lead's task goes on the workspace's primary contact (as the milestones)
const NO_PRIMARY_CONTACT = "This customer has no primary contact, and the task for the changes goes on that contact. Choose one on the customer's workspace first.";

// The application, version or approval through row-level security, with the grant desk on its client's plan. Returns the client.
async function reachable(
  supabase: Supabase,
  table: "grant_applications" | "grant_application_versions" | "grant_client_approvals",
  id: number,
  notFound: string,
): Promise<number> {
  const { data, error } = await supabase.from(table).select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(notFound);
  await requireModule(data.client_id, "grant_desk");
  return data.client_id;
}

const versionSchema = z.object({ versionId: recordId() });

// Checks a version's stored file again when it is still being checked (ruling T4-b), and returns its status. FILE_NOT_CHECKED: upload the
// final file again.
export async function checkVersionFile(input: { versionId: number }): Promise<ActionResult<{ versionId: number; status: VersionStatus }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(versionSchema, input);
    const { status } = await fingerprinted(supabase, data.versionId);
    refresh();
    return { ok: true, data: { versionId: data.versionId, status } };
  });
}

const registerSchema = z
  .object({
    applicationId: recordId(),
    grantDocumentId: recordId("Choose the file"),
    source: z.enum(["outside_upload", "platform_export"], { error: "Say where the file comes from" }),
    exportRef: recordId().nullish(), // the released client package (grant_exports.id; bridge B4)
  })
  .refine((v) => (v.source === "platform_export") === (v.exportRef != null), { error: "A platform export needs its export id; an upload has none", path: ["exportRef"] });

// Registers the file as the application's newest version (contract C-2) and fingerprints its stored object. A version left being checked is
// checked again by checkVersionFile or the next approval; one whose stored file cannot be read says to upload the final file again.
export async function registerVersion(input: {
  applicationId: number;
  grantDocumentId: number;
  source: "outside_upload" | "platform_export";
  exportRef?: number;
}): Promise<ActionResult<{ versionId: number; versionNo: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(registerSchema, input);
    await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    const { data: versionId, error } = await supabase.rpc("grant_version_begin", {
      p_application_id: data.applicationId,
      p_grant_document_id: data.grantDocumentId,
      p_source: data.source,
      p_export_ref: (data.exportRef ?? null) as number, // the generated type says number; null is an upload's (undefined would drop the argument)
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "23503") throw invalid({ grantDocumentId: "Choose one of this customer's grant documents" }); // R1
    // review T4 M3: 55000 is any file that is not stored, removed as well as unfinished
    if (error?.code === "55000") throw invalid({ grantDocumentId: "This file is not stored: its upload did not finish, or it was removed. Upload it again, then register it." });
    // bridge B4: a package made here is registered only by its release, and a platform export only as the package released last
    if (error?.code === "22023" && error.hint === "package") {
      throw invalid({ grantDocumentId: data.source === "platform_export" ? PACKAGE_NOT_LAST : "This is a client package made here. It becomes a version through its release. Choose another file." });
    }
    if (error?.code === "22023" && error.hint === "stage") throw fail(PACKAGE_NOT_LAST);
    // the schema checked the source; fix round 1 (M2): from submitted on, versions are history
    if (error?.code === "22023") throw fail("This application was submitted or has ended, so it takes no new version.");
    if (error) throw dbFailure(error, "register the version");
    refresh(); // the version exists from here, checked or not

    const { status, versionNo } = await fingerprinted(supabase, versionId, true);
    // review M4: a newer version can supersede this one while it is hashed; it was never registered then
    if (status === "superseded") throw fail(CODE_MESSAGES.GR504!);
    if (status === "withdrawn") throw fail(WITHDRAWN);
    return { ok: true, data: { versionId, versionNo } };
  });
}

const releasedSchema = z.object({ applicationId: recordId(), exportId: recordId() });
const PACKAGE_NOT_LAST = "This package is not the one released last, or the application is no longer at client review. Open the application again.";
// fix round 4 (review-fix3.md m-5): the one refusal (private.grant_release_export, 20261125004400 M-f) whose own words say what to do
const NEWER_UPLOAD = "A file uploaded after this package was released is the newest version.";

// "Use the released package" (bridge B4, B4-c): the released client package whose registration failed becomes the application's newest version,
// fingerprinted and approved inside the agency (versionFromRelease), with the release's note when the person pressing wrote it: another owner or admin
// approves in their own name, so never with the releaser's words (fix round 1, S I-2; GR516 asks for theirs while the checklist is incomplete).
// Owners and admins (GR004). The export is read through row-level security as one of this application's; the database checks that it is the package
// released last (22023). Asked for again, the version it made comes back.
export async function registerReleasedPackage(input: { applicationId: number; exportId: number }): Promise<ActionResult<ReleasedVersion>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(releasedSchema, input);
    await reachable(supabase, "grant_applications", data.applicationId, APPLICATION_NOT_FOUND);
    const { data: made, error: madeError } = await supabase.from("grant_exports").select("id, proposal_id, grant_proposals!inner(application_id)").eq("id", data.exportId)
      .eq("grant_proposals.application_id", data.applicationId).maybeSingle();
    if (madeError) throw dbFailure(madeError, "read the released package");
    if (!made) throw fail(APPLICATION_NOT_FOUND);
    const { data: release, error: releaseError } = await supabase.from("grant_writer_signoffs").select("note, recorded_by").eq("proposal_id", made.proposal_id)
      .eq("kind", "client_release_approved").contains("covers", JSON.stringify([`export:${data.exportId}`])).order("id", { ascending: false }).limit(1).maybeSingle();
    if (releaseError) throw dbFailure(releaseError, "read the release");
    const note = release?.recorded_by === userId ? release.note : null;
    const { error, ...result } = await versionFromRelease(supabase, data.applicationId, data.exportId, note);
    refresh();
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    // fix round 3 (m4), round 4 (m-5): a file uploaded since is the newest version, in the database's own words, which say what to do; else open it again
    if (error?.code === "22023" && error.hint === "package" && error.message?.startsWith(NEWER_UPLOAD)) throw fail(error.message);
    if (error?.code === "22023") throw fail(PACKAGE_NOT_LAST);
    if (error) throw dbFailure(error, "use the released package"); // GR004, GR014
    return { ok: true, data: result };
  });
}

const approveSchema = z.object({
  versionId: recordId(),
  note: blankText(1000).refine((note) => note === null || note.length >= 10, "Use at least 10 characters").nullish(),
});

// Approves the version inside the agency, checking its file first when it is still being checked (ruling T4-b). GR004: owners and admins
// only; GR503: the check's record failed, try again; FILE_NOT_CHECKED: upload the final file again; GR504: superseded; GR516: the checklist is
// not complete and there is no note; GR513: the latest eligibility decision is INELIGIBLE; GR014: archived.
export async function approveVersionInside(input: { versionId: number; note?: string }): Promise<ActionResult<{ versionId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    await fingerprinted(supabase, data.versionId);
    const { error } = await supabase.rpc("grant_version_internal_approve", {
      p_version_id: data.versionId,
      p_note: (data.note ?? null) as string, // the generated type says string; null is no note (undefined would drop the argument)
    });
    refresh(); // the file may have been checked even when the approval is refused
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error?.code === "22023") throw fail(WITHDRAWN); // the schema checked the note's length
    if (error) throw dbFailure(error, "approve the version"); // CR020 reads as a sensitive number
    return { ok: true, data: { versionId: data.versionId } };
  });
}

const withdrawSchema = z.object({
  versionId: recordId(),
  note: requiredText("Say why this version is withdrawn", 1000).min(10, "Use at least 10 characters"),
});

// Withdraws the version with the reason. GR504: superseded; GR014: archived; from submitted on, versions are history (fix round 1, M2).
export async function withdrawVersion(input: { versionId: number; note: string }): Promise<ActionResult<{ versionId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(withdrawSchema, input);
    await reachable(supabase, "grant_application_versions", data.versionId, VERSION_NOT_FOUND);
    const { error } = await supabase.rpc("grant_version_withdraw", { p_version_id: data.versionId, p_note: data.note });
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error?.code === "22023") throw fail("This application was submitted or has ended, so its versions are history."); // the schema checked the note
    if (error) throw dbFailure(error, "withdraw the version");
    refresh();
    return { ok: true, data: { versionId: data.versionId } };
  });
}

const recordSchema = z.object({
  versionId: recordId(),
  decision: z.enum(["approved", "changes_requested"], { error: "Choose the client's decision" }),
  approverContactId: recordId("Choose the person who decided"),
  approverName: requiredText("Enter the approver's name as they gave it", 200),
  approverTitle: optionalText(200),
  authorityConfirmed: z.boolean({ error: "Say whether the approver can approve for the company" }),
  // an e-signature is recorded from its signing request (Task 8)
  method: z.enum(["signed_document", "email", "phone", "in_person"] satisfies Exclude<ApprovalMethod, "e_signature">[], {
    error: "Choose how the client decided",
  }),
  evidenceDocumentId: recordId("Choose the file").nullish(),
  clientDecidedAt: z.iso
    .datetime({ offset: true, error: "Enter when the client decided" })
    .refine((at) => Date.parse(at) <= Date.now(), "The client's decision cannot be in the future. Check the date, time and zone"), // fix M1
  clientDecidedTz: timeZone,
  note: blankText(1000).refine((note) => note === null || note.length >= 10, "Use at least 10 characters").nullish(),
});

// Records the client's written decision on a version (spec §5.5, §9.8). Approved: the application is ready to submit and the lead is told;
// changes requested: the stage stays and the lead gets a task. GR507: the approver is not a contact at the customer's company; GR515: a
// phone call or meeting never counts as approval; GR514: the approver did not confirm their authority; GR506: no file attached, or one that
// is not the client's approval of this version (ruling T7-a); GR504: a newer version; GR518: not approved inside the agency (ruling PF-3);
// GR513: INELIGIBLE; GR014: archived; CR020: a sensitive number. A decision dated before the version was registered is about another file; a released
// package is in front of the client from its release, so its moment is the release (fix round 1, I4). Both are cut to the minute the form can say.
const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000) * 60_000;
export async function recordClientApproval(input: z.input<typeof recordSchema>): Promise<ActionResult<{ approvalId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(recordSchema, input);
    const { data: version, error: readError } = await supabase
      .from("grant_application_versions")
      .select("client_id, created_at, grant_exports(consumed_at)")
      .eq("id", data.versionId)
      .maybeSingle();
    if (readError) throw dbFailure(readError, "read the version");
    if (!version) throw fail(VERSION_NOT_FOUND);
    await requireModule(version.client_id, "grant_desk");
    // ruling T7-a (c): the database refuses it too (22023); said here on the field
    const released = one(version.grant_exports)?.consumed_at ?? null;
    if (Date.parse(data.clientDecidedAt) < minute(released ?? version.created_at)) {
      if (!released) throw invalid({ clientDecidedAt: "The client decided before this version was uploaded. Enter the date of their decision on this version" });
      const { data: client, error: clientError } = await supabase.from("clients").select("timezone").eq("id", version.client_id).maybeSingle();
      if (clientError) throw dbFailure(clientError, "read the client");
      const when = formatDateTime(released, client?.timezone ?? "America/New_York");
      throw invalid({ clientDecidedAt: `The client decided before this package was released (${when}). Enter the date of their decision on this version` });
    }
    const { data: approvalId, error } = await supabase.rpc("grant_client_approval_record", {
      p: {
        version_id: data.versionId,
        decision: data.decision,
        approver_contact_id: data.approverContactId,
        approver_name: data.approverName,
        approver_title: data.approverTitle ?? null,
        authority_confirmed: data.authorityConfirmed,
        method: data.method,
        evidence_document_id: data.evidenceDocumentId ?? null,
        client_decided_at: data.clientDecidedAt,
        client_decided_tz: data.clientDecidedTz,
        note: data.note ?? null,
      },
    });
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error?.code === "23503") throw invalid({ evidenceDocumentId: "Choose one of this customer's grant documents" }); // R1
    if (error?.code === "55000") throw invalid({ evidenceDocumentId: "This file is not stored: its upload did not finish, or it was removed. Upload it again, then attach it." });
    if (error?.code === "P0002") throw fail(NO_PRIMARY_CONTACT);
    if (error?.code === "GR506") {
      throw invalid({
        evidenceDocumentId: "Attach the client's written approval of this version: the signed form, or their email saved as a PDF. An application file or another version's approval does not count",
      });
    }
    // the schema checked the input: what is left is the version withdrawn or the application not at client review
    if (error?.code === "22023") throw fail(NOT_AT_REVIEW);
    if (error) throw dbFailure(error, "record the client's decision");
    refresh();
    return { ok: true, data: { approvalId } };
  });
}

// ---------------------------------------------------------------- the CRM's e-signature (Task 8)

// Spec §8: signing requests are client-wide, so the title names no grant or company (the statement inside does).
const APPROVAL_TITLE = "Grant application approval";
const NO_PAGES = // a client package is several files and names no page count (bridge B4)
  "The approval names how many pages the file has, and this file's pages have not been counted yet. Have its text read on the customer's Documents tab first, or record the client's signed form or saved email instead.";
const NOT_THIS_REQUEST = "Choose the signing request sent for this version's approval.";
const NOT_TIED =
  "The request for e-signature was sent, but it could not be tied to this version, so its signature cannot be recorded. Send this version's approval for e-signature again.";

const signatureSchema = z.object({
  versionId: recordId(),
  approverContactId: recordId("Choose the person who approves"),
  expiresDays: z.int("Use 1 to 60 days").min(1, "Use 1 to 60 days").max(60, "Use 1 to 60 days"),
});

// Sends the approval statement of a version approved inside the agency (approval.ts, every placeholder filled) to the approver for
// e-signature (spec §5.5): a written document titled APPROVAL_TITLE through the signing system's own send, unchanged (sendForSignature: the
// vault's path, signing_create, the email through the send gate and its demo checks, the signing system's reminders). Refused before anything
// is sent: GR504 superseded, or (fix round 1, S M-3) older than a released package that is no version yet, WITHDRAWN, GR518 not approved inside the
// agency, NOT_AT_REVIEW, GR513 INELIGIBLE, GR507 an approver who is not a contact at the customer's company, NO_PAGES when the file's pages are not
// counted. The signing system's own refusals (no email account, a
// contact with no email address, the funding copy rules) come back in its words. Once sent, the request is tied to the version
// (grant_approval_request_link); if that fails the request can never be recorded, and NOT_TIED says to send again (fails safe).
export async function sendApprovalForSignature(input: { versionId: number; approverContactId: number; expiresDays: number }): Promise<ActionResult<{ signingRequestId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(signatureSchema, input);
    const { data: version, error } = await supabase
      .from("grant_application_versions")
      .select("client_id, workspace_id, application_id, version_no, status, source, fingerprint, file_name, grant_document_id, created_at, grant_exports(content_hash)")
      .eq("id", data.versionId)
      .maybeSingle();
    if (error) throw dbFailure(error, "read the version");
    if (!version) throw fail(VERSION_NOT_FOUND);
    await requireModule(version.client_id, "grant_desk");
    if (version.status === "superseded") throw fail(CODE_MESSAGES.GR504!);
    if (version.status === "withdrawn") throw fail(WITHDRAWN);
    const fingerprint = clientFingerprint(version);
    if (version.status !== "internal_approved" || !fingerprint) throw fail(CODE_MESSAGES.GR518!);
    // S M-3: a package released since, whose registration failed, is the file in front of the client (grant_client_approval_release refuses the record)
    const { data: newest, error: newestError } = await newestRelease(supabase, { id: version.application_id, workspace_id: version.workspace_id });
    if (newestError) throw dbFailure(newestError, "read the released package");
    if (newest?.consumed_at && Date.parse(newest.consumed_at) > Date.parse(version.created_at)) {
      const { data: held, error: heldError } = await supabase.from("grant_application_versions").select("id").eq("workspace_id", version.workspace_id)
        .eq("export_ref", newest.id).maybeSingle();
      if (heldError) throw dbFailure(heldError, "read the version");
      if (!held) throw fail(CODE_MESSAGES.GR504!);
    }

    const [app, workspace, contact, file, client] = await Promise.all([
      supabase.from("grant_applications").select("stage, eligibility_decision, opportunity_id").eq("id", version.application_id).maybeSingle(),
      supabase.from("grant_workspaces").select("company_id").eq("id", version.workspace_id).maybeSingle(),
      supabase.from("contacts").select("company_id").eq("id", data.approverContactId).eq("client_id", version.client_id).maybeSingle(),
      supabase.from("grant_documents").select("pages").eq("workspace_id", version.workspace_id).eq("vault_document_id", version.grant_document_id).maybeSingle(),
      supabase.from("clients").select("agency_id").eq("id", version.client_id).maybeSingle(),
    ]);
    for (const read of [app, workspace, contact, file, client]) if (read.error) throw dbFailure(read.error, "read the application");
    if (!app.data || !workspace.data || !client.data) throw fail(VERSION_NOT_FOUND);
    if (app.data.stage !== "client_review") throw fail(NOT_AT_REVIEW);
    if (app.data.eligibility_decision === "ineligible") throw fail(CODE_MESSAGES.GR513!);
    if (!contact.data || contact.data.company_id !== workspace.data.company_id) throw fail(CODE_MESSAGES.GR507!);
    const pages = version.source === "platform_export" ? null : (file.data?.pages ?? 0);
    if (pages === 0) throw fail(NO_PAGES);

    const [grant, company, agency] = await Promise.all([
      supabase.from("grant_opportunities").select("title, funder_name").eq("id", app.data.opportunity_id).maybeSingle(),
      supabase.from("companies").select("name").eq("id", workspace.data.company_id).eq("client_id", version.client_id).maybeSingle(),
      supabase.from("agencies").select("name").eq("id", client.data.agency_id).maybeSingle(),
    ]);
    for (const read of [grant, company, agency]) if (read.error) throw dbFailure(read.error, "read the application");
    if (!grant.data || !company.data || !agency.data) throw fail(VERSION_NOT_FOUND);

    const sent = await sendForSignature({
      client_id: version.client_id,
      contact_id: data.approverContactId,
      opportunity_id: null,
      title: APPROVAL_TITLE,
      source: "text",
      body: approvalStatement({
        versionNo: version.version_no,
        funder: grant.data.funder_name?.trim() || "the funder",
        grantTitle: grant.data.title,
        fileName: version.file_name,
        pages,
        fingerprint,
        company: company.data.name,
        agencyName: agency.data.name,
      }),
      expires_in_days: data.expiresDays,
      remind_every_days: 3, // the signing system's default [A]
      not_excluded: true, // an approval of a grant application is not a document the e-sign exclusions name
    });
    if (!sent.ok) return sent;
    refresh(); // the request exists from here, tied to the version or not
    // fix round 1 (I1, ruling T8-a): the request is tied to the version it was sent for; only a tied request can be recorded
    const { error: linkError } = await supabase.rpc("grant_approval_request_link", { p_version_id: data.versionId, p_request_id: sent.data.request_id });
    if (linkError) {
      console.error("grant approval: could not tie the signing request to its version", { versionId: data.versionId, requestId: sent.data.request_id, code: linkError.code });
      throw fail(NOT_TIED);
    }
    return { ok: true, data: { signingRequestId: sent.data.request_id } };
  });
}

const signedSchema = z.object({ versionId: recordId(), signingRequestId: recordId("Choose the signing request") });

// Records the client's approval of a version from its signed request (spec §5.5, §9.8). The approver is the request's contact, and the
// statement they signed says they are authorized to approve it. The database decides every rule and records the name signed with and the
// time it was signed: NOT_THIS_REQUEST for a request of another client account (23503); GR507 for one not sent to a contact at the
// customer's company; GR506 for one not signed yet or not sent for this version (fix round 1, I1); otherwise as recordClientApproval.
// The time shows in the client's zone (F2).
export async function recordSignedApproval(input: { versionId: number; signingRequestId: number }): Promise<ActionResult<{ approvalId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(signedSchema, input);
    const { data: version, error: readError } = await supabase.from("grant_application_versions").select("client_id").eq("id", data.versionId).maybeSingle();
    if (readError) throw dbFailure(readError, "read the version");
    if (!version) throw fail(VERSION_NOT_FOUND);
    await requireModule(version.client_id, "grant_desk");
    const [request, client] = await Promise.all([
      supabase.from("signing_requests").select("contact_id").eq("id", data.signingRequestId).eq("client_id", version.client_id).maybeSingle(),
      supabase.from("clients").select("timezone").eq("id", version.client_id).maybeSingle(),
    ]);
    for (const read of [request, client]) if (read.error) throw dbFailure(read.error, "read the signing request");
    const { data: approvalId, error } = await supabase.rpc("grant_client_approval_record", {
      p: {
        version_id: data.versionId,
        decision: "approved",
        approver_contact_id: request.data?.contact_id ?? null, // none for a request of another client account: the database says 23503
        authority_confirmed: true,
        method: "e_signature",
        signing_request_id: data.signingRequestId,
        client_decided_tz: client.data?.timezone ?? "America/New_York",
      },
    });
    if (error?.code === "42501") throw fail(VERSION_NOT_FOUND);
    if (error?.code === "23503") throw invalid({ signingRequestId: NOT_THIS_REQUEST });
    if (error?.code === "22023") throw fail(NOT_AT_REVIEW);
    if (error) throw dbFailure(error, "record the client's approval"); // GR504, GR506, GR507, GR513, GR518, GR014 in their words
    refresh();
    return { ok: true, data: { approvalId } };
  });
}

const revokeSchema = z.object({
  approvalId: recordId(),
  note: requiredText("Say why the approval is revoked", 1000).min(10, "Use at least 10 characters"),
});

// Revokes a client approval with the reason: a new revoked row, and an application ready to submit goes back to client review. Revoking it
// again changes nothing. GR014: archived; CR020: a sensitive number.
export async function revokeClientApproval(input: { approvalId: number; note: string }): Promise<ActionResult<{ revocationId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(revokeSchema, input);
    await reachable(supabase, "grant_client_approvals", data.approvalId, APPROVAL_NOT_FOUND);
    const { data: revocationId, error } = await supabase.rpc("grant_client_approval_revoke", { p_approval_id: data.approvalId, p_note: data.note });
    if (error?.code === "42501") throw fail(APPROVAL_NOT_FOUND);
    if (error?.code === "22023") throw fail("Only an approval is revoked, and only before the application is submitted."); // the schema checked the note
    if (error) throw dbFailure(error, "revoke the approval");
    refresh();
    return { ok: true, data: { revocationId } };
  });
}
