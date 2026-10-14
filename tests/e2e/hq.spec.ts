import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import {
  addMemberToAgency, assignClients, createMemberInEmptyAgency, deleteAgency, deleteUserByEmail, enrollTotp, removeAppErrors, removeHealthProblem, seedAgencyWhereStaff,
  seedConnection, seedFailedRuns, seedHealthProblem, seedHqClients, seedPayment, seedPublishedWorkflow, setMonthlyFee,
} from "./users";

const ownerEmail = "e2e-hq-owner@example.com"; // this spec's own owner, in an agency of their own, with their own TOTP factor
const staffEmail = "e2e-hq-staff@example.com"; // a staff member of that agency, with a TOTP factor of their own
let owner: Credentials;
let staff: Credentials;
let agencyId = 0;
let seeded = { alpha: 0, beta: 0, gamma: 0 };

const row = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });
const clientsTable = (page: Page) => page.getByRole("table", { name: "Clients" });
// The cell of a client's row under a column heading. The client's name is the row header, so it is not one of the cells.
async function cell(page: Page, client: string, column: string) {
  const index = (await clientsTable(page).getByRole("columnheader").allInnerTexts()).indexOf(column);
  expect(index, `a column headed ${column}`).toBeGreaterThan(0);
  return row(page, client).getByRole("cell").nth(index - 1);
}

