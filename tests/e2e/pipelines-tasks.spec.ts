import { expect, type Locator, test, type Page } from "@playwright/test";
import { createClientInUi, type Credentials, headerPanel, hydrated, localQuery, loginWithMfa, menuAction, openMoveForm, script } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteOpportunitiesNamed, deleteUserByEmail, seedDeal, signedUp } from "./users";

const memberEmail = "e2e-pipelines@example.com"; // this spec's own member, with its own TOTP factor
const colleagueEmail = "e2e-pipelines-colleague@example.com"; // an admin of the same agency, who can own records and take tasks (Task 86)
const stamp = Date.now();
const clientName = `E2E Pipelines ${stamp}`;
const otherClientName = `E2E Other ${stamp}`;
const fundingName = `E2E Pipelines Funding ${stamp}`; // UI-1: a funding client's board under the route's phases
const wonDeal = "Furnace replacement";
const keyboardDeal = "Duct cleaning";
const failingDeal = "Thermostat upgrade";
const missingDeal = "Water heater swap";
let member: Credentials;
let contactUrl = ""; // the first client's contact page, set by the first test
let pipelinesUrl = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function createClientWithContact(page: Page, name: string, contact: string) {
  await open(page, "/clients/new");
  const contactsUrl = await createClientInUi(page, name);
  await open(page, `${contactsUrl}/new`);
  await page.getByLabel("First name").fill(contact);
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("heading", { name: contact })).toBeVisible();
  await hydrated(page);
  return new URL(page.url()).pathname;
}

