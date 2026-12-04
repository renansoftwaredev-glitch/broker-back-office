import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDocumentLink, signedUp } from "./users";

// Broker P0 Task 11: with a brand set, no screen a broker, a partner or a borrower sees says Trifecta, and the sign-in pages name the brand.
// Cleared again, the fallback name is back. The brand is the copy's one settings row, so this spec puts it back to empty when it ends.
const ownerEmail = "e2e-brand-guard@example.com";
const CLIENT = "E2E Brand Guard";
let owner: Credentials;
let clientId = 0;
let programCode = "";
let linkToken = "";

const setBrand = (name: string | null, email: string | null) =>
  localQuery(`select public.platform_brand_set(${name ? `'${name}'` : "null"}, null, ${email ? `'${email}'` : "null"}, null)::text as done`);

// innerText: the words on screen, not the page's script payloads
async function saysNoTrifecta(page: Page, path: string) {
  await expect(page.locator("body"), path).not.toContainText(/trifecta/i, { useInnerText: true });
}

test.describe.serial("brand guard", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    programCode = localQuery<{ code: string }>(`insert into public.partner_programs (client_id, name) values (${clientId}, '${CLIENT}') returning code`)[0]!.code;
    linkToken = (await seedDocumentLink(clientId)).token;
    setBrand("Acme Funding", "help@acme.test");
  });
  test.afterAll(async () => {
    setBrand(null, null); // the other specs expect the fallback name
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("the sign-in page, the desk, Team, a partner's sign-in and a borrower's link never say Trifecta", async ({ page, browser }) => {
    await page.goto("/login");
    await hydrated(page);
    await expect(page.locator("main")).toContainText("Acme Funding");
    await expect(page).toHaveTitle(/Acme Funding/);
    await saysNoTrifecta(page, "/login");

    await loginWithMfa(page, owner);
    await page.goto("/");
    await expect(page).toHaveURL(/\/clients\/\d+\/funding$/);
    await hydrated(page);
    await expect(page.getByRole("link", { name: "Acme Funding home" })).toBeVisible();
    await saysNoTrifecta(page, "the desk");
    await page.goto("/agency/team");
    await hydrated(page);
    await saysNoTrifecta(page, "/agency/team");

    // the partner and the borrower have no session
    const visitor = await (await browser.newContext()).newPage();
    try {
      await visitor.goto(`/partners/${programCode}/sign-in`);
      await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Partner sign-in");
      await expect(visitor.locator("main")).toContainText("Acme Funding");
      await expect(visitor).toHaveTitle(/Acme Funding/);
      await saysNoTrifecta(visitor, "partner sign-in");
      await visitor.goto(`/d/${linkToken}`);
      await expect(visitor.getByRole("heading", { level: 1 })).toBeVisible();
      await saysNoTrifecta(visitor, "borrower link");
    } finally {
      await visitor.context().close();
    }
  });

  test("with the brand cleared, the sign-in page shows the fallback name", async ({ page }) => {
    setBrand(null, null);
    await page.goto("/login");
    await expect(page.locator("main").getByText("Funding desk", { exact: true })).toBeVisible();
    await expect(page).toHaveTitle(/Funding desk/);
    await saysNoTrifecta(page, "/login");
  });
});
