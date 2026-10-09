import { expect, type Locator, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { addMemberToAgency, createMemberInEmptyAgency, deleteAgency, deleteUserByEmail, enrollTotp } from "./users";

// This spec's own agency and members, each with their own TOTP factor (F16). The shared local agency's Plans and prices are never touched.
const ownerEmail = "e2e-proposals@example.com";
const adminEmail = "e2e-proposals-admin@example.com";
const staffEmail = "e2e-proposals-staff@example.com";
let agencyId = 0;
let owner: Credentials;
let admin: Credentials;
let staff: Credentials;

test.describe.serial("proposals", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    const created = await createMemberInEmptyAgency(ownerEmail); // names the agency, so global setup removes it after a crashed run
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    const adminMember = await addMemberToAgency(adminEmail, agencyId, "admin");
    admin = { email: adminEmail, password: adminMember.password, totpSecret: await enrollTotp(adminEmail, adminMember.password) };
    const staffMember = await addMemberToAgency(staffEmail, agencyId, "staff");
    staff = { email: staffEmail, password: staffMember.password, totpSecret: await enrollTotp(staffEmail, staffMember.password) };
  });
  test.afterAll(async () => {
    await deleteAgency(agencyId); // its offer, clients, deals and proposals go with it
    for (const email of [staffEmail, adminEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("owner sets plan prices, and they stay after a reload", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans and prices", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/offer$/);
    await hydrated(page);
    const starter = page.getByRole("group", { name: "Starter" }), growth = page.getByRole("group", { name: "Growth" });
    const fillLine = async (plan: Locator, group: string, title: string, price: string) => {
      await plan.getByLabel("Group title").first().fill(group);
      await plan.getByLabel("Title", { exact: true }).first().fill(title);
      await plan.getByLabel("What it does").first().fill(`${title}: what it does`);
      await plan.getByLabel("Why it is in here").first().fill(`${title}: why`);
      await plan.getByLabel("Monthly price per location ($)").first().fill(price);
    };
    await starter.getByLabel("Monthly fee per location ($)").fill("497");
    await starter.getByLabel("Setup fee per location ($)").fill("497");
    await fillLine(starter, "Your new platform", "Every lead in one place", "497");
    await growth.getByLabel("Monthly fee per location ($)").fill("1497");
    await growth.getByLabel("Setup fee per location ($)").fill("2500");
    await fillLine(growth, "Your new platform", "Every lead in one place", "1000");
    await page.getByLabel("Booking link").fill("https://cal.example.com/e2e");
    await page.getByLabel("Reply email").fill("e2e-proposals@example.com");
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    await expect(growth.getByText("The line prices add up to $1,000.00; the monthly fee is $1,497.00. Make them equal.")).toBeVisible();
    await growth.getByLabel("Monthly price per location ($)").first().fill("1497");
    await expect(growth.getByText("Lines add up to $1,497.00 a month.")).toBeVisible();
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(starter.getByLabel("Monthly fee per location ($)")).toHaveValue("497.00");
    await expect(growth.getByLabel("Monthly price per location ($)").first()).toHaveValue("1497.00");
    await expect(growth.getByLabel("Module").first()).toHaveValue("crm");
    await expect(page.getByLabel("Annual prepay discount (%)")).toHaveValue("16.67");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans and prices", exact: true })).toHaveAttribute("aria-current", "page");

    // Adding a row moves focus into it; removing one updates the total and moves focus to the next row, or to "Add a line" (PG12).
    await hydrated(page);
    const total = growth.getByText(/^Lines add up to /);
    await growth.getByRole("button", { name: "Add a line" }).first().click();
    await expect(growth.getByLabel("Module").nth(2)).toBeFocused(); // the saved line, the blank line, then the new one
    await growth.getByLabel("Monthly price per location ($)").nth(1).fill("3");
    await expect(total).toHaveText("Lines add up to $1,500.00 a month.");
    await growth.getByRole("button", { name: "Remove line 2", exact: true }).click();
    await expect(total).toHaveText("Lines add up to $1,497.00 a month.");
    await expect(growth.getByLabel("Module").nth(1)).toBeFocused(); // the line that was third is now second
    await growth.getByRole("button", { name: "Remove line 2", exact: true }).click();
    await expect(growth.getByRole("button", { name: "Add a line" }).first()).toBeFocused();
    await growth.getByRole("button", { name: "Add a group" }).click();
    await expect(growth.getByLabel("Group title").nth(2)).toBeFocused();
    await growth.getByRole("button", { name: "Remove group 3", exact: true }).click();
    await expect(growth.getByRole("button", { name: "Add a group" })).toBeFocused();
    await expect(total).toHaveText("Lines add up to $1,497.00 a month."); // nothing above was saved
  });

  test("admin reads plans and prices but cannot change them", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/agency/offer");
    await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Monthly fee per location ($)")).toHaveValue("497.00"); // the owner's saved offer
    await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Monthly fee per location ($)")).toBeDisabled();
    await expect(page.getByText("Only an owner can change plans and prices.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save plans and prices" })).toHaveCount(0);
  });

  test("staff: no Plans and prices item and a 404 at /agency/offer", async ({ page }) => {
    await loginWithMfa(page, staff);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "HQ", exact: true })).toBeVisible(); // the sidebar has rendered
    await expect(page.getByRole("link", { name: "Plans and prices" })).toHaveCount(0);
    await page.goto("/agency/offer");
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByLabel("Monthly fee per location ($)")).toHaveCount(0);
  });
});
