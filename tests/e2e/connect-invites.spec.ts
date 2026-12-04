import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { startGoogleMock } from "../integration/mocks/google";
import { APP_URL, GOOGLE_MOCK_PORT, GOOGLE_MOCK_URL, GOOGLE_TEST_CLIENT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa, openConnection } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Connect invite links (engine Task 69): an owner sends an invite link in two clicks ("Send an invite link", Copy); a signed-out browser
// opens it, sees the business and the provider and one button, and connects Google on Google's own page (the Google mock on
// GOOGLE_MOCK_PORT, with its Allow button); the owner's card then says it connected through the invite; the link works once.
const ownerEmail = "e2e-invites-owner@example.com";
const CLIENT = "E2E Invite Dental";
const SHOTS_DIR = "docs/screenshots/connect-invites"; // untracked: never staged
let owner: Credentials;
let clientId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// one card, as the owner sees it at this width
async function cardShot(card: Locator, name: string) {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: `${SHOTS_DIR}/${name}.png`, animations: "disabled" });
}
const googleCard = (page: Page) =>
  page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Google", exact: true }) });

test.describe.serial("connect invites", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner creates an invite, a signed-out browser opens it, sees the business name and one button, and the URL holds only the token", async ({ page, browser, context }) => {
    const google = await startGoogleMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    google.consent = "page"; // Google's own page, with its Allow button
    try {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/settings/connections`);
      await hydrated(page);
      const card = googleCard(page);
      await expect(card).toContainText("Or send the client a link to connect their own Google account. No password is shared.");
      await openConnection(card); // the invite waits under the row's Details (Task 98-4e)
      await cardShot(card, "connections-invite-before-1440");
      await card.getByRole("button", { name: "Send an invite link", exact: true }).click(); // click 1
      const field = card.getByLabel("Invite link for the client: works once, for 7 days");
      await expect(field).toBeFocused();
      await card.getByRole("button", { name: "Copy", exact: true }).click(); // click 2
      await expect(card.getByRole("form", { name: /invite link$/ }).getByRole("status")).toHaveText("Link copied.");
      const link = await field.inputValue();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
      // the app's own address and the token only: no client id, no name, nothing else
      expect(link).toMatch(new RegExp(`^${APP_URL}/c/[A-Za-z0-9_-]{43}$`));
      await axe(page);
      await cardShot(card, "connections-invite-link-1440");
      await page.setViewportSize({ width: 390, height: 844 });
      await cardShot(card, "connections-invite-link-390");

      // the client: another browser, never signed in, on a phone
      const client = await browser.newContext({ viewport: { width: 375, height: 812 } });
      const phone = await client.newPage();
      try {
        const opened = await phone.goto(link);
        expect(opened!.status()).toBe(200);
        expect(opened!.headers()["x-robots-tag"]).toContain("noindex");
        await expect(phone.getByRole("heading", { level: 1 })).toHaveText(`Connect Google for ${CLIENT}`);
        await expect(phone.getByText("This lets Funding desk send email from your Gmail and add events to your Google Calendar.")).toBeVisible();
        await expect(phone.getByRole("main").getByRole("button")).toHaveCount(1); // the dev overlay's own button sits outside main
        await expect(phone.getByText(ownerEmail)).toHaveCount(0);
        await expect(phone).toHaveTitle("Connect your account");
        await axe(phone);
        await shot(phone, "invite-page-375");
        await phone.setViewportSize({ width: 390, height: 844 });
        await shot(phone, "invite-page-390");
        await phone.setViewportSize({ width: 1440, height: 1000 });
        await shot(phone, "invite-page-1440");
        await phone.setViewportSize({ width: 375, height: 812 });

        await phone.getByRole("button", { name: "Continue to Google", exact: true }).click(); // the client's one click
        await expect(phone).toHaveURL(new RegExp(`^${GOOGLE_MOCK_URL}/o/oauth2/v2/auth\\?`));
        expect(google.authorizations.at(-1)).toMatchObject({ redirect_uri: `${APP_URL}/c/callback/google`, access_type: "offline", prompt: "consent" });
        await phone.getByRole("button", { name: "Allow", exact: true }).click(); // Google's own Allow
        await expect(phone).toHaveURL(`${APP_URL}/c/done?result=connected&provider=google`);
        await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Google is connected");
        await expect(phone.getByText("Thank you. You can close this page.")).toBeVisible();
        await axe(phone);
        await shot(phone, "invite-connected-375");

        // the link works once
        const again = await phone.goto(link);
        expect(again!.status()).toBe(404);
        await expect(phone.getByRole("heading", { level: 1 })).toHaveText("This link is no longer active");
        await expect(phone.getByText("Ask for a new one.")).toBeVisible();
        await axe(phone);
        await shot(phone, "invite-gone-375");

        // what the client reads when a try did not connect: the same link works again (review I1, I3)
        await phone.goto("/c/done?result=retry&provider=google");
        await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Google is not connected");
        await expect(phone.getByText(/^This try took too long or was started again somewhere else\./)).toBeVisible();
        await axe(phone);
        await shot(phone, "invite-retry-375");
        await phone.goto("/c/done?result=scopes&provider=google");
        await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Google was not allowed to do anything");
        await shot(phone, "invite-scopes-375");
      } finally {
        await client.close();
      }

      // the owner's card says it connected through the invite
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.reload();
      await hydrated(page);
      await expect(card).toContainText("Connected");
      await openConnection(card);
      await expect(card).toContainText(new RegExp(`Connected through the invite on [A-Z][a-z]{2} \\d{1,2} \\(${google.accountEmail.replace(".", "\\.")}\\)\\.`));
      await expect(card.getByRole("button", { name: "Send an invite link", exact: true })).toBeVisible();
      await cardShot(card, "connections-invite-used-1440");
    } finally {
      await google.close();
    }
  });

  test("an open invite says so on the card and can be cancelled, and the cancelled link is dead", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const card = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stripe", exact: true }) });
    await openConnection(card);
    await card.getByRole("button", { name: "Send an invite link", exact: true }).click();
    const link = await card.getByLabel("Invite link for the client: works once, for 7 days").inputValue();
    await page.reload();
    await hydrated(page);
    await openConnection(card);
    await expect(card).toContainText(/Invite sent on [A-Z][a-z]{2} \d{1,2}, not used yet\. It works until [A-Z][a-z]{2} \d{1,2}\./);
    await cardShot(card, "connections-invite-open-390");
    await card.getByRole("button", { name: "Cancel the invite", exact: true }).click();
    await expect(card.getByRole("form", { name: /invite link$/ }).getByRole("status")).toHaveText("The invite is cancelled. Its link no longer works.");
    await expect(card.getByRole("button", { name: "Send an invite link", exact: true })).toBeVisible();
    await axe(page);
    expect((await page.request.get(link)).status()).toBe(404);
  });
});
