import { expect, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedChecklistDeals } from "./users";

const memberEmail = "e2e-agency-os@example.com"; // this spec's own owner, with its own TOTP factor
const stamp = Date.now();
const clientName = `E2E Agency OS ${stamp}`;
let member: Credentials;
let clientId = 0; // set by the first test, used by the later ones
let deals = { live: 0, sourced: 0 }; // set by the checklist test, used by the one after it

test.describe.serial("agency os", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    const { password } = await createMember(memberEmail);
    member = { email: memberEmail, password, totpSecret: await enrollTotp(memberEmail, password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("the AI agency pack seeds and its pipelines show on the board", async ({ page }) => {
    await page.goto("/clients/new");
    await hydrated(page);
    await page.getByLabel("Name (required)", { exact: true }).fill(clientName);
    await page.getByLabel("Time zone (required)").selectOption("America/Chicago");
    await page.getByLabel("Location name (required)").fill("Main office");
    await page.getByLabel("Industry pack (required)").selectOption({ label: "AI agency" });
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
    clientId = Number(/\/clients\/(\d+)\/contacts$/.exec(new URL(page.url()).pathname)![1]);

    // The board shows only for a pipeline that holds a deal, so give Sales and Onboarding one each.
    await page.goto(`/clients/${clientId}/contacts/new`);
    await hydrated(page);
    await page.getByLabel("First name").fill("Pat");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: "Pat" })).toBeVisible();
    await hydrated(page);
    for (const [deal, stage] of [["Hartley HVAC", "Sourced"], ["Hartley HVAC onboarding", "Paid"]] as const) {
      if (!(await page.getByLabel("Opportunity name").isVisible())) await page.getByText("New opportunity", { exact: true }).click();
      await page.getByLabel("Opportunity name").fill(deal);
      await page.getByLabel("Pipeline and stage").selectOption({ label: stage });
      await page.getByRole("button", { name: "Add opportunity" }).click();
      await expect(page.getByRole("link", { name: deal, exact: true })).toBeVisible();
    }

    await page.goto(`/clients/${clientId}/pipelines`);
    await hydrated(page);
    for (const name of ["Onboarding", "Renewals and growth", "Support"]) await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    for (const stage of ["Sourced", "Discovery held", "Won", "Lost / Nurture"]) await expect(page.getByRole("region", { name: stage, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Onboarding", exact: true }).click();
    for (const stage of ["Paid", "Compliance submitted (A2P / consent)", "Live", "Stalled"]) await expect(page.getByRole("region", { name: stage, exact: true })).toBeVisible();
  });

  test("the checklist button adds the stage's tasks once", async ({ page }) => {
    deals = await seedChecklistDeals(clientId);
    await page.goto(`/clients/${clientId}/opportunities/${deals.live}`);
    await hydrated(page);
    const button = page.getByRole("button", { name: "Add the 5 tasks for this stage" });
    await button.click();
    await expect(page.getByText("Added 5 tasks.")).toBeVisible();
    const tasks = page.getByRole("region", { name: "Tasks" });
    for (const title of ["Day 1 check-in", "Day 3 check-in", "Day 7 snapshot: three numbers and one call transcript", "Day 14 check-in", "Day 30 report"])
      await expect(tasks.getByText(title, { exact: true })).toHaveCount(1);
    await button.click();
    await expect(page.getByText("These tasks were added before. Nothing new to add.")).toBeVisible();
    await page.reload();
    await expect(tasks.getByText("Day 30 report", { exact: true })).toHaveCount(1);
    await expect(page).toHaveURL(new RegExp(`/opportunities/${deals.live}$`));
    await page.goto("/tasks");
    await expect(page.getByText("Day 30 report", { exact: true })).toBeVisible(); // assigned to the person who clicked
  });

  test("a stage without a checklist shows no checklist button", async ({ page }) => {
    await page.goto(`/clients/${clientId}/opportunities/${deals.sourced}`);
    await expect(page.getByRole("heading", { name: "Checklist sourced" })).toBeVisible(); // the page loaded, so an absent button means no checklist
    await expect(page.getByRole("button", { name: /for this stage$/ })).toHaveCount(0);
  });
});
