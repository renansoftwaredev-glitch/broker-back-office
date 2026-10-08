import { expect, test } from "@playwright/test";

test("login page: Trifecta title and icons, Petrona loaded, theme from the cookie", async ({ page, context, request }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle(/Trifecta/);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  expect((await request.get("/favicon.ico")).ok()).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-petrona"))).toMatch(/Petrona/);
  // Next's CSS pipeline (lightningcss) turns each oklch token into a hex fallback plus a lab() override, so Chromium reports lab().
  // These are --background of the light theme, oklch(0.982 0.004 260), and of the dark theme, oklch(0.165 0.026 263).
  await expect(page.locator("body")).toHaveCSS("background-color", "lab(97.8996 -0.215054 -1.49848)");
  await context.addCookies([{ name: "theme", value: "dark", url: "http://localhost:3000" }]);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "lab(3.94955 0.210926 -7.65865)");
});

test("a tampered theme cookie falls back to light", async ({ page, context }) => {
  await context.addCookies([{ name: "theme", value: '"><script>x</script>', url: "http://localhost:3000" }]);
  await page.goto("/login");
  await expect(page.locator("html")).not.toHaveClass(/dark|script/);
  expect(await page.content()).not.toContain("<script>x</script>");
});
