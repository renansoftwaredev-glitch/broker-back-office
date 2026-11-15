import { DbError } from "@/lib/automation/errors";
import { fromAnotherSite } from "@/lib/fetch-site";
import { openSealed, sha256Hex } from "@/lib/signing/store";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { failureCode } from "@/lib/sync/worker";
import { VaultCryptoError } from "@/lib/vault/crypto";

export const maxDuration = 60; // reading and unsealing up to 10 MB, as the signed copy

// A template's PDF for the field editor (engine Task 85b, I25): GET /clients/<client>/documents/templates/<template>/pdf, behind the proxy's
// session and MFA check; "new" with ?document=<id> is a contract chosen for a template not saved yet (or a saved one's new document). Owners
// and admins only (client_powers, with the member's own session). vault_open, also with their session, checks the vault power and an MFA
// code in this sign-in (C490; else 401: the page asks for one) and logs the open for the reason "review"; only then is the sealed
// file read from Storage with the service role and unsealed. A saved template's file is hashed again against the hash kept when it was
// saved: one that changed is refused in words (409). The browser draws its pages (pdf.js, canvas only); the server never renders it (I24).
// Logs hold codes and ids only.
const ID = /^[1-9][0-9]{0,17}$/;
const words = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
const REFUSED: Record<string, [number, string]> = {
  NO_ACCESS: [403, "Only owners and admins can open a template's document."],
  STEP_UP: [401, "Enter a code from your authenticator app to open the document."],
  DISPOSED: [410, "This file was disposed of under the retention schedule."],
  PENDING: [409, "This file has not finished saving."],
  TOO_MANY: [429, "Too many opens were refused this hour. Try again later."], // QF-3 SA3
  MALWARE: [403, "This file did not pass the malware check, so it cannot be opened."], // fix wave B (carry, Task 11): vault_open's malware refusal
};
type Opened = { ok: false; code: string } | { ok: true; storage_path: string; wrapped_key: string; kek_version: string };

export async function GET(request: Request, { params }: RouteContext<"/clients/[clientId]/documents/templates/[templateId]/pdf">) {
  const refused = fromAnotherSite(request);
  if (refused) return refused;
  const { clientId: client, templateId: template } = await params;
  const asked = new URL(request.url).searchParams.get("document");
  if (!ID.test(client) || !(ID.test(template) || template === "new") || (asked !== null && !ID.test(asked)) || (template === "new" && asked === null)) return notFound();
  const clientId = Number(client);
  try {
    const supabase = await createServerSupabase();
    const { data: powers, error: powersError } = await supabase.rpc("client_powers", { p_client_id: clientId });
    if (powersError) throw new DbError("check your role", powersError.code);
    if (!powers?.[0]?.admin) return words(403, REFUSED.NO_ACCESS![1]);

    let docId = asked === null ? null : Number(asked);
    let expected: string | null = null;
    if (template !== "new") {
      const { data: row, error } = await supabase.from("signing_templates").select("document_id, original_sha256").eq("id", Number(template)).eq("client_id", clientId).maybeSingle();
      if (error) throw new DbError("read the template", error.code);
      if (!row) return notFound();
      if (docId === null || docId === row.document_id) {
        docId = row.document_id;
        expected = row.original_sha256.replace(/^\\x/, "");
      }
    }
    // only a stored contract PDF of this client (vault_open checks the client; the class and type are checked here)
    const { data: doc, error: docError } = await supabase.from("vault_documents").select("id").eq("id", docId!).eq("client_id", clientId).eq("class", "contract").eq("mime", "application/pdf").maybeSingle();
    if (docError) throw new DbError("read the document", docError.code);
    if (!doc) return notFound();

    const { data: result, error: openError } = await supabase.rpc("vault_open", { p_kind: "document", p_id: doc.id, p_reason: "review", p_reason_text: "" });
    if (openError) throw new DbError("open the document", openError.code);
    const opened = result as Opened;
    if (!opened.ok) {
      const [status, text] = REFUSED[opened.code] ?? REFUSED.NO_ACCESS!;
      return words(status, text);
    }
    let bytes: Uint8Array | null = null;
    try {
      bytes = await openSealed(createAdminSupabase(), opened, doc.id);
    } catch (failure) {
      if (!(failure instanceof VaultCryptoError)) throw failure; // a sealed file that no longer opens has changed too
    }
    if (!bytes || (expected !== null && sha256Hex(bytes) !== expected)) return words(409, "This file has changed since the template was saved. Choose the document again.");
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="template.pdf"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (failure) {
    console.error("template document not opened", { code: failureCode(failure), clientId });
    return words(502, "The document could not be opened. Try again in a minute.");
  }
}
