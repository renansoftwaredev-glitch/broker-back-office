import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import {
  addMemberToAgency, appErrorCodes, assignClients, createMember, createMemberInEmptyAgency, createPackClient, deleteAgency, deleteClientsNamed, deleteUserByEmail, enrollTotp,
  makePlatformOwner, putOnPlan, removeAppErrors, removeHealthProblem, restorePlatformOwner, seedAgencyWhereStaff, seedConnection, seedFailedRuns, seedHealthProblem, seedHqClients,
  seedPayment, seedProspectingAccount, seedPublishedWorkflow, setMonthlyFee, superuser,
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
  await expect(clientsTable(page).getByRole("columnheader").first()).toBeVisible(); // the table streams in after HQ's loading state (Task 99)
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
    // carry C33 (98-1 fix I-2): none of the seeded clients has finished Getting started (no contact, no sender, no workflow on)
    // 98-1 re-review N-2: the count opens the first client not set up yet (its Home holds the checklist)
    await expect(page.locator('[data-slot="page-header"]').getByRole("link", { name: /^0 of 3 set up\. Open the first one not set up yet: / })).toHaveAttribute("href", /^\/clients\/\d+$/);
    // Task 98-1c: four tiles (no "Clients needing attention" for owners: Needs you lists them); collected is the Won tile's line
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    await expect(tiles.getByRole("link")).toHaveCount(4);
    for (const [name, value] of [
      ["Monthly recurring revenue", "$797"],
      ["Won for clients this month", "$2,000"],
      ["New leads this week", "3"],
      ["Renewals in the next 30 days", "1"],
    ] as const)
      await expect(tiles.getByRole("link", { name: new RegExp(`^${name} ${value.replace(/[$.]/g, "\\$&")}\\.`) })).toBeVisible();
    await expect(tiles.getByRole("link", { name: /^Won for clients/ })).toContainText("$150 collected so far");
    // Needs you: one line per flag, each with one button to where it is fixed
    const needs = page.getByRole("region", { name: /^Needs you/ });
    await expect(needs.getByRole("link", { name: "Open billing: HQ Beta, Payment past due" })).toHaveAttribute("href", `/clients/${seeded.beta}/settings/billing`);
    await expect(needs.getByRole("link", { name: "Open sync: HQ Alpha, The last sync failed" })).toHaveAttribute("href", `/clients/${seeded.alpha}/settings/sync`);
    await expect(needs.getByRole("listitem")).toHaveCount(5); // Alpha's 3 flags, Beta's 2
    const names = await clientsTable(page).getByRole("rowheader").getByRole("link").allInnerTexts();
    expect(names).toEqual(["HQ Alpha", "HQ Beta", "HQ Gamma"]); // 3 flags, 2 flags, none
    for (const flag of ["Renewal due", "Overdue work", "Sync failed"]) await expect(row(page, "HQ Alpha")).toContainText(flag);
    await expect(row(page, "HQ Alpha").locator("ul svg")).toHaveCount(3); // words plus an icon
    for (const text of ["No new leads", "Payment problem", "Past due"]) await expect(row(page, "HQ Beta")).toContainText(text);
    await expect(row(page, "HQ Gamma").getByRole("link", { name: "No billing record" })).toHaveAttribute("href", `/clients/${seeded.gamma}/settings/billing`);
    await expect(await cell(page, "HQ Gamma", "Needs")).toHaveText("All good");
    await expect(row(page, "HQ Alpha").getByRole("link", { name: "HQ Alpha" })).toHaveAttribute("href", `/clients/${seeded.alpha}`);
    await expect(row(page, "HQ Alpha")).toContainText("$497") // whole dollars on HQ (98-1 fix I-1);
    await expect(row(page, "HQ Alpha")).toContainText("$1,000"); // open deals
    await expect(page.locator("main")).not.toContainText("Install the app"); // in the account menu since Task 98-1c
    await expect(page.locator("body")).not.toContainText("NaN");
  });

  test("owner: Health says what to do, Errors lists a browser error with no personal data (Task 89)", async ({ page }) => {
    const key = "webhook_failing:e2e-hq";
    // QF-3 SL7: /api/errors keeps a browser's report only on one of the app's pages. A bulk send's page, its ids made up, is one that no
    // other spec reports on; `route` is how it is stored (the ids scrubbed) and `path` the address the reports come from
    const path = "/clients/9999001/documents/bulk";
    const route = "/clients/[id]/documents/bulk";
    await seedHealthProblem(key, "E2E webhooks failed 5 times in a row (last answer 403).", "Copy the signing secret again and redeploy.");
    const before = await makePlatformOwner(seeded.alpha); // Task R6f-3 (P1): Health is the platform's own agency's
    try {
      await loginWithMfa(page, owner);
      await page.goto("/hq");
      await hydrated(page);
      // a browser error, reported as reportBrowserError sends it (with a message and an email address the app must drop)
      const status = await page.evaluate(async (path) => {
        const body = JSON.stringify({ route: `${path}/77?email=pat@example.com`, name: "TypeError", message: "pat@example.com", stack: "TypeError: pat@example.com\n    at load (/x.js:1:2)\n    at pat@example.com" });
        return (await fetch("/api/errors", { method: "POST", headers: { "content-type": "application/json" }, body })).status;
      }, path);
      expect(status).toBe(204);
      // Task C158 (C153): an error thrown in the page goes through the browser's own report with a code (the address is changed first, so
      // this test's row is its own). Task C174 (C173): this one is a script the test injects, with no frame of the app, so it is "foreign":
      // kept, but left out of the app's errors and counted apart
      const sent = page.waitForResponse((r) => r.url().endsWith("/api/errors") && r.request().method() === "POST");
      await page.evaluate((path) => {
        history.replaceState(null, "", `${path}/live`);
        setTimeout(() => (null as unknown as HTMLElement).focus());
      }, path);
      await sent;
      await page.goto("/hq");
      await hydrated(page);
      // one System health line (Task 98-1c), open while a check found a problem; the errors behind its Details
      const health = page.getByRole("region", { name: "System health" });
      await expect(health).toContainText("System health: 1 problem found.");
      await expect(health.getByText("E2E webhooks failed 5 times in a row (last answer 403).")).toBeVisible();
      await expect(health.getByText("What to do: Copy the signing secret again and redeploy.")).toBeVisible();
      const errors = page.getByRole("table", { name: "Errors, newest first" });
      const reported = errors.getByRole("row").filter({ hasText: `${route}/[id]` });
      await expect(reported).toHaveCount(1);
      await expect(reported).toContainText("In the browser");
      await expect(reported).toContainText("TypeError");
      await expect(page.locator("main")).not.toContainText("pat@example.com");
      await expect(errors.getByRole("row").filter({ hasText: `${route}/live` })).toHaveCount(0);
      expect(await appErrorCodes(`${route}/live`)).toEqual(["foreign"]);
      await expect(health.getByText(/^Not counted: \d+ kinds? of browser error from a browser extension or a script added to the page, not from the app\.$/)).toBeVisible();
    } finally {
      await restorePlatformOwner(before, ownerEmail);
      await removeHealthProblem(key);
      await removeAppErrors(route);
    }
  });

  // Task 92-1 fix round 2 (Ruling EN240): a payment notification that could not be recorded stays on System health until an owner or
  // admin presses Mark done; the status line says so and the problem goes
  test("owner: a payment problem stays until Mark done", async ({ page }) => {
    const key = "payment_unrecorded:e2e-hq-done";
    const words = "A payment notification from Stripe for E2E HQ could not be recorded (code 23505).";
    await seedHealthProblem(key, words, "Open E2E HQ, Payments, and check the payment by hand against Stripe (notification evt_e2e): record it if it is missing. Then press Mark done here.");
    const before = await makePlatformOwner(seeded.alpha);
    try {
      await loginWithMfa(page, owner);
      await page.goto("/hq");
      await hydrated(page);
      const health = page.getByRole("region", { name: "System health" });
      const problem = health.getByRole("listitem").filter({ hasText: words });
      await expect(problem).toContainText("What to do: Open E2E HQ, Payments, and check the payment by hand");
      await problem.getByRole("button", { name: `Mark done: ${words}` }).click();
      await expect(health.getByRole("status")).toHaveText(`Marked done: ${words}`);
      await expect(problem).toHaveCount(0);
      await expect(health.locator("summary")).toBeFocused();
    } finally {
      await restorePlatformOwner(before, ownerEmail);
      await removeHealthProblem(key);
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
    await page.getByRole("link", { name: "See every client's flags" }).click(); // Task 98-1c: from Needs you
    await expect(page).toHaveURL(/\/hq\?show=attention#clients$/);
    await expect(status).toHaveText("Showing clients that need attention. Show all clients");
    await expect(status).toHaveAttribute("data-probe", "same");
    await expect(clientsTable(page).locator("tbody tr")).toHaveCount(2);
    await page.getByRole("link", { name: "Show all clients" }).click();
    await expect(clientsTable(page).locator("tbody tr")).toHaveCount(3);
    await page.getByRole("link", { name: /^Renewals in the next 30 days 1\./ }).click();
    await expect(page).toHaveURL(/\/hq\?show=renewals#clients$/);
    await expect(clientsTable(page).getByRole("rowheader").getByRole("link")).toHaveText(["HQ Alpha"]);
    await page.goto("/hq?show=billed");
    await expect(clientsTable(page).getByRole("rowheader").getByRole("link")).toHaveText(["HQ Alpha", "HQ Beta"]); // Gamma has no billing record
  });

  test("staff: no money tiles, no billing columns, no billing flags", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto("/hq");
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    await expect(tiles.getByRole("link")).toHaveCount(3); // won, new leads, clients needing attention (Task 98-1c)
    await expect(tiles.getByRole("link", { name: /^Clients needing attention 2\./ })).toBeVisible();
    // the clients' collections are their revenue, like Won for clients (Task 24): staff see them for the clients assigned to them
    await expect(tiles.getByRole("link", { name: /^Won for clients/ })).toContainText("$150 collected so far");
    for (const header of ["Billing", "Monthly fee"]) await expect(page.getByRole("columnheader", { name: header })).toHaveCount(0);
    for (const text of ["$797", "$497", "Past due", "Payment problem", "Renewal due", "No billing record", "Monthly recurring revenue"])
      await expect(page.locator("main")).not.toContainText(text);
    await expect(row(page, "HQ Alpha")).toContainText("Overdue work");
    await expect(row(page, "HQ Beta")).toContainText("No new leads");
    // A money filter in the address changes nothing for staff, and the page does not claim to be filtered.
    await page.goto("/hq?show=billed");
    await expect(clientsTable(page).getByRole("rowheader").getByRole("link")).toHaveCount(3);
    await expect(page.locator('#clients [role="status"]')).toHaveText("");
    // Health and Errors are for agency owners (Task 89)
    await expect(page.getByRole("region", { name: "System health" })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Errors, newest first" })).toHaveCount(0);
  });

  test("the sidebar's Agency section starts with HQ, and the clients are stacked rows at 375 px", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    const agency = page.getByRole("navigation", { name: "Main" }).getByRole("list", { name: "Agency" });
    await expect(agency.getByRole("link").first()).toHaveText("HQ");
    await expect(agency.getByRole("link", { name: "HQ", exact: true })).toHaveAttribute("aria-current", "page");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(clientsTable(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Task 98-1c (DataList): each client is a stacked row, nothing scrolls sideways, not even inside the card, and New client is pinned below
    const card = page.locator(".overflow-x-auto").filter({ has: clientsTable(page) });
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(row(page, "HQ Alpha")).toHaveCSS("display", "flex");
    await expect(row(page, "HQ Alpha")).toContainText("leads");
    const pinned = page.getByRole("link", { name: "New client" });
    await expect(pinned).toHaveCSS("position", "fixed");
    expect((await pinned.boundingBox())!.y).toBeGreaterThan(812 - 80);
  });

  // QA-1 G20: the room under a page with a pinned button (Task 98-1) is a utility now; as a component rule pb-10 overrode it
  test("QA-1 G20: at 390 px the pinned New client button never covers the end of the page", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/hq", "/clients"]) {
      await page.goto(path);
      await hydrated(page);
      await expect(page.getByRole("main"), path).toHaveCSS("padding-bottom", "96px");
      // scrolled to the end, the lowest thing on the page (bar the pinned button) ends above the button
      const { end, button } = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const pinned = document.querySelector("[data-pinned-bar]")!;
        let end = 0;
        for (const element of document.querySelectorAll("main *")) {
          const box = element.getBoundingClientRect();
          if (pinned.contains(element) || box.width <= 1 || box.height <= 1) continue; // the button itself, and labels kept for screen readers
          end = Math.max(end, box.bottom);
        }
        return { end, button: pinned.getBoundingClientRect().top };
      });
      expect(end, path).toBeLessThanOrEqual(button);
    }
  });

  // Near the end of the block: it changes Alpha's fee, which the tests above count.
  test("a revenue over $1,000,000 stays inside its tile at 1280 px", async ({ page }) => {
    await setMonthlyFee(seeded.alpha, 100_000_000); // $1,000,000.00 a month; with Beta's $300.00 the tile reads $1,000,300.00
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/hq");
    const tiles = page.getByRole("region", { name: "Agency numbers" });
    await expect(tiles.getByRole("link", { name: /^Monthly recurring revenue \$1,000,300\./ })).toBeVisible(); // whole dollars from $10,000 (Task 98-1c)
    await expect(tiles.getByRole("link")).toHaveCount(4);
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
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByRole("link", { name: "Open workflows: HQ Gamma, A workflow is failing" })).toHaveAttribute(
      "href",
      `/clients/${seeded.gamma}/workflows`,
    );
    const flags = await cell(page, "HQ Gamma", "Needs");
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
    await expect((await cell(page, "HQ Gamma", "Needs")).getByRole("link", { name: "Workflow failing" })).toBeVisible();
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
    await expect(tiles.getByRole("link", { name: /^Monthly recurring revenue \$797\./ })).toBeVisible();
    await expect(tiles.getByRole("link", { name: /^Renewals in the next 30 days 1\./ })).toBeVisible();
    const delta = row(page, "HQ Delta");
    await expect(delta).toBeVisible();
    await expect(delta.getByText("Not shown")).toHaveCount(2); // the Billing and Monthly fee cells, read aloud
    await expect(await cell(page, "HQ Delta", "Billing")).toContainText("—");
    await expect(await cell(page, "HQ Delta", "Monthly fee")).toContainText("—");
    await expect(delta.getByRole("link")).toHaveCount(1); // the client's own link, no billing link
    await expect(page.locator("main")).not.toContainText("$123");
    // Control: a client of the owned agency that has no record still links to its Billing tab.
    await expect(row(page, "HQ Gamma").getByRole("link", { name: "No billing record" })).toHaveAttribute("href", `/clients/${own.gamma}/settings/billing`);
  });

  // Task R6f-3 (P1): Health words name clients, so an owner of an agency that is not the platform's own sees no System health (and no
  // error), even with a problem open
  test("an owner of an agency that is not the platform's sees no System health", async ({ page }) => {
    const key = "webhook_failing:e2e-hq-not-ours";
    await seedHealthProblem(key, "E2E HQ Private webhooks failed 5 times in a row.", "Copy the signing secret again.");
    try {
      await loginWithMfa(page, mixed);
      await page.goto("/hq");
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1, name: "Agency HQ" })).toBeVisible();
      await expect(page.getByText("4 active clients", { exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "System health" })).toHaveCount(0);
      await expect(page.locator("main")).not.toContainText("E2E HQ Private");
    } finally {
      await removeHealthProblem(key);
    }
  });
});

