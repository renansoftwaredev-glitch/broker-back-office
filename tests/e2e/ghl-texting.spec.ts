import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, openConnection, changeButtons } from "./helpers";
import { type MockGhl, startMockGhl } from "./mock-ghl";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, saveGhlConnection } from "./users";

// GoHighLevel texting (engine Task 70): an owner turns on texting through the client's own GoHighLevel account in two clicks ("Text through
// GoHighLevel", then "Turn on"), confirms the client's own approved campaign, and the card says in one sentence what is still missing. A
// credit-repair client's owner is never offered Twilio (Ruling EN962: a funding one is, twilio.spec.ts). GoHighLevel is the mock of mock-ghl.ts (playwright.config.ts gives the
// app GHL_BASE_URL); replies come by a poll, so there is no address or key to copy (EN131).
const ownerEmail = "e2e-ghl-texting-owner@example.com";
const CLIENT = "E2E GoHighLevel texting";
const CREDIT = "E2E GoHighLevel texting credit";
const TOKEN = "pit-e2e-ghl-texting";
let owner: Credentials;
let clientId = 0;
let creditId = 0;
let mock: MockGhl;

const card = (page: Page) =>
  page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "GoHighLevel texting", exact: true }) });

test.describe.serial("ghl texting", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(CREDIT);
    mock = await startMockGhl();
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    await saveGhlConnection(clientId, "loc-e2e-ghl-texting", TOKEN);
    creditId = await createPackClient(owner, CREDIT, "credit-repair");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(CREDIT);
    await deleteUserByEmail(ownerEmail);
    await mock.close();
  });

  test("an owner turns on GoHighLevel texting in 2 clicks, confirms the client's own campaign, and the card says what is still missing", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const ghl = card(page);
    await expect(ghl).toContainText("Not connected");
    await expect(ghl).toContainText("Texts are billed by GoHighLevel to your GoHighLevel account.");
    await expect(ghl).toContainText("Still needed: Add the Conversations permissions (send and read) to the GoHighLevel key, then turn texting on.");

    // click 1, click 2 (the row's Connect opens them first, Task 98-4e)
    await openConnection(ghl);
    await ghl.getByRole("button", { name: "Text through GoHighLevel" }).click();
    await expect(ghl.getByRole("button", { name: "Turn on", exact: true })).toBeFocused();
    await ghl.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(ghl.getByRole("status").filter({ hasText: "GoHighLevel texting is on." })).toBeVisible();
    await expect(ghl.getByText("Connected", { exact: true })).toBeVisible();
    await expect(ghl).toContainText("Still needed: Confirm below that this client's own GoHighLevel account shows an approved texting campaign.");
    expect(mock.calls.map((c) => `${c.method} ${c.path.split("?")[0]}`)).toEqual(["GET /conversations/messages/export"]); // the read check only
    expect(mock.hits.every((h) => h.authorization === `Bearer ${TOKEN}`)).toBe(true);
    await expect(page.getByLabel("Text through")).toHaveValue("ghl"); // the client's texts now go through GoHighLevel

    // the owner's own word on the client's campaign (EN134)
    await ghl.getByRole("checkbox", { name: "This client's own GoHighLevel account shows an approved texting campaign" }).check();
    await ghl.getByRole("button", { name: "Save", exact: true }).click();
    await expect(ghl.getByRole("status").filter({ hasText: "Saved. Texts can go out through GoHighLevel." })).toBeVisible();
    await expect(ghl).not.toContainText("Still needed");

    expect(await page.content()).not.toContain(TOKEN);
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the page does not scroll sideways").toBe(true);
  });

  test("a credit-repair client's Text through offers GoHighLevel only", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${creditId}/settings/connections`);
    await hydrated(page);
    const select = page.getByLabel("Text through");
    await expect(select.locator("option")).toHaveText(["GoHighLevel"]);
    await expect(page.getByText("Credit repair texts go through GoHighLevel only, and only for status, document, stip and appointment messages.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Twilio texting", exact: true })).toHaveCount(0);
    // with no GHL connection yet, the card says where to connect it
    await expect(card(page)).toContainText("Still needed: Connect GoHighLevel first, in Settings → GoHighLevel.");
    await expect(changeButtons(card(page))).toHaveCount(0);
  });
});