// The add form sits in a disclosure that starts closed; opened once, it stays open for the next deal.
async function addOpportunity(page: Page, name: string, dollars: string, stage: string) {
  if (!(await page.getByLabel("Deal name").isVisible())) await page.getByText("New deal", { exact: true }).click(); // "Deal" on screen (Task 98-2b)
  await page.getByLabel("Deal name").fill(name);
  await page.getByLabel("Value (USD)", { exact: true }).fill(dollars);
  await page.getByLabel("Pipeline and stage").selectOption({ label: stage });
  await page.getByRole("button", { name: "Add deal" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
}

// The contact page opens its task form under the header with New task (Task 98-2b); it stays open for the next task.
async function addTask(page: Page, title: string, due?: string) {
  if (!(await page.getByLabel("Task", { exact: true }).isVisible())) await page.getByRole("button", { name: "New task", exact: true }).click();
  await page.getByLabel("Task", { exact: true }).fill(title);
  if (due) await page.getByLabel(/^Due \(optional/).fill(due);
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText(title)).toBeVisible();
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
    member = await signedUp(memberEmail);
    await createMember(colleagueEmail, { role: "admin" });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteClientsNamed(otherClientName);
    await deleteClientsNamed(fundingName);
    await deleteUserByEmail(memberEmail);
    await deleteUserByEmail(colleagueEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("creates opportunities on a contact", async ({ page }) => {
    contactUrl = await createClientWithContact(page, clientName, "Pat");
    pipelinesUrl = contactUrl.replace(/\/contacts\/\d+$/, "/pipelines");
    // the page is not a stack of forms: this one starts closed, and empty custom fields are behind a toggle
    await expect(page.getByLabel("Deal name")).toBeHidden();
    await expect(page.getByRole("region", { name: "Custom fields" }).getByRole("button", { name: /^Show \d+ empty fields$/ })).toBeVisible();
    await addOpportunity(page, wonDeal, "4500.00", "Financing Pending"); // next to the Sold column, so a test mouse can drag it there
    await addOpportunity(page, keyboardDeal, "250", "New Lead");
    await addOpportunity(page, failingDeal, "99.50", "New Lead");
    await addOpportunity(page, missingDeal, "10", "New Lead");
    const listed = page.getByRole("list", { name: "Deals" }).getByRole("listitem").filter({ hasText: wonDeal });
    await expect(listed).toContainText("Financing Pending");
    await expect(listed).toContainText("$4,500.00");
    // a won stage is not offered for a new deal
    await expect(page.getByLabel("Pipeline and stage").locator("option", { hasText: /^Sold$/ })).toHaveCount(0);
    // 98-2 review I-3: from the last open stage the deal page offers no one-press "Move to Sold"; winning is a choice in ⋮
    await listed.getByRole("link", { name: wonDeal }).click();
    await expect(page.getByRole("heading", { level: 1, name: wonDeal })).toBeVisible();
    await hydrated(page);
    await expect(page.getByRole("button", { name: /^Move to Sold/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Move to / })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Where this deal is" })).toContainText("Now: Financing Pending");
    const offered = await (await openMoveForm(page)).getByLabel("Move to stage").locator("option").allTextContents();
    expect(offered).toContain("Sold");
  });

  test("drags a deal to a won stage, and moves another with the keyboard", async ({ page }) => {
    await open(page, contactUrl);
    await page.getByRole("link", { name: "Deals", exact: true }).click(); // "Deals" in the menu; the address keeps "pipelines" (Task 96g)
    await expect(page).toHaveURL(new RegExp(`${pipelinesUrl}$`));
    await expect(page.getByRole("link", { name: "Deals", exact: true })).toHaveAttribute("aria-current", "page");
    await hydrated(page);
    await expect(card(page, "Financing Pending", wonDeal)).toBeVisible();
    // only the board scrolls sideways, never the page
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Task 98-2d: no summary strip above the columns, no select or Move button on a card, no "Open" chip on an open deal
    await expect(page.getByRole("navigation", { name: "Jump to stage" })).toHaveCount(0);
    await expect(card(page, "Financing Pending", wonDeal).getByRole("combobox")).toHaveCount(0);
    await expect(card(page, "Financing Pending", wonDeal)).not.toContainText("Status: Open");
    // mouse: take the card by its edge and drop it on the Sold column next to it
    await dragTo(page, card(page, "Financing Pending", wonDeal), column(page, "Sold"));
    await expect(card(page, "Sold", wonDeal)).toContainText("Status: Won");
    await expect(page.getByRole("status").last()).toHaveText(`Moved ${wonDeal} to Sold.`); // the board's line, after the header's New deal status (C142 p)
    await expect(card(page, "Financing Pending", wonDeal)).toHaveCount(0);
    await page.reload(); // the move was saved, not only drawn
    await hydrated(page);
    await expect(card(page, "Sold", wonDeal)).toContainText("Status: Won");
    await expect(card(page, "Sold", wonDeal)).toContainText("$4,500.00");

    // keyboard: the card's ⋮ "Move to…" menu; arrowing through it changes nothing until a stage is chosen (Task 98-2d)
    const trigger = page.getByRole("button", { name: `Move ${keyboardDeal}`, exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    // Task 92-12, as C76: a menu opened by keyboard takes focus a moment after it shows; keys pressed before that miss it, and the check
    // below passed on no menu at all
    await expect(menu.locator(":focus")).toHaveCount(1);
    await expect(menu.getByRole("menuitem", { name: "New Lead", exact: true })).toHaveCount(0); // its own stage is not offered
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.waitForTimeout(500); // a move, if one were sent, would have arrived by now
    await expect(card(page, "New Lead", keyboardDeal)).toBeVisible();
    await expect(page.getByRole("status").last()).toHaveText("");

    // choosing a stage sends one move; while it is pending the card's menu is off, then focus comes back to it in its new column
    await page.route("**/pipelines", async (route) => {
      if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue();
    });
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Dispatched / Diagnostic Booked", exact: true }).click();
    await expect(card(page, "Dispatched / Diagnostic Booked", keyboardDeal)).toBeVisible();
    await expect(page.getByRole("button", { name: `Moving ${keyboardDeal}`, exact: true })).toBeDisabled();
    await expect(page.getByRole("status").last()).toHaveText(`Moved ${keyboardDeal} to Dispatched / Diagnostic Booked.`);
    await expect(trigger).toBeEnabled();
    await expect(trigger).toBeFocused(); // the card was redrawn in another column; focus is back on its menu
    await page.unroute("**/pipelines");
  });

  test("a move that fails is undone and the error is shown", async ({ page }) => {
    // the request never reaches the server
    await page.goto(pipelinesUrl);
    await hydrated(page);
    await page.route("**/pipelines", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await menuAction(page, `Move ${failingDeal}`, "Sold");
    await expect(page.getByRole("alert").filter({ hasText: "Could not reach the server" })).toBeVisible();
    await expect(card(page, "New Lead", failingDeal)).toBeVisible(); // back where it was
    await expect(column(page, "Sold").getByText(failingDeal)).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Move ${failingDeal}`, exact: true })).toBeEnabled();
    await page.unroute("**/pipelines");

    // the server answers "no": another team member deleted the deal while this board was open
    await expect(card(page, "New Lead", missingDeal)).toBeVisible();
    await deleteOpportunitiesNamed(missingDeal);
    await menuAction(page, `Move ${missingDeal}`, "Sold");
    await expect(page.getByRole("alert").filter({ hasText: "Deal not found." })).toBeVisible();
    await expect(column(page, "Sold").getByText(missingDeal)).toHaveCount(0); // never closed
    await expect(column(page, "New Lead").getByText(missingDeal)).toHaveCount(0); // and re-read from the server, so gone
    await expect(card(page, "New Lead", failingDeal)).toBeVisible();
  });

  test("the list view shows every deal with its status, and the deal page shows and edits it", async ({ page }) => {
    await page.goto(pipelinesUrl);
    await page.getByRole("link", { name: "List" }).click();
    await expect(page).toHaveURL(/[?&]view=list/);
    const table = page.getByRole("table", { name: /^Deals in / });
    await expect(table.getByRole("row", { name: new RegExp(`${wonDeal}.*Sold.*Won.*\\$4,500\\.00`) })).toBeVisible();
    await expect(table.getByRole("row", { name: new RegExp(`${keyboardDeal}.*Dispatched / Diagnostic Booked.*Open`) })).toBeVisible();

    await table.getByRole("link", { name: wonDeal }).click();
    await expect(page).toHaveURL(/\/opportunities\/\d+$/);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: wonDeal })).toBeVisible();
    // Task 98-2c: the status is in the header, and where the deal sits shows before any form
    const status = page.locator('[data-slot="page-header"] [data-slot="status-badge"]');
    await expect(status).toHaveText("Won");
    await expect(page.getByRole("region", { name: "Where this deal is" })).toContainText("Now: Sold");
    // Task QF-2 (QA-1 F3): a closed deal is done up to the stage it left from, here the last open one
    await expect(page.getByRole("region", { name: "Where this deal is" }).getByRole("listitem").filter({ hasText: "Financing Pending" })).toContainText("(done)");

    // empty custom fields are behind a toggle; the filled ones show
    const fields = page.getByRole("region", { name: "Custom fields" });
    const toggle = fields.getByRole("button");
    await expect(toggle).toHaveText(/^Show \d+ empty fields$/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(fields.getByText("Service address")).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(fields.getByText("Service address")).toBeVisible();

    await menuAction(page, `More actions for ${wonDeal}`, "Edit deal");
    await headerPanel(page, "Edit deal");
    await expect(page.getByLabel("Value (USD)", { exact: true })).toHaveValue("4500.00"); // cents shown as dollars
    await page.getByLabel("Value (USD)", { exact: true }).fill("5000");
    await page.getByLabel("Service address").fill("12 Elm Street");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("$5,000.00")).toBeVisible();
    await expect(fields.getByText("12 Elm Street")).toBeVisible();

    // moving back to an open stage reopens it (the select is behind ⋮ "Move to another stage")
    await menuAction(page, `More actions for ${wonDeal}`, "Move to another stage");
    await (await headerPanel(page, "Move to another stage")).getByLabel("Move to stage").selectOption({ label: "New Lead" });
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await expect(status).toHaveText("Open");
    // an open deal's primary action moves it to the next stage in one press
    await expect(page.getByRole("button", { name: "Move to Dispatched / Diagnostic Booked" })).toBeVisible();
  });

  test("the contact timeline records the stage change", async ({ page }) => {
    await open(page, contactUrl);
    const timeline = page.getByRole("region", { name: "Activity" });
    await expect(timeline).toContainText("Stage change");
    await expect(timeline).toContainText(`${wonDeal}: Moved from Financing Pending to Sold`);
    await expect(timeline).toContainText("Moved from Sold to New Lead"); // the move back on the deal page
    // arrowing through the stage list sent nothing: exactly one move for the keyboard deal
    const keyboardMoves = timeline.getByRole("listitem").filter({ hasText: `${keyboardDeal}: Moved` });
    await expect(keyboardMoves).toHaveCount(1);
    await expect(keyboardMoves).toContainText("Moved from New Lead to Dispatched / Diagnostic Booked");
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
  // Task 86: owners you can see and change, and tasks you can edit
  test("sets and clears a contact's owner; the timeline and the contacts list show it", async ({ page }) => {
    await open(page, contactUrl);
    const details = page.getByRole("region", { name: "Details" });
    await expect(details.getByLabel("Owner", { exact: true })).toHaveValue(""); // No owner
    await details.getByLabel("Owner", { exact: true }).selectOption({ label: memberEmail }); // saves when chosen (Task 98-2b): no Save button
    await expect(details.getByRole("button", { name: "Save owner" })).toHaveCount(0);
    // 98-2 review M-3: leaving at once still saves it (the page's own back link, a client-side move)
    await page.getByRole("link", { name: "Back to Contacts" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
    await expect.poll(() => localQuery<{ n: number }>(`select count(*)::int as n from public.contacts c join auth.users u on u.id = c.owner_user_id where u.email = '${memberEmail}' and c.first_name = 'Pat'`)[0]!.n).toBe(1);
    await open(page, contactUrl);
    await expect(details.getByLabel("Owner", { exact: true }).locator("option:checked")).toHaveText(memberEmail);
    const timeline = page.getByRole("region", { name: "Activity" });
    await expect(timeline).toContainText(`Owner changed to ${memberEmail}`);

    // the list shows the owner, and "Mine" and "No owner" filter by it
    const contactsUrl = contactUrl.replace(/\/\d+$/, "");
    await open(page, contactsUrl);
    await expect(page.getByRole("row", { name: /Pat/ })).toContainText(memberEmail);
    await hydrated(page);
    await page.getByLabel("Owner", { exact: true }).selectOption({ label: "No owner" }); // applies when chosen (Task 98-2a)
    await expect(page).toHaveURL(/[?&]owner=none/);
    await expect(page.getByText("No contacts match these filters", { exact: true })).toBeVisible();
    await page.getByLabel("Owner", { exact: true }).selectOption({ label: "Mine" });
    await expect(page).toHaveURL(/[?&]owner=mine/);
    await expect(page.getByRole("row", { name: /Pat/ })).toBeVisible();

    await open(page, contactUrl);
    await hydrated(page);
    await details.getByLabel("Owner", { exact: true }).selectOption({ label: "No owner" });
    await expect(details.getByRole("status")).toHaveText("Owner removed.");
    await expect(timeline).toContainText("Owner removed");
  });

  // re-review N-2: going back to the saved owner while another save is in flight is sent too, so its answer is the last; the list, the
  // status line and the database agree
  test("going back to the saved owner while another owner is being saved keeps the saved owner", async ({ page }) => {
    await open(page, contactUrl);
    const details = page.getByRole("region", { name: "Details" });
    const select = details.getByLabel("Owner", { exact: true });
    await expect(select).toHaveValue(""); // No owner, saved by the test above
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let sent = 0;
    await page.route("**/*", async (route) => {
      if (!route.request().headers()["next-action"]) return route.continue();
      sent++;
      await held;
      await route.continue();
    });
    await select.focus();
    await select.selectOption({ label: memberEmail });
    await select.blur(); // sent at once, and held
    await expect.poll(() => sent).toBe(1);
    await select.focus();
    await select.selectOption({ label: "No owner" });
    await select.blur(); // back to the saved owner while the first save is still in flight
    release();
    await expect(details.getByRole("status")).toHaveText("Owner removed.");
    expect(sent).toBe(2);
    await expect(select).toHaveValue("");
    const contactId = Number(contactUrl.split("/").pop());
    expect(localQuery<{ owner: string | null }>(`select owner_user_id as owner from public.contacts where id = ${contactId}`)[0]!.owner).toBeNull();
    await page.unroute("**/*");
  });

  test("sets a deal's owner and shows it on the board card", async ({ page }) => {
    await page.goto(`${pipelinesUrl}?view=list`);
    await page.getByRole("table", { name: /^Deals in / }).getByRole("link", { name: keyboardDeal }).click();
    await expect(page.getByRole("heading", { name: keyboardDeal })).toBeVisible();
    await hydrated(page);
    await page.getByLabel("Owner", { exact: true }).selectOption({ label: colleagueEmail });
    await expect(page.getByRole("status").filter({ hasText: "Owner saved" })).toHaveText(`Owner saved: ${colleagueEmail}`);
    await expect(page.getByRole("region", { name: "History" })).toContainText(`Deal owner changed to ${colleagueEmail}`);

    await open(page, pipelinesUrl);
    const owned = card(page, "Dispatched / Diagnostic Booked", keyboardDeal);
    await expect(owned.getByText("EP", { exact: true })).toBeVisible(); // e2e-pipelines-colleague: the initials
    await expect(owned.getByTitle(colleagueEmail)).toBeVisible(); // the email on hover
    await expect(owned).toContainText(`Owner: ${colleagueEmail}`); // and for a screen reader (the initials are hidden from it)
    await expect(card(page, "New Lead", failingDeal)).not.toContainText("Owner:"); // no owner, no badge
    // the contact's timeline names the deal in front of its owner line
    await open(page, contactUrl);
    await expect(page.getByRole("region", { name: "Activity" })).toContainText(`${keyboardDeal}: Deal owner changed to ${colleagueEmail}`);
  });

  test("edits an open task's due date and assignee", async ({ page }) => {
    await open(page, contactUrl);
    const task = page.getByRole("region", { name: "Tasks" }).getByRole("listitem").filter({ hasText: "Order the filter" });
    await expect(task).toContainText(`Assigned to ${memberEmail}`);
    await task.getByLabel("Edit Order the filter", { exact: true }).click(); // each disclosure is named after its task
    await task.getByLabel(/^Due date/).fill("2026-12-03T08:30");
    await task.getByLabel("Assigned to").selectOption({ label: colleagueEmail });
    await task.getByRole("button", { name: "Save task" }).click();
    await expect(task).toContainText("Due Dec 3, 2026, 8:30 AM EST");
    await expect(task).toContainText(`Assigned to ${colleagueEmail}`);
    await expect(page.getByRole("region", { name: "Activity" })).toContainText(
      `Task edited: Order the filter (due date changed, assigned to ${colleagueEmail})`,
    );

    // no longer the member's, so it leaves My tasks
    await open(page, "/tasks");
    await expect(page.getByRole("heading", { name: "My tasks" })).toBeVisible();
    await expect(page.getByText("Order the filter")).toHaveCount(0);
  });

  // UI-1 (EN858): a funding client opens on Business funding, Home's card agrees with it, its columns sit under the route's six phases
  // (each stage keeping its name), an empty column is one quiet line that still takes a drop, and drag and the deal menu work as before
  test("a funding client's board: Business funding first, the stages under their phases, drag and the menu as before", async ({ page }) => {
    const fundingId = await createPackClient(member, fundingName, "funding");
    const deal = "Bakery ovens";
    const person = { company: "Bell Bakery LLC", contactFirst: "Ada", contactLast: "Bell", ownerEmail: memberEmail, custom: {} };
    await seedDeal(fundingId, { name: deal, stageKey: "new_application", pipelineKey: "business_funding", ...person });
    await seedDeal(fundingId, { name: "Renewal check", stageKey: "check_due", pipelineKey: "renewals", ...person });

    // Home: the card under the numbers is Business funding, and it says where the other open deal is, so the two agree
    await open(page, `/clients/${fundingId}`);
    const panel = page.getByRole("region", { name: "Business funding" });
    await expect(panel).toContainText("Open value by stage · 1 deal · $0.00 · 1 more open deal in 1 other pipeline");
    await expect(page.getByRole("region", { name: "Key numbers" })).toContainText("2 open deals");
    await expect(page.locator('[data-slot="page-header"]').getByRole("button", { name: /Find anything/ })).toHaveCount(0); // the top bar's search stays

    await open(page, `/clients/${fundingId}/pipelines`);
    await expect(page.getByRole("navigation", { name: "Pipelines" }).locator('[aria-current="page"]')).toHaveText("Business funding");
    const group = (name: string) => page.getByRole("group", { name: new RegExp(`^${name} `) });
    for (const [phase, stages] of [
      ["Apply", ["New Application", "Pre-qualified"]],
      ["Documents", ["Docs Needed", "Docs Complete"]],
      ["Review", ["In Review"]],
      ["Lenders", ["Matching", "Submitted"]],
      ["Offers", ["Decisions In", "Offer Accepted"]],
      ["Funded", ["Closing", "Funded"]],
      ["Lost", ["Declined by All Lenders", "Changed Mind", "Not Qualified", "Did not finish"]],
    ] as const) {
      await expect(group(phase).getByRole("heading", { level: 3 })).toHaveText([...stages]);
    }
    await expect(group("Apply").getByRole("heading", { level: 2 })).toHaveText("Apply 1 deal");
    // an empty column is one quiet line
    await expect(column(page, "Pre-qualified")).toContainText("No deals");
    await expect(page.getByText("Drag a deal here, or use a deal's menu.")).toHaveCount(0);

    // drag to the empty column next to it, then the card's menu to a stage under the next phase
    await dragTo(page, card(page, "New Application", deal), column(page, "Pre-qualified"));
    await expect(card(page, "Pre-qualified", deal)).toBeVisible();
    await expect(page.getByRole("status").last()).toHaveText(`Moved ${deal} to Pre-qualified.`);
    await expect(column(page, "New Application")).toContainText("No deals");
    await page.getByRole("button", { name: `Move ${deal}`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Docs Needed", exact: true }).click();
    await expect(group("Documents").getByRole("region", { name: "Docs Needed", exact: true }).getByRole("listitem").filter({ hasText: deal })).toBeVisible();
    await expect(page.getByRole("status").last()).toHaveText(`Moved ${deal} to Docs Needed.`); // the server answered before the reload
    await page.reload(); // saved, not only drawn
    await hydrated(page);
    await expect(card(page, "Docs Needed", deal)).toBeVisible();
    await expect(group("Documents").getByRole("heading", { level: 2 })).toHaveText("Documents 1 deal");

    // every other pipeline is as before: no phase groups
    await page.getByRole("navigation", { name: "Pipelines" }).getByRole("link", { name: "Renewals", exact: true }).click();
    await expect(page.getByRole("region", { name: "Check Due", exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByRole("group", { name: /^(Apply|Documents|Review|Lenders|Offers|Funded|Lost) / })).toHaveCount(0);
  });
});
