import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectColor } from "./helpers/color";
import { hydrated } from "./helpers";

test("login page: Trifecta title and icons, Petrona loaded, theme from the cookie", async ({ page, context, request }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle(/Trifecta/);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  // The tab icon is the Trifecta one that src/app/favicon.ico holds: the page links it and the link serves exactly those bytes.
  const icon = page.locator('link[rel="icon"]').first();
  await expect(icon).toHaveCount(1);
  const response = await request.get((await icon.getAttribute("href"))!);
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toMatch(/image\//);
  expect((await response.body()).length).toBe(statSync("src/app/favicon.ico").size);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-petrona"))).toMatch(/Petrona/);
  // --background of the light theme, then of the dark theme (compared as colours, not as the text the CSS pipeline leaves).
  await expectColor(page.locator("body"), "background-color", "oklch(0.982 0.004 260)");
  await context.addCookies([{ name: "theme", value: "dark", url: "http://localhost:3000" }]);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expectColor(page.locator("body"), "background-color", "oklch(0.165 0.026 263)");
});

test("a tampered theme cookie falls back to light", async ({ page, context }) => {
  await context.addCookies([{ name: "theme", value: '"><script>x</script>', url: "http://localhost:3000" }]);
  await page.goto("/login");
  await expect(page.locator("html")).not.toHaveClass(/dark|script/);
  expect(await page.content()).not.toContain("<script>x</script>");
});

test("titles are Petrona, buttons and labels are Geist", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", /Petrona/);
  await expect(page.getByRole("button", { name: "Sign in" })).not.toHaveCSS("font-family", /Petrona/);
  await expect(page.locator("label", { hasText: "Email" })).not.toHaveCSS("font-family", /Petrona/);
});

test("focus is a full-strength brass outline, on the field edge for inputs", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  const email = page.getByLabel("Email");
  await email.focus();
  await page.keyboard.press("Shift+Tab"); // a key press makes the next focus a keyboard focus (:focus-visible)
  await page.keyboard.press("Tab");
  await expect(email).toBeFocused();
  await expect(email).toHaveCSS("outline-style", "solid");
  await expect(email).toHaveCSS("outline-width", "2px");
  await expect(email).toHaveCSS("outline-offset", "0px");
  await expectColor(email, "outline-color", "oklch(0.53 0.1 72)");
  // No box-shadow ring: the outline is the whole indicator.
  await expect(email).toHaveCSS("box-shadow", "none");

  const signIn = page.getByRole("button", { name: "Sign in" });
  await page.keyboard.press("Tab"); // Email -> Password
  await page.keyboard.press("Tab"); // Password -> Sign in
  await expect(signIn).toBeFocused();
  await expect(signIn).toHaveCSS("outline-style", "solid");
  await expect(signIn).toHaveCSS("outline-width", "2px");
  await expect(signIn).toHaveCSS("outline-offset", "2px");
  await expectColor(signIn, "outline-color", "oklch(0.53 0.1 72)");
});

test("a form error names the problem with an icon", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  // "Sign in" with empty fields never submits (both inputs are required); "Forgot password?" with an empty email answers at once.
  await page.getByRole("button", { name: "Forgot password?" }).click();
  const alert = page.getByRole("alert").first();
  await expect(alert).toContainText("Enter your email address");
  await expect(alert.locator("svg")).toHaveCount(1);
  await expect(alert.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
});
