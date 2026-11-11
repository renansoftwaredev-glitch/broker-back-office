import { expect, test } from "@playwright/test";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createClientAsAdmin, deleteClientsNamed, deleteUserByEmail, grantAccess, signedUp } from "./users";

// Money and vault grants (Funding Task 1). This spec's own admin and staff member (each with a TOTP factor of their own) join the suite's
// single agency; the staff member is assigned to this spec's own client. An admin gives the vault grant on the client's Access settings
// page; staff, with a grant or without one, see no Access tab and get a 404 at its address.
const adminEmail = "e2e-grants-admin@example.com";
const staffEmail = "e2e-grants-staff@example.com";
const CLIENT = "E2E Grants";
let admin: Credentials;
let staff: Credentials;
let clientId = 0;

test.describe.serial("money and vault grants", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    admin = await signedUp(adminEmail, { role: "admin" });
    clientId = await createClientAsAdmin(CLIENT);
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(adminEmail);
  });

  test("an admin gives a staff member the vault grant, and it stays after a reload", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto(`/clients/${clientId}/settings/locations`);
    await hydrated(page);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Access", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/access$`));
    await expect(page).toHaveTitle(/^Access settings/);
    const table = page.getByRole("table", { name: "Access to this client" });
    await expect(table.getByRole("row").filter({ hasText: adminEmail })).toContainText("Full access");
    const vault = table.getByRole("checkbox", { name: `Vault for ${staffEmail}` });
    const money = table.getByRole("checkbox", { name: `Money for ${staffEmail}` });
    await expect(vault).not.toBeChecked();
    await expect(money).not.toBeChecked();
    await axe(page);

    await hydrated(page);
    await vault.check();
    await expect(page.getByText(`Gave vault access to ${staffEmail}.`)).toBeVisible();
    await page.reload();
    await expect(vault).toBeChecked();
    await expect(money).not.toBeChecked();
  });

  test("staff see no Access tab and get a 404 at its address", async ({ page }) => {
    await grantAccess(clientId, staffEmail, ["money"]); // a grant opens money on the client, not its Access settings
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/locations`);
    const tabs = page.getByRole("navigation", { name: "Settings pages" });
    await expect(tabs.getByRole("link", { name: "Locations", exact: true })).toBeVisible(); // the page loaded
    await expect(tabs.getByRole("link", { name: "Access", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${clientId}/settings/access`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });
});