test.describe.serial("agency hq", () => {
  test.beforeAll(async () => {
    test.setTimeout(12 * 60_000); // seedHqClients may wait up to 10 minutes for a week or month boundary to pass
    const created = await createMemberInEmptyAgency(ownerEmail); // names the agency, so global setup removes it after a crashed run
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    const { password } = await addMemberToAgency(staffEmail, agencyId, "staff");
    staff = { email: staffEmail, password, totpSecret: await enrollTotp(staffEmail, password) };
    seeded = await seedHqClients(agencyId);
    await seedPayment(seeded.alpha, 15_000); // Task 24: $150.00 collected for Alpha this month
    await assignClients(staffEmail, [seeded.alpha, seeded.beta, seeded.gamma]); // staff reach only the clients assigned to them
  });
  test.afterAll(async () => {
    await deleteAgency(agencyId);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("owner: tiles, table order and flags", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await expect(page.getByRole("heading", { level: 1, name: "Agency HQ" })).toBeVisible();
    await expect(page.getByText("3 active clients", { exact: true })).toBeVisible();
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    for (const [name, value] of [
      ["Monthly recurring revenue", "$797.00"],
      ["Renewals in the next 30 days", "1"],
      ["Clients needing attention", "2"],
      ["Won for clients this month", "$2,000.00"],
      ["Collected for clients this month", "$150.00"],
      ["New leads this week", "3"],
    ] as const)
      await expect(tiles.getByRole("link", { name: new RegExp(`^${name} ${value.replace(/[$.]/g, "\\$&")}\\.`) })).toBeVisible();
    const names = await clientsTable(page).getByRole("rowheader").allInnerTexts();
    expect(names).toEqual(["HQ Alpha", "HQ Beta", "HQ Gamma"]); // 3 flags, 2 flags, none
    for (const flag of ["Renewal due", "Overdue work", "Sync failed"]) await expect(row(page, "HQ Alpha")).toContainText(flag);
    await expect(row(page, "HQ Alpha").locator("ul svg")).toHaveCount(3); // words plus an icon
    for (const text of ["No new leads", "Payment problem", "Past due"]) await expect(row(page, "HQ Beta")).toContainText(text);
    await expect(row(page, "HQ Gamma").getByRole("link", { name: "No billing record" })).toHaveAttribute("href", `/clients/${seeded.gamma}/settings/billing`);
    await expect(await cell(page, "HQ Gamma", "Flags")).toHaveText("None"); // not the Pack cell, which says None too
    await expect(row(page, "HQ Alpha").getByRole("link", { name: "HQ Alpha" })).toHaveAttribute("href", `/clients/${seeded.alpha}`);
    await expect(row(page, "HQ Alpha")).toContainText("$497.00");
    await expect(row(page, "HQ Alpha")).toContainText("$1,000.00"); // open pipeline
    await expect(await cell(page, "HQ Alpha", "Last sync")).toHaveText("Failed");
    await expect(await cell(page, "HQ Beta", "Last sync")).toHaveText("Never");
    await expect(page.locator("body")).not.toContainText("NaN");
  });

  test("owner: Health says what to do, Errors lists a browser error with no personal data (Task 89)", async ({ page }) => {
    const key = "webhook_failing:e2e-hq";
    const route = "/e2e-hq-errors";
    await seedHealthProblem(key, "E2E webhooks failed 5 times in a row (last answer 403).", "Copy the signing secret again and redeploy.");
    try {
      await loginWithMfa(page, owner);
      await page.goto("/hq");
      await hydrated(page);
      // a browser error, reported as reportBrowserError sends it (with a message and an email address the app must drop)
      const status = await page.evaluate(async (path) => {
        const body = JSON.stringify({ route: `${path}/77?email=pat@example.com`, name: "TypeError", message: "pat@example.com", stack: "TypeError: pat@example.com\n    at load (/x.js:1:2)\n    at pat@example.com" });
        return (await fetch("/api/errors", { method: "POST", headers: { "content-type": "application/json" }, body })).status;
      }, route);
      expect(status).toBe(204);
      await page.reload();
      const health = page.getByRole("region", { name: "Health" });
      await expect(health.getByText("E2E webhooks failed 5 times in a row (last answer 403).")).toBeVisible();
      await expect(health.getByText("What to do: Copy the signing secret again and redeploy.")).toBeVisible();
      const errors = page.getByRole("table", { name: "Errors, newest first" });
      const reported = errors.getByRole("row").filter({ hasText: `${route}/[id]` });
      await expect(reported).toHaveCount(1);
      await expect(reported).toContainText("In the browser");
      await expect(reported).toContainText("TypeError");
      await expect(page.locator("main")).not.toContainText("pat@example.com");
    } finally {
      await removeHealthProblem(key);
      await removeAppErrors(route);
    }
  });

  test("tiles link to the list behind them", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await hydrated(page); // a link clicked before React takes over reloads the page, which would replace the element probed below
    // The status region is on the page before any filter and is the same element after one (a client-side navigation), so a screen reader announces its text.
    const status = page.locator('#clients [role="status"]');
    await expect(status).toHaveText("");
    await status.evaluate((element) => element.setAttribute("data-probe", "same"));
    await page.getByRole("link", { name: /^Clients needing attention 2\./ }).click();
    await expect(page).toHaveURL(/\/hq\?show=attention#clients$/);
    await expect(status).toHaveText("Showing clients that need attention. Show all clients");
    await expect(status).toHaveAttribute("data-probe", "same");
    await expect(clientsTable(page).locator("tbody tr")).toHaveCount(2);
    await page.getByRole("link", { name: "Show all clients" }).click();
    await expect(clientsTable(page).locator("tbody tr")).toHaveCount(3);
    await page.getByRole("link", { name: /^Renewals in the next 30 days 1\./ }).click();
    await expect(page).toHaveURL(/\/hq\?show=renewals#clients$/);
    await expect(clientsTable(page).getByRole("rowheader")).toHaveText(["HQ Alpha"]);
    await page.goto("/hq?show=billed");
    await expect(clientsTable(page).getByRole("rowheader")).toHaveText(["HQ Alpha", "HQ Beta"]); // Gamma has no billing record
  });

  test("staff: no money tiles, no billing columns, no billing flags", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto("/hq");
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    await expect(tiles.getByRole("link")).toHaveCount(4);
    await expect(tiles.getByRole("link", { name: /^Clients needing attention 2\./ })).toBeVisible();
    // the clients' collections are their revenue, like Won for clients (Task 24): staff see them for the clients assigned to them
    await expect(tiles.getByRole("link", { name: /^Collected for clients this month \$150\.00\./ })).toBeVisible();
    for (const header of ["Billing", "Monthly fee"]) await expect(page.getByRole("columnheader", { name: header })).toHaveCount(0);
    for (const text of ["$797.00", "$497.00", "Past due", "Payment problem", "Renewal due", "No billing record", "Monthly recurring revenue"])
      await expect(page.locator("main")).not.toContainText(text);
    await expect(row(page, "HQ Alpha")).toContainText("Overdue work");
    await expect(row(page, "HQ Beta")).toContainText("No new leads");
    // A money filter in the address changes nothing for staff, and the page does not claim to be filtered.
    await page.goto("/hq?show=billed");
    await expect(clientsTable(page).getByRole("rowheader")).toHaveCount(3);
    await expect(page.locator('#clients [role="status"]')).toHaveText("");
    // Health and Errors are for agency owners (Task 89)
    await expect(page.getByRole("heading", { name: "Health" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Errors" })).toHaveCount(0);
  });

  test("the sidebar's Agency section starts with HQ, and the table scrolls inside its card at 375 px", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    const agency = page.getByRole("navigation", { name: "Main" }).getByRole("list", { name: "Agency" });
    await expect(agency.getByRole("link").first()).toHaveText("HQ");
    await expect(agency.getByRole("link", { name: "HQ", exact: true })).toHaveAttribute("aria-current", "page");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(clientsTable(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const card = page.locator(".overflow-x-auto").filter({ has: clientsTable(page) });
    expect(await card.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true); // the table is wider than the card, so the card scrolls
  });

  // Near the end of the block: it changes Alpha's fee, which the tests above count.
  test("a revenue over $1,000,000 stays inside its tile at 1280 px", async ({ page }) => {
    await setMonthlyFee(seeded.alpha, 100_000_000); // $1,000,000.00 a month; with Beta's $300.00 the tile reads $1,000,300.00
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/hq");
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    await expect(tiles.getByRole("link", { name: /^Monthly recurring revenue \$1,000,300\.00\./ })).toBeVisible();
    await expect(tiles.getByRole("link")).toHaveCount(6);
    // Each value, and each tile around it, is no wider inside than it is on screen: nothing is cut off or spills out.
    const overflowing = await tiles.locator("a, a > span:last-child").evaluateAll((elements) => elements.filter((element) => element.scrollWidth > element.clientWidth).map((element) => element.textContent));
    expect(overflowing).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  // Near the end of the block: it gives Gamma a flag, which the tests above count.
  test("HQ shows Workflow failing for a client with a failed run and links to its workflows", async ({ page }) => {
    const workflowId = await seedPublishedWorkflow(seeded.gamma, "Missed call follow-up");
    await seedFailedRuns(seeded.gamma, workflowId, 1);
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await expect(page.getByRole("region", { name: "Agency numbers" }).getByRole("link", { name: /^Clients needing attention 3\./ })).toBeVisible();
    const flags = await cell(page, "HQ Gamma", "Flags");
    await expect(flags).toHaveText("Workflow failing");
    await expect(flags.locator("svg")).toHaveCount(1); // the words plus an icon
    const link = flags.getByRole("link", { name: "Workflow failing" });
    await expect(link).toHaveAttribute("href", `/clients/${seeded.gamma}/workflows`);
    await hydrated(page);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/clients/${seeded.gamma}/workflows$`));
    await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
    const banner = page.getByRole("region", { name: "Workflow problems" });
    await expect(banner).toHaveText("1 workflow has failed runs: Missed call follow-up. Retry, skip or remove them in the run log.");
    await expect(banner.getByRole("link", { name: "Missed call follow-up" })).toHaveAttribute("href", `/clients/${seeded.gamma}/workflows/${workflowId}/runs?status=failed`);
  });

  // Last in the block, after the failed run above: the banner names each reason HQ counts, not failed runs only (EN61).
  test("a broken connection a live workflow needs shows in the workflow list with where to reconnect it", async ({ page }) => {
    await seedPublishedWorkflow(seeded.gamma, "Text the new lead", { enabled: true, needs: ["twilio"] });
    await seedConnection(seeded.gamma, "twilio", "invalid");
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await expect((await cell(page, "HQ Gamma", "Flags")).getByRole("link", { name: "Workflow failing" })).toBeVisible();
    await page.goto(`/clients/${seeded.gamma}/workflows`);
    const lines = page.getByRole("region", { name: "Workflow problems" }).getByRole("listitem");
    await expect(lines).toHaveText([
      "1 workflow has failed runs: Missed call follow-up. Retry, skip or remove them in the run log.",
      "Twilio stopped working, and a workflow that is on needs it: reconnect it in Connections.",
    ]);
    await expect(lines.nth(1).getByRole("link", { name: "Connections" })).toHaveAttribute("href", `/clients/${seeded.gamma}/settings/connections`);
  });
});

// A user can own one agency and be staff in another. In the other, the database sends no billing columns, so HQ must not call a client there
// "No billing record" (the Billing tab would answer 404), and the tiles must not count it.
test.describe.serial("agency hq, owner of one agency and staff of another", () => {
  const mixedEmail = "e2e-hq-mixed@example.com";
  let mixed: Credentials;
  let ownAgency = 0;
  let otherAgency = 0;
  let own = { alpha: 0, beta: 0, gamma: 0 };
  test.beforeAll(async () => {
    test.setTimeout(12 * 60_000); // seedHqClients may wait up to 10 minutes for a week or month boundary to pass
    const created = await createMemberInEmptyAgency(mixedEmail);
    ownAgency = created.agencyId;
    mixed = { email: mixedEmail, password: created.password, totpSecret: await enrollTotp(mixedEmail, created.password) };
    own = await seedHqClients(ownAgency);
    otherAgency = (await seedAgencyWhereStaff(mixedEmail)).agencyId; // "HQ Delta", assigned
  });
  test.afterAll(async () => {
    await deleteAgency(otherAgency);
    await deleteAgency(ownAgency);
    await deleteUserByEmail(mixedEmail);
  });

  test("the other agency's client shows a dash and no billing link, and adds nothing to the money tiles", async ({ page }) => {
    await loginWithMfa(page, mixed);
    await page.goto("/hq");
    await expect(page.getByText("4 active clients", { exact: true })).toBeVisible(); // Delta is reachable as staff
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    // Delta's active $123.00 and its renewal in 10 days are not in the owned agency's $797.00 and 1 renewal.
    await expect(tiles.getByRole("link", { name: /^Monthly recurring revenue \$797\.00\./ })).toBeVisible();
    await expect(tiles.getByRole("link", { name: /^Renewals in the next 30 days 1\./ })).toBeVisible();
    await expect(tiles.getByRole("link", { name: /^Clients needing attention 2\./ })).toBeVisible();
    const delta = row(page, "HQ Delta");
    await expect(delta).toBeVisible();
    await expect(delta.getByText("Not shown")).toHaveCount(2); // the Billing and Monthly fee cells, read aloud
    await expect(await cell(page, "HQ Delta", "Billing")).toContainText("—");
    await expect(await cell(page, "HQ Delta", "Monthly fee")).toContainText("—");
    await expect(delta.getByRole("link")).toHaveCount(1); // the client's own link, no billing link
    await expect(page.locator("main")).not.toContainText("$123.00");
    // Control: a client of the owned agency that has no record still links to its Billing tab.
    await expect(row(page, "HQ Gamma").getByRole("link", { name: "No billing record" })).toHaveAttribute("href", `/clients/${own.gamma}/settings/billing`);
  });
});
