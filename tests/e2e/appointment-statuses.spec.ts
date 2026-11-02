import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task R5d-4 (D23): the client's own appointment statuses, at 375 with the keyboard only and axe at each step: "On the way" added in
// Settings, Calendars, Statuses (New status: its name, what it counts as, a color); set in place on an appointment in the Calendar's List;
// the List filtered to it and saved as a list, opened again from the saved list. An HVAC client in Chicago, the owner's personal calendar
// "Tune-up" and two bookings tomorrow (Kim Booker at 10:00, Lee Other at 11:00). Every word this task added passes claimProblems, nothing
// scrolls sideways; screenshots go to the design record.
const CLIENT = "E2E Appointment Statuses";
const ownerEmail = "e2e-statuses-owner@example.com";
const ZONE = "America/Chicago";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r5d-4"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;
let kim = 0;
let day = ""; // tomorrow (Chicago)
let today = "";

const sql = <T>(query: string) => localQuery<T>(query);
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
// presses Tab until the target has focus (at most 80 times)
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 80 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
// a radio group is one tab stop: from the radio with focus, the arrow keys move to (and check) the target
async function arrowTo(page: Page, target: Locator, key = "ArrowRight") {
  for (let i = 0; i < 20 && !(await target.isChecked()); i++) await page.keyboard.press(key);
  await expect(target).toBeChecked();
}
// a closed select with focus: the arrow keys move its choice until it is the target's
async function pick(page: Page, select: Locator, label: string) {
  for (let i = 0; i < 30 && (await select.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.label ?? "")) !== label; i++) await page.keyboard.press("ArrowDown");
  expect(await select.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.label)).toBe(label);
}
const kimStatus = () =>
  sql<{ status: string; key: string | null }>(`select a.status, s.key from appointments a left join appointment_statuses s on s.id = a.custom_status_id where a.contact_id = ${kim}`)[0]!;

