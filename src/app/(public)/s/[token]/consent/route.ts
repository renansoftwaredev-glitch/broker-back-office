import { createAdminSupabase } from "@/lib/supabase/admin";
import { DISCLOSURE_VERSION, disclosureSha256, disclosureText } from "@/lib/signing/disclosure";
import { caller, signerAnswer, signerCode, signingRoute } from "@/lib/signing/link";
import { businessEmail } from "@/lib/signing/mail";
import { bytea } from "@/lib/signing/store";
import { linkNotFound, smallBody } from "@/lib/vault/link";

// The consent box on its own (consent=on): agreement to electronic records for this document, with the disclosure's version and hash. The
// sign route also takes it in its one post, so this step is optional for the page.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/consent">) {
  if (!smallBody(request)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "record a consent", async (link, db) => {
    if (link.mode !== "open") return signerAnswer(request, token, { error: "SG005" }, 409);
    const form = await request.formData().catch(() => null);
    if (form?.get("consent") !== "on") return signerAnswer(request, token, { error: "SG003" }, 400);
    const { ip, userAgent } = caller(request);
    const { replyTo } = await businessEmail(db);
    const { error } = await db.rpc("signing_consent", {
      p_signer_id: link.signerId,
      p_token_hash: link.hash,
      p_disclosure_version: DISCLOSURE_VERSION,
      p_disclosure_sha256: bytea(disclosureSha256(disclosureText({ name: link.business, replyTo }))),
      p_ip: ip as string,
      p_user_agent: userAgent as string,
    });
    if (error) return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, 409);
    return signerAnswer(request, token, { done: "consented" });
  });
}
