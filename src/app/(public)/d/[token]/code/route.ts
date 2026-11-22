import { appUrl } from "@/lib/app-url";
import { perMinute } from "@/lib/rate-limit";
import { demoCookie, sessionCookie, tryLinkCode } from "@/lib/signing/identity";
import { caller, IP_POSTS_PER_MINUTE, POSTS_PER_MINUTE } from "@/lib/signing/link";
import { sendLinkCode } from "@/lib/signing/mail";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply, linkRoute, smallBody } from "@/lib/vault/link";

// fix round 2 (N1): the signer link's post limits [A], per link (every token of it) and per address, counted once the token is accepted
const PER_LINK = perMinute(POSTS_PER_MINUTE);
const PER_ADDRESS = perMinute(IP_POSTS_PER_MINUTE);

// What a code email that did not go reads as on the page.
const NOT_SENT: Record<string, [string, number]> = { TOO_SOON: ["CODE_SOON", 429], TOO_MANY: ["CODE_MANY", 429], LOCKED: ["LOCKED", 403], DEMO_CLIENT: ["DEMO", 409] };

// ES-2a fix round 1 (item 1): the portal's code step before it signs a funding application or a fee agreement, a plain form post (no
// JavaScript needed), as the signer link's /s/<token>/code. action=send emails a new 6-digit code to the link's contact (one a minute, 5 a
// link; the page's GET never sends one, so a link scanner sends nothing); action=check tries the typed code. A pass sets this
// browser's cookie for the link's path, which the sign route hands the database (link_application_sign and link_fee_agreement_sign refuse
// without it). A form gets a 303 back to the page with code= (sent, passed) or code_error=, a script JSON. The body cap and the Origin check
// are the sign route's. Nothing here logs a code.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/code">) {
  if (!smallBody(request)) return linkNotFound();
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== "null" && origin !== new URL(appUrl("/")).origin) return linkNotFound();
  const { token } = await params;
  const answer = (outcome: { done: string } | { error: string }, status = 200) => {
    if (request.headers.get("accept")?.includes("application/json")) return linkReply(outcome, "error" in outcome ? status : 200);
    const query = "done" in outcome ? `code=${outcome.done}` : `code_error=${outcome.error}`;
    return new Response(null, { status: 303, headers: { Location: `/d/${token}?${query}`, "Cache-Control": "no-store" } });
  };
  return linkRoute(createAdminSupabase(), token, "check a code", async (link, db) => {
    const address = `ip:${caller(request).ip ?? "unknown"}`;
    if (PER_LINK.full(String(link.linkId)) || PER_ADDRESS.full(address)) {
      const slow = answer({ error: "SLOW" }, 429);
      slow.headers.set("Retry-After", "60");
      return slow;
    }
    PER_LINK.add(String(link.linkId));
    PER_ADDRESS.add(address);
    const form = await request.formData().catch(() => null);
    if (!form) return answer({ error: "RETRY" }, 400);
    if (form.get("action") === "send") {
      const mail = await sendLinkCode(db, { clientId: link.clientId, linkId: link.linkId, token, business: link.business });
      if (mail.sent) return answer({ done: "sent" });
      // fix round 2 (I1): a typed demo client emails no one; this browser alone is shown the code (a script gets it, a form a cookie)
      if (mail.shown) {
        if (request.headers.get("accept")?.includes("application/json")) return linkReply({ done: "demo", code: mail.shown });
        const shown = answer({ done: "demo" });
        shown.headers.append("Set-Cookie", demoCookie(token, mail.shown, "/d"));
        return shown;
      }
      const [error, status] = NOT_SENT[mail.code ?? ""] ?? ["CODE_NOT_SENT", 409];
      return answer({ error }, status);
    }
    const code = String(form.get("code") ?? "");
    if (!code.trim() || code.length > 40) return answer({ error: "CODE_WRONG" }, 400);
    const tried = await tryLinkCode(db, token, code, caller(request));
    if (tried.outcome === "locked") return answer({ error: "LOCKED" }, 403);
    if (tried.outcome === "no_code") return answer({ error: "CODE_EXPIRED" }, 400);
    if (tried.outcome === "wrong") return answer({ error: "CODE_WRONG" }, 400);
    const passed = answer({ done: "passed" });
    passed.headers.append("Set-Cookie", sessionCookie(token, tried.session!, "/d"));
    return passed;
  });
}
