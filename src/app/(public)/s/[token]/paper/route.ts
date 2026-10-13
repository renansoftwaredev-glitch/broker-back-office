import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, signerCode, signingRoute } from "@/lib/signing/link";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// "Ask for paper instead": the link stops working, so the answer is its own short page (the signer page would be gone), or JSON for a
// script. The sender is told in the app.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/paper">) {
  if (!smallBody(request)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "record a paper request", async (link, db) => {
    const json = request.headers.get("accept")?.includes("application/json");
    if (link.mode !== "open") return linkReply({ error: "SG005" }, 409);
    const { ip, userAgent } = caller(request);
    const { error } = await db.rpc("signing_paper_requested", { p_signer_id: link.signerId, p_ip: ip as string, p_user_agent: userAgent as string });
    if (error) return linkReply({ error: signerCode(error) ?? "RETRY" }, 409);
    if (json) return linkReply({ done: "paper" });
    const business = escape(link.business);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Paper copy requested</title><style>body{font:16px/1.5 system-ui,sans-serif;color:#111;background:#fff;margin:0}main{max-width:72ch;margin:0 auto;padding:64px 16px}h1{font-size:1.5rem}</style></head><body><main><h1>Paper copy requested</h1><p role="status">Thank you. ${business} will send you the document on paper. This link no longer works.</p></main></body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  });
}
