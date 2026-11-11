import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createClientInUi, type Credentials, expand, hydrated, loginWithMfa, menuAction, script } from "./helpers";
import { type MockGhl, startMockGhl } from "./mock-ghl";
import { deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// The whole core CRM in one run, through the real screens: a client with the HVAC pack, a contact, a deal moved to a won stage, the
// GHL connection, and a contacts-only export run by the sync worker (POST /api/worker) against the GHL mock of mock-ghl.ts. The second
// export must update the contact it made, not make another. No request goes to GHL (the app is started with GHL_BASE_URL = the mock).

const stamp = Date.now();
const memberEmail = "e2e-flow@example.com"; // this spec's own member, with its own TOTP factor
const clientName = `E2E HVAC ${stamp}`;
const contactEmail = `e2e-${stamp}@example.com`;
const dealName = "E2E Furnace replacement";
const LOCATION = `e2eFlowLocation${stamp}`; // run-stamped: a location is unique across clients, so an interrupted run must not block the next one
const TOKEN = "e2e-flow-fake-token-0123456789";
let member: Credentials;
let mock: MockGhl;
let clientUrl = ""; // /clients/<id>

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

// The newest export job's row on the Sync screen (jobs are listed newest first).
const newestJob = (page: Page) => page.getByRole("row").filter({ hasText: "Export to GoHighLevel" }).first();

// Starts a contacts-only export from the Sync screen and waits until it is queued.
async function startExport(page: Page) {
  await open(page, `${clientUrl}/settings/sync`);
  const form = await expand(page, "Start export to GoHighLevel");
  await form.getByLabel("What to include").selectOption("contacts_only");
  await form.getByRole("button", { name: "Start export" }).click();
  await expect(newestJob(page)).toContainText("Queued");
}

// What the pg_cron job does every minute, started by hand: calls the worker until the newest job is done. At most 10 calls, so a job
// that never finishes fails the test instead of hanging it. The secret is the one the app was started with and is never printed.
async function runWorkerUntilDone(page: Page, request: APIRequestContext) {
  for (let call = 0; call < 10; call++) {
    const response = await request.post("/api/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(response.status(), "the worker answered").toBe(200);
    await page.reload();
    const job = (await newestJob(page).innerText()).replace(/\s+/g, " ");
    if (job.includes("Done")) return;
    expect(job, "the export did not fail").not.toMatch(/Failed|Cancelled/);
    await page.waitForTimeout(1000);
  }
  throw new Error("The export was not done after 10 worker calls");
}

test.describe.serial("full CRM flow with a mocked GoHighLevel export", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    mock = await startMockGhl();
    member = await signedUp(memberEmail);
  });
  test.afterAll(async () => {
    await mock?.close();
    await deleteClientsNamed(clientName); // its contacts, deals, connection (and token) and sync jobs go with it
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("a client with the HVAC pack, a contact and a deal", async ({ page }) => {
    await open(page, "/clients/new");
    clientUrl = (await createClientInUi(page, clientName)).replace(/\/contacts$/, "");

    await open(page, `${clientUrl}/contacts/new`);
    await page.getByLabel("First name").fill("Pat");
    await page.getByLabel("Last name").fill("Rivera");
    await page.getByLabel("Email", { exact: true }).fill(contactEmail);
    await page.getByLabel("Phone", { exact: true }).fill("(312) 456-7890");
    await page.getByLabel("Tags", { exact: true }).fill("e2e-flow"); // words still in the tag field are saved, as a key (Task QF-2)
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: "Pat Rivera" })).toBeVisible();
    await hydrated(page);

    await page.getByText("New deal", { exact: true }).click(); // the add form starts closed
    await page.getByLabel("Deal name").fill(dealName);
    await page.getByLabel("Value (USD)", { exact: true }).fill("4500");
    await page.getByLabel("Pipeline and stage").selectOption({ label: "New Lead" });
    await page.getByRole("button", { name: "Add deal" }).click();
    await expect(page.getByRole("link", { name: dealName })).toBeVisible();
  });

  test("the deal is moved to a won stage on the board", async ({ page }) => {
    await open(page, `${clientUrl}/pipelines`);
    const stage = (name: string) => page.getByRole("region", { name, exact: true });
    await expect(stage("New Lead").getByRole("listitem").filter({ hasText: dealName })).toBeVisible();

    await hydrated(page);
    await menuAction(page, `Move ${dealName}`, "Sold"); // the card's ⋮ "Move to…" (Task 98-2d)
    const won = stage("Sold").getByRole("listitem").filter({ hasText: dealName });
    await expect(won).toContainText("Status: Won");
    await expect(page.getByRole("status").filter({ hasText: "Moved" })).toHaveText(`Moved ${dealName} to Sold.`); // the New deal line is a status too (C142 p)

    await page.reload(); // saved, not only drawn
    await hydrated(page);
    await expect(won).toContainText("Status: Won");
  });

  test("the GoHighLevel connection is saved", async ({ page }) => {
    await open(page, `${clientUrl}/settings/ghl`);
    await page.getByLabel("Location ID (required)").fill(LOCATION);
    await page.getByLabel("Private integration token (required)").fill(TOKEN);
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Connected to E2E Mock Location" })).toBeVisible();
    expect(mock.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /locations/${LOCATION}`]);
    await page.waitForLoadState("networkidle"); // let the save's router.refresh() finish before the page closes
  });

  test("the first export makes the contact in GoHighLevel once", async ({ page, request }) => {
    const before = mock.calls.length;
    await startExport(page);
    await runWorkerUntilDone(page, request);

    const job = newestJob(page);
    await expect(job).toContainText("Done");
    await expect(job).toContainText("Finished");
    await expect(job).toContainText("Contacts: 1 created");
    await expect(page.getByText("No errors were recorded for this job.")).toBeVisible();

    // what GHL was asked: the contact fields, one upsert, then the tags; nothing of a deal (a contacts-only export)
    const calls = mock.calls.slice(before);
    const fieldsMade = calls.filter((call) => call.method === "POST" && call.path === `/locations/${LOCATION}/customFields`);
    expect(fieldsMade.length, "the HVAC pack's contact fields were made in GoHighLevel").toBeGreaterThan(0);
    const [contact] = [...mock.contacts.values()];
    expect(mock.contacts.size).toBe(1);
    expect(calls.filter((call) => !fieldsMade.includes(call)).map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /locations/${LOCATION}/customFields?model=contact`,
      "POST /contacts/upsert",
      `POST /contacts/${contact!.id}/tags`,
    ]);
    const upserts = calls.filter((call) => call.path === "/contacts/upsert");
    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.body).toMatchObject({ locationId: LOCATION, email: contactEmail, firstName: "Pat", lastName: "Rivera", phone: "+13124567890" });
    expect(contact).toMatchObject({ email: contactEmail, phone: "+13124567890", tags: ["e2e_flow"] });
    expect(mock.hits.every((hit) => hit.authorization === `Bearer ${TOKEN}`)).toBe(true); // the token read back from the vault
  });

  test("the second export updates the same contact and makes no other", async ({ page, request }) => {
    const [contact] = [...mock.contacts.values()];
    const before = mock.calls.length;
    await startExport(page);
    await runWorkerUntilDone(page, request);

    const job = newestJob(page);
    await expect(job).toContainText("Done");
    await expect(job).toContainText("Contacts: 1 updated");
    await expect(job).not.toContainText("created");
    await expect(page.getByRole("row").filter({ hasText: "Export to GoHighLevel" })).toHaveCount(2); // the first job is still listed

    expect(mock.calls.slice(before).map((call) => `${call.method} ${call.path}`)).toEqual([
      `PUT /contacts/${contact!.id}`, // by the id saved in the first export, never matched again by email
      `POST /contacts/${contact!.id}/tags`,
    ]);
    expect(mock.calls.filter((call) => call.path === "/contacts/upsert")).toHaveLength(1); // in the whole spec
    expect([...mock.contacts.values()].filter((c) => c.email === contactEmail)).toEqual([contact]);
  });
});
