import { cookieFrom, csrfMatches, isProgramCode, partnerPath, sameOrigin, SESSION_COOKIE } from "@/lib/partners/auth";
import { partnerDocuments, portalTry } from "@/lib/partners/documents-portal";
import { appOrigin, forbidden, seeOther, signInPath } from "@/lib/partners/portal";
import { issueSigningLink, signingLinkPath } from "@/lib/signing/link";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { smallBody } from "@/lib/vault/link";

const DAY = 86_400_000;

// "Sign the agreement" / "Sign the W-9" on the partner's Documents page (Task 94c; spec §10.3). The Origin check and the session's CSRF
// token; then, only when it is the partner's turn on their own document (partner_documents_read: the session's own partner), the server
// issues a fresh signer link (the emailed one stops working, EN152) and opens it. The W-9 waits for the taxpayer ID. Nothing is logged but a
// code; the link's token goes only into the Location header, as an emailed link would.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/documents/[kind]/sign">) {
  const { code, kind } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code) || (kind !== "agreement" && kind !== "w9")) return new Response("Not found", { status: 404 });
  const token = cookieFrom(request, SESSION_COOKIE) ?? "";
  const form = smallBody(request, 4096) ? await request.formData().catch(() => null) : null;
  if (!csrfMatches(token, form?.get("csrf"))) return forbidden();
  // Task 92 C43: each post issues a new link, so a session gets 10 in 15 minutes (with the taxpayer ID's)
  if ((await portalTry(code, token)) === false) return seeOther(partnerPath(code, "/documents?error=busy"));
  const docs = await partnerDocuments(code, token);
  if (!docs) return seeOther(signInPath(code));
  const doc = docs[kind];
  if (!doc || doc.state !== "to_sign" || !doc.signer_id || !doc.expires_at || (kind === "w9" && docs.tin === null)) {
    return seeOther(partnerPath(code, "/documents?error=closed"));
  }
  // the link keeps its end date; one with less than a day left gets a day (signing_issue_token's shortest)
  const expiresAt = new Date(Math.max(new Date(doc.expires_at).getTime(), Date.now() + DAY + 60_000)).toISOString();
  try {
    const db = scopedDb(createAdminSupabase(), docs.client_id);
    // Task 87 fix round 1: the link is issued for the address the signer row has now
    const { data: signer, error } = await db.select("signing_signers", "email").eq("id", doc.signer_id).maybeSingle();
    if (error || !signer) throw Object.assign(new Error("Could not read the signer"), { code: error?.code ?? "NOT_FOUND" });
    const link = await issueSigningLink(db, doc.signer_id, expiresAt, (signer as { email: string }).email);
    return seeOther(signingLinkPath(link));
  } catch (caught) {
    console.error("partner portal: a signing link was not issued", { code: (caught as { code?: unknown }).code });
    return seeOther(partnerPath(code, "/documents?error=retry"));
  }
}
