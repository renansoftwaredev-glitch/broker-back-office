import { expect, type Locator, test, type Page } from "@playwright/test";
import { loadAllPacks } from "../../src/lib/packs/load";
import { INTERNAL_PACK_LABEL, PACK_HELP, packSummary } from "../../src/lib/packs/describe";
import { axe, createClientInUi, type Credentials, hydrated, loginWithMfa, menuAction, script } from "./helpers";
import { deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

const memberEmail = "e2e-settings@example.com"; // this spec's own member, with its own TOTP factor
const staffEmail = "e2e-settings-staff@example.com"; // a staff member of the same agency, for what staff see on the packs pages
const clientName = `E2E Settings ${Date.now()}`;
const deal = "Furnace replacement";
let member: Credentials;
let staff: Credentials;
let clientUrl = ""; // /clients/<id>, set by the first test

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

const exact = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

// The disclosure with this summary, opened. Forms in the settings screens start closed; their summaries are unique on a page.
async function expand(page: Page, title: string): Promise<Locator> {
  const details = page.locator("details", { has: page.locator("summary", { hasText: exact(title) }) });
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator("summary").click();
  await expect(details).toHaveJSProperty("open", true);
  return details;
}

// The names of the h3 headings inside a list, in order: a field's label or a stage's name.
const names = (list: Locator) => list.getByRole("heading", { level: 3 }).allTextContents();
const swapped = (items: string[], index: number) => items.map((_, i, all) => all[i === index ? index + 1 : i === index + 1 ? index : i]);

test.describe.serial("client settings and packs", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    member = await signedUp(memberEmail);
    staff = await signedUp(staffEmail, { role: "staff" });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(memberEmail);
    await deleteUserByEmail(staffEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("a client with an HVAC pack, a contact and a deal to edit around", async ({ page }) => {
    await open(page, "/clients/new");
    clientUrl = (await createClientInUi(page, clientName)).replace(/\/contacts$/, "");

    await open(page, `${clientUrl}/contacts/new`);
    await page.getByLabel("First name").fill("Pat");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: "Pat" })).toBeVisible();
    await hydrated(page);
    await page.getByText("New deal", { exact: true }).click();
    await page.getByLabel("Deal name").fill(deal);
    await page.getByLabel("Pipeline and stage").selectOption({ label: "New Lead" });
    await page.getByRole("button", { name: "Add deal" }).click();
    await expect(page.getByRole("link", { name: deal })).toBeVisible();
  });

  test("adds a dropdown field that the contact edit form then offers, and a field's key and type cannot be changed", async ({ page }) => {
    await open(page, `${clientUrl}/contacts`);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/); // the Settings home (Task 96f)
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("main").getByRole("link", { name: /^Locations/ }).click();
    await expect(page).toHaveURL(/\/settings\/locations$/);
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Locations", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Fields", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/fields$/);
    await hydrated(page);

    // fields are grouped by the object they belong to
    for (const object of ["Contact", "Company", "Opportunity"]) await expect(page.getByRole("region", { name: `${object} fields` })).toBeVisible();
    const contactFields = page.getByRole("list", { name: "Contact fields" });
    // Task 98-4e: the type shows; the key waits behind Details
    const brand = contactFields.getByRole("listitem").filter({ hasText: "Equipment brand" });
    await expect(brand).toContainText("Dropdown");
    await expect(brand.getByText("Key equipment_brand")).toBeHidden();
    await brand.getByText("Details", { exact: true }).click();
    await expect(brand.getByText("Key equipment_brand")).toBeVisible();
    await expect(page.getByRole("list", { name: "Opportunity fields" }).getByRole("listitem").filter({ hasText: "Emergency call" })).toBeVisible();

    // a dropdown needs options
    const add = await expand(page, "Add contact field");
    await add.getByLabel("Label (required)").fill("Preferred contact time");
    await add.getByLabel(/^Key/).fill("preferred_time");
    await add.getByLabel("Type", { exact: true }).selectOption("dropdown");
    await add.getByRole("button", { name: "Add field" }).click();
    await expect(add.getByText("Add at least one option")).toBeVisible();
    await add.getByLabel(/^Options/).fill("Morning\nEvening");
    await add.getByRole("button", { name: "Add field" }).click();
    const row = contactFields.getByRole("listitem").filter({ hasText: "Preferred contact time" });
    await expect(row).toContainText("Dropdown");
    await row.getByText("Details", { exact: true }).click();
    await expect(row.getByText("Key preferred_time")).toBeVisible();
    await expect(row.getByText("Options: Morning, Evening")).toBeVisible();
    await expect(add).toHaveJSProperty("open", false); // saved: the form closes

    // a key that exists is not silently turned into an edit of that field
    const again = await expand(page, "Add contact field");
    await again.getByLabel("Label (required)").fill("Other");
    await again.getByLabel(/^Key/).fill("preferred_time");
    await again.getByRole("button", { name: "Add field" }).click();
    await expect(again.getByText("A field with this key already exists")).toBeVisible();
    await again.locator("summary").click();

    // reorder with the buttons: the field moves up one place and the button keeps keyboard focus
    const before = await names(contactFields);
    expect(before.at(-1)).toBe("Preferred contact time");
    const up = page.getByRole("button", { name: "Move Preferred contact time up" });
    await up.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => names(contactFields)).toEqual(swapped(before, before.length - 2));
    await expect(up).toBeFocused();
    await page.reload(); // saved, not only drawn (the tab streams in after its loading state, Task 99: poll, not one read)
    await expect.poll(() => names(contactFields)).toEqual(swapped(before, before.length - 2));
    await hydrated(page);

    // key and type are shown, not offered as inputs
    const edit = await expand(page, "Edit Preferred contact time");
    await expect(edit.getByLabel("Type")).toHaveCount(0);
    await expect(edit.getByLabel(/^Key/)).toHaveCount(0);
    await expect(edit).toContainText("The key and type cannot be changed");
    await edit.getByLabel("Label (required)").fill("Best time to call");
    await edit.getByLabel(/^Options/).fill("Morning\nEvening\nAfternoon");
    await edit.getByLabel("Required", { exact: true }).check();
    await edit.getByRole("button", { name: "Save changes" }).click();
    const renamed = contactFields.getByRole("listitem").filter({ hasText: "Best time to call" });
    await expect(renamed).toContainText("Dropdown, required");
    await renamed.getByText("Details", { exact: true }).click();
    await expect(renamed.getByText("Key preferred_time")).toBeVisible(); // the key stays
    await expect(renamed.getByText("Options: Morning, Evening, Afternoon")).toBeVisible();

    // the contact edit form offers the new field with its options
    await open(page, `${clientUrl}/contacts`);
    await page.getByRole("link", { name: "Pat" }).click();
    await hydrated(page);
    await menuAction(page, "More actions for Pat", "Edit contact"); // Task 98-2b: in the header's ⋮
    const select = page.getByLabel("Best time to call (required)");
    await expect(select.locator("option")).toHaveText(["Not set", "Morning", "Evening", "Afternoon"]);
  });

  test("reorders a stage and the board follows; adds, renames and deletes a stage", async ({ page }) => {
    await open(page, `${clientUrl}/settings/pipelines`);
    const pipeline = page.getByRole("region", { name: "Service and install", exact: true });
    const stages = pipeline.getByRole("list", { name: "Stages of Service and install" });
    await expect(stages.getByRole("heading", { level: 3 }).first()).toBeVisible(); // the tab streams in after its loading state
    const before = await names(stages);
    expect(before.slice(0, 2)).toEqual(["New Lead", "Dispatched / Diagnostic Booked"]);
    await expect(stages.getByRole("listitem").filter({ hasText: "Sold" })).toContainText("Won stage"); // the kind is shown, not editable
    // Task 98-4e: no Up, Down or Delete in a stage's row; they wait in its menu
    await expect(stages.getByRole("button", { name: /^(Move|Delete|Up$|Down$)/ })).toHaveCount(0);

    // with the keyboard: the menu, then Move down; the stage moves one place and its menu button keeps focus
    const menu = pipeline.getByRole("button", { name: "More actions for stage New Lead" });
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem")).toHaveText(["Rename", "Move up", "Move down", "Delete stage"]);
    await expect(page.getByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true"); // first: it cannot go up
    await page.getByRole("menuitem", { name: "Move down" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => names(stages)).toEqual(swapped(before, 0));
    await expect(menu).toBeFocused();
    await expect(pipeline.getByRole("status")).toContainText("Moved New Lead down");
    await pipeline.getByRole("button", { name: "More actions for stage Dispatched / Diagnostic Booked" }).click();
    await expect(page.getByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true"); // first now
    await page.keyboard.press("Escape");

    // with a pointer: drag a stage by its row and drop it on the lower half of another; the new order is saved
    const row = (name: string) => stages.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) });
    await row("New Lead").dragTo(row("Diagnostic Complete"), { targetPosition: { x: 40, y: 30 } });
    await expect.poll(() => names(stages)).toEqual(["Dispatched / Diagnostic Booked", "Diagnostic Complete", "New Lead", ...before.slice(3)]);
    await expect(pipeline.getByRole("status")).toContainText("Moved New Lead to 3 of");
    await row("New Lead").dragTo(row("Dispatched / Diagnostic Booked"), { targetPosition: { x: 40, y: 2 } });
    await expect.poll(() => names(stages)).toEqual(["New Lead", "Dispatched / Diagnostic Booked", "Diagnostic Complete", ...before.slice(3)]);
    await menuAction(page, "More actions for stage New Lead", "Move down"); // back to the order the board check below reads
    await expect.poll(() => names(stages)).toEqual(swapped(before, 0));

    await open(page, `${clientUrl}/pipelines`);
    const columns = page.locator("section[aria-labelledby^='column-'] h2");
    await expect(columns.nth(0)).toHaveText("Dispatched / Diagnostic Booked");
    await expect(columns.nth(1)).toHaveText("New Lead");
    await expect(page.getByRole("region", { name: "New Lead", exact: true }).getByRole("listitem")).toContainText(deal);

    // add a stage (an open or lost one: the pipeline already has its won stage), rename it, delete it
    await open(page, `${clientUrl}/settings/pipelines`);
    const add = await expand(page, "Add stage to Service and install");
    await expect(add.getByLabel("Stage type").locator("option")).toHaveText(["Open", "Lost"]);
    await add.getByLabel("Name (required)").fill("Warranty check");
    await add.getByRole("button", { name: "Add stage" }).click();
    const added = stages.getByRole("listitem").filter({ hasText: "Warranty check" });
    await expect(added).toContainText("Open stage");
    await menuAction(page, "More actions for stage Warranty check", "Rename");
    const rename = page.getByRole("region", { name: "Rename Warranty check" });
    await expect(rename.getByLabel("Name (required)")).toBeFocused();
    await expect(rename.getByLabel("Stage type")).toHaveCount(0); // the kind is fixed once the stage exists
    await rename.getByLabel("Name (required)").fill("Warranty review");
    await rename.getByRole("button", { name: "Save name" }).click();
    await expect(stages.getByRole("listitem").filter({ hasText: "Warranty review" })).toContainText("Open stage");
    await expect(stages.getByRole("listitem").filter({ hasText: "Warranty check" })).toHaveCount(0);

    await expect(pipeline.getByRole("button", { name: "More actions for stage Warranty review" })).toBeFocused(); // the save gives focus back to the menu
    await menuAction(page, "More actions for stage Warranty review", "Delete stage");
    const dialog = page.getByRole("dialog", { name: "Delete stage Warranty review?" });
    await dialog.getByRole("button", { name: "Delete stage", exact: true }).click();
    await expect(stages.getByRole("listitem").filter({ hasText: "Warranty review" })).toHaveCount(0);
    await expect(pipeline.getByRole("heading", { level: 2, name: "Service and install" })).toBeFocused(); // the button is gone: focus goes to the pipeline
  });

  test("a stage that holds a deal cannot be deleted, and neither can the pipeline's only won stage", async ({ page }) => {
    await open(page, `${clientUrl}/settings/pipelines`);
    const pipeline = page.getByRole("region", { name: "Service and install", exact: true });

    await menuAction(page, "More actions for stage New Lead", "Delete stage");
    let dialog = page.getByRole("dialog", { name: "Delete stage New Lead?" });
    await dialog.getByRole("button", { name: "Delete stage", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Move the 1 deal out of this stage first.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(pipeline.getByRole("button", { name: "More actions for stage New Lead" })).toBeFocused(); // Cancel gives focus back to the menu
    await expect(pipeline.getByRole("list", { name: "Stages of Service and install" })).toContainText("New Lead");

    await pipeline.getByRole("button", { name: "More actions for stage Sold" }).click(); // Unsold estimates has a Sold stage too
    await page.getByRole("menuitem", { name: "Delete stage" }).click();
    dialog = page.getByRole("dialog", { name: "Delete stage Sold?" });
    await dialog.getByRole("button", { name: "Delete stage", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("only won stage");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  test("adds a pipeline and renames it", async ({ page }) => {
    await open(page, `${clientUrl}/settings/pipelines`);
    await page.getByRole("button", { name: "Add pipeline", expanded: false }).click(); // fix round 1 (N3): the page header's button
    const add = page.getByRole("region", { name: "Add pipeline" });
    await expect(add.getByLabel("Name (required)")).toBeFocused();
    await add.getByLabel("Name (required)").fill("Referral program");
    await add.getByRole("button", { name: "Add pipeline" }).click();
    const created = page.getByRole("region", { name: "Referral program", exact: true });
    await expect(created).toContainText("no stages yet");
    await menuAction(page, "More actions for pipeline Referral program", "Rename pipeline");
    const rename = page.getByRole("region", { name: "Rename pipeline Referral program" });
    await rename.getByLabel("Name (required)").fill("Referral rewards");
    await rename.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("region", { name: "Referral rewards", exact: true })).toBeVisible();
  });

  test("adds and removes a tag option, and says contacts keep their tags", async ({ page }) => {
    await open(page, `${clientUrl}/settings/tags`);
    const tags = page.getByRole("list", { name: "Tag options" });
    await expect(tags.getByRole("listitem").filter({ hasText: "maintenance_member" })).toBeVisible(); // from the pack
    await expect(page.getByText(/does not remove it from contacts/)).toBeVisible();
    const add = await expand(page, "Add tag");
    await add.getByLabel("Tag (required)").fill("vip");
    await add.getByRole("button", { name: "Add tag" }).click();
    await expect(tags.getByRole("listitem").filter({ hasText: /^vip/ })).toBeVisible();

    await open(page, `${clientUrl}/contacts/new`);
    await page.getByLabel("Tags", { exact: true }).click(); // the tag picker lists the client's tags (Task QF-2)
    await expect(page.getByRole("option", { name: "VIP", exact: true })).toBeVisible();

    await open(page, `${clientUrl}/settings/tags`);
    await page.getByRole("button", { name: "Remove tag vip" }).click();
    await expect(tags.getByRole("listitem").filter({ hasText: /^vip/ })).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText("Removed tag vip.");
    await page.reload();
    await expect(tags.getByRole("listitem").filter({ hasText: "maintenance_member" })).toBeVisible();
    await expect(tags.getByRole("listitem").filter({ hasText: /^vip/ })).toHaveCount(0);
  });

  test("adds and edits a location, with the phone checked", async ({ page }) => {
    await open(page, `${clientUrl}/settings/locations`);
    await expect(page.getByRole("heading", { level: 3, name: "Main office" })).toBeVisible();
    const add = await expand(page, "Add location");
    await add.getByLabel("Name (required)").fill("Second office");
    await add.getByLabel(/^Phone/).fill("not a phone");
    await add.getByLabel("Time zone").selectOption("America/Chicago");
    await add.getByRole("button", { name: "Add location" }).click();
    await expect(add.getByText("Phone not valid")).toBeVisible();
    await add.getByLabel(/^Phone/).fill("(212) 555-1234");
    await add.getByRole("button", { name: "Add location" }).click();
    const second = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Second office" }) });
    await expect(second).toContainText("(212) 555-1234");
    await expect(second).toContainText("America/Chicago");

    const edit = await expand(page, "Edit Second office");
    await edit.getByLabel(/^Address/).fill("5 Elm Street");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(second).toContainText("5 Elm Street");
    await expect(page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Main office" }) })).toContainText(
      "America/New_York", // no time zone of its own: the client's
    );
  });

  // Task 98-1: open every "Show N more" and the Trifecta-only row, so a check sees the whole page.
  const openAll = (page: Page) => page.locator("main details").evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));

  test("lists the packs and shows a pack's detail", async ({ page }) => {
    await page.goto("/clients");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Industry packs" }).click();
    await expect(page).toHaveURL(/\/packs$/);
    await expect(page.getByRole("heading", { level: 1, name: "Industry packs" })).toBeVisible(); // the menu's word (Task 98-1a)
    await expect(page.getByText(PACK_HELP.list)).toBeVisible();
    await hydrated(page);
    const card = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) });
    const hvac = card("HVAC");
    const hvacPack = loadAllPacks().find((p) => p.key === "hvac")!;
    // what it helps with, in the pack's own words, and its counts with the ready-made workflows first
    await expect(hvac).toContainText("Helps with");
    await expect(hvac).toContainText(hvacPack.roi!.estimates[0]!.need);
    for (const { text } of packSummary(hvacPack).slice(0, 3)) await expect(hvac).toContainText(text);
    await expect(hvac.getByRole("link", { name: "Use for a new client: HVAC" })).toHaveAttribute("href", "/clients/new?pack=hvac"); // an owner creates clients
    // the base setups are rows under General starting points
    const bases = page.getByRole("region", { name: "General starting points" });
    await expect(bases.getByRole("link", { name: "Job / estimate business", exact: true })).toBeVisible();
    await expect(bases.getByRole("link", { name: "Use Job / estimate business for a new client" })).toBeVisible();
    // Trifecta's own packs sit closed at the bottom; their rows read their real contents (estimates with why_basis "business" parse too)
    await openAll(page);
    for (const key of ["funding", "credit-repair"] as const) {
      const pack = loadAllPacks().find((p) => p.key === key)!;
      await expect(page.getByRole("listitem").filter({ has: page.getByRole("link", { name: pack.name, exact: true }) })).toContainText(
        `${Object.keys(pack.workflows ?? {}).length} workflows`,
      );
    }
    await axe(page);

    // search as you type: "roof" leaves Roofing alone
    await page.getByRole("searchbox", { name: "Search packs" }).fill("roof");
    await expect(page.getByRole("region", { name: /^Industries/ }).getByRole("heading", { level: 3 })).toHaveText(["Roofing"]);
    await expect(page.getByRole("region", { name: "General starting points" })).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "1 pack matches “roof”." })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search packs" }).fill("");

    await hvac.getByRole("link", { name: "HVAC", exact: true }).click();
    await expect(page).toHaveURL(/\/packs\/hvac\/20$/); // Task R5d-4 (the On the way text) to v20; Task R5c-3 (the video link in the shared appointment reminders) to v19; Task C200 (the shared appointment reminders) to v18; Audit D fix round 1 (EN405) to v17; Task R5a-1 (services) to v16; Task 101 to v15; Task 93 bumped every pack (EN64); Task 35 took hvac to v7, Task 36 to v8, Task 37 to v9, Task 100 to v10, its fix round 1 to v11, fix round 3 to v12, Task 92-8 to v13, Task R4a-2 (saved replies) to v14
    await expect(page.getByRole("heading", { level: 1, name: "HVAC" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Industry packs" })).toHaveAttribute("href", "/packs");
    await expect(page.getByText(/· Built on Job \/ estimate business/)).toBeVisible();
    for (const section of ["Ready-made workflows", "Pipelines", "Fields", "Tags", "Saved lists", "Keep in mind"]) {
      await expect(page.getByRole("heading", { level: 2, name: new RegExp(`^${section}`) })).toBeVisible();
    }
    await expect(page.getByRole("region", { name: "What it helps with" })).toContainText("Calls nobody answers");
    const ready = page.getByRole("region", { name: /^Ready-made workflows/ });
    await expect(ready.getByRole("list", { name: "Win new leads" })).toContainText("Never lose a missed call");
    await expect(ready).toContainText("When a call is missed, alert your team by email and in the app"); // Task 100b
    await openAll(page);
    const pipelinesRegion = page.getByRole("region", { name: /^Pipelines/ });
    await expect(pipelinesRegion.getByRole("heading", { level: 3, name: "Service and install" })).toBeVisible();
    await expect(pipelinesRegion.getByText("Dispatched / Diagnostic Booked").first()).toBeVisible();
    const fieldsRegion = page.getByRole("region", { name: /^Fields/ });
    await expect(fieldsRegion.getByRole("listitem").filter({ hasText: "Equipment brand" })).toContainText("Carrier, Trane");
    await expect(page.getByRole("region", { name: /^Tags/ })).toContainText("Maintenance member"); // a tag in words, not maintenance_member
    const lists = page.getByRole("region", { name: /^Saved lists/ });
    await expect(lists).toContainText("Plan past its renewal date");
    // The pack's field labels, not custom.<key>, and not_empty reads "is filled in".
    await expect(lists).toContainText("Contacts whose maintenance plan is filled in and plan renewal date is more than 1 day ago");
    await expect(page.getByRole("region", { name: /^Keep in mind/ })).toContainText("Plans that renew on their own");
    // Done when 2: no raw key anywhere on the page, every part open
    expect(await page.locator("main").innerText()).not.toMatch(/_|\breg z\b/i);
    await expect(page.getByRole("form")).toHaveCount(0); // read-only
    await expect(page.getByRole("textbox")).toHaveCount(0);

    await page.goto("/packs/hvac/999");
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });

  // FR33: the funding and credit-repair packs are only for Trifecta's own businesses.
  test("internal packs are labelled, never offer Use for a new client, and show as internal on the New client form", async ({ page }) => {
    await open(page, "/packs");
    const trifecta = page.locator("details").filter({ has: page.locator("summary", { hasText: "Trifecta only (2)" }) });
    await expect(trifecta.locator("summary")).toContainText(`Credit repair, Funding brokerage: ${PACK_HELP.internal.charAt(0).toLowerCase()}${PACK_HELP.internal.slice(1)}`);
    await trifecta.locator("summary").click();
    for (const name of ["Funding brokerage", "Credit repair"]) await expect(trifecta.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(trifecta.getByRole("link", { name: /^Use/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Use for a new client: HVAC" })).toBeVisible();

    // the pack's current version, read from its overlay so the next bump needs no change here (F2-C1 took it to v19);
    await page.goto(`/packs/funding/${loadAllPacks().find((p) => p.key === "funding")!.version}`); // F1-2a (Did not finish) to v18; Task R5c-3 (the video link in the shared appointment reminders) to v17; Task C200 (the shared appointment reminders) to v16; Task R5a-1 (its service) to v15; Task 101 to v14; Task 93 bumped every pack (EN64); Task 94b took funding to v6, Task 35 to v7, Task 36 to v8, Task 37 to v9, Task 100 to v10, its fix round 1 to v11, fix round 3 to v12, Task 92-8 to v13
    await expect(page.getByRole("heading", { level: 1, name: "Funding brokerage" })).toBeVisible();
    await expect(page.getByText(INTERNAL_PACK_LABEL, { exact: true })).toBeVisible();
    await expect(page.getByText(`${PACK_HELP.page} ${PACK_HELP.internal}`, { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Use for a new client/ })).toHaveCount(0);
    await axe(page);

    // Owners and admins still set up Trifecta's own funding client from it. FR56: credit repair is on hold (FR55), so the form does not
    // offer its pack, not even when a link asks for it.
    await page.goto("/clients/new");
    const options = await page.getByLabel("Industry pack (required)").locator("option").allTextContents();
    expect(options).toEqual(expect.arrayContaining(["Funding brokerage (internal)", "HVAC"]));
    expect(options.filter((o) => o.includes("(internal)"))).toEqual(["Funding brokerage (internal)"]);
    expect(options).not.toContainEqual(expect.stringMatching(/Credit repair/));
    await page.goto("/clients/new?pack=credit-repair");
    await expect(page.getByLabel("Industry pack (required)")).toHaveValue("");
  });

  test("the AI agency setup in plain words: header, what each part is, pipeline stages, field groups", async ({ page }) => {
    const pack = loadAllPacks().find((p) => p.key === "ai-agency")!;
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, `/packs/ai-agency/${pack.version}`);
    await expect(page.getByRole("heading", { level: 1, name: "AI agency" })).toBeVisible();
    await expect(page.getByText(PACK_HELP.page)).toBeVisible();
    await expect(page.getByText(new RegExp(`^Version ${pack.version} · Published [A-Z][a-z]{2} [0-9]{1,2}, [0-9]{4} · Built on B2B services and coaching`))).toBeVisible();
    // one version: no switcher; with several in the database (Task 25 review M7), the switcher marks this version as the one shown
    const versions = page.getByRole("navigation", { name: "Versions" });
    if ((await versions.count()) > 0) await expect(versions.locator('[aria-current="page"]')).toHaveText(`Version ${pack.version}`);
    await expect(page.getByText("ai-agency", { exact: true })).toHaveCount(0); // no key row

    // "On this page": each part with its count, linking to it
    const contents = page.getByRole("navigation", { name: "On this page" });
    await expect(contents.getByRole("link", { name: /^Ready-made workflows/ })).toHaveText(`Ready-made workflows${Object.keys(pack.workflows!).length}`);
    await contents.getByRole("link", { name: /^Saved lists/ }).click();
    await expect(page).toHaveURL(/#saved-lists$/);

    // Every part says what it is.
    const region = (name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });
    await expect(region("Ready-made workflows")).toContainText(PACK_HELP.workflows);
    await expect(region("Pipelines")).toContainText(`${PACK_HELP.pipelines} ${PACK_HELP.tasks}`);
    await expect(region("Fields")).toContainText(PACK_HELP.fields);
    await expect(region("Tags")).toContainText(PACK_HELP.tags);
    await expect(region("Saved lists")).toContainText(PACK_HELP.savedLists);
    await expect(region("Keep in mind")).toContainText(PACK_HELP.keepInMind);

    // A pipeline is a row of stages; Won and Lost say so in words; a stage with tasks opens to their titles and due days.
    const sales = region("Pipelines").getByRole("list", { name: "Sales", exact: true });
    const stages = sales.locator(":scope > li");
    await expect(stages).toHaveCount(pack.pipelines[0]!.stages.length);
    await expect(sales.locator('[data-stage-kind="won"]')).toContainText("(won)");
    await expect(sales.locator('[data-stage-kind="lost"]').filter({ hasText: "Lost / Nurture" })).toContainText("(lost)");
    const discovery = stages.filter({ hasText: "Discovery held" });
    await discovery.locator("summary").focus();
    await page.keyboard.press("Enter"); // a native <details>: the keyboard opens it
    await expect(discovery.locator("summary")).toContainText("· 5 tasks");
    await expect(discovery.getByRole("listitem").first()).toContainText("(due the day it is added)");
    await expect(discovery).toContainText("Write the business breakdown and review it (due in 2 days)");
    await axe(page);

    // Fields by where they live, each type in words.
    await openAll(page);
    const fields = region("Fields");
    for (const group of ["On each contact", "On each company", "On each deal"]) await expect(fields.getByRole("heading", { level: 3, name: new RegExp(`^${group}`) })).toBeVisible();
    await expect(fields).toContainText(PACK_HELP.company); // company fields come with the setup, but no screen shows their values
    await expect(fields.getByRole("listitem").filter({ hasText: /^Industry/ })).toContainText("Dropdown: HVAC, Plumbing, Roofing, Law firm, Med spa, Other");
    await expect(fields.getByRole("listitem").filter({ hasText: /^Average job value/ })).toContainText("Money");

    // At 320 px nothing scrolls sideways.
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 720 });

    // Use for a new client opens the new-client form with the pack chosen; a key the form does not offer is ignored.
    await page.getByRole("link", { name: "Use for a new client", exact: true }).click();
    await expect(page).toHaveURL(/\/clients\/new\?pack=ai-agency$/);
    await expect(page.getByLabel("Industry pack (required)")).toHaveValue(`ai-agency@${pack.version}`);
    for (const key of ["nope", "__proto__", "ai-agency@1"]) {
      await page.goto(`/clients/new?pack=${encodeURIComponent(key)}`);
      await expect(page.getByLabel("Industry pack (required)")).toHaveValue("");
    }
  });

  test("staff see the packs but never Use for a new client", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await loginWithMfa(page, staff);
      await page.goto("/packs");
      await expect(page.getByRole("heading", { level: 3, name: "AI agency", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "AI agency", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Use|New client/ })).toHaveCount(0);
      await page.goto(`/packs/ai-agency/${loadAllPacks().find((p) => p.key === "ai-agency")!.version}`);
      await expect(page.getByRole("heading", { level: 1, name: "AI agency" })).toBeVisible();
      await expect(page.getByRole("link", { name: /Use for a new client/ })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
