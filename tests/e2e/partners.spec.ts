import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS, signAndAgree } from "./helpers";
import { clearPartnerSignInTries, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedEmailSender, seedKnownContact, seedPaidReferralFee, setDealValues } from "./users";

// The partner portal (Task 94a; spec ledger design/partner-portal-spec.md): an owner starts the program on a funding client and adds a
// partner; the partner opens the emailed link (a scanner's GET before them does not use it up), presses Sign in and sees the empty home;
// signs out. An unknown email gets the same "Check your email" and no email. Every screen passes axe and fits 390 px. Email goes through the
// Resend mock (RESEND_MOCK_PORT; the app was started with RESEND_BASE_URL pointing at it).
const ownerEmail = "e2e-partners-owner@example.com";
const CLIENT = "E2E Partners";
const DOMAIN = "e2e-partners.example.test";
const PARTNER_EMAIL = "dana@lakeshore.example.com";
const SHOTS_DIR = "docs/screenshots/partners"; // untracked: never staged
const SHOTS_94B = "docs/screenshots/partners-94b"; // untracked: never staged
const SHOTS_94C = "docs/screenshots/partners-94c"; // untracked: never staged
const SHOTS_94D = "docs/screenshots/partners-94d"; // untracked: never staged
const SHOTS_94E = "docs/screenshots/partners-94e"; // untracked: never staged
const SHOTS_927 = "docs/screenshots/partners-92-7"; // untracked: never staged
const MARCUS = "marcus@northgate.example.net";
const PRIYA = "priya@meridianbooks.example.com";
const MARIA = "maria@gonzalezlandscaping.example.com";
const KNOWN_EMAIL = "kim@ortegaplumbing.example.com";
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
async function shot94b(page: Page, name: string) {
  mkdirSync(SHOTS_94B, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_94B}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot94c(page: Page, name: string) {
  mkdirSync(SHOTS_94C, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_94C}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot94d(page: Page, name: string) {
  mkdirSync(SHOTS_94D, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_94D}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot927(page: Page, name: string) {
  mkdirSync(SHOTS_927, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_927}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot94e(page: Page, name: string) {
  mkdirSync(SHOTS_94E, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_94E}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
const linkIn = (text: string) => /https?:\/\/\S+\/partners\/[a-z0-9]+\/sign-in\/[A-Za-z0-9_-]{43}/.exec(text)?.[0] ?? null;

// Task 98-3 (92-7 carry): Add a partner opens its form under the header, never always open
async function addPartner(page: Page) {
  const panel = page.getByRole("region", { name: "Add a partner" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Add a partner" }).click();
  await expect(panel).toBeVisible();
  return panel;
}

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
    await expect(page.getByRole("region", { name: "Add a partner" })).toHaveCount(0); // Task 98-3: the form is never always open
    const form = await addPartner(page);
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
    // by its words: Next adds an empty alert of its own (its route announcer) once the page has moved, sooner or later under load (Task 92-12)
    await expect(again.getByRole("alert").filter({ hasText: "That sign-in link has expired" })).toHaveText(
      "That sign-in link has expired or was already used. Enter your email for a new one.",
    );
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
    // the partner's page loads: its loading state ("Partner") gives way to its data, which under a full run's load passed 5 s (Task 92-12)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital Advisors", { timeout: PAGE_LOAD_MS });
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
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital Advisors", { timeout: PAGE_LOAD_MS });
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
    await expect(page.getByRole("table", { name: "Partners" })).toContainText("Lakeshore Capital"); // Task 98-3: stacked rows of a data list
    await fits(page, 390);
    await axe(page);
    await shot(page, "staff-partners-390");
    await page.getByRole("table", { name: "Partners" }).getByRole("link", { name: "Lakeshore Capital" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lakeshore Capital");
    await fits(page, 390);
    await shot(page, "staff-partner-detail-390");
  });

  // Task 94b (spec §9): a partner refers a business on the form (a refusal keeps the entries), the owner confirms by the emailed button,
  // a known contact becomes a claim staff decide, the partner's list stays in words and their own, and a business owner sends their own
  // details on the partner's link. Every screen passes axe and fits 390 px; no page a partner or owner sees carries the deal value.
  test("a partner refers businesses; the owner confirms; staff give credit for a known contact", async ({ page, browser }) => {
    test.setTimeout(180_000);
    await seedKnownContact(clientId, KNOWN_EMAIL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding/partners`);
    await hydrated(page);
    const add = await addPartner(page);
    await add.getByLabel("Partner name").fill("Meridian Books");
    await add.getByLabel("Type").selectOption({ label: "Accountant or bookkeeper" });
    await add.getByLabel("Person's name").fill("Priya Raman");
    await add.getByLabel("Person's email").fill(PRIYA);
    await add.getByRole("button", { name: "Add and send sign-in link" }).click();
    await expect(add.getByRole("status")).toContainText("Partner added.");
    const invite = account.emails.find((e) => e.to.includes(PRIYA))!;

    // the partner, on a phone
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();
    await phone.goto(linkIn(invite.text)!);
    await phone.getByRole("button", { name: "Sign in" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Welcome, Priya");
    const portal = phone.getByRole("navigation", { name: "Partner portal" });
    await phone.goto(phone.url().replace(/(\/partners\/[a-z0-9]+).*$/, "$1/refer")); // broker P1: Refer a business left the menu for Send a file; the page stays
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Refer a business");
    await hydrated(phone);
    await axe(phone);
    await fits(phone, 390);

    // without the consent tick: refused, the entries kept, focus on the first field to fix
    await phone.getByLabel("First name").fill("Maria");
    await phone.getByLabel("Last name").fill("Gonzalez");
    await phone.getByLabel("Business name").fill("Gonzalez Landscaping");
    await phone.getByLabel("Email", { exact: true }).fill(MARIA);
    await phone.getByLabel("Phone", { exact: true }).fill("(312) 555-0142");
    await phone.getByLabel("What are the funds for?").selectOption("Equipment");
    await phone.getByLabel("Notes (optional)").fill("Best after 3 PM");
    await phone.getByLabel("This is a business, and the person I am referring owns or runs it.").check();
    await phone.getByRole("button", { name: "Send referral" }).click();
    await expect(phone.getByText("Tick this box to say they agreed to hear from us")).toBeVisible();
    await expect(phone.getByLabel(/^The owner asked me to refer them/)).toBeFocused();
    await expect(phone.getByLabel("Business name")).toHaveValue("Gonzalez Landscaping");
    await expect(phone.getByLabel("Notes (optional)")).toHaveValue("Best after 3 PM");
    await axe(phone);
    await shot94b(phone, "partner-refer-refused-390");
    await phone.getByLabel(/^The owner asked me to refer them/).check();
    await phone.getByRole("button", { name: "Send referral" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("My referrals");
    await expect(phone.getByRole("status")).toHaveText("Referral sent. If we need the owner to confirm, we'll email them.");
    await expect(phone.getByRole("list", { name: "Referrals" })).toContainText("Gonzalez Landscaping");
    await expect(phone.getByRole("list", { name: "Referrals" })).toContainText("Received");

    // the same partner refers a business the client already knows: a claim, and still "Received"
    await phone.goto(phone.url().replace(/(\/partners\/[a-z0-9]+).*$/, "$1/refer")); // broker P1: Refer a business left the menu for Send a file; the page stays
    await hydrated(phone);
    await phone.getByLabel("First name").fill("Kim");
    await phone.getByLabel("Last name").fill("Ortega");
    await phone.getByLabel("Business name").fill("Ortega Plumbing");
    await phone.getByLabel("Email", { exact: true }).fill(KNOWN_EMAIL);
    await phone.getByLabel("Phone", { exact: true }).fill("(312) 555-0143");
    await phone.getByLabel("What are the funds for?").selectOption("Payroll");
    await phone.getByLabel("This is a business, and the person I am referring owns or runs it.").check();
    await phone.getByLabel(/^The owner asked me to refer them/).check();
    await phone.getByRole("button", { name: "Send referral" }).click();
    await expect(phone.getByRole("list", { name: "Referrals" }).getByRole("listitem")).toHaveCount(2);
    await expect(phone.getByRole("list", { name: "Referrals" }).getByRole("listitem").filter({ hasText: "Ortega Plumbing" })).toContainText("Received");
    // Task 92-7 (C38): the search is posted and kept in a cookie: the address never carries the name
    await hydrated(phone);
    await phone.getByRole("searchbox", { name: "Search by name or business" }).fill("Ortega");
    await phone.getByRole("button", { name: "Search" }).click();
    await expect(phone.getByRole("list", { name: "Referrals" }).getByRole("listitem")).toHaveCount(1);
    expect(phone.url()).not.toMatch(/Ortega|q=/);
    await expect(phone.getByRole("searchbox", { name: "Search by name or business" })).toHaveValue("Ortega");
    await shot927(phone, "partner-referrals-search-390");
    await phone.getByRole("searchbox", { name: "Search by name or business" }).fill("");
    await phone.getByRole("button", { name: "Search" }).click();
    await expect(phone.getByRole("list", { name: "Referrals" }).getByRole("listitem")).toHaveCount(2);

    // acceptance 9: the deal value never reaches the partner's pages; acceptance 4: nothing in the address widens the list
    await setDealValues(clientId, 7654321);
    await phone.goto(`${new URL(phone.url()).pathname}?partner=1&partner_id=1&q=`);
    await expect(phone.getByRole("list", { name: "Referrals" }).getByRole("listitem")).toHaveCount(2);
    const html = await phone.content();
    expect(html).not.toMatch(/76,543|7654321|76543\.21/);
    expect(await phone.locator("main").innerText()).not.toMatch(/\$|%|\bfees?\b|\brates?\b|New Application/i);
    await axe(phone);
    await fits(phone, 390);
    await shot94b(phone, "partner-referrals-390");
    await phone.setViewportSize({ width: 1440, height: 900 });
    await shot94b(phone, "partner-referrals-1440");
    await portal.getByRole("link", { name: "Home" }).click();
    await expect(phone.getByRole("region", { name: "Your referrals" })).toContainText("This month: 2 sent, 0 funded");
    await axe(phone);
    await shot94b(phone, "partner-home-1440");
    await phone.setViewportSize({ width: 390, height: 844 });
    await fits(phone, 390);
    await shot94b(phone, "partner-home-390");
    const refLink = (await phone.getByText(/\/partners\/[a-z0-9]+\/r\/[a-z0-9]{16}$/).innerText()).trim();
    await phone.goto(phone.url().replace(/(\/partners\/[a-z0-9]+).*$/, "$1/refer")); // broker P1: Refer a business left the menu for Send a file; the page stays
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Refer a business");
    await shot94b(phone, "partner-refer-390");
    await phone.setViewportSize({ width: 1440, height: 900 });
    await shot94b(phone, "partner-refer-1440");
    await context.close();

    // the owner confirms by the emailed button (a new contact only; the known one got no email)
    expect(account.emails.filter((e) => e.to.includes(KNOWN_EMAIL))).toEqual([]);
    const asked = account.emails.find((e) => e.to.includes(MARIA))!;
    expect(asked.subject).toBe(`Please confirm: Meridian Books referred you to ${CLIENT}`);
    const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const ownerPage = await ownerContext.newPage();
    await ownerPage.goto(/https?:\/\/\S+\/partners\/[a-z0-9]+\/confirm\/[A-Za-z0-9_-]{43}/.exec(asked.text)![0]);
    await expect(ownerPage.getByRole("heading", { level: 1 })).toHaveText(`Hear from ${CLIENT} about funding`);
    await axe(ownerPage);
    await fits(ownerPage, 390);
    await shot94b(ownerPage, "owner-confirm-390");
    await ownerPage.getByRole("button", { name: "Yes, contact me" }).click();
    await expect(ownerPage.getByRole("heading", { level: 1 })).toHaveText("Thank you");

    // a business owner sends their own details on the partner's link
    await ownerPage.goto(refLink);
    await expect(ownerPage.getByRole("heading", { level: 1 })).toHaveText(`Meridian Books referred you to ${CLIENT}`);
    await hydrated(ownerPage);
    await axe(ownerPage);
    await fits(ownerPage, 390);
    await shot94b(ownerPage, "referral-link-390");
    await ownerPage.setViewportSize({ width: 1440, height: 900 });
    await shot94b(ownerPage, "referral-link-1440");
    await ownerPage.getByLabel("Your first name").fill("Tom");
    await ownerPage.getByLabel("Your last name").fill("Brown");
    await ownerPage.getByLabel("Business name").fill("Brightline Logistics");
    await ownerPage.getByLabel("Email", { exact: true }).fill("tom@brightline.example.com");
    await ownerPage.getByLabel("Phone", { exact: true }).fill("(312) 555-0144");
    await ownerPage.getByLabel("What are the funds for?").selectOption("Vehicles");
    await ownerPage.getByLabel("I own or run this business, and I am asking about funding for the business.").check();
    await ownerPage.getByLabel(/^I agree that/).check();
    await ownerPage.getByRole("button", { name: "Send my details" }).click();
    await expect(ownerPage.getByRole("heading", { level: 1 })).toHaveText("Thank you");
    expect(await ownerPage.content()).not.toMatch(/7654321|76,543/);
    await ownerContext.close();

    // staff: the claim, then the partner's referrals and the chip on the deal
    await page.reload();
    const claims = page.getByRole("region", { name: "Referrals to check" });
    await expect(claims).toContainText("Ortega Plumbing");
    await hydrated(page);
    await axe(page);
    await shot94b(page, "staff-partners-claims-1440");
    await expect(page.getByText("Every referral alerts the owners and admins here in the app.")).toBeVisible();
    await expect(page.getByText(/^No email account is connected/)).toHaveCount(0); // Task 98-3: one notice at a time
    await claims.getByRole("button", { name: "Give Meridian Books credit for Ortega Plumbing" }).click();
    await expect(claims.getByRole("status")).toHaveText("Meridian Books gets credit for Ortega Plumbing.");
    await expect(page.getByRole("heading", { name: "Referrals to check" })).toBeFocused();
    await expect(claims).toContainText("Nothing to check.");
    await page.getByRole("row").filter({ hasText: "Meridian Books" }).getByRole("link", { name: "Meridian Books" }).click();
    const referrals = page.getByRole("table", { name: "Referrals from Meridian Books" }); // Task 98-3: a data list
    await expect(referrals.getByRole("rowheader")).toHaveCount(3);
    await expect(referrals.getByRole("row").filter({ hasText: "Gonzalez Landscaping" })).toContainText("Owner agreed to be contacted");
    await expect(referrals.getByRole("row").filter({ hasText: "Brightline Logistics" })).toContainText("Waiting for the owner to confirm"); // double opt-in (EN210)
    await expect(referrals.getByRole("row").filter({ hasText: "Ortega Plumbing" })).toContainText("Already a contact: no confirmation asked");
    await expect(referrals.getByRole("row").filter({ hasText: "Ortega Plumbing" })).toContainText("For: Payroll"); // Task 92-7 (C59)
    await axe(page);
    await shot94b(page, "staff-partner-referrals-1440");
    await shot927(page, "staff-partner-referrals-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot927(page, "staff-partner-referrals-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94b(page, "staff-partner-referrals-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await referrals.getByRole("link", { name: "Gonzalez Landscaping" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gonzalez Landscaping");
    await expect(page.getByRole("link", { name: "Referred by Meridian Books" })).toBeVisible();
  });

  // Task 94c (spec §10; fix round 1: EN212b, review I1): the starter agreements and W-9 become the client's templates; a partner starts on
  // no commission and sees the agreement only; staff switch them to commission and send both; the partner gives their taxpayer ID in the
  // portal (never in a document) and signs both; staff see Signed and the last 4 only, and reveal it through the vault's dialog. Every
  // portal page fits 390 px with its four links visible.
  test("a partner signs the agreement and the W-9; the taxpayer ID goes only into the vault", async ({ page, browser }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding/partners`);
    await hydrated(page);
    await page.getByText("Partner agreement and W-9", { exact: true }).click();
    await page.getByRole("button", { name: "Add the starter documents" }).click();
    await expect(page.getByRole("status").filter({ hasText: "starter agreements" })).toHaveText(
      "The starter agreements and W-9 were added as templates and chosen. Have your lawyer review them before you send them.",
    );
    await expect(page.getByLabel("Partner agreement (earns commission)").locator("option:checked")).toHaveText("Partner agreement (starter)");
    await expect(page.getByLabel("Partner agreement (no commission)").locator("option:checked")).toHaveText("Partner agreement, no commission (starter)");
    await expect(page.getByLabel("W-9 (earns commission only)").locator("option:checked")).toHaveText("W-9 tax form (starter)");
    await axe(page);
    await shot94c(page, "staff-partners-documents-1440");
    const add = await addPartner(page);
    await expect(add.getByRole("radio", { name: "No" })).toBeChecked(); // EN212b: no commission unless said
    await add.getByLabel("Partner name").fill("Northgate Growth");
    await add.getByLabel("Type").selectOption({ label: "Agency or consultant" });
    await add.getByLabel("Person's name").fill("Marcus Bell");
    await add.getByLabel("Person's email").fill(MARCUS);
    await add.getByRole("button", { name: "Add and send sign-in link" }).click();
    await expect(add.getByRole("status")).toContainText("Partner added.");
    const invite = account.emails.find((e) => e.to.includes(MARCUS))!;
    const code = /\/partners\/([a-z0-9]+)\//.exec(invite.text)![1]!;

    // no commission: the agreement only, no W-9 and no taxpayer ID
    await page.getByRole("row").filter({ hasText: "Northgate Growth" }).getByRole("link", { name: "Northgate Growth" }).click();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Details" }).getByRole("definition").nth(3)).toHaveText("No");
    const documents = page.getByRole("region", { name: "Documents" });
    await expect(documents.getByRole("listitem")).toHaveCount(1);
    await expect(documents).toContainText("This partner earns no commission");
    await shot94c(page, "staff-partner-documents-unpaid-1440");

    // the partner, on a phone: every portal link fits at 390 px, the current one marked
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();
    await phone.goto(linkIn(invite.text)!);
    await phone.getByRole("button", { name: "Sign in" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Welcome, Marcus");
    const portal = phone.getByRole("navigation", { name: "Partner portal" });
    for (const [name, path, shotName] of [
      ["Home", "", "portal-home-390"],
      ["Send a file", "/send", "portal-send-390"], // broker P1: in place of Refer a business
      ["My referrals", "/referrals", "portal-referrals-390"],
      ["Documents", "/documents", "portal-documents-unpaid-390"],
    ] as const) {
      await portal.getByRole("link", { name }).click();
      await expect(phone).toHaveURL(new RegExp(`/partners/${code}${path}$`));
      for (const link of await portal.getByRole("link").all()) await expect(link).toBeInViewport();
      await expect(portal.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      await fits(phone, 390);
      await axe(phone);
      await shot94c(phone, shotName);
    }
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Your documents");
    await expect(phone.getByRole("region", { name: "Partner agreement" })).toContainText("Not sent yet");
    await expect(phone.getByRole("region", { name: "W-9 tax form" })).toHaveCount(0);

    // staff switch Northgate to commission: the W-9 step appears, and they send both
    await page.getByRole("region", { name: "Details" }).getByText("Change commission").click();
    await page.getByRole("region", { name: "Details" }).getByRole("radio", { name: "Yes" }).check();
    await page.getByRole("region", { name: "Details" }).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("region", { name: "Details" }).getByRole("definition").nth(3)).toHaveText("Yes");
    const agreementRow = documents.getByRole("listitem").filter({ hasText: "Partner agreement" });
    const w9Row = documents.getByRole("listitem").filter({ hasText: "W-9 tax form" });
    await expect(agreementRow).toContainText("Not sent yet");
    await documents.getByRole("button", { name: "Send the agreement" }).click();
    await expect(agreementRow).toContainText(/Sent \w{3} \d{1,2}, \d{4} to /);
    await expect(agreementRow).toContainText(MARCUS); // the signer the request went to (review I2)
    await documents.getByRole("button", { name: "Send the W-9" }).click();
    await expect(w9Row).toContainText(MARCUS);
    await expect(documents).toContainText("Not given yet.");

    // the partner: home says what is waiting
    await portal.getByRole("link", { name: "Home" }).click();
    await expect(phone.getByText("You have 2 documents to sign.")).toBeVisible();
    await phone.getByRole("link", { name: "Open your documents" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Your documents");
    await hydrated(phone);
    await expect(phone.getByRole("region", { name: "Partner agreement" })).toContainText("Ready to sign");
    await expect(phone.getByRole("region", { name: "W-9 tax form" })).toContainText("Save your taxpayer ID first.");
    await axe(phone);
    await fits(phone, 390);
    await shot94c(phone, "partner-documents-390");
    await phone.setViewportSize({ width: 1440, height: 900 });
    await shot94c(phone, "partner-documents-1440");
    await phone.setViewportSize({ width: 390, height: 844 });

    // the agreement: signed through the e-sign
    await phone.getByRole("button", { name: "Sign the agreement" }).click();
    await expect(phone).toHaveURL(/\/s\/[A-Za-z0-9_-]{43}$/);
    await hydrated(phone);
    await shot94c(phone, "partner-sign-agreement-390");
    await phone.getByLabel(/I agree to use electronic records/).check();
    await phone.getByLabel(/^Partner business name, page \d+$/).fill("Northgate Growth LLC");
    await phone.getByLabel("Type your name").fill("Marcus Bell");
    await signAndAgree(phone);
    await expect(phone.getByRole("status").first()).toHaveText("Thank you. You signed this document.");

    // the taxpayer ID: a refused one is not shown back; a saved one is never on the page
    await phone.goto(`/partners/${code}/documents`);
    await hydrated(phone);
    await expect(phone.getByRole("region", { name: "Partner agreement" })).toContainText("Signed");
    const w9 = phone.getByRole("region", { name: "W-9 tax form" });
    await w9.getByLabel("Employer ID number (EIN)").check();
    await w9.getByLabel("The number, 9 digits").fill("12-345");
    await w9.getByRole("button", { name: "Save taxpayer ID" }).click();
    await expect(w9.getByRole("alert")).toHaveText("Enter the 9 digits of the number.");
    await expect(w9.getByLabel("The number, 9 digits")).toBeFocused();
    await expect(w9.getByLabel("The number, 9 digits")).toHaveValue("");
    await expect(w9.getByLabel("Employer ID number (EIN)")).toBeChecked();
    await axe(phone);
    await shot94c(phone, "partner-documents-tin-refused-390");
    await w9.getByLabel("The number, 9 digits").fill("12-3456789");
    await w9.getByRole("button", { name: "Save taxpayer ID" }).click();
    await expect(phone.getByRole("status")).toHaveText("Taxpayer ID saved.");
    expect(phone.url()).not.toMatch(/3456789/);
    expect(await phone.content()).not.toMatch(/3456789|6789/);
    await expect(w9).toContainText("On file (EIN), stored encrypted.");
    await axe(phone);
    await fits(phone, 390);
    await shot94c(phone, "partner-documents-tin-saved-390");

    // the W-9: signed, with no taxpayer ID on it
    await w9.getByRole("button", { name: "Sign the W-9" }).click();
    await expect(phone).toHaveURL(/\/s\/[A-Za-z0-9_-]{43}$/);
    await hydrated(phone);
    expect(await phone.content()).not.toMatch(/3456789/);
    await shot94c(phone, "partner-sign-w9-390");
    await phone.getByLabel(/I agree to use electronic records/).check();
    await phone.getByLabel(/^Name as shown on your income tax return, page \d+$/).fill("Marcus Bell");
    await phone.getByLabel(/^Tax classification: .*, page \d+$/).fill("LLC (S corporation)");
    await phone.getByLabel(/^Address \(number, street, and apt\. or suite\), page \d+$/).fill("200 Harbor Way");
    await phone.getByLabel(/^City, state and ZIP code, page \d+$/).fill("Miami, FL 33101");
    await phone.getByLabel("Type your name").fill("Marcus Bell");
    await signAndAgree(phone);
    await expect(phone.getByRole("status").first()).toHaveText("Thank you. You signed this document.");
    await phone.goto(`/partners/${code}/documents`);
    await expect(phone.getByRole("region", { name: "W-9 tax form" }).getByText("Signed", { exact: true })).toBeVisible();
    expect(await phone.locator("main").innerText()).not.toMatch(/\$|%|\bfees?\b|\brates?\b/i); // no amounts, fees or rates
    await axe(phone);
    await fits(phone, 390);
    await shot94c(phone, "partner-documents-done-390");
    await phone.setViewportSize({ width: 1440, height: 900 });
    await shot94c(phone, "partner-documents-done-1440");

    // Task 94d: the program rate; a paid fee from Northgate's referral makes a line; staff approve it and record the payout; the partner
    // reads amounts and words only (never the rate, the fee, its base or the deal value)
    const partnerUrl = page.url();
    await page.goto(`/clients/${clientId}/funding/partners/commissions`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Commissions");
    await hydrated(page);
    const rate = page.getByRole("region", { name: "Program rate" });
    await expect(rate).toContainText("Now: No rate set");
    await rate.getByRole("textbox", { name: "Percent" }).fill("10");
    await rate.getByRole("button", { name: "Save rate" }).click();
    await expect(rate).toContainText("Now: 10% of the fee");
    // fix round 1 (m2): the partner's Earnings before anything is earned
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.goto(`/partners/${code}/earnings`);
    await expect(phone.getByText("No earnings yet")).toBeVisible();
    await axe(phone);
    await fits(phone, 390);
    await shot94d(phone, "partner-earnings-empty-390");
    await seedPaidReferralFee(clientId, "Northgate Growth", "Harbor Street Bakery", 2_500_000, 98_765_432); // a $2,500.00 fee
    await page.reload();
    await hydrated(page);
    const toApprove = page.getByRole("region", { name: "To approve" });
    const line = toApprove.getByRole("row").filter({ hasText: "Harbor Street Bakery" }); // Task 98-3: data lists
    await expect(line).toContainText("$250.00");
    await expect(line).toContainText("To approve");
    await axe(page);
    await shot94d(page, "staff-commissions-to-approve-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-commissions-to-approve-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    // fix round 1 (I3): cancelling asks why and says what changes; Keep it changes nothing
    await line.getByRole("button", { name: "Cancel line: Northgate Growth's line for Harbor Street Bakery" }).click();
    await expect(line).toContainText("Cancel Northgate Growth's line for Harbor Street Bakery of $250.00? The partner sees it as Cancelled");
    await expect(line.getByLabel("Why (only your team sees this)")).toBeFocused();
    await line.getByRole("button", { name: "Keep it" }).click();
    await expect(line.getByRole("button", { name: "Cancel line: Northgate Growth's line for Harbor Street Bakery" })).toBeFocused();
    await line.getByRole("button", { name: "Cancel line: Northgate Growth's line for Harbor Street Bakery" }).click();
    await line.getByLabel("Why (only your team sees this)").fill("Entered by mistake");
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-commissions-cancel-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot94d(page, "staff-commissions-cancel-1440");
    await line.getByRole("button", { name: "Cancel the line" }).click();
    await expect(toApprove).toContainText("Nothing to approve.");
    // fix round 1 (I2): the paid fee with no live line can be caught up, with a reason
    const missing = page.getByRole("region", { name: "Paid fees with no commission line" });
    // Task 92-7 (C55): a line staff cancelled is set apart with its reason, folded away
    await expect(missing.getByRole("table", { name: "Paid fees with no commission line" })).toHaveCount(0);
    await expect(missing).not.toContainText("The fee was paid before the partner got credit"); // fix round 1 (m3): not true of a cancelled line
    await missing.getByText("Lines your team cancelled (1)").click();
    const cancelledLines = missing.getByRole("table", { name: "Lines your team cancelled" });
    await expect(cancelledLines).toContainText("Harbor Street Bakery");
    await expect(cancelledLines).toContainText("Cancelled: Entered by mistake");
    await axe(page);
    await shot927(page, "staff-commissions-cancelled-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot927(page, "staff-commissions-cancelled-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await missing.getByRole("button", { name: "Add the line: Northgate Growth's line for Harbor Street Bakery" }).click();
    await missing.getByLabel("Why (only your team sees this)").fill("Cancelled by mistake");
    await shot94d(page, "staff-commissions-catch-up-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-commissions-catch-up-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await missing.getByRole("button", { name: "Add the line", exact: true }).click();
    await expect(missing).toHaveCount(0);
    await expect(line).toContainText("Why: Cancelled by mistake");
    await expect(line).toContainText("$250.00");
    await line.getByRole("button", { name: "Approve Northgate Growth's line for Harbor Street Bakery" }).click();
    await expect(toApprove).toContainText("Nothing to approve.");
    const ready = page.getByRole("region", { name: "Ready to pay" });
    await expect(ready).toContainText("Ready for payouts");
    await axe(page);
    await shot94d(page, "staff-commissions-ready-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-commissions-ready-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    const payout = ready.getByRole("form", { name: "Record a payout to Northgate Growth" });
    await payout.getByLabel("How").selectOption({ label: "Check" });
    await payout.getByLabel("Reference (optional)").fill("Check 1042");
    await payout.getByRole("button", { name: "Record payout of $250.00" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Payout of" })).toHaveText("Payout of $250.00 to Northgate Growth recorded.");
    await expect(ready).toContainText("Nothing to pay.");
    const payouts = page.getByRole("region", { name: "Payouts" });
    await expect(payouts.getByRole("row").filter({ hasText: "Northgate Growth" })).toContainText("Check 1042");
    await expect(payouts).toContainText("$250.00");
    // fix round 1 (I1): a payout recorded by mistake is voided with a reason; its line is ready to pay again
    const recorded = payouts.getByRole("row").filter({ hasText: "Check 1042" });
    await recorded.getByRole("button", { name: "Void payout: $250.00 payout to Northgate Growth" }).click();
    await recorded.getByLabel("Why (only your team sees this)").fill("The check bounced");
    await shot94d(page, "staff-commissions-void-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-commissions-void-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await recorded.getByRole("button", { name: "Void the payout" }).click();
    await expect(recorded).toContainText("Voided");
    await expect(page.getByText("Payout of $250.00 to Northgate Growth recorded.")).toHaveCount(0); // re-review n1: no banner for a voided payout
    await expect(recorded).toContainText("The check bounced");
    await expect(payouts).toContainText(`Paid in ${new Date().getFullYear()}: $0.00`);
    await expect(ready).toContainText("Ready for payouts");
    await ready.getByRole("form", { name: "Record a payout to Northgate Growth" }).getByLabel("Reference (optional)").fill("Check 1043");
    await ready.getByRole("button", { name: "Record payout of $250.00" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Payout of" })).toHaveText("Payout of $250.00 to Northgate Growth recorded.");
    await expect(payouts).toContainText(`Paid in ${new Date().getFullYear()}: $250.00`);
    await axe(page);
    await shot94d(page, "staff-commissions-paid-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-commissions-paid-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    const yearEnd = await page.request.get(`/clients/${clientId}/funding/partners/commissions/year-end?year=${new Date().getFullYear()}`);
    expect(yearEnd.status()).toBe(200);
    expect(await yearEnd.text()).toMatch(/\r\nNorthgate Growth,P-\d{4},250\.00,1,Yes\r\n/);

    // the partner's Earnings: a fifth portal link, amounts and words only
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.goto(`/partners/${code}`);
    await portal.getByRole("link", { name: "Earnings" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Earnings");
    for (const link of await portal.getByRole("link").all()) await expect(link).toBeInViewport();
    const statement = phone.getByRole("region", { name: "Statement" });
    await expect(statement).toContainText("Harbor Street Bakery");
    await expect(statement).toContainText("$250.00");
    await expect(statement).toContainText("Paid");
    await expect(phone.getByRole("region", { name: "Payments to you" }).getByRole("listitem")).toHaveCount(1); // the voided payout is not shown
    await expect(statement).toContainText("Cancelled");
    const earningsText = await phone.locator("main").innerText();
    expect(earningsText).not.toMatch(/%|\bfees?\b|\brates?\b|\bbase\b|2,500|25,000|987,654|Check 104|bounced|mistake/i); // EN182: never the rate, the fee, its base, the deal value or the reference
    await axe(phone);
    await fits(phone, 390);
    await shot94d(phone, "partner-earnings-390");
    await phone.setViewportSize({ width: 1440, height: 900 });
    await shot94d(phone, "partner-earnings-1440");
    const csv = await phone.request.get(`/partners/${code}/earnings/statement`);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    const csvText = await csv.text();
    expect(csvText).toContain("Harbor Street Bakery,250.00,Paid,");
    expect(csvText).not.toMatch(/fee|rate|base|2500|25000|98765432|Check 104|bounced|mistake/i);
    await context.close();

    // staff: the partner's Commission card, and the Documents column on Partners
    await page.goto(partnerUrl);
    await hydrated(page);
    const card = page.getByRole("region", { name: "Commission" });
    await expect(card).toContainText("Rate: 10% of the fee (the program rate)");
    await expect(card).toContainText("Payouts can be recorded.");
    await expect(card.getByRole("row").filter({ hasText: "Harbor Street Bakery" }).first()).toContainText("Paid");
    // fix round 1 (I2): a plus or minus adjustment with a reason only staff see
    await card.getByText("Add an adjustment").click();
    await card.getByRole("textbox", { name: "Amount in dollars" }).fill("50");
    await card.getByRole("textbox", { name: "Why (only your team sees this)" }).fill("Bonus for the first referral");
    await card.getByRole("button", { name: "Add the adjustment" }).click();
    await expect(card.getByRole("status")).toHaveText("Adjustment added. Approve it on Commissions.");
    await expect(card).toContainText("Waiting to be paid: $50.00");
    await expect(card.getByRole("row").filter({ hasText: "Adjustment" })).toContainText("Why: Bonus for the first referral");
    await axe(page);
    await shot94d(page, "staff-partner-commission-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94d(page, "staff-partner-commission-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/clients/${clientId}/funding/partners`);
    await expect(page.getByRole("row").filter({ hasText: "Northgate Growth" })).toContainText("Ready for payouts");
    await shot94d(page, "staff-partners-documents-1440");
    await page.goto(partnerUrl);

    // staff: both signed, the last 4 only, and the full number only through the vault's dialog
    await page.reload();
    await hydrated(page);
    await expect(agreementRow).toContainText("Signed");
    await expect(w9Row).toContainText("Signed");
    await expect(documents).toContainText("EIN •••• 6789");
    expect(await page.content()).not.toMatch(/3456789/);
    await axe(page);
    await shot94c(page, "staff-partner-documents-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94c(page, "staff-partner-documents-390");
    await shot927(page, "staff-partner-documents-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot927(page, "staff-partner-documents-1440");
    await documents.getByRole("button", { name: "Reveal the EIN" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Review").check();
    await dialog.getByRole("button", { name: "Reveal" }).click();
    await expect(dialog).toContainText("123456789");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // signed documents stay done until the person changes; then each can go to the new person (fix round 2, R2)
    await expect(documents.getByRole("button", { name: "Send a new one" })).toHaveCount(0);
    const signIn = page.getByRole("region", { name: "Sign-in" });
    await signIn.getByText("Edit person").click();
    await signIn.getByLabel("Person's name").fill("Ana Ruiz");
    await signIn.getByLabel("Person's email").fill("ana@northgate.example.net");
    await signIn.getByRole("button", { name: "Save person" }).click();
    await expect(signIn.getByRole("definition").filter({ hasText: "ana@northgate.example.net" })).toBeVisible();
    await expect(agreementRow).toContainText(`by ${MARCUS}`);
    // Task 94d (94c carry): the former person's taxpayer ID no longer reads "On file"
    await expect(documents.getByRole("listitem").filter({ hasText: "Taxpayer ID" })).toContainText(`Needs a new W-9: the one on file is from ${MARCUS}, not ana@northgate.example.net.`);
    await expect(agreementRow.getByRole("button", { name: "Send a new one" })).toBeVisible();
    await expect(w9Row.getByRole("button", { name: "Send a new one" })).toBeVisible();
    await shot94c(page, "staff-partner-documents-new-person-1440");
    await agreementRow.getByRole("button", { name: "Send a new one" }).click();
    await expect(agreementRow).toContainText("to ana@northgate.example.net");
    await expect(agreementRow.getByRole("button", { name: "Send a new one" })).toHaveCount(0);
    // Task 94d: no payout until Ana signs
    await expect(page.getByRole("region", { name: "Commission" })).toContainText("Needs the agreement, the W-9 and the taxpayer ID before a payout can be recorded.");
    await shot94d(page, "staff-partner-new-person-1440");
  });

  // EN222 (Task 94e fix round 1, I6): one confirm, then a fresh link to each active partner; the paused one gets none; the status says
  // counts only. Lakeshore was paused in the first test; Meridian (Priya) and Northgate (Ana) are active.
  test("an owner sends a sign-in link to all active partners at once", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding/partners`);
    await hydrated(page);
    const before = { priya: account.emails.filter((e) => e.to.includes(PRIYA)).length, ana: account.emails.filter((e) => e.to.includes("ana@northgate.example.net")).length, dana: account.emails.filter((e) => e.to.includes("dana.w@lakeshore.example.com")).length };
    const open = page.getByRole("button", { name: "Send a sign-in link to all active partners" });
    await open.click();
    const question = page.getByRole("group", { name: "Email a sign-in link to all 2 active partners? Each link works once, for 15 minutes." });
    await expect(question.getByRole("button", { name: "Send the links" })).toBeFocused();
    await axe(page);
    await shot94e(page, "send-all-confirm-1440");
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await open.click();
    await question.getByRole("button", { name: "Send the links" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Sent 2 sign-in links." })).toHaveText("Sent 2 sign-in links.");
    await expect(open).toBeFocused();
    expect(account.emails.filter((e) => e.to.includes(PRIYA))).toHaveLength(before.priya + 1);
    expect(account.emails.filter((e) => e.to.includes("ana@northgate.example.net"))).toHaveLength(before.ana + 1);
    expect(account.emails.filter((e) => e.to.includes("dana.w@lakeshore.example.com"))).toHaveLength(before.dana); // paused
    await axe(page);
    await shot94e(page, "send-all-done-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page, 390);
    await shot94e(page, "send-all-done-390");
    await open.click();
    await expect(question).toBeVisible();
    await fits(page, 390);
    await shot94e(page, "send-all-confirm-390");
  });
});
