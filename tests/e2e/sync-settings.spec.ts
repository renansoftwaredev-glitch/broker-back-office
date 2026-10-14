import { expect, test, type Page } from "@playwright/test";
import { createClientInUi, type Credentials, expand, hydrated, loginWithMfa, script } from "./helpers";
import { type MockGhl, startMockGhl } from "./mock-ghl";
import { deleteClientsNamed, deleteUserByEmail, seedSyncErrors, signedUp } from "./users";

// The GHL and Sync screens of a client's settings. No request goes to GHL: the dev server is started with GHL_BASE_URL pointing at the
// mock of mock-ghl.ts (playwright.config.ts), which answers the one call a connection check makes.

const memberEmail = "e2e-sync@example.com"; // this spec's own member, with its own TOTP factor
const stamp = Date.now();
const clientName = `E2E Sync ${stamp}`;
// Run-stamped: a GHL location is unique across clients, so a connection left by an interrupted run must not block the next one.
const LOCATION = `e2eLocation${stamp}a`;
const OTHER_LOCATION = `e2eLocation${stamp}b`;
const TOKEN = "e2e-fake-token-0123456789";
let member: Credentials;
let mock: MockGhl;
let clientUrl = ""; // /clients/<id>, set by the first test

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("GoHighLevel connection and sync screens", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    mock = await startMockGhl();
    member = await signedUp(memberEmail);
  });
  test.afterAll(async () => {
    await mock?.close();
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("a client to connect", async ({ page }) => {
    await open(page, "/clients/new");
    clientUrl = (await createClientInUi(page, clientName)).replace(/\/contacts$/, "");
  });

  test("the GoHighLevel form is checked, a test needs the token, and a saved token is never shown again", async ({ page }) => {
    await open(page, `${clientUrl}/contacts`);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("main").getByRole("link", { name: /^GoHighLevel/ }).click(); // the Settings home, grouped (Task 96f)
    await expect(page).toHaveURL(/\/settings\/ghl$/);
    await hydrated(page);
    await expect(page.getByText("Not connected", { exact: true })).toBeVisible();

    const location = page.getByLabel("Location ID (required)");
    const token = page.getByLabel("Private integration token (required)");
    await expect(token).toHaveAttribute("type", "password");
    await expect(token).toHaveAttribute("autocomplete", "off");

    // nothing typed: each field says what is wrong, and nothing is sent to GHL
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByText("Enter the location ID from GoHighLevel")).toBeVisible();
    await expect(page.getByText("Enter the private integration token from GoHighLevel")).toBeVisible();
    await location.fill("x");
    await token.fill("short");
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByText("Enter the location ID from GoHighLevel")).toBeVisible();
    await expect(page.getByText("Enter the private integration token from GoHighLevel")).toBeVisible();
    expect(mock.hits).toHaveLength(0);

    // a test without a token explains why the token is needed, and sends nothing
    await token.fill("");
    await location.fill(LOCATION);
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Enter the token to test the connection" })).toBeVisible();
    expect(mock.hits).toHaveLength(0);

    // save: GHL (the mock) is asked about the location with the token, and the token does not stay in the page
    await token.fill(TOKEN);
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Connected to E2E Mock Location" })).toBeVisible();
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(token).toHaveValue("");
    expect(mock.hits).toEqual([{ path: `/locations/${LOCATION}`, authorization: `Bearer ${TOKEN}` }]);

    // a reload shows the status and the location, never the token
    await page.reload();
    await hydrated(page);
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Location ID (required)")).toHaveValue(LOCATION);
    await expect(page.getByLabel("Private integration token (required)")).toHaveValue("");
    expect(await page.content()).not.toContain(TOKEN);

    // a test with the token typed checks it with GHL again
    await page.getByLabel("Private integration token (required)").fill(TOKEN);
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Connected to E2E Mock Location" })).toBeVisible();
    expect(mock.hits).toHaveLength(2);
    await page.waitForLoadState("networkidle");

    // another location: the first save only warns that the sync starts from scratch (ruling 47); the second one changes it
    await page.getByLabel("Location ID (required)").fill(OTHER_LOCATION);
    await page.getByLabel("Private integration token (required)").fill(TOKEN);
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Changing the location starts the sync from scratch" })).toBeVisible();
    expect(mock.hits).toHaveLength(2); // nothing was sent
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Connected to E2E Mock Location" })).toBeVisible();
    expect(mock.hits.at(-1)).toEqual({ path: `/locations/${OTHER_LOCATION}`, authorization: `Bearer ${TOKEN}` });
    // The save ended with router.refresh(), which is still streaming. A page closed in the middle of it makes the dev server log
    // "The destination stream errored while writing data" (harmless, but noise in the next run), so let it finish.
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Location ID (required)")).toHaveValue(OTHER_LOCATION);
  });

  test("starts a contacts-only export, sees it queued, and cancels it", async ({ page }) => {
    await open(page, `${clientUrl}/settings/ghl`);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Sync", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/sync$/);
    await hydrated(page);
    await expect(page.getByText("No sync jobs yet.")).toBeVisible();

    // the export form lists what GHL is known to do to the data; the import form says what cannot be imported
    const exportForm = await expand(page, "Start export to GoHighLevel");
    await expect(exportForm).toContainText("gender and additional emails");
    await expect(exportForm).toContainText("moved to another contact here stays on the old contact in GoHighLevel");
    await expect(exportForm).toContainText("share an email or phone are not exported until they are merged");
    const importForm = await expand(page, "Start import from GoHighLevel");
    await expect(importForm).toContainText("Conversation history and workflows cannot be imported from GoHighLevel.");
    await importForm.locator("summary").click();

    await exportForm.getByLabel("What to include").selectOption("contacts_only");
    await exportForm.getByRole("button", { name: "Start export" }).click();

    const job = page.getByRole("row").filter({ hasText: "Export to GoHighLevel" });
    await expect(job).toContainText("Contacts only");
    await expect(job).toContainText("Queued");
    await expect(job).toContainText("Not started");
    await expect(page.getByRole("status").filter({ hasText: "A sync job is queued" })).toBeVisible();
    await expect(page.getByText("Start export to GoHighLevel", { exact: true })).toHaveCount(0); // one job at a time

    await job.getByRole("button", { name: /^Cancel job \d+$/ }).click();
    await expect(job).toContainText("Cancelled");
    await expect(job.getByRole("button", { name: /^Cancel job/ })).toHaveCount(0);
    await expect(job.getByText("—").first()).toBeVisible(); // never started
    await expect(page.getByText("Start export to GoHighLevel", { exact: true })).toBeVisible(); // free to start another
    await expect(page.getByText("No errors were recorded for this job.")).toBeVisible();
  });

  test("lists a job's errors 50 to a page", async ({ page }) => {
    await open(page, `${clientUrl}/settings/sync`);
    const jobId = Number((await page.getByRole("row").filter({ hasText: "Export to GoHighLevel" }).getByRole("rowheader").innerText()).replace("#", ""));
    await seedSyncErrors(jobId, 51);

    await open(page, `${clientUrl}/settings/sync`);
    const errors = page.getByRole("region", { name: new RegExp(`^Errors of job #${jobId}$`) });
    await expect(errors.getByRole("row")).toHaveCount(1 + 50); // header + a page
    await expect(errors.getByRole("row").nth(1)).toContainText("contact");
    await expect(errors.getByRole("row").nth(1)).toContainText("Error number 1");
    await errors.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(new RegExp(`job=${jobId}&page=2$`));
    await expect(errors.getByRole("row")).toHaveCount(1 + 1);
    await expect(errors).toContainText("Error number 51");
    await expect(errors.getByRole("link", { name: "Next page" })).toHaveCount(0);
    await errors.getByRole("link", { name: "Previous page" }).click();
    await expect(errors.getByRole("row")).toHaveCount(1 + 50);
  });
});
