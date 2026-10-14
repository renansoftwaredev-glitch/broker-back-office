import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { clearPartnerSignInTries, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedEmailSender } from "./users";

// The partner portal (Task 94a; spec ledger design/partner-portal-spec.md): an owner starts the program on a funding client and adds a
// partner; the partner opens the emailed link (a scanner's GET before them does not use it up), presses Sign in and sees the empty home;
// signs out. An unknown email gets the same "Check your email" and no email. Every screen passes axe and fits 390 px. Email goes through the
// Resend mock (RESEND_MOCK_PORT; the app was started with RESEND_BASE_URL pointing at it).
const ownerEmail = "e2e-partners-owner@example.com";
const CLIENT = "E2E Partners";
const DOMAIN = "e2e-partners.example.test";
const PARTNER_EMAIL = "dana@lakeshore.example.com";
const SHOTS_DIR = "docs/screenshots/partners"; // untracked: never staged
let owner: Credentials;
let clientId = 0;
let resend: ResendMock;
let account: MockResendAccount;

async function fits(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
const linkIn = (text: string) => /https?:\/\/\S+\/partners\/[a-z0-9]+\/sign-in\/[A-Za-z0-9_-]{43}/.exec(text)?.[0] ?? null;

test.describe.serial("partner portal", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await clearPartnerSignInTries();
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000094", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    await seedEmailSender(clientId, { key: account.key, from: `office@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("an owner adds a partner; the partner signs in by the emailed link and sees the empty home", async ({ page, browser, request }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Partners", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Partners");
    await hydrated(page);
    await axe(page);

    // start the program (its name defaults to the client's)
    await expect(page.getByLabel("Program name")).toHaveValue(CLIENT);
    await page.getByRole("button", { name: "Start the program" }).click();
    await expect(page.getByText("Partners sign in at")).toBeVisible();
    await expect(page.getByText("No partners yet")).toBeVisible();

    // add a partner: the person gets an invite with a sign-in link
    const form = page.getByRole("region", { name: "Add a partner" });
    await form.getByLabel("Partner name").fill("Lakeshore Capital Advisors");
    await form.getByLabel("Type").selectOption({ label: "ISO or broker" });
    await form.getByLabel("Person's name").fill("Dana Whitfield");
    await form.getByLabel("Person's email").fill(PARTNER_EMAIL);
    await form.getByRole("button", { name: "Add and send sign-in link" }).click();
    await expect(form.getByRole("status")).toHaveText(`Partner added. We emailed ${PARTNER_EMAIL} a sign-in link. It works for 15 minutes.`);
    const row = page.getByRole("row").filter({ hasText: "Lakeshore Capital Advisors" });
    await expect(row).toContainText("P-0001");
    await expect(row).toContainText("Never");
    await expect(row).toContainText("Active");
    await axe(page);
    await shot(page, "staff-partners-1440");

    const invite = account.emails.find((e) => e.to.includes(PARTNER_EMAIL));
    expect(invite?.subject).toBe(`${CLIENT} added you as a partner`);
    const link = linkIn(invite!.text)!;
    expect(link).not.toBeNull();

    // a mail scanner opens the link first: that shows the button and uses nothing
    for (let i = 0; i < 2; i += 1) expect((await request.get(link)).status()).toBe(200);

    // the partner, on a phone, with no session
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();
    await phone.goto(link);
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText(`Sign in to ${CLIENT}`);
    await axe(phone);
    await fits(phone, 390);
    await shot(phone, "partner-link-390");
    await phone.getByRole("button", { name: "Sign in" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Welcome, Dana");
    await expect(phone.getByText("Your referrals will show here")).toBeVisible();
    await expect(phone.getByRole("region", { name: "Your details" })).toContainText("P-0001");
    expect(await phone.locator("main").innerText()).not.toMatch(/\$|%|fee|rate/i); // no amounts, fees or rates
    await axe(phone);
    await fits(phone, 390);
    await shot(phone, "partner-home-390");
    await phone.setViewportSize({ width: 1440, height: 900 });
    await shot(phone, "partner-home-1440");
    await phone.setViewportSize({ width: 390, height: 844 });

    // the same link does not work twice (another browser, with no session)
    const other = await browser.newContext();
    const again = await other.newPage();
    await again.goto(link);
    await again.getByRole("button", { name: "Sign in" }).click();
    await expect(again.getByRole("alert")).toHaveText("That sign-in link has expired or was already used. Enter your email for a new one.");
    await other.close();

    // sign out
    await phone.getByRole("button", { name: "Sign out" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Partner sign-in");
    await expect(phone.getByRole("status")).toHaveText("You are signed out.");
    await axe(phone);
    await shot(phone, "partner-sign-in-390");
    await context.close();

    // the staff side sees the sign-in, and the partner's page
    await page.reload();
    await expect(row).not.toContainText("Never");
    await row.getByRole("link", { name: "Lakeshore Capital Advisors" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital Advisors");
    await hydrated(page);
    await axe(page);
    await shot(page, "staff-partner-detail-1440");
    // focus never falls to the page (WCAG 2.4.3): Escape cancels back to Pause partner, and a finished pause lands on Resume partner
    await page.getByRole("button", { name: "Pause partner" }).click();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Pause partner" })).toBeFocused();
    await page.getByRole("button", { name: "Pause partner" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Pause partner" })).toBeFocused();
    await page.getByRole("button", { name: "Pause partner" }).click();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(page.getByRole("button", { name: "Resume partner" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Send a sign-in link" })).toBeDisabled();
  });

  test("an unknown email gets the same screen and no email; the owner edits the partner; the staff pages fit 390", async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding/partners`);
    const address = (await page.getByText(/\/partners\/[a-z0-9]+\/sign-in$/).innerText()).trim();
    const sent = account.emails.length;

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const visitor = await context.newPage();
    await visitor.goto(address);
    await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Partner sign-in");
    await axe(visitor);
    await shot(visitor, "partner-sign-in-1440");
    await visitor.getByLabel("Email").fill("nobody@example.com");
    await visitor.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Check your email");
    await expect(visitor.getByRole("status")).toHaveText("If this email belongs to a partner, a sign-in link is on its way. It works once, for 15 minutes.");
    expect(visitor.url()).not.toContain("nobody"); // the address is never put in the page's address
    await axe(visitor);
    await context.close();
    expect(account.emails.length).toBe(sent);

    // the owner edits the partner and its person
    await page.getByRole("link", { name: "Lakeshore Capital Advisors" }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital Advisors");
    await hydrated(page);
    const details = page.getByRole("region", { name: "Details" });
    await details.getByText("Edit details").click();
    await details.getByLabel("Partner name").fill("Lakeshore Capital");
    await details.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital");
    const signIn = page.getByRole("region", { name: "Sign-in" });
    await signIn.getByText("Edit person").click();
    await signIn.getByLabel("Person's email").fill("dana.w@lakeshore.example.com");
    await signIn.getByRole("button", { name: "Save person" }).click();
    await expect(signIn.getByRole("definition").filter({ hasText: "dana.w@lakeshore.example.com" })).toBeVisible();

    // the staff pages at 390
    await page.goto(`/clients/${clientId}/funding/partners`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByRole("list", { name: "Partners" })).toContainText("Lakeshore Capital");
    await fits(page, 390);
    await axe(page);
    await shot(page, "staff-partners-390");
    await page.getByRole("list", { name: "Partners" }).getByRole("link", { name: "Lakeshore Capital" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital");
    await fits(page, 390);
    await shot(page, "staff-partner-detail-390");
  });
});
