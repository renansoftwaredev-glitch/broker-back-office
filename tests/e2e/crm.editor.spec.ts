import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { addContact, contactTags, createPackClient, deleteClientsNamed, deleteUserByEmail, seedComposer, seedOpenDeal, seedTeamInbox, signedUp } from "./users";

// Task QF-7: QA-3 phase B's CRM editor items that passed, ported as editor specs (Chromium, Firefox and WebKit, playwright.editors.config.ts),
// each driven by the mouse and page.keyboard only and checked after a reload: the composer's "/" saved reply and its draft (CRM-059), a
// note with an @mention sent by Ctrl+Enter (CRM-060), the tag picker (CRM-006), the deals board's Move menu by keys (CRM-032) and the
// calendar grid's keys with a booking from a free time (CRM-082). This spec's own owner and an assigned staff member to mention, and an
// HVAC client in Chicago with the composer's people (seedComposer: Dex texted in) and the team inbox's (seedTeamInbox: Ann).
const CLIENT = "E2E CRM Editors";
const ownerEmail = "e2e-crm-editor-owner@example.com";
const staffEmail = "e2e-crm-editor-staff@example.com";
const ZONE = "America/Chicago"; // createPackClient's zone
let owner: Credentials;
let clientId = 0;
let deal = "";
let calendarDay = "";

const sql = <T>(query: string) => localQuery<T>(query);
const longDay = (d: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const main = (page: Page) => page.getByRole("main");
const inboxRow = (page: Page, name: string) => page.getByRole("list", { name: "Conversations" }).getByRole("link", { name: new RegExp(`^${name}`) });
const composerOf = (page: Page, name: string) => page.getByRole("form", { name: `Reply to ${name}` });
const column = (page: Page, stage: string) => page.getByRole("region", { name: stage, exact: true });
const card = (page: Page, stage: string, name: string) => column(page, stage).getByRole("listitem").filter({ hasText: name });

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
// The page loaded again, in a new tab of the same session. After an action these pages refresh their data, and that refresh can keep
// streaming for a long time on next dev: a reload of the same tab cuts it short and Next then loads the page again itself, which aborts the
// reload (Firefox: NS_BINDING_ABORTED). A new tab is not touched by the old one's refresh.
async function loadAgain(page: Page): Promise<Page> {
  const again = await page.context().newPage();
  await again.setViewportSize({ width: 1440, height: 900 });
  await open(again, page.url());
  return again;
}
// a click into the field, then real key presses
async function typeInto(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.type(text);
}
// Tab until `target` has focus
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 30 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}