// Task R6e-1 (lead engine spec rev 8 "HQ tile and Health"): "Outreach needs you" for an owner of Trifecta's own account (this spec's account,
// made the platform owner's): a gate waiting for the owner, a paused mailbox, the leads ready to approve, each with its link; Stop all, on and
// off again, from the tile. axe at 1440 and 390.
test.describe.serial("agency hq, outreach needs you", () => {
  const email = "e2e-hq-outreach-owner@example.com";
  const OWN = "E2E HQ Outreach Trifecta";
  let member: Credentials;
  let own = 0;
  let before: number | null = null;
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN);
    const made = await createMember(email, { role: "owner" });
    member = { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
    own = await createPackClient(member, OWN, "ai-agency");
    await putOnPlan(own, { internal: true });
    before = await makePlatformOwner(own);
    await seedProspectingAccount(own, email);
    superuser(`do $$
    declare
      v_run bigint;
      v_company bigint;
      v_contact bigint;
      i int;
    begin
      insert into public.outbound_runs (client_id, kind, name, status, email_mode) values (${own}, 'prospecting', 'E2E HQ run', 'running', 'by_hand') returning id into v_run;
      insert into public.companies (client_id, name, domain) values (${own}, 'E2E HQ Co', 'e2e-hq.example') returning id into v_company;
      for i in 1 .. 2 loop
        insert into public.contacts (client_id, first_name, email, company_id) values (${own}, 'Ready' || i, 'ready' || i || '@e2e-hq.example', v_company) returning id into v_contact;
        insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, strength, tier, email)
        values (${own}, v_run, v_company, v_contact, 'ready', 3, 'no_booking', 'ready' || i || '@e2e-hq.example');
      end loop;
      update public.sender_mailboxes set paused_kind = 'bounces', paused_reason = '6 hard bounces in the last 50 sends.' where client_id = ${own};
      insert into public.outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at)
      select ${own}, d.id, g.gate, 1, g.result, '{}'::jsonb, now() from public.sender_domains d, (values (1, 'pass'), (2, 'fail')) g (gate, result) where d.client_id = ${own};
    end $$`);
  });
  test.afterAll(async () => {
    await restorePlatformOwner(before, email);
    await deleteClientsNamed(OWN);
    await deleteUserByEmail(email);
  });

  test("the tile names what waits, each with its link, and Stop all turns prospecting email off and on; axe at 1440 and 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, member);
    await page.goto("/hq");
    await hydrated(page);
    const tile = page.getByRole("region", { name: "Outreach needs you" });
    const lines = tile.getByRole("list", { name: "Outreach needs you" }).getByRole("listitem");
    const domain = `e2e-prospecting-${own}.example`;
    // the most urgent first: the gate, then the paused mailbox, then the leads (a Health problem the scheduled check opened may follow)
    await expect(lines.nth(0)).toContainText(`A pilot gate waits for an owner's choice: ${domain}.`);
    await expect(lines.nth(1)).toContainText("1 mailbox paused.");
    await expect(lines.nth(2)).toContainText("2 leads ready to approve, each with its first email.");
    await expect(lines.nth(0).getByRole("link", { name: "Open Sending today" })).toHaveAttribute("href", `/clients/${own}/prospecting/sending`);
    await expect(lines.nth(2).getByRole("link", { name: "Open the runs" })).toHaveAttribute("href", `/clients/${own}/prospecting`);
    await expect(tile.getByRole("link", { name: `Results for ${OWN}` })).toHaveAttribute("href", `/clients/${own}/prospecting/results`);
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tile).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "HQ does not scroll sideways at 390 px" }).toBe(true);
    await axe(page);
    await page.screenshot({ path: ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6e-1/hq-outreach-390.png", fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 1440, height: 900 });

    await tile.getByRole("button", { name: "Stop all prospecting email" }).click();
    await expect(tile.getByRole("status")).toContainText("All prospecting email is stopped.", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ stopped: boolean }>(`select outreach_stopped as stopped from public.messaging_settings where client_id = ${own}`)[0]!.stopped).toBe(true);
    await page.screenshot({ path: ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6e-1/hq-outreach-1440.png", fullPage: true, animations: "disabled" });
    await tile.getByRole("button", { name: "Turn sending back on" }).click();
    await expect(tile.getByRole("button", { name: "Stop all prospecting email" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(localQuery<{ stopped: boolean }>(`select outreach_stopped as stopped from public.messaging_settings where client_id = ${own}`)[0]!.stopped).toBe(false);
  });
});
