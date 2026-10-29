import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp } from "./users";

// Audit Task 16 (docs/demo.md "Audit"): the demo workspace's audited prospect, as `npm run demo:seed` leaves it (the gate seeds the demo
// before the e2e suite). This spec's own admin joins the demo agency (an admin sees Trifecta (Demo), which staff never do, ruling TR3) and
// leaves it afterwards; nothing of the demo is changed. The audit is reviewed with its report frozen, Google is never asked for a demo
// prospect, and the deal's proposal draft leads with What we found.
const email = "e2e-demo-audit@example.com";
let admin: Credentials;
let clientId = 0;
let auditId = 0;
let dealId = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("the demo audit", () => {
  test.beforeAll(async () => {
    const [demo] = localQuery<{ agency: number; client: number; audit: number; deal: number }>(`
      select c.agency_id as agency, c.id as client, a.id as audit, a.opportunity_id as deal
      from public.business_audits a join public.clients c on c.id = a.client_id join public.agencies g on g.id = c.agency_id
      join public.companies co on co.client_id = a.client_id and co.id = a.company_id
      where g.is_demo and c.name = 'Trifecta (Demo)' and co.name = 'Lumen Aesthetics (Demo)'`);
    if (!demo) throw new Error("No demo audit: run npm run demo:seed (or demo:reset) before this spec");
    ({ client: clientId, audit: auditId, deal: dealId } = demo);
    const made = await addMemberToAgency(email, demo.agency, "admin");
    admin = { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
  });
  test.afterAll(async () => {
    await deleteUserByEmail(email); // the membership goes with the user
  });

  test("the demo prospect's audit is reviewed: its gaps with their proof, the placeholder screenshot, no Google data, and the costs", async ({ page }) => {
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/business-audits`);
    await expect(page.getByRole("link", { name: "Lumen Aesthetics (Demo)" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Costs this month" })).toContainText(/Audits started\s*\d+ of 200/);
    await axe(page);
    await open(page, `/clients/${clientId}/business-audits/${auditId}`);
    await expect(page.getByRole("heading", { level: 1, name: "Lumen Aesthetics (Demo)" })).toBeVisible();
    await expect(page.getByText(/^Reviewed .+\. The report is frozen\.$/)).toBeVisible();
    // review M-7: a demo's skipped checks give the demo's own reason, not "Not set up yet"
    const checks = page.getByRole("region", { name: "Checks" });
    for (const name of ["Site speed and mobile", "Assistant answers"]) {
      await expect(checks.getByRole("listitem").filter({ hasText: name }), name).toContainText("Demo prospects call no outside service");
    }
    const call = page.getByRole("region", { name: "Test call and text" }).getByRole("article").filter({ hasText: /^Our call on .+ rang out\./ });
    await call.getByText("Proof").click();
    await expect(call.getByRole("button", { name: "View screenshot" })).toBeVisible();
    await expect(call).toContainText("Demo placeholder");
    const google = page.getByRole("region", { name: "On Google Maps now", exact: true });
    await google.getByRole("button", { name: "Show Google data" }).click();
    await expect(google).toContainText("Demo: Google data is not fetched for demo prospects.");
    await axe(page);
  });

  test("the printed report names no AI or tool word, and the deal's proposal draft leads with What we found", async ({ page }) => {
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/business-audits/${auditId}/report`);
    await expect(page.getByRole("heading", { level: 1, name: "Business check: Lumen Aesthetics (Demo)" })).toBeVisible();
    await expect(page.getByRole("article")).toContainText(/Our call on .+ rang out\./);
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    await axe(page);
    await open(page, `/clients/${clientId}/opportunities/${dealId}/proposal`);
    await expect(page.getByRole("group", { name: "Business check" })).toContainText(/^.*Using \d+ findings from the audit\./);
    await expect(page.getByRole("region", { name: "Preview" }).getByRole("heading", { level: 3 }).nth(1)).toHaveText("01 What we found");
    await expect(page.getByRole("button", { name: "Stop using the audit findings" })).toBeVisible();
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  // Task R6e-1 (docs/demo.md "Prospecting", Results): the demo run's results as its first days look: the finding numbers, no email yet, the
  // month's entered and measured costs, no cost per booked call yet, the by-source rows too few to judge. axe at 1440 and 390.
  test("the demo run's results: the finding numbers, no email yet, the entered costs, too few to judge", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/prospecting/results`);
    await expect(page.getByText("No prospecting email has gone yet. The finding numbers count from the first day.")).toBeVisible();
    await expect(page.getByRole("list", { name: "Finding" }).getByRole("listitem")).toHaveText([/Businesses pulled\s*12$/, /Fit the run\s*7$/, /Email on their own site\s*5$/, /Finished leads\s*5$/]);
    await expect(page.getByText("No emails sent yet. 1 lead approved so far; outreach results start with the first send.")).toBeVisible();
    const costs = page.getByRole("table", { name: "Costs this month" });
    await expect(costs.getByRole("row", { name: /Outreach workspace seats/ })).toContainText(/Entered\s*\$28\.00/);
    await expect(costs.getByRole("row", { name: /Outreach domains/ })).toContainText(/Entered\s*\$3\.00/);
    await expect(costs.getByRole("row", { name: /Seed inboxes/ })).toContainText(/Entered\s*\$9\.00/);
    await expect(page.getByText("Money only").locator("..")).toContainText("—");
    await expect(page.getByRole("table", { name: "Results by source" }).getByRole("row", { name: /Open map data/ })).toContainText("Too few to judge (0 of 100)");
    await expect(page.getByText("No outreach domain yet.")).toBeVisible();
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await axe(page);
  });
});
