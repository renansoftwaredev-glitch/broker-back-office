import { LINK_COPY } from "@/lib/funding/link-copy";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply, linkRoute } from "@/lib/vault/link";
import { objectExists } from "@/lib/vault/server";

// Finishes an upload this link began for one of its open requests, once the sealed file is in Storage: the document is then stored and
// the request received (link_document_complete, bound to the token's hash). A file that has not arrived is answered in the page's words.
export async function POST(_request: Request, { params }: RouteContext<"/d/[token]/files/[documentId]">) {
  const { token, documentId } = await params;
  return linkRoute(createAdminSupabase(), token, "finish an upload", async (link, db) => {
    const id = /^[1-9][0-9]{0,15}$/.test(documentId) ? Number(documentId) : 0;
    if (!Number.isSafeInteger(id) || id < 1) return linkNotFound();
    const { data, error } = await db
      .select("document_requests", "vault_documents!inner(storage_path)")
      .eq("link_id", link.linkId)
      .eq("vault_document_id", id)
      .in("status", ["needed", "replace"])
      .maybeSingle();
    if (error) throw Object.assign(new Error("Could not read an upload"), { code: error.code });
    const path = (data as { vault_documents: { storage_path: string } } | null)?.vault_documents.storage_path;
    if (!path) return linkNotFound();
    if (!(await objectExists(link.clientId, path))) return linkReply({ error: LINK_COPY.uploadFailed }, 400);
    const { error: completeError } = await db.rpc("link_document_complete", { p_token_hash: tokenHash(token), p_document_id: id });
    return completeError ? linkNotFound() : linkReply({ ok: true });
  });
}
