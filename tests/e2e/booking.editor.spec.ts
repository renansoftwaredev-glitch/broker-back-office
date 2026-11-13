import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, localQuery } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task QF-7: QA-3 phase B's PUB-001 (passed), ported as an editor spec (Chromium, Firefox and WebKit, playwright.editors.config.ts): the
// public booking page's month grid by the keys (a week and back, Home and End, the month's last day as the edge), then a booking made
// with the keyboard alone, kept after a reload. This spec's own owner and HVAC client in Chicago, with personal calendars open every day
// 8 to 6.
const CLIENT = "E2E Booking Editors";
const ownerEmail = "e2e-booking-editor-owner@example.com";
const MIN_FILL_MS = 3_000; // the page refuses a booking sent sooner after its load (EN368 #2)
let owner: Credentials;
let clientId = 0;
let calendarId = 0;
let link = "";
let gridCalendarId = 0;
let gridLink = "";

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
const inMonthOf = (day: string, other: string) => other.slice(0, 7) === day.slice(0, 7);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 is Sunday
// where a key that moves n days goes: the grid refuses a move out of the month
const keyTo = (day: string, n: number) => (inMonthOf(day, plusDays(day, n)) ? plusDays(day, n) : day);
// The grid calendar's first open day, set by its notice: that day's midnight in Chicago, so its 8 am is the first open time (every day is open
// 8 to 6). "early": tomorrow, or the next month's 1st when tomorrow is in its month's last 7 days. "late": tomorrow when it is in its month's
// last 7 days, else the first of them. Both within the calendar's 30 days and the notice's limit of 30 days.
function pinStart(start: "early" | "late"): string {
  const today = sql<{ d: string }>(`select (now() at time zone 'America/Chicago')::date::text as d`)[0]!.d;
  const tomorrow = plusDays(today, 1);
  const lastWeek = plusDays(lastOfMonth(tomorrow), -6);
  const day = start === "early" ? (tomorrow < lastWeek ? tomorrow : plusDays(lastOfMonth(tomorrow), 1)) : tomorrow < lastWeek ? lastWeek : tomorrow;
  sql(`update calendars set min_notice_min = ceil(extract(epoch from ('${day}'::timestamp at time zone 'America/Chicago' - now())) / 60) where id = ${gridCalendarId} returning id`);
  return day;
}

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
    // the grid tests' own calendar, the same hours: its notice pins the first open day (pinStart)
    gridCalendarId = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
       values (${clientId}, 'Grid visit', 'grid-visit', 'personal', '${ownerId}', 60, 60, 0, 30, 'customer_address') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${gridCalendarId}, '${ownerId}', ${schedule}) returning calendar_id`);
    gridLink = `/b/${slug}/grid-visit`;
  });
  test.beforeEach(() => {
    sql("delete from private.booking_hits returning id"); // every page of the run comes from this machine's one address
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  // The grid starts on its first open day, pinned (review I1) so the test reads the same on every day of the month: "early" is a day where a
  // week down stays in the month, "late" one of the month's last 7 days, where it leaves it
  for (const start of ["early", "late"] as const) {
    test(`the month grid by the keys from a day ${start} in its month: a week and back, Home and End, and the arrow stops on the month's last day`, async ({ page }) => {
      const from = pinStart(start);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${gridLink}?month=${from.slice(0, 7)}`);
      await hydrated(page);
      await tabTo(page, (el) => el.day !== null); // the grid's one tab stop
      expect(await focusedDay(page)).toBe(from);
      // a week the way that stays in the month, then back: from - 7 is in the month whenever from + 7 is not
      const [there, back, step] = inMonthOf(from, plusDays(from, 7)) ? (["ArrowDown", "ArrowUp", 7] as const) : (["ArrowUp", "ArrowDown", -7] as const);
      await page.keyboard.press(there);
      expect(await focusedDay(page)).toBe(plusDays(from, step));
      await page.keyboard.press(back);
      expect(await focusedDay(page)).toBe(from);
      // Home and End: the week's Sunday and Saturday, or no move when that day is in another month
      const home = keyTo(from, -weekday(from));
      await page.keyboard.press("Home");
      expect(await focusedDay(page)).toBe(home);
      await page.keyboard.press("End");
      expect(await focusedDay(page)).toBe(keyTo(home, 6 - weekday(home)));
      for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
      expect(await focusedDay(page)).toBe(lastOfMonth(from));
    });
  }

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
