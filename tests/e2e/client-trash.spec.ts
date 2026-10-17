import { expect, type Locator, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, loginWithMfa, menuAction } from "./helpers";
import { createClientAsAdmin, createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Ruling EN100: an owner deletes a client from All clients by typing its name. It leaves the client switcher and the list at once, waits
// in Deleted (owners only) saying when it goes for good, and Restore brings it back. Staff see no Delete and no Deleted view. This spec's
// own owner and staff member (each with a TOTP factor of their own) join the suite's single agency, with a client made for it.
const ownerEmail = "e2e-client-trash-owner@example.com";
const staffEmail = "e2e-client-trash-staff@example.com";
const CLIENT = "E2E Trash client";
const WARNING =
  `This removes ${CLIENT} and everything in it — contacts, deals, tasks, workflows and connections — from every list now, and permanently after 30 days. ` +
  "Type the client's name to confirm.";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

const clientRow = (page: Page): Locator =>
  page.getByRole("table", { name: "Clients", exact: true }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: CLIENT, exact: true }) });
const deletedRow = (page: Page): Locator =>
  page.getByRole("table", { name: "Deleted clients" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: CLIENT, exact: true }) });

// The client switcher's menu, opened and closed again: whether it lists the client.
async function inSwitcher(page: Page): Promise<boolean> {
  await page.getByRole("button", { name: /^(Choose a client|Switch client)/ }).first().click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const listed = (await menu.getByRole("menuitem", { name: CLIENT }).count()) > 0;
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  return listed;
}

// Task 98-4b: Delete client waits in the row's ⋮
const MENU = `More actions for ${CLIENT}`;
const askDelete = (page: Page) => menuAction(page, MENU, "Delete client");

// Delete client, the name typed, confirmed: the sentence that says so has focus and the row is gone.
async function deleteByName(page: Page) {
  await askDelete(page);
  const dialog = page.getByRole("dialog", { name: `Delete ${CLIENT}?` });
  await dialog.getByLabel("Client name").fill(CLIENT);
  await dialog.getByRole("button", { name: "Delete client", exact: true }).click();
  await expect(page.getByText(`Deleted ${CLIENT}. You can restore it from Deleted for 30 days.`, { exact: true })).toBeFocused();
  await expect(clientRow(page)).toHaveCount(0);
}

test.describe.serial("delete a client", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createClientAsAdmin(CLIENT);
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner deletes a client by typing its name; it leaves the switcher and the list, shows in Deleted, and Restore brings it back", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, "/clients");
    expect(await inSwitcher(page)).toBe(true);

    // the question says what goes and when; a name that is not the client's is refused on its field, and nothing is deleted
    // the row shows no Delete button of its own: it is in ⋮, with Open (Task 98-4b)
    await expect(clientRow(page).getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await clientRow(page).getByRole("button", { name: MENU }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Open", "Delete client"]);
    await page.getByRole("menuitem", { name: "Delete client" }).click();
    const dialog = page.getByRole("dialog", { name: `Delete ${CLIENT}?` });
    await expect(dialog).toHaveAccessibleDescription(WARNING);
    await dialog.getByLabel("Client name").fill("E2E Trash");
    await dialog.getByRole("button", { name: "Delete client", exact: true }).click();
    await expect(dialog.getByText("Type the client's name exactly as it is shown.")).toBeVisible();
    await expect(dialog.getByLabel("Client name")).toBeFocused();
    // Cancel: nothing changes, and focus is back on the row's ⋮
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(clientRow(page).getByRole("button", { name: MENU })).toBeFocused();

    await deleteByName(page);
    expect(await inSwitcher(page)).toBe(false);
    // hidden everywhere: its own pages are not found
    expect((await page.goto(`/clients/${clientId}`))?.status()).toBe(404);

    await open(page, "/clients");
    await page.getByRole("navigation", { name: "Client views" }).getByRole("link", { name: /^Deleted \d+$/ }).click();
    await expect(page).toHaveURL(/\/clients\?status=deleted$/);
    await expect(deletedRow(page).getByRole("cell").nth(1)).toHaveText(/^Deleted on [A-Z][a-z]{2} \d{1,2}, \d{4} · removed for good on [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    await axe(page);

    await deletedRow(page).getByRole("button", { name: `Restore ${CLIENT}` }).click(); // one click
    await expect(page.getByText(`Restored ${CLIENT}. Workflow runs it had under way stay paused: resume them from each workflow's runs. Bulk adds that were waiting do not continue.`, { exact: true })).toBeFocused();
    await expect(deletedRow(page)).toHaveCount(0);
    await page.getByRole("navigation", { name: "Client views" }).getByRole("link", { name: /^All \d+$/ }).click();
    await expect(clientRow(page)).toHaveCount(1);
    expect(await inSwitcher(page)).toBe(true);
    expect((await page.goto(`/clients/${clientId}`))?.status()).toBe(200);
  });

  test("a staff member sees no Delete and no Deleted view", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, "/clients");
    await expect(clientRow(page)).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^(Delete client|More actions for)/ })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Client views" })).toHaveCount(0);
    // the address alone shows the list, never the Deleted view
    await open(page, "/clients?status=deleted");
    await expect(page.getByRole("table", { name: "Deleted clients" })).toHaveCount(0);
    await expect(clientRow(page)).toHaveCount(1);
  });

  test("the list, the question and the Deleted view work at 375 px without sideways scroll, and pass axe", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 375, height: 812 });
    const noSidewaysScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await open(page, "/clients");
    expect(await noSidewaysScroll()).toBe(true);
    await axe(page);

    await askDelete(page);
    const dialog = page.getByRole("dialog", { name: `Delete ${CLIENT}?` });
    await expect(dialog).toBeVisible();
    expect(await noSidewaysScroll()).toBe(true);
    await axe(page);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await deleteByName(page);
    await open(page, "/clients?status=deleted");
    await expect(deletedRow(page)).toHaveCount(1);
    expect(await noSidewaysScroll()).toBe(true);
    await axe(page);
    await deletedRow(page).getByRole("button", { name: `Restore ${CLIENT}` }).click();
    await expect(page.getByText(`Restored ${CLIENT}. Workflow runs it had under way stay paused: resume them from each workflow's runs. Bulk adds that were waiting do not continue.`, { exact: true })).toBeFocused();
  });
});
