import { expect, type Locator, test, type Page } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

const memberEmail = "e2e-pipelines@example.com"; // this spec's own member, with its own TOTP factor
const stamp = Date.now();
const clientName = `E2E Pipelines ${stamp}`;
const otherClientName = `E2E Other ${stamp}`;
const wonDeal = "Furnace replacement";
const keyboardDeal = "Duct cleaning";
const failingDeal = "Thermostat upgrade";
let member: Credentials;
let contactUrl = ""; // the first client's contact page, set by the first test
let pipelinesUrl = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function createClientWithContact(page: Page, name: string, contact: string) {
  await open(page, "/clients/new");
  await page.getByLabel("Name (required)", { exact: true }).fill(name);
  await page.getByLabel("Time zone (required)").selectOption("America/New_York");
  await page.getByLabel("Location name (required)").fill("Main office");
  await page.getByLabel("Industry pack (required)").selectOption({ label: "HVAC" });
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
  const contactsUrl = new URL(page.url()).pathname;
  await open(page, `${contactsUrl}/new`);
  await page.getByLabel("First name").fill(contact);
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("heading", { name: contact })).toBeVisible();
  await hydrated(page);
  return new URL(page.url()).pathname;
}

async function addOpportunity(page: Page, name: string, dollars: string, stage: string) {
  await page.getByLabel("Opportunity name").fill(name);
  await page.getByLabel("Value (USD)", { exact: true }).fill(dollars);
  await page.getByLabel("Pipeline and stage").selectOption({ label: stage });
  await page.getByRole("button", { name: "Add opportunity" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
}

async function addTask(page: Page, title: string, due?: string) {
  await page.getByLabel("Task", { exact: true }).fill(title);
  if (due) await page.getByLabel(/^Due \(optional/).fill(due);
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText(title)).toBeVisible();
}

// A drag before React has attached its handlers does nothing, so wait for a draggable card to be live.
async function boardReady(page: Page) {
  await page.waitForFunction(() => {
    const card = document.querySelector("[draggable=true]");
    return !!card && Object.keys(card).some((key) => key.startsWith("__reactProps$"));
  });
}

// A real mouse drag in small steps: a native drag starts only after the pointer has moved a little, and a drop target
// needs more than one move over it.
async function dragTo(page: Page, from: Locator, to: Locator) {
  await to.scrollIntoViewIfNeeded(); // the board scrolls sideways, and a test mouse does not scroll it: both columns must be on screen
  await expect(from).toBeInViewport();
  const [source, target] = [await from.boundingBox(), await to.boundingBox()];
  if (!source || !target) throw new Error("Nothing to drag");
  await page.mouse.move(source.x + 6, source.y + 6);
  await page.mouse.down();
  await page.mouse.move(source.x + 30, source.y + 30, { steps: 3 });
  await page.mouse.move(target.x + target.width / 2, target.y + 80, { steps: 12 });
  await page.mouse.up();
}

const column = (page: Page, stage: string) => page.getByRole("region", { name: stage, exact: true });
const card = (page: Page, stage: string, deal: string) => column(page, stage).getByRole("listitem").filter({ hasText: deal });

test.describe.serial("pipelines, opportunities and tasks", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    const { password } = await createMember(memberEmail);
    member = { email: memberEmail, password, totpSecret: await enrollTotp(memberEmail, password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteClientsNamed(otherClientName);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("creates opportunities on a contact", async ({ page }) => {
    contactUrl = await createClientWithContact(page, clientName, "Pat");
    pipelinesUrl = contactUrl.replace(/\/contacts\/\d+$/, "/pipelines");
    await addOpportunity(page, wonDeal, "4500.00", "Financing Pending"); // next to the Sold column, so a test mouse can drag it there
    await addOpportunity(page, keyboardDeal, "250", "New Lead");
    await addOpportunity(page, failingDeal, "99.50", "New Lead");
    await expect(page.getByRole("row", { name: new RegExp(`${wonDeal}.*Financing Pending.*Open.*\\$4,500\\.00`) })).toBeVisible();
    // a won stage is not offered for a new deal
    await expect(page.getByLabel("Pipeline and stage").locator("option", { hasText: /^Sold$/ })).toHaveCount(0);
  });

  test("drags a deal to a won stage, and moves another with the keyboard", async ({ page }) => {
    await open(page, contactUrl);
    await page.getByRole("link", { name: "Pipelines", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${pipelinesUrl}$`));
    await boardReady(page);
    await expect(card(page, "Financing Pending", wonDeal)).toBeVisible();

    // mouse: take the card by its edge (not the stage list inside it) and drop it on the Sold column next to it
    await dragTo(page, card(page, "Financing Pending", wonDeal), column(page, "Sold"));
    await expect(card(page, "Sold", wonDeal)).toContainText("Status: Won");
    await expect(page.getByRole("status")).toHaveText(`Moved ${wonDeal} to Sold.`);
    await expect(card(page, "Financing Pending", wonDeal)).toHaveCount(0);
    await page.reload(); // the move was saved, not only drawn
    await expect(card(page, "Sold", wonDeal)).toContainText("Status: Won");
    await expect(card(page, "Sold", wonDeal)).toContainText("$4,500.00");

    // keyboard: the labelled stage list, one arrow key down
    await boardReady(page);
    const stage = page.getByLabel(`Stage for ${keyboardDeal}`);
    await stage.focus();
    await page.keyboard.press("ArrowDown");
    await expect(card(page, "Dispatched / Diagnostic Booked", keyboardDeal)).toContainText("Status: Open");
    await expect(page.getByRole("status")).toHaveText(`Moved ${keyboardDeal} to Dispatched / Diagnostic Booked.`);
    await expect(stage).toBeFocused(); // the card was redrawn in another column; focus stays on its stage list
    await expect(stage.locator("option:checked")).toHaveText("Dispatched / Diagnostic Booked");
  });

  test("a move that fails is undone and the error is shown", async ({ page }) => {
    await page.goto(pipelinesUrl);
    await boardReady(page);
    await page.route("**/pipelines", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await page.getByLabel(`Stage for ${failingDeal}`).selectOption({ label: "Sold" });
    await expect(page.getByRole("alert").filter({ hasText: "Could not reach the server" })).toBeVisible();
    await expect(card(page, "New Lead", failingDeal)).toBeVisible(); // back where it was
    await expect(column(page, "Sold").getByText(failingDeal)).toHaveCount(0);
    await expect(card(page, "New Lead", failingDeal)).toContainText("Status: Open");
    await page.unroute("**/pipelines");
  });

  test("the list view shows every deal with its status, and the deal page shows and edits it", async ({ page }) => {
    await page.goto(pipelinesUrl);
    await page.getByRole("link", { name: "List" }).click();
    await expect(page).toHaveURL(/[?&]view=list/);
    const table = page.getByRole("table", { name: "Opportunities" });
    await expect(table.getByRole("row", { name: new RegExp(`${wonDeal}.*Sold.*Won.*\\$4,500\\.00`) })).toBeVisible();
    await expect(table.getByRole("row", { name: new RegExp(`${keyboardDeal}.*Dispatched / Diagnostic Booked.*Open`) })).toBeVisible();

    await table.getByRole("link", { name: wonDeal }).click();
    await expect(page).toHaveURL(/\/opportunities\/\d+$/);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: wonDeal })).toBeVisible();
    await expect(page.getByText("Status", { exact: true }).locator("xpath=following-sibling::dd[1]")).toHaveText("Won");

    await page.getByText("Edit opportunity", { exact: true }).click();
    await expect(page.getByLabel("Value (USD)", { exact: true })).toHaveValue("4500.00"); // cents shown as dollars
    await page.getByLabel("Value (USD)", { exact: true }).fill("5000");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("$5,000.00")).toBeVisible();

    // moving back to an open stage reopens it
    await page.getByLabel("Move to stage").selectOption({ label: "New Lead" });
    await page.getByRole("button", { name: "Move" }).click();
    await expect(page.getByText("Status", { exact: true }).locator("xpath=following-sibling::dd[1]")).toHaveText("Open");
  });

  test("the contact timeline records the stage change", async ({ page }) => {
    await open(page, contactUrl);
    const timeline = page.getByRole("region", { name: "Notes and timeline" });
    await expect(timeline).toContainText("Stage change");
    await expect(timeline).toContainText(`${wonDeal}: Moved from Financing Pending to Sold`);
    await expect(timeline).toContainText("Moved from Sold to New Lead"); // the move back on the deal page
    await expect(timeline).toContainText("Moved from New Lead to Dispatched / Diagnostic Booked");
  });

  test("My tasks lists my open tasks across clients, filters by client and completes them", async ({ page }) => {
    // the first client: one task with a due date, one without
    await open(page, contactUrl);
    await addTask(page, "Send Pat the quote", "2026-12-01T09:00");
    await addTask(page, "Order the filter");
    // the second client: a task that must not show once the list is filtered to the first client
    const otherContact = await createClientWithContact(page, otherClientName, "Sam");
    await addTask(page, "Ring Sam back", "2026-12-02T10:00");
    expect(otherContact).not.toBe(contactUrl);

    await page.getByRole("link", { name: "My tasks" }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    await hydrated(page);
    const tasks = page.getByRole("list", { name: "Open tasks" });
    await expect(tasks.getByRole("listitem")).toContainText(["Send Pat the quote", "Ring Sam back", "Order the filter"]); // due date first, no date last
    const quote = tasks.getByRole("listitem").filter({ hasText: "Send Pat the quote" });
    await expect(quote).toContainText(clientName);
    await expect(quote).toContainText("Dec 1, 2026, 9:00 AM EST"); // the client's own time zone
    await expect(quote.getByRole("link", { name: "Pat" })).toBeVisible();

    await page.getByLabel("Client", { exact: true }).selectOption({ label: clientName });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/[?&]client=\d+/);
    await expect(tasks.getByText("Ring Sam back")).toHaveCount(0);
    await expect(tasks.getByText("Send Pat the quote")).toBeVisible();

    await hydrated(page);
    await page.getByRole("button", { name: "Mark done: Send Pat the quote" }).click();
    await expect(tasks.getByText("Send Pat the quote")).toHaveCount(0);
    await expect(tasks.getByText("Order the filter")).toBeVisible();
  });
});
