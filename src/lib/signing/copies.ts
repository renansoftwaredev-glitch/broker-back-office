import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";

// A copy-only recipient's link (Task ES-2a, item 10): the same /s/<token> address as a signer's, so the stored email masks it as every
// signing link, but its own token (signing_copies.token_hash, only the SHA-256 stored), set when their email went. Only the signer page and
// its document route look it up, and only to serve the sealed signed copy for 90 days [A]: every signing step (consent, sign, decline,
// paper, hand-off, the fit check, the view) resolves signers alone, so a copy recipient never reaches one.

export type CopyLink = {
  copyId: number;
  clientId: number;
  requestId: number;
  business: string;
  timeZone: string;
  title: string;
  name: string | null;
  signedDocumentId: number;
  signedSha256: string; // hex
  signedAt: string;
};

type Row = {
  id: number;
  name: string | null;
  signing_requests: { id: number; client_id: number; title: string; signed_document_id: number; signed_sha256: string; signed_at: string; clients: { name: string; timezone: string } };
};

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

/**
 * The live copy link with this token: of a signed request, not expired, of a client not in Deleted; else null (the same 404 for every case,
 * as a signer's). A malformed token is never hashed or looked up. A database failure throws.
 */
export async function resolveCopyLink(admin: SupabaseClient<Database>, token: string): Promise<CopyLink | null> {
  if (!isLinkToken(token)) return null;
  const { data, error } = await admin
    .from("signing_copies")
    .select("id, name, signing_requests!inner(id, client_id, title, status, signed_document_id, signed_sha256, signed_at, clients!inner(name, timezone))")
    .eq("token_hash", tokenHash(token))
    .gt("expires_at", new Date().toISOString())
    .eq("signing_requests.status", "signed")
    .is("signing_requests.clients.deleted_at", null)
    .maybeSingle();
  if (error) throw failure("read a copy link", error.code);
  if (!data) return null;
  const row = data as unknown as Row;
  const r = row.signing_requests;
  return {
    copyId: row.id,
    clientId: r.client_id,
    requestId: r.id,
    business: r.clients.name,
    timeZone: r.clients.timezone,
    title: r.title,
    name: row.name,
    signedDocumentId: r.signed_document_id,
    signedSha256: r.signed_sha256.replace(/^\\x/, ""),
    signedAt: r.signed_at,
  };
}
