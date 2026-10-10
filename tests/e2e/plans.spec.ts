import { expect, type Page, test } from "@playwright/test";
import { type Credentials, loginWithMfa, script } from "./helpers";
import { addMemberToAgency, assignClients, createMemberInEmptyAgency, createPackClient, deleteAgency, deleteUserByEmail, enrollTotp, putOnPlan, useAllowance } from "./users";

// This spec's own agency and members, each with their own TOTP factor, as proposals.spec.ts: its plans and allowances reach no other spec.
// Owner M makes the clients; staff S, assigned to them, reads the pages. The agency has no saved offer, so the defaults apply: Starter
// comes with AI Plus, 1,500 written replies and drafts a month and 300 receptionist minutes per location.
const ownerEmail = "e2e-plans@example.com";
const staffEmail = "e2e-plans-staff@example.com";
let agencyId = 0;
let owner: Credentials;
let staff: Credentials;
let noPlan = 0;
let nearCap = 0;
let atCap = 0;

test.describe.serial("plans and entitlements", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    const created = await createMemberInEmptyAgency(ownerEmail); // names the agency, so global setup removes it after a crashed run
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    const staffMember = await addMemberToAgency(staffEmail, agencyId, "staff");
    staff = { email: staffEmail, password: staffMember.password, totpSecret: await enrollTotp(staffEmail, staffMember.password) };
    // Made after the launch backfill, so none has a plan row until putOnPlan writes one. One client for each test that counts use.
    [noPlan, nearCap, atCap] = [await createPackClient(owner, "E2E Plans none", "hvac"), await createPackClient(owner, "E2E Plans near", "hvac"), await createPackClient(owner, "E2E Plans full", "hvac")];
    await assignClients(staffEmail, [noPlan, nearCap, atCap]);
  });
  test.afterAll(async () => {
    await deleteAgency(agencyId); // its clients and plans go with it
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  // The notice's lines are status messages; this is the one for the written-replies allowance.
  const allowance = (page: Page) => page.getByRole("status").filter({ hasText: "Written replies and drafts" });

  test("a client with no plan keeps its contacts, pipelines and settings", async ({ page }) => {
    await putOnPlan(noPlan, { plan_key: null });
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${noPlan}`);
    const menu = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Dashboard", "Contacts", "Pipelines", "Settings"]) await expect(menu.getByRole("link", { name, exact: true })).toBeVisible();
    await menu.getByRole("link", { name: "Contacts", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${noPlan}/contacts$`));
    await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
    await menu.getByRole("link", { name: "Pipelines", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${noPlan}/pipelines$`));
    await expect(page.getByRole("heading", { level: 1, name: "Pipelines" })).toBeVisible();
    await menu.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${noPlan}/settings/locations$`));
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  });

  test("staff see the near-cap notice in client words", async ({ page }) => {
    await putOnPlan(nearCap, { plan_key: "starter" });
    await useAllowance(nearCap, "ai_messages", 1200);
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${nearCap}`);
    await expect(allowance(page)).toHaveText("Written replies and drafts: 1,200 of 1,500 used this month.");
    await expect(page.getByRole("status").filter({ hasText: "Receptionist minutes" })).toHaveCount(0); // none of the 300 minutes used
    await page.goto(`/clients/${nearCap}/contacts`); // the client layout carries it to every page of the client
    await expect(allowance(page)).toHaveText("Written replies and drafts: 1,200 of 1,500 used this month.");
  });

  test("at the cap the notice says when more come", async ({ page }) => {
    await putOnPlan(atCap, { plan_key: "starter" });
    await useAllowance(atCap, "ai_messages", 1500);
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${atCap}`);
    await expect(allowance(page)).toHaveText("Written replies and drafts: all 1,500 for this month are used. More come on the 1st, or sooner if the plan changes.");
  });

  test("a client without an AI tier sees no notice", async ({ page }) => {
    await useAllowance(noPlan, "ai_messages", 1200); // use is counted, but with no plan there is no tier, so the cap is 0
    await putOnPlan(noPlan, { plan_key: null });
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${noPlan}`);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(allowance(page)).toHaveCount(0);
  });
});
