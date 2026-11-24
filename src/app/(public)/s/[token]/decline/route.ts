import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, endPage, signerAnswer, signerCode, signingRoute } from "@/lib/signing/link";
import { tellStopped } from "@/lib/signing/mail";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

const MAX_BODY = 4096; // [A]: a reason of 500 characters, form-encoded
const MAX_REASON = 500;
const CONTROL = /(?![\t\n\r])\p{Cc}/u; // a reason keeps its line breaks

// "Decline to sign" (Task 85a), by the signer whose turn it is, with an optional reason (500 characters at most, masked in the database).
// The request stops for everyone and every link dies, so a form post gets its own short page (the signer page would be gone, as for a
// paper request) and a script JSON. The sender is told in the app, the other signers who had a link by email; document.declined fires.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/decline">) {
  if (!smallBody(request, MAX_BODY)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "record a decline", async (link, db) => {
    const json = request.headers.get("accept")?.includes("application/json");
    if (link.mode !== "open") return signerAnswer(request, token, { error: "SG005" }, 409);
    const form = await request.formData().catch(() => null);
    if (!form) return signerAnswer(request, token, { error: "RETRY" }, 400);
    const reason = String(form.get("reason") ?? "").trim();
    if (reason.length > MAX_REASON || CONTROL.test(reason)) return signerAnswer(request, token, { error: "REASON" }, 400);
    const { ip, userAgent } = caller(request);
    const { error } = await db.rpc("signing_decline", { p_signer_id: link.signerId, p_token_hash: link.hash, p_reason: reason || (null as unknown as string), p_ip: ip as string, p_user_agent: userAgent as string });
    if (error) return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, 409);
    try {
      await tellStopped(db, link.requestId, { id: link.clientId, name: link.business }, "declined", link.signerId);
    } catch (caught) {
      console.error("signing link: the cancelled emails failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
    if (json) return linkReply({ done: "declined" });
    return endPage("You declined to sign", `${link.business} has been told. Nobody else will be asked to sign "${link.title}", and this link no longer works.`);
  }, { request });
}
