import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa, openConnection, changeButtons } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// The Twilio card (engine Task 27): an owner connects the client's own Twilio account with two values and one button, ticks a number of
// that account and presses "Use these numbers", then finds a number and buys it after reading Twilio's price; the card says who bills the
// texts. Staff see the card in words, with no token field and no buttons. Twilio is the mock (tests/integration/mocks/twilio.ts) on
// TWILIO_MOCK_PORT; the app was started with TWILIO_BASE_URL pointing at it (playwright.config.ts).
const ownerEmail = "e2e-twilio-owner@example.com";
const staffEmail = "e2e-twilio-staff@example.com";
const CLIENT = "E2E Twilio";
const FUNDING = "E2E Twilio Funding";
const BILLED = "Texts and numbers are billed by Twilio to your Twilio account.";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let fundingId = 0;
let twilio: TwilioMock;

const card = (page: Page) =>
  page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Twilio texting", exact: true }) });

test.describe.serial("twilio", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(FUNDING);
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    fundingId = await createPackClient(owner, FUNDING, "funding");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
  });

  test("an owner connects Twilio with two values and one button, and the card says Twilio bills the texts", async ({ page }) => {
    const account = twilio.addAccount();
    const existing = twilio.addNumber(account, "+13125550188");
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await openConnection(twilioCard); // the forms open on demand (Task 96f; one row per account, Task 98-4e)
    await expect(twilioCard).toContainText("Not connected");
    await expect(twilioCard).toContainText(BILLED);

    // step 1: paste the two values; step 2: Connect
    await twilioCard.getByLabel("Account SID").fill(account.sid);
    await twilioCard.getByLabel("Auth Token").fill(account.token);
    await twilioCard.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Twilio connected." })).toBeVisible();
    await expect(twilioCard.getByText("Connected", { exact: true })).toBeVisible();
    await expect(twilioCard.getByLabel("Auth Token")).toHaveValue(""); // never kept on the page
    expect(account.services.map((s) => s.friendly_name)).toEqual([`Trifecta ${clientId}`]);

    // one tick, then "Use these numbers", after the words on what that does
    const numbers = twilioCard.getByRole("group", { name: "Numbers in this Twilio account" });
    await expect(numbers).toContainText("+13125550188: not in use");
    await expect(twilioCard).toContainText("Texts to these numbers will come to Trifecta.");
    // nothing ticked: the card says so in words (review M6)
    await twilioCard.getByRole("button", { name: "Use these numbers" }).click();
    await expect(twilioCard.getByRole("alert").filter({ hasText: "Tick at least one number." })).toBeVisible();
    await numbers.getByRole("checkbox").check();
    await twilioCard.getByRole("button", { name: "Use these numbers" }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Texting through Trifecta now: +13125550188." })).toBeVisible();
    await expect(twilioCard).toContainText("Numbers texting through Trifecta: +13125550188");
    expect(account.services[0]!.numbers).toEqual([existing.sid]);

    // a new number is bought on Settings, Phone numbers (Task R4b-4; phone-numbers.spec.ts): the card links there
    await expect(twilioCard.getByRole("link", { name: "Manage phone numbers" })).toHaveAttribute("href", `/clients/${clientId}/settings/phone-numbers`);
    await expect(twilioCard.getByRole("button", { name: "Find a number" })).toHaveCount(0);

    expect(await page.content()).not.toContain(account.token);
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the card does not scroll sideways").toBe(true);
  });

  test("staff see the Twilio card in words with no token field and no buttons", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await expect(twilioCard.getByText("Connected", { exact: true })).toBeVisible();
    await expect(twilioCard).toContainText(BILLED);
    await expect(twilioCard).toContainText("Numbers texting through Trifecta: +13125550188");
    await expect(changeButtons(twilioCard)).toHaveCount(0);
    await expect(twilioCard.locator("input, select, textarea")).toHaveCount(0);
    await expect(page.getByLabel("Auth Token")).toHaveCount(0);
  });

  test("an owner disconnects Twilio with a confirm, keyboard focus stays on the card, and the card says what to change in Twilio", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await openConnection(twilioCard); // Manage opens the controls (Task 98-4e)
    await twilioCard.getByRole("button", { name: "Disconnect", exact: true }).focus();
    await page.keyboard.press("Enter");
    const yes = twilioCard.getByRole("button", { name: "Yes, disconnect Twilio" });
    await expect(yes).toBeFocused(); // the pressed button went away; focus moved to the confirm (WCAG 2.4.3)
    await twilioCard.getByRole("button", { name: "Cancel" }).click();
    await expect(twilioCard.getByRole("button", { name: "Disconnect", exact: true })).toBeFocused();
    await twilioCard.getByRole("button", { name: "Disconnect", exact: true }).click();
    await yes.click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Disconnected. We deleted the saved Auth Token and asked Twilio to delete the key and app we made for calls in the browser. Change the Auth Token in your Twilio Console too." })).toBeVisible();
    await expect(twilioCard.getByLabel("Account SID")).toBeFocused();
    await expect(twilioCard.getByText("Not connected", { exact: true })).toBeVisible();
    await expect(twilioCard.getByRole("button", { name: "Check again" })).toHaveCount(0);
  });

  // Ruling EN962 (F2-N): a funding account is Trifecta's own; its owner connects Twilio as on any other pack, chooses Twilio or GoHighLevel
  // for texts (which stay status updates and reminders), and gets Settings, Phone numbers
  test("an owner connects Twilio on a funding account, and Text through offers Twilio and GoHighLevel", async ({ page }) => {
    const account = twilio.addAccount();
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${fundingId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await openConnection(twilioCard);
    await expect(twilioCard).toContainText("Not connected");
    await expect(twilioCard).not.toContainText("We text callers you miss"); // gate 2a refuses a funding client's missed-call text
    // fix round 1 (review I1): no workflow texts promised; the team's own texts, status updates, reminders and calls (EN968)
    await expect(twilioCard).toContainText("Sends your team's own texts, status updates and appointment reminders, and makes and takes calls");
    await expect(twilioCard).not.toContainText("Sends workflow texts");
    await twilioCard.getByLabel("Account SID").fill(account.sid);
    await twilioCard.getByLabel("Auth Token").fill(account.token);
    await twilioCard.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Twilio connected." })).toBeVisible();
    await expect(twilioCard.getByText("Connected", { exact: true })).toBeVisible();
    expect(account.services.map((s) => s.friendly_name)).toEqual([`Trifecta ${fundingId}`]);
    await expect(page.getByLabel("Text through").locator("option")).toHaveText(["Twilio", "GoHighLevel"]);
    // fix round 2 (re-review I2; Ruling EN968): the team's own texts go too
    await expect(page.getByText("Funding texts are your team's own texts to people who agreed to texts, status updates and appointment reminders. Offers and amounts go by email.")).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.goto(`/clients/${fundingId}/settings/phone-numbers`);
    await expect(page.getByRole("heading", { name: "Phone numbers", level: 2 })).toBeVisible();
    await expect(page.getByText("No numbers yet.")).toBeVisible();
    // fix round 1 (review M1): on funding, status updates and reminders (not workflow texts) let Twilio pick a number
    await expect(page.getByText("Status updates and reminders let Twilio pick among them.", { exact: false })).toBeVisible();
    await expect(page.getByText("Workflow texts let Twilio pick among them.", { exact: false })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the page does not scroll sideways").toBe(true);
  });
});
