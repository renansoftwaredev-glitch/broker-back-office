import { createAdminSupabase } from "@/lib/supabase/admin";
import { demoCookie, identityState, sessionCookie, tryCode } from "@/lib/signing/identity";
import { caller, signerAnswer, signingRoute } from "@/lib/signing/link";
import { sendSigningCode } from "@/lib/signing/mail";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

// What a code email that did not go reads as on the page.
const NOT_SENT: Record<string, [string, number]> = { TOO_SOON: ["CODE_SOON", 429], TOO_MANY: ["CODE_MANY", 429], LOCKED: ["LOCKED", 403], DEMO_CLIENT: ["DEMO", 409] };

// Task ES-2a (item 8): the signer page's code step, a plain form post (no JavaScript needed). action=send emails a new 6-digit code (one a
// minute, 5 a link; the page's GET never sends one, so a link scanner sends nothing); action=check tries the typed code (an access code or
// the emailed one). A pass sets this browser's cookie for the link and goes back to the page, which now shows the document. A form gets a
// 303 back to the page with done= or error=, a script JSON. The post limits apply (signingRoute); the identity gate does not, as this is it.
// Nothing here logs a code.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/code">) {
  if (!smallBody(request)) return linkNotFound();
  const { token } = await params;
  return signingRoute(
    createAdminSupabase(),
    token,
    "check a code",
    async (link, db) => {
      const form = await request.formData().catch(() => null);
      if (!form) return signerAnswer(request, token, { error: "RETRY" }, 400);
      const state = link.inPerson ? null : await identityState(db, link, null);
      if (!state || state.check === "none") return signerAnswer(request, token, { error: "SG005" }, 409); // nothing to check
      if (form.get("action") === "send") {
        if (state.check !== "email_code") return signerAnswer(request, token, { error: "SG005" }, 409);
        const mail = await sendSigningCode(db, { clientId: link.clientId, signerId: link.signerId, linkHash: link.hash, title: link.title, business: link.business, name: link.name });
        if (mail.sent) return signerAnswer(request, token, { done: "code_sent" });
        // fix round 2 (I1): a typed demo client emails no one; this browser alone is shown the code (a script gets it, a form a cookie)
        if (mail.shown) {
          if (request.headers.get("accept")?.includes("application/json")) return linkReply({ done: "code_shown", code: mail.shown });
          const shown = signerAnswer(request, token, { done: "code_shown" });
          shown.headers.append("Set-Cookie", demoCookie(token, mail.shown, "/s"));
          return shown;
        }
        const [error, status] = NOT_SENT[mail.code ?? ""] ?? ["CODE_NOT_SENT", 409];
        return signerAnswer(request, token, { error }, status);
      }
      const code = String(form.get("code") ?? "");
      if (!code.trim() || code.length > 40) return signerAnswer(request, token, { error: "CODE_WRONG" }, 400);
      const tried = await tryCode(db, link, code, caller(request));
      if (tried.outcome === "locked") return signerAnswer(request, token, { error: "LOCKED" }, 403);
      if (tried.outcome === "no_code") return signerAnswer(request, token, { error: "CODE_EXPIRED" }, 400);
      if (tried.outcome === "wrong") return signerAnswer(request, token, { error: "CODE_WRONG" }, 400);
      const answer = signerAnswer(request, token, { done: "identity" });
      answer.headers.append("Set-Cookie", sessionCookie(token, tried.session!));
      return answer;
    },
    { request, identity: false },
  );
}
