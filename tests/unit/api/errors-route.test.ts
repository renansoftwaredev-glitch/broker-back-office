import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";

// POST /api/errors (QF-3 SL7 = SI3, QA-2 findings-leaks.md): anyone can post here, and the Origin check is only a defence against other
// sites (a script sets any Origin). So, before the database: at most 10 browser reports a minute per caller's address, and only reports
// whose route is one of the app's pages.
const record = vi.hoisted(() => ({ fn: vi.fn(), getClaims: vi.fn(), claims: null as null | { sub: string; session_id: string } }));
vi.mock("@/lib/monitoring/record", () => ({ recordAppError: record.fn }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    auth: { getClaims: record.getClaims.mockImplementation(async () => ({ data: record.claims ? { claims: record.claims } : null, error: null })) },
  }),
}));
const { POST } = await import("@/app/api/errors/route");
const { APP_ROUTES, isAppRoute } = await import("@/lib/monitoring/app-routes");

let minute = 0;
const post = (body: unknown, { ip = "198.51.100.7", origin = "http://localhost:3200" }: { ip?: string; origin?: string | null } = {}) =>
  POST(
    new Request("http://localhost:3200/api/errors", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1`, ...(origin ? { origin } : {}) },
      body: JSON.stringify(body),
    }),
  );
const report = (route = "/clients/12/contacts") => ({ route, name: "TypeError", stack: "at x (http://localhost:3200/_next/static/chunks/a.js:1:1)" });

beforeEach(() => {
  record.fn.mockReset();
  record.getClaims.mockClear();
  record.claims = null;
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 11, 12, (minute += 2))); // a new minute for every test: no budget carries over
});

test("past 10 reports a minute from one address, the rest are dropped before the database; another address still counts", async () => {
  const answers = [];
  for (let i = 0; i < 15; i++) answers.push((await post(report())).status);
  expect(answers).toEqual(Array(15).fill(204)); // the same answer either way: a sender learns nothing
  expect(record.fn).toHaveBeenCalledTimes(10);
  await post(report(), { ip: "203.0.113.9" });
  expect(record.fn).toHaveBeenCalledTimes(11);
  vi.setSystemTime(Date.now() + 60_000); // the next minute
  await post(report());
  expect(record.fn).toHaveBeenCalledTimes(12);
});

// fix round 1 (Minor 5): Vercel overwrites x-forwarded-for with the caller's address, so the address is the key; the route never asks Auth
// (getClaims could call Auth or refresh a session from outside the proxy), whatever session the browser carries
test("the caller's address is the key: sessions behind one address share its budget, and Auth is never asked", async () => {
  record.claims = { sub: "u1", session_id: "s1" };
  for (let i = 0; i < 8; i++) await post(report());
  record.claims = { sub: "u2", session_id: "s2" };
  for (let i = 0; i < 8; i++) await post(report());
  expect(record.fn).toHaveBeenCalledTimes(10);
  expect(record.getClaims).not.toHaveBeenCalled();
});

test("only the app's own pages are recorded: a made-up route is dropped", async () => {
  for (const route of ["/clients/12/contacts", "/clients/12/opportunities/9", "/apply/trifecta-funding-demo", "/d/" + "x".repeat(43), "/hq", "/"])
    await post(report(route));
  expect(record.fn).toHaveBeenCalledTimes(6);
  for (const route of ["/clients/1/qa2-input-forged-1", "/wp-admin", "/clients/12/contacts/9/extra", "/api/errors"]) await post(report(route));
  expect(record.fn).toHaveBeenCalledTimes(6);
});

test("the Origin check stays (a defence against other sites)", async () => {
  expect((await post(report(), { origin: "https://evil.example" })).status).toBe(403);
  expect((await post(report(), { origin: null })).status).toBe(403);
  expect(record.fn).not.toHaveBeenCalled();
});

test("isAppRoute: a page's pattern with any value in its dynamic parts, nothing else", () => {
  expect(isAppRoute("/clients/[id]/contacts/[id]")).toBe(true);
  expect(isAppRoute("/b/acme/[token]")).toBe(true);
  expect(isAppRoute("/clients/[id]/contacts/")).toBe(true); // a trailing slash is the same page
  expect(isAppRoute("/clients//contacts")).toBe(false);
  expect(isAppRoute("/nope")).toBe(false);
});

// The list must follow the app: every page.tsx under src/app, route groups taken out. A new page that is not listed fails here.
test("APP_ROUTES is every page of the app", () => {
  const root = join(process.cwd(), "src", "app");
  const pages: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else if (entry.name === "page.tsx") {
        const parts = relative(root, dir).split(sep).filter((p) => p && !/^\(.*\)$/.test(p));
        pages.push(`/${parts.join("/")}`);
      }
    }
  };
  walk(root);
  expect([...APP_ROUTES].sort()).toEqual([...new Set(pages)].sort());
});
