import { callerIp, isProgramCode, partnerPath, sameOrigin } from "@/lib/partners/auth";
import { appOrigin, forbidden, seeOther } from "@/lib/partners/portal";
import { CONSENT_VERSION, confirmWords, consentSha } from "@/lib/partners/referral-form";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { confirmation } from "@/lib/partners/referrals";
import { createAdminSupabase } from "@/lib/supabase/admin";

// "Yes, contact me" (Task 94b; spec §9.2): the app's Origin, then the owner's email and voice consent is recorded once (version, the hash
// of the words on the button's page, address, browser). A dead or used link goes back to the page, which says so. Nothing is logged but a
// code.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/confirm/[token]/yes">) {
  const { code, token } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  const page = partnerPath(code, `/confirm/${isLinkToken(token) ? token : "expired"}`);
  const found = isLinkToken(token) ? await confirmation(code, token) : null;
  if (!found) return seeOther(page);
  const { data, error } = await createAdminSupabase().rpc("partner_referral_owner_confirm", {
    p_code: code,
    p_token_hash: tokenHash(token),
    p_consent: {
      version: CONSENT_VERSION,
      sha256: consentSha(confirmWords(found.program, found.business)),
      ip: callerIp(request) ?? "unknown",
      user_agent: (request.headers.get("user-agent") ?? "").slice(0, 500),
    },
  });
  if (error) {
    console.error("referral confirmation failed", { code: error.code });
    return seeOther(page);
  }
  return seeOther(data ? `${page}?done=1` : page);
}
