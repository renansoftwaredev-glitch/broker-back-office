// Shared by the e2e specs: the e2e owner's credentials (written by global setup), the real login and MFA steps, and the admin scripts.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, type Locator, type Page } from "@playwright/test";
import { totp } from "./users";

export type Credentials = { email: string; password: string; totpSecret: string };

export const owner = () => JSON.parse(readFileSync("tests/e2e/.auth/totp.json", "utf8")) as Credentials;

// Runs one of the real admin scripts against the local database.
export const script = (name: string, ...args: string[]) =>
  execFileSync(process.execPath, ["--import", "tsx", `scripts/${name}.ts`, ...args], { encoding: "utf8" });

// Waits until React has taken over every form and every button on the page. A form filled and sent before that does a plain browser
// submit instead of running its handler, which can put what was typed into the address bar; a button clicked before that does nothing
// (the menus and switches of the app shell are buttons on pages without a form). Call it after each navigation and before the first
// fill or click.
export async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const live = (element: Element) => Object.keys(element).some((key) => key.startsWith("__reactProps$"));
    const controls = [...document.querySelectorAll("form, button")];
    return controls.length > 0 && controls.every(live);
  });
}

export async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await hydrated(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function submitCode(page: Page, code: string) {
  await hydrated(page);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: /^Verify/ }).click();
}

export async function savePassword(page: Page, password: string) {
  await hydrated(page);
  await page.getByLabel("New password").fill(password);
  await page.getByRole("button", { name: "Save password" }).click();
}

// Password, then the TOTP code: ends on /clients with a full (aal2) session.
export async function loginWithMfa(page: Page, { email, password, totpSecret }: Credentials = owner()) {
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await submitCode(page, totp(totpSecret).generate());
  await expect(page).toHaveURL(/\/clients$/);
}

// The disclosure with this summary, opened. Forms in the settings screens start closed; their summaries are unique on a page.
export async function expand(page: Page, title: string): Promise<Locator> {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const details = page.locator("details", { has: page.locator("summary", { hasText: new RegExp(`^${escaped}$`) }) });
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator("summary").click();
  await expect(details).toHaveJSProperty("open", true);
  return details;
}
