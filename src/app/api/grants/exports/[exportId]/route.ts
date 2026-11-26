import { CODE_MESSAGES } from "@/lib/actions/common";
import { DbError } from "@/lib/automation/errors";
import { fromAnotherSite } from "@/lib/fetch-site";
import { loadExportRows, loadPacket } from "@/lib/grants/writer/data";
import { legalNameOf, type Manifest } from "@/lib/grants/writer/export/manifest";
import { buildExport, packageName } from "@/lib/grants/writer/export/package";
import { PACKAGE_CLASS } from "@/lib/grants/writer/export/store";
import { moduleOn } from "@/lib/plans/entitlements";
import { openSealed, sha256Hex } from "@/lib/signing/store";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { VaultCryptoError } from "@/lib/vault/crypto";

export const maxDuration = 60; // rebuilding a draft, or reading and unsealing a package of up to 25 MB

// An export's file (grant writer Phase 4 Task 22, spec §15.6; ruling T19-b): GET /api/grants/exports/<export>. The export is read with the
// member's own session (row-level security, aal2: owners and admins of the client, staff assigned to its workspace), so one they do not
// reach, a signed-out request (no SELECT for anon: 42501, fix round 1 I1), or a client without the grant desk, is a 404 with no audit row and
// no log line. An internal draft is rebuilt from its manifest with that session
// and must hash to the content_hash made at creation; a client package is never rebuilt: vault_open, with the same session, checks the
// reach, a fresh MFA and the reason and logs the open, then the sealed file is read from Storage with the service role, unsealed, and must
// hash to its content_hash. A mismatch, or rows that no longer read, is GR115 and nothing is sent; a stored package that fails its check
// is also recorded (grant_export.tamper_detected, through scopedDb, naming who found it; fix round 1 M2). The file goes out as an attachment
// under Task 21's ASCII name, or a released package under its version's (private.grant_package_name: ASCII too), never cached, after the download's audit row (grant_export_downloaded). Logs hold codes and ids only.
const ID = /^[1-9][0-9]{0,17}$/;
const TYPES: Readonly<Record<string, string>> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf", zip: "application/zip",
};
const words = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
const changed = () => words(409, CODE_MESSAGES.GR115!);
const REFUSED: Readonly<Record<string, [number, string]>> = {
  NO_ACCESS: [403, "Ask an owner or admin for the client package."],
  STEP_UP: [401, "Enter a code from your authenticator app to download the client package."],
  DISPOSED: [410, "This file was disposed of under the retention schedule."],
  PENDING: [409, "This file has not finished saving."],
  TOO_MANY: [429, "Too many opens were refused this hour. Try again later."],
  MALWARE: [403, "This file did not pass the malware check, so it cannot be opened."],
};
type Opened = { ok: false; code: string } | { ok: true; storage_path: string; wrapped_key: string; kek_version: string };

