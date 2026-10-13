import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, dealStage, deleteClientsNamed, deleteUserByEmail, enrollTotp, paymentDefault, seedInvoicedDeals } from "./users";

// Invoices and payments by hand (engine Task 24). This spec's own owner and staff member (each with a TOTP factor of their own) join the
// suite's single agency, with an HVAC client whose contact has two deals and an open invoice on each. Staff record cash in two clicks after
// typing the amount ("Record a payment", "Save"), and the deal shows Paid and the timeline line without a reload; the owner sets the
// default provider (owners and admins only); a deal page lists that deal's invoices only (GHL row B21).
const ownerEmail = "e2e-payments-owner@example.com";
const staffEmail = "e2e-payments-staff@example.com";
const CLIENT = "E2E Payments";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let seeded: Awaited<ReturnType<typeof seedInvoicedDeals>>;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

test.describe.serial("payments", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
    seeded = await seedInvoicedDeals(clientId);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("staff record a cash payment and the deal shows Paid", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/opportunities/${seeded.deals[0]}`);
    const invoices = page.getByRole("region", { name: "Invoices" });
    const [number] = seeded.numbers;
    await expect(invoices).toContainText(`${number} · Furnace repair`);
    await expect(invoices).toContainText("Open · $1,250.00 · paid $0.00");
    const record = invoices.getByRole("button", { name: `Record a payment on ${number}` });
    const amount = invoices.getByLabel("Amount paid", { exact: true });
    // the form opens on the amount, and Cancel gives focus back to the button (WCAG 2.4.3)
    await record.click();
    await expect(amount).toBeFocused();
    await invoices.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(record).toBeFocused();
    await record.click(); // 1
    await expect(amount).toHaveValue("1250.00"); // the amount due is there already
    await amount.fill("1250");
    await expect(invoices.getByLabel("Paid by")).toHaveValue("cash");
    await axe(page);
    await invoices.getByRole("button", { name: "Save", exact: true }).click(); // 2
    await expect(invoices.getByText(`${number}: $1,250.00 recorded.`)).toBeFocused(); // the button is gone: focus is on what happened
    await expect(invoices).toContainText("Paid · $1,250.00 · paid $1,250.00");
    await expect(invoices).toContainText("$1,250.00 by cash");
    // the deal is won, and its history has the payment, without a reload
    await expect(page.getByRole("region", { name: "History" })).toContainText("Payment received: $1,250.00 (Manual)");
    await expect(invoices.getByRole("button", { name: `Record a payment on ${number}` })).toHaveCount(0);
    // staff do not remove payments: owners and admins do
    await expect(invoices.getByRole("button", { name: /^Remove the/ })).toHaveCount(0);
    expect((await dealStage(seeded.deals[0])).status).toBe("won"); // in its pipeline's won stage (HVAC calls it Sold)
    await page.reload();
    await expect(page.locator('[data-slot="status-badge"]').filter({ hasText: /^Won$/ }).first()).toBeVisible();
  });

  test("an owner sets the default provider to Manual", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/payments`);
    const tab = page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Payments", exact: true });
    await expect(tab).toHaveAttribute("aria-current", "page");
    const provider = page.getByLabel("Default payment provider");
    await expect(provider.locator("option")).toHaveText(["Manual (cash, check)"]); // nothing else is connected
    await provider.selectOption({ label: "Manual (cash, check)" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    expect(await paymentDefault(clientId)).toBe("manual");
    await axe(page);
  });

  test("staff see no Payments tab and cannot open it", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/settings/locations`);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Payments", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${clientId}/settings/payments`);
    expect(response?.status()).toBe(404);
  });

  test("a deal page lists only that deal's invoices", async ({ page }) => {
    await loginWithMfa(page, owner);
    const [first, second] = seeded.numbers;
    await open(page, `/clients/${clientId}/opportunities/${seeded.deals[1]}`);
    const invoices = page.getByRole("region", { name: "Invoices" });
    await expect(invoices).toContainText(`${second} · AC install`);
    await expect(invoices).not.toContainText(first);
    // the contact page lists both, newest first
    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    await expect(page.getByRole("region", { name: "Invoices" }).getByRole("list", { name: "Invoices" }).locator("> li")).toHaveCount(2);
    // an owner can remove the cash payment recorded by mistake
    await open(page, `/clients/${clientId}/opportunities/${seeded.deals[0]}`);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: `Remove the $1,250.00 payment on ${first}` }).click();
    await expect(page.getByRole("region", { name: "Invoices" })).toContainText("Open · $1,250.00 · paid $0.00");
    await expect(page.getByRole("region", { name: "History" })).toContainText("Payment removed: $1,250.00 (Manual), recorded by mistake");
  });
});
