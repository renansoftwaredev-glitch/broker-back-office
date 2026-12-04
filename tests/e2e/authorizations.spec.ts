import { expect, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createClientAsAdmin, createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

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

test.describe.serial("authorization texts", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(PLAIN);
    owner = await signedUp(ownerEmail, { role: "owner" });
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

  // F2-B fix round 1 (EN901, M13): the fee agreement is Trifecta's own text, shown as fixed under Fee terms with no way to edit it; a text
  // published under Fee terms is for "Another fee", and the next version of Fee terms never starts from the agreement's words
  test("Fee terms: the fee agreement is shown as fixed; a text published there is another fee's", async ({ page }) => {
    localQuery(`select private.fee_agreement_text_id(${clientId}) as id`); // made on first use, as an applicant's link makes it
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/authorizations`);
    await hydrated(page);
    const fee = page.getByRole("region", { name: "Fee terms" });
    await expect(fee).toContainText("A text published here is for Another fee. The fee agreement has its own text, below.");
    const agreement = fee.getByRole("article", { name: "Fee agreement, version 1" }); // broker P0 Task 13: the published agreement
    await expect(agreement).toContainText("The fee agreement, word for word. It cannot be edited here.");
    await expect(agreement.getByRole("textbox")).toHaveCount(0);
    await expect(fee).toContainText("Not published yet"); // no other fee text: the agreement is not one of its versions
    const form = page.getByRole("form", { name: "Publish a new version" });
    await form.getByLabel("Authorization").selectOption({ label: "Fee terms" });
    await expect(form.getByLabel("Text", { exact: true })).toHaveValue("");
    await axe(page);
  });

  test("a client on another pack has no Authorizations tab and is told it is only for funding clients at its address (FR7)", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${plainId}/settings/locations`);
    const tabs = page.getByRole("navigation", { name: "Settings pages" });
    await expect(tabs.getByRole("link", { name: "Access", exact: true })).toBeVisible(); // the page loaded, for an owner
    await expect(tabs.getByRole("link", { name: "Authorizations", exact: true })).toHaveCount(0);
    // Task 98-4e: the address says why it is empty, instead of a bare 404
    const response = await page.goto(`/clients/${plainId}/settings/authorizations`);
    expect(response?.status()).toBe(200);
    await expect(page.getByText("Only for funding clients", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", `/clients/${plainId}/settings`);
  });
});
