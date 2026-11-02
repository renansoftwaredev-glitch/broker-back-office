import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Request, type Route, test } from "@playwright/test";
import { splitPath, splitSeed } from "../../src/lib/automation/split";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import {
  addContact, countBulkAdds, createClientAsAdmin, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, matchEvents, seedAppointments, seedBulkList, seedFailedRuns, seedLiveRun, seedPublishedWorkflow,
  seedReplyWait, seedSplitLines, seedStepResults, seedWorkflowFolder, seedWorkflowRuns, tagContact, workflowIdByKey,
} from "./users";

// The Workflows list and builder (engine Task 13). This spec's own owner and staff member (each with a TOTP factor of their own) join the
// suite's single agency, with an HVAC client. The owner builds "Lead follow-up" (a wait, then a task), publishes it after fixing the card
// that is wrong, adds a second trigger and switches it on from the list in two clicks; staff build a draft of their own and see neither
// the switch nor Publish. Every screen speaks in words, never in codes.
const ownerEmail = "e2e-workflows-owner@example.com";
const staffEmail = "e2e-workflows-staff@example.com";
const CLIENT = "E2E Workflows";
const GALLERY_CLIENT = "E2E Workflows gallery"; // Task 80: a client made without a pack (EF45), so it starts with no workflows
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let workflowId = 0;
let wendyId = 0; // Task 14: the contact the test run and the manual start use
let vicId = 0; // Task 14: the contact a tag starts the workflow for

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

// A "+" on the flow (the first or the last of the top list, Task 95f), then the step by its words in the step picker (Task 95i).
const pickStep = (page: Page, step: string) => page.getByRole("listbox", { name: "Steps to add" }).getByRole("option", { name: step, exact: true }).click();
async function addStep(page: Page, which: "first" | "last", step: string) {
  const buttons = page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ });
  await (which === "first" ? buttons.first() : buttons.last()).click();
  await pickStep(page, step);
}

// Task 95f/95g: each step and trigger is a card on the flow named "Step n: …" or "Trigger n: …"; pressing it opens its fields in the side
// panel, a complementary region named the same.
const card = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function openCard(page: Page, name: string) {
  const panel = page.getByRole("complementary", { name, exact: true });
  if (!(await panel.isVisible())) await card(page, name).click();
  await expect(panel).toBeVisible();
  return panel;
}
// the cards' names in order (triggers first)
const cardNames = (page: Page) => page.getByRole("button", { name: /^(Step|Trigger) \d+: / }).evaluateAll((cards) => cards.map((c) => c.getAttribute("aria-label")));
// the builder's tabs (Task 95e) and its back link
const builderTab = (page: Page, name: "Build" | "Settings" | "Run log" | "Versions") => page.getByRole("navigation", { name: "Workflow" }).getByRole("link", { name, exact: true }).click();
const backToList = (page: Page) => page.getByRole("main").getByRole("link", { name: "Back to Workflows", exact: true }).click();