test.describe("CRM editors", () => {
  // each test signs in and loads a page or two on next dev; under a full three-browser run's load one passed the default 30 s
  test.describe.configure({ timeout: 120_000 });
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac"); // the pack's saved replies and tags come with it
    await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    await seedComposer(clientId);
    await seedTeamInbox(clientId);
    deal = "Duct cleaning";
    await seedOpenDeal(clientId, await addContact(clientId, "Bo", "Board"), deal);

    // the calendar: the owner's personal calendar, every day 8 to 5 in Chicago, hours of 60 minutes; Kim to book
    const ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    calendarDay = sql<{ d: string }>(`select ((now() at time zone '${ZONE}')::date + 1)::text as d`)[0]!.d; // tomorrow: every hour is ahead
    sql(`insert into client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '08:00', '17:00' from generate_series(0, 6) d returning weekday`);
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Owner week', '${ZONE}') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '17:00' from generate_series(0, 6) d returning id`);
    const calendar = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, color)
       values (${clientId}, 'Diagnostic visit', 'diagnostic-visit', 'personal', '${ownerId}', 60, 60, 0, 60, 'blue') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendar}, '${ownerId}', ${schedule}) returning id`);
    sql(`insert into contacts (client_id, first_name, last_name, phone) values (${clientId}, 'Kim', 'Booker', '+13125550143') returning id`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
  });

  // CRM-059: "/" opens the saved replies, Enter inserts one, the arrows move and Escape closes; the words are a draft that comes back
  test('the composer: "/" inserts a saved reply by keys, and the draft is back after leaving and a reload', async ({ page }) => {
    await open(page, `/clients/${clientId}/conversations`);
    await inboxRow(page, "Dex Texter").click();
    const dex = composerOf(page, "Dex Texter");
    await expect(dex.getByRole("radio", { name: "Text" })).toBeChecked({ timeout: PAGE_LOAD_MS }); // he texted last (the thread loads)
    const box = dex.getByRole("combobox", { name: "Message" });
    await typeInto(page, box, "Hi /on");
    const replies = page.getByRole("listbox", { name: "Saved replies" });
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await expect(replies.getByRole("option")).toHaveText([/On our way/]);
    await page.keyboard.press("Enter");
    const reply = "Hi Hi {{contact.first_name}}, this is {{business.name}}. We are on our way now. See you soon.";
    await expect(box).toHaveValue(reply);
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.type(" /");
    await expect(replies.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(box).toHaveAttribute("aria-activedescendant", (await replies.getByRole("option").nth(1).getAttribute("id"))!);
    await page.keyboard.press("Escape");
    await expect(replies).toBeHidden();
    await expect(box).toHaveValue(`${reply} /`); // Escape inserts nothing

    // the draft stays with Dex's conversation: back after another thread, and after a reload
    await inboxRow(page, "Ann Rattle").click();
    await expect(composerOf(page, "Ann Rattle").getByRole("combobox", { name: "Message" })).toHaveValue("", { timeout: PAGE_LOAD_MS }); // the thread loads
    await inboxRow(page, "Dex Texter").click();
    await expect(composerOf(page, "Dex Texter").getByRole("combobox", { name: "Message" })).toHaveValue(`${reply} /`, { timeout: PAGE_LOAD_MS });
    await page.reload();
    await hydrated(page);
    await expect(composerOf(page, "Dex Texter").getByRole("combobox", { name: "Message" })).toHaveValue(`${reply} /`);
    await expect(composerOf(page, "Dex Texter").getByText("Your unsent draft is back.")).toBeVisible();
  });

  // CRM-060: a note for the team, "@" picks the staff member by keys, Ctrl+Enter adds it; after a reload it is in the thread
  test('the composer: a note with an "@" mention picked by keys, added with Ctrl+Enter, is in the thread after a reload', async ({ page }) => {
    await open(page, `/clients/${clientId}/conversations`);
    await inboxRow(page, "Ann Rattle").click();
    const ann = composerOf(page, "Ann Rattle");
    await expect(ann).toBeVisible({ timeout: PAGE_LOAD_MS }); // the thread loads
    await ann.locator("label", { hasText: /^Note$/ }).click(); // the switch's visible part (the radio is visually hidden)
    await expect(ann.getByRole("radio", { name: "Note" })).toBeChecked();
    const box = ann.getByRole("combobox", { name: "Note for your team" });
    const words = `Call her back after 3 (${test.info().project.name})`;
    await typeInto(page, box, `${words} @e2e-crm-editor-st`);
    const people = ann.getByRole("listbox", { name: "Team members" });
    await expect(people.getByRole("option", { name: staffEmail })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(box).toHaveValue(`${words} @${staffEmail} `);
    await page.keyboard.type("about the rattle");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(ann.getByRole("status")).toHaveText("Note added.");
    await expect(box).toHaveValue("");
    const again = await loadAgain(page);
    const note = again.getByRole("region", { name: /^Messages and calls with Ann Rattle/ }).getByRole("listitem").filter({ hasText: words });
    await expect(note).toContainText("Internal note");
    await expect(note).toContainText(`${words} @${staffEmail} about the rattle`);
  });

  // CRM-006: the pack's tag found by its words and chosen with the arrow and Enter; a new tag typed and added with Enter; Enter sends nothing
  test("the tag picker: a pack tag by keys and a new typed tag, both on the contact after a reload", async ({ page }) => {
    const name = `Tia ${test.info().project.name}`;
    await open(page, `/clients/${clientId}/contacts`);
    await page.getByRole("link", { name: "Add contact" }).click();
    await expect(page).toHaveURL(/\/contacts\/new$/);
    await hydrated(page);
    await typeInto(page, page.getByLabel("First name"), name);
    await typeInto(page, page.getByLabel("Last name"), "Tagger");
    await typeInto(page, page.getByLabel("Tags", { exact: true }), "Maint");
    await expect(page.getByRole("option", { name: "Maintenance member", exact: true })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const chosen = page.getByRole("list", { name: "Tags chosen" });
    await expect(chosen.getByText("Maintenance member", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/contacts\/new$/); // Enter on an option sent nothing
    await page.keyboard.type("Spring promo");
    await page.keyboard.press("Enter");
    await expect(chosen.getByText("Spring promo", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/contacts\/new$/);
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { level: 1, name: `${name} Tagger` })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await page.reload();
    await hydrated(page);
    const details = page.getByRole("region", { name: "Details" });
    await expect(details.getByText("Maintenance member", { exact: true })).toBeVisible();
    await expect(details.getByText("Spring promo", { exact: true })).toBeVisible();
    expect(await contactTags(Number(/\/contacts\/(\d+)/.exec(page.url())![1]))).toEqual(expect.arrayContaining(["maintenance_member", "spring_promo"]));
  });

  // CRM-032: the card's Move menu by keys: Enter opens it with focus inside, its own stage is not offered, the arrow and Enter move the deal
  test("the deals board: a card moved by its Move menu with the keys, in its new column after a reload", async ({ page, browserName }) => {
    const from = sql<{ stage: string }>(`select s.name as stage from opportunities o join pipeline_stages s on s.id = o.stage_id where o.client_id = ${clientId} and o.name = '${deal}'`)[0]!.stage;
    await open(page, `/clients/${clientId}/pipelines`);
    await expect(card(page, from, deal)).toBeVisible();
    const trigger = page.getByRole("button", { name: `Move ${deal}`, exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    // focus inside, a moment after it shows: on an item in Chromium and Firefox; in WebKit it lands on the menu itself, from where ArrowDown
    // reaches the items (QF-7 report concern 3, accepted by EN847; carry C547 if a person's keyboard use shows otherwise), so only WebKit may have the menu focused
    await expect(page.locator(browserName === "webkit" ? '[role="menu"]:focus, [role="menu"] :focus' : '[role="menu"] [role="menuitem"]:focus')).toHaveCount(1);
    await expect(menu.getByRole("menuitem", { name: from, exact: true })).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await expect(menu.locator(":focus")).toHaveCount(1); // an item
    const to = (await menu.locator(":focus").textContent())!.trim();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").last()).toHaveText(`Moved ${deal} to ${to}.`);
    await expect(trigger).toBeFocused(); // back on the card's menu, in its new column
    const again = await loadAgain(page);
    await expect(card(again, to, deal)).toBeVisible();
    await expect(card(again, from, deal)).toHaveCount(0);
  });

  // CRM-082: the week grid by keys (up and down by time, left and right by day, Home and End), Enter on a free time opens Book at it, Escape
  // gives focus back; then a booking from that free time by keys, on the grid after a reload
  test("the calendar grid: the arrows, Home and End, Enter on a free time, Escape, and a booking made by keys", async ({ page }) => {
    const day = longDay(calendarDay);
    const free = (time: string) => new RegExp(`^Book ${time}, ${day}: `);
    await open(page, `/clients/${clientId}/calendar?view=week&date=${calendarDay}`);
    await main(page).getByRole("button", { name: free("10:00 AM") }).focus();
    const focused = page.locator(":focus");
    await page.keyboard.press("ArrowDown");
    await expect(focused).toHaveAccessibleName(free("11:00 AM"));
    await expect(focused).toHaveAttribute("tabindex", "0"); // the grid's one tab stop moves with it
    await page.keyboard.press("ArrowUp");
    await expect(focused).toHaveAccessibleName(free("10:00 AM"));
    await page.keyboard.press("Home");
    await expect(focused).toHaveAccessibleName(free("8:00 AM"));
    await page.keyboard.press("End");
    await expect(focused).toHaveAccessibleName(free("4:00 PM"));
    const col = await focused.getAttribute("data-col");
    await page.keyboard.press(col === "6" ? "ArrowLeft" : "ArrowRight"); // another day (the next one may be in the next week)
    await expect(focused).not.toHaveAccessibleName(free("4:00 PM"));
    await page.keyboard.press(col === "6" ? "ArrowRight" : "ArrowLeft");
    await expect(focused).toHaveAccessibleName(free("4:00 PM"));
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(focused).toHaveAccessibleName(free("2:00 PM"));

    const dialog = page.getByRole("dialog", { name: /^Book an appointment/ });
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("radio", { name: "2:00 PM", exact: true })).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(focused).toHaveAccessibleName(free("2:00 PM")); // focus is back on the free time
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("radio", { name: "2:00 PM", exact: true })).toBeChecked();
    await tabTo(page, dialog.getByLabel("Find a contact"));
    await page.keyboard.type("Kim");
    await expect(dialog.getByText("1 contact shown.")).toBeVisible(); // the search has answered
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown"); // "A new contact" first, then the matches
    await expect(dialog.getByRole("radio", { name: /Kim Booker/ })).toBeChecked();
    await tabTo(page, dialog.getByRole("button", { name: "Book 2:00 PM" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await page.reload();
    await hydrated(page);
    await expect(main(page).getByRole("button", { name: new RegExp(`^Kim Booker, Diagnostic visit, ${day}, 2:00 to 3:00 PM`) })).toBeVisible();
  });
});
