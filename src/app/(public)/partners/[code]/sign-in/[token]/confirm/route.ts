import { isProgramCode, partnerPath, sameOrigin, searchCookieCleared, sessionCookie } from "@/lib/partners/auth";
import { appOrigin, forbidden, seeOther, signInPath } from "@/lib/partners/portal";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";

// The "Sign in" button behind the emailed link (Task 94a; spec §4): uses the link once and starts a 7-day session whose cookie holds a
// fresh random token (only its hash is stored). A dead, used, paused or malformed link goes back to Sign in with the same words.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/sign-in/[token]/confirm">) {
  const { code, token } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  if (!isLinkToken(token)) return seeOther(signInPath(code, "?error=expired"));
  const session = newLinkToken();
  const { data, error } = await createAdminSupabase().rpc("partner_sign_in_confirm", { p_code: code, p_token_hash: tokenHash(token), p_session_hash: session.hash });
  if (error) {
    console.error("partner sign-in failed", { code: error.code });
    return seeOther(signInPath(code, "?error=retry"));
  }
  if (!data) return seeOther(signInPath(code, "?error=expired"));
  // fix round 1 (m1): a new session starts with no search words from whoever used this browser before
  return seeOther(partnerPath(code), sessionCookie(code, session.token, appOrigin()), searchCookieCleared(code, appOrigin()));
}