// Task 95c: "New workflow", then "Build your own" by what starts it ("You start it": started from a contact), then the name in the builder.
async function newWorkflow(page: Page, name: string) {
  await page.getByRole("main").getByRole("link", { name: "New workflow" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What should happen on its own?");
  await hydrated(page);
  await page.getByRole("button", { name: "You start it" }).click();
  await expect(page).toHaveURL(/\/workflows\/\d+\?start=1$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Started by hand");
  await hydrated(page);
  await page.getByRole("button", { name: "Rename the workflow" }).click();
  await page.getByLabel("Workflow name").fill(name);
  await page.getByLabel("Workflow name").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByRole("button", { name: "Rename the workflow" })).toBeFocused();
  await saved(page);
}

// Task 95k: Publish asks once ("Publish version n?"); a workflow that is off offers "Publish only" and "Publish and switch on", one that
// is on just "Publish".
async function publishIt(page: Page, how: "Publish only" | "Publish and switch on" = "Publish only") {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Publish version \d+\?$/ });
  await expect(dialog).toBeVisible();
  const choice = dialog.getByRole("button", { name: how, exact: true });
  await ((await choice.count()) ? choice : dialog.getByRole("button", { name: "Publish", exact: true })).click();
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
    await deleteClientsNamed(GALLERY_CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  // Task 17: a new client's pack installs its templates as version 1, switched off, each saying what to set up first.
  test("installing a pack lists its workflows as Off", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Speed to lead/ }) });
    await expect(row.getByRole("rowheader")).toHaveText("Speed to leadWhen a new lead arrives · 28 steps");
    await expect(row.getByRole("switch", { name: "Speed to lead is off" })).not.toBeChecked();
    await expect(row.getByRole("cell").nth(1)).toHaveText("OffVersion 1");
    // a new client has no email sender chosen yet (EN55), no texting (Task C200 fix round 1, I1: its first text follows its email, so it
    // counts as going by email, as the others do with their fallbacks), no webhook and no business phone: the setup chip says how many, and
    // opens the list (Task 95b)
    await row.getByRole("button", { name: "5 to set up for Speed to lead" }).click();
    await expect(page.getByRole("list", { name: "What Speed to lead still needs" }).getByRole("listitem")).toHaveText([
      "Choose an email sender in the sending settings",
      "Set up texting for this client (email goes until then)",
      "Texts go by email until the texting registration is approved",
      "Add a webhook for this client first",
      "Add the business phone in Settings → Locations",
    ]);
    await expect(page.getByRole("region", { name: "Workflow problems" })).toHaveCount(0);
  });

  // Task 17 fix round 1: a client on no pack has no templates, so its list is empty and says so.
  test("a client with no workflows says so", async ({ page }) => {
    const bare = `${CLIENT} bare`;
    await deleteClientsNamed(bare);
    const bareId = await createClientAsAdmin(bare);
    try {
      await loginWithMfa(page, owner);
      await open(page, `/clients/${bareId}/workflows`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
      await expect(page.getByText("Nothing runs on its own yet. Pick what should.")).toBeVisible();
      await expect(page.getByRole("table")).toHaveCount(0);
      // nothing to filter yet (95-3 review m9), and no ready-made workflow on the agency's billing (m7)
      await expect(page.getByRole("searchbox", { name: /Search workflows/ })).toHaveCount(0);
      await expect(page.getByRole("link", { name: /^All/ })).toHaveCount(0);
      await expect(page.getByText("Recover a client's failed payment")).toHaveCount(0);
      await expect(page.getByRole("main").getByRole("link", { name: "New workflow" })).toHaveAttribute("href", `/clients/${bareId}/workflows/new`);
      // C70: with a folder but still no workflow, the list and its folders show, and every place says there is nothing yet (never "Every
      // workflow is in a folder.")
      const leads = await seedWorkflowFolder(bareId, "Leads");
      for (const place of ["", "?folder=none", `?folder=${leads}`]) {
        await open(page, `/clients/${bareId}/workflows${place}`);
        await expect(page.getByText("Nothing runs on its own yet. Pick what should.")).toBeVisible();
        await expect(page.getByText(/^Every workflow is in a folder\.$|^Nothing in Leads yet\.$/)).toHaveCount(0);
      }
    } finally {
      await deleteClientsNamed(bare);
    }
  });

  test("an owner creates a workflow, adds two steps, and the draft saves itself", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    // the menu item's name carries its needs-attention count when there is one (Task 96 review M11)
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Workflows/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    await hydrated(page);

    await newWorkflow(page, "Lead follow-up");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows/\\d+\\?start=1$`));
    workflowId = Number(new URL(page.url()).pathname.split("/").pop());
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lead follow-up");
    await hydrated(page);
    await expect(card(page, "Trigger 1: Started from a contact")).toBeVisible();
    await expect(page.getByText("Draft, not published", { exact: true })).toBeVisible(); // the status, in the header (Task 95e)

    // a new step's card takes focus and its fields open beside the flow (Task 95g)
    await addStep(page, "first", "Wait");
    await expect(card(page, "Step 1: Wait")).toBeFocused();
    const wait = page.getByRole("complementary", { name: "Step 1: Wait" });
    await wait.getByLabel("Wait for").fill("15");
    await wait.getByLabel("Unit").selectOption("minutes");
    await expect(card(page, "Step 1: Wait")).toHaveAccessibleDescription(/^Wait 15 minutes/);
    await addStep(page, "last", "Create a task");
    await expect(card(page, "Step 2: Create a task")).toBeFocused();
    const task = page.getByRole("complementary", { name: "Step 2: Create a task" });
    await task.getByLabel("Task", { exact: true }).fill("Call them");
    await saved(page); // no Save button anywhere
    await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
    // closing the panel hands focus back to its card
    await task.getByRole("button", { name: "Close the panel" }).click();
    await expect(page.getByRole("complementary", { name: "Step 2: Create a task" })).toHaveCount(0);
    await expect(card(page, "Step 2: Create a task")).toBeFocused();

    await page.reload();
    await hydrated(page);
    await expect((await openCard(page, "Step 2: Create a task")).getByLabel("Task", { exact: true })).toHaveValue("Call them");
    const reloaded = await openCard(page, "Step 1: Wait");
    await expect(reloaded.getByLabel("Wait for")).toHaveValue("15");
    await expect(reloaded.getByLabel("Unit")).toHaveValue("minutes");
    expect(await cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Wait", "Step 2: Create a task"]);

    // keyboard moves: Alt+↑ on a card moves it up, and focus stays on it; Alt+↓ moves it back
    await card(page, "Step 2: Create a task").focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(() => cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Create a task", "Step 2: Wait"]);
    await expect(card(page, "Step 1: Create a task")).toBeFocused();
    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(() => cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Wait", "Step 2: Create a task"]);
    await expect(card(page, "Step 2: Create a task")).toBeFocused();
    // and from the panel's menu
    const moved = await openCard(page, "Step 2: Create a task");
    await moved.getByRole("button", { name: "More for step 2" }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect.poll(() => cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Create a task", "Step 2: Wait"]);
    await expect(card(page, "Step 1: Create a task")).toBeFocused();
    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(() => cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Wait", "Step 2: Create a task"]);
    await saved(page);
  });

  test("publish shows errors on their card, then publishes", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    const task = await openCard(page, "Step 2: Create a task");
    await task.getByLabel("Task", { exact: true }).fill("");
    await task.getByRole("button", { name: "Close the panel" }).click();
    await saved(page);
    await publishIt(page);
    // Task 95e: the header counts what to fix, the summary takes focus and links to the card, the card says it (acceptance 8)
    await expect(page.getByRole("button", { name: "1 thing to fix" })).toBeVisible();
    const summary = page.getByRole("alert").filter({ hasText: "Fix 1 step before publishing." });
    await expect(summary).toContainText("Step 2: Create a task: Enter a title");
    await expect(summary.locator("..")).toBeFocused();
    await expect(card(page, "Step 2: Create a task")).toHaveAccessibleDescription(/Enter a title$/);
    await expect(page.getByText("Published version 1")).toHaveCount(0);
    await summary.getByRole("link", { name: "Step 2: Create a task" }).click();
    await expect(card(page, "Step 2: Create a task")).toBeFocused();
    const fixing = page.getByRole("complementary", { name: "Step 2: Create a task" });
    await expect(fixing).toContainText("Enter a title");

    await fixing.getByLabel("Task", { exact: true }).fill("Call them");
    await expect(card(page, "Step 2: Create a task")).not.toHaveAccessibleDescription(/Enter a title/); // the card's message goes once it is edited
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 1")).toBeVisible();
    await expect(page.getByText("Off, version 1", { exact: true })).toBeVisible(); // published and not switched on (acceptance 7)
    // Task 92-10b (C103): nothing changed since, so Publish would make the same version again. Fix round 1 (M1): it says why in text beside
    // the button, tied to it with aria-describedby, so a keyboard, screen-reader or phone user is not left with a button that does nothing
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    const nothing = "Nothing to publish: no changes since version 1";
    await expect(publish).toBeDisabled();
    await expect(page.getByText(nothing)).toBeVisible();
    await expect(publish).toHaveAccessibleDescription(nothing);
    await publish.focus();
    await expect(publish).toBeFocused(); // a keyboard user reaches it and hears the reason
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0); // and Enter does nothing
    await axe(page);
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 }); // a phone: the reason sits inside the bar pinned to the bottom, whole
    const reason = (await page.getByText(nothing).boundingBox())!;
    expect(reason.x).toBeGreaterThanOrEqual(0);
    expect(reason.x + reason.width).toBeLessThanOrEqual(390);
    expect(reason.y + reason.height).toBeLessThanOrEqual(844);
    if (desktop) await page.setViewportSize(desktop);
    await builderTab(page, "Versions");
    await expect(page.getByText(/^Version 1 \(live\), published /)).toBeVisible();
    // the draft's updated_at was read again after publishing: the next edit saves and the next publish is not refused (no false WF001)
    await builderTab(page, "Settings");
    await page.getByLabel("Stop when they reply").check();
    await expect(page.getByText("Off, with changes not published", { exact: true })).toBeVisible();
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 2")).toBeVisible();
    await expect(page.getByText("Off, version 2", { exact: true })).toBeVisible();
  });

  test("an owner adds a second trigger and the list shows both, joined by or", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    await (await openCard(page, "Trigger 1: Started from a contact")).getByRole("button", { name: "Add another trigger" }).click();
    const second = page.getByRole("complementary", { name: /^Trigger 2/ });
    await expect(second.getByRole("heading", { level: 2 })).toBeFocused();
    await expect(second).not.toContainText("“New lead” instead"); // Task 17: "Contact created" starts for webhook leads too (EN51)
    await second.getByLabel("Starts when").selectOption({ label: "Tag added" });
    await second.getByLabel("Only this tag (optional)").fill("vip");
    await expect(page.getByRole("heading", { name: "Starts when any of these happens" })).toBeVisible();
    await saved(page);
    // the list describes the live version until the draft is published (EN54)
    await backToList(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up/ }) });
    await expect(row.getByRole("rowheader")).toHaveText("Lead follow-upWhen you start it from a contact · 2 steps");
    await expect(row.getByRole("cell").nth(1)).toHaveText("OffVersion 2Changes not published");
    await row.getByRole("link", { name: "Lead follow-up" }).click();
    await hydrated(page);
    await publishIt(page);
    await expect(page.getByText("Published version 3")).toBeVisible();
    await backToList(page);
    await expect(row.getByRole("rowheader")).toHaveText('Lead follow-upWhen you start it from a contact, or the tag "vip" is added to a contact · 2 steps');
    await expect(row.getByRole("cell")).toHaveText(["Select Lead follow-up", "OffVersion 3", "Not run yet", "Ready", "", ""]);
  });

  test("staff cannot see the switch or publish", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/workflows`);
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up/ }) });
    await expect(row.getByRole("cell").nth(1)).toHaveText("OffVersion 3");
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "On or off" })).toHaveCount(0);
    await row.getByRole("button", { name: "Actions for Lead follow-up" }).click();
    await expect(page.getByRole("menuitem", { name: "Run log" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toHaveCount(0); // copying is for owners and admins too (Task 18)
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // staff build drafts: a wait and a task after the trigger, saved with no Save button
    await newWorkflow(page, "Staff draft");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Staff draft");
    await hydrated(page);
    await addStep(page, "first", "Wait");
    await addStep(page, "last", "Create a task");
    await page.getByRole("complementary", { name: "Step 2: Create a task" }).getByLabel("Task", { exact: true }).fill("Call back");
    await saved(page);
    // staff edit and test the draft; publishing and the switch are for owners and admins (acceptance 7, roles)
    await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Test with a contact" })).toBeVisible();

    // deleting a step that holds steps asks first; focus then goes to the "+" before it
    await addStep(page, "last", "If / else");
    await page.getByRole("list", { name: "Steps of Path 1" }).getByRole("button", { name: /^Add a step/ }).click();
    await pickStep(page, "Add a note");
    const questions: string[] = [];
    const ifElse = await openCard(page, "Step 3: If / else");
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.dismiss()));
    await ifElse.getByRole("button", { name: "Delete step 3" }).click();
    await expect(card(page, "Step 3: If / else")).toBeVisible();
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.accept()));
    await ifElse.getByRole("button", { name: "Delete step 3" }).click();
    await expect(card(page, "Step 3: If / else")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add a step after Create a task", exact: true })).toBeFocused();
    expect(questions).toEqual(["Delete this step and the 1 step inside it?", "Delete this step and the 1 step inside it?"]);
    await saved(page);

    // Task 92-10b (C83): an AI step's note gives staff no link to the Plan tab, which only owners and admins can open
    await addStep(page, "last", "Write a reply with AI");
    const ai = await openCard(page, "Step 3: Write a reply with AI");
    await expect(ai.getByRole("note")).toContainText("on its plan, or the AI add-on. An owner or admin can change the plan.");
    await expect(ai.getByRole("note").getByRole("link")).toHaveCount(0);
    await ai.getByRole("button", { name: "Delete step 3" }).click();
    await expect(card(page, "Step 3: Write a reply with AI")).toHaveCount(0);
    await saved(page);
  });

  test("an owner turns a workflow on in 2 clicks", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await page.getByRole("switch", { name: "Lead follow-up is off" }).click();
    await expect(page.getByRole("dialog", { name: "Turn on Lead follow-up?" })).toContainText("It will send real messages to customers who match.");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByRole("switch", { name: "Lead follow-up is on" })).toBeChecked();
    // a draft that was never published cannot go on, and says why (Task 95b)
    const draft = page.getByRole("switch", { name: "Staff draft is off" });
    await expect(draft).toBeDisabled();
    await expect(draft).toHaveAccessibleDescription("Publish to switch it on");
    await expect(page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Staff draft/ }) }).getByRole("cell").nth(1)).toHaveText("DraftNot published");
  });

  test("the list counts runs and names the workflows with failed runs", async ({ page }) => {
    await seedWorkflowRuns(clientId, "Lead follow-up");
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await expect(page.getByRole("region", { name: "Workflow problems" })).toHaveText(
      "1 workflow has failed runs: Lead follow-up. Retry, skip or remove them in the run log.",
    );
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up/ }) });
    await expect(row.getByRole("cell").nth(2)).toContainText("1 active · 1 waiting · 1 failed");
    await expect(row.getByRole("link", { name: "1 failed runs of Lead follow-up" })).toHaveAttribute("href", `/clients/${clientId}/workflows/${workflowId}/runs?status=failed`);
    await expect(row.getByRole("cell").nth(2)).toContainText(/Last run [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  });

  test("an owner restores an older version, edits it, publishes, and moves the running contacts to it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}?tab=versions`);
    await page.getByRole("button", { name: "Restore into the draft (version 1)" }).click();
    await page.getByRole("dialog", { name: "Restore version 1 into the draft?" }).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(page.getByText("Version 1 is in the draft now.")).toBeVisible();
    await builderTab(page, "Build");
    await expect(page.getByRole("button", { name: /^Trigger 2/ })).toHaveCount(0); // version 1 had one trigger
    await saved(page);
    // the restore handed back the draft's new stamp: the next edit saves, the next publish is not refused
    await builderTab(page, "Settings");
    await page.getByLabel("Pause on closed days").check();
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 4")).toBeVisible();
    await builderTab(page, "Versions");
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
    const title = (await openCard(page, "Step 2: Create a task")).getByLabel("Task", { exact: true });
    const questions: string[] = [];
    // a tab of the builder is not leaving: it never asks (Task 95e)
    page.once("dialog", (dialog) => (questions.push(`tab: ${dialog.message()}`), dialog.dismiss()));
    await title.fill("Call them on Monday");
    await builderTab(page, "Settings");
    await expect(page).toHaveURL(new RegExp(`${builder}\\?tab=settings$`));
    await builderTab(page, "Build");
    await saved(page);
    expect(questions).toEqual([]);
    page.removeAllListeners("dialog");
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.dismiss()));
    await (await openCard(page, "Step 2: Create a task")).getByLabel("Task", { exact: true }).fill("Call them today");
    await backToList(page);
    await expect(page).toHaveURL(new RegExp(`${builder}$`)); // stayed
    await saved(page);
    page.once("dialog", (dialog) => (questions.push(dialog.message()), dialog.accept()));
    await (await openCard(page, "Step 2: Create a task")).getByLabel("Task", { exact: true }).fill("Call them back");
    await backToList(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    expect(questions).toEqual(["Leave this page? Your last change is not saved yet.", "Leave this page? Your last change is not saved yet."]);
    // the edit left with the page and was saved on the way out
    await expect(async () => {
      await open(page, builder);
      await expect((await openCard(page, "Step 2: Create a task")).getByLabel("Task", { exact: true })).toHaveValue("Call them back", { timeout: 1000 });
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
    // an open "+" passes too: on a phone the step picker is a sheet (Task 95i)
    await page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).first().click();
    await expect(page.getByRole("dialog", { name: "Add a step" }).getByRole("combobox", { name: "Search steps to add" })).toBeFocused();
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).first()).toBeFocused();
    // a card opens its fields as a modal sheet on a phone (acceptance 5); Escape closes it and focus is back on the card
    await card(page, "Step 2: Create a task").click();
    const sheet = page.getByRole("dialog", { name: "Step 2: Create a task" });
    await expect(sheet.getByLabel("Task", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(card(page, "Step 2: Create a task")).toBeFocused();
  });

  // ---- the test run, the run log and the contact's automations (engine Task 14)

  test("edit, publish, then a test run shows the log and sends nothing", async ({ page }) => {
    wendyId = await addContact(clientId, "Wendy", "Tester", "wendy@example.test");
    vicId = await addContact(clientId, "Vic", "Tagged");
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    // an email at the end, and a second trigger: the tag vip
    await page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).last().click();
    await pickStep(page, "Send an email");
    const mail = page.getByRole("complementary", { name: "Step 3: Send an email" });
    await mail.getByLabel("Subject").fill("Thanks for your request");
    // Task 95h: Personalize puts the first name in where the caret is; the draft keeps {{contact.first_name}}
    const body = mail.getByLabel("Message", { exact: true });
    await body.fill("Hi , we got your request.");
    await body.press("Home");
    await body.press("ArrowRight");
    await body.press("ArrowRight");
    await body.press("ArrowRight");
    await mail.getByRole("button", { name: /^Personalize.*Message$/ }).click();
    await page.getByRole("menuitem", { name: "Contact first name" }).click();
    // EN203: the field shows the value as a chip while typing, never its code; the draft keeps {{contact.first_name}}
    await expect(body).toHaveText("Hi First name, we got your request.");
    await expect(body.locator(".value-chip")).toHaveText("First name");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, we got your request.");
    await expect(body).toBeFocused();
    await expect(mail.getByText("Hi Jordan, we got your request.", { exact: true })).toBeVisible(); // the preview, with sample values
    await mail.getByRole("radio", { name: /^About something they asked for/ }).check();
    await (await openCard(page, "Trigger 1: Started from a contact")).getByRole("button", { name: "Add another trigger" }).click();
    const second = page.getByRole("complementary", { name: /^Trigger 2/ });
    await second.getByLabel("Starts when").selectOption({ label: "Tag added" });
    await second.getByLabel("Only this tag (optional)").fill("vip");
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 5")).toBeVisible();

    // pick Wendy by part of her name; the words typed stay out of the address. Test with a contact opens in the side panel (Task 95e).
    await page.getByRole("button", { name: "Test with a contact" }).click();
    const panel = page.getByRole("region", { name: "Test run" });
    await panel.getByLabel("Contact", { exact: true }).fill("Wen");
    await panel.getByRole("button", { name: "Find" }).click();
    await expect(panel.getByRole("radio", { name: /Wendy Tester/ })).toBeChecked();
    await panel.getByRole("button", { name: "Run test" }).click();
    const steps = panel.getByRole("listitem");
    await expect(steps).toHaveCount(4);
    await expect(steps.nth(0)).toHaveText(/^Would wait 15 minutes, until \w{3} \d{1,2}:\d{2} [AP]M America\/Chicago\.$/);
    await expect(steps.nth(1)).toHaveText('Would create the task "Call them back"');
    // the message as Wendy would read it; nothing is connected to send email for this client, so it would not go
    await expect(steps.nth(2)).toContainText("Would fail: nothing is connected to send this. A task would be made: «Email not sent: nothing is connected to send this. Contact them another way.»");
    await expect(steps.nth(2).locator("blockquote")).toHaveText("Subject: Thanks for your requestHi Wendy, we got your request.");
    await expect(steps.nth(3)).toHaveText("The run would end here.");
    await expect(panel.getByText("Nothing was sent or changed.")).toBeVisible();
    expect(page.url()).not.toContain("Wen");

    // the test is in the run log, marked Test, and nothing happened to Wendy
    await page.getByRole("link", { name: "Run log", exact: true }).click();
    // Task 95l: the run log is a tab of the workflow, under its name (the builder has the same h1: wait for the run log's address)
    await expect(page).toHaveURL(/\/runs$/, { timeout: 15_000 }); // a fresh dev server compiles the page on its first visit
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lead follow-up");
    await expect(page.getByRole("navigation", { name: "Workflow" }).getByRole("link", { name: "Run log" })).toHaveAttribute("aria-current", "page");
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /Wendy Tester/ }) });
    await expect(row.getByRole("rowheader")).toHaveText("Wendy TesterTest");
    await expect(row.getByRole("cell").nth(1)).toHaveText("Test finished: nothing was sent");
    await expect(row.getByRole("cell").nth(2)).toHaveText("Test run"); // why it started
    await row.getByRole("link", { name: "Wendy Tester" }).click();
    const timeline = page.getByRole("region", { name: /^Timeline: Wendy Tester/ });
    await expect(timeline.getByRole("listitem")).toHaveText([
      /Started \(by e2e-workflows-owner@example\.com\)$/,
      /Waiting until \d{1,2}:\d{2} [AP]M \w{3} \(the client's zone America\/Chicago\)$/,
      /Test: would do «Create a task»\. Nothing was changed\.$/,
      /Failed: nothing is connected to send this → task created$/,
      /Completed$/,
    ]);
    await open(page, `/clients/${clientId}/contacts/${wendyId}`);
    await expect(page.getByText("No tasks for this contact.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Automations" })).toContainText("Not in any workflow yet.");
  });

  test("the contact page shows its automations", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${wendyId}`);
    const automations = page.getByRole("region", { name: "Automations" });
    await automations.getByRole("combobox", { name: "Start a workflow" }).selectOption({ label: "Lead follow-up" });
    await automations.getByRole("button", { name: "Start" }).click();
    await expect(automations).toContainText('Lead follow-up starts for this contact within a minute. If they are already in it, its "Runs again" setting decides.');
    await matchEvents(); // the engine's next tick
    await page.reload();
    const run = page.getByRole("region", { name: "Automations" }).getByRole("listitem");
    await expect(run).toHaveText(["Lead follow-upActiveStep 1: Wait"]);
    await expect(run.getByRole("link", { name: "Lead follow-up" })).toHaveAttribute("href", new RegExp(`^/clients/${clientId}/workflows/${workflowId}/runs\\?run=\\d+$`));
  });

  test("the run log says why each run started and when its next step runs", async ({ page }) => {
    await tagContact(vicId, "vip");
    await matchEvents();
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}/runs`);
    const rowOf = (name: RegExp) => page.getByRole("row").filter({ has: page.getByRole("rowheader", { name }) });
    const wendy = rowOf(/^Wendy Tester$/);
    await expect(wendy.getByRole("cell").nth(2)).toHaveText("Started by hand by e2e-workflows-owner@example.com");
    await expect(wendy.getByRole("cell").nth(3)).toHaveText("Step 1: Wait");
    // Task 95l: times as people say them, with the full time in the client's zone as the tooltip
    await expect(wendy.getByRole("cell").nth(4)).toHaveText("Due now");
    await expect(wendy.getByRole("cell").nth(4).locator("time")).toHaveAttribute("title", /^\w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M C[DS]T$/);
    await expect(wendy.getByRole("cell").nth(6)).toHaveText(/^(just now|\d+ (minute|hour)s? ago)$/);
    await expect(rowOf(/^Vic Tagged/).getByRole("cell").nth(2)).toHaveText('Started when: The tag "vip" is added to a contact'); // Task 92-10b (C109): the sentence, never keys
    const waiting = rowOf(/^Waiting/);
    await expect(waiting.getByRole("cell").nth(1)).toHaveText("Waiting");
    await expect(waiting.getByRole("cell").nth(4)).not.toHaveText("—");
    await expect(rowOf(/^Wendy Tester/).filter({ hasText: "Test run" }).getByRole("cell").nth(4)).toHaveText("—");
    await expect(page.getByText("History is kept for 13 months.")).toBeVisible();
  });

  test("bulk retry of failed runs", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}/runs`);
    // the run log URL carries filters only, no contact data
    await page.getByRole("navigation", { name: "Filter by status" }).getByRole("link", { name: "Failed" }).click();
    await expect(page).toHaveURL(/\/runs\?status=failed$/);
    await hydrated(page);
    // the run the list counted as failed is removed first, with one question that states the count
    await expect(page.getByRole("row")).toHaveCount(2);
    await page.getByRole("checkbox", { name: "Select the run of Failed" }).check();
    await page.getByRole("button", { name: "Remove" }).click();
    const removing = page.getByRole("dialog", { name: "Remove 1 run from this workflow?" });
    await removing.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("status")).toHaveText("1 run removed.");
    await expect(page.getByRole("status")).toBeFocused();
    await expect(page.getByText("No runs match.")).toBeVisible();

    await seedFailedRuns(clientId, workflowId, 3);
    await page.reload();
    await hydrated(page);
    // three clicks: the Failed filter (already open), Select all, Retry; then the confirmation. The actions show once a run is ticked.
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    // the bar's row is kept while nothing is ticked (95-3 review m4)
    await expect(page.getByText("Tick runs to retry, skip or remove them.")).toBeVisible();
    const tickAll = page.getByRole("checkbox", { name: "Select all runs on this page" });
    await tickAll.check();
    await expect(page.getByRole("group", { name: "Selected runs" })).toContainText("3 selected");
    // Clear the selection goes with the bar: focus goes to the page's tick (m3)
    await page.getByRole("button", { name: "Clear the selection" }).click();
    await expect(tickAll).toBeFocused();
    await expect(tickAll).not.toBeChecked();
    await tickAll.check();
    await page.getByRole("button", { name: "Retry" }).click();
    const retrying = page.getByRole("dialog", { name: "Retry 3 runs?" });
    await expect(retrying).toContainText("never done twice");
    await retrying.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("status")).toHaveText("3 runs will try again.");
    await expect(page.getByText("No runs match.")).toBeVisible();
    expect(page.url()).toMatch(/\/runs\?status=failed$/);
  });

  test("finding a contact's runs keeps the name out of the URL", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/workflows/${workflowId}/runs`);
    await expect(page.getByRole("checkbox", { name: "Select all runs on this page" })).toHaveCount(0); // staff do not retry, skip or remove
    const find = page.getByRole("region", { name: "Find a contact's runs" });
    await find.getByLabel("Contact", { exact: true }).fill("Wendy");
    await find.getByRole("button", { name: "Find runs" }).click();
    await expect(find.getByRole("listitem")).toHaveCount(2); // her run and her test
    await expect(find.getByRole("listitem").first()).toContainText("Wendy Tester");
    await expect(find).toContainText("Active, at Step 1: Wait");
    expect(page.url()).not.toContain("Wendy");
    await find.getByRole("listitem").filter({ hasText: "Active" }).getByRole("link", { name: "Wendy Tester" }).click();
    await expect(page).toHaveURL(/\/runs\?run=\d+#timeline$/);
    expect(page.url()).not.toContain("Wendy");
    const timeline = page.getByRole("region", { name: /^Timeline: Wendy Tester/ });
    await expect(timeline).toContainText("Active. Started by hand by e2e-workflows-owner@example.com.");
    await expect(timeline.getByRole("listitem")).toHaveText([/Started \(by e2e-workflows-owner@example\.com\)$/]);
    // staff of the client see the contact's automations too
    await open(page, `/clients/${clientId}/contacts/${wendyId}`);
    await expect(page.getByRole("region", { name: "Automations" }).getByRole("listitem")).toHaveText(["Lead follow-upActiveStep 1: Wait"]);
  });

  test("the steps view filters by step and result with the filters in the URL only", async ({ page }) => {
    const emailStep = await seedStepResults(workflowId, vicId);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}/runs`);
    await page.getByRole("navigation", { name: "Run log views" }).getByRole("link", { name: "Steps" }).click();
    await expect(page).toHaveURL(/\/runs\?view=steps$/);
    await hydrated(page);
    const results = page.getByRole("table", { name: "Step results" });
    await expect(results.getByRole("row")).toHaveCount(3);
    const filter = page.getByRole("form", { name: "Filter the step results" });
    await filter.getByLabel("Step").selectOption({ label: "Step 3: Send an email «Thanks for your request»" });
    await filter.getByLabel("Result").selectOption({ label: "Held" });
    await filter.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(new RegExp(`/runs\\?view=steps&step=${emailStep}&result=held$`));
    await expect(results.getByRole("row")).toHaveCount(2);
    const held = results.getByRole("row").nth(1);
    await expect(held.getByRole("rowheader")).toHaveText("Step 3: Send an email «Thanks for your request»");
    await expect(held.getByRole("cell").first()).toHaveText(/^Held: quiet hours, sends \d{1,2}:\d{2} [AP]M \w{3} \(the client's zone America\/Chicago\)$/);
    await expect(held.getByRole("cell").last()).toHaveText("Vic Tagged");
  });

  test("the run log and the contact's automations work at 375 px and pass axe", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 375, height: 812 });
    for (const path of [`/clients/${clientId}/workflows/${workflowId}/runs`, `/clients/${clientId}/workflows/${workflowId}/runs?view=steps`, `/clients/${clientId}/contacts/${wendyId}`]) {
      await open(page, path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
      await axe(page);
      // words, never codes (an email address is a person's, not a code)
      const text = (await page.locator("main").innerText()).replace(/\S+@\S+/g, "");
      expect(text, path).not.toMatch(/\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b/);
    }
    // a run's timeline, and the builder with a test run's steps on it
    await open(page, `/clients/${clientId}/workflows/${workflowId}/runs?status=active`);
    await page.getByRole("link", { name: "Wendy Tester" }).first().click();
    await expect(page.getByRole("region", { name: /^Timeline/ })).toBeVisible();
    await axe(page);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    await page.getByRole("button", { name: "Test with a contact" }).click();
    const panel = page.getByRole("region", { name: "Test run" });
    await panel.getByLabel("Contact", { exact: true }).fill("Vic");
    await panel.getByRole("button", { name: "Find" }).click();
    await panel.getByRole("button", { name: "Run test" }).click();
    await expect(panel.getByText("Nothing was sent or changed.")).toBeVisible();
    await axe(page);
  });

  // Task 18: Duplicate copies the draft as a new workflow that is off and unpublished, and opens it. Last in the file: the copy's name
  // would match the "Lead follow-up" rows the tests above look for.
  test("an owner duplicates a workflow: the copy is off, never published, and open to edit", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await page.getByRole("button", { name: "Actions for Lead follow-up", exact: true }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows/\\d+$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lead follow-up (copy)");
    expect(Number(new URL(page.url()).pathname.split("/").pop())).not.toBe(workflowId);
    await hydrated(page);
    await expect(page.getByRole("button", { name: /^Trigger 1/ })).toBeVisible(); // the original's steps came with it
    await expect(page.getByText("Draft, not published", { exact: true })).toBeVisible();

    await backToList(page);
    const copy = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Lead follow-up \(copy\)/ }) });
    await expect(copy.getByRole("switch", { name: "Lead follow-up (copy) is off" })).not.toBeChecked();
    await expect(copy.getByRole("cell").nth(1)).toHaveText("DraftNot published");
    await expect(copy.getByRole("cell").nth(2)).toHaveText("Not run yet"); // no run came across
  });

  // Task 68: "Assign an owner" takes turns by shares, set on the card itself: tick two people and type 2 beside one of them.
  test("an owner sets a 2:1 split in the step card and the draft saves itself", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Lead sharing");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lead sharing");
    await hydrated(page);
    await addStep(page, "first", "Assign an owner");
    const panel = page.getByRole("complementary", { name: "Step 1: Assign an owner" });
    const people = panel.getByRole("group", { name: "Who becomes the owner" });

    // one ticked person is always the owner, with no shares to set
    await people.getByRole("checkbox", { name: ownerEmail, exact: true }).check();
    await expect(card(page, "Step 1: Assign an owner")).toHaveAccessibleDescription(/^Make one team member the owner/);
    await expect(people.getByLabel(/^Share for/)).toHaveCount(0);
    // a second one starts the turns, with the safe defaults: an equal split, only people with no owner yet
    await people.getByRole("checkbox", { name: staffEmail, exact: true }).check();
    await expect(people.getByLabel(`Share for ${ownerEmail}`)).toHaveValue("1");
    await expect(people.getByLabel(`Share for ${staffEmail}`)).toHaveValue("1");
    await expect(people.getByRole("checkbox", { name: "Only people with no owner yet" })).toBeChecked();
    await expect(card(page, "Step 1: Assign an owner")).toHaveAccessibleDescription(/^Take turns among 2 people, an equal share each, only where there is no owner yet/);
    await people.getByLabel(`Share for ${ownerEmail}`).fill("2");
    await expect(card(page, "Step 1: Assign an owner")).toHaveAccessibleDescription(/^Take turns among 2 people, shares 2 and 1, only where there is no owner yet/);
    await saved(page); // no Save button

    await page.reload();
    await hydrated(page);
    await openCard(page, "Step 1: Assign an owner");
    await expect(people.getByRole("checkbox", { name: ownerEmail, exact: true })).toBeChecked();
    await expect(people.getByRole("checkbox", { name: staffEmail, exact: true })).toBeChecked();
    await expect(people.getByLabel(`Share for ${ownerEmail}`)).toHaveValue("2");
    await expect(people.getByLabel(`Share for ${staffEmail}`)).toHaveValue("1");
    await expect(people.getByRole("checkbox", { name: "Only people with no owner yet" })).toBeChecked();
    // the step is complete as it is: the workflow publishes
    await publishIt(page);
    await expect(page.getByText("Published version 1")).toBeVisible();
    await axe(page);
  });

  // Task 73: "deal value is at least $5,000, or tags include vip", built with selects and one number; the card reads it back as that
  // sentence, and nothing on it shows a field key or an operator code.
  test("an owner builds a two-set condition and the card reads it back as a sentence", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Big deals");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Big deals");
    await hydrated(page);
    await addStep(page, "first", "If / else");
    const panel = page.getByRole("complementary", { name: "Step 1: If / else" });
    const path = panel.getByRole("group", { name: "Takes Path 1 when" });

    // the first set: deal value is at least 5,000 (dollars)
    const first = path.getByRole("group", { name: "All of these are true" });
    await first.getByRole("button", { name: "Add a condition" }).click();
    await first.getByLabel("Field of condition 1").selectOption({ label: "Deal value" });
    await expect(first.getByLabel("Compare condition 1")).toHaveValue("gte");
    await expect(first.getByLabel("Compare condition 1").locator("option:checked")).toHaveText("is at least");
    await first.getByLabel("Amount in dollars for condition 1").fill("5000");
    // or a second set: tags include vip
    await path.getByRole("button", { name: "Or match this set instead" }).click();
    // a new set starts with one condition (an empty set would take every run): tags includes …
    const second = path.getByRole("group", { name: "Or all of these are true (set 2)" });
    await expect(second.getByLabel("Field of condition 1").locator("option:checked")).toHaveText("Tags");
    await expect(second.getByLabel("Compare condition 1").locator("option:checked")).toHaveText("includes");
    await expect(second.getByLabel("Compare condition 1").locator("option")).toHaveText(["includes", "does not include", "is empty", "is not empty"]);
    await second.getByLabel("Value of condition 1").fill("vip");
    await expect(panel.getByText('Takes this path when: Deal value is at least $5,000.00, or tags include "vip"', { exact: true })).toBeVisible();
    // each path is a labelled lane on the flow, with the fixed path for every other run last (Task 95f)
    await expect(page.getByRole("group", { name: "Path 1, 0 steps" }).getByRole("list", { name: "Steps of Path 1" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Everyone else, 0 steps" }).getByRole("list", { name: "Steps of Everyone else" })).toBeVisible();
    await saved(page);

    // it comes back the same after a reload, and the card and its fields show no codes
    await page.reload();
    await hydrated(page);
    const again = await openCard(page, "Step 1: If / else");
    await expect(again.getByText('Takes this path when: Deal value is at least $5,000.00, or tags include "vip"', { exact: true })).toBeVisible();
    await expect(again.getByRole("group", { name: "Or all of these are true (set 2)" }).getByLabel("Value of condition 1")).toHaveValue("vip");
    const text = `${await card(page, "Step 1: If / else").innerText()} ${await again.innerText()}`.replace(/\{\{[^}]*\}\}/g, "");
    expect(text).not.toMatch(/[a-z]+_[a-z_]+|[a-z]+\.[a-z_]+|[A-Z]{2,}_[A-Z_]+/);
    // removing the second set leaves one sentence
    await page.getByRole("button", { name: "Remove set 2" }).click();
    await expect(page.getByText("Takes this path when: Deal value is at least $5,000.00", { exact: true })).toBeVisible();
    await saved(page);
    // the conditions pass the publish checks
    await publishIt(page);
    await expect(page.getByText("Published version 1")).toBeVisible();
    // the editor fits a phone without sideways scroll, and passes axe
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });
  // Task 74: "every Tuesday and Thursday at 9 AM" is two checkboxes and a time; "wait until the deal is won, give up after 30 days" is one
  // condition row and one number. The cards read both back as sentences, in the zone the settings choose.
  test("an owner sets a Tuesday and Thursday 9 AM wait and the card reads it back", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Weekly check-in");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Weekly check-in");
    await hydrated(page);

    // the recurring wait
    await addStep(page, "first", "Wait");
    const weekly = page.getByRole("complementary", { name: "Step 1: Wait" });
    await expect(weekly.getByLabel("Wait", { exact: true }).locator("option")).toHaveText([
      "For a length of time",
      "For a number of business days",
      "Until a date and time",
      "Until something happens",
      "Until a day of the week or month",
      "Until conditions are met",
    ]);
    // Task R6b-2: business days (Monday to Friday, at the same time of day), 3 to start with
    await weekly.getByLabel("Wait", { exact: true }).selectOption({ label: "For a number of business days" });
    await expect(weekly.getByLabel("Business days", { exact: true })).toHaveValue("3");
    await weekly.getByLabel("Wait", { exact: true }).selectOption({ label: "Until a day of the week or month" });
    await expect(weekly.getByText("Choose at least one day.", { exact: true })).toBeVisible();
    const days = weekly.getByRole("group", { name: "On these days" });
    await days.getByRole("checkbox", { name: "Tuesday", exact: true }).check();
    await days.getByRole("checkbox", { name: "Thursday", exact: true }).check();
    await weekly.getByLabel("At", { exact: true }).fill("09:00");
    await expect(weekly.getByText("Waits until the next Tuesday or Thursday at 9:00 AM (contact's time zone).", { exact: true })).toBeVisible();
    // the zone the days and hours follow, in the Settings tab
    await builderTab(page, "Settings");
    const zone = page.getByLabel("Days and hours follow");
    await expect(zone.locator("option")).toHaveText(["The contact's time zone (the business's when unknown)", "The business's time zone"]);
    await zone.selectOption({ label: "The business's time zone" });
    await builderTab(page, "Build");
    await expect(weekly.getByText("Waits until the next Tuesday or Thursday at 9:00 AM (business's time zone).", { exact: true })).toBeVisible();

    // the condition wait
    await addStep(page, "last", "Wait");
    const won = page.getByRole("complementary", { name: "Step 2: Wait" });
    await won.getByLabel("Wait", { exact: true }).selectOption({ label: "Until conditions are met" });
    const when = won.getByRole("group", { name: "Goes on when" }).getByRole("group", { name: "All of these are true" });
    await when.getByLabel("Field of condition 1").selectOption({ label: "Deal status" });
    await when.getByLabel("Value of condition 1").selectOption({ label: "Won" });
    await won.getByLabel("Give up after", { exact: true }).fill("30");
    await expect(won.getByLabel("Unit", { exact: true })).toHaveValue("days");
    await expect(won.getByText("Waits until: Deal status is Won", { exact: true })).toBeVisible();
    // EN71: a contact workflow says which deal its deal conditions read
    await expect(won.getByText("Deal conditions read the contact's most recently updated deal, open, won or lost.", { exact: true })).toBeVisible();
    await expect(won.getByText("Checks again every 60 minutes and gives up after 30 days.", { exact: true })).toBeVisible();
    // the wait that gives up draws two lanes on the flow: what happened, and its own steps for when it gave up (Task 95f)
    await expect(page.getByRole("group", { name: "Not met after 30 days, 0 steps" }).getByRole("list", { name: "Steps of Not met after 30 days" })).toBeVisible();
    await expect(page.getByRole("group", { name: "The conditions are met, goes on to the next step" })).toBeVisible();
    await saved(page);

    // both come back after a reload, in words, with no codes on the cards or in the panel
    await page.reload();
    await hydrated(page);
    const days1 = (await openCard(page, "Step 1: Wait")).getByRole("group", { name: "On these days", exact: true });
    await expect(days1.getByRole("checkbox", { name: "Tuesday", exact: true })).toBeChecked();
    await expect(days1.getByRole("checkbox", { name: "Monday", exact: true })).not.toBeChecked();
    await expect(page.getByText("Waits until the next Tuesday or Thursday at 9:00 AM (business's time zone).", { exact: true })).toBeVisible();
    await expect(card(page, "Step 1: Wait")).toHaveAccessibleDescription(/^Wait until the next Tuesday or Thursday at 9:00 AM/);
    for (const name of ["Step 1: Wait", "Step 2: Wait"]) {
      const text = `${await card(page, name).innerText()} ${await (await openCard(page, name)).innerText()}`;
      expect(text).not.toMatch(/[a-z]+_[a-z_]+|[a-z]+\.[a-z_]+|[A-Z]{2,}_[A-Z_]+/);
    }
    await expect(page.getByText("Waits until: Deal status is Won", { exact: true })).toBeVisible();
    await builderTab(page, "Settings");
    await expect(page.getByLabel("Days and hours follow")).toHaveValue("business");
    await builderTab(page, "Build");
    // month days are numbers typed in one field
    const first = await openCard(page, "Step 1: Wait");
    await first.getByLabel("Repeats on").selectOption({ label: "Days of the month" });
    await first.getByLabel("Days of the month").fill("15, 1");
    await expect(page.getByText("Waits until the next 1st or 15th of the month at 9:00 AM (business's time zone).", { exact: true })).toBeVisible();
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 1")).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });

  // Task 79: "Deal has not moved" is a number of days and an optional pipeline and stage, read back as one sentence in the client's own
  // names. The workflow then runs for deals.
  // Task 81: the workflow's sending hours are five ticks and two times; the default from-name and reply-to are two fields. Nothing names a
  // provider.
  test("an owner sets weekdays 9 to 5 and a from-name and the draft saves itself", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Weekday reviews");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Weekday reviews");
    await hydrated(page);

    await builderTab(page, "Settings");
    const settings = page.getByRole("region", { name: "Settings" });
    const hours = settings.getByRole("group", { name: "Send only on these days and hours" });
    await expect(hours.getByRole("checkbox")).toHaveCount(7);
    await expect(settings.getByText("Sends on any day and at any hour quiet hours allow.", { exact: true })).toBeVisible();
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await hours.getByRole("checkbox", { name: day, exact: true }).check();
    await hours.getByLabel("Start time", { exact: true }).fill("09:00");
    await hours.getByLabel("End time", { exact: true }).fill("17:00");
    await expect(settings.getByText("Sends Mon–Fri 9:00 AM–5:00 PM", { exact: true })).toBeVisible();
    // an end before the start is said, and the draft keeps the last good hours
    await hours.getByLabel("End time", { exact: true }).fill("08:00");
    await expect(hours.getByText("Choose an end time after the start time.", { exact: true })).toBeVisible();
    await hours.getByLabel("End time", { exact: true }).fill("17:00");
    await settings.getByLabel("From name", { exact: true }).fill("Ana at Northside");
    await expect(settings.getByText(/^Sends from the connected email address/)).toBeVisible();
    await settings.getByLabel("Replies go to", { exact: true }).fill("office@northside.example");
    await saved(page);

    await page.reload();
    await hydrated(page);
    const again = page.getByRole("region", { name: "Settings" });
    const reloaded = again.getByRole("group", { name: "Send only on these days and hours" });
    for (const day of ["Monday", "Friday"]) await expect(reloaded.getByRole("checkbox", { name: day, exact: true })).toBeChecked();
    for (const day of ["Saturday", "Sunday"]) await expect(reloaded.getByRole("checkbox", { name: day, exact: true })).not.toBeChecked();
    await expect(again.getByText("Sends Mon–Fri 9:00 AM–5:00 PM", { exact: true })).toBeVisible();
    await expect(again.getByLabel("From name", { exact: true })).toHaveValue("Ana at Northside");
    await expect(again.getByLabel("Replies go to", { exact: true })).toHaveValue("office@northside.example");
    expect(await again.innerText()).not.toMatch(/gmail|google|microsoft|outlook|resend|twilio/i);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });

  test("an owner picks Deal has not moved for 14 days in a stage and the card reads it back", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Estimate nudge");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Estimate nudge");
    await hydrated(page);

    await (await openCard(page, "Trigger 1: Started from a contact")).getByLabel("Starts when").selectOption({ label: "Deal has not moved" });
    const stale = page.getByRole("complementary", { name: "Trigger 1: Deal has not moved" });
    await expect(stale.getByText("Only open deals count. Deals already past the days count start at the next hourly check after the workflow is switched on.", { exact: true })).toBeVisible();
    const days = stale.getByLabel("Days without a stage change");
    await days.fill("400");
    await expect(stale.getByText("Use a whole number of days from 1 to 365", { exact: true })).toBeVisible();
    await days.fill("14");
    await expect(stale.getByText("No stage change for 14 days in any pipeline", { exact: true })).toBeVisible();
    // the stage list is the chosen pipeline's
    await stale.getByLabel("Pipeline (optional)").selectOption({ label: "Unsold estimates" });
    await stale.getByLabel("Stage (optional)").selectOption({ label: "Estimate Open" });
    await expect(stale.getByText("No stage change for 14 days in Unsold estimates · Estimate Open", { exact: true })).toBeVisible();
    // the trigger card reads it back too
    await expect(card(page, "Trigger 1: Deal has not moved")).toHaveAccessibleDescription("No stage change for 14 days in Unsold estimates · Estimate Open For everyone");
    await saved(page);
    await builderTab(page, "Settings");
    await expect(page.getByLabel("Who it runs for")).toHaveValue("opportunity");

    await page.reload();
    await hydrated(page);
    await builderTab(page, "Build");
    await expect((await openCard(page, "Trigger 1: Deal has not moved")).getByText("No stage change for 14 days in Unsold estimates · Estimate Open", { exact: true })).toBeVisible();
    await axe(page);
  });

  // Task 75: "send some leads the short email and the rest the long one, and see which gets more": a Split step. Two paths start at 50 and 50;
  // the card says so when they stop adding up to 100, and shows each path's runs of the last 30 days. A test run shows the path the contact
  // would really take.
  test("an owner splits 50/50 and sees the count per path", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Review wording");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review wording");
    await hydrated(page);
    const splitWorkflowId = Number(new URL(page.url()).pathname.split("/").pop());

    // "Split" is in the step list: two paths, 50 and 50, and nothing to say about the total
    await addStep(page, "first", "Split the traffic");
    const panel = page.getByRole("complementary", { name: "Step 1: Split the traffic" });
    await expect(panel.getByLabel("Path name").nth(0)).toHaveValue("Path A");
    await expect(panel.getByLabel("Path name").nth(1)).toHaveValue("Path B");
    await expect(panel.getByLabel("Percent for Path A")).toHaveValue("50");
    await expect(panel.getByLabel("Percent for Path B")).toHaveValue("50");
    await expect(panel.getByText("Total: 100%", { exact: true })).toBeVisible();
    await expect(panel.getByText("The paths must add up to 100%.")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /^Remove this path/ })).toHaveCount(0); // two paths is the least
    await panel.getByLabel("Path name").nth(0).fill("Short email");
    await panel.getByLabel("Path name").nth(1).fill("Long email");

    // the card speaks of contacts in a contact workflow
    await expect(panel.getByText("Each contact takes one of these paths, and always the same one again.", { exact: false })).toBeVisible();

    // a third path shares the percents out again (34, 33, 33), takes focus at its name and is announced; taking it away goes back to 50
    // and 50, with focus on the path before it
    const announced = page.locator("p.sr-only[aria-live=polite]");
    await panel.getByRole("button", { name: "Add a path" }).click();
    await expect(panel.getByLabel("Percent for Path C")).toHaveValue("33");
    await expect(panel.getByLabel("Percent for Short email")).toHaveValue("34");
    await expect(panel.getByText("Total: 100%", { exact: true })).toBeVisible();
    await expect(panel.getByLabel("Path name").nth(2)).toBeFocused();
    await expect(announced).toHaveText("Added Path C. Percents shared out again: 34, 33, 33.");
    await panel.getByRole("button", { name: "Remove this path (Path C)" }).click();
    await expect(panel.getByLabel("Percent for Short email")).toHaveValue("50");
    await expect(panel.getByLabel("Path name")).toHaveCount(2);
    await expect(panel.getByLabel("Path name").nth(1)).toBeFocused();
    await expect(announced).toHaveText("Removed Path C. Percents shared out again: 50, 50.");

    // percents that do not add up: the card says so beside the paths, the fields are marked, and publishing says it on the card too
    await panel.getByLabel("Percent for Short email").fill("60");
    await expect(panel.getByText("Total: 110%", { exact: true })).toBeVisible();
    await expect(panel.getByRole("alert").filter({ hasText: "The paths must add up to 100%." })).toBeVisible();
    await expect(panel.getByLabel("Percent for Long email")).toHaveAttribute("aria-invalid", "true");
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Fix 1 step before publishing.")).toBeVisible();
    await expect(panel.getByText("The paths must add up to 100%.", { exact: true })).toHaveCount(1); // said once, not twice
    await expect(panel.getByLabel("Percent for Long email")).toHaveAttribute("aria-invalid", "true");
    await panel.getByLabel("Percent for Long email").fill("40");
    await expect(panel.getByText("The paths must add up to 100%.")).toHaveCount(0);
    await expect(panel.getByLabel("Percent for Long email")).not.toHaveAttribute("aria-invalid", "true");
    // a percent typed that cannot be one is said at the field and never reaches the draft
    await panel.getByLabel("Percent for Long email").fill("100");
    await expect(panel.getByText("Use a whole number from 1 to 99")).toBeVisible();
    await panel.getByLabel("Percent for Long email").fill("40");

    // each path is a lane on the flow, named with its share (Task 95f); the short email's path has a step of its own
    await expect(page.getByRole("group", { name: "Long email · 40%, 0 steps" })).toBeVisible();
    const shortSteps = page.getByRole("group", { name: "Short email · 60%, 0 steps" }).getByRole("list", { name: "Steps of Short email · 60%" });
    await shortSteps.getByRole("button", { name: /^Add a step/ }).last().click();
    await pickStep(page, "Create a task");
    await page.getByRole("complementary", { name: "Step 2: Create a task" }).getByLabel("Task", { exact: true }).fill("Follow up on the short email");
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 1")).toBeVisible();
    const splitStep = ((await card(page, "Step 1: Split the traffic").getAttribute("id")) ?? "").replace(/^step-/, ""); // the step's id

    // the runs of the last 30 days that took each path (a test run is not one of them)
    await seedSplitLines(splitWorkflowId, [3, 2]);
    await page.reload();
    await hydrated(page);
    const again = await openCard(page, "Step 1: Split the traffic");
    await expect(again.getByText("Short email (60%): 3 · Long email (40%): 2 in the last 30 days", { exact: true })).toBeVisible();
    await expect(again.getByText("Last 30 days: 5 reached · 0 held · 0 failed", { exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Short email · 60% · 3 in 30 days, 1 step" })).toBeVisible(); // the lane says it too

    // the counts belong to the path, not to its name or its place (EN72): renamed, a path keeps its count; with a path added, the others
    // keep theirs and the new one has none; and a path taken out takes its count with it
    await again.getByLabel("Path name").nth(0).fill("Quick email");
    await expect(again.getByText("Quick email (60%): 3 · Long email (40%): 2 in the last 30 days", { exact: true })).toBeVisible();
    await again.getByRole("button", { name: "Add a path" }).click();
    await expect(again.getByText("Quick email (34%): 3 · Long email (33%): 2 · Path C (33%): 0 in the last 30 days", { exact: true })).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept()); // the path has a step
    await again.getByRole("button", { name: "Remove this path (Quick email)" }).click();
    await expect(again.getByText("Long email (50%): 2 · Path C (50%): 0 in the last 30 days", { exact: true })).toBeVisible();
    await saved(page);

    // a test run takes the path the contact would really take: the same draw as a live run's, on the draft as it stands now
    await page.getByRole("button", { name: "Test with a contact" }).click();
    const tester = page.getByRole("region", { name: "Test run" });
    await tester.getByLabel("Contact", { exact: true }).fill("Wen");
    await tester.getByRole("button", { name: "Find" }).click();
    await expect(tester.getByRole("radio", { name: /Wendy Tester/ })).toBeChecked();
    await tester.getByRole("button", { name: "Run test" }).click();
    const path = splitPath([50, 50], splitSeed(splitWorkflowId, splitStep, "contact", wendyId));
    await expect(tester.getByRole("listitem").first()).toHaveText(`Would take ${path === 0 ? "Long email (50%)" : "Path C (50%)"}: this contact always takes this path`);
    await expect(tester.getByRole("listitem")).toHaveCount(2); // neither path has a step now: the split, then the end
    await expect(tester.getByText("Nothing was sent or changed.")).toBeVisible();
    // the run log reads the test's line like a live split line, by the name the path has now
    await page.getByRole("link", { name: "Run log", exact: true }).click();
    await page.getByRole("link", { name: "Wendy Tester" }).first().click();
    await expect(page.getByRole("region", { name: /^Timeline: Wendy Tester/ }).getByText(/^Split: took «(Long email|Path C)»$/)).toBeVisible();
    await page.goBack();
    await page.goBack();
    await hydrated(page);

    // words, never codes; a phone fits it; axe is clean
    const text = `${await card(page, "Step 1: Split the traffic").innerText()} ${await (await openCard(page, "Step 1: Split the traffic")).innerText()}`.replace(/\{\{[^}]*\}\}/g, "");
    expect(text).not.toMatch(/[a-z]+_[a-z_]+|[a-z]+\.[a-z_]+|[A-Z]{2,}_[A-Z_]+/);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });

  // Task 75 fix round 1 (EN74): a split shares out contacts or deals, so a workflow for the whole business does not offer one, and one that
  // was switched to the whole business after it had a split says so when it is published.
  test("a split is offered for contacts and deals, not for the whole business", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Split subjects");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Split subjects");
    await hydrated(page);
    // what the add menu offers, opened and closed again (Escape hands focus back to the "+")
    const offered = async () => {
      await builderTab(page, "Build");
      const plus = page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).first();
      await plus.click();
      const list = page.getByRole("listbox", { name: "Steps to add" });
      await expect(page.getByRole("combobox", { name: "Search steps to add" })).toBeFocused();
      const options = await list.getByRole("option").evaluateAll((els) => els.map((el) => document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent ?? ""));
      await page.keyboard.press("Escape");
      await expect(plus).toBeFocused();
      return options;
    };
    // who it runs for, in the Settings tab
    const runsFor = async (label: string) => {
      await builderTab(page, "Settings");
      await page.getByLabel("Who it runs for").selectOption({ label });
    };
    expect(await offered()).toContain("Split the traffic");
    await runsFor("Deals");
    expect(await offered()).toContain("Split the traffic");
    await runsFor("The whole business");
    const whole = await offered();
    expect(whole).not.toContain("Split the traffic");
    expect(whole).toContain("Wait");

    // a split added for contacts, then the workflow switched to the whole business: publishing says why it cannot
    await runsFor("Contacts");
    await builderTab(page, "Build");
    await addStep(page, "first", "Split the traffic");
    await runsFor("The whole business");
    await saved(page);
    await publishIt(page);
    await page.getByRole("alert").getByRole("link", { name: "Step 1: Split the traffic" }).click();
    await expect(card(page, "Step 1: Split the traffic")).toHaveAccessibleDescription(/A split shares out contacts or deals; this workflow runs for the whole business, so every run would take the same path\.$/);
  });

  // Task 76: GoHighLevel's "Remove from workflow" is one select of this workflow, every other one, all of them, or one of the client's
  // workflows by name; "Add to another workflow" lists the client's workflows too, and one that cannot take anyone yet is listed as
  // unavailable with the reason. Each card reads as a sentence, and nothing on it shows a code.
  test("an owner adds a step that removes the contact from the nurture workflow", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Nurture");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nurture");
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Booked lead");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booked lead");
    await hydrated(page);

    await addStep(page, "first", "Remove from a workflow");
    const panel = page.getByRole("complementary", { name: "Step 1: Remove from a workflow" });
    const from = panel.getByLabel("Remove them from");
    const offered = await from.locator("option").allTextContents();
    // Task 100 fix round 1: "Their other runs of this workflow" (one ask when two runs start together)
    expect(offered.slice(0, 5)).toEqual(["Choose a workflow", "This workflow", "Their other runs of this workflow", "Every other workflow", "Every workflow, this one too"]);
    expect(offered).toContain("Nurture");
    expect(offered).not.toContain("Booked lead"); // this one is "This workflow"
    await from.selectOption({ label: "Nurture" });
    await expect(card(page, "Step 1: Remove from a workflow")).toHaveAccessibleDescription(/^Remove them from the workflow "Nurture"/);
    await saved(page);

    await page.reload();
    await hydrated(page);
    await expect((await openCard(page, "Step 1: Remove from a workflow")).getByLabel("Remove them from").locator("option:checked")).toHaveText("Nurture");
    await expect(card(page, "Step 1: Remove from a workflow")).toHaveAccessibleDescription(/^Remove them from the workflow "Nurture"/);

    // Nurture was never switched on, so it cannot take anyone yet: listed, with the reason, and not chosen
    await addStep(page, "last", "Add to another workflow");
    const add = page.getByRole("complementary", { name: "Step 2: Add to another workflow" });
    await expect(add.getByLabel("Workflow").locator("option", { hasText: "Nurture" })).toHaveText("Nurture (it is off)");
    await expect(add.getByLabel("Workflow").locator("option", { hasText: "Nurture" })).toBeDisabled();
    await saved(page);
    const text = `${await page.getByRole("list", { name: "Steps", exact: true }).innerText()} ${await add.innerText()}`.replace(/\{\{[^}]*\}\}/g, "");
    expect(text).not.toMatch(/[a-z]+_[a-z_]+|[a-z]+\.[a-z_]+|[A-Z]{2,}_[A-Z_]+/);
    await axe(page);
  });

  // Review I1 (EN203): on a phone the panel is a modal sheet; Personalize and the step's menu open inside it, so a value goes in by touch or
  // keyboard and the step moves without Alt+arrows.
  test("at 375 px a text step's sheet puts in a value with Personalize and moves the step with its menu", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Phone welcome");
    await page.setViewportSize({ width: 375, height: 812 });
    // the step picker that opened beside the flow is a sheet now; Escape closes it. C96: the sheet opens a moment after the resize (the
    // width's change event, then an effect); Escape pressed before that was lost, and the sheet then stayed open.
    await expect(page.getByRole("dialog", { name: "Add a step" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // loaded on a phone, the empty workflow never opens the picker's sheet by itself (95-3 review m5)
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("button", { name: "Add a step at the start", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await addStep(page, "first", "Wait");
    await page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).last().click();
    await pickStep(page, "Send a text");
    // on a phone a new card takes focus and says it opens a dialog; pressing it opens the sheet
    const text = card(page, "Step 2: Send a text");
    await expect(text).toBeFocused();
    await expect(text).toHaveAttribute("aria-haspopup", "dialog");
    await text.click();
    const sheet = page.getByRole("dialog", { name: "Step 2: Send a text" });
    const body = sheet.getByLabel("Message", { exact: true });
    await body.fill("Hi , welcome.");
    await body.press("Home");
    await body.press("ArrowRight");
    await body.press("ArrowRight");
    await body.press("ArrowRight");
    await sheet.getByRole("button", { name: /^Personalize.*Message$/ }).click();
    const value = page.getByRole("menuitem", { name: "Contact first name" });
    await expect(value).toBeVisible();
    expect(await value.evaluate((el) => !!el.closest("dialog"))).toBe(true); // inside the sheet, not behind it
    await value.click();
    await expect(body).toHaveText("Hi First name, welcome.");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.");
    await expect(body).toBeFocused();
    // the step's menu opens in the sheet too, and moves the step up
    await sheet.getByRole("button", { name: "More for step 2" }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect.poll(() => cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Send a text", "Step 2: Wait"]);
    await expect(page.getByRole("dialog", { name: "Step 1: Send a text" })).toBeVisible();
    // the menu's fade-out must be over: axe reads a half-faded menu item as low contrast (seen twice in 95-3)
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.waitForTimeout(300);
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(card(page, "Step 1: Send a text")).toBeFocused();
    await saved(page);
    // the stored text keeps the value's key
    await page.reload();
    await hydrated(page);
    await card(page, "Step 1: Send a text").click();
    await expect(page.getByRole("dialog", { name: "Step 1: Send a text" }).getByLabel("Message", { exact: true })).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.");
  });

  // EN203: the message field shows values as chips while typing, never {{…}}, and stores exactly {{key}}. Typing a value in full, Enter,
  // Backspace over a chip, and copy and paste all keep the stored form.
  test("the message editor shows values as chips and keeps {{key}} through typing, Backspace, copy and paste", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Chip editor");
    await addStep(page, "first", "Send a text");
    const panel = page.getByRole("complementary", { name: "Step 1: Send a text" });
    const body = panel.getByRole("textbox", { name: "Message", exact: true });
    await body.click();
    await page.keyboard.type("Hi {{contact.first_name}}");
    // a value typed in full becomes a chip, and typing goes on after it
    await expect(body.locator(".value-chip")).toHaveText("First name");
    await page.keyboard.type(", welcome.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Reply STOP to opt out.");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.");
    expect(await body.innerText()).not.toContain("{{");
    // Backspace takes a chip away as one piece
    await page.keyboard.press("Control+Home");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight"); // over the chip
    await page.keyboard.press("Backspace");
    await expect(body).toHaveAttribute("data-value", "Hi , welcome.\nReply STOP to opt out.");
    await page.keyboard.press("Control+z");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.");
    // copy the first line (with its chip) and paste it at the end: the chip comes back as a chip
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Shift+End");
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+v");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.\nHi {{contact.first_name}}, welcome.");
    await expect(body.locator(".value-chip")).toHaveCount(2);
    // a pasted message with a blank line keeps it, exactly (review I1)
    await page.evaluate(() => navigator.clipboard.writeText("x\n\nThanks"));
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+v");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.\nHi {{contact.first_name}}, welcome.\nx\n\nThanks");
    // dragging words inside the field neither moves nor deletes them (review m6)
    const words = body.getByText("Reply STOP to opt out.");
    await words.selectText();
    await words.dragTo(body, { targetPosition: { x: 4, y: 4 } });
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.\nHi {{contact.first_name}}, welcome.\nx\n\nThanks");
    // a whole line cut and pasted back keeps its line break (95-3 re-review)
    await body.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Control+x");
    await expect(body).toHaveAttribute("data-value", "Reply STOP to opt out.\nHi {{contact.first_name}}, welcome.\nx\n\nThanks");
    await page.keyboard.press("Control+v");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.\nHi {{contact.first_name}}, welcome.\nx\n\nThanks");
    await saved(page);
    await axe(page);
    // the stored draft keeps the codes after a reload, and the field shows chips again
    await page.reload();
    await hydrated(page);
    const again = (await openCard(page, "Step 1: Send a text")).getByRole("textbox", { name: "Message", exact: true });
    await expect(again).toHaveAttribute("data-value", "Hi {{contact.first_name}}, welcome.\nReply STOP to opt out.\nHi {{contact.first_name}}, welcome.\nx\n\nThanks");
    await expect(again).toHaveText("Hi First name, welcome.Reply STOP to opt out.Hi First name, welcome.xThanks");
    // the blank line is drawn again too: two line breaks in a row
    expect(await again.evaluate((el) => el.innerHTML)).toContain("x<br><br>Thanks");
    // the card reads the message with its chip (acceptance 6)
    await expect(card(page, "Step 1: Send a text").locator(".value-chip").first()).toHaveText("First name");
  });

  // Review m1 (EN203): focus never sits under the sticky builder header, on a desktop or a phone
  test("a focused + or card is never hidden under the builder's header", async ({ page }) => {
    await loginWithMfa(page, owner);
    for (const size of [{ width: 1440, height: 600 }, { width: 390, height: 700 }]) {
      await page.setViewportSize(size);
      await open(page, `/clients/${clientId}/workflows/${workflowId}`);
      // scrolled to the bottom, then focus goes back up to the first "+" and then to the trigger
      for (const button of [page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).first(), page.getByRole("button", { name: /^Trigger 1/ })]) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        // C162: the focus scroll reads --builder-head; wait until it is the header's height now (a header still settling is not the test)
        await expect
          .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--builder-head") === `${(document.querySelector("[data-builder-head]") as HTMLElement).offsetHeight}px`))
          .toBe(true);
        await button.focus();
        const [head, top] = await Promise.all([
          page.locator("h1").evaluate((h1) => (h1.closest(".sticky") as HTMLElement).getBoundingClientRect().bottom),
          button.evaluate((el) => el.getBoundingClientRect().top),
        ]);
        expect(top, `${size.width} px`).toBeGreaterThanOrEqual(head);
      }
    }
  });

  test("an owner adds 6 months to Last service with three selects and a number", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Service due");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Service due");
    await hydrated(page);
    await addStep(page, "first", "Calculate a value");
    const panel = page.getByRole("complementary", { name: "Step 1: Calculate a value" });
    await panel.getByLabel("Record").selectOption({ label: "Contact" });
    await panel.getByLabel("Field", { exact: true }).selectOption({ label: "Last service" });
    // a date field offers the date operations only
    expect(await panel.getByLabel("Operation").locator("option").allTextContents()).toEqual(["Choose one", "Add days", "Add months", "Add years", "Subtract days", "Subtract months", "Subtract years"]);
    await panel.getByLabel("Operation").selectOption({ label: "Add months" });
    await panel.getByLabel("How many months").fill("6");
    await expect(card(page, "Step 1: Calculate a value")).toHaveAccessibleDescription(/^Add 6 months to Last service/);
    await saved(page);
    await publishIt(page);
    await expect(page.getByText("Published version 1")).toBeVisible();

    await page.reload();
    await hydrated(page);
    await expect((await openCard(page, "Step 1: Calculate a value")).getByLabel("How many months")).toHaveValue("6");
    await expect(card(page, "Step 1: Calculate a value")).toHaveAccessibleDescription(/^Add 6 months to Last service/);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });

  // Task 77: "send last year's customers the review request, 2 a day": an owner picks the saved list, reads who will be skipped and who
  // has not agreed to marketing texts before anything starts, spreads them out in one form, and later cancels the batches still waiting
  // with one click and one confirmation. The list never goes in an address.
  let reviewId = 0;
  // "Add contacts" is in the builder's menu, and opens in the side panel (Task 95e)
  const openBulk = async (page: Page) => {
    await page.getByRole("button", { name: "More for this workflow" }).click();
    await page.getByRole("menuitem", { name: "Add contacts" }).click();
  };
  test("an owner adds a saved list in batches, sees the preview, and cancels the rest", async ({ page }) => {
    reviewId = await seedPublishedWorkflow(clientId, "Review ask", { enabled: true, trigger: "manual" });
    const offId = await seedPublishedWorkflow(clientId, "Not by hand");
    const list = await seedBulkList(clientId, "Last year's customers", 5, 2);
    await seedLiveRun(reviewId, list[0]!);
    await loginWithMfa(page, owner);

    // a workflow nobody can be added to by hand says what to do first
    await open(page, `/clients/${clientId}/workflows/${offId}`);
    await openBulk(page);
    await expect(page.getByRole("region", { name: "Add contacts" }).getByText("Add the 'Started from a contact' trigger and turn the workflow on first.", { exact: true })).toBeVisible();

    await open(page, `/clients/${clientId}/workflows/${reviewId}`);
    await openBulk(page);
    const add = page.getByRole("region", { name: "Add contacts" });
    // everyone who matches a condition nobody meets: Start says why in words, and focus stays on Start
    await add.getByLabel("Who").selectOption({ label: "Everyone who matches" });
    const conditions = add.getByRole("group", { name: "Contacts who…" });
    await conditions.getByRole("button", { name: "Add a condition" }).click();
    await conditions.getByLabel("Value", { exact: true }).fill("nobody-has-this-tag");
    await expect(add.getByText("No contacts match.", { exact: true })).toBeVisible();
    await add.getByRole("button", { name: "Start", exact: true }).click();
    await expect(add.getByRole("alert")).toHaveText("No contacts match, so nothing was started.");
    await expect(add.getByRole("button", { name: "Start", exact: true })).toBeFocused();

    await add.getByLabel("Who").selectOption({ label: "Last year's customers" });
    await expect(add.getByText(
      "5 contacts. 1 is already in this workflow and will be skipped. 3 have not agreed to marketing texts: their texts will not be sent. 5 have not agreed to marketing emails: their marketing emails will not be sent.",
      { exact: true },
    )).toBeVisible();
    await expect(add.getByLabel("Now")).toBeChecked();
    await add.getByLabel("Add them in batches").check();
    await add.getByLabel("Contacts per batch").fill("2");
    await add.getByLabel("Every", { exact: true }).fill("1");
    await add.getByLabel("Minutes, hours or days").selectOption({ label: "days" });
    // Enter in a field never starts it (I2): only the Start button does. A start would post a server action at once.
    const posted: string[] = [];
    const onRequest = (request: Request) => {
      if (request.method() === "POST" && request.headers()["next-action"]) posted.push(request.url());
    };
    page.on("request", onRequest);
    await add.getByLabel("Contacts per batch").press("Enter");
    await add.getByLabel("Every", { exact: true }).press("Enter");
    await page.waitForTimeout(1_000); // the request an Enter set off would have been sent by now
    page.off("request", onRequest);
    expect(posted).toEqual([]);
    expect(await countBulkAdds(reviewId)).toBe(0);
    await add.getByRole("button", { name: "Start", exact: true }).click();
    await expect(add.getByText("Adding 5 contacts: 2 now, then 2 every 1 day. The run log shows how far it has got.", { exact: true })).toBeVisible();
    expect(page.url()).not.toMatch(/segment|filter|ids/);

    // the engine's next tick starts the first batch; the one already in is skipped
    await matchEvents();
    await page.getByRole("link", { name: "Run log", exact: true }).click();
    await hydrated(page);
    const bulk = page.getByRole("region", { name: "Bulk adds" });
    const row = bulk.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Last year's customers" }) });
    await expect(row.getByRole("cell")).toHaveText(["5", "1", "1", "3", /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M/, "Adding", "Cancel the rest of Last year's customers"]);
    await expect(page.getByRole("row").filter({ hasText: "Last year's customers 2" }).getByRole("cell").nth(2)).toHaveText(
      "Added in bulk by e2e-workflows-owner@example.com (Last year's customers)",
    );

    await row.getByRole("button", { name: "Cancel the rest of Last year's customers" }).click();
    const dialog = page.getByRole("dialog", { name: "Cancel the rest of Last year's customers?" });
    await expect(dialog.getByText("3 contacts waiting for their batch will not be added. Runs already started go on.", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Yes, cancel the rest" }).click();
    await expect(bulk.getByText("3 contacts will not be added.", { exact: true })).toBeFocused();
    await expect(row.getByRole("cell")).toHaveText(["5", "1", "1", "0", "—", "Cancelled: 3 not added", ""]);
    const text = await bulk.innerText();
    expect(text).not.toMatch(/[a-z]+_[a-z_]+|[A-Z]{2,}_[A-Z_]+|WF00/);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });

  test("staff preview a bulk add and see the list, with no Start or Cancel", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/workflows/${reviewId}`);
    await openBulk(page);
    const add = page.getByRole("region", { name: "Add contacts" });
    await add.getByLabel("Who").selectOption({ label: "Last year's customers" });
    await expect(add.getByText(/^5 contacts\. 2 are already in this workflow/)).toBeVisible(); // the owner's first batch started one more
    await expect(add.getByRole("button", { name: "Start" })).toHaveCount(0);
    await expect(add.getByText("Only owners and admins start a bulk add.", { exact: true })).toBeVisible();
    await open(page, `/clients/${clientId}/workflows/${reviewId}/runs`);
    await expect(page.getByRole("region", { name: "Bulk adds" }).getByRole("rowheader", { name: "Last year's customers" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Cancel the rest/ })).toHaveCount(0);
    await axe(page);
  });

  // Task 78: an owner finds a workflow by typing part of its name and filters by view. The filters live in the address, which a bookmark
  // keeps: names, statuses, folders and trigger kinds only, and anything else is dropped. "Needs attention" says its rule in words, and its count is the list it opens.
  const workflowsTable = (page: Page) => page.getByRole("table", { name: "Workflows" });
  // the connection drops for server actions only (fix round 1, M3): every POST that carries a Next action is aborted
  const offline = (route: Route) => (route.request().method() === "POST" && route.request().headers()["next-action"] ? route.abort() : route.fallback());
  const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
  const workflowNames = (page: Page) => workflowsTable(page).locator("tbody th[scope=row] a");
  test("an owner finds a workflow by name and filters by view; the URL holds filters only", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    const find = page.getByRole("search", { name: "Find workflows" });
    // the search applies as you type (Task 95b)
    await find.getByLabel("Search workflows").fill("review ask");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows\\?q=review\\+ask$`));
    await expect(workflowNames(page)).toHaveText(["Review ask"]);
    await find.getByLabel("Search workflows").fill("");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows$`));
    // C66: the trigger select applies a pick at once, but an arrow key only chooses (Windows Chrome sends a change on each press); Enter
    // applies it, so it still works without a mouse
    const trigger = find.getByLabel("Trigger");
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    await expect(trigger).not.toHaveValue("");
    await page.waitForTimeout(600); // what an applied change would take to show in the address
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows$`));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows\\?trigger=[a-z_.]+$`));
    await trigger.selectOption("");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows$`));

    // the Off view: the address holds the filters and nothing else, and a bookmark of it is a saved view
    await page.getByRole("navigation", { name: "Workflow views" }).getByRole("link", { name: /^Off \d+$/ }).click();
    await expect(page).toHaveURL(/\?status=off$/);
    await expect(workflowNames(page).filter({ hasText: "Not by hand" })).toHaveCount(1);
    const url = new URL(page.url());
    await open(page, url.pathname + url.search);
    await expect(workflowNames(page).filter({ hasText: "Not by hand" })).toHaveCount(1);

    // keys and values that are not the list's own are dropped, never echoed: a made-up status, a folder that is not this client's
    await open(page, `/clients/${clientId}/workflows?status=wendy&folder=Nowhere&contact=31`);
    await expect(page.getByRole("navigation", { name: "Workflow views" }).getByRole("link", { name: /^All \d+$/ })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "All workflows", level: 2 })).toBeVisible();
    await expect(workflowNames(page)).not.toHaveCount(0);
    expect(await page.locator("main").innerText()).not.toMatch(/wendy|Nowhere/);
    await open(page, `/clients/${clientId}/workflows?folder=999999`);
    await expect(page.getByRole("heading", { name: "All workflows", level: 2 })).toBeVisible();

    // Needs attention: the rule in words, and its count is the list it opens
    const views = page.getByRole("navigation", { name: "Workflow views" });
    const attention = views.getByRole("link", { name: /^Needs attention \d+$/ });
    const count = Number(/(\d+)$/.exec((await attention.innerText()).trim())![1]);
    expect(count).toBeGreaterThan(0); // Lead follow-up has failed runs
    await attention.click();
    await expect(page).toHaveURL(/\?status=attention$/);
    await expect(page.getByText("Needs attention: failed runs, or something it needs while on.", { exact: true })).toBeVisible();
    await expect(workflowNames(page)).toHaveCount(count);

    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b/);
    // an open menu passes too, once it has faded in (axe measures colours as they are on screen)
    await page.getByRole("button", { name: /^Actions for / }).first().click();
    await page.getByRole("menu").evaluate((menu) => Promise.all(menu.getAnimations({ subtree: true }).map((animation) => animation.finished)));
    await axe(page);
  });

  // Task 97 (EN206): folders as records beside the list. An owner makes a folder and one inside it, renames it, and moves workflows in
  // three ways: "Move to…" from a row's menu by keyboard alone, the ticked rows' bar (with a folder made from the dialog), and a drag onto
  // the tree. Inside a folder the breadcrumbs say where, the views and search work there, and its subfolders are in unless switched off.
  const folderTree = (page: Page) => page.getByRole("tree", { name: "Folders" });
  const treeItem = (page: Page, name: string) => folderTree(page).getByRole("treeitem", { name: new RegExp(`^${name}\\b`) });
  const said = (page: Page, text: string) => expect(page.getByText(text, { exact: true })).toBeFocused();
  test("an owner makes folders, nests one, and moves workflows in by keyboard, the bulk bar and a drag", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await expect(treeItem(page, "All workflows")).toHaveAttribute("aria-current", "page");
    await expect(treeItem(page, "Not in a folder")).toBeVisible();

    // a new, empty folder from the tree; it opens
    await folderTree(page).locator("..").getByRole("button", { name: "New folder" }).click();
    const make = page.getByRole("dialog", { name: "New folder" });
    await make.getByLabel("Folder name").fill("Leads");
    await expect(make.getByLabel("Put it in")).toHaveValue("top");
    await make.getByRole("button", { name: "Make folder" }).click();
    await said(page, "Made the folder Leads.");
    await expect(page).toHaveURL(/\?folder=\d+$/);
    const leadsUrl = page.url();
    await expect(page.getByRole("heading", { name: "Leads", level: 2 })).toBeVisible();
    await expect(page.getByText("Nothing in Leads yet.", { exact: true })).toBeVisible();
    // a name already there, whatever the case, is refused in words on the field
    await page.getByRole("button", { name: "Folder actions for Leads" }).click();
    await page.getByRole("menuitem", { name: "New folder inside" }).click();
    await expect(make.getByLabel("Put it in")).toHaveValue(/^\d+$/);
    await make.getByLabel("Put it in").selectOption("top");
    await make.getByLabel("Folder name").fill("leads");
    await make.getByRole("button", { name: "Make folder" }).click();
    await expect(make.getByText("A folder with this name is already there. Choose another name.")).toBeVisible();
    // then a subfolder, inside Leads
    await make.getByLabel("Put it in").selectOption({ label: "Leads" });
    await make.getByLabel("Folder name").fill("Facebook ads");
    await make.getByRole("button", { name: "Make folder" }).click();
    await said(page, "Made the folder Facebook ads in Leads.");
    const path = page.getByRole("navigation", { name: "Folder path" });
    await expect(path.getByRole("listitem")).toHaveText(["Workflows", "Leads", "Facebook ads"]);
    await expect(path.getByText("Facebook ads")).toHaveAttribute("aria-current", "page");
    // renamed from its menu
    await page.getByRole("button", { name: "Folder actions for Facebook ads" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const rename = page.getByRole("dialog", { name: "Rename Facebook ads" });
    await rename.getByLabel("Folder name").fill("Facebook");
    await rename.getByRole("button", { name: "Rename" }).click();
    await said(page, "Renamed the folder to Facebook.");
    await expect(page.getByRole("heading", { name: "Facebook", level: 2 })).toBeVisible();

    // "Move to…" from a row's menu, by keyboard alone: the radios move with the arrows
    await treeItem(page, "All workflows").click();
    await expect(page.getByRole("heading", { name: "All workflows", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Actions for Review ask" }).focus();
    await page.keyboard.press("Enter");
    // C76: a menu opened by keyboard moves focus to its first item a moment after it shows; End pressed before that went to the ⋮ button
    await expect(page.getByRole("menuitem", { name: "Run log" })).toBeFocused();
    await page.keyboard.press("End"); // Move to… is the last item: Review ask is on, so it has no Delete
    await expect(page.getByRole("menuitem", { name: "Move to…" })).toBeFocused();
    await page.keyboard.press("Enter");
    const move = page.getByRole("dialog", { name: "Move Review ask to…" });
    await expect(move.getByRole("radio", { name: "Not in a folder" })).toBeDisabled(); // it is there now
    await move.getByRole("radio", { name: "Leads", exact: true }).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await expect(move.getByRole("radio", { name: /^Facebook/ })).toBeChecked();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(move.getByRole("button", { name: "Move here" })).toBeFocused();
    await page.keyboard.press("Enter");
    await said(page, "Moved “Review ask” to Leads › Facebook.");
    await expect(move).toBeHidden();
    const reviewRow = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Review ask/ }) });
    await expect(reviewRow.getByRole("rowheader")).toContainText("In Facebook");
    await expect(treeItem(page, "Leads")).toHaveAccessibleName(/^Leads ?1 workflow$/);

    // the bulk bar: tick two, Move to…, make a folder in Leads from the dialog, and move them there
    await expect(page.getByText("Tick workflows to move them, or drag them onto a folder.")).toBeVisible();
    await page.getByRole("checkbox", { name: "Select Not by hand" }).check();
    await page.getByRole("checkbox", { name: "Select Daily summary" }).check();
    const bar = page.getByRole("group", { name: "Selected workflows" });
    await expect(bar).toContainText("2 selected");
    await bar.getByRole("button", { name: "Move to…" }).click();
    const bulk = page.getByRole("dialog", { name: "Move 2 workflows to…" });
    await bulk.getByRole("radio", { name: "Leads", exact: true }).check();
    await bulk.getByRole("button", { name: "New folder here" }).click();
    await expect(bulk.getByLabel("New folder in Leads")).toBeFocused();
    await bulk.getByLabel("New folder in Leads").fill("Website form");
    await bulk.getByRole("button", { name: "Make folder" }).click();
    await expect(bulk.getByRole("radio", { name: /^Website form/ })).toBeChecked();
    await axe(page);
    await bulk.getByRole("button", { name: "Move here" }).click();
    await said(page, "Moved 2 workflows to Leads › Website form.");

    // a drag onto the tree: a mouse shortcut for Move to…
    // C183: the sentence comes before the list's refresh, which adds "In Website form" under the two moved rows and so moves Speed to lead
    // 65 px down (its row is 77 px). Chrome picks what a drag carries when the pointer starts to move, at the point it was pressed: a refresh
    // landing in between dragged Service due, the row above. So the drag waits for the refreshed list.
    await expect(page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Not by hand/ }) }).getByRole("rowheader")).toContainText("In Website form");
    const speed = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Speed to lead/ }) });
    await speed.dragTo(treeItem(page, "Leads"));
    await said(page, "Moved “Speed to lead” to Leads.");
    await expect(treeItem(page, "Leads")).toHaveAccessibleName(/^Leads ?4 workflows$/);

    // inside Leads: its own workflow and its subfolders' (each saying where it is); without subfolders, its own only
    await page.goto(leadsUrl);
    await hydrated(page);
    await expect(workflowNames(page)).toHaveText(["Daily summary", "Not by hand", "Review ask", "Speed to lead"]);
    await expect(page.getByRole("navigation", { name: "Workflow views" }).getByRole("link", { name: /^All \d+$/ })).toHaveText("All 4");
    await page.getByRole("checkbox", { name: "Include subfolders" }).uncheck();
    await expect(page).toHaveURL(/\?folder=\d+&sub=0$/);
    await expect(workflowNames(page)).toHaveText(["Speed to lead"]);
    await expect(page.getByRole("navigation", { name: "Workflow views" }).getByRole("link", { name: /^All \d+$/ })).toHaveText("All 1");
    await page.getByRole("checkbox", { name: "Include subfolders" }).check();
    // the search works inside the folder, and says so
    await page.getByLabel("Search workflows").fill("not by");
    await expect(page.getByLabel("Search workflows")).toHaveAttribute("placeholder", "Search in Leads");
    await expect(workflowNames(page)).toHaveText(["Not by hand"]);
    await expect(page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Not by hand/ }) }).getByRole("rowheader")).toContainText("In Website form");

    // the tree by keys: Home, End, ↑ ↓, ← to the parent
    await treeItem(page, "Leads").focus();
    await page.keyboard.press("ArrowDown");
    await expect(treeItem(page, "Facebook")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(treeItem(page, "Leads")).toBeFocused();
    await page.keyboard.press("ArrowLeft"); // Leads closes
    await expect(treeItem(page, "Leads")).toHaveAttribute("aria-expanded", "false");
    await expect(treeItem(page, "Facebook")).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(treeItem(page, "Facebook")).toBeVisible();
    await page.keyboard.press("Home");
    await expect(treeItem(page, "All workflows")).toBeFocused();
    await page.keyboard.press("End");
    await expect(treeItem(page, "Website form")).toBeFocused();
    // C62: the chevron that opens and closes a folder is a 24 px target (WCAG 2.5.8); pressing it closes the folder and stays here
    const chevron = treeItem(page, "Leads").locator("span").first();
    const box = await chevron.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(24);
    const here = page.url();
    await chevron.click();
    await expect(treeItem(page, "Leads")).toHaveAttribute("aria-expanded", "false");
    await expect(page).toHaveURL(here);
    await chevron.click();
    await expect(treeItem(page, "Facebook")).toBeVisible();
    await axe(page);
  });

  // Task 97: deleting a folder that holds things moves them up one level (never deletes a workflow); a new workflow made from inside a
  // folder lands in it; on a phone a "Folder" select stands in for the tree; staff see the folders and move workflows, but manage no folder.
  test("a folder with contents deletes by moving them up; the start page saves into a folder; the phone select; staff", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await treeItem(page, "Leads").click();
    await expect(page.getByRole("heading", { name: "Leads", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Folder actions for Leads" }).click();
    await page.getByRole("menuitem", { name: "Delete folder" }).click();
    const question = page.getByRole("dialog", { name: "Delete the folder Leads?" });
    // what goes where, said apart (fix round 1, I1): its own workflow, then its subfolders with the workflows in them
    await expect(question.locator("p")).toHaveText([
      "Its 1 workflow goes to Not in a folder.",
      "Facebook and Website form (with the 3 workflows in them) move to the top of the folder list.",
      "No workflow is deleted.",
    ]);
    await question.getByRole("button", { name: "Move them up and delete the folder" }).click();
    await said(page, "Deleted the folder Leads. Its 1 workflow went to Not in a folder. Facebook and Website form moved to the top of the folder list."); // C69
    await expect(page.getByRole("heading", { name: "All workflows", level: 2 })).toBeVisible();
    await expect(treeItem(page, "Leads")).toHaveCount(0);
    await expect(treeItem(page, "Facebook")).toHaveAttribute("aria-level", "1");
    await expect(treeItem(page, "Website form")).toHaveAttribute("aria-level", "1");
    await expect(workflowNames(page).filter({ hasText: "Speed to lead" })).toHaveCount(1); // out of any folder now, not deleted

    // from inside a folder, New workflow saves into it ("Save it in" says so and can change it)
    await treeItem(page, "Website form").click();
    await expect(page.getByRole("heading", { name: "Website form", level: 2 })).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "New workflow" }).first().click();
    await expect(page).toHaveURL(/\/workflows\/new\?folder=\d+$/);
    await hydrated(page);
    await expect(page.getByLabel("Save it in")).toHaveValue(/^\d+$/);
    await expect(page.getByLabel("Save it in").locator("option:checked")).toHaveText("Website form");
    // C142 (f), as C66: an arrow key only chooses; Enter changes the address, once
    const saveIn = page.getByLabel("Save it in");
    const websiteUrl = page.url();
    await saveIn.focus();
    await page.keyboard.press("ArrowUp");
    await expect(saveIn.locator("option:checked")).toHaveText("Facebook");
    await page.waitForTimeout(600); // what a navigation would take to show in the address
    await expect(page).toHaveURL(websiteUrl);
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(websiteUrl);
    await expect(saveIn.locator("option:checked")).toHaveText("Facebook");
    await saveIn.selectOption({ label: "Website form" }); // a pick goes at once
    await expect(page).toHaveURL(websiteUrl);
    await page.getByRole("button", { name: "You start it" }).click();
    await expect(page).toHaveURL(/\/workflows\/\d+\?start=1$/);
    await hydrated(page);
    await open(page, `/clients/${clientId}/workflows`);
    await treeItem(page, "Website form").click();
    await expect(page.getByRole("heading", { name: "Website form", level: 2 })).toBeVisible();
    await expect(workflowNames(page)).toHaveText(["Daily summary", "Not by hand", "Started by hand"]);

    // a phone: no tree, a Folder select at the top, the folder's menu beside it
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(folderTree(page)).toBeHidden();
    const select = page.getByLabel("Folder", { exact: true });
    await expect(select.locator("option:checked")).toHaveText("Website form (3)");
    await select.selectOption({ label: "Facebook (1)" });
    await expect(page.getByRole("heading", { name: "Facebook", level: 2 })).toBeVisible();
    await expect(workflowNames(page)).toHaveText(["Review ask"]);
    // C66: an arrow key only chooses (Windows Chrome sends a change on each press, which loaded a folder and added a history entry each
    // time); Enter goes there, once
    const facebookUrl = page.url();
    await select.focus();
    await page.keyboard.press("ArrowDown");
    await expect(select.locator("option:checked")).toHaveText("Website form (3)");
    await page.waitForTimeout(600); // what a navigation would take to show in the address
    await expect(page).toHaveURL(facebookUrl);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Website form", level: 2 })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Facebook", level: 2 })).toBeVisible();
    await expect(select.locator("option:checked")).toHaveText("Facebook (1)");
    await expect(page.getByRole("button", { name: "Folder actions for Facebook" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);

    // staff: the folders and Move to…, no folder of their own to make, rename or delete
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/workflows`);
    await expect(treeItem(page, "Facebook")).toBeVisible();
    await expect(folderTree(page).locator("..").getByRole("button", { name: "New folder" })).toHaveCount(0);
    await treeItem(page, "Facebook").click();
    await expect(page.getByRole("button", { name: /^Folder actions/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions for Review ask" }).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    const move = page.getByRole("dialog", { name: "Move Review ask to…" });
    await expect(move.getByRole("button", { name: "New folder here" })).toHaveCount(0);
    await move.getByRole("radio", { name: "Not in a folder" }).check();
    await move.getByRole("button", { name: "Move here" }).click();
    await said(page, "Took “Review ask” out of its folder.");
    await expect(page.getByText("Nothing in Facebook yet.", { exact: true })).toBeVisible();
  });

  // Task 78 (EN78): only an Off workflow can be deleted, with one confirmation that says who is still in it; it waits under Deleted for 90 days
  // and comes back with one click, Off, with its version and its history (the runs the delete ended say why).
  test("an owner deletes an off workflow and restores it from Deleted", async ({ page }) => {
    const promoId = await seedPublishedWorkflow(clientId, "Old promo");
    await seedFailedRuns(clientId, promoId, 1);
    await seedLiveRun(promoId, await addContact(clientId, "Promo", "Waiting"));
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);

    // a workflow that is on cannot be deleted from its menu
    await page.getByRole("button", { name: "Actions for Review ask" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText(["Run log", "Duplicate", "Move to…"]); // it is on: no Delete
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Actions for Review ask" })).toBeFocused();

    // C104: a switch off that does not get through says so, and focus stays on the switch
    const reviewSwitch = page.getByRole("switch", { name: "Review ask is on" });
    await page.route("**/*", offline);
    await reviewSwitch.click();
    await expect(page.getByText(`“Review ask” is still on: ${UNREACHABLE}`, { exact: true })).toBeVisible();
    await expect(reviewSwitch).toBeFocused();
    await page.unroute("**/*", offline);

    // a delete that does not get through is said in words, and focus is back on the row's menu button (carry 12)
    const actions = page.getByRole("button", { name: "Actions for Old promo" });
    const dialog = page.getByRole("dialog", { name: "Delete Old promo?" });
    await page.route("**/*", offline);
    await actions.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(dialog).toContainText("You can restore it for 90 days. 2 contacts still in it will be removed.");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText(`“Old promo” was not deleted: ${UNREACHABLE}`, { exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(actions).toBeFocused();
    await page.unroute("**/*", offline);

    // then it goes, and focus moves to the sentence that says so (the row is gone)
    await actions.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText("Deleted “Old promo”. You can restore it from Deleted for 90 days.", { exact: true })).toBeFocused();
    await expect(workflowNames(page).filter({ hasText: "Old promo" })).toHaveCount(0);

    await page.getByRole("navigation", { name: "Workflow views" }).getByRole("link", { name: /^Deleted/ }).click();
    await expect(page).toHaveURL(/\?status=deleted$/);
    const row = page.getByRole("table", { name: "Deleted workflows" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Old promo" }) });
    await expect(row.getByRole("cell").first()).toHaveText(/^Deleted [A-Z][a-z]{2} \d{1,2} · removed for good [A-Z][a-z]{2} \d{1,2}$/);
    await axe(page);
    // a restore that does not get through keeps focus on Restore and says why
    const restore = row.getByRole("button", { name: "Restore Old promo" });
    await page.route("**/*", offline);
    await restore.click();
    await expect(page.getByText(`“Old promo” was not restored: ${UNREACHABLE}`, { exact: true })).toBeVisible();
    await expect(restore).toBeFocused();
    await page.unroute("**/*", offline);
    await restore.click(); // one click
    await expect(page.getByText("Restored “Old promo”. It is off.", { exact: true })).toBeFocused();
    await expect(row).toHaveCount(0);

    await page.getByRole("navigation", { name: "Workflow views" }).getByRole("link", { name: /^All \d+$/ }).click();
    const back = workflowsTable(page).getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Old promo/ }) });
    await expect(back.getByRole("switch", { name: "Old promo is off" })).not.toBeChecked();
    await expect(back.getByRole("cell").nth(1)).toHaveText("OffVersion 1");
    // its history: the two runs the delete ended say why
    await open(page, `/clients/${clientId}/workflows/${promoId}/runs`);
    await expect(page.getByRole("cell", { name: "Ended: the workflow was deleted" })).toHaveCount(2);
  });

  // ---- the start page (engine Task 80's gallery, Task 95c)

  // Any member starts a workflow from a ready-made one for the client's industry, by goal, or builds their own from what starts it. A
  // ready-made one lands Off, as a draft, and opens with "Added as a draft". One the client has says Added · On or Off; one in Deleted says so and
  // offers a copy.
  let galleryId = 0;
  const startPage = (page: Page, id: number) => open(page, `/clients/${id}/workflows/new`);
  const goalCard = (page: Page, title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: title, exact: true }) });
  // words, never codes; a value in quotes is the template's own text (a tag such as "web_lead", an email's subject), shown as written
  const codeFree = (text: string) => expect(text.replace(/"[^"]*"/g, '""')).not.toMatch(/\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b|\{\{/);
  const SPEED = "Answer every new lead right away";

  test("a client with no workflows adds Speed to lead from the start page and it opens as a draft", async ({ page }) => {
    await deleteClientsNamed(GALLERY_CLIENT);
    galleryId = await createClientAsAdmin(GALLERY_CLIENT);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${galleryId}/workflows`);
    await expect(page.getByText("Nothing runs on its own yet. Pick what should.")).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "New workflow" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${galleryId}/workflows/new$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("What should happen on its own?");
    await expect(page).toHaveTitle(/^New workflow/);
    await hydrated(page);
    // a client on no pack: every pack's templates are its own; the goal cards first, then "Or build your own"
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([`Ready-made for ${GALLERY_CLIENT}`, "Or build your own"]);
    const goals = page.getByRole("group", { name: "Show by goal" });
    await expect(goals.getByRole("button")).toHaveText(["All", "Win new leads", "Keep appointments", "Get paid", "Get reviews", "Keep the team on track"]);
    await goals.getByRole("button", { name: "Win new leads" }).click();
    await expect(goals.getByRole("button", { name: "Win new leads" })).toHaveAttribute("aria-pressed", "true");
    // Task 100c: the packs' new win-backs, nurture, referral asks, the storm check-in and the law intake's conflict notice win leads too;
    // Task R6b-2: so does the shared "Win-back, 2 emails" (the prospecting sequence is the agency's own client's only)
    await expect(page.getByRole("region", { name: `Ready-made for ${GALLERY_CLIENT}` }).getByRole("heading", { level: 3 })).toHaveText([
      "Never lose a missed call", SPEED, "Win back past customers who agreed to email", "Stay in touch with leads who are not ready", "Ask happy customers for referrals", "Win back lost estimates",
      "Tell new inquiries about the conflict check", "Win back lapsed members", "Check in after a storm",
    ]);
    const speed = goalCard(page, SPEED);
    // the "When …" part first, in bold; the template's name and size under it
    await expect(speed.locator("b")).toHaveText("When a new lead arrives");
    await expect(speed.getByText("Speed to lead · 28 steps", { exact: true })).toBeVisible();
    // what it needs before it can work for this client: no email sender, no webhook, no location phone, no pipeline for its deal
    await expect(speed.getByText("6 to set up", { exact: true })).toBeVisible();
    const steps = speed.getByRole("list", { name: `Steps of ${SPEED}` });
    await expect(steps).toBeHidden();
    await speed.getByRole("button", { name: `Preview: ${SPEED}` }).click();
    await expect(speed.getByRole("button", { name: `Preview: ${SPEED}` })).toHaveAttribute("aria-expanded", "true");
    await expect(steps.getByRole("listitem")).toHaveText([
      'Create the deal "[Contact first name] web lead"',
      'Add the tag "web_lead"',
      "Tell the assigned person with an email and an alert in the app",
      /^Create the task "Call \[Contact first name\] about their r.*", due now$/,
      'Send the email "[Business name] got your request"',
      /^Send the text "Hi \[Contact first name\], this is/,
      /^Wait up to 30 minutes for a reply/,
      /^Wait up to 90 minutes for a reply/,
      /^Wait up to 22 hours for a reply/,
      /^Wait up to 2 days for a reply/,
      /^Wait up to 4 days for a reply/,
    ]);
    await expect(speed.getByRole("list", { name: "To set up for this business" }).getByRole("listitem")).toHaveText([
      "Choose an email sender in the sending settings",
      "Set up texting for this client (email goes until then)",
      "Texts go by email until the texting registration is approved",
      "Add a webhook for this client first",
      "Add the business phone in Settings → Locations",
      "Add a pipeline in Settings → Pipelines",
    ]);

    // a use that does not get through is said on the card, and focus stays on its button
    const use = speed.getByRole("button", { name: `Use this: ${SPEED}` });
    await page.route("**/*", offline);
    await use.click();
    await expect(speed.getByText(`${SPEED} was not added: ${UNREACHABLE}`, { exact: true })).toBeVisible();
    await expect(use).toBeFocused();
    await page.unroute("**/*", offline);
    // one click adds it and opens it, as a draft
    await use.click();
    await expect(page).toHaveURL(new RegExp(`/clients/${galleryId}/workflows/\\d+\\?added=1$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Speed to lead");
    await expect(page.getByText("Added as a draft.", { exact: true })).toBeVisible();

    // the list: a draft never published, with no switch to press, and what it needs behind its setup chip
    await backToList(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Speed to lead/ }) });
    await expect(row.getByRole("switch", { name: "Speed to lead is off" })).toBeDisabled();
    await expect(row.getByRole("cell").nth(1)).toHaveText("DraftNot published");
    await row.getByRole("button", { name: "5 to set up for Speed to lead" }).click();
    await expect(page.getByRole("list", { name: "What Speed to lead still needs" }).getByRole("listitem")).toHaveText([
      "Choose an email sender in the sending settings",
      "Set up texting for this client (email goes until then)",
      "Texts go by email until the texting registration is approved",
      "Add a webhook for this client first",
      "Add the business phone in Settings → Locations",
    ]);
  });

  // Task 95d: "Build your own" asks what starts it, by search over the words people use; the workflow starts from that trigger, named after it
  test("build your own: choosing A new lead arrives creates a workflow that starts on a new lead", async ({ page }) => {
    await loginWithMfa(page, staff); // any member who reaches the client
    await startPage(page, clientId);
    const build = page.getByRole("region", { name: "Or build your own" });
    await build.getByLabel("Search what starts it").fill("form");
    await expect(build.getByRole("button")).toHaveText([/^A new lead arrives/]);
    await build.getByLabel("Search what starts it").fill("zzz");
    await expect(build.getByText("Nothing starts a workflow that way. Try another word.")).toBeVisible();
    await build.getByLabel("Search what starts it").fill("");
    await build.getByRole("button", { name: "A new lead arrives" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/workflows/\\d+\\?start=1$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("When a new lead arrives");
    await hydrated(page);
    await expect(card(page, "Trigger 1: New lead")).toHaveAccessibleDescription("A new lead arrives For everyone");
    await expect(page.getByRole("button", { name: /^Trigger/ })).toHaveCount(1);

    // Task 95i (acceptance 2): the step picker is open after the trigger, focus in its search, Send a text highlighted
    const picker = page.getByRole("complementary", { name: "Add a step" });
    const search = picker.getByRole("combobox", { name: "Search steps to add" });
    await expect(search).toBeFocused();
    await expect(picker.getByRole("option", { name: "Send a text", exact: true })).toHaveAttribute("aria-selected", "true");
    // acceptance 4: it searches names, sentences and the words people use
    await search.fill("sms");
    await expect(picker.getByRole("option", { name: "Send a text", exact: true })).toBeVisible();
    await search.fill("label");
    await expect(picker.getByRole("option")).toHaveText([/^Add a tag/, /^Remove a tag/]);
    await search.fill("");
    // a step whose connection is missing says what to set up, and can still be added
    await expect(picker.getByRole("option", { name: "Send a text", exact: true })).toHaveAccessibleDescription(/Set up texting first\. You can still add it to the draft\.$/);
    await axe(page);
    // Escape closes it and focus is back on the "+"
    await search.press("Escape");
    await expect(picker).toHaveCount(0);
    const plus = page.getByRole("button", { name: "Add a step at the start", exact: true });
    await expect(plus).toBeFocused();
    // ↓ and Enter add by keyboard alone; the new card takes focus
    await plus.press("Enter");
    await search.press("ArrowDown");
    await expect(picker.getByRole("option", { name: "Send an email", exact: true })).toHaveAttribute("aria-selected", "true");
    await search.press("ArrowUp");
    await search.press("Enter");
    await expect(card(page, "Step 1: Send a text")).toBeFocused();
  });

  test("a ready-made workflow the client already has says Added · Off and opens it", async ({ page }) => {
    // staff reach the start page too, and see what the HVAC pack installed
    await loginWithMfa(page, staff);
    await startPage(page, clientId);
    const speed = goalCard(page, SPEED);
    await expect(speed.getByText("Added · Off", { exact: true })).toBeVisible(); // the pack installs its workflows off
    await expect(speed.getByRole("button", { name: /^Use this/ })).toHaveCount(0);
    await expect(speed.getByRole("link", { name: `Open it: ${SPEED}` })).toHaveAttribute("href", new RegExp(`^/clients/${clientId}/workflows/\\d+$`));
    // other industries' templates are open to every client (EN82 keeps funding's and credit repair's to their own): staff add one in one click
    await page.getByText(/^From other industries \(\d+\)$/).click();
    const sales = goalCard(page, "Give every sales stage its checklist");
    await sales.getByRole("button", { name: "Use this: Give every sales stage its checklist" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sales stage checklists");
    await expect(page.getByText("Added as a draft.", { exact: true })).toBeVisible();
  });

  test("a ready-made workflow the client has in Deleted says so, links there and adds a copy", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${galleryId}/workflows`);
    await page.getByRole("button", { name: "Actions for Speed to lead" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("dialog", { name: "Delete Speed to lead?" }).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText("Deleted “Speed to lead”. You can restore it from Deleted for 90 days.", { exact: true })).toBeFocused();

    await startPage(page, galleryId);
    const speed = goalCard(page, SPEED);
    await expect(speed.getByText("In Deleted", { exact: true })).toBeVisible();
    await expect(speed.getByRole("link", { name: `See it in Deleted: ${SPEED}` })).toHaveAttribute("href", `/clients/${galleryId}/workflows?status=deleted`);
    await expect(speed.getByRole("button", { name: /^Use this/ })).toHaveCount(0);
    await speed.getByRole("button", { name: `Add a copy: ${SPEED}` }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Speed to lead (copy)");
  });

  // Acceptance 3 (95-2 review m6): the mockup's example built by keyboard alone (focus moves by keys; no pointer click): Send a text with a
  // value put in by Personalize, then Wait up to 1 day for a reply, then in "No reply after 1 day" Send an email and Create a task. Each
  // card is "Step n: …", the lanes are labelled groups and focus lands on each added card. Then acceptance 9 (a test drawn on the flow,
  // nothing sent, a Test entry in the run log) and acceptance 7 (Publish and switch on → "On, version 1").
  test("the mockup's example is built by keyboard, tested on the flow, and published with the switch on", async ({ page }) => {
    test.setTimeout(120_000);
    const marcus = await addContact(clientId, "Marcus", "Lindqvist", "marcus@example.test");
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "New lead follow-up");
    const keys = async (...pressed: string[]) => {
      for (const key of pressed) await page.keyboard.press(key);
    };
    // Tab until `target` has focus (a guard against an endless loop)
    const tabTo = async (target: ReturnType<Page["getByRole"]>, back = false) => {
      for (let i = 0; i < 40 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(back ? "Shift+Tab" : "Tab");
      await expect(target).toBeFocused();
    };
    const plus = (name: string) => page.getByRole("button", { name, exact: true });
    const search = page.getByRole("combobox", { name: "Search steps to add" });

    // 1. Send a text: the picker is open on the first "+"; Shift+Tab back to it from the name, Enter, type, Enter
    await tabTo(plus("Add a step at the start"), true);
    await keys("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.type("text");
    await keys("Enter");
    const text = card(page, "Step 1: Send a text");
    await expect(text).toBeFocused();
    await keys("Enter"); // the card opens its fields; focus goes to the panel's heading
    const textPanel = page.getByRole("complementary", { name: "Step 1: Send a text" });
    const message = textPanel.getByRole("textbox", { name: "Message", exact: true });
    await tabTo(message);
    await page.keyboard.type("Hi ");
    await tabTo(textPanel.getByRole("button", { name: /^Personalize.*Message$/ }));
    await keys("Enter");
    const first = page.getByRole("menuitem", { name: "Contact first name" });
    for (let i = 0; i < 20 && !(await first.evaluate((el) => el === document.activeElement).catch(() => false)); i++) await keys("ArrowDown");
    await keys("Enter");
    await expect(message).toBeFocused();
    await page.keyboard.type(", thanks for reaching out to us.");
    await expect(message).toHaveAttribute("data-value", "Hi {{contact.first_name}}, thanks for reaching out to us.");
    await expect(message.locator(".value-chip")).toHaveText("First name");
    await tabTo(textPanel.getByRole("radio", { name: /^About something they asked for/ }));
    await keys("Space");
    await expect(textPanel.getByRole("radio", { name: /^About something they asked for/ })).toBeChecked();

    // 2. Wait up to 1 day for a reply
    await tabTo(plus("Add a step after Send a text"), true);
    await keys("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.type("wait");
    await expect(search).toHaveValue("wait");
    await keys("Enter");
    const wait = card(page, "Step 2: Wait");
    await expect(wait).toBeFocused();
    await keys("Enter");
    const waitPanel = page.getByRole("complementary", { name: "Step 2: Wait" });
    await waitPanel.getByLabel("Wait", { exact: true }).focus();
    await waitPanel.getByLabel("Wait", { exact: true }).selectOption("event");
    await waitPanel.getByLabel("Until", { exact: true }).selectOption("message.replied");
    await waitPanel.getByLabel("Stop waiting after").fill("1");
    await waitPanel.getByLabel("Unit", { exact: true }).selectOption("days");
    const noReply = page.getByRole("group", { name: "No reply after 1 day, 0 steps" });
    await expect(noReply).toBeVisible();
    await expect(page.getByRole("group", { name: "They replied, goes on to the next step" })).toBeVisible();

    // 3. In "No reply after 1 day": Send an email, then Create a task
    await tabTo(plus("Add a step in No reply after 1 day"), true);
    await keys("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.type("email");
    await expect(search).toHaveValue("email");
    await keys("Enter");
    const mail = card(page, "Step 3: Send an email");
    await expect(mail).toBeFocused();
    await keys("Enter");
    const mailPanel = page.getByRole("complementary", { name: "Step 3: Send an email" });
    await tabTo(mailPanel.getByLabel("Subject"));
    await page.keyboard.type("Still need help?");
    await tabTo(mailPanel.getByRole("textbox", { name: "Message", exact: true }));
    await page.keyboard.type("Still need help with your heating? Reply here.");
    await tabTo(mailPanel.getByRole("radio", { name: /^About something they asked for/ }));
    await keys("Space");
    await expect(mailPanel.getByRole("radio", { name: /^About something they asked for/ })).toBeChecked();
    await tabTo(plus("Add a step after Send an email in No reply after 1 day"), true);
    await keys("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.type("task");
    await expect(search).toHaveValue("task");
    await keys("Enter");
    const task = card(page, "Step 4: Create a task");
    await expect(task).toBeFocused();
    await keys("Enter");
    const taskPanel = page.getByRole("complementary", { name: "Step 4: Create a task" });
    await tabTo(taskPanel.getByLabel("Task", { exact: true }));
    await page.keyboard.type("Call {{contact.first_name}}: no reply after a day");
    await expect(page.getByRole("group", { name: "No reply after 1 day, 2 steps" })).toBeVisible();
    await saved(page);
    expect(await cardNames(page)).toEqual(["Trigger 1: Started from a contact", "Step 1: Send a text", "Step 2: Wait", "Step 3: Send an email", "Step 4: Create a task"]);
    // the task's title shows whole on its card (95-2 review m8), its value as a chip
    await expect(task).toContainText("Call First name: no reply after a day");

    // acceptance 9: a test with a contact is drawn on the flow; nothing is sent; the test is in the run log, marked Test
    await tabTo(page.getByRole("button", { name: "Test with a contact" }), true);
    await keys("Enter");
    const testPanel = page.getByRole("complementary", { name: "Test with a contact" });
    await testPanel.getByLabel("Contact", { exact: true }).fill("Marcus");
    await keys("Enter");
    await expect(testPanel.getByRole("radio", { name: /^Marcus Lindqvist/ })).toBeChecked();
    await tabTo(testPanel.getByRole("button", { name: "Run test" }));
    await keys("Enter");
    await expect(testPanel.getByText("Nothing was sent or changed.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Test result" })).toContainText("Test with Marcus Lindqvist.");
    await expect(text).toHaveAccessibleDescription(/Would (send: Hi Marcus, thanks for reaching out to us\.|fail: |not send: )/);
    await expect(wait).toHaveAccessibleDescription(/Would wait for a reply until /);
    await expect(page.getByRole("group", { name: "No reply after 1 day, 2 steps" })).toContainText("Takes the No reply after 1 day lane");
    await expect(page.getByRole("group", { name: "They replied, goes on to the next step" })).not.toContainText("Takes the");
    await axe(page);
    const runLink = page.getByRole("region", { name: "Test result" }).getByRole("link", { name: "Open in run log" });
    await expect(runLink).toHaveAttribute("href", new RegExp(`^/clients/${clientId}/workflows/\\d+/runs\\?run=\\d+#timeline$`));
    const runHref = (await runLink.getAttribute("href"))!;
    expect(page.url()).not.toContain("Marcus");
    // a step the test found would fail is drawn in the warning tone (95-3 review m10)
    await expect(page.locator(".flow-test[data-warn]").first()).toBeVisible();
    // Clear the test goes with the strip: focus goes to Test with a contact (m3)
    await page.getByRole("button", { name: "Clear the test" }).click();
    await expect(page.getByRole("region", { name: "Test result" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Test with a contact" })).toBeFocused();

    // acceptance 7: the publish dialog lists what is still to set up and switches it on with the publish
    await tabTo(page.getByRole("button", { name: "Publish", exact: true })); // from Test with a contact, the next button
    await keys("Enter");
    const dialog = page.getByRole("dialog", { name: "Publish version 1?" });
    await expect(dialog.getByRole("list", { name: "Still to set up" }).getByRole("listitem").first()).toBeVisible();
    await expect(dialog).toContainText("Switched on, it will send real messages to customers who match."); // 95-3 review m2
    await axe(page);
    await tabTo(dialog.getByRole("button", { name: "Publish and switch on" }));
    await keys("Enter");
    await expect(page.getByText("Published version 1 and switched it on")).toBeVisible();
    await expect(page.getByText("On, version 1", { exact: true })).toBeVisible();
    await expect(page.getByRole("switch", { name: "New lead follow-up is on" })).toBeChecked();

    // the run log has the test, marked Test, and nothing was sent to Marcus
    await page.goto(runHref);
    await hydrated(page);
    const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /Marcus Lindqvist/ }) });
    await expect(row.getByRole("rowheader")).toHaveText("Marcus LindqvistTest");
    await expect(page.getByRole("region", { name: /^Timeline: Marcus Lindqvist/ })).toBeVisible();
    await open(page, `/clients/${clientId}/contacts/${marcus}`);
    await expect(page.getByRole("region", { name: "Automations" })).toContainText("Not in any workflow yet.");
    // switched off again, so the engine's tick at the end of this file has nothing of it to run
    await open(page, `/clients/${clientId}/workflows`);
    await page.getByRole("switch", { name: "New lead follow-up is on" }).click();
    await expect(page.getByRole("switch", { name: "New lead follow-up is off" })).not.toBeChecked();
  });

  // 95-2 review m6: the builder's tabs follow the browser's back and forward buttons (?tab=)
  test("back and forward move between the builder's tabs", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    await builderTab(page, "Settings");
    await expect(page).toHaveURL(/\?tab=settings$/);
    await expect(page.getByLabel("Who it runs for")).toBeVisible();
    await builderTab(page, "Versions");
    await expect(page).toHaveURL(/\?tab=versions$/);
    await expect(page.getByRole("heading", { name: "Versions", level: 2 })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\?tab=settings$/);
    await expect(page.getByLabel("Who it runs for")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/workflows/${workflowId}$`));
    await expect(page.getByRole("list", { name: "Steps", exact: true })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\?tab=settings$/);
    await expect(page.getByLabel("Who it runs for")).toBeVisible();
  });

  // 95-3 review m8: a blank draft still named "Started by hand" takes the name of what is chosen to start it
  test("a blank draft is renamed after what is chosen to start it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/new`);
    await page.getByRole("button", { name: "You start it" }).click();
    await expect(page).toHaveURL(/\/workflows\/\d+\?start=1$/);
    await open(page, page.url().replace(/\?.*$/, "")); // opened again later: what starts it was never chosen in the builder
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Started by hand");
    await page.getByRole("button", { name: "Trigger 1: Choose what starts this workflow" }).click();
    await page.getByRole("listbox", { name: "What can start it" }).getByRole("option", { name: "A new lead arrives", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("When a new lead arrives");
    await expect(page.getByRole("complementary", { name: "Trigger 1: New lead" })).toBeVisible();
    await saved(page);
  });

  // 95-2 review m5, 95-3 review I2: a lane that ends the run says so; one that goes back says where and how often, then joins the line
  // again (the engine goes on after the last time, step.ts)
  test("a lane ending in End the workflow says Stop here; one ending in Go back says where, how often, and goes on", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows`);
    await newWorkflow(page, "Lane ends");
    await addStep(page, "first", "If / else");
    await page.getByRole("list", { name: "Steps of Path 1" }).getByRole("button", { name: /^Add a step/ }).click();
    await pickStep(page, "End the workflow");
    await page.getByRole("list", { name: "Steps of Everyone else" }).getByRole("button", { name: /^Add a step/ }).click();
    await pickStep(page, "Go back to an earlier step");
    await expect(page.getByRole("group", { name: "Path 1, 1 step" })).toContainText("Stop here");
    const everyone = page.getByRole("group", { name: "Everyone else, 1 step" });
    await expect(everyone).toContainText("Goes back to Step 1, up to 3 times, then goes on");
    await expect(everyone.locator(".flow-fill")).toHaveCount(1); // its line joins the flow below
    await expect(page.getByRole("group", { name: "Path 1, 1 step" }).locator(".flow-fill")).toHaveCount(0);
    await saved(page);
  });

  test("the start page works at 375 px and passes axe, and the old gallery address leads to it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 375, height: 812 });
    await startPage(page, galleryId);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    // every preview open
    for (const preview of await page.getByRole("button", { name: /^Preview: / }).all()) await preview.click();
    await expect(page.getByRole("list", { name: /^Steps of / })).toHaveCount(37); // Task R5d-4 the job-estimate packs' On the way text; Task 101 the estimate-opened call, the low-star alert and the late-cancel refill; a client on no pack: every pack's templates but the agency's billing one (95-3 review m7); Task 33 added the review reply; Task 35 the invoice reminders and the deposit; Task 36 the estimate follow-up; Task 37 the four subscription and failed-payment templates; Task 100 the yearly renewal notice, the reply alert and the nine section-5 templates; Task R6b-2 the shared win-back of 2 emails (the prospecting sequence is the agency's own client's only)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    codeFree(await page.locator("main").innerText());
    // the old address and anything after it land on the start page
    await open(page, `/clients/${galleryId}/workflows/templates?category=Nowhere&contact=31`);
    await expect(page).toHaveURL(new RegExp(`/clients/${galleryId}/workflows/new$`));
    expect(await page.locator("main").innerText()).not.toMatch(/Nowhere/);
    // the list on a phone: every row's status and setup without sideways scroll (Task 95 acceptance 10)
    await open(page, `/clients/${clientId}/workflows`);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
    for (const row of await workflowsTable(page).locator("tbody tr:not(.wf-group)").all()) {
      for (const cell of [".wf-status", ".wf-setup"]) {
        await expect(row.locator(cell)).toBeVisible();
        expect(await row.locator(cell).evaluate((el) => el.getBoundingClientRect().right <= 390)).toBe(true);
      }
    }
    await axe(page);
    // and the run log of a workflow still opens at its old address
    const first = await workflowsTable(page).locator("tbody th[scope=row] a").first().getAttribute("href");
    await open(page, `${first}/runs`);
    await expect(page.getByRole("navigation", { name: "Workflow" }).getByRole("link", { name: "Run log" })).toHaveAttribute("aria-current", "page");
  });

  // Task 22: appointments on the contact and deal pages. One contact with two deals, an appointment on each and one of its own.
  let appointments: { contactId: number; deals: [number, number] } | null = null;
  const seededAppointments = async () => (appointments ??= await seedAppointments(clientId));

  test("staff mark a no-show from the contact page", async ({ page }) => {
    const { contactId } = await seededAppointments();
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const section = page.getByRole("region", { name: "Appointments" });
    await expect(section.getByRole("list", { name: "Upcoming appointments" }).getByRole("listitem")).toHaveCount(3);
    // one click
    await section.getByRole("button", { name: /^Mark no-show: Tune-up visit/ }).click();
    await expect(section.getByText("Tune-up visit: marked no-show.")).toBeVisible();
    // the timeline shows it at once
    await expect(page.getByRole("region", { name: "Activity" })).toContainText('Appointment "Tune-up visit" marked no-show');
    // and the appointment says how it went, with nothing left to mark
    const visit = section.getByRole("listitem").filter({ hasText: "Tune-up visit" });
    await expect(visit).toContainText("No-show");
    await expect(visit.getByRole("button")).toHaveCount(0);
    await axe(page);
  });

  test("a deal page lists only that deal's appointments", async ({ page }) => {
    const { deals } = await seededAppointments();
    await loginWithMfa(page, owner);
    for (const [dealId, title] of [[deals[0], "Furnace repair visit"], [deals[1], "AC install visit"]] as const) {
      await open(page, `/clients/${clientId}/opportunities/${dealId}`);
      const items = page.getByRole("region", { name: "Appointments" }).getByRole("listitem");
      await expect(items).toHaveCount(1);
      await expect(items).toContainText(title);
    }
    await axe(page);
  });

  // Task 23: email replies land in the owner's inbox, so a person presses "Mark replied" beside the contact's automations; the engine's
  // next tick ends the follow-up (Speed to lead stops on a reply), so its nudge never goes. Last in this file: it runs a whole engine tick.
  test("Mark replied from the contact page ends the follow-up", async ({ page, request }) => {
    test.setTimeout(120_000);
    const contactId = await seedReplyWait(clientId);
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const automations = page.getByRole("region", { name: "Automations" });
    await expect(automations.getByRole("listitem").filter({ hasText: "Speed to lead" })).toContainText("Waiting");
    // one click
    await automations.getByRole("button", { name: "Mark replied" }).click();
    await expect(automations.getByRole("status")).toHaveText("Marked as replied. Their follow-ups stop within a minute.");
    const tick = await request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(tick.status()).toBe(200);
    await page.reload();
    await hydrated(page);
    const run = page.getByRole("region", { name: "Automations" }).getByRole("listitem").filter({ hasText: "Speed to lead" });
    await expect(run).toContainText("Ended: they replied");
    // nothing is left to mark: no open automation
    await expect(page.getByRole("region", { name: "Automations" }).getByRole("button", { name: "Mark replied" })).toHaveCount(0);
    await axe(page);
  });

  // Task 92-10b (C117): the pack's "the visit is still ahead" condition (Task 30 N2) shows Now as a choice, never an empty date box that a
  // fixed day would silently replace
  test("a date condition's now is a choice of its own, not an empty date", async ({ page }) => {
    const reminders = await workflowIdByKey(clientId, "appointment_reminders");
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${reminders}`);
    const panel = await openCard(page, "Step 1: If / else");
    const comparedWith = panel.getByRole("combobox", { name: /^Compared with, condition \d+$/ }).first();
    const dateBox = panel.getByLabel(/^Date for condition \d+$/);
    await expect(comparedWith).toHaveValue("now");
    await expect(panel.getByRole("option", { name: "Now, when this step runs" }).first()).toBeAttached();
    await expect(dateBox).toHaveCount(0);
    // fix round 1 (M2): changing the operator keeps "now" (and the draft puts the operator back, so the workflow is as it was)
    const compare = panel.locator(`[id="${(await comparedWith.getAttribute("id"))!.replace(/-when$/, "-op")}"]`); // the Compare of that same condition
    const first = await compare.inputValue();
    await compare.selectOption(first === "lte" ? "gte" : "lte");
    await expect(comparedWith).toHaveValue("now");
    await expect(dateBox).toHaveCount(0);
    // switching to a date shows a date box that is already filled; back to now, the box goes
    await comparedWith.selectOption("date");
    await expect(comparedWith).toHaveValue("date");
    await expect(dateBox).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await comparedWith.selectOption("now");
    await expect(comparedWith).toHaveValue("now");
    await expect(dateBox).toHaveCount(0);
    await compare.selectOption(first);
    await saved(page);
  });
});
