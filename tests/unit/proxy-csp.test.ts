import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// Task QF-4 (QA-2 SL1): the proxy makes a fresh nonce for every page request, sends it in the page's policy and hands it to the render
// (Next reads it from the request's policy and puts it on its own scripts; the root layout reads x-nonce for the theme script). The
// public and sign-in pages get it too, without the session check: the proxy never reads a cookie there. And the session cookie (SL1, SL2):
// SameSite=Lax, 7 days, Secure over https.
const ssr = vi.hoisted(() => ({ calls: [] as { options: Record<string, unknown> }[], aal: "aal2" as string | null }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: Record<string, unknown>) => {
    ssr.calls.push({ options });
    return { auth: { getClaims: async () => ({ data: ssr.aal ? { claims: { aal: ssr.aal } } : null }) } };
  },
}));

import { proxy } from "@/proxy";

beforeEach(() => {
  ssr.calls = [];
  ssr.aal = "aal2";
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:56321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
});

const nonceOf = (csp: string | null) => /'nonce-([^']+)'/.exec(csp ?? "")?.[1];

test("a page gets a fresh nonce in its policy, and the render gets the same one", async () => {
  const first = await proxy(new NextRequest("http://localhost:3200/clients/1/contacts"));
  const csp = first.headers.get("content-security-policy");
  const nonce = nonceOf(csp);
  expect(nonce).toMatch(/^[A-Za-z0-9+/]{22,}={0,2}$/); // at least 128 random bits
  expect(csp).toMatch(new RegExp(`script-src 'self' 'nonce-${nonce!.replace(/[+/]/g, "\\$&")}' 'strict-dynamic'`));
  expect(csp!.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("'unsafe-inline'"); // only style-src keeps it
  expect(first.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
  expect(first.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  const second = await proxy(new NextRequest("http://localhost:3200/clients/1/contacts"));
  expect(nonceOf(second.headers.get("content-security-policy"))).not.toBe(nonce);
});

test("the sign-in, second-factor and public link pages get the nonce with no session check and no cookie read", async () => {
  ssr.aal = null;
  for (const path of ["/login", "/mfa", "/mfa/enroll", "/auth/confirm", "/p/tok", "/d/tok", "/s/tok", "/i/tok", "/e/tok", "/c/tok", "/partners/a", "/b/northside/visit", "/apply/northside", "/verify", "/u/tok", "/r/tok"]) {
    const answer = await proxy(new NextRequest(`http://localhost:3200${path}`));
    expect(answer.headers.get("location"), path).toBeNull();
    const nonce = nonceOf(answer.headers.get("content-security-policy"));
    expect(nonce, path).toBeDefined();
    expect(answer.headers.get("x-middleware-request-x-nonce"), path).toBe(nonce);
  }
  expect(ssr.calls).toEqual([]);
});

test("the signer's PDF keeps its own policy from the config", async () => {
  const answer = await proxy(new NextRequest("http://localhost:3200/s/tok/document"));
  expect(answer.headers.get("content-security-policy")).toBeNull();
});

test("no session still goes to /login", async () => {
  ssr.aal = null;
  const answer = await proxy(new NextRequest("http://localhost:3200/clients/1"));
  expect(answer.headers.get("location")).toBe("http://localhost:3200/login");
});

// its 7 days are written by setAll (fix round 1, I1): supabase-cookies.test runs the real library for that
test("the session cookie is SameSite=Lax and Secure over https only (local http e2e keeps working)", async () => {
  await proxy(new NextRequest("http://localhost:3200/clients/1"));
  await proxy(new NextRequest("https://app.example.com/clients/1"));
  expect(ssr.calls.map((c) => c.options.cookieOptions)).toEqual([
    { sameSite: "lax", secure: false },
    { sameSite: "lax", secure: true },
  ]);
});
