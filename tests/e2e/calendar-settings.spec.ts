import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, menuAction } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Task R5a-2: Settings → Calendars (the approved mockup) and My availability. An HVAC client (its pack brings three services and a "Book a
// visit" service menu with no one on it) with an owner and one staff member, and business hours Monday to Friday 8 to 5. The list with its
// search and filters, the no-people warning, Copy link before the booking page exists; each of the 4 types made through the steps; services
// added, changed, moved, archived and deleted; a schedule from the business hours (EN372) with a special date; the preferences; and staff,
// who see only My availability. axe at each state, nothing scrolls sideways at 390 px, and every word on screen passes claimProblems.
const CLIENT = "E2E Calendars";
const ownerEmail = "e2e-calendars-owner@example.com";
const staffEmail = "e2e-calendars-staff@example.com";
let owner: Credentials;
let staff: Credentials;
let clientId: number;
let staffId: string;

const base = () => `/clients/${clientId}/settings/calendars`;
const noSidewaysScroll = async (page: Page, what: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at 390 px`).toBe(true);
  await axe(page);
  await page.setViewportSize({ width: 1440, height: 900 });
};
// the page's own words (the Settings menu beside it names other pages, such as GoHighLevel's)
const plainWords = async (page: Page, region = "Calendars") => expect(claimProblems(await page.getByRole("region", { name: region, exact: true }).innerText())).toEqual([]);
const status = (page: Page) => page.getByRole("tabpanel").getByRole("status");
const row = (page: Page, name: string): Locator => page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
const sql = <T>(query: string) => localQuery<T>(query);

test.describe.serial("settings calendars", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const member = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: member.password, totpSecret: await enrollTotp(staffEmail, member.password) };
    staffId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${staffEmail}'`)[0]!.id;
    sql(`insert into public.client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '08:00', '17:00' from generate_series(1, 5) d returning weekday`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("the list: the pack's calendar warns it has no people, Copy link says the booking page is coming, tabs move by arrow keys", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(base());
    await hydrated(page);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Calendars" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("tab", { name: /^Calendars/ })).toHaveAttribute("aria-selected", "true");
    const visit = row(page, "Book a visit");
    await expect(visit).toContainText("Service menu");
    await expect(visit).toContainText("Varies");
    await expect(visit).toContainText("Booking page coming soon");
    await expect(visit.getByRole("button", { name: "Add people so customers can book this calendar" })).toBeVisible();
    await visit.getByRole("button", { name: "Copy link to Book a visit" }).click();
    await expect(status(page)).toHaveText("Book a visit: booking page coming soon.");
    await axe(page);
    await plainWords(page);
    await noSidewaysScroll(page, "Calendars");
    // QA-1 A25: each row's name button is at least 24 px tall (WCAG 2.2 target size), on the Calendars and Services tabs
    for (const tab of ["", "?tab=services"]) {
      await page.goto(`${base()}${tab}`);
      await expect(page.getByRole("tabpanel").locator("button.row-link").first()).toBeVisible();
      const heights = await page.getByRole("tabpanel").locator("button.row-link").evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
      expect(heights.length, `name buttons on ${tab || "Calendars"}`).toBeGreaterThan(0);
      expect(Math.min(...heights), `name buttons on ${tab || "Calendars"}`).toBeGreaterThanOrEqual(24);
    }
    await page.goto(base());
    await hydrated(page);

    // the no-people warning opens the calendar on its People and hours step
    await visit.getByRole("button", { name: "Add people so customers can book this calendar" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Book a visit" });
    await expect(dialog.getByText("Step 2 of 3 · People and hours")).toBeVisible();
    await expect(dialog.getByText("Add people so customers can book this calendar")).toBeVisible();
    await axe(page);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("tab", { name: /^Calendars/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /^Services/ })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Preferences" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tab=preferences$/);
    await expect(page.getByRole("tab", { name: "Preferences" })).toHaveAttribute("aria-selected", "true");
  });

  test("each type is made through the steps; filters and search; turn off, duplicate and delete", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(base());
    await hydrated(page);
    const make = async (type: RegExp, name: string, people: () => Promise<void>, soon: boolean) => {
      await page.getByRole("button", { name: "New calendar" }).click();
      const dialog = page.getByRole("dialog", { name: "New calendar" });
      await expect(dialog.getByText("Step 1 of 4 · What kind of calendar is it?")).toBeVisible();
      await dialog.getByRole("radio", { name: type }).check();
      if (soon) await expect(dialog.getByRole("radio", { name: type })).toHaveAccessibleName(/Booking for this type opens soon/);
      await dialog.getByRole("button", { name: "Next" }).click();
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      await expect(dialog.getByLabel("Link name")).not.toHaveValue("");
      await dialog.getByRole("button", { name: "Next" }).click();
      await expect(dialog.getByText(/^Step 3 of 4/)).toBeVisible();
      await people();
      await dialog.getByRole("button", { name: "Next" }).click();
      await dialog.getByLabel("Most bookings a day (optional)").fill("8");
      await dialog.getByRole("button", { name: "Make calendar" }).click();
      await expect(dialog).toBeHidden();
      await expect(status(page)).toHaveText(`Made ${name}.`);
      await expect(row(page, name)).toContainText("Active");
    };
    const dialog = page.getByRole("dialog", { name: "New calendar" });

    await make(/^Personal/, "Estimates with Sam", async () => {
      await dialog.getByLabel("Whose calendar").selectOption({ label: staffEmail });
      await expect(dialog.getByLabel("Their hours")).toHaveValue("new"); // no hours of their own yet: new ones from the business hours (EN372)
      await expect(dialog.getByText("New hours start from the business hours.")).toBeVisible();
      await axe(page);
    }, false);
    await make(/^Round robin/, "Diagnostic visit", async () => {
      await dialog.getByRole("checkbox", { name: staffEmail }).check();
      await dialog.getByRole("checkbox", { name: ownerEmail }).check();
      await expect(dialog.getByRole("combobox", { name: `Hours of ${staffEmail}` })).not.toHaveValue("new"); // Sam's hours exist now
    }, false); // Task R5c-1: round robin books
    await make(/^Class/, "Furnace basics class", async () => {
      await expect(dialog.getByText("Add people so customers can book this calendar")).toBeVisible();
    }, true);
    await make(/^Service menu/, "Book a service", async () => {
      await dialog.getByRole("checkbox", { name: ownerEmail }).check();
    }, false);

    const made = sql<{ name: string; type: string; daily_cap: number; people: number }>(
      `select k.name, k.type, k.daily_cap, (select count(*)::int from calendar_members m where m.calendar_id = k.id) as people from calendars k where k.client_id = ${clientId} and k.name <> 'Book a visit' order by k.id`,
    );
    expect(made).toEqual([
      { name: "Estimates with Sam", type: "personal", daily_cap: 8, people: 1 },
      { name: "Diagnostic visit", type: "round_robin", daily_cap: 8, people: 2 },
      { name: "Furnace basics class", type: "class", daily_cap: 8, people: 0 },
      { name: "Book a service", type: "service_menu", daily_cap: 8, people: 1 },
    ]);
    // Sam's new hours are the business's (EN372), in the business's zone
    expect(sql<{ hours: string; timezone: string }>(`select string_agg(r.weekday || ' ' || r.opens || '-' || r.closes, ', ' order by r.weekday) as hours, s.timezone from availability_schedules s join availability_rules r on r.schedule_id = s.id where s.owner_user_id = '${staffId}' group by s.timezone`)).toEqual([
      { hours: [1, 2, 3, 4, 5].map((d) => `${d} 08:00:00-17:00:00`).join(", "), timezone: "America/Chicago" },
    ]);
    await expect(page.getByRole("tab", { name: /^Calendars/ })).toContainText("5");

    // filters and search
    await page.getByRole("combobox", { name: "Type" }).selectOption("round_robin");
    await expect(page.getByRole("tabpanel").getByRole("row")).toHaveCount(2); // the header and Diagnostic visit
    await page.getByRole("combobox", { name: "Type" }).selectOption("");
    await page.getByRole("combobox", { name: "Owner" }).selectOption({ label: staffEmail });
    await expect(row(page, "Estimates with Sam")).toBeVisible();
    await expect(row(page, "Diagnostic visit")).toBeVisible();
    await expect(row(page, "Book a service")).toBeHidden();
    await page.getByRole("combobox", { name: "Owner" }).selectOption("");
    await page.getByRole("searchbox", { name: "Search calendars" }).fill("furnace");
    await expect(row(page, "Furnace basics class")).toBeVisible();
    await expect(row(page, "Diagnostic visit")).toBeHidden();
    await page.getByRole("searchbox", { name: "Search calendars" }).fill("nothing like this");
    await expect(page.getByText("No calendars match. Clear the search or the filters.")).toBeVisible();
    await page.getByRole("searchbox", { name: "Search calendars" }).fill("");

    // edit: the details step first, with the type kept
    await row(page, "Furnace basics class").getByRole("button", { name: "Edit Furnace basics class" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Furnace basics class" });
    await expect(edit.getByText("Step 1 of 3 · The details")).toBeVisible();
    await edit.getByLabel("Length in minutes").fill("90");
    await edit.getByRole("button", { name: "Save calendar" }).click();
    await expect(edit).toBeHidden();
    await expect(row(page, "Furnace basics class")).toContainText("90 min");
    // a link name another calendar uses is refused on its step
    await row(page, "Book a service").getByRole("button", { name: "Edit Book a service" }).click();
    const again = page.getByRole("dialog", { name: "Edit Book a service" });
    await again.getByLabel("Link name").fill("diagnostic-visit");
    await again.getByRole("button", { name: "Next" }).click();
    await again.getByRole("button", { name: "Save calendar" }).click();
    await expect(again.getByText("That link name is already used by another calendar of this business.")).toBeVisible();
    await again.getByRole("button", { name: "Cancel" }).click();

    // turn off and on, duplicate, delete with its question
    await menuAction(page, "More for Furnace basics class", "Turn off");
    await expect(status(page)).toHaveText("Furnace basics class is off.");
    await expect(row(page, "Furnace basics class")).toContainText("Off");
    await page.getByRole("combobox", { name: "Status" }).selectOption("off");
    await expect(row(page, "Furnace basics class")).toBeVisible();
    await expect(row(page, "Diagnostic visit")).toBeHidden();
    await page.getByRole("combobox", { name: "Status" }).selectOption("");
    await menuAction(page, "More for Diagnostic visit", "Duplicate");
    await expect(status(page)).toHaveText("Made Diagnostic visit (copy). It is off until you turn it on.");
    await expect(row(page, "Diagnostic visit (copy)")).toContainText("Off");
    expect(sql<{ slug: string; people: number }>(`select slug, (select count(*)::int from calendar_members m where m.calendar_id = k.id) as people from calendars k where k.client_id = ${clientId} and k.name = 'Diagnostic visit (copy)'`)).toEqual([
      { slug: "diagnostic-visit-copy", people: 2 },
    ]);
    await menuAction(page, "More for Diagnostic visit (copy)", "Delete");
    const ask = page.getByRole("dialog", { name: "Delete Diagnostic visit (copy)?" });
    await expect(ask).toContainText("Booked appointments stay with their contacts");
    await axe(page);
    await ask.getByRole("button", { name: "Delete calendar" }).click();
    await expect(ask).toBeHidden();
    await expect(status(page)).toHaveText("Deleted Diagnostic visit (copy).");
    await expect(row(page, "Diagnostic visit (copy)")).toBeHidden();

    const actions = sql<{ action: string }>(`select distinct action from audit_log where client_id = ${clientId} order by action`).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["calendar.turned_off", "settings.availability_schedules.insert", "settings.calendar_members.update", "settings.calendars.delete", "settings.calendars.insert", "settings.calendars.update"]));

    // the steps at 390 px
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "New calendar" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the steps do not scroll sideways at 390 px").toBe(true);
    await axe(page);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await plainWords(page);
  });

  test("services: add, change, move, archive and delete; a price is optional and the deposit comes later", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${base()}?tab=services`);
    await hydrated(page);
    await expect(row(page, "Diagnostic visit")).toContainText("Free"); // the pack names services; their prices are the owner's
    await page.getByRole("button", { name: "New service" }).click();
    const dialog = page.getByRole("dialog", { name: "New service" });
    // Task R5d-1: no provider takes deposits here, so the deposit rule is off and its hint says why
    await expect(dialog.getByLabel("Take when people book")).toBeDisabled();
    await expect(dialog.getByText("To take a deposit when people book, connect Stripe or Authorize.net on the Connections page, then choose it in Settings, Payments.")).toBeVisible();
    await axe(page);
    await dialog.getByLabel("Name", { exact: true }).fill("Emergency call");
    await dialog.getByLabel("Price in dollars (optional)").fill("lots");
    await dialog.getByRole("button", { name: "Save service" }).click();
    await expect(dialog.getByText("Enter an amount like 89 or 89.50")).toBeVisible();
    await dialog.getByLabel("Price in dollars (optional)").fill("$149");
    await dialog.getByRole("button", { name: "Save service" }).click();
    await expect(dialog).toBeHidden();
    await expect(status(page)).toHaveText("Added Emergency call.");
    await expect(row(page, "Emergency call")).toContainText("$149");
    await expect(row(page, "Emergency call")).toContainText("Book a visit"); // a service menu offers every active service
    expect(sql<{ price_cents: number }>(`select price_cents from services where client_id = ${clientId} and name = 'Emergency call'`)).toEqual([{ price_cents: 14900 }]);

    await row(page, "Emergency call").getByRole("button", { name: "Edit Emergency call" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Emergency call" });
    await edit.getByLabel("Price in dollars (optional)").fill("");
    await edit.getByRole("button", { name: "Save service" }).click();
    await expect(edit).toBeHidden();
    await expect(row(page, "Emergency call")).toContainText("Free");

    const order = () => page.getByRole("tabpanel").getByRole("row").locator("th button.row-link").allInnerTexts();
    await expect.poll(order).toEqual(["Diagnostic visit", "Maintenance tune-up", "Install estimate", "Emergency call"]);
    await menuAction(page, "More for Emergency call", "Move up");
    await expect.poll(order).toEqual(["Diagnostic visit", "Maintenance tune-up", "Emergency call", "Install estimate"]);
    await expect(page.getByRole("button", { name: "More for Emergency call" })).toBeFocused();

    await menuAction(page, "More for Emergency call", "Archive");
    await expect(status(page)).toHaveText("Archived Emergency call. Service menus no longer offer it.");
    await expect(row(page, "Emergency call")).toContainText("Archived");
    await expect(row(page, "Emergency call")).toContainText("No calendar yet");
    await axe(page);
    await plainWords(page);
    await noSidewaysScroll(page, "Services");

    await menuAction(page, "More for Emergency call", "Delete");
    const ask = page.getByRole("dialog", { name: "Delete Emergency call?" });
    await ask.getByRole("button", { name: "Delete service" }).click();
    await expect(ask).toBeHidden();
    await expect(row(page, "Emergency call")).toBeHidden();
    // added; its price removed, its place and its archive changed (the move saves the two services that swapped); deleted
    const logged = sql<{ action: string; n: number }>(`select action, count(*)::int as n from audit_log where client_id = ${clientId} and object_type = 'services' group by action order by action`);
    expect(logged).toEqual([{ action: "settings.services.delete", n: 1 }, { action: "settings.services.insert", n: 1 }, { action: "settings.services.update", n: 4 }]);
  });

  test("availability: a new schedule starts from the business hours, with a special date; the preferences", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${base()}?tab=availability`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: `${staffEmail}'s hours` })).toBeVisible(); // made with Estimates with Sam
    await page.getByRole("button", { name: "New schedule" }).click();
    const dialog = page.getByRole("dialog", { name: "New schedule" });
    await expect(dialog.getByLabel("Monday opens", { exact: true })).toHaveValue("08:00");
    await expect(dialog.getByLabel("Friday closes", { exact: true })).toHaveValue("17:00");
    await expect(dialog.getByRole("checkbox", { name: "Saturday: Open" })).not.toBeChecked();
    await axe(page);
    await dialog.getByLabel("Name", { exact: true }).fill("Shop hours");
    await dialog.getByRole("checkbox", { name: "Saturday: Open" }).check();
    await dialog.getByLabel("Saturday opens", { exact: true }).fill("09:00");
    await dialog.getByLabel("Saturday closes", { exact: true }).fill("13:00");
    await dialog.getByRole("button", { name: "Add hours on Monday" }).click();
    await dialog.getByLabel("Monday opens (hours 2)").fill("16:00");
    await dialog.getByLabel("Monday closes (hours 2)").fill("18:00");
    await dialog.getByRole("button", { name: "Save hours" }).click();
    await expect(dialog.getByText("These hours overlap other hours that day")).toBeVisible();
    await dialog.getByRole("button", { name: "Remove Monday's hours 2" }).click();
    await dialog.getByRole("button", { name: "Save hours" }).click();
    await expect(dialog).toBeHidden();
    const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Shop hours" }) });
    await expect(card).toContainText("The business's · Chicago (Central)");
    await expect(card).toContainText("Mon–Fri 8:00 AM–5:00 PM, Sat 9:00 AM–1:00 PM");

    await card.getByRole("button", { name: "Add a special date to Shop hours" }).click();
    const date = page.getByRole("dialog", { name: "Add a special date" });
    await date.getByLabel("Name (optional)").fill("Inventory");
    await date.getByLabel("From", { exact: true }).fill("2030-12-24");
    await date.getByRole("radio", { name: "Every 2 weeks, from the first date" }).check();
    await date.getByLabel("To (optional)").fill("2031-03-31");
    await date.getByRole("radio", { name: "Open at other hours" }).check();
    await date.getByLabel("Opens", { exact: true }).fill("10:00");
    await date.getByLabel("Closes", { exact: true }).fill("14:00");
    await axe(page);
    await date.getByRole("button", { name: "Save date" }).click();
    await expect(date).toBeHidden();
    await expect(card.getByRole("list", { name: "Special dates of Shop hours" })).toHaveText("Inventory: Every 2 weeks from Dec 24, 2030 to Mar 31, 2031: 10:00 AM–2:00 PM");
    await axe(page);
    await plainWords(page);
    await noSidewaysScroll(page, "Availability");

    // a schedule a calendar books on stays (BK011), said in the dialog
    await menuAction(page, `More for ${staffEmail}'s hours`, "Delete schedule");
    const ask = page.getByRole("dialog", { name: `Delete ${staffEmail}'s hours?` });
    await ask.getByRole("button", { name: "Delete schedule" }).click();
    await expect(ask.getByText("A calendar books on this schedule. Choose another schedule for it first.")).toBeVisible();
    await ask.getByRole("button", { name: "Cancel" }).click();

    // fix round 1 (m5, EN410): a booking link saved in Settings, Connections is the default booking page until a calendar is picked
    sql(`update clients set booking_url = 'https://calendly.com/e2e-calendars' where id = ${clientId} returning id`);
    await page.getByRole("tab", { name: "Preferences" }).click();
    await expect(page).toHaveURL(/tab=preferences$/);
    await hydrated(page);
    const defaultPage = page.getByLabel("Default booking page");
    await expect(defaultPage).toHaveValue("");
    await expect(defaultPage.locator("option").first()).toHaveText("Your saved link (calendly.com)");
    await expect(defaultPage.locator("option", { hasText: "The first calendar that takes bookings" })).toHaveCount(0);
    await page.getByLabel("Weeks start on").selectOption("1");
    await page.getByLabel("New calendars' times start every").selectOption("15");
    await page.getByLabel("Time zone for new schedules").selectOption("America/Denver");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(status(page)).toHaveText("Saved.");
    expect(sql<{ z: string; w: number; s: number; d: number | null }>(
      `select calendar_timezone as z, calendar_week_start as w, calendar_slot_interval_min as s, calendar_default_id as d from clients where id = ${clientId}`,
    )).toEqual([{ z: "America/Denver", w: 1, s: 15, d: null }]); // the saved link kept as the default
    await axe(page);
    await noSidewaysScroll(page, "Preferences");
  });

  test("staff see only My availability: their own hours and days off", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings`);
    // the Settings home lists My availability for them, never Calendars
    await expect(page.getByRole("main").getByRole("link", { name: /^My availability/ })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: /^Calendars/ })).toHaveCount(0);
    await page.goto(base());
    await expect(page.getByText("Only owners and admins manage calendars, services and the business's hours.")).toBeVisible();
    await expect(page.getByRole("tablist")).toHaveCount(0);
    await page.getByRole("region", { name: "Calendars" }).getByRole("link", { name: "My availability" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/my-availability$`));
    await hydrated(page);
    const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: `${staffEmail}'s hours` }) });
    await expect(card).toContainText("Yours · Chicago (Central)"); // made before the zone preference changed
    await expect(card).toContainText("Calendars on it: Diagnostic visit, Estimates with Sam");
    await expect(page.getByRole("heading", { name: "Shop hours" })).toHaveCount(0); // the business's hours are not theirs
    await card.getByRole("button", { name: `Edit hours of ${staffEmail}'s hours` }).click();
    const dialog = page.getByRole("dialog", { name: `Edit ${staffEmail}'s hours` });
    await expect(dialog.getByLabel("Whose hours")).toHaveCount(0); // always their own
    await dialog.getByRole("checkbox", { name: "Friday: Open" }).uncheck();
    await dialog.getByRole("button", { name: "Save hours" }).click();
    await expect(dialog).toBeHidden();
    await expect(card).toContainText("Mon–Thu 8:00 AM–5:00 PM");
    await card.getByRole("button", { name: `Add a special date to ${staffEmail}'s hours` }).click();
    const date = page.getByRole("dialog", { name: "Add a special date" });
    await date.getByLabel("Name (optional)").fill("Dentist");
    await date.getByLabel("From", { exact: true }).fill("2030-01-08");
    await date.getByRole("button", { name: "Save date" }).click();
    await expect(date).toBeHidden();
    await expect(card).toContainText("Dentist: Jan 8, 2030: closed");
    expect(sql<{ hours: string }>(`select private.schedule_audit_row(s.id) ->> 'hours' as hours from availability_schedules s where s.owner_user_id = '${staffId}'`)).toEqual([
      { hours: "Mon 08:00-17:00, Tue 08:00-17:00, Wed 08:00-17:00, Thu 08:00-17:00" },
    ]);
    expect(sql<{ n: number }>(`select count(*)::int as n from audit_log where client_id = ${clientId} and actor_user_id = '${staffId}' and action like 'settings.availability_%'`)).toEqual([{ n: 2 }]);
    await axe(page);
    await plainWords(page, "My availability");
    await noSidewaysScroll(page, "My availability");
  });
});
