import { afterEach, expect, test, vi } from "vitest";

// Task QF-4 (QA-2 SL1, SL2): the server's and the browser's Supabase clients write the session cookie as the proxy does: SameSite=Lax, 7
// days (it was 400), and Secure whenever the app runs over https. HttpOnly stays off: the sign-in, MFA, sign-out and import pages use the
// browser client, which reads it.
const made = vi.hoisted(() => ({ options: [] as Record<string, unknown>[], proto: "http" }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_u: string, _k: string, options: Record<string, unknown>) => made.options.push(options),
  createBrowserClient: (_u: string, _k: string, options: Record<string, unknown>) => made.options.push(options ?? {}),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: () => {} }),
  headers: async () => new Headers({ "x-forwarded-proto": made.proto }),
}));

import { createBrowserSupabase } from "@/lib/supabase/browser";
import { createServerSupabase } from "@/lib/supabase/server";

const WEEK = 7 * 24 * 60 * 60;
afterEach(() => {
  made.options = [];
  vi.unstubAllGlobals();
});

test("the server client: Lax, 7 days, Secure over https only", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:56321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k");
  made.proto = "http";
  await createServerSupabase();
  made.proto = "https";
  await createServerSupabase();
  expect(made.options.map((o) => o.cookieOptions)).toEqual([
    { sameSite: "lax", maxAge: WEEK, secure: false },
    { sameSite: "lax", maxAge: WEEK, secure: true },
  ]);
});

test("the browser client: Lax, 7 days, Secure when the page is https", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:56321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k");
  vi.stubGlobal("location", { protocol: "http:" });
  createBrowserSupabase();
  vi.stubGlobal("location", { protocol: "https:" });
  createBrowserSupabase();
  expect(made.options.map((o) => o.cookieOptions)).toEqual([
    { sameSite: "lax", maxAge: WEEK, secure: false },
    { sameSite: "lax", maxAge: WEEK, secure: true },
  ]);
});
