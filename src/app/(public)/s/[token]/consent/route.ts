import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, signerAnswer, signingRoute } from "@/lib/signing/link";
import { consentStep } from "@/lib/signing/steps";
import { linkNotFound, smallBody } from "@/lib/vault/link";

// The consent box on its own (consent=on): agreement to electronic records for this document, with the disclosure's version and hash
// (signing's consent step, src/lib/signing/steps.ts, Task F1-2d). The sign route also takes it in its one post, so this step is optional
// for the page.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/consent">) {
  if (!smallBody(request)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "record a consent", async (link, db) => {
    if (link.mode !== "open") return signerAnswer(request, token, { error: "SG005" }, 409);
    const form = await request.formData().catch(() => null);
    if (form?.get("consent") !== "on") return signerAnswer(request, token, { error: "SG003" }, 400);
    const refused = await consentStep(db, link, caller(request));
    if (refused) return signerAnswer(request, token, { error: refused }, 409);
    return signerAnswer(request, token, { done: "consented" });
  }, { request });
}
