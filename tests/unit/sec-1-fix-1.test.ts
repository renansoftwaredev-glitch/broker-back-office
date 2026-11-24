// Task SEC-1 fix round 1 (M6): every entry point that resolves a user for an action or a page asks for a full MFA session (aal2) from the
// session's verified claims, not only begin(): the two OAuth callbacks send anyone else to sign in before the state is read, and
// getUserId sends a password-only session to the authenticator step.
import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ claims: null as Record<string, unknown> | null, rpc: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    auth: { getClaims: async () => ({ data: session.claims ? { claims: session.claims } : null }) },
    rpc: async (name: string) => (session.rpc.push(name), { data: null, error: null }),
  }),
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { GET as stripeCallback } from "@/app/api/oauth/stripe/callback/route";
import { getUserId } from "@/lib/data/load";

beforeEach(() => {
  session.claims = null;
  session.rpc = [];
});

test("both OAuth callbacks send a password-only session (or none) to sign in, before the state is read", async () => {
  for (const claims of [null, { sub: "user-1", aal: "aal1" }]) {
    session.claims = claims;
    for (const [callback, path] of [[googleCallback, "google"], [stripeCallback, "stripe"]] as const) {
      const answer = await callback(new NextRequest(`http://localhost:3000/api/oauth/${path}/callback?state=abc&code=xyz`));
      expect(answer.status, path).toBe(303);
      expect(new URL(answer.headers.get("location")!).pathname, path).toBe("/login");
    }
  }
  expect(session.rpc).toEqual([]); // oauth_state_consume never ran
});

test("getUserId: no session goes to /login, a password-only one to /mfa, a full one is the user", async () => {
  await expect(getUserId()).rejects.toThrow("redirect /login");
  session.claims = { sub: "user-1", aal: "aal1" };
  await expect(getUserId()).rejects.toThrow("redirect /mfa");
  session.claims = { sub: "user-1", aal: "aal2" };
  await expect(getUserId()).resolves.toBe("user-1");
});
