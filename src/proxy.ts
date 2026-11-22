import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { cspFor } from "@/lib/csp";
import type { Database } from "@/lib/database.types";
import { sessionCookie, weekLong } from "@/lib/supabase/cookie-options";

// Task QF-4 (QA-2 SL1): the pages that run with no session. The proxy passes them for their script nonce only: it never reads or refreshes a
// cookie there, and never sends anyone to /login. The auth pages and link handler; the proposal, document, signer, invoice and estimate
// links (`/p/`, `/d/`, `/s/`, `/i/`, `/e/`: the token is the only check, Tasks 84a, 34a, 36); the connect invite link, its start and the
// providers' callbacks (`/c/`, Task 69); the partner portal (`/partners/`, Task 94a: its own session cookie, checked in SQL); the public
// booking pages (`/b/`, Task R5b-2); the online application (`/apply/`, Task F1-2a); the unsubscribe and review links (`/u/`, `/r/`). Fix
// round 1 (Minor 1): and what the matcher used to skip, so their 404 page gets a policy but no session check: the customer's pay page
// (`/pay/`, Task 41: its signed token is the only check) and an image file at the root of public/ (Task SEC-1: only there; brand/ skips the
// proxy, and an app address that happens to end in an image name, /clients/1/contacts/5.png, gets the session check like any page). Task
// ES-2a: and the Verify page (`/verify`), where anyone holding a signed file checks it.
export const NO_SESSION = /^\/(?:login|mfa|auth\/confirm|p|d|s|i|e|c|partners|b|apply|pay|verify)(?:\/|$)|^\/(?:u|r)\/|^\/[\w-]+\.(?:svg|png|jpg|jpeg|gif|webp)$/;

// Next 16 renamed middleware to proxy. This is an optimistic gate and session refresher only;
// the real access control is RLS, which also requires aal2.
export async function proxy(request: NextRequest) {
  // A fresh nonce per request (128 random bits), in the page's policy and in the request the page renders from: Next reads it there and
  // puts it on its own scripts; the root layout reads x-nonce for the theme script.
  const csp = cspFor(request.nextUrl.pathname, btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))));
  if (csp) {
    request.headers.set("x-nonce", /'nonce-([^']+)'/.exec(csp)![1]!);
    request.headers.set("content-security-policy", csp);
  }
  const withPolicy = (answer: NextResponse) => {
    if (csp) answer.headers.set("content-security-policy", csp);
    return answer;
  };
  if (NO_SESSION.test(request.nextUrl.pathname)) return withPolicy(NextResponse.next({ request }));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  let response = NextResponse.next({ request });
  const supabase = createServerClient<Database>(url, key, {
    cookieOptions: sessionCookie(request.nextUrl.protocol === "https:"),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(toSet, headers) {
        // Refreshed tokens go to this request (so Server Components see them) and to the browser.
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, weekLong(options));
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    },
  });

  // Redirects must carry the refreshed cookies and the no-cache headers.
  const redirectTo = (path: string) => {
    const redirect = NextResponse.redirect(new URL(path, request.url));
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    response.headers.forEach((value, name) => {
      if (/^(cache-control|expires|pragma)$/i.test(name)) redirect.headers.set(name, value);
    });
    return redirect;
  };

  // getClaims verifies the access token (and refreshes it when close to expiry).
  const { data } = await supabase.auth.getClaims();
  if (!data) return redirectTo("/login");
  // /set-password needs a session but not aal2: invited and recovering users set a password before they enroll a factor.
  if (data.claims.aal === "aal2" || request.nextUrl.pathname === "/set-password") return withPolicy(response);

  // Password-only session. Ask the Auth server (by token, not the cookie's user copy) whether a factor is enrolled:
  // nextLevel is aal2 only when the user has a verified factor.
  const { data: session } = await supabase.auth.getSession();
  const { data: aal } = session.session
    ? await supabase.auth.mfa.getAuthenticatorAssuranceLevel(session.session.access_token)
    : { data: null };
  if (!aal) return redirectTo("/login");
  return redirectTo(aal.nextLevel === "aal2" ? "/mfa" : "/mfa/enroll");
}

export const config = {
  // Every page (Task QF-4: each gets its own script nonce; NO_SESSION above skips the session check), and of the /api routes only those that
  // need a session (Task 92-13, C137: only `/api/shell` and the two OAuth callbacks go through; a new /api route is listed in
  // tests/unit/proxy-matcher.test.ts, which fails until it is): the worker, engine and vault disposal endpoints (pg_cron calls them with the
  // worker secret), the browser error reports (`/api/errors`, Task 89: public link pages report too; the route checks the origin and keeps no
  // personal data), the webhooks in (`/api/hooks/`: each checks its own signature or secret), and an /api address with no route (its 404
  // JSON, never a redirect to /login) skip it. So do the real static files only (fix round 1, Minor 1): Next's assets, the brand images, the
  // tab icons and the web app manifest (Task 90: browsers fetch it without cookies, and it holds no data).
  // Backslashes are doubled on purpose: in a plain string, "\\." is the regex \. (a lone "\." would become "."). Next needs a literal here.
  matcher: [
    "/((?!api/(?!shell$|oauth/(?:google|stripe)/callback$)|_next/static|_next/image|brand/|favicon\\.ico$|apple-icon\\.png$|manifest\\.webmanifest$).*)",
  ],
};
