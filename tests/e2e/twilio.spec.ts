import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa, openConnection, changeButtons } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// The Twilio card (engine Task 27): an owner connects the client's own Twilio account with two values and one button; the card says who
// bills the texts. Task F2-O (EN963, EN964): the account's numbers are on Settings, Phone numbers, each with its state, and a free one is
// used with one press; a number is given to a team member there; a funding account chooses its registered Messaging Service shared with
// GoHighLevel and moves one number to the CRM and back. Staff see the card in words, with no token field and no buttons. Twilio is the mock (tests/integration/mocks/twilio.ts) on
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
    expect(account.services.map((s) => s.friendly_name)).toEqual([`Funding desk ${clientId}`]);

    // the account's numbers and a new one are on Settings, Phone numbers (Task R4b-4, F2-O): the card links there, with no list of its own
    await expect(twilioCard.getByRole("link", { name: "Manage phone numbers" })).toHaveAttribute("href", `/clients/${clientId}/settings/phone-numbers`);
    await expect(twilioCard.getByRole("button", { name: "Find a number" })).toHaveCount(0);
    await expect(twilioCard.getByRole("button", { name: "Use these numbers" })).toHaveCount(0);

    expect(await page.content()).not.toContain(account.token);
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the card does not scroll sideways").toBe(true);

    // F2-O (EN963): every number of the account with its state in words; a free one is used with one press, after the words on what that does
    await page.setViewportSize({ width: 1280, height: 800 });
    await twilioCard.getByRole("link", { name: "Manage phone numbers" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/phone-numbers$`));
    await hydrated(page);
    const inAccount = page.getByRole("region", { name: "In your Twilio account" });
    await expect(inAccount).toContainText(`Texts go through the Messaging Service Funding desk ${clientId}.`);
    const numbers = inAccount.getByRole("list", { name: "Numbers in the Twilio account" });
    await expect(numbers).toContainText("+13125550188: free");
    await expect(inAccount).toContainText("Texts to these numbers will come to this app.");
    await numbers.getByRole("button", { name: "Use this number +13125550188" }).click();
    await expect(inAccount.getByRole("status").filter({ hasText: "In use here now: +13125550188." })).toBeVisible();
    await expect(numbers).toContainText("+13125550188: in use here");
    await expect(page.getByRole("list", { name: "Phone numbers" })).toContainText("(312) 555-0188");
    expect(account.services[0]!.numbers).toEqual([existing.sid]);
    const onPage = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(onPage.violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Phone numbers does not scroll sideways").toBe(true);
  });

  test("staff see the Twilio card in words with no token field and no buttons", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await expect(twilioCard.getByText("Connected", { exact: true })).toBeVisible();
    await expect(twilioCard).toContainText(BILLED);
    await expect(twilioCard).toContainText("Numbers texting through this app: +13125550188");
    await expect(changeButtons(twilioCard)).toHaveCount(0);
    await expect(twilioCard.locator("input, select, textarea")).toHaveCount(0);
    await expect(page.getByLabel("Auth Token")).toHaveCount(0);
  });

  // F2-O (EN963): a number may be given to one team member; staff read who has it, and cannot change it
  test("an owner gives a number to a team member, and staff read who has it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    const list = page.getByRole("list", { name: "Phone numbers" });
    const more = page.getByRole("button", { name: "More for (312) 555-0188" });
    await more.click();
    await page.getByRole("menuitem", { name: "Give to a team member" }).click();
    const given = page.getByLabel("Given to", { exact: true });
    await expect(given).toBeFocused();
    await given.selectOption({ label: staffEmail });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: `Given to ${staffEmail}.` })).toBeVisible();
    await expect(list).toContainText(`Given to ${staffEmail}`);
    await expect(more).toBeFocused();
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    await expect(page.getByRole("list", { name: "Phone numbers" })).toContainText(`Given to ${staffEmail}`);
    await expect(page.getByRole("button", { name: /^More for/ })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "In your Twilio account" })).toHaveCount(0);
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
    expect(account.services.map((s) => s.friendly_name)).toEqual([`Funding desk ${fundingId}`]);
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

  // F2-O (EN964): the funding account's registered Messaging Service, shared with GoHighLevel, is chosen without changing it; a number moves
  // to the CRM (its own settings stored first) and back (put back exactly); GoHighLevel's other number is never touched
  test("an owner of a funding account texts through its registered service shared with GoHighLevel, and moves one number", async ({ page }) => {
    const account = twilio.addAccount();
    const ghl = { sms_url: "https://ghl.example.test/sms", voice_url: "https://ghl.example.test/voice" };
    const main = twilio.addNumber(account, "+13125550301", ghl);
    const other = twilio.addNumber(account, "+13125550302", ghl);
    const service = { sid: `MG${"c".repeat(32)}`, friendly_name: "GoHighLevel", inbound_request_url: null, use_inbound_webhook_on_number: true, numbers: [main.sid, other.sid] };
    account.services.push(service);
    twilio.addCampaign(account, service.sid, { campaign_status: "VERIFIED" });
    const before = { main: { ...main }, other: { ...other }, service: structuredClone(service) };
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${fundingId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await openConnection(twilioCard);
    await twilioCard.getByLabel("Account SID").fill(account.sid);
    await twilioCard.getByLabel("Auth Token").fill(account.token);
    await twilioCard.getByRole("button", { name: "Connect again", exact: true }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Twilio connected." })).toBeVisible();

    await page.goto(`/clients/${fundingId}/settings/phone-numbers`);
    await hydrated(page);
    const inAccount = page.getByRole("region", { name: "In your Twilio account" });
    await expect(inAccount).toContainText(`Texts go through the Messaging Service Funding desk ${fundingId}.`);
    await inAccount.getByRole("button", { name: "Choose another Messaging Service" }).click();
    const services = inAccount.getByRole("list", { name: "Messaging Services in the Twilio account" });
    await expect(services).toContainText("GoHighLevel: A2P approved, 2 numbers");
    await services.getByRole("button", { name: "Use GoHighLevel" }).click();
    await expect(inAccount.getByRole("status").filter({ hasText: "Texts go through GoHighLevel now. A2P: approved." })).toBeVisible();
    await expect(inAccount).toContainText("Texts go through the Messaging Service GoHighLevel. It is shared: the CRM changes only the numbers you move here.");
    expect(service).toEqual(before.service); // never changed

    const numbers = inAccount.getByRole("list", { name: "Numbers in the Twilio account" });
    await expect(numbers).toContainText("+13125550301: used elsewhere: texts and calls go to ghl.example.test");
    await expect(inAccount).toContainText("Moving a number points its texts and calls here. Move back puts back exactly what it had before.");
    await numbers.getByRole("button", { name: "Move here +13125550301" }).click();
    await expect(inAccount.getByRole("status").filter({ hasText: "Moved here: +13125550301." })).toBeVisible();
    await expect(numbers).toContainText("+13125550301: in use here");
    expect(main.sms_url).toMatch(/\/api\/hooks\/twilio\/inbound$/);
    expect(other).toEqual(before.other);
    await expect(page.getByRole("list", { name: "Phone numbers" })).toContainText("(312) 555-0301");
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Phone numbers does not scroll sideways").toBe(true);

    await numbers.getByRole("button", { name: "Move back +13125550301" }).click();
    await expect(inAccount.getByRole("status").filter({ hasText: "Moved back: +13125550301." })).toBeVisible();
    expect(main).toEqual(before.main);
    expect(service).toEqual(before.service);
  });
});