test.describe.serial("appointment statuses", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const o = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    today = sql<{ d: string }>(`select (now() at time zone '${ZONE}')::date::text as d`)[0]!.d;
    day = sql<{ d: string }>(`select ((now() at time zone '${ZONE}')::date + 1)::text as d`)[0]!.d;
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${o}', 'Week', '${ZONE}') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    const calendar = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, color)
       values (${clientId}, 'Tune-up', 'tune-up', 'personal', '${o}', 60, 60, 0, 60, 'teal') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendar}, '${o}', ${schedule}) returning calendar_id`);
    kim = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, phone) values (${clientId}, 'Kim', 'Booker', '+13125550143') returning id`)[0]!.id;
    const lee = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, phone) values (${clientId}, 'Lee', 'Other', '+13125550144') returning id`)[0]!.id;
    for (const [who, hour] of [[kim, 10], [lee, 11]] as const)
      sql(`insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id)
           values (${clientId}, ${who}, 'Tune-up', ('${day}'::date + time '${hour}:00') at time zone '${ZONE}',
                   ('${day}'::date + time '${hour + 1}:00') at time zone '${ZONE}', ${calendar}, '${o}') returning id`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("at 375 with the keyboard only: On the way added in Settings, Calendars, Statuses", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/calendars?tab=statuses`);
    await hydrated(page);
    const panel = page.getByRole("tabpanel");
    await expect(page.getByRole("tab", { name: /^Statuses/ })).toHaveAttribute("aria-selected", "true");
    await checks(page, "the Statuses tab", panel);
    await shot(page, "statuses-empty-375");
    await tabTo(page, panel.getByRole("button", { name: "New status" }));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "New status" });
    await expect(dialog).toBeVisible();
    await tabTo(page, dialog.getByLabel("Name"));
    await page.keyboard.type("On the way");
    await tabTo(page, dialog.getByLabel("Counts as"));
    await pick(page, dialog.getByLabel("Counts as"), "Confirmed");
    await tabTo(page, dialog.getByRole("radio", { name: "Blue" }));
    await arrowTo(page, dialog.getByRole("radio", { name: "Amber" }));
    await checks(page, "the New status dialog", dialog);
    await shot(page, "status-new-375");
    await tabTo(page, dialog.getByRole("button", { name: "Save status" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(panel.getByRole("status").filter({ hasText: "Added On the way." })).toBeVisible();
    await expect(panel.getByRole("row").filter({ hasText: "On the way" })).toContainText("Confirmed");
    expect(sql<{ key: string; status: string; color: string }>(`select key, status, color from appointment_statuses where client_id = ${clientId} and custom`)).toEqual([
      { key: "on_the_way", status: "confirmed", color: "amber" },
    ]);
    await checks(page, "the Statuses tab with a status", panel);
    await shot(page, "statuses-375");
  });

  test("at 375 with the keyboard only: set in place in the List, filtered to it, saved as a list and opened again", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/calendar?view=list&from=${today}&to=${day}`); // today and tomorrow: a saved list keeps 2 days from the day it opens
    await hydrated(page);
    const main = page.getByRole("main");
    const select = main.getByLabel("Status of Kim Booker", { exact: true });
    await tabTo(page, select);
    await pick(page, select, "On the way");
    await tabTo(page, main.getByRole("button", { name: "Save status of Kim Booker" }));
    await checks(page, "the List with a status chosen", main);
    await shot(page, "list-inline-375");
    await page.keyboard.press("Enter");
    await expect(main.getByRole("status").filter({ hasText: "Kim Booker: on the way." })).toBeVisible();
    await expect.poll(kimStatus).toEqual({ status: "confirmed", key: "on_the_way" }); // its system status with it: Confirmed
    await expect(select).toBeFocused(); // fix round 1 (m3): focus stays on the row's status, so the next row goes on from here
    // fix round 1 (I1): a tap reaches the status and its Save (the row's link to the panel is under them, not over them)
    const lee = main.getByLabel("Status of Lee Other", { exact: true });
    await lee.click();
    await lee.selectOption({ label: "Confirmed" });
    await main.getByRole("button", { name: "Save status of Lee Other" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Lee Other: confirmed." })).toBeVisible();
    await expect(main.getByRole("complementary")).toHaveCount(0); // the panel did not open
    // the trigger's event, once (a workflow on "Appointment status changes to On the way" starts from it)
    expect(sql<{ n: number }>(`select count(*)::int as n from private.automation_events e join appointments a on a.id = e.subject_id
                                 where e.kind = 'appointment.status_changed' and e.subject_type = 'appointment' and a.contact_id = ${kim}
                                   and e.payload -> 'match' ->> 'status_key' = 'on_the_way'`)[0]!.n).toBe(1);

    // the List filtered to it: Kim only (Lee is plain Confirmed)
    const filter = main.getByLabel("Status", { exact: true });
    await tabTo(page, filter);
    await pick(page, filter, "Confirmed: On the way");
    await expect(page).toHaveURL(/status=on_the_way/);
    await expect(main.getByRole("button", { name: /^Kim Booker, / })).toBeVisible();
    await expect(main.getByRole("button", { name: /^Lee Other, / })).toHaveCount(0);
    await checks(page, "the filtered List", main);
    await shot(page, "list-filtered-375");

    // saved as a list, then opened again from it
    await tabTo(page, main.getByRole("button", { name: "Save this list" }));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Save this list" });
    await expect(dialog).toBeVisible();
    await tabTo(page, dialog.getByLabel("Name of the list"));
    await page.keyboard.type("On the way today");
    await checks(page, "the Save this list dialog", dialog);
    await shot(page, "list-save-375");
    await tabTo(page, dialog.getByRole("button", { name: "Save list" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    const saved = main.getByRole("region", { name: "Saved lists" }).getByRole("link", { name: "On the way today" });
    await expect(saved).toBeVisible();
    expect(sql<{ status: string; days: number }>(`select status, days from appointment_lists where client_id = ${clientId}`)).toEqual([{ status: "on_the_way", days: 2 }]);
    await page.goto(`/clients/${clientId}/calendar?view=list`);
    await hydrated(page);
    await expect(main.getByRole("button", { name: /^Lee Other, / })).toBeVisible(); // every status again
    await tabTo(page, saved);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/status=on_the_way/);
    await expect(main.getByRole("button", { name: /^Lee Other, / })).toHaveCount(0);
    await expect(main.getByRole("button", { name: /^Kim Booker, .*, on the way$/ })).toBeVisible();
    await expect(main.getByLabel("Status", { exact: true })).toHaveValue("on_the_way"); // the filter says what the saved list holds
    await checks(page, "the saved list opened", main);
    await shot(page, "list-saved-375");
  });

  // fix round 1 (I1, m9): with a mouse at 1440, where the List is a table under each row's link to the panel
  test("at 1440 with a mouse: the Statuses tab, a status changed in place in the List, the saved list", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/calendars?tab=statuses`);
    await hydrated(page);
    await expect(page.getByRole("tabpanel").getByRole("row").filter({ hasText: "On the way" })).toContainText("Confirmed");
    await checks(page, "the Statuses tab at 1440", page.getByRole("tabpanel"));
    await shot(page, "statuses-1440");
    await page.goto(`/clients/${clientId}/calendar?view=list&from=${today}&to=${day}`);
    await hydrated(page);
    const main = page.getByRole("main");
    const lee = main.getByLabel("Status of Lee Other", { exact: true });
    await lee.click(); // a click reaches the select: Playwright refuses one another element would take
    await lee.selectOption({ label: "On the way" });
    await expect(main.getByRole("button", { name: "Save status of Lee Other" })).toBeVisible();
    await checks(page, "the List with a status chosen at 1440", main);
    await shot(page, "list-inline-1440");
    await main.getByRole("button", { name: "Save status of Lee Other" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Lee Other: on the way." })).toBeVisible();
    await expect(main.getByRole("complementary")).toHaveCount(0); // the click saved; it did not open the panel
    expect(sql<{ key: string | null }>(`select s.key from appointments a left join appointment_statuses s on s.id = a.custom_status_id
                                         join contacts k on k.id = a.contact_id where k.first_name = 'Lee' and k.client_id = ${clientId}`)).toEqual([{ key: "on_the_way" }]);
    await main.getByRole("region", { name: "Saved lists" }).getByRole("link", { name: "On the way today" }).click();
    await expect(page).toHaveURL(/status=on_the_way/);
    await expect(main.getByRole("button", { name: /^Lee Other, .*, on the way$/ })).toBeVisible();
    await expect(main.getByLabel("Status", { exact: true })).toHaveValue("on_the_way");
    await checks(page, "the saved list at 1440", main);
    await shot(page, "list-saved-1440");
  });
});
