import { beforeEach, expect, test, vi } from "vitest";

// Task 92-7 (C38): the partner's search on "My referrals" is posted and kept in a cookie under the program's path, never put in an address
// (where hosting logs keep names).
const jar = vi.hoisted(() => ({ set: [] as { name: string; value: string; options: Record<string, unknown> }[], origin: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(jar.origin ? { origin: jar.origin } : {}),
  cookies: async () => ({ set: (name: string, value: string, options: Record<string, unknown>) => jar.set.push({ name, value, options }) }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/partners/referrals", () => ({ submitReferral: async () => ({ ok: false, state: {} }) }));
vi.mock("@/lib/partners/portal", () => ({ appOrigin: () => "https://app.example.com", programByCode: async () => null }));

import { searchReferrals } from "@/lib/partners/referral-actions";

const CODE = "a1b2c3d4e5f6";
const form = (q: string) => {
  const data = new FormData();
  data.set("q", q);
  return data;
};
const run = async (q: string) => {
  try {
    await searchReferrals(CODE, form(q));
  } catch (caught) {
    return (caught as { to?: string }).to;
  }
};

beforeEach(() => {
  jar.set.length = 0;
  jar.origin = "https://app.example.com";
});

test("a search is kept in an HttpOnly cookie under the program's path, and the page opens with no search in its address", async () => {
  expect(await run("  Gonzalez Landscaping ")).toBe(`/partners/${CODE}/referrals`);
  expect(jar.set).toEqual([
    { name: "partner_search", value: "Gonzalez Landscaping", options: { httpOnly: true, sameSite: "lax", secure: true, path: `/partners/${CODE}`, maxAge: 1800 } },
  ]);
});

test("an empty search clears it; a long one is cut to 100 characters", async () => {
  await run("");
  expect(jar.set[0]).toMatchObject({ value: "", options: { maxAge: 0 } });
  await run("x".repeat(300));
  expect(jar.set[1]!.value).toHaveLength(100);
});

test("a post from another site sets nothing", async () => {
  jar.origin = "https://evil.example";
  expect(await run("Gonzalez")).toBe(`/partners/${CODE}/referrals`);
  expect(jar.set).toEqual([]);
});
