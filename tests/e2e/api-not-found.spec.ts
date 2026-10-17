import { expect, test } from "@playwright/test";
import { APP_URL } from "./app-url";
import { loginWithMfa } from "./helpers";

// Task 92-13 (C137): an /api address with no route answers 404 JSON for every method, signed in or not, so a provider posting to an old or
// wrong webhook address sees a failure and retries (Next alone answered 200 with the not-found page). The proxy never sends such a call to
// /login (src/proxy.ts runs only on the API routes that need a session). Every real route still answers as before.
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
const UNKNOWN = ["/api/hooks/stripe-old-path-that-does-not-exist", "/api/nope", "/api/hooks/stripe/connect", "/api/shell/x"];

test("an unknown /api address answers 404 JSON for every method, with no session", async ({ request }) => {
  for (const path of UNKNOWN) {
    for (const method of METHODS) {
      const response = await request.fetch(path, { method, maxRedirects: 0, data: method === "GET" || method === "HEAD" ? undefined : "{}" });
      expect(response.status(), `${method} ${path}`).toBe(404);
      if (method === "HEAD") continue; // no body
      expect(response.headers()["content-type"], `${method} ${path}`).toContain("application/json");
      expect(await response.json(), `${method} ${path}`).toEqual({ error: "Not found" });
    }
  }
});

test("the real /api routes keep their answers", async ({ request }) => {
  // a hook route outside the proxy: no secret
  expect((await request.post("/api/engine", { maxRedirects: 0 })).status()).toBe(401);
  // a dynamic route wins over the catch-all too: the webhooks-in route answers GET with its own 405 (fix round 1, N4)
  const hookGet = await request.get("/api/hooks/in/x", { maxRedirects: 0 });
  expect(hookGet.status()).toBe(405);
  expect(await hookGet.json()).toEqual({ error: "Method not allowed" });
  // a session route: no session still goes to sign in
  const shell = await request.post("/api/shell", { maxRedirects: 0, data: "{}" });
  expect(shell.status()).toBe(307);
  expect(new URL(shell.headers().location!, APP_URL).pathname).toBe("/login");
});

test("signed in, a real /api route answers itself and an unknown one 404", async ({ page }) => {
  await loginWithMfa(page);
  const shell = await page.request.post("/api/shell", { headers: { Origin: APP_URL, "Content-Type": "application/json" }, data: "not json" });
  expect(shell.status()).toBe(400);
  expect(await shell.json()).toEqual({ error: "Not valid." });
  const nope = await page.request.get("/api/nope", { maxRedirects: 0 });
  expect(nope.status()).toBe(404);
  expect(await nope.json()).toEqual({ error: "Not found" });
});
