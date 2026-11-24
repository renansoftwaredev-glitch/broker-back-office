import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, endPage, signerCode, signingRoute } from "@/lib/signing/link";
import { tellStopped } from "@/lib/signing/mail";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

// "Ask for paper instead": the request stops for everyone (Task 85a) and the link stops working, so the answer is its own short page (the
// signer page would be gone), or JSON for a script. The sender is told in the app; the other signers who had a link, by email.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/paper">) {
  if (!smallBody(request)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "record a paper request", async (link, db) => {
    const json = request.headers.get("accept")?.includes("application/json");
    if (link.mode !== "open") return linkReply({ error: "SG005" }, 409);
    const { ip, userAgent } = caller(request);
    const { error } = await db.rpc("signing_paper_requested", { p_signer_id: link.signerId, p_token_hash: link.hash, p_ip: ip as string, p_user_agent: userAgent as string });
    if (error) return linkReply({ error: signerCode(error) ?? "RETRY" }, 409);
    try {
      await tellStopped(db, link.requestId, { id: link.clientId, name: link.business }, "paper_requested", link.signerId);
    } catch (caught) {
      console.error("signing link: the cancelled emails failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
    if (json) return linkReply({ done: "paper" });
    return endPage("Paper copy requested", `Thank you. ${link.business} will send you the document on paper. This link no longer works.`);
  }, { request });
}
