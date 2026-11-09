import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMemberInEmptyAgency, createPackClient, deleteAgency, deleteUserByEmail, enrollTotp } from "./users";

// State deadlines and the installable app (engine Task 90). This spec's own owner, in an agency of their own with one funding client:
// Agency HQ names Texas's registration date in Needs you (Task 98-1c); Funding HQ shows it with its official source; "Mark as done" records the registration and the line
// goes, recording who marked it and when (shown on the registrations page) and an audit row (Task 92-9, C25). "Does not apply" says who and
// when (C32), and a renewal of a held registration has no "Does not apply" (C31). The manifest is served to a browser with no session, its
// icons resolve, and Chromium finds the app installable.
const ownerEmail = "e2e-deadlines-owner@example.com";
const CLIENT = "E2E Deadlines Funding";
const TEXAS = "Texas: register your business with the state by Dec 31, 2026";
let owner: Credentials;
let agencyId = 0;
let clientId = 0;

// Task 98-3a: on Funding HQ the deadlines are lines of Needs you, first on the page
const deadlines = (page: Page) => page.getByRole("region", { name: /^Needs you/ });
const heading = (page: Page) => deadlines(page).getByRole("heading", { level: 2, name: /^Needs you/ });

test.describe.serial("state deadlines", () => {
  test.beforeAll(async () => {
    const created = await createMemberInEmptyAgency(ownerEmail);
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    // F1-9 fix round 1 I1 (EN719): Funding HQ's needs list also asks for a broker profile's business address (hqNeeds); with one on file,
    // marking Texas done and California as not applying still leaves the list empty, which this spec checks
    localQuery(`insert into public.broker_profiles (client_id, address) values (${clientId}, '100 Congress Ave, Austin, TX 78701') returning client_id`);
  });
  test.afterAll(async () => {
    await deleteAgency(agencyId);
    await deleteUserByEmail(ownerEmail);
  });

  test("Agency HQ names Texas's date in Needs you; Funding HQ shows its source, and Mark as done clears it on both", async ({ page }) => {
    await loginWithMfa(page, owner);
    // Task 98-1c: Agency HQ lists the client's deadlines as one Needs you line, with one button to Funding HQ, where they are marked
    await page.goto("/hq");
    await hydrated(page);
    const needs = page.getByRole("region", { name: /^Needs you/ });
    const line = needs.getByRole("listitem").filter({ hasText: TEXAS });
    await expect(line).toContainText(CLIENT);
    await expect(line).toContainText(/Also due: California: file the commercial financing annual report by Mar 15, 20\d\d\./);
    await expect(line.getByRole("link", { name: `Open deadlines: ${CLIENT}, ${TEXAS}` })).toHaveAttribute("href", `/clients/${clientId}/funding#needs`);
    // the install words moved from the foot of HQ to the account menu
    await expect(page.locator("main")).not.toContainText("Install the app");
    await page.getByRole("button", { name: ownerEmail }).click();
    await page.getByText("Install the app on your phone").click();
    await expect(page.getByText("On iPhone, open this page in Safari, tap Share, then Add to Home Screen.", { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Install the app on your phone")).toBeHidden(); // the menu has closed before the check
    await axe(page);

    await line.getByRole("link", { name: /^Open deadlines/ }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/funding#needs$`));
    await hydrated(page);
    const region = deadlines(page);
    await expect(region.getByText(TEXAS)).toBeVisible();
    const source = region.getByRole("link", { name: "Official source for Texas (opens in a new tab)" });
    await expect(source).toHaveAttribute("href", "https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/");
    await expect(source).toHaveAttribute("target", "_blank");
    await axe(page);

    await region.getByRole("button", { name: `Mark as done: ${TEXAS}` }).click();
    await expect(region.getByRole("status")).toHaveText(`Marked done: ${TEXAS}.`);
    await expect(region.getByText(TEXAS, { exact: true })).toHaveCount(0);
    await expect(heading(page)).toBeFocused(); // review M2: the line went, focus did not

    // "Does not apply" (ruling EN196) hides California's line without a registration; Undo brings it back
    const california = /^California: file the commercial financing annual report by Mar 15, 20\d\d$/;
    const caLine = region.getByRole("listitem").filter({ has: page.getByText(california) });
    const caText = (await caLine.getByText(california).innerText()).trim();
    await caLine.getByRole("button", { name: `Does not apply: ${caText}` }).click();
    await expect(region.getByRole("status")).toHaveText(`Marked as not applying: ${caText}. Undo is under Not applying.`);
    await expect(region.getByText(california)).toHaveCount(0);
    await expect(region.getByText(`California: file the commercial financing annual report. By ${ownerEmail} on `)).toBeVisible(); // C32: who and when
    await expect(region.getByText(/^Nothing needs you today/)).toBeVisible(); // the region stays with its status (review M2)
    await expect(heading(page)).toBeFocused();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.registrations where client_id = ${Number(clientId)} and state = 'CA'`)).toEqual([{ n: 0 }]);
    await axe(page);
    await region.getByRole("button", { name: "Undo: California: file the commercial financing annual report" }).click();
    await expect(region.getByRole("status")).toHaveText("Applies again: California: file the commercial financing annual report.");
    await expect(region.getByText(california)).toBeVisible();
    expect(localQuery<{ status: string; by: boolean; marked: boolean }>(
      `select r.status, r.updated_by = u.id as by, r.done_by = u.id and r.done_at is not null as marked
       from public.registrations r, auth.users u where u.email = '${ownerEmail}' and r.client_id = ${Number(clientId)} and r.state = 'TX'`,
    )).toEqual([{ status: "active", by: true, marked: true }]);
    // C25: one audit row per mark, skip and undo
    expect(localQuery<{ action: string }>(
      `select action from public.audit_log where client_id = ${Number(clientId)} and action like 'deadline.%' order by id`,
    ).map((r) => r.action)).toEqual(["deadline.marked_done", "deadline.skipped", "deadline.unskipped"]);

    // C31: a renewal of a registration the client holds always applies, so it has "Mark as done" and no "Does not apply"
    localQuery(`insert into public.registrations (client_id, state, kind, status) values (${Number(clientId)}, 'VA', 'sales_based_broker', 'active') returning id`);
    await page.reload();
    await hydrated(page);
    const virginia = /^Virginia: pay the annual registration fee by Sep 15, 20\d\d$/;
    const vaLine = deadlines(page).getByRole("listitem").filter({ has: page.getByText(virginia) });
    await expect(vaLine.getByRole("button", { name: /^Mark as done: Virginia/ })).toBeVisible();
    await expect(vaLine.getByRole("button", { name: /^Does not apply/ })).toHaveCount(0);

    // C25: the registrations page says who marked Texas done, and when
    await page.goto(`/clients/${clientId}/settings/registrations`);
    const texas = page.getByRole("region", { name: /^Texas/ });
    await expect(texas.getByText("Deadline marked done")).toBeVisible();
    await expect(texas.getByText(`, by ${ownerEmail}`)).toBeVisible();
    await axe(page);

    // Agency HQ follows: Texas is gone from Needs you, California is back as the client's line
    await page.goto("/hq");
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByText(TEXAS)).toHaveCount(0);
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByText(california)).toBeVisible();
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
