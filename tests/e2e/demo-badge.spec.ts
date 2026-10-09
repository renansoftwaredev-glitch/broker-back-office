import { expect, type Page, test } from "@playwright/test";
import { type Credentials, loginWithMfa } from "./helpers";
import { addToSingleAgency, createClientAsAdmin, createMember, createMemberInDemoAgency, deleteAgency, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// The "Demo data" badge in the top bar: shown when the user's agency has is_demo, and only then. Both agencies are made through the test
// helpers (service role), not by the demo script.
const demoEmail = "e2e-demo-badge@example.com"; // owner of an agency of their own with is_demo, plus one client
const plainEmail = "e2e-demo-control@example.com"; // staff of the suite's ordinary agency, which gets a client of its own too
const PLAIN_CLIENT = "E2E Badge control client";
let demo: Credentials;
let plain: Credentials;
let demoAgencyId = 0;
let demoClientId = 0;
let plainClientId = 0;

const badge = (page: Page) => page.getByRole("banner").getByText("Demo data", { exact: true });

test.describe.serial("demo data badge", () => {
  test.beforeAll(async () => {
    const created = await createMemberInDemoAgency(demoEmail);
    demoAgencyId = created.agencyId;
    demoClientId = created.clientId;
    demo = { email: demoEmail, password: created.password, totpSecret: await enrollTotp(demoEmail, created.password) };

    plainClientId = await createClientAsAdmin(PLAIN_CLIENT); // the badge is read from the client list, so the control needs a client to read
    // staff of the single ordinary agency (the demo agency above is ignored), assigned to the control client so they can read it
    const member = await createMember(plainEmail, { role: "staff", clientIds: [plainClientId] });
    plain = { email: plainEmail, password: member.password, totpSecret: await enrollTotp(plainEmail, member.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(PLAIN_CLIENT);
    await deleteAgency(demoAgencyId);
    await deleteUserByEmail(demoEmail);
    await deleteUserByEmail(plainEmail);
  });

  test("a demo agency shows the badge, in words, on every page", async ({ page }) => {
    await loginWithMfa(page, demo);
    await expect(badge(page)).toBeVisible();
    await page.goto(`/clients/${demoClientId}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(badge(page)).toBeVisible();
  });

  test("an ordinary agency shows no badge", async ({ page }) => {
    await loginWithMfa(page, plain);
    await expect(page.getByRole("link", { name: PLAIN_CLIENT }).first()).toBeVisible(); // the client list loaded, with its agency embed
    await expect(badge(page)).toHaveCount(0);
  });

  // The badge must never sit over real data. A person who reaches both agencies sees it only on the demo client's pages, not on HQ, which lists both.
  test("a user of a demo and an ordinary agency sees the badge only on the demo client's pages", async ({ page }) => {
    await addToSingleAgency(demoEmail, [plainClientId]);
    await loginWithMfa(page, demo);
    await expect(page.getByRole("link", { name: PLAIN_CLIENT }).first()).toBeVisible(); // HQ lists both clients
    await expect(badge(page)).toHaveCount(0);
    await page.goto(`/clients/${demoClientId}`);
    await expect(badge(page)).toBeVisible();
    await page.goto(`/clients/${plainClientId}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(badge(page)).toHaveCount(0);
  });
});
