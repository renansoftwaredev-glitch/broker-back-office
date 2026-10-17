import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa, openConnection, changeButtons } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// A2P help (engine Task 29): an owner opens the Twilio card's registration form, already filled with what Trifecta holds, fixes what the
// review names, reads Twilio's fees before the one Submit, and then sees the first Console step with a Copy button per value. Staff read the
// status in words and get no form and no Submit. Twilio and the business's website are the mock (tests/integration/mocks/twilio.ts) on
// TWILIO_MOCK_PORT: the app was started with TWILIO_BASE_URL and A2P_SITE_BASE_URL pointing at it (playwright.config.ts).
const ownerEmail = "e2e-a2p-owner@example.com";
const staffEmail = "e2e-a2p-staff@example.com";
const CLIENT = "E2E A2P";
const SITE = "https://e2e-a2p.example";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let twilio: TwilioMock;

const card = (page: Page) =>
  page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Twilio texting", exact: true }) });

test.describe.serial("a2p", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
  });

  test("an owner fixes what the review names, sees the fees and submits once", async ({ page }) => {
    const account = twilio.addAccount();
    twilio.addNumber(account, "+13125550177");
    twilio.sites.set(SITE, { status: 200, body: "<h1>E2E A2P</h1><p>Heating repair.</p>" });
    // the privacy policy the owner starts with shares numbers: the review names it
    twilio.sites.set(`${SITE}/privacy`, { status: 200, body: "<p>We may share your phone number with third parties.</p>" });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await openConnection(twilioCard); // the forms open on demand (Task 96f; one row per account, Task 98-4e)
    await twilioCard.getByLabel("Account SID").fill(account.sid);
    await twilioCard.getByLabel("Auth Token").fill(account.token);
    await twilioCard.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Twilio connected." })).toBeVisible();
    const numbers = twilioCard.getByRole("group", { name: "Numbers in this Twilio account" });
    await numbers.getByRole("checkbox").check();
    await twilioCard.getByRole("button", { name: "Use these numbers" }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Texting through Trifecta now: +13125550177." })).toBeVisible();

    // the form opens filled with what Trifecta knows, an example under each field
    const form = twilioCard.getByRole("form", { name: "Texting registration" });
    await expect(form).toContainText("We filled in what we already know.");
    await expect(form.getByLabel("Legal business name")).toHaveValue(CLIENT);
    await expect(form.getByLabel("Sample message 1", { exact: true })).toHaveValue(/E2E A2P/);
    await expect(form.getByLabel("Representative's email")).toHaveValue(ownerEmail);
    await expect(form).toContainText("Exactly as on the IRS letter (CP-575 or 147C)");

    await form.getByRole("group", { name: "Does the business have an EIN?" }).getByLabel("Yes").check();
    await form.getByLabel("Registration type").selectOption("low_volume_standard");
    await form.getByLabel("EIN", { exact: true }).fill("12-3456789");
    await form.getByLabel("Business type").selectOption("Limited Liability Corporation");
    await form.getByLabel("Company type").selectOption("private");
    await form.getByLabel("Industry").fill("Construction");
    await form.getByLabel("Website").fill(SITE);
    await form.getByLabel("Privacy policy address").fill(`${SITE}/privacy`);
    await form.getByLabel("Terms and conditions address").fill(`${SITE}/terms`);
    await form.getByLabel("Street address").fill("123 Main St");
    await form.getByLabel("City").fill("Chicago");
    await form.getByLabel("State or province").fill("IL");
    await form.getByLabel("ZIP or postal code").fill("60601");
    await form.getByLabel("Representative's first name").fill("Ana");
    await form.getByLabel("Representative's last name").fill("Silva");
    await form.getByLabel("Representative's job title").fill("Owner");
    await form.getByLabel("Representative's phone").fill("+13125550100");
    await form.getByRole("group", { name: "Does the business make loans of its own (direct lending)?" }).getByLabel("No").check();

    // the fees are on the screen before anything is filed
    await expect(form).toContainText("Twilio charges our Twilio account $19.50 once and $1.50 a month for this registration. A rejected registration still costs the $19.50.");
    await expect(form).toContainText("Prices checked 2026-10-12.");

    await form.getByRole("button", { name: "Save and check" }).click();
    const problems = form.getByRole("list", { name: "What to fix before filing" });
    await expect(problems).toContainText("The privacy policy allows sharing information with third parties.");
    await expect(problems).toContainText("(carrier code 30932)");
    // the prefilled opt-in is a marked placeholder until the owner says what really happens (review M5)
    await expect(problems).toContainText('Replace the part in brackets that starts "[Describe"');
    await form.getByText("Twilio charges our Twilio account").click(); // the tick
    await expect(form.getByRole("button", { name: "Submit" })).toBeDisabled(); // not while the review names a problem

    // the owner fixes the policy on the website, states the opt-in, and checks again
    await form
      .getByLabel("How customers agree to texts (opt-in)")
      .fill(`Customers enter their number on the booking form at ${SITE}/book and tick an unticked box: "E2E A2P may text me about my visit. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help."`);
    twilio.sites.set(`${SITE}/privacy`, { status: 200, body: "<p>Mobile numbers and text consent are not shared with third parties or affiliates for marketing.</p>" });
    await form.getByRole("button", { name: "Save and check" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Saved. Nothing blocks the filing." })).toBeVisible();
    await expect(problems).toHaveCount(0);
    await form.getByRole("button", { name: "Submit" }).click();
    await expect(twilioCard.getByText("Step 1: the business profile")).toBeVisible();

    // submitted once: the form and its Submit are gone; the first Console step shows each value with its Copy button
    await expect(twilioCard.getByRole("button", { name: "Submit" })).toHaveCount(0);
    const step = twilioCard.getByRole("form", { name: "Do this in your Twilio Console: the business profile" });
    await expect(step.getByRole("link", { name: "Open this page in your Twilio Console" })).toHaveAttribute("href", /^https:\/\/console\.twilio\.com\//);
    await expect(step.getByRole("button", { name: "Copy EIN" })).toBeVisible();
    await expect(step.getByRole("button", { name: "Copy Legal business name" })).toBeVisible();
    await expect(step.getByLabel("Customer profile SID (starts with BU)")).toBeVisible();
    await expect(step.getByRole("button", { name: "I did this" })).toBeVisible();
    expect(twilio.requests.filter((r) => r.method !== "GET" && /CustomerProfiles|BrandRegistrations|Usa2p/.test(r.path))).toEqual([]); // filed in the Console only (EN123)

    expect(await page.content()).not.toContain(account.token);
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the card does not scroll sideways").toBe(true);
  });

  test("staff see the A2P status in words and no Submit button", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await expect(twilioCard).toContainText("Texting registration (A2P): Not registered yet: texts wait until the business is registered.");
    await expect(changeButtons(twilioCard)).toHaveCount(0);
    await expect(twilioCard.locator("input, select, textarea")).toHaveCount(0);
    await expect(page.getByText("Twilio charges our Twilio account")).toHaveCount(0);
  });
});
