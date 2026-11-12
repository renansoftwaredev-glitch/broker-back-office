import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, localQuery } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task QF-7: QA-3 phase B's PUB-001 (passed), ported as an editor spec (Chromium, Firefox and WebKit, playwright.editors.config.ts): the
// public booking page's month grid by the keys (a week down and back, the month's last day as the edge), then a booking made with the
// keyboard alone, kept after a reload. This spec's own owner and HVAC client in Chicago, with a personal calendar open every day 8 to 6.
const CLIENT = "E2E Booking Editors";
const ownerEmail = "e2e-booking-editor-owner@example.com";
const MIN_FILL_MS = 3_000; // the page refuses a booking sent sooner after its load (EN368 #2)
let owner: Credentials;
let clientId = 0;
let calendarId = 0;
let link = "";

const sql = <T>(query: string) => localQuery<T>(query);
test.use({ timezoneId: "America/Chicago" }); // the business's zone: the page stays in it

// Tab until the focused element matches (reading what has focus, never moving it)
async function tabTo(page: Page, matches: (el: { text: string; day: string | null; id: string }) => boolean, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return { text: (a?.innerText ?? "").trim(), day: a?.getAttribute("data-day") ?? null, id: a?.id ?? "" };
    });
    if (matches(el)) return;
  }
  throw new Error("Tab never reached the element");
}
const focusedDay = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-day") ?? null);
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lastOfMonth = (day: string) => {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

test.describe("the public booking page", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const slug = sql<{ s: string }>(`update clients set booking_slug = 'e2e-booking-editors' where id = ${clientId} returning booking_slug as s`)[0]!.s;
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    calendarId = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
       values (${clientId}, 'Diagnostic visit', 'diagnostic-visit', 'personal', '${ownerId}', 60, 60, 0, 30, 'customer_address') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendarId}, '${ownerId}', ${schedule}) returning calendar_id`);
    link = `/b/${slug}/diagnostic-visit`;
  });
  test.beforeEach(() => {
    sql("delete from private.booking_hits returning id"); // every page of the run comes from this machine's one address
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("the month grid by the keys: a week down and back, and the arrow stops on the month's last day", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(link);
    await hydrated(page);
    await tabTo(page, (el) => el.day !== null); // the grid's one tab stop
    const from = (await focusedDay(page))!;
    await page.keyboard.press("ArrowDown");
    const week = plusDays(from, 7);
    expect(await focusedDay(page)).toBe(week.slice(0, 7) === from.slice(0, 7) ? week : from); // a week down, when that day is in the month
    await page.keyboard.press("ArrowUp");
    expect(await focusedDay(page)).toBe(from);
    for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
    expect(await focusedDay(page)).toBe(lastOfMonth(from));
  });

  test("a booking made with the keyboard alone, kept after a reload", async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(link);
    await hydrated(page);
    const loaded = Date.now();
    await tabTo(page, (el) => el.day !== null);
    const day = (await focusedDay(page))!;
    await page.keyboard.press("Enter");
    await expect(page.getByRole("grid").locator(`[data-day="${day}"]`)).toHaveAccessibleName(/, selected$/);
    let time = "";
    await tabTo(page, (el) => /^\d{1,2}:\d{2} (AM|PM)$/.test(el.text) && Boolean((time = el.text)));
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => el.text === `Continue with ${time}`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Your details" })).toBeFocused();
    const email = `kay.${browserName}@example.test`;
    await tabTo(page, (el) => el.id === "name");
    await page.keyboard.type("Kay Board");
    await page.keyboard.press("Tab");
    await page.keyboard.type("(773) 555-0142");
    await page.keyboard.press("Tab");
    await page.keyboard.type(email);
    await page.keyboard.press("Tab");
    await page.keyboard.type("2930 W Fenmore St, Chicago");
    await expect(page.getByLabel("Full name")).toHaveValue("Kay Board");
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(email);
    await page.waitForTimeout(Math.max(0, MIN_FILL_MS - (Date.now() - loaded)));
    await tabTo(page, (el) => el.text === "Book this time");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeFocused();

    // after a reload the time is taken: its day no longer offers it (or, when it was that day's last time, the day is no longer open)
    await page.reload();
    await hydrated(page);
    const dayButton = page.getByRole("grid").locator(`[data-day="${day}"]`);
    if ((await dayButton.getAttribute("aria-disabled")) !== "true") {
      await dayButton.click();
      await expect(dayButton).toHaveAccessibleName(/, selected$/);
      const times = page.getByRole("group", { name: /Morning|Afternoon|Evening/ });
      await expect(times.getByRole("button", { name: /^\d{1,2}:\d{2} (AM|PM)$/ }).first()).toBeVisible(); // the day's other times, named as the booked one was
      await expect(times.getByRole("button", { name: time, exact: true })).toHaveCount(0);
    }
    const booked = sql<{ status: string; booked_via: string; at: string }>(
      `select a.status, a.booked_via, to_char(a.starts_at at time zone 'America/Chicago', 'YYYY-MM-DD FMHH12:MI AM') as at
       from appointments a join contacts k on k.id = a.contact_id where a.calendar_id = ${calendarId} and k.email = '${email}'`,
    );
    expect(booked).toEqual([{ status: "booked", booked_via: "booking_page", at: `${day} ${time}` }]);
  });
});
