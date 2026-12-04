import { LINK_COPY } from "@/lib/funding/link-copy";
import { cookieFrom, csrfMatches, isProgramCode, sameOrigin, SESSION_COOKIE } from "@/lib/partners/auth";
import { appOrigin, forbidden } from "@/lib/partners/portal";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply } from "@/lib/vault/link";
import { objectExists } from "@/lib/vault/server";

// Broker P1 Task 5 (spec 6.2): an agent's upload ends once the sealed file is in Storage: partner_upload_complete (their own pending upload
// only) stores it and marks its request received. A file that has not arrived is answered in words; anything else is Not found.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/files/[ref]/upload/[documentId]">) {
  const { code, documentId } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  const token = cookieFrom(request, SESSION_COOKIE) ?? "";
  if (!csrfMatches(token, request.headers.get("x-csrf"))) return forbidden();
  const id = /^[1-9][0-9]{0,15}$/.test(documentId) ? Number(documentId) : 0;
  if (!isProgramCode(code) || !Number.isSafeInteger(id) || id < 1) return linkNotFound();
  const db = createAdminSupabase();
  // final review, Important 1: the session's own pending upload only, before Storage is asked; anything else reads as missing
  const { data, error } = await db.rpc("partner_upload_path", { p_code: code, p_session_hash: tokenHash(token), p_document_id: id });
  if (error) throw Object.assign(new Error("Could not read an upload"), { code: error.code });
  const doc = data?.[0];
  if (!doc) return linkNotFound();
  if (!(await objectExists(doc.client_id, doc.storage_path))) return linkReply({ error: LINK_COPY.uploadFailed }, 400);
  const { error: completeError } = await db.rpc("partner_upload_complete", { p_code: code, p_session_hash: tokenHash(token), p_document_id: id });
  return completeError ? linkNotFound() : linkReply({ ok: true });
}
