import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Task QF-4 (QA-2 SL1, SL2), fix round 1 (I1): the session cookie every Supabase client writes (proxy, server, browser) is SameSite=Lax,
// Secure over https, and lasts 7 days. @supabase/ssr 0.12.7 replaces a caller's cookieOptions.maxAge with its own 400 days, so the lifetime
// is set where the cookie is written. These tests run the real library: an expired session in the cookie, a refresh answered by a
// stand-in Auth server, and the cookie the library then writes. A removal (maxAge 0) stays a removal. HttpOnly stays off: the sign-in,
// MFA, sign-out and import pages use the browser client, which reads it.
const WEEK = 7 * 24 * 60 * 60;
const KEY = "sb-127-auth-token"; // supabase-js's key for http://127.0.0.1:56321
const request = vi.hoisted(() => ({ proto: "http", cookies: [] as { name: string; value: string }[], written: [] as { name: string; value: string; options: Record<string, unknown> }[] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => request.cookies,
    set: (name: string, value: string, options: Record<string, unknown>) => request.written.push({ name, value, options }),
  }),
  headers: async () => new Headers({ "x-forwarded-proto": request.proto }),
}));

import { createBrowserSupabase } from "@/lib/supabase/browser";
import { createServerSupabase } from "@/lib/supabase/server";
import { proxy } from "@/proxy";

const b64url = (text: string) => Buffer.from(text).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const jwt = (exp: number) =>
  `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify({ sub: "u1", role: "authenticated", aal: "aal2", exp, iat: exp - 3600, session_id: "s1" }))}.c2ln`;
const USER = { id: "u1", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const session = (exp: number) => ({ access_token: jwt(exp), refresh_token: `r${exp}`, expires_at: exp, expires_in: exp - now(), token_type: "bearer", user: USER });
// the cookie of a session whose access token has expired: reading it refreshes it, and the library writes the new one
const expired = () => `base64-${b64url(JSON.stringify(session(now() - 60)))}`;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:56321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  // the stand-in Auth server: a refresh answers a fresh session; a user read answers the user
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("grant_type=refresh_token")) return Response.json(session(now() + 3600));
    if (url.includes("/auth/v1/user")) return Response.json(USER);
    return new Response("{}", { status: 404 });
  });
  request.written = [];
  request.cookies = [{ name: KEY, value: expired() }];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("the server client writes the refreshed session cookie for 7 days, Lax, Secure over https only", async () => {
  for (const proto of ["http", "https"]) {
    request.proto = proto;
    request.written = [];
    const supabase = await createServerSupabase();
    await supabase.auth.getSession();
    await vi.waitFor(() => expect(request.written.length).toBeGreaterThan(0));
    const cookie = request.written.find((c) => c.name === KEY)!;
    expect(cookie.options, proto).toMatchObject({ maxAge: WEEK, sameSite: "lax", secure: proto === "https", httpOnly: false });
  }
});

test("the proxy sends the refreshed session cookie for 7 days, Lax, Secure over https only", async () => {
  for (const origin of ["http://localhost:3200", "https://app.example.com"]) {
    const answer = await proxy(new NextRequest(`${origin}/clients/1`, { headers: { cookie: `${KEY}=${expired()}` } }));
    const cookie = answer.cookies.get(KEY)!;
    expect(cookie, origin).toBeDefined();
    expect(cookie, origin).toMatchObject({ maxAge: WEEK, sameSite: "lax", secure: origin.startsWith("https") });
    expect(cookie.httpOnly ?? false).toBe(false);
  }
});

test("the browser client writes the refreshed session cookie for 7 days, Lax, Secure on an https page; a removal stays a removal", async () => {
  const jar = new Map([[KEY, expired()]]);
  const writes: string[] = [];
  const document = {
    get cookie() {
      return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(line: string) {
      writes.push(line);
      const [pair] = line.split(";");
      const [name, ...value] = pair!.split("=");
      if (/max-age=0(?:;|$)/i.test(line)) jar.delete(name!);
      else jar.set(name!, value.join("="));
    },
  };
  // a browser page on https (the library's own browser checks look for window.document)
  const location = { protocol: "https:", href: "https://app.example.com/login", origin: "https://app.example.com", hash: "", search: "" };
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, location, addEventListener: () => {}, removeEventListener: () => {} });
  const supabase = createBrowserSupabase();
  await supabase.auth.getSession();
  await vi.waitFor(() => expect(writes.some((w) => w.startsWith(`${KEY}=`))).toBe(true));
  const line = writes.find((w) => w.startsWith(`${KEY}=`))!;
  expect(line).toMatch(new RegExp(`Max-Age=${WEEK}(?:;|$)`));
  expect(line).toMatch(/SameSite=Lax/i);
  expect(line).toMatch(/;\s*Secure/i);
  expect(line).not.toMatch(/HttpOnly/i);
  // sign-out removes it: Max-Age=0, never 7 days
  writes.length = 0;
  await supabase.auth.signOut({ scope: "local" });
  expect(writes.filter((w) => w.startsWith(`${KEY}=`))).not.toEqual([]);
  expect(writes.filter((w) => w.startsWith(`${KEY}=`)).every((w) => /Max-Age=0(?:;|$)/.test(w))).toBe(true);
  expect(jar.has(KEY)).toBe(false);
  await supabase.auth.stopAutoRefresh();
});
