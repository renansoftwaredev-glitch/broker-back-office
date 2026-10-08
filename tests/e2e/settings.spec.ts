import { expect, type Locator, test, type Page } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

const memberEmail = "e2e-settings@example.com"; // this spec's own member, with its own TOTP factor
const clientName = `E2E Settings ${Date.now()}`;
const deal = "Furnace replacement";
let member: Credentials;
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
    const { password } = await createMember(memberEmail);
    member = { email: memberEmail, password, totpSecret: await enrollTotp(memberEmail, password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("a client with an HVAC pack, a contact and a deal to edit around", async ({ page }) => {
    await open(page, "/clients/new");
    await page.getByLabel("Name (required)", { exact: true }).fill(clientName);
    await page.getByLabel("Time zone (required)").selectOption("America/New_York");
    await page.getByLabel("Location name (required)").fill("Main office");
    await page.getByLabel("Industry pack (required)").selectOption({ label: "HVAC" });
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
    clientUrl = new URL(page.url()).pathname.replace(/\/contacts$/, "");

    await open(page, `${clientUrl}/contacts/new`);
    await page.getByLabel("First name").fill("Pat");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: "Pat" })).toBeVisible();
    await hydrated(page);
    await page.getByText("New opportunity", { exact: true }).click();
    await page.getByLabel("Opportunity name").fill(deal);
    await page.getByLabel("Pipeline and stage").selectOption({ label: "New Lead" });
    await page.getByRole("button", { name: "Add opportunity" }).click();
    await expect(page.getByRole("link", { name: deal })).toBeVisible();
  });

  test("adds a dropdown field that the contact edit form then offers, and a field's key and type cannot be changed", async ({ page }) => {
    await open(page, `${clientUrl}/contacts`);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/locations$/);
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("link", { name: "Locations", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "Fields", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/fields$/);
    await hydrated(page);

    // fields are grouped by the object they belong to
    for (const object of ["Contact", "Company", "Opportunity"]) await expect(page.getByRole("region", { name: `${object} fields` })).toBeVisible();
    const contactFields = page.getByRole("list", { name: "Contact fields" });
    await expect(contactFields.getByRole("listitem").filter({ hasText: "Equipment brand" }).getByText("Key equipment_brand, Dropdown")).toBeVisible();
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
    await expect(row.getByText("Key preferred_time, Dropdown")).toBeVisible();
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
    await page.reload(); // saved, not only drawn
    expect(await names(contactFields)).toEqual(swapped(before, before.length - 2));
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
    await expect(renamed.getByText("Key preferred_time, Dropdown, required")).toBeVisible(); // the key stays
    await expect(renamed.getByText("Options: Morning, Evening, Afternoon")).toBeVisible();

    // the contact edit form offers the new field with its options
    await open(page, `${clientUrl}/contacts`);
    await page.getByRole("link", { name: "Pat" }).click();
    await hydrated(page);
    await page.getByText("Edit contact", { exact: true }).click();
    const select = page.getByLabel("Best time to call (required)");
    await expect(select.locator("option")).toHaveText(["Not set", "Morning", "Evening", "Afternoon"]);
  });

  test("reorders a stage and the board follows; adds, renames and deletes a stage", async ({ page }) => {
    await open(page, `${clientUrl}/settings/pipelines`);
    const pipeline = page.getByRole("region", { name: "Service and install", exact: true });
    const stages = pipeline.getByRole("list", { name: "Stages of Service and install" });
    const before = await names(stages);
    expect(before.slice(0, 2)).toEqual(["New Lead", "Dispatched / Diagnostic Booked"]);
    await expect(stages.getByRole("listitem").filter({ hasText: "Sold" })).toContainText("Won stage"); // the kind is shown, not editable

    const down = pipeline.getByRole("button", { name: "Move New Lead down" });
    await down.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => names(stages)).toEqual(swapped(before, 0));
    await expect(down).toBeFocused();
    await expect(pipeline.getByRole("status")).toContainText("Moved New Lead down");
    await expect(pipeline.getByRole("button", { name: "Move Dispatched / Diagnostic Booked up" })).toBeDisabled(); // first now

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
    const rename = await expand(page, "Rename Warranty check");
    await expect(rename.getByLabel("Stage type")).toHaveCount(0); // the kind is fixed once the stage exists
    await rename.getByLabel("Name (required)").fill("Warranty review");
    await rename.getByRole("button", { name: "Save name" }).click();
    await expect(stages.getByRole("listitem").filter({ hasText: "Warranty review" })).toContainText("Open stage");
    await expect(stages.getByRole("listitem").filter({ hasText: "Warranty check" })).toHaveCount(0);

    await pipeline.getByRole("button", { name: "Delete stage Warranty review" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete stage Warranty review?" });
    await dialog.getByRole("button", { name: "Delete stage", exact: true }).click();
    await expect(stages.getByRole("listitem").filter({ hasText: "Warranty review" })).toHaveCount(0);
    await expect(pipeline.getByRole("heading", { level: 2, name: "Service and install" })).toBeFocused(); // the button is gone: focus goes to the pipeline
  });

  test("a stage that holds a deal cannot be deleted, and neither can the pipeline's only won stage", async ({ page }) => {
    await open(page, `${clientUrl}/settings/pipelines`);
    const pipeline = page.getByRole("region", { name: "Service and install", exact: true });

    await pipeline.getByRole("button", { name: "Delete stage New Lead" }).click();
    let dialog = page.getByRole("dialog", { name: "Delete stage New Lead?" });
    await dialog.getByRole("button", { name: "Delete stage", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Move the 1 deal out of this stage first.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(pipeline.getByRole("list", { name: "Stages of Service and install" })).toContainText("New Lead");

    await pipeline.getByRole("button", { name: "Delete stage Sold" }).click();
    dialog = page.getByRole("dialog", { name: "Delete stage Sold?" });
    await dialog.getByRole("button", { name: "Delete stage", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("only won stage");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  test("adds a pipeline and renames it", async ({ page }) => {
    await open(page, `${clientUrl}/settings/pipelines`);
    const add = await expand(page, "Add pipeline");
    await add.getByLabel("Name (required)").fill("Referral program");
    await add.getByRole("button", { name: "Add pipeline" }).click();
    const created = page.getByRole("region", { name: "Referral program", exact: true });
    await expect(created).toContainText("no stages yet");
    const rename = await expand(page, "Rename pipeline Referral program");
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
    await expect(page.getByText(/Tags this client uses:.*vip/)).toBeVisible();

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

  test("lists the packs and shows a pack's detail", async ({ page }) => {
    await page.goto("/clients");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Packs" }).click();
    await expect(page).toHaveURL(/\/packs$/);
    await expect(page.getByRole("heading", { level: 1, name: "Packs" })).toBeVisible();
    const hvac = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "HVAC" }) });
    await expect(hvac).toContainText("hvac");
    await expect(hvac).toContainText("Job / estimate business"); // the archetype by its pack's name, not job-estimate
    await expect(page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Job / estimate business" }) })).toBeVisible();

    await hvac.getByRole("link", { name: "Version 1" }).click();
    await expect(page).toHaveURL(/\/packs\/hvac\/1$/);
    await expect(page.getByRole("heading", { level: 1, name: "HVAC" })).toBeVisible();
    await expect(page.getByText("Job / estimate business").first()).toBeVisible();
    for (const section of ["Pipelines", "Fields", "Tags", "Segments", "Compliance flags"]) {
      await expect(page.getByRole("heading", { level: 2, name: section })).toBeVisible();
    }
    const pipelines = page.getByRole("region", { name: "Pipelines", exact: true });
    await expect(pipelines.getByRole("heading", { level: 3, name: "Service and install" })).toBeVisible();
    await expect(pipelines.getByText("Dispatched / Diagnostic Booked").first()).toBeVisible();
    const fields = page.getByRole("region", { name: "Fields", exact: true });
    await expect(fields.getByRole("row").filter({ hasText: "Equipment brand" })).toContainText("Carrier, Trane");
    await expect(page.getByRole("region", { name: "Tags", exact: true })).toContainText("maintenance_member");
    await expect(page.getByRole("region", { name: "Segments", exact: true })).toContainText("Plan past its renewal date");
    await expect(page.getByRole("region", { name: "Segments", exact: true })).toContainText("Plan renewal date is older than 1 day"); // field label, not custom.membership_renewal_date
    await expect(page.getByRole("region", { name: "Compliance flags", exact: true })).toContainText("membership_auto_renewal");
    await expect(page.getByRole("form")).toHaveCount(0); // read-only
    await expect(page.getByRole("textbox")).toHaveCount(0);

    await page.goto("/packs/hvac/999");
    await expect(page.getByText(/404|could not be found/i).first()).toBeVisible();
  });
});
