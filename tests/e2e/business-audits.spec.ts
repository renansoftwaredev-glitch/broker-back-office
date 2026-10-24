import { expect, type Page, test } from "@playwright/test";
import { type SiteMock, startSiteMock } from "../integration/mocks/site";
import { AUDIT_SITE_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, menuAction } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, putOnPlan } from "./users";

// The audit screens (Audit Task 8). This spec's own owner, a staff member assigned to the agency's own ai-agency account and one assigned to
// nothing join the suite's single agency. The audit's site is the site mock (tests/integration/mocks/site.ts, AUDIT_SITE_MOCK_PORT; the app
// was started with AUDIT_SITE_BASE_URL pointing at it and no Google key, playwright.config.ts): the owner starts an audit from a website,
// the kick after the start and the worker route fill the checks and findings, a finding is dismissed with its reason, staff assigned see
// the audit while staff not assigned get a 404, an opted-out site is refused, the owner deletes the audit, and New audit from a deal names
// the deal and fills in its business's website.
const ownerEmail = "e2e-audits-owner@example.com";
const staffEmail = "e2e-audits-staff@example.com";
const otherEmail = "e2e-audits-other@example.com";
const CLIENT = "E2E Audit Agency";
const SITE = "https://lumen-e2e.example/";
const OPTED_OUT = "optedout-e2e.example";
const BOOKING = "We did not find a way to book online on the 1 page we read";
let owner: Credentials;
let staff: Credentials;
let other: Credentials;
let clientId = 0;
let site: SiteMock;
let auditPath = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function member(email: string, options: Parameters<typeof createMember>[1]): Promise<Credentials> {
  const made = await createMember(email, options);
  return { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
}

test.describe.serial("audits", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    localQuery(`delete from public.business_audit_optouts where domain = '${OPTED_OUT}' returning id`);
    owner = await member(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    await putOnPlan(clientId, { internal: true }); // the agency's own account (refresh G7)
    staff = await member(staffEmail, { role: "staff", clientIds: [clientId] });
    other = await member(otherEmail, { role: "staff", clientIds: [] });
    site = await startSiteMock({ port: AUDIT_SITE_MOCK_PORT });
    const text = "Lumen Aesthetics cares for every client with skill. Our nurses and aestheticians welcome you to our Austin studio every day of the week.";
    site.pages.set(`${SITE}robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
    site.html(SITE, `<html><head><title>Lumen Aesthetics</title><meta name="description" content="Med spa in Austin"></head><body><h1>Lumen</h1><p>${text}</p><p>Call 512-555-0100</p></body></html>`);
    site.pages.set("http://lumen-e2e.example/robots.txt", { status: 301, headers: { location: `${SITE}robots.txt` } });
    site.pages.set("http://lumen-e2e.example/", { status: 301, headers: { location: SITE } });
  });
  test.afterAll(async () => {
    localQuery(`delete from public.business_audit_optouts where domain = '${OPTED_OUT}' returning id`);
    await deleteClientsNamed(CLIENT);
    for (const email of [otherEmail, staffEmail, ownerEmail]) await deleteUserByEmail(email);
    await site?.close();
  });

  test("the owner starts an audit from a website; the worker fills the checks and the findings, each with its proof", async ({ page, request }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/business-audits`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audits" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("No audits yet")).toBeVisible();
    await axe(page);
    await page.getByRole("link", { name: "New audit" }).click();
    await expect(page).toHaveURL(/\/business-audits\/new$/);
    await hydrated(page);
    await axe(page);
    // a bad address is refused in words, before anything starts
    await page.getByLabel("Website (required)").fill("ftp://lumen-e2e.example");
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page.getByText("Enter the website address, like https://example.com")).toBeVisible();
    await page.getByLabel("Website (required)").fill("lumen-e2e.example");
    await page.getByLabel("Business name").fill("Lumen Aesthetics");
    await page.getByLabel("Industry").selectOption({ label: "Med spa" });
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page).toHaveURL(/\/business-audits\/\d+$/, { timeout: 20_000 });
    auditPath = new URL(page.url()).pathname;
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Lumen Aesthetics" })).toBeVisible();

    // the cron's call: the worker runs what the kick after the start left (no Google key here, so the speed test is skipped as not set up)
    const checks = page.getByRole("region", { name: "Checks" });
    await expect(async () => {
      const worker = await request.post("/api/audit-worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
      expect(worker.status()).toBe(200);
      await page.reload();
      await expect(checks.getByRole("listitem").filter({ hasText: "Site speed and mobile" })).toContainText("Skipped", { timeout: 1_000 });
      await expect(checks.getByRole("listitem").filter({ hasText: "Online booking and after-hours" })).toContainText("Done", { timeout: 1_000 });
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000, 3_000] });
    await hydrated(page);
    for (const [name, words] of [["Search basics", "Done"], ["Tools on the site", "Done"], ["Industry checks", "Done"], ["Test call and text", "Waiting on a person"], ["Reviews", "No Google listing was chosen"]]) {
      await expect(checks.getByRole("listitem").filter({ hasText: name! }), name).toContainText(words!);
    }
    await expect(checks.getByRole("listitem").filter({ hasText: "Site speed and mobile" })).toContainText("Not set up yet");
    await expect(page.getByRole("status").filter({ hasText: "Every automated check has finished" })).toBeVisible();
    // the gap is in its part, with the pages it was judged on as its proof
    const booking = page.getByRole("region", { name: "Online booking and after-hours" }).getByRole("article").filter({ hasText: BOOKING });
    await booking.getByText("Proof").click();
    await expect(booking.getByText(/^Pages read /)).toBeVisible();
    await expect(booking.getByRole("listitem")).toHaveText(["lumen-e2e.example"]);
    await expect(page.getByRole("region", { name: "Prices, financing and memberships" })).toContainText("We did not find a financing option");
    await axe(page);
  });

  test("a dismissed finding needs a reason, leaves the list and can be opened again", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, auditPath);
    const found = page.getByRole("region", { name: "What we found" });
    await found.getByRole("button", { name: `Dismiss: ${BOOKING}` }).click();
    await expect(page.getByLabel("Why is this wrong?")).toBeFocused();
    await found.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(found.getByText("Say why, in 3 to 300 characters")).toBeVisible();
    await page.getByLabel("Why is this wrong?").fill("The booking page is linked in the footer");
    await found.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(found.getByText("Dismissed (1)")).toBeVisible();
    await expect(page.getByRole("region", { name: "Online booking and after-hours" }).getByText(BOOKING)).toHaveCount(0);
    await found.getByText("Dismissed (1)").click();
    await expect(found).toContainText("Why: The booking page is linked in the footer");
    await axe(page);
    await found.getByRole("button", { name: `Open again: ${BOOKING}` }).click();
    await expect(page.getByRole("region", { name: "Online booking and after-hours" }).getByText(BOOKING)).toBeVisible();
    await expect(found.getByText(/Dismissed \(/)).toHaveCount(0);
  });

  test("staff assigned to the agency's own account see the audit; staff not assigned get a 404 at the audits page", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/business-audits`);
    await expect(page.getByRole("link", { name: "Lumen Aesthetics" })).toBeVisible();
    await page.getByRole("link", { name: "Lumen Aesthetics" }).click();
    await expect(page).toHaveURL(auditPath);
    await hydrated(page);
    await expect(page.getByRole("button", { name: "More actions for this audit" })).toHaveCount(0); // Delete is the owners' and admins'
    expect((await page.goto("/agency/site-optouts"))?.status()).toBe(404);

    await page.context().clearCookies();
    await loginWithMfa(page, other);
    const response = await page.goto(`/clients/${clientId}/business-audits`);
    expect(response?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  });

  test("the owner adds a site opt-out, and a new audit of that site (or one under it) is refused in words", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, "/agency/site-optouts");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Site opt-outs" })).toHaveAttribute("aria-current", "page");
    await page.getByLabel("Site (required)").fill(`https://www.${OPTED_OUT}/contact`);
    await page.getByLabel("Why").fill("Asked by email");
    await page.getByRole("button", { name: "Add site" }).click();
    await expect(page.getByText("Added. No new audit reads that site or any site under it.")).toBeVisible();
    await expect(page.getByRole("rowheader", { name: OPTED_OUT })).toBeVisible();
    await axe(page);

    await open(page, `/clients/${clientId}/business-audits/new`);
    await page.getByLabel("Website (required)").fill(`shop.${OPTED_OUT}`);
    await page.getByLabel("Business name").fill("Quiet Spa");
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page.getByText("This site asked not to be read.")).toBeVisible();

    await open(page, "/agency/site-optouts");
    await menuAction(page, `More actions for ${OPTED_OUT}`, "Remove from the list");
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText(`Removed ${OPTED_OUT}. Audits may read it again.`)).toBeVisible();
  });

  test("the owner deletes the audit, and the list is empty again", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, auditPath);
    await menuAction(page, "More actions for this audit", "Delete audit");
    // fix round 1, M9: the question says what goes now and what stays (stored screenshot files stay until the retention pass, Task 15)
    await expect(page.getByRole("dialog")).toContainText(
      "Its checks, findings and proof go now. Any screenshot files it saved stay in storage for now. The company and its deal stay.",
    );
    await page.getByRole("dialog").getByRole("button", { name: "Delete audit" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/business-audits$`));
    await expect(page.getByText("No audits yet")).toBeVisible();
  });

  // fix round 1, M6: New audit from a deal takes the deal's company (through the deal's company link) as the business, and its website
  test("New audit from a deal names the deal and its business, and fills in the business's website", async ({ page }) => {
    const [deal] = localQuery<{ id: number }>(`
      with p as (insert into public.pipelines (client_id, key, name) values (${clientId}, 'e2e-audit', 'E2E audit deals') returning id, client_id),
           s as (insert into public.pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from p returning id, pipeline_id, client_id),
           co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Harbor Plumbing', 'harbor-e2e.example') returning id)
      insert into public.opportunities (client_id, pipeline_id, stage_id, company_id, name)
      select s.client_id, s.pipeline_id, s.id, co.id, 'Harbor deal' from s, co returning id`);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/business-audits/new?deal=${deal!.id}`);
    await expect(page.getByText("For the deal Harbor deal, business Harbor Plumbing.")).toBeVisible();
    await expect(page.getByLabel("Website (required)")).toHaveValue("https://harbor-e2e.example");
    await expect(page.getByLabel("Business name")).toHaveCount(0); // the deal's company is the business
    await axe(page);
  });
});
