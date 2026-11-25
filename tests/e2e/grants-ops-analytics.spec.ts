import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { AWARDS_LINE, TERMS } from "@/lib/grants/ops/words";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, script } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp } from "./users";

// Grant platform Phase 5 Task 13 (spec §7, §8): Grant analytics on the demo's funding client, after `npm run seed:grants-ops` (run here
// first, so each run starts afresh). Every grant application there is test data, so every figure is 0 and the page says how many
// test-data records it left out: the count is taken here from the database by hand. The words never call a count a rate, a chance or a
// prediction (the awards line itself says the amounts do not predict). Staff of the client account get the house 404 and no menu item.
// Screenshots go to the ledger's screens folder (git-ignored, never staged).
const adminEmail = "e2e-grant-analytics-admin@example.com";
const staffEmail = "e2e-grant-analytics-staff@example.com";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-operations-phase-5/screens";
const BANNED = /\b(rates?|chances?|likely|predict\w*)\b/i;
let admin: Credentials;
let staff: Credentials;
let clientId = 0;
let testApps = 0;

const open = async (page: Page, query = "") => {
  await page.goto(`/clients/${clientId}/grants/analytics${query}`);
  await hydrated(page);
};

async function shots(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

test.describe.serial("grant analytics", () => {
  test.beforeAll(async () => {
    script("seed-grants-ops");
    const [found] = localQuery<{ agency: number; client: number; tests: number }>(`
      select c.agency_id as agency, c.id as client,
        (select count(*)::int from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
         where a.client_id = c.id and o.data_origin <> 'live') as tests
      from clients c join agencies g on g.id = c.agency_id where g.is_demo and c.name = 'Trifecta Funding (Demo)'`);
    clientId = found!.client;
    testApps = found!.tests;
    const made = await addMemberToAgency(adminEmail, found!.agency, "admin");
    admin = { ...made, totpSecret: await enrollTotp(made.email, made.password) };
    const made2 = await addMemberToAgency(staffEmail, found!.agency, "staff", [clientId]);
    staff = { ...made2, totpSecret: await enrollTotp(made2.email, made2.password) };
  });
  test.afterAll(async () => {
    for (const email of [staffEmail, adminEmail]) await deleteUserByEmail(email);
  });

  test("an admin sees the five panels from recorded rows, with the test-data records left out", async ({ page }) => {
    test.setTimeout(120_000);
    expect(testApps).toBeGreaterThanOrEqual(2); // the operations fixture's two applications at least
    await loginWithMfa(page, admin);
    await open(page);
    await expect(page.getByRole("heading", { level: 1, name: "Grant analytics" })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Grant analytics", exact: true })).toHaveAttribute("aria-current", "page");
    for (const name of ["Staff workload", "Throughput", "Deadline compliance", "Submitted funding", "Actual awards"]) {
      await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
    }
    // test data counts nowhere, and the page says how much was left out
    const excluded = page.getByRole("button", { name: `${testApps} test-data applications and their records not counted`, exact: true });
    await expect(excluded).toHaveAccessibleDescription(TERMS.testData);
    await expect(page.getByText("whatever the period.")).toBeVisible(); // fix round 1 (review M2): what the count covers
    // every term of the workload table has its tooltip (review M5), and the awards words cover withdrawals (M6)
    await expect(page.getByRole("button", { name: "Withdrawn after submission", exact: true })).toHaveAccessibleDescription(TERMS.withdrawnAfter);
    await expect(page.getByRole("region", { name: "Actual awards", exact: true })).toContainText("The funder's decisions and the client's withdrawals dated in the period.", { useInnerText: true });
    const awards = page.getByRole("region", { name: "Actual awards", exact: true });
    await expect(awards).toContainText(AWARDS_LINE);
    await expect(awards).toContainText("Awarded 0 of 0 decided.");
    await expect(awards).toContainText("$0.00");
    await expect(page.getByRole("region", { name: "Submitted funding", exact: true })).toContainText("$0.00 asked for in 0 submissions.", { useInnerText: true });
    await expect(page.getByRole("region", { name: "Staff workload", exact: true })).toContainText("No open applications or open milestone tasks.", { useInnerText: true });
    const throughput = page.getByRole("region", { name: "Throughput", exact: true });
    await expect(throughput).toContainText(/Submitted to awarded:\s*no applications/, { useInnerText: true });
    // bridge B5: finding and strategy, writing and our own review, and the review rounds before the release
    for (const pair of ["Finding and strategy (eligibility review to drafting)", "Writing (drafting to internal review)", "Our own review (internal review to client review)"]) {
      await expect(throughput).toContainText(new RegExp(`${pair.replace(/[()]/g, "\\$&")}:\\s*no applications`), { useInnerText: true });
    }
    await expect(throughput).toContainText(/Review rounds before release:\s*no applications/, { useInnerText: true });
    await expect(page.getByRole("button", { name: "Review rounds before release", exact: true })).toHaveAccessibleDescription(TERMS.reviewRounds);
    // a count is never a rate, a chance or a prediction (only the awards line says the amounts do not predict)
    expect(await awards.innerText()).not.toContain("%");
    const words = (await page.getByRole("main").innerText()).replace(AWARDS_LINE, "");
    expect(words).not.toMatch(BANNED);
    expect(words).not.toContain("%");
    await expect(page.getByRole("button", { name: "Days between stages", exact: true })).toHaveAccessibleDescription(TERMS.between);
    await axe(page);
    await shots(page, "ops-analytics");

    // the filters: this month, then the admin as lead (who leads none of the test applications)
    const filters = page.getByRole("form", { name: "Filter the analytics" });
    await filters.getByLabel("Period").selectOption({ label: "This month" });
    await expect(page).toHaveURL(/period=month/);
    await expect(page.getByText(/ to .* · days and months in /)).toBeVisible();
    await filters.getByLabel("Lead").selectOption({ label: adminEmail });
    await expect(page).toHaveURL(/lead=/);
    await expect(page.getByRole("button", { name: "0 test-data applications and their records not counted", exact: true })).toBeVisible();
    await filters.getByRole("button", { name: "Clear filters" }).click();
    await expect(excluded).toBeVisible();
    await axe(page);
  });

  test("staff have no Grant analytics item, and its address is the house 404", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/grants/board`);
    await hydrated(page);
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "My grant work", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Grant analytics", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${clientId}/grants/analytics`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText("Staff workload")).toHaveCount(0);
    await axe(page);
  });
});
