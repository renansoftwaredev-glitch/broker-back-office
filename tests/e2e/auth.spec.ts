import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createMember, deleteUserByEmail, totp } from "./users";

const owner = () => JSON.parse(readFileSync("tests/e2e/.auth/totp.json", "utf8")) as { email: string; password: string; totpSecret: string };

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function submitCode(page: Page, code: string) {
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Verify" }).click();
}

test("unauthenticated visit to /clients lands on /login", async ({ page }) => {
  await page.goto("/clients");
  await expect(page).toHaveURL(/\/login$/);
});

test("wrong password shows a plain error and stays on /login", async ({ page }) => {
  await signIn(page, owner().email, "not-the-password");
  await expect(page.getByRole("alert").filter({ hasText: "Email or password is wrong" })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("password login, then a TOTP code, reaches /clients", async ({ page }) => {
  const { email, password, totpSecret } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await submitCode(page, totp(totpSecret).generate());
  await expect(page).toHaveURL(/\/clients$/);
  await expect(page.getByRole("heading", { name: "Clients" })).toBeVisible();
});

test("a password-only session cannot open /clients", async ({ page }) => {
  const { email, password } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await page.goto("/clients");
  await expect(page).toHaveURL(/\/mfa$/);
});

test("a wrong code shows an error and stays on /mfa", async ({ page }) => {
  const { email, password, totpSecret } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  const live = [-30_000, 0, 30_000].map((offset) => totp(totpSecret).generate({ timestamp: Date.now() + offset }));
  await submitCode(page, ["000000", "111111"].find((code) => !live.includes(code))!);
  await expect(page.getByRole("alert").filter({ hasText: "code is wrong" })).toBeVisible();
  await expect(page).toHaveURL(/\/mfa$/);
});

test.describe("first sign-in without an authenticator", () => {
  const email = "e2e-enroll@example.com";
  test.afterAll(() => deleteUserByEmail(email));

  test("enrolls TOTP from the QR page and reaches /clients", async ({ page }) => {
    const { password } = await createMember(email);
    await signIn(page, email, password);
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
    const secret = (await page.getByTestId("totp-secret").innerText()).trim();
    await submitCode(page, totp(secret).generate());
    await expect(page).toHaveURL(/\/clients$/);
  });
});
