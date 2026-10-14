import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMemberInEmptyAgency, createPackClient, deleteAgency, deleteUserByEmail, enrollTotp } from "./users";

// State deadlines and the installable app (engine Task 90). This spec's own owner, in an agency of their own with one funding client:
// Agency HQ and Funding HQ show Texas's registration date with its official source; "Mark as done" records the registration and the line
// goes. The manifest is served to a browser with no session, its icons resolve, and Chromium finds the app installable.
const ownerEmail = "e2e-deadlines-owner@example.com";
const CLIENT = "E2E Deadlines Funding";
const TEXAS = "Texas: register your business with the state by Dec 31, 2026";
let owner: Credentials;
let agencyId = 0;
let clientId = 0;

const deadlines = (page: Page) => page.getByRole("region", { name: "State deadlines" });

test.describe.serial("state deadlines", () => {
  test.beforeAll(async () => {
    const created = await createMemberInEmptyAgency(ownerEmail);
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
  });
  test.afterAll(async () => {
    await deleteAgency(agencyId);
    await deleteUserByEmail(ownerEmail);
  });

  test("Funding HQ and Agency HQ show Texas's date with its source; Mark as done clears it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding`);
    await hydrated(page);
    await expect(deadlines(page).getByText(TEXAS)).toBeVisible();
    await axe(page);

    await page.goto("/hq");
    await hydrated(page);
    const region = deadlines(page);
    await expect(region.getByText(TEXAS)).toBeVisible();
    await expect(region.getByRole("listitem").filter({ hasText: TEXAS })).toContainText(`For ${CLIENT}`);
    const source = region.getByRole("link", { name: "Official source for Texas (opens in a new tab)" });
    await expect(source).toHaveAttribute("href", "https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/");
    await expect(source).toHaveAttribute("target", "_blank");
    await expect(page.getByText("Install the app on your phone: on iPhone, open this page in Safari, tap Share, then Add to Home Screen.", { exact: false })).toBeVisible();
    await axe(page);

    await region.getByRole("button", { name: `Mark as done: ${TEXAS}, ${CLIENT}` }).click();
    await expect(region.getByRole("status")).toHaveText(`Marked done: ${TEXAS}.`);
    await expect(region.getByText(TEXAS, { exact: true })).toHaveCount(0);
    await expect(region.getByRole("heading", { name: "State deadlines" })).toBeFocused(); // review M2: the line went, focus did not

    // "Does not apply" (ruling EN196) hides California's line without a registration; Undo brings it back
    const california = /^California: file the commercial financing annual report by Mar 15, 20\d\d$/;
    const line = region.getByRole("listitem").filter({ has: page.getByText(california) });
    const caText = (await line.locator("p.font-medium").innerText()).trim();
    await line.getByRole("button", { name: `Does not apply: ${caText}, ${CLIENT}` }).click();
    await expect(region.getByRole("status")).toHaveText(`Marked as not applying, ${CLIENT}: ${caText}. Undo is under Not applying.`);
    await expect(region.getByText(california)).toHaveCount(0);
    await expect(region.getByText("Nothing due.")).toBeVisible(); // the region stays with its status (review M2)
    await expect(region.getByRole("heading", { name: "State deadlines" })).toBeFocused();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.registrations where client_id = ${Number(clientId)} and state = 'CA'`)).toEqual([{ n: 0 }]);
    await axe(page);
    await region.getByRole("button", { name: `Undo: California: file the commercial financing annual report, ${CLIENT}` }).click();
    await expect(region.getByRole("status")).toHaveText(`Applies again, ${CLIENT}: California: file the commercial financing annual report.`);
    await expect(region.getByText(california)).toBeVisible();
    expect(localQuery<{ status: string; by: boolean }>(
      `select r.status, r.updated_by = (select id from auth.users where email = '${ownerEmail}') as by from public.registrations r where r.client_id = ${Number(clientId)} and r.state = 'TX'`,
    )).toEqual([{ status: "active", by: true }]);

    await page.goto(`/clients/${clientId}/funding`);
    await hydrated(page);
    await expect(deadlines(page).getByText(TEXAS)).toHaveCount(0);
    await expect(deadlines(page).getByText(/^California: file the commercial financing annual report by Mar 15, 20\d\d$/)).toBeVisible();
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
