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
});
