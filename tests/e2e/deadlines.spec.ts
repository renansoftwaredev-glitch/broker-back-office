import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMemberInEmptyAgency, createPackClient, deleteAgency, deleteUserByEmail, enrollTotp } from "./users";

// State deadlines (engine Task 90), taken off both HQs (Task F1-11, C482, EN757; Renan 2026-11-10 on the deadline cards: "Remove them"). The
// data stays: this spec's own funding client has deadlines due (Texas, California), one said not to apply and a registration whose deadline
// was marked done, yet Agency HQ's and Funding HQ's Needs you show no deadline, no button for one and no "Not applying" list; the
// registrations page still says who marked the deadline done (C25). The installable app: the install words are in the account menu, the
// manifest is served to a browser with no session, its icons resolve, and Chromium finds the app installable.
const ownerEmail = "e2e-deadlines-owner@example.com";
const CLIENT = "E2E Deadlines Funding";
// what a deadline line said on either HQ (the client's own name holds "Deadlines", so not that word alone)
const DEADLINE_WORDS = /State deadline|Texas|California|Virginia|Mark as done|Does not apply|Not applying|Official source|Open deadlines/;
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-11"; // Task F1-11's design record: never staged
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
let owner: Credentials;
let agencyId = 0;
let clientId = 0;

test.describe.serial("state deadlines", () => {
  test.beforeAll(async () => {
    const created = await createMemberInEmptyAgency(ownerEmail);
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    // a broker profile's business address on file, so Funding HQ's Needs you asks for nothing else (hqNeeds, F1-9 fix round 1 I1)
    localQuery(`insert into public.broker_profiles (client_id, address) values (${clientId}, '100 Congress Ave, Austin, TX 78701') returning client_id`);
    // as the removed buttons left them: Virginia's registration marked done by the owner (C25), California's report said not to apply (C32)
    localQuery(
      `insert into public.registrations (client_id, state, kind, status, updated_by, done_by, done_at)
       select ${clientId}, 'VA', 'sales_based_broker', 'active', u.id, u.id, now() from auth.users u where u.email = '${ownerEmail}' returning id`,
    );
    localQuery(
      `insert into private.state_deadline_skips (client_id, state, kind, skipped_by, skipped_at)
       select ${clientId}, 'CA', 'annual_report', u.id, now() from auth.users u where u.email = '${ownerEmail}' returning client_id`,
    );
  });
  test.afterAll(async () => {
    await deleteAgency(agencyId);
    await deleteUserByEmail(ownerEmail);
  });

  test("C482: neither HQ shows a state deadline, though the client has deadlines due, one not applying and one marked done", async ({ page }) => {
    // the data is still there: the deadlines the HQs showed before (Texas's registration and Virginia's yearly fee) are due for this client
    const due = localQuery<{ state: string }>(`select state from private.state_deadlines_open(array[${Number(clientId)}]::bigint[], current_date) order by state`);
    expect(due.map((d) => d.state)).toEqual(expect.arrayContaining(["TX", "VA"]));

    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await hydrated(page);
    const agencyNeeds = page.getByRole("region", { name: /^Needs you/ });
    await expect(agencyNeeds).toBeVisible();
    await expect(agencyNeeds).not.toContainText(DEADLINE_WORDS);
    await expect(agencyNeeds.getByRole("link", { name: /^Open deadlines/ })).toHaveCount(0);
    await expect(page.locator(`a[href$="/clients/${clientId}/funding#needs"]`)).toHaveCount(0);
    // the install words moved from the foot of HQ to the account menu
    await expect(page.locator("main")).not.toContainText("Install the app");
    await page.getByRole("button", { name: ownerEmail }).click();
    await page.getByText("Install the app on your phone").click();
    await expect(page.getByText("On iPhone, open this page in Safari, tap Share, then Add to Home Screen.", { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Install the app on your phone")).toBeHidden(); // the menu has closed before the check
    await axe(page);
    await shot(page, "agency-hq-1440");

    await page.goto(`/clients/${clientId}/funding`);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
    const needs = page.getByRole("region", { name: /^Needs you/ });
    await expect(needs.getByText(/^Nothing needs you today/)).toBeVisible();
    await expect(needs).not.toContainText(DEADLINE_WORDS);
    await expect(page.getByRole("region", { name: "Not applying" })).toHaveCount(0);
    await expect(page.locator("main").getByRole("button", { name: /^(Mark as done|Does not apply|Undo)/ })).toHaveCount(0);
    await axe(page);
    await shot(page, "funding-hq-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    await expect(needs.getByText(/^Nothing needs you today/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390 px").toBe(true);
    await axe(page);
    await shot(page, "funding-hq-390");
    await page.setViewportSize({ width: 1440, height: 900 });

    // C25: the registrations page still says who marked Virginia's deadline done, and when
    await page.goto(`/clients/${clientId}/settings/registrations`);
    const virginia = page.getByRole("region", { name: /^Virginia/ });
    await expect(virginia.getByText("Deadline marked done")).toBeVisible();
    await expect(virginia.getByText(`, by ${ownerEmail}`)).toBeVisible();
    await axe(page);
  });
});

test("the manifest is served without a session, its icons resolve, and Chromium can install the app", async ({ page, request }) => {
  const response = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = (await response.json()) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
  expect([manifest.name, manifest.start_url, manifest.display]).toEqual(["Trifecta", "/", "standalone"]);
  for (const icon of manifest.icons) {
    const file = await request.get(icon.src, { maxRedirects: 0 });
    expect(file.status(), icon.src).toBe(200);
    expect(file.headers()["content-type"], icon.src).toBe("image/png");
    const png = await file.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)].join("x"), icon.src).toBe(icon.sizes);
  }

  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", /^\/manifest\.webmanifest/);
  const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect((await request.get(apple!, { maxRedirects: 0 })).status()).toBe(200);
  // what Chrome checks before it offers to install (no service worker is needed since Chrome 108 on Android and 112 on desktop)
  const cdp = await page.context().newCDPSession(page);
  const { errors } = (await cdp.send("Page.getAppManifest")) as { errors: { message: string }[] };
  expect(errors).toEqual([]);
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as { installabilityErrors: { errorId: string }[] };
  expect(installabilityErrors).toEqual([]);
});
