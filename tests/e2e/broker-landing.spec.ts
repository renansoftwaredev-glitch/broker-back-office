import { expect, test } from "@playwright/test";
import { type Credentials, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Broker P0 Task 7 (Review Focus 3): a signed-in member lands on the funding desk from /, /hq and /clients; the removed features' old
// addresses answer 404. This spec's own owner joins the suite's agency and makes one funding client.
const ownerEmail = "e2e-broker-landing@example.com";
const CLIENT = "E2E Broker Landing";
let owner: Credentials;
let clientId = 0;

test.describe.serial("broker landing", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  for (const path of ["/", "/hq", "/clients", "/clients/new"]) {
    test(`${path} opens the desk`, async ({ page }) => {
      await loginWithMfa(page, owner);
      await page.goto(path);
      await expect(page).toHaveURL(/\/clients\/\d+\/funding$/);
    });
  }

  test("the removed features' addresses are gone", async ({ page }) => {
    await loginWithMfa(page, owner);
    for (const path of ["/p/abc", "/agency/offer", "/agency/demo", "/agency/state-rules", "/agency/incidents", "/agency/site-optouts", "/packs"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
    for (const part of ["grants", "prospecting", "business-audits"]) {
      const response = await page.goto(`/clients/${clientId}/${part}`);
      expect(response?.status(), part).toBe(404);
    }
  });
});
