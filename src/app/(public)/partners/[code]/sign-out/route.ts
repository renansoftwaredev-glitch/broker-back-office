import { cookieFrom, csrfMatches, isProgramCode, sameOrigin, searchCookieCleared, SESSION_COOKIE, sessionCookie } from "@/lib/partners/auth";
import { appOrigin, forbidden, seeOther, signInPath } from "@/lib/partners/portal";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { smallBody } from "@/lib/vault/link";

// Sign out (Task 94a): the Origin check and the session's CSRF token, then the session is deleted and the cookie cleared.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/sign-out">) {
  const { code } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  const token = cookieFrom(request, SESSION_COOKIE);
  const clear = sessionCookie(code, "", appOrigin(), 0);
  const forget = searchCookieCleared(code, appOrigin()); // fix round 1 (m1): the search words go with the session
  if (!isLinkToken(token)) return seeOther(signInPath(code, "?out=1"), clear, forget);
  const form = smallBody(request, 4096) ? await request.formData().catch(() => null) : null;
  if (!csrfMatches(token, form?.get("csrf"))) return forbidden();
  const { error } = await createAdminSupabase().rpc("partner_sign_out", { p_code: code, p_session_hash: tokenHash(token) });
  if (error) {
    console.error("partner sign-out failed", { code: error.code });
    return seeOther(signInPath(code, "?error=retry"));
  }
  return seeOther(signInPath(code, "?out=1"), clear, forget);
}
