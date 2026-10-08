// Shared by the e2e specs: the e2e owner's credentials (written by global setup), the real login and MFA steps, and the admin scripts.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { totp } from "./users";

export const owner = () => JSON.parse(readFileSync("tests/e2e/.auth/totp.json", "utf8")) as { email: string; password: string; totpSecret: string };

// Runs one of the real admin scripts against the local database.
export const script = (name: string, ...args: string[]) =>
  execFileSync(process.execPath, ["--import", "tsx", `scripts/${name}.ts`, ...args], {
    encoding: "utf8",
    env: { ...process.env, SITE_URL: "http://localhost:3000" },
  });

export async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function submitCode(page: Page, code: string) {
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: /^Verify/ }).click();
}

// Password, then the TOTP code: ends on /clients with a full (aal2) session.
export async function loginWithMfa(page: Page) {
  const { email, password, totpSecret } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await submitCode(page, totp(totpSecret).generate());
  await expect(page).toHaveURL(/\/clients$/);
}
