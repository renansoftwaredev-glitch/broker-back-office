import { expect, test } from "@playwright/test";
import { hydrated, LANDING, owner, PAGE_LOAD_MS, savePassword, script, signIn, submitCode } from "./helpers";
import { clearMail, createMember, deleteUserByEmail, enrollTotp, randomPassword, totp, waitForTokenLink } from "./users";

test("unauthenticated visits to /clients and /set-password land on /login", async ({ page }) => {
  await page.goto("/clients");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/set-password");
  await expect(page).toHaveURL(/\/login$/);
});

test("wrong password shows a plain error and stays on /login", async ({ page }) => {
  await signIn(page, owner().email, "not-the-password");
  const alert = page.getByRole("alert").filter({ hasText: "Email or password is wrong" });
  await expect(alert).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/login$/);
});

test("password login, then a TOTP code, reaches the landing page", async ({ page }) => {
  const { email, password, totpSecret } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await submitCode(page, totp(totpSecret).generate());
  await expect(page).toHaveURL(LANDING);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
  await expect(page.getByLabel("6-digit code")).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/mfa$/);
});

// C172: a request to the Auth server that gets no answer (a dropped connection) while the code page reads the authenticator is not a
// sign-out. It sent the person back to an empty sign-in form with no word of why; two full e2e runs lost a sign-in that way.
test("a failed authenticator read keeps the code page, and Verify reads it again", async ({ page }) => {
  const { email, password, totpSecret } = owner();
  let drop = true;
  let dropped = 0;
  await page.route(/\/auth\/v1\/user$/, (route) => {
    if (!drop || route.request().method() !== "GET") return route.continue();
    dropped++;
    return route.abort("connectionreset");
  });
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await expect.poll(() => dropped).toBeGreaterThan(0);
  await submitCode(page, totp(totpSecret).generate());
  await expect(page.getByRole("alert").filter({ hasText: "Could not check the code right now. Try again." })).toBeVisible();
  await expect(page).toHaveURL(/\/mfa$/);
  drop = false;
  await page.getByLabel("6-digit code").fill(totp(totpSecret).generate());
  await page.getByRole("button", { name: /^Verify/ }).click();
  await expect(page).toHaveURL(LANDING, { timeout: PAGE_LOAD_MS });
});

// C172 review M1: in the server's HTML (before the page runs) Verify is off, so an early press cannot post the form as plain HTML and
// lose the code. The setup page (no enrollment yet) and /set-password (not ready yet) start off the same way.
test("the code page's Verify is off until the page runs", async ({ request }) => {
  const html = await (await request.get("/mfa")).text();
  expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*>Verify<\/button>/);
});

// C172 review M2: /set-password's own read of the user getting no answer keeps the page and says so; Save stays off (it was sent to /login)
test("a failed user read on the set-password page says so and keeps Save off", async ({ page }) => {
  const { email, password } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await page.route(/\/auth\/v1\/user$/, (route) => (route.request().method() === "GET" ? route.abort("connectionreset") : route.continue()));
  await page.goto("/set-password");
  await expect(page.getByRole("alert").filter({ hasText: "Could not check your sign-in right now. Reload the page to try again." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save password" })).toBeDisabled();
  await expect(page).toHaveURL(/\/set-password$/);
});

test("Sign out on the code page ends the session", async ({ page }) => {
  const { email, password } = owner();
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/set-password");
  await expect(page).toHaveURL(/\/login$/);
  // the code page itself (no proxy there) still sends a signed-out visitor to /login: no session is an answer (C172)
  await page.goto("/mfa");
  await expect(page).toHaveURL(/\/login$/);
});

test("a bad link goes to /login with a plain message", async ({ page }) => {
  for (const query of ["token_hash=not-a-real-token&type=recovery", "token_hash=x&type=magiclink", "type=invite"]) {
    await page.goto(`/auth/confirm?${query}`);
    await expect(page).toHaveURL(/\/login\?link=expired$/);
    await expect(page.getByRole("alert").filter({ hasText: "link has expired" })).toBeVisible();
  }
});

test("forgot password gives the same answer whether or not the email has an account", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  await page.getByLabel("Email").fill("nobody-here@example.com");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByText("If that email has an account, we sent a link.")).toBeVisible();
});

test.describe("members who need a link, a password or an authenticator", () => {
  const emails = ["e2e-enroll@example.com", "e2e-enroll-drop@example.com", "e2e-invited@example.com", "e2e-recover@example.com", "e2e-reset@example.com"];
  test.afterAll(async () => {
    for (const email of emails) await deleteUserByEmail(email);
  });

  test("first sign-in without an authenticator enrolls TOTP from the QR page and reaches the landing page", async ({ page }) => {
    const { email, password } = await createMember("e2e-enroll@example.com");
    await signIn(page, email, password);
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
    const secret = (await page.getByTestId("totp-secret").innerText()).trim();
    await submitCode(page, totp(secret).generate());
    await expect(page).toHaveURL(LANDING);
  });

  // C172: the setup page's read of the authenticators getting no answer is not a sign-out either
  test("a failed authenticator read on the setup page says so, and a reload sets it up", async ({ page }) => {
    const { email, password } = await createMember("e2e-enroll-drop@example.com");
    let drop = true;
    await page.route(/\/auth\/v1\/user$/, (route) => (drop && route.request().method() === "GET" ? route.abort("connectionreset") : route.continue()));
    await signIn(page, email, password);
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
    await expect(page.getByRole("alert").filter({ hasText: "Could not start setup right now. Reload the page to try again." })).toBeVisible();
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
    drop = false;
    await page.reload();
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  });

  test("an invited member sets a password, enrolls TOTP and reaches the landing page", async ({ page }) => {
    const email = "e2e-invited@example.com";
    await deleteUserByEmail(email);
    await clearMail(email);
    script("add-member", email, "staff");
    const link = await waitForTokenLink(email);

    await page.goto(link);
    await expect(page).toHaveURL(/\/set-password$/);
    await savePassword(page, randomPassword());
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
    const secret = (await page.getByTestId("totp-secret").innerText()).trim();
    await submitCode(page, totp(secret).generate());
    await expect(page).toHaveURL(LANDING);

    // The link works once.
    await page.goto(link);
    await expect(page).toHaveURL(/\/login\?link=expired$/);
  });

  test("a member with an authenticator recovers the password after entering a code", async ({ page }) => {
    const email = "e2e-recover@example.com";
    const { password } = await createMember(email);
    const secret = await enrollTotp(email, password);
    await clearMail(email);

    await page.goto("/login");
    await hydrated(page);
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(page.getByText("If that email has an account, we sent a link.")).toBeVisible();

    await page.goto(await waitForTokenLink(email));
    // Changing the password of an account with an authenticator needs the code first.
    await expect(page).toHaveURL(/\/mfa\?step=set-password$/);
    await submitCode(page, totp(secret).generate());
    await expect(page).toHaveURL(/\/set-password$/);
    const newPassword = randomPassword();
    await savePassword(page, newPassword);
    await expect(page).toHaveURL(LANDING);

    await page.context().clearCookies();
    await signIn(page, email, password);
    await expect(page.getByRole("alert").filter({ hasText: "Email or password is wrong" })).toBeVisible();
    await signIn(page, email, newPassword);
    await expect(page).toHaveURL(/\/mfa$/);
  });

  test("reset-mfa lets a member set up a new authenticator", async ({ page }) => {
    const email = "e2e-reset@example.com";
    const { password } = await createMember(email);
    await enrollTotp(email, password);
    expect(script("reset-mfa", email)).toContain("Removed 1 MFA factor");
    await signIn(page, email, password);
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
  });
});
