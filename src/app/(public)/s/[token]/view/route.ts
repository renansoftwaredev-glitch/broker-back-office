import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, signerAnswer, signerCode, signingRoute } from "@/lib/signing/link";
import { linkNotFound, smallBody } from "@/lib/vault/link";

// The signer page's script reports that the page was seen (the first view: event, timeline, document.viewed). POST only, so a link scanner
// that GETs the page records nothing (I2).
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/view">) {
  if (!smallBody(request)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "record a view", async (link, db) => {
    if (link.mode !== "open") return signerAnswer(request, token, { error: "SG005" }, 409);
    const { ip, userAgent } = caller(request);
    const { error } = await db.rpc("signing_viewed", { p_signer_id: link.signerId, p_token_hash: link.hash, p_ip: ip as string, p_user_agent: userAgent as string });
    if (error) return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, 409);
    return signerAnswer(request, token, { done: "viewed" });
  }, { request });
}
