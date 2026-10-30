import { expect, test } from "@playwright/test";
import { createClientInUi, type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { assignClients, deleteClientsNamed, deleteUserByEmail, seedChecklistDeals, signedUp } from "./users";

const memberEmail = "e2e-agency-os@example.com"; // this spec's own owner, with its own TOTP factor
const staffEmail = "e2e-agency-os-staff@example.com"; // a staff member of the same agency, with a TOTP factor of their own
const stamp = Date.now();
const clientName = `E2E Agency OS ${stamp}`;
let member: Credentials;
let staff: Credentials;
let clientId = 0; // set by the first test, used by the later ones
let deals = { live: 0, sourced: 0 }; // set by the checklist test, used by the one after it

test.describe.serial("agency os", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    member = await signedUp(memberEmail);
    staff = await signedUp(staffEmail, { role: "staff" }); // joins the agency the owner just made or found; assigned below
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("the AI agency pack seeds and its pipelines show on the board", async ({ page }) => {
    await page.goto("/clients/new");
    await hydrated(page);
    await createClientInUi(page, clientName, { zone: "America/Chicago", pack: "AI agency" });
    clientId = Number(/\/clients\/(\d+)\/contacts$/.exec(new URL(page.url()).pathname)![1]);

    // The board shows only for a pipeline that holds a deal, so give Sales and Onboarding one each.
    await page.goto(`/clients/${clientId}/contacts/new`);
    await hydrated(page);
    await page.getByLabel("First name").fill("Pat");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: "Pat" })).toBeVisible();
    await hydrated(page);
    for (const [deal, stage] of [["Hartley HVAC", "Sourced"], ["Hartley HVAC onboarding", "Paid"]] as const) {
      if (!(await page.getByLabel("Deal name").isVisible())) await page.getByText("New deal", { exact: true }).click();
      await page.getByLabel("Deal name").fill(deal);
      await page.getByLabel("Pipeline and stage").selectOption({ label: stage });
      await page.getByRole("button", { name: "Add deal" }).click();
      await expect(page.getByRole("link", { name: deal, exact: true })).toBeVisible();
    }

    await page.goto(`/clients/${clientId}/pipelines`);
    await hydrated(page);
    for (const name of ["Onboarding", "Renewals and growth", "Support"]) await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    for (const stage of ["Sourced", "Discovery held", "Won", "Lost / Nurture"]) await expect(page.getByRole("region", { name: stage, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Onboarding", exact: true }).click();
    for (const stage of ["Paid", "Compliance submitted (A2P / consent)", "Live", "Stalled"]) await expect(page.getByRole("region", { name: stage, exact: true })).toBeVisible();
  });

  // Engine Task 17: the checklist button's logic, run automatically once switched on; installed Off like every template.
  test("the pack installs its stage-checklist workflows and speed to lead, all Off", async ({ page }) => {
    await page.goto(`/clients/${clientId}/workflows`);
    await hydrated(page);
    const rowOf = (name: string) => page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${name}`) }) });
    for (const name of ["Sales stage checklists", "Onboarding stage checklists", "Speed to lead", "Contract signed: deal won"]) {
      await expect(rowOf(name).getByRole("switch", { name: `${name} is off` })).not.toBeChecked();
      await expect(rowOf(name).getByRole("cell").nth(1)).toHaveText("OffVersion 1");
    }
    // the setup column (Task 95b: status, runs, setup, switch, menu)
    for (const name of ["Sales stage checklists", "Onboarding stage checklists"]) await expect(rowOf(name).getByRole("cell").nth(3)).toHaveText("Ready");
    // Task 100c: a signed contract also emails the client a welcome with the kickoff booking link, so it needs an email sender and that link
    await expect(rowOf("Contract signed: deal won").getByRole("cell").nth(3)).toHaveText("2 to set up for Contract signed: deal won");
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

  test("an owner fills the Billing tab and it keeps the values", async ({ page }) => {
    await page.goto(`/clients/${clientId}/settings/locations`);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Billing", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/billing$`));
    await hydrated(page);
    await expect(page.getByLabel("Billing status")).toHaveValue("active");
    // The form put the new client on Starter with its plan fee: this agency has saved no plans, so that is the launch price.
    await expect(page.getByLabel("Monthly fee ($)")).toHaveValue("497.00");
    await page.getByLabel("Billing status").selectOption({ label: "Past due" });
    await page.getByLabel("Monthly fee ($)").fill("525");
    await page.getByLabel("Started on").fill("2026-10-01");
    await page.getByRole("button", { name: "Save billing" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Monthly fee ($)")).toHaveValue("525.00");
    await expect(page.getByLabel("Billing status")).toHaveValue("past_due");
    await expect(page.getByLabel("Started on")).toHaveValue("2026-10-01");
    await expect(page.getByLabel("Monthly fee ($)")).toHaveAccessibleDescription("Dollars, for example 497 or 497.50");

    // A second save changes the record that exists now (the update path).
    await hydrated(page);
    await page.getByLabel("Billing status").selectOption({ label: "Paused" });
    await page.getByLabel("Monthly fee ($)").fill("600");
    await page.getByRole("button", { name: "Save billing" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Billing status")).toHaveValue("paused");
    await expect(page.getByLabel("Monthly fee ($)")).toHaveValue("600.00");
    await expect(page.getByLabel("Started on")).toHaveValue("2026-10-01"); // the fields left alone kept their values
  });

  test("the Billing tab shows a field error and keeps the saved record", async ({ page }) => {
    await page.goto(`/clients/${clientId}/settings/billing`);
    await hydrated(page);
    await page.getByLabel("Went live on").fill("2026-09-01"); // before the start saved above
    await page.getByLabel("Monthly fee ($)").fill("4.975");
    await page.getByRole("button", { name: "Save billing" }).click();
    await expect(page.getByText("Go-live cannot be before the start", { exact: true })).toBeVisible();
    await expect(page.getByText("Enter an amount like 497 or 497.50", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Monthly fee ($)")).toHaveAccessibleDescription("Enter an amount like 497 or 497.50 Dollars, for example 497 or 497.50"); // the error first
    await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Went live on")).toHaveValue("");
    await expect(page.getByLabel("Monthly fee ($)")).toHaveValue("600.00");
  });

  test("staff sees no Billing tab and gets a 404 at its address", async ({ page }) => {
    await assignClients(staffEmail, [clientId]); // this spec's own ai-agency client, so the staff member can open its Settings (ruling TR6)
    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/locations`);
    const tabs = page.getByRole("navigation", { name: "Settings pages" });
    await expect(tabs.getByRole("link", { name: "Locations", exact: true })).toBeVisible(); // the page loaded
    await expect(tabs.getByRole("link", { name: "Billing" })).toHaveCount(0);
    await expect(tabs.getByRole("link")).toHaveCount(17); // Locations to Sync with Scoring (Task 71), then Connections and Closed days, which staff read too (EF21), Saved replies (R4a-2), My calls (R4b-1), Phone numbers (R4b-4), Business hours and AI replies (R4c-2), My availability (R5a-2), My appointment alerts (R5c-4), My calendar (R5c-3); never Sending, which is Trifecta's own account's only (R6c-2 fix round 1, EN456 I1)
    const response = await page.goto(`/clients/${clientId}/settings/billing`);
    expect(response?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByLabel("Monthly fee ($)")).toHaveCount(0);
  });
});
