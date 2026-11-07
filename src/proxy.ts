import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/database.types";

// Next 16 renamed middleware to proxy. This is an optimistic gate and session refresher only;
// the real access control is RLS, which also requires aal2.
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  let response = NextResponse.next({ request });
  const supabase = createServerClient<Database>(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(toSet, headers) {
        // Refreshed tokens go to this request (so Server Components see them) and to the browser.
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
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
  if (data.claims.aal === "aal2" || request.nextUrl.pathname === "/set-password") return response;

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
  // Everything except the /api routes that need no session (Task 92-13, C137: only `/api/shell` and the two OAuth callbacks go through; a
  // new /api route is listed in tests/unit/proxy-matcher.test.ts, which fails until it is): the worker, engine and vault disposal endpoints
  // (pg_cron calls them with the worker secret), the browser error reports (`/api/errors`, Task 89: public link pages report too; the route
  // checks the origin and keeps no personal data), the webhooks in (`/api/hooks/`: each checks its own signature or secret), and an /api
  // address with no route (its 404 JSON, never a redirect to /login); and the auth pages and link handler, the proposal and document link pages, the
  // unsubscribe and review links (`/u/`, `/r/`: their signed token is the only check), and Next/static assets.
  // `/p/` pages and their view action (it posts to the page's own path) run as anon, with no session: the proxy never reads or refreshes
  // a cookie there, and a prospect is never sent to /login. `/d/` (the client's document link and its routes) and `/s/` (the signer link
  // and its routes, Task 84a) the same: the token is the only check. `/i/` (the customer's invoice and its view action, Task 34a) too, and `/e/` (the customer's estimate and its answer route, Task 36), and `/pay/` (the customer's pay page,
  // Task 41: its signed token is the only check). `/partners/` (the partner portal, Task 94a: partners have no CRM login; its own session cookie, checked in SQL, is the only check). `/c/` (the connect invite link, its start and the providers' callbacks for it, Task 69: the token, then the invite's state, is the only check). The web app manifest too (Task 90): browsers fetch it without cookies, and it holds no data. `/b/` (the public booking page, its posts and the confirmation link, Task R5b-2): visitors have no session; every read and write is a service-role definer that decides from the link. `/apply/` (the online application and its send route, Task F1-2a): applicants have no session; the send reaches only the intake definers.
  // Backslashes are doubled on purpose: in a plain string, "\\." is the regex \. (a lone "\." would become "."). Next needs a literal here.
  matcher: [
    "/((?!api/(?!shell$|oauth/(?:google|stripe)/callback$)|login(?:/|$)|p(?:/|$)|d(?:/|$)|s(?:/|$)|i(?:/|$)|e(?:/|$)|pay(?:/|$)|partners(?:/|$)|c(?:/|$)|b(?:/|$)|apply(?:/|$)|u/|r/|mfa(?:/|$)|auth/confirm(?:/|$)|_next/static|_next/image|favicon\\.ico$|manifest\\.webmanifest$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
