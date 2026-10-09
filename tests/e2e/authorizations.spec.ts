import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createClientAsAdmin, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Authorization texts (Funding Task 10). This spec's own owner (with a TOTP factor of its own) joins the suite's single agency and
// publishes on its own funding client. A client on no funding or credit-repair pack has no Authorizations tab (ruling FR7).
const ownerEmail = "e2e-authorizations-owner@example.com";
const CLIENT = "E2E Authorizations";
const PLAIN = "E2E Authorizations Plain";
const V1 = "I agree that my application may be shared with the lenders named here.";
const V2 = "I agree that my application and bank statements may be shared with the lenders named here.";
let owner: Credentials;
let clientId = 0;
let plainId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

test.describe.serial("authorization texts", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(PLAIN);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    plainId = await createClientAsAdmin(PLAIN);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(PLAIN);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner publishes version 1 and then version 2 of the data-sharing text; version 1 stays readable", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/locations`);
    await hydrated(page);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Authorizations", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/authorizations$`));
    await expect(page).toHaveTitle(/^Authorization settings/);
    const sharing = page.getByRole("region", { name: "Sharing with lenders" });
    await expect(sharing).toContainText("Not published yet");
    await axe(page);

    const form = page.getByRole("form", { name: "Publish a new version" });
    await hydrated(page);
    await form.getByLabel("Authorization").selectOption({ label: "Sharing with lenders" });
    await form.getByLabel("Title").fill("Sharing your application");
    await form.getByLabel("Text", { exact: true }).fill(V1);
    await form.getByLabel("Counsel reviewed on (optional)").fill("2026-10-01");
    await form.getByRole("button", { name: "Publish" }).click();
    await expect(form.getByRole("status")).toHaveText("Published version 1 of Sharing with lenders.");
    await expect(sharing).toContainText("Version 1");
    await expect(sharing).toContainText("Counsel reviewed on Oct 1, 2026");

    // a promise is refused before anything is saved, under the text
    await form.getByLabel("Text", { exact: true }).fill("Approval guaranteed.");
    await form.getByRole("button", { name: "Publish" }).click();
    await expect(form.getByText('"guaranteed" promises a result. Remove it.')).toBeVisible();
    await expect(form.getByLabel("Text", { exact: true })).toBeFocused();

    // the next version starts from the latest text
    await page.reload();
    await hydrated(page);
    await form.getByLabel("Authorization").selectOption({ label: "Sharing with lenders" });
    await expect(form.getByLabel("Text", { exact: true })).toHaveValue(V1);
    await form.getByLabel("Text", { exact: true }).fill(V2);
    await form.getByRole("button", { name: "Publish" }).click();
    await expect(form.getByRole("status")).toHaveText("Published version 2 of Sharing with lenders.");
    await expect(sharing).toContainText("Version 2");
    await expect(sharing).toContainText("Not reviewed");

    // both versions stay readable, and neither can be edited
    await sharing.getByText("Published versions (2)").click();
    await expect(sharing.getByRole("article", { name: "Version 2: Sharing your application" })).toContainText(V2);
    await expect(sharing.getByRole("article", { name: "Version 1: Sharing your application" })).toContainText(V1);
    await expect(sharing.getByRole("article", { name: "Version 1: Sharing your application" })).toContainText("Counsel reviewed on Oct 1, 2026");
    await expect(sharing.getByRole("textbox")).toHaveCount(0);
    await axe(page);
  });

  test("a client on another pack has no Authorizations tab and gets a 404 at its address (FR7)", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${plainId}/settings/locations`);
    const tabs = page.getByRole("navigation", { name: "Settings pages" });
    await expect(tabs.getByRole("link", { name: "Access", exact: true })).toBeVisible(); // the page loaded, for an owner
    await expect(tabs.getByRole("link", { name: "Authorizations", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${plainId}/settings/authorizations`);
    expect(response?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  });
});
