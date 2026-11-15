import { DbError } from "@/lib/automation/errors";
import { fromAnotherSite } from "@/lib/fetch-site";
import { openSealed, sha256Hex } from "@/lib/signing/store";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { VaultCryptoError } from "@/lib/vault/crypto";

export const maxDuration = 60; // reading and unsealing up to 10 MB, as the signer link's copy

// The signed copy for staff (engine Task 84b, Ruling EN149): GET /clients/<client>/documents/<request>/signed, behind the proxy's session and
// MFA check. The request is read with the member's own session (row-level security), so a client they do not reach, or a request not signed
// yet, is 404. Then vault_open, also with their session, decides and logs the open first: owners, admins and staff with the vault grant,
// with an authenticator code in this sign-in (C490; else 401, and the page asks for one), for the reason "review". Only then is the sealed
// file read from Storage with the service role, unsealed and hashed again: a copy that no longer matches the hash stored at signing is
// refused in words (409), recorded on the signer and audited (signing.tamper_detected). Logs hold codes and ids only.
const ID = /^[1-9][0-9]{0,17}$/;
const words = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
const REFUSED: Record<string, [number, string]> = {
  NO_ACCESS: [403, "Ask an owner for the signed copy."],
  STEP_UP: [401, "Enter a code from your authenticator app to open the signed copy."],
  DISPOSED: [410, "This file was disposed of under the retention schedule."],
  PENDING: [409, "This file has not finished saving."],
  TOO_MANY: [429, "Too many opens were refused this hour. Try again later."], // QF-3 SA3
  MALWARE: [403, "This file did not pass the malware check, so it cannot be opened."], // fix wave B (carry, Task 11): vault_open's malware refusal
};
type Opened = { ok: false; code: string } | { ok: true; storage_path: string; wrapped_key: string; kek_version: string };

export async function GET(fetched: Request, { params }: RouteContext<"/clients/[clientId]/documents/[requestId]/signed">) {
  const refused = fromAnotherSite(fetched);
  if (refused) return refused;
  const { clientId: client, requestId: request } = await params;
  if (!ID.test(client) || !ID.test(request)) return notFound();
  const clientId = Number(client);
  const requestId = Number(request);
  try {
    const supabase = await createServerSupabase();
    const { data: row, error } = await supabase
      .from("signing_requests")
      .select("signed_document_id, signed_sha256, signing_signers(id)")
      .eq("id", requestId)
      .eq("client_id", clientId)
      .maybeSingle();
    if (error) throw new DbError("read the request", error.code);
    if (!row?.signed_document_id || !row.signed_sha256) return notFound();
    const docId = row.signed_document_id;

    const { data: result, error: openError } = await supabase.rpc("vault_open", { p_kind: "document", p_id: docId, p_reason: "review", p_reason_text: "" });
    if (openError) throw new DbError("open the signed copy", openError.code);
    const opened = result as Opened;
    if (!opened.ok) {
      const [status, text] = REFUSED[opened.code] ?? REFUSED.NO_ACCESS!;
      return words(status, text);
    }

    const admin = createAdminSupabase();
    let bytes: Uint8Array | null = null;
    try {
      bytes = await openSealed(admin, opened, docId);
    } catch (failure) {
      if (!(failure instanceof VaultCryptoError)) throw failure; // a sealed file that no longer opens has changed too
    }
    if (!bytes || sha256Hex(bytes) !== row.signed_sha256.replace(/^\\x/, "")) {
      const signerId = row.signing_signers[0]?.id;
      if (signerId) {
        const actor = (await supabase.auth.getClaims()).data?.claims.sub ?? null; // who found it, for the audit row (fix round 1, M5)
        const { error: noteError } = await scopedDb(admin, clientId).rpc("signing_event_note", {
          p_signer_id: signerId,
          p_token_hash: null as unknown as string, // a member's note: no signer link (Task 87 fix round 1)
          p_kind: "tamper_detected",
          p_ip: null as unknown as string,
          p_user_agent: null as unknown as string,
          p_dest: null as unknown as string,
          p_actor: actor as string,
        });
        if (noteError) throw new DbError("record the failed check", noteError.code);
      }
      return words(409, "This file has changed since it was signed.");
    }
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="signed-${requestId}.pdf"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (failure) {
    console.error("signed copy not opened", { code: failureCode(failure), clientId, requestId });
    return words(502, "The signed copy could not be opened. Try again in a minute.");
  }
}