export async function GET(fetched: Request, { params }: RouteContext<"/api/grants/exports/[exportId]">) {
  const refused = fromAnotherSite(fetched);
  if (refused) return refused;
  const { exportId: raw } = await params;
  if (!ID.test(raw)) return notFound();
  const exportId = Number(raw);
  try {
    const supabase = await createServerSupabase();
    const { data: row, error } = await supabase.from("grant_exports").select("id, client_id, workspace_id, purpose, format, manifest, content_hash, grant_document_id")
      .eq("id", exportId).maybeSingle();
    if (error?.code === "42501") return notFound(); // signed out: anon has no SELECT on exports
    if (error) throw new DbError("read the export", error.code);
    if (!row || !(await moduleOn(row.client_id, "grant_desk"))) return notFound();
    const m = row.manifest as unknown as Manifest; // its shape was checked when it was recorded (grant_export_create)

    let bytes: Uint8Array | null = null;
    let fileName: string;
    if (row.purpose === "client_package") {
      if (row.grant_document_id === null) return changed(); // never stored: a new package is the way on
      const { data: doc, error: docError } = await supabase.from("grant_documents").select("vault_document_id").eq("id", row.grant_document_id).maybeSingle();
      if (docError) throw new DbError("read the stored package", docError.code);
      if (!doc) return changed();
      const { data: result, error: openError } = await supabase.rpc("vault_open", { p_kind: "document", p_id: doc.vault_document_id, p_reason: "review", p_reason_text: "" });
      if (openError) throw new DbError("open the stored package", openError.code);
      const opened = result as Opened;
      if (!opened.ok) {
        const [status, text] = REFUSED[opened.code] ?? REFUSED.NO_ACCESS!;
        return words(status, text);
      }
      const admin = createAdminSupabase();
      try {
        bytes = await openSealed(admin, opened, doc.vault_document_id, PACKAGE_CLASS);
      } catch (failure) {
        if (!(failure instanceof VaultCryptoError)) throw failure; // a sealed file that no longer opens has changed too
      }
      if (!bytes || sha256Hex(bytes) !== row.content_hash) {
        const actor = (await supabase.auth.getClaims()).data?.claims.sub ?? null; // who found it, for the audit row
        const { error: noteError } = await scopedDb(admin, row.client_id).rpc("grant_export_tamper_detected", { p_export_id: row.id, p_actor: actor as string });
        if (noteError) throw new DbError("record the failed check", noteError.code);
        return changed();
      }
      // Phase 5 bridge B4 (fix round 1, S M-4): a released package is the file of the version the client approves, under the name its approval says
      const { data: version, error: versionError } = await supabase.from("grant_application_versions").select("file_name").eq("export_ref", row.id).maybeSingle();
      if (versionError) throw new DbError("read the released version", versionError.code);
      const packet = version ? null : await loadPacket(supabase, m.inputId);
      // fix round 3 (m6): one that is no version is named as its version would be (packageName), never test data
      const legal = packet && legalNameOf(packet);
      const company = version || legal ? null : await workspaceCompany(supabase, row.workspace_id);
      fileName = version?.file_name ?? packageName(legal, company, await grantTitle(supabase, m.proposalId));
    } else {
      const { data: client, error: clientError } = await supabase.from("clients").select("timezone").eq("id", row.client_id).single();
      if (clientError) throw new DbError("read the client", clientError.code);
      const rows = await loadExportRows(supabase, m, client.timezone);
      const built = rows && (await buildExport(m, rows));
      if (!built?.ok || built.contentHash !== row.content_hash) return changed();
      bytes = built.bytes;
      fileName = built.fileName;
    }

    const { error: auditError } = await supabase.rpc("grant_export_downloaded", { p_export_id: row.id });
    if (auditError) throw new DbError("record the download", auditError.code);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": TYPES[row.format] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (failure) {
    console.error("export not sent", { code: failureCode(failure), exportId });
    return words(502, "The file could not be made. Try again in a minute.");
  }
}

// fix round 4 (review-fix3.md, the title check): the grant's title as its record states it now, as private.grant_version_add names the version, so the
// name before and after it is a version is one; through the member's own row-level security, which reached the export already
async function grantTitle(supabase: Awaited<ReturnType<typeof createServerSupabase>>, proposalId: number): Promise<string> {
  const { data: proposal, error } = await supabase.from("grant_proposals").select("application_id").eq("id", proposalId).maybeSingle();
  if (error) throw new DbError("read the proposal", error.code);
  if (!proposal) return "";
  const { data, error: grantError } = await supabase.from("grant_applications").select("grant_opportunities(title)").eq("id", proposal.application_id).maybeSingle();
  if (grantError) throw new DbError("read the grant", grantError.code);
  const grant = data?.grant_opportunities;
  return (Array.isArray(grant) ? grant[0]?.title : grant?.title) ?? "";
}

// fix round 3 (m6): the company of the export's workspace, read through the member's own row-level security, which reached the export already
async function workspaceCompany(supabase: Awaited<ReturnType<typeof createServerSupabase>>, workspaceId: number): Promise<string | null> {
  const { data, error } = await supabase.from("grant_workspaces").select("companies(name)").eq("id", workspaceId).maybeSingle();
  if (error) throw new DbError("read the customer", error.code);
  const company = data?.companies;
  return (Array.isArray(company) ? company[0]?.name : company?.name) ?? null;
}
