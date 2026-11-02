import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { conversationOf, createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task R5a-3: the Calendar page (Day, Week, Month and List at 1440, the agenda at 390) and the one Book dialog, from the Calendar, a contact,
// a deal and a Conversations thread (EN373 "Book anyway" outside the hours; a taken time never). An HVAC client in Chicago whose week starts
// on Monday, business hours Monday to Friday 8 to 5, a closed day; two personal calendars on every-day 8-to-5 schedules: Install estimate
// (the staff member's) and Diagnostic visit (the owner's); two appointments tomorrow. axe on every view, every word through claimProblems,
// nothing sideways at 390, a staff member who sees only their own, and a booking made with the keyboard alone.
const CLIENT = "E2E Calendar Page";
const ownerEmail = "e2e-calendar-owner@example.com";
const staffEmail = "e2e-calendar-staff@example.com";
const ZONE = "America/Chicago";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let ids: { owner: string; staff: string; kim: number; dee: number; deal: number; tex: number; thread: number; d1: string; d2: string; closed: string };

const sql = <T>(query: string) => localQuery<T>(query);
const chicagoDay = (days: number) => sql<{ d: string }>(`select ((now() at time zone '${ZONE}')::date + ${days})::text as d`)[0]!.d;
const at = (day: string, time: string) => `('${day}'::date + time '${time}') at time zone '${ZONE}'`;
const base = () => `/clients/${clientId}/calendar`;
const longDay = (d: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const open = async (page: Page, path: string) => {
  await page.goto(path);
  await hydrated(page);
};
const main = (page: Page) => page.getByRole("main");
const plainWords = async (page: Page) => expect(claimProblems(await main(page).innerText())).toEqual([]);
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
const said = (page: Page) => main(page).getByRole("status").filter({ hasText: /^(Booked|Moved|.*: (booked|cancelled|completed|note saved)\.)/ });
const bookDialog = (page: Page) => page.getByRole("dialog", { name: /^Book an appointment/ });
const appointment = (page: Page, name: string): Locator => main(page).getByRole("button", { name: new RegExp(`^${name}, `) }).first();
// a free time on the grid: shown where the pointer is, so it is hovered first
async function clickFree(page: Page, name: RegExp) {
  const cell = main(page).getByRole("button", { name });
  await cell.first().hover();
  await cell.first().click();
}
async function pickContact(dialog: Locator, name: string) {
  await dialog.getByLabel("Find a contact").fill(name.split(" ")[0]!);
  await dialog.getByRole("radio", { name: new RegExp(name) }).check();
}
const appointmentsOf = (contactId: number) =>
  sql<{ calendar: string; opportunity_id: number | null; status: string }>(
    `select coalesce(k.name, '') as calendar, a.opportunity_id, a.status from appointments a left join calendars k on k.id = a.calendar_id where a.contact_id = ${contactId} order by a.id`,
  );

test.describe.serial("calendar page", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    const [o, s] = [ownerEmail, staffEmail].map((e) => sql<{ id: string }>(`select id::text as id from auth.users where email = '${e}'`)[0]!.id) as [string, string];
    const [d1, d2, closed] = [chicagoDay(1), chicagoDay(2), chicagoDay(4)];
    sql(`update clients set calendar_week_start = 1 where id = ${clientId} returning id`);
    sql(`insert into client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '08:00', '17:00' from generate_series(1, 5) d returning weekday`);
    sql(`insert into client_closed_days (client_id, label, starts_on, ends_on) values (${clientId}, 'Inventory', '${closed}', '${closed}') returning id`);
    sql(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${o}', 'Owner week', '${ZONE}'), (${clientId}, '${s}', 'Staff week', '${ZONE}') returning id`);
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select client_id, id, d, '08:00', '17:00' from availability_schedules, generate_series(0, 6) d where client_id = ${clientId} returning id`);
    sql(`insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, color)
         values (${clientId}, 'Install estimate', 'install-estimate', 'personal', '${s}', 60, 60, 0, 60, 'violet'),
                (${clientId}, 'Diagnostic visit', 'diagnostic-visit', 'personal', '${o}', 60, 60, 0, 60, 'blue') returning id`);
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
         select k.client_id, k.id, k.owner_user_id, h.id from calendars k join availability_schedules h on h.client_id = k.client_id and h.owner_user_id = k.owner_user_id
         where k.client_id = ${clientId} returning id`);
    const person = (first: string, last: string, phone: string) =>
      sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, phone) values (${clientId}, '${first}', '${last}', '${phone}') returning id`)[0]!.id;
    const ana = person("Ana", "Staffcal", "+13125550141");
    const otto = person("Otto", "Ownercal", "+13125550142");
    const kim = person("Kim", "Booker", "+13125550143");
    const dee = person("Dee", "Dealer", "+13125550144");
    const tex = person("Tex", "Threader", "+13125550145");
    const deal = sql<{ id: number }>(
      `insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
       select client_id, pipeline_id, id, ${dee}, 'Furnace swap: Dealer' from pipeline_stages where client_id = ${clientId} order by pipeline_id, position limit 1 returning id`,
    )[0]!.id;
    const visit = (contact: number, title: string, from: string, to: string, person: string, status: string, slug: string) =>
      sql(`insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id, status)
           select ${clientId}, ${contact}, '${title}', ${at(d1, from)}, ${at(d1, to)}, id, '${person}', '${status}' from calendars where client_id = ${clientId} and slug = '${slug}' returning id`);
    visit(ana, "Install estimate", "10:00", "11:00", s, "booked", "install-estimate");
    visit(otto, "Diagnostic visit", "13:00", "14:00", o, "confirmed", "diagnostic-visit");
    sql(`insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body) values (${clientId}, ${tex}, 'sms', 'in', 'received', 'twilio', 'SMe2ecal${clientId}', 'Can someone come Friday?') returning id`);
    ids = { owner: o, staff: s, kim, dee, deal, tex, thread: await conversationOf(tex), d1, d2, closed };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("the week at 1440: from Monday, the appointments named in full, the filters, axe and plain words", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Calendar", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base()}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Calendar", exact: true })).toHaveAttribute("aria-current", "page");
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await expect(main(page).getByRole("region", { name: /^\w+day, \w+ \d+/ }).first()).toHaveAccessibleName(/^Monday, /); // the saved week start
    await expect(appointment(page, "Ana Staffcal")).toHaveAccessibleName(/^Ana Staffcal, Install estimate, \w+day, \w+ \d+, 10:00 to 11:00 AM, with e2e-calendar-staff@example\.com, booked$/);
    await expect(appointment(page, "Otto Ownercal")).toHaveAccessibleName(/, Diagnostic visit, .*1:00 to 2:00 PM, with e2e-calendar-owner@example\.com, confirmed$/);
    await expect(main(page).getByRole("navigation", { name: "View" }).getByRole("link", { name: "Week" })).toHaveAttribute("aria-current", "page");
    // WCAG 2.5.8 (M4): every appointment and free time on the grid is at least 24 px tall, a short one too
    const heights = await main(page).locator("[data-col]").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(2);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(24);
    await axe(page);
    await plainWords(page);

    // a calendar unticked hides its appointments and free times; ticked again, they are back
    await main(page).getByRole("checkbox", { name: "Diagnostic visit" }).uncheck({ force: true });
    await expect(page).toHaveURL(/cal=/);
    await expect(appointment(page, "Otto Ownercal")).toBeHidden();
    await expect(appointment(page, "Ana Staffcal")).toBeVisible();
    await main(page).getByRole("checkbox", { name: "Diagnostic visit" }).check({ force: true });
    await expect(appointment(page, "Otto Ownercal")).toBeVisible();
    // by person
    await main(page).getByRole("checkbox", { name: ownerEmail }).uncheck({ force: true });
    await expect(appointment(page, "Otto Ownercal")).toBeHidden();
    await main(page).getByRole("checkbox", { name: ownerEmail }).check({ force: true });
    await expect(appointment(page, "Otto Ownercal")).toBeVisible();
  });

  test("a free time opens Book with its time; booked, it shows on the grid", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await clickFree(page, new RegExp(`^Book 3:00 PM, ${longDay(ids.d1)}: .*Install estimate with ${staffEmail}`)); // what it shows first (M2)
    const dialog = bookDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Calendar", { exact: true }).selectOption({ label: "Install estimate" });
    await expect(dialog.getByRole("radio", { name: "3:00 PM", exact: true })).toBeChecked();
    await pickContact(dialog, "Kim Booker");
    await axe(page);
    await dialog.getByRole("button", { name: "Book 3:00 PM" }).click();
    await expect(dialog).toBeHidden();
    await expect(said(page)).toHaveText(/^Booked Kim Booker: \w+day, \w+ \d+ at 3:00 PM\.$/);
    await expect(appointment(page, "Kim Booker")).toHaveAccessibleName(/Install estimate, .*3:00 to 4:00 PM, with e2e-calendar-staff/);
  });

  test("Book anyway: outside the hours it asks, names why, and books only on the confirm; a taken time never books", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await main(page).getByRole("button", { name: "Book appointment" }).click();
    const dialog = bookDialog(page);
    await dialog.getByLabel("Calendar", { exact: true }).selectOption({ label: "Install estimate" });
    await dialog.getByLabel("Day", { exact: true }).fill(ids.d1);
    await dialog.getByRole("radio", { name: "Another time" }).check({ force: true });
    await expect(dialog.getByRole("group", { name: /^Free times on \w+day, \w+ \d+ \(Central Time\)$/ })).toBeVisible(); // whose time it is (M1)
    await dialog.getByLabel("Time (Central Time)", { exact: true }).fill("10:00");
    await pickContact(dialog, "Kim Booker");
    await dialog.getByRole("button", { name: "Book 10:00 AM" }).click();
    await expect(dialog.getByText("That time was just taken. Pick another time.")).toBeVisible(); // Ana's: never booked anyway
    await expect(dialog.getByRole("button", { name: "Book anyway" })).toHaveCount(0);

    await dialog.getByLabel("Time (Central Time)", { exact: true }).fill("19:00");
    await dialog.getByRole("button", { name: "Book 7:00 PM" }).click();
    const ask = dialog.getByRole("alert");
    await expect(ask).toHaveText(/That time is outside Install estimate's booking hours\. Book anyway\?/);
    await expect(dialog.getByRole("button", { name: "Book 7:00 PM" })).toBeDisabled(); // only the confirm books it
    await expect(dialog.getByRole("button", { name: "Book anyway" })).toBeFocused();
    await axe(page);
    await dialog.getByRole("button", { name: "Book anyway" }).click();
    await expect(dialog).toBeHidden();
    await expect(said(page)).toHaveText(/^Booked Kim Booker: .* at 7:00 PM\.$/);
    expect(sql<{ n: number }>(`select count(*)::int as n from appointments where contact_id = ${ids.kim} and starts_at = ${at(ids.d1, "19:00")}`)[0]!.n).toBe(1);
  });

  test("an appointment opens its panel: status, move, cancel with a reason", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await appointment(page, "Otto Ownercal").click();
    const panel = main(page).getByRole("complementary", { name: "Otto Ownercal" });
    await expect(panel).toContainText("Diagnostic visit");
    await expect(panel).toContainText(`With ${ownerEmail}`);
    await axe(page);
    await panel.getByLabel("Status").selectOption("completed");
    await panel.getByRole("button", { name: "Save status" }).click();
    await expect(said(page)).toHaveText("Otto Ownercal: completed.");
    await panel.getByRole("textbox", { name: "Notes" }).fill("Side gate; dog in the yard.");
    await panel.getByRole("button", { name: "Save note" }).click();
    await expect(said(page)).toHaveText("Otto Ownercal: note saved.");

    await appointment(page, "Ana Staffcal").click();
    const ana = main(page).getByRole("complementary", { name: "Ana Staffcal" });
    await ana.getByRole("button", { name: "Move" }).click();
    const move = page.getByRole("dialog", { name: "Move Ana Staffcal's appointment" });
    await move.getByRole("radio", { name: "4:00 PM", exact: true }).check({ force: true }); // the same day, so it stays in this week
    await axe(page);
    await move.getByRole("button", { name: "Move to 4:00 PM" }).click();
    await expect(move).toBeHidden();
    await expect(said(page)).toHaveText(/^Moved Ana Staffcal: .* at 4:00 PM\.$/);
    await expect(ana).toContainText("4:00 to 5:00 PM");
    await ana.getByRole("button", { name: "Cancel" }).click();
    const cancel = page.getByRole("dialog", { name: "Cancel Ana Staffcal's appointment?" });
    await cancel.getByLabel("Reason (optional)").fill("Customer called");
    await cancel.getByRole("button", { name: "Cancel appointment" }).click();
    await expect(said(page)).toHaveText("Ana Staffcal: cancelled.");
    await expect(appointment(page, "Ana Staffcal")).toBeHidden(); // the grid shows the time people hold
    await expect(ana.getByRole("heading", { name: "Ana Staffcal", exact: true })).toBeFocused(); // the panel stays on it, focus on its name (M3)
    await expect(ana.getByLabel("Status")).toHaveValue("cancelled");
    expect(sql<{ status: string; cancel_reason: string }>(`select status, cancel_reason from appointments where title = 'Install estimate' and client_id = ${clientId} and cancel_reason is not null`)).toEqual([
      { status: "cancelled", cancel_reason: "Customer called" },
    ]);
  });

  test("Day, Month and List at 1440: the month says why a day is empty, the list filters", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=day&date=${ids.d1}`);
    await expect(main(page).getByRole("navigation", { name: "View" }).getByRole("link", { name: "Day" })).toHaveAttribute("aria-current", "page");
    await expect(appointment(page, "Otto Ownercal")).toBeVisible();
    await axe(page);
    await plainWords(page);

    await main(page).getByRole("navigation", { name: "View" }).getByRole("link", { name: "Month" }).click();
    await hydrated(page);
    await expect(main(page).getByRole("status").filter({ hasText: /^Month view, / })).toBeAttached(); // the view change is announced
    await open(page, `${base()}?view=month&date=${ids.closed}`);
    const closedDay = main(page).getByRole("link", { name: `${longDay(ids.closed)}: 0 appointments. Closed` }); // the slot engine's reason
    await expect(closedDay).toBeVisible();
    await axe(page);
    await plainWords(page);
    await closedDay.click(); // a day opens the Day view
    await expect(page).toHaveURL(new RegExp(`view=day&date=${ids.closed}`));

    await open(page, `${base()}?view=list&from=${ids.d1}&to=${ids.d2}`);
    const table = main(page).getByRole("table", { name: "Appointments" });
    await expect(table.getByRole("row")).toHaveCount(5); // the header, Otto, Kim twice, Ana (cancelled) on the next day
    await main(page).getByLabel("Status", { exact: true }).selectOption("cancelled"); // Task R5d-4: each row has its own "Status of …"
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table).toContainText("Ana Staffcal");
    await axe(page);
    await plainWords(page);
    await table.getByRole("button", { name: /^Ana Staffcal, / }).click();
    const cancelled = main(page).getByRole("complementary", { name: "Ana Staffcal" });
    await expect(cancelled).toContainText("Cancelled: Customer called");
    // set on again (EN386 (2)): its time is free, so it is booked again, and appointment.booked goes out again for its reminders
    await cancelled.getByLabel("Status").selectOption("booked");
    await cancelled.getByRole("button", { name: "Save status" }).click();
    await expect(said(page)).toHaveText("Ana Staffcal: booked.");
    expect(sql<{ n: number }>(`select count(*)::int as n from private.automation_events e join appointments a on a.id = e.subject_id
                                 where e.kind = 'appointment.booked' and e.subject_type = 'appointment' and a.contact_id = (select id from contacts where client_id = ${clientId} and first_name = 'Ana')`)[0]!.n).toBe(2);
  });

  test("at 390 the week is an agenda with no sideways scroll; an appointment opens on its own with a way back", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await noSidewaysScroll(page);
    const day = main(page).getByRole("region").filter({ has: page.getByRole("heading", { level: 3 }) }).filter({ hasText: "Otto Ownercal" });
    await expect(day.getByRole("button", { name: /^1:00 PM, Otto Ownercal, / })).toBeVisible(); // the row shows its time first (M2)
    await axe(page);
    await day.getByRole("button", { name: /^1:00 PM, Otto Ownercal, / }).click();
    await expect(main(page).getByRole("complementary", { name: "Otto Ownercal" })).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);
    await main(page).getByRole("button", { name: "Back to the calendar" }).click();
    await expect(main(page).getByRole("complementary")).toHaveCount(0);
    // fix round 2 (m3): cancelled on a phone, its agenda row is gone; Back puts focus on something on screen (the range's heading)
    await main(page).getByRole("button", { name: /^7:00 PM, Kim Booker, / }).click();
    const kim = main(page).getByRole("complementary", { name: "Kim Booker" });
    await kim.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("dialog", { name: "Cancel Kim Booker's appointment?" }).getByRole("button", { name: "Cancel appointment" }).click();
    await expect(kim.getByRole("heading", { name: "Kim Booker", exact: true })).toBeFocused();
    await main(page).getByRole("button", { name: "Back to the calendar" }).click();
    await expect(page.locator(":focus")).toBeVisible();
    await expect(main(page).getByRole("heading", { level: 2, name: /\d{4}$/ })).toBeFocused();
    await main(page).getByLabel("Calendar", { exact: true }).selectOption({ label: "Install estimate" });
    await expect(page).toHaveURL(/cal=\d+/);
    await expect(main(page).getByRole("button", { name: /Otto Ownercal, / })).toHaveCount(0);
  });

  test("Book from a contact, a deal (linked to it) and a Conversations thread", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    const bookFirstFree = async (calendar: string) => {
      const dialog = bookDialog(page);
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Calendar", { exact: true }).selectOption({ label: calendar });
      await dialog.getByLabel("Day", { exact: true }).fill(ids.d2);
      await dialog.getByRole("radio", { name: "11:00 AM", exact: true }).check({ force: true });
      await axe(page);
      await dialog.getByRole("button", { name: "Book 11:00 AM" }).click();
      await expect(dialog).toBeHidden();
    };

    await open(page, `/clients/${clientId}/contacts/${ids.kim}`);
    const section = page.getByRole("region", { name: "Appointments" });
    await section.getByRole("button", { name: "Book appointment" }).click();
    await expect(bookDialog(page)).toHaveAccessibleName("Book an appointment for Kim Booker");
    await bookFirstFree("Diagnostic visit");
    await expect(section.getByRole("status").first()).toHaveText(/^Booked Kim Booker: .* at 11:00 AM\.$/);
    await expect(section.getByRole("list", { name: "Upcoming appointments" })).toContainText("Diagnostic visit");
    // Record a past visit (EN386 (1)): completed, no reminders, on the timeline
    await section.getByRole("button", { name: "Record a past visit" }).click();
    const record = page.getByRole("dialog", { name: "Record a past visit" });
    await record.getByLabel("What it was").fill("Filter swap");
    await record.getByLabel("When (Central Time)").fill(`${chicagoDay(-1)}T10:00`);
    await axe(page);
    await record.getByRole("button", { name: "Record visit" }).click();
    await expect(record).toBeHidden();
    await expect(section.getByRole("status").filter({ hasText: "Recorded" })).toHaveText("Recorded: Filter swap.");
    await expect(section.getByRole("list", { name: "Past appointments" }).getByRole("listitem").filter({ hasText: "Filter swap" })).toContainText("Completed");
    await expect(page.getByRole("region", { name: "Activity" })).toContainText('Visit recorded: "Filter swap"');
    expect(sql<{ n: number }>(`select count(*)::int as n from private.automation_events e join appointments a on a.id = e.subject_id
                                 where e.subject_type = 'appointment' and a.title = 'Filter swap' and a.client_id = ${clientId}`)[0]!.n).toBe(0); // no reminders

    await open(page, `/clients/${clientId}/opportunities/${ids.deal}`);
    await page.getByRole("region", { name: "Appointments" }).getByRole("button", { name: "Book appointment" }).click();
    await bookFirstFree("Install estimate");
    expect(appointmentsOf(ids.dee)).toEqual([{ calendar: "Install estimate", opportunity_id: ids.deal, status: "booked" }]);
    await open(page, `${base()}?view=day&date=${ids.d2}`);
    await appointment(page, "Dee Dealer").click();
    await expect(main(page).getByRole("complementary", { name: "Dee Dealer" }).getByRole("link", { name: "Furnace swap: Dealer" })).toBeVisible(); // the deal link

    await open(page, `/clients/${clientId}/conversations?c=${ids.thread}`);
    await page.getByRole("complementary", { name: "About Tex Threader" }).getByRole("button", { name: "Book appointment" }).click();
    await expect(bookDialog(page)).toHaveAccessibleName("Book an appointment for Tex Threader");
    await bookDialog(page).getByLabel("Day", { exact: true }).fill(ids.d2);
    await bookDialog(page).getByRole("radio", { name: "2:00 PM", exact: true }).check({ force: true });
    await bookDialog(page).getByRole("button", { name: "Book 2:00 PM" }).click();
    await expect(bookDialog(page)).toBeHidden();
    expect(appointmentsOf(ids.tex)).toEqual([{ calendar: "Diagnostic visit", opportunity_id: null, status: "booked" }]);
  });

  test("a staff member sees only their own calendar and books only on it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, staff);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await expect(main(page).getByRole("checkbox", { name: "Install estimate" })).toBeAttached();
    await expect(main(page).getByRole("checkbox", { name: "Diagnostic visit" })).toHaveCount(0);
    await expect(appointment(page, "Kim Booker")).toBeVisible();
    await expect(main(page).getByRole("button", { name: /^Otto Ownercal, / })).toHaveCount(0);
    await expect(main(page).getByRole("link", { name: "Calendar settings" })).toHaveCount(0);
    // EN386 (3): on a contact page, Mark buttons only on their own calendar's appointments, none on the owner's
    await open(page, `/clients/${clientId}/contacts/${ids.kim}`);
    const visits = page.getByRole("region", { name: "Appointments" });
    await expect(visits.getByRole("button", { name: /^Mark completed: Install estimate, / }).first()).toBeVisible();
    await expect(visits.getByRole("list", { name: "Upcoming appointments" })).toContainText("Diagnostic visit");
    await expect(visits.getByRole("button", { name: /^Mark (completed|no-show): Diagnostic visit, / })).toHaveCount(0);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await main(page).getByRole("button", { name: "Book appointment" }).click();
    await expect(bookDialog(page).getByLabel("Calendar", { exact: true }).getByRole("option")).toHaveText(["Install estimate"]);
    await axe(page);
  });

  test("keyboard only: the grid's arrow keys, then a booking from Book appointment to Book", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    // one tab stop in the grid; the arrows move between times (up, down) and days (left or right: the next day may be in the next week)
    // Kim's 3:00 PM on tomorrow's column (Kim also has the visit recorded yesterday in this week)
    await main(page).getByRole("button", { name: new RegExp(`^Kim Booker, Install estimate, ${longDay(ids.d1)}, 3:00 to 4:00 PM`) }).focus();
    await page.keyboard.press("ArrowUp");
    const focused = page.locator(":focus");
    await expect(focused).toHaveAccessibleName(new RegExp(`^Book 2:00 PM, ${longDay(ids.d1)}: `)); // Otto's 1:00 ends at 2:00
    await expect(focused).toHaveAttribute("tabindex", "0"); // the grid's one tab stop moved with it
    await page.keyboard.press("ArrowDown");
    await expect(focused).toHaveAccessibleName(/^Kim Booker, /);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter"); // a free time opens Book at its time
    await expect(bookDialog(page).getByRole("radio", { name: "2:00 PM", exact: true })).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(bookDialog(page)).toBeHidden();
    await expect(focused).toHaveAccessibleName(new RegExp(`^Book 2:00 PM, ${longDay(ids.d1)}: `)); // focus is back on it
    const from = await focused.getAttribute("data-col");
    await page.keyboard.press(from === "6" ? "ArrowLeft" : "ArrowRight");
    expect(await focused.getAttribute("data-col")).not.toBe(from);

    await main(page).getByRole("button", { name: "Book appointment" }).focus();
    await page.keyboard.press("Enter");
    const dialog = bookDialog(page);
    await expect(dialog).toBeVisible();
    const tabTo = async (target: Locator) => {
      for (let i = 0; i < 25 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
    };
    await tabTo(dialog.getByLabel("Calendar", { exact: true }));
    await page.keyboard.press("I"); // Install estimate
    await expect(dialog.getByLabel("Calendar", { exact: true })).toHaveValue(/\d+/);
    await tabTo(dialog.getByLabel("Day", { exact: true }));
    await page.keyboard.type(ids.d2.slice(5, 7) + ids.d2.slice(8, 10) + ids.d2.slice(0, 4)); // the date field reads month, day, year
    await expect(dialog.getByLabel("Day", { exact: true })).toHaveValue(ids.d2);
    await tabTo(dialog.getByRole("radio", { name: "8:00 AM", exact: true }));
    await page.keyboard.press("Space");
    await expect(dialog.getByRole("radio", { name: "8:00 AM", exact: true })).toBeChecked();
    await tabTo(dialog.getByLabel("Find a contact"));
    await page.keyboard.type("Kim");
    await expect(dialog.getByText("1 contact shown.")).toBeVisible(); // the search has answered
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown"); // "A new contact" first, then the matches
    await expect(dialog.getByRole("radio", { name: /Kim Booker/ })).toBeChecked();
    await tabTo(dialog.getByRole("button", { name: "Book 8:00 AM" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(said(page)).toHaveText(/^Booked Kim Booker: .* at 8:00 AM\.$/);
  });

  // Ruling EN500: Book's Day field keeps a day typed digit by digit when a part of it starts with 0. A half-typed "0" leaves the field with no
  // full date for a moment, and the field once wrote the last full day back over it, so the next digits landed in the wrong part (from Oct 30,
  // typing 11/01/2026 gave 0026-11-12). Pinned on fixed days, so the case runs whatever today is.
  test("keyboard only: Book's Day field takes a typed day whose month or day starts with 0, from a day in the month before", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${base()}?view=week&date=${ids.d1}`);
    await main(page).getByRole("button", { name: "Book appointment" }).focus();
    await page.keyboard.press("Enter");
    const dialog = bookDialog(page);
    const day = dialog.getByLabel("Day", { exact: true });
    for (const [typed, value] of [["10302026", "2026-10-30"], ["11012026", "2026-11-01"], ["01052027", "2027-01-05"]] as const) {
      await dialog.getByRole("button", { name: "The day before" }).focus();
      await page.keyboard.press("Tab"); // to the Day field, its month first
      await expect(day).toBeFocused();
      await page.keyboard.type(typed); // month, day, year
      await expect(day, typed).toHaveValue(value);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
