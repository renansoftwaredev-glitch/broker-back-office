import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task R5d-2 (D11): a repeating booking made in the Book dialog of a contact, at 375 with the keyboard only and axe at each step: every
// week on the first visit's weekday, 4 visits; another booking holds the third visit's time, so the plan names it first and the person
// chooses the nearest free time that day; then, on the Calendar, "this and the following visits" moved an hour later from the second. An
// HVAC client in Chicago; the owner's personal calendar "Tune-up", 8 to 6 every day, 60 minutes every hour; Kim Booker. Every word passes
// claimProblems, nothing scrolls sideways; screenshots go to the design record.
const CLIENT = "E2E Repeating Bookings";
const ownerEmail = "e2e-series-owner@example.com";
const ZONE = "America/Chicago";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r5d-2"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;
let kim = 0;
let first = ""; // the first visit's day (Chicago), a week from today

const sql = <T>(query: string) => localQuery<T>(query);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// axe, plain words in what this task added, and nothing sideways
async function checks(page: Page, what: string, words: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways`).toBe(true);
  await axe(page);
  expect(claimProblems(await words.innerText())).toEqual([]);
}
// presses Tab until the target has focus (at most 60 times)
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 60 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
// a radio group is one tab stop: from the radio with focus, the arrow keys move to (and check) the target
async function arrowTo(page: Page, target: Locator, key = "ArrowRight") {
  for (let i = 0; i < 20 && !(await target.isChecked()); i++) await page.keyboard.press(key);
  await expect(target).toBeChecked();
  await expect(target).toBeFocused();
}
const visits = () =>
  sql<{ i: number; local: string; status: string; series: number }>(
    `select a.series_index as i, to_char(a.starts_at at time zone '${ZONE}', 'YYYY-MM-DD HH24:MI') as local, a.status, a.series_id as series
     from appointments a where a.contact_id = ${kim} and a.series_id is not null order by a.series_index`,
  );

test.describe.serial("repeating bookings", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const o = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    first = sql<{ d: string }>(`select ((now() at time zone '${ZONE}')::date + 7)::text as d`)[0]!.d;
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${o}', 'Week', '${ZONE}') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    const calendar = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, color)
       values (${clientId}, 'Tune-up', 'tune-up', 'personal', '${o}', 60, 60, 0, 60, 'teal') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendar}, '${o}', ${schedule}) returning calendar_id`);
    kim = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, phone, email) values (${clientId}, 'Kim', 'Booker', '+13125550143', 'kim@example.test') returning id`)[0]!.id;
    const other = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, phone) values (${clientId}, 'Lee', 'Other', '+13125550144') returning id`)[0]!.id;
    // another booking at the third visit's time (two weeks after the first, 10:00)
    sql(`insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
         values (${clientId}, ${other}, 'Tune-up', ('${addDays(first, 14)}'::date + time '10:00') at time zone '${ZONE}',
                 ('${addDays(first, 14)}'::date + time '11:00') at time zone '${ZONE}', ${calendar}, '${o}') returning id`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("at 375 with the keyboard only: every week, 4 visits; the taken third is shown first, then booked at the nearest free time", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/contacts/${kim}`);
    await hydrated(page);
    const section = page.getByRole("region", { name: "Appointments" });
    await section.getByRole("button", { name: "Book appointment" }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Book an appointment for Kim Booker" });
    await expect(dialog).toBeVisible();
    await tabTo(page, dialog.getByLabel("Calendar", { exact: true }));
    await page.keyboard.press("T"); // Tune-up
    await tabTo(page, dialog.getByLabel("Day", { exact: true }));
    await page.keyboard.type(first.slice(5, 7) + first.slice(8, 10) + first.slice(0, 4)); // month, day, year
    await expect(dialog.getByLabel("Day", { exact: true })).toHaveValue(first);
    await tabTo(page, dialog.getByRole("radio", { name: "8:00 AM", exact: true })); // the free times' one tab stop (none chosen yet: the first)
    await arrowTo(page, dialog.getByRole("radio", { name: "10:00 AM", exact: true }));
    await tabTo(page, dialog.getByRole("checkbox", { name: "Repeats" }));
    await page.keyboard.press("Space");
    await expect(dialog.getByText(/^Every week on \w+day at 10:00 AM, with no end date$/)).toBeVisible();
    await tabTo(page, dialog.getByRole("radio", { name: "Never" }));
    await arrowTo(page, dialog.getByRole("radio", { name: "After a number of visits" }), "ArrowDown");
    await tabTo(page, dialog.getByRole("spinbutton", { name: "Number of visits" }));
    await page.keyboard.press("Control+a");
    await page.keyboard.type("4");
    await expect(dialog.getByText(/^Every week on \w+day at 10:00 AM, 4 visits$/)).toBeVisible();
    await checks(page, "the repeat's fields", dialog);
    await shot(page, "book-repeat-375");
    await tabTo(page, dialog.getByRole("button", { name: "Book 10:00 AM and repeat" }));
    await page.keyboard.press("Enter");

    // the plan first: the third visit's time is taken; nothing is booked yet
    await expect(dialog.getByRole("status").filter({ hasText: "1 visit falls on a taken time out of 3." })).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText([/: Booked already, left out$/]);
    expect(visits()).toEqual([]);
    await checks(page, "the plan", dialog);
    await shot(page, "book-plan-taken-375");
    await tabTo(page, dialog.getByRole("radio", { name: "Leave that visit out" }));
    await arrowTo(page, dialog.getByRole("radio", { name: "Book the nearest free time that day" }), "ArrowDown");
    await expect(dialog.getByRole("listitem")).toHaveText([/10:00 AM: taken, so .*9:00 AM$/]); // the earlier one first
    await shot(page, "book-plan-nearest-375");
    await tabTo(page, dialog.getByRole("button", { name: "Book 10:00 AM and repeat" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(section.getByRole("status").first()).toHaveText(/^Booked Kim Booker: .* at 10:00 AM and 3 more visits so far\. Every week on \w+day at 10:00 AM, 4 visits\.$/);
    expect(visits().map((v) => [v.i, v.local])).toEqual([
      [1, `${first} 10:00`], [2, `${addDays(first, 7)} 10:00`], [3, `${addDays(first, 14)} 09:00`], [4, `${addDays(first, 21)} 10:00`],
    ]);
    // one booking event (the first visit's): one confirmation, the reminders of each visit as it comes
    expect(sql<{ n: number }>(`select count(*)::int as n from private.automation_events e join appointments a on a.id = e.subject_id
                                 where e.kind = 'appointment.booked' and e.subject_type = 'appointment' and a.contact_id = ${kim}`)[0]!.n).toBe(1);
  });

  test("the panel says the rule; this and the following moved an hour later from the second, with the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    const second = addDays(first, 7);
    await page.goto(`/clients/${clientId}/calendar?view=day&date=${second}`);
    await hydrated(page);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: /^10:00 AM, Kim Booker, / }).focus();
    await page.keyboard.press("Enter");
    const panel = main.getByRole("complementary", { name: "Kim Booker" });
    await expect(panel.getByText(/^Every week on \w+day at 10:00 AM, 4 visits$/)).toBeVisible();
    await checks(page, "the panel", panel);
    await shot(page, "panel-series-375");
    await tabTo(page, panel.getByRole("button", { name: "Move" }));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Move Kim Booker's appointment" });
    await expect(dialog).toBeVisible();
    await tabTo(page, dialog.getByRole("radio", { name: "8:00 AM", exact: true }));
    await arrowTo(page, dialog.getByRole("radio", { name: "11:00 AM", exact: true }));
    await tabTo(page, dialog.getByRole("radio", { name: "This visit only" }));
    await arrowTo(page, dialog.getByRole("radio", { name: "This and the following visits" }), "ArrowDown");
    await tabTo(page, dialog.getByRole("checkbox", { name: /^Tell Kim Booker/ }));
    await page.keyboard.press("Space"); // no message in this run (the client has no email connected)
    await expect(dialog.getByRole("checkbox", { name: /^Tell Kim Booker/ })).not.toBeChecked();
    await checks(page, "the move's choices", dialog);
    await shot(page, "move-following-375");
    await tabTo(page, dialog.getByRole("button", { name: "Move to 11:00 AM" }));
    await page.keyboard.press("Enter");
    // the third visit (at 9:00 since the other booking took its 10:00) would land on that booking: the plan says so first, nothing moved
    await expect(dialog.getByRole("status").filter({ hasText: "1 visit falls on a taken time out of 3. Choose what happens to it, then press Move again." })).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText([/10:00 AM: Booked already, stays at .*9:00 AM$/]);
    expect(visits().map((v) => v.local)).toEqual([`${first} 10:00`, `${second} 10:00`, `${addDays(first, 14)} 09:00`, `${addDays(first, 21)} 10:00`]);
    await checks(page, "the move's plan", dialog);
    await shot(page, "move-plan-375");
    await tabTo(page, dialog.getByRole("button", { name: "Move to 11:00 AM" }));
    await page.keyboard.press("Enter"); // kept at its old time (the choice as it stands)
    await expect(dialog).toBeHidden();
    await expect(main.getByRole("status").filter({ hasText: /^Moved / })).toHaveText("Moved 2 visits of Kim Booker; 1 kept at the old time.");
    const after = visits();
    expect(after.map((v) => [v.i, v.local])).toEqual([
      [1, `${first} 10:00`], [2, `${second} 11:00`], [3, `${addDays(first, 14)} 09:00`], [4, `${addDays(first, 21)} 11:00`],
    ]);
    expect(new Set(after.slice(1).map((v) => v.series)).size).toBe(1);
    expect(after[1]!.series).not.toBe(after[0]!.series); // a new series from the second place (Google Calendar's way)
    // the panel at 1440 says the new series' rule, moved an hour later
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/clients/${clientId}/calendar?view=week&date=${second}`);
    await hydrated(page);
    await main.getByRole("button", { name: /^Kim Booker, Tune-up, .*, 11:00 AM to 12:00 PM/ }).first().click();
    await expect(main.getByRole("complementary", { name: "Kim Booker" }).getByText(/^Every week on \w+day at 11:00 AM, 3 visits$/)).toBeVisible(); // the new series: places 2 to 4
    await shot(page, "calendar-series-1440");
  });

  test("the booking page repeats only when the calendar lets it: the words before Book, the visits after", async ({ page }) => {
    test.setTimeout(90_000);
    const slug = sql<{ s: string }>(`update clients set booking_slug = 'e2e-repeat' where id = ${clientId} returning booking_slug as s`)[0]!.s;
    sql(`update calendars set repeat_booking = true where client_id = ${clientId} and slug = 'tune-up' returning id`);
    sql("delete from private.booking_hits returning id"); // every page of the run comes from this machine's one address
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/b/${slug}/tune-up?tz=America%2FChicago`); // the zone named, so the page never reloads in the visitor's own
    await hydrated(page);
    const loaded = Date.now();
    await page.getByRole("grid").getByRole("button", { name: /^(?!Today)\w+day, .*, (open|selected)$/ }).first().click();
    const time = page.getByRole("group", { name: /Morning|Afternoon|Evening/ }).first().getByRole("button").first();
    const label = (await time.innerText()).trim();
    await time.click();
    await page.getByRole("button", { name: `Continue with ${label}` }).click();
    await page.getByLabel("Full name").fill("Rae Repeat");
    await page.getByLabel("Mobile phone").fill("(773) 555-0177");
    await page.getByLabel("Email", { exact: true }).fill("rae@example.test");
    await page.getByLabel(/^Repeat this visit/).selectOption({ label: "Every 2 weeks" });
    await page.getByLabel("Number of visits").selectOption("3");
    await expect(page.getByText(/^Every 2 weeks on \w+day at .*, 3 visits$/)).toBeVisible();
    await checks(page, "the repeat on the booking page", page.locator("body"));
    await shot(page, "page-repeat-375");
    await page.waitForTimeout(Math.max(0, 3_000 - (Date.now() - loaded))); // the page refuses a booking sent sooner after its load
    await page.getByRole("button", { name: "Book this time" }).click();
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: /^Every 2 weeks/ }).getByRole("listitem")).toHaveCount(2);
    await checks(page, "the booked step", page.locator("body"));
    await shot(page, "page-booked-375");
    expect(sql<{ n: number; via: string }>(`select count(*)::int as n, min(a.booked_via) as via from appointments a join contacts k on k.id = a.contact_id
                                             where k.email = 'rae@example.test' and a.series_id is not null`)).toEqual([{ n: 3, via: "booking_page" }]);
  });
});
