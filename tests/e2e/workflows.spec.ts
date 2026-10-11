import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedWorkflowRuns } from "./users";

// The Workflows list and builder (engine Task 13). This spec's own owner and staff member (each with a TOTP factor of their own) join the
// suite's single agency, with an HVAC client. The owner builds "Lead follow-up" (a wait, then a task), publishes it after fixing the card
// that is wrong, adds a second trigger and switches it on from the list in two clicks; staff build a draft of their own and see neither
// the switch nor Publish. Every screen speaks in words, never in codes.
const ownerEmail = "e2e-workflows-owner@example.com";
const staffEmail = "e2e-workflows-staff@example.com";
const CLIENT = "E2E Workflows";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let workflowId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

// "Add a step here" (the first or the last of the top list), then the step by its words, then Add.
async function addStep(page: Page, which: "first" | "last", step: string) {
  const buttons = page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step here/ });
  await (which === "first" ? buttons.first() : buttons.last()).click();
  await page.getByLabel(/^Step to add/).selectOption({ label: step });
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

// 1.5 s after the last edit, plus the save itself (the first save of a fresh dev server compiles the action first)
const saved = (page: Page) => expect(page.getByRole("status")).toHaveText("Saved", { timeout: 15_000 });

test.describe.serial("workflows", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner creates a workflow, adds two steps, and the draft saves itself", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Workflows", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    await hydrated(page);
    await expect(page.getByText("No workflows yet")).toBeVisible();

    const form = page.getByRole("form", { name: "New workflow" });
    await form.getByLabel("Name").fill("Lead follow-up");
    await form.getByRole("button", { name: "Create workflow" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows/\\d+$`));
    workflowId = Number(new URL(page.url()).pathname.split("/").pop());
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lead follow-up");
    await hydrated(page);
    await expect(page.getByRole("group", { name: "Trigger 1: Started from a contact" })).toBeVisible();

    await addStep(page, "first", "Wait");
    const wait = page.getByRole("group", { name: /Wait/ });
    await expect(wait).toBeFocused(); // focus follows the step that was added
    await wait.getByLabel("Wait for").fill("15");
    await wait.getByLabel("Unit").selectOption("minutes");
    await addStep(page, "last", "Create a task");
    const task = page.getByRole("group", { name: /Create a task/ });
    await task.getByLabel("Task", { exact: true }).fill("Call them");
    await saved(page); // no Save button anywhere
    await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);

    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("group", { name: /Create a task/ })).toBeVisible();
    await expect(page.getByRole("group", { name: /Create a task/ }).getByLabel("Task", { exact: true })).toHaveValue("Call them");
    await expect(page.getByRole("group", { name: /Wait/ }).getByLabel("Wait for")).toHaveValue("15");
    await expect(page.getByRole("group", { name: /Wait/ }).getByLabel("Unit")).toHaveValue("minutes");
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Trigger 1: Started from a contact", "Step 1: Wait", "Step 2: Create a task"]);

    // keyboard moves: the task goes up, and focus stays on its Move button
    await page.getByRole("button", { name: "Move up step 2" }).click();
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Trigger 1: Started from a contact", "Step 1: Create a task", "Step 2: Wait"]);
    await expect(page.getByRole("button", { name: "Move down step 1" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Trigger 1: Started from a contact", "Step 1: Wait", "Step 2: Create a task"]);
    await saved(page);
  });

  test("publish shows errors on their card, then publishes", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    const task = page.getByRole("group", { name: /Create a task/ });
    await task.getByLabel("Task", { exact: true }).fill("");
    await saved(page);
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(task).toContainText("Enter a title");
    const summary = page.getByRole("alert").filter({ hasText: "Fix 1 step before publishing." });
    await expect(summary).toContainText("Step 2: Create a task: Enter a title");
    await expect(page.getByText("Published version 1")).toHaveCount(0);

    await task.getByLabel("Task", { exact: true }).fill("Call them");
    await expect(task).not.toContainText("Enter a title"); // the card's message goes once it is edited
    await saved(page);
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published version 1")).toBeVisible();
    await expect(page.getByText(/^Version 1 \(live\), published /)).toBeVisible();
    // the draft's updated_at was read again after publishing: the next edit saves and the next publish is not refused (no false WF001)
    await page.getByLabel("Stop when they reply").check();
    await saved(page);
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published version 2")).toBeVisible();
  });

  test("an owner adds a second trigger and the list shows both, joined by or", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    await page.getByRole("button", { name: "Add another trigger" }).click();
    const second = page.getByRole("group", { name: /^Trigger 2/ });
    await expect(second).toBeFocused();
    await expect(second).toContainText("Leads from webhooks and connected tools start “New lead” instead."); // EN51
    await second.getByLabel("Starts when").selectOption({ label: "Tag added" });
    await second.getByLabel("Only this tag (optional)").fill("vip");
    await saved(page);
    // the list describes the live version until the draft is published (EN54)
    await page.getByRole("link", { name: "All workflows" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up/ }) });
    await expect(row.getByRole("rowheader")).toHaveText("Lead follow-upStarted from a contactHas unpublished changes");
    await row.getByRole("link", { name: "Lead follow-up" }).click();
    await hydrated(page);
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published version 3")).toBeVisible();
    await page.getByRole("link", { name: "All workflows" }).click();
    await expect(row.getByRole("rowheader")).toHaveText("Lead follow-upStarted from a contact or Tag added: vip");
    await expect(row.getByRole("cell")).toHaveText(["Off", "v3", "0", "0", "0", "Never", "Ready"]);
  });

  test("staff cannot see the switch or publish", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/workflows`);
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up/ }) });
    await expect(row.getByRole("cell").first()).toHaveText("Off");
    await expect(page.getByRole("switch")).toHaveCount(0);

    // staff build drafts: a wait and a task after the trigger, saved with no Save button
    const form = page.getByRole("form", { name: "New workflow" });
    await form.getByLabel("Name").fill("Staff draft");
    await form.getByRole("button", { name: "Create workflow" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Staff draft");
    await hydrated(page);
    await addStep(page, "first", "Wait");
    await addStep(page, "last", "Create a task");
    await page.getByRole("group", { name: /Create a task/ }).getByLabel("Task", { exact: true }).fill("Call back");
    await saved(page);
    await expect(page.getByText("Only owners and admins publish.")).toBeVisible();

    // deleting a step that holds steps asks first
    await addStep(page, "last", "If/else");
    await page.getByRole("list", { name: "Steps of Branch 1" }).getByRole("button", { name: /^Add a step here/ }).click();
    await page.getByLabel(/^Step to add/).selectOption({ label: "Add a note" });
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const questions: string[] = [];
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.dismiss()));
    await page.getByRole("button", { name: "Delete step 3" }).click();
    await expect(page.getByRole("group", { name: "Step 3: If/else" })).toBeVisible();
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.accept()));
    await page.getByRole("button", { name: "Delete step 3" }).click();
    await expect(page.getByRole("group", { name: "Step 3: If/else" })).toHaveCount(0);
    expect(questions).toEqual(["Delete this step and the 1 step inside it?", "Delete this step and the 1 step inside it?"]);
    await saved(page);
    await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  });

  test("an owner turns a workflow on in 2 clicks", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await page.getByRole("switch", { name: "Lead follow-up is off" }).click();
    await expect(page.getByRole("dialog", { name: "Turn on Lead follow-up?" })).toContainText("It will send real messages to customers who match.");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByRole("switch", { name: "Lead follow-up is on" })).toBeChecked();
    // a draft that was never published says why it cannot go on
    await page.getByRole("switch", { name: "Staff draft is off" }).click();
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByRole("dialog")).toContainText("Publish the workflow before turning it on.");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("switch", { name: "Staff draft is off" })).not.toBeChecked();
  });

  test("the list counts runs and names the workflows with failed runs", async ({ page }) => {
    await seedWorkflowRuns(clientId, "Lead follow-up");
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await expect(page.getByRole("region", { name: "Failed runs" })).toHaveText("1 workflow has failed runs: Lead follow-up");
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up/ }) });
    await expect(row.getByRole("cell").nth(2)).toHaveText("1"); // active
    await expect(row.getByRole("cell").nth(3)).toHaveText("1"); // waiting
    await expect(row.getByRole("link", { name: "1 failed runs of Lead follow-up" })).toHaveAttribute("href", `/clients/${clientId}/workflows/${workflowId}/runs?status=failed`);
    await expect(row.getByRole("cell").nth(5)).not.toHaveText("Never");
  });

  test("an owner restores an older version, edits it, publishes, and moves the running contacts to it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    await page.getByRole("button", { name: "Restore into the draft (version 1)" }).click();
    await page.getByRole("dialog", { name: "Restore version 1 into the draft?" }).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(page.getByText("Version 1 is in the draft now.")).toBeVisible();
    await expect(page.getByRole("group", { name: /^Trigger 2/ })).toHaveCount(0); // version 1 had one trigger
    await saved(page);
    // the restore handed back the draft's new stamp: the next edit saves, the next publish is not refused
    await page.getByLabel("Pause on closed days").check();
    await saved(page);
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published version 4")).toBeVisible();
    // the two runs seeded on version 3 sit at a step version 4 still has
    await page.getByRole("button", { name: "Move 2 running contacts to this version" }).click();
    await page.getByRole("dialog", { name: "Move 2 running contacts to version 4?" }).getByRole("button", { name: "Move them" }).click();
    await expect(page.getByText("Moved 2 running contacts to version 4.")).toBeVisible();
    await expect(page.getByRole("button", { name: /running contacts? to this version/ })).toHaveCount(0);
  });

  test("leaving with an edit not saved yet asks first, and an edit made just before leaving is saved", async ({ page }) => {
    await loginWithMfa(page, owner);
    const builder = `/clients/${clientId}/workflows/${workflowId}`;
    await open(page, builder);
    const title = page.getByRole("group", { name: /Create a task/ }).getByLabel("Task", { exact: true });
    const questions: string[] = [];
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.dismiss()));
    await title.fill("Call them today");
    await page.getByRole("link", { name: "All workflows" }).click();
    await expect(page).toHaveURL(new RegExp(`${builder}$`)); // stayed
    await saved(page);
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.accept()));
    await title.fill("Call them back");
    await page.getByRole("link", { name: "All workflows" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    expect(questions).toEqual(["Leave this page? Your last change is not saved yet.", "Leave this page? Your last change is not saved yet."]);
    // the edit left with the page and was saved on the way out
    await expect(async () => {
      await open(page, builder);
      await expect(page.getByRole("group", { name: /Create a task/ }).getByLabel("Task", { exact: true })).toHaveValue("Call them back", { timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  });

  test("the list and builder work at 375 px without sideways scroll, and pass axe", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 375, height: 812 });
    for (const path of [`/clients/${clientId}/workflows`, `/clients/${clientId}/workflows/${workflowId}`]) {
      await open(page, path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
      await axe(page);
      // words, never codes such as send_sms, create_task, contact.tag_added or NO_CONSENT
      // ({{contact.first_name}} is how a value is written in a message, so it is the one dotted name a field's help may show)
      const text = (await page.locator("main").innerText()).replace(/\{\{[^}]*\}\}/g, "");
      expect(text, path).not.toMatch(/\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b/);
    }
    // an open "Add a step here" passes too
    await page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step here/ }).first().click();
    await axe(page);
  });
});
