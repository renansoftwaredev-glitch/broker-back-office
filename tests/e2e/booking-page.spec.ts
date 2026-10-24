import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Task R5b-2: the public booking page /b/<client>/<calendar>. An HVAC client (Chicago) with a personal calendar for its owner: "Diagnostic
// visit", 60 minutes every hour from 8 to 6 every day, $89, at the customer's address, asking the pack's "Equipment type". A visitor in New
// York sees the times in Eastern Time (their zone, detected) and can change it; books with the keyboard only; is told a time was just taken
// and books one of the next ones; a phone typed and left is a "Started a booking" lead the owner sees with its task; every link that books
// nothing reads the same. axe at each step at 1440 and 375, nothing scrolls sideways at 375, every word passes claimProblems.
const CLIENT = "E2E Booking page";
const ownerEmail = "e2e-booking-owner@example.com";
let owner: Credentials;
let clientId: number;
let calendarId: number;
let ownerId: string;
let link: string;

const sql = <T>(query: string) => localQuery<T>(query);
// every robots line on the page (a move to the visitor's zone may leave the earlier render's head line beside the new one, the same words)
const robots = (page: Page) => page.locator('meta[name="robots"]').evaluateAll((metas) => [...new Set(metas.map((m) => m.getAttribute("content")))]);
const MIN_FILL_MS = 3_000; // the page refuses a booking sent sooner after its load (EN368 #2)
test.use({ timezoneId: "America/New_York" });

async function plainWords(page: Page) {
  expect(claimProblems(await page.locator("body").innerText())).toEqual([]);
}
async function at375(page: Page, what: string) {
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at 375 px`).toBe(true);
  await axe(page);
  await page.setViewportSize({ width: 1440, height: 900 });
}
// the page in the visitor's own zone: it loads in the business's, then moves to theirs
async function open(page: Page) {
  await page.goto(link);
  await expect(page).toHaveURL(/tz=America%2FNew_York/);
  await hydrated(page);
}
const firstOpenDay = (page: Page) => page.getByRole("grid").getByRole("button", { name: /, (open|selected)$/ }).first();
// the first open day after today, whose times start in the morning (today's may be over)
const wholeDay = (page: Page) => page.getByRole("grid").getByRole("button", { name: /^(?!Today)\w+day, .*, (open|selected)$/ }).first();
async function pickFirstTime(page: Page) {
  await firstOpenDay(page).click();
  const time = page.getByRole("group", { name: /Morning|Afternoon|Evening/ }).first().getByRole("button").first();
  const label = (await time.innerText()).trim();
  await time.click();
  await page.getByRole("button", { name: `Continue with ${label}` }).click();
  return label;
}
async function fillDetails(page: Page, who: { name: string; phone: string; email: string }) {
  await page.getByLabel("Full name").fill(who.name);
  await page.getByLabel("Mobile phone").fill(who.phone);
  await page.getByLabel("Email", { exact: true }).fill(who.email);
  await page.getByLabel("Address for the visit").fill("2930 W Fenmore St, Chicago");
}
// presses Tab (or `key`) until the focused element matches, at most `max` times
async function tabTo(page: Page, matches: (el: { tag: string; text: string; day: string | null; id: string; label: string }) => boolean, max = 60, key = "Tab") {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return { tag: a?.tagName ?? "", text: (a?.innerText ?? "").trim(), day: a?.getAttribute("data-day") ?? null, id: a?.id ?? "", label: a?.getAttribute("aria-label") ?? "" };
    });
    if (matches(el)) return;
  }
  throw new Error("Tab never reached the element");
}

test.describe.serial("the public booking page", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const slug = sql<{ s: string }>(`update clients set booking_slug = 'e2e-booking-page' where id = ${clientId} returning booking_slug as s`)[0]!.s;
    sql(`update locations set phone = '+13125550100' where client_id = ${clientId} returning id`);
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    const service = sql<{ id: number }>(`update services set price_cents = 8900 where client_id = ${clientId} and name = 'Diagnostic visit' returning id`)[0]!.id; // the HVAC pack's
    calendarId = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind, questions, description)
       values (${clientId}, 'Diagnostic visit', 'diagnostic-visit', 'personal', '${ownerId}', ${service}, 60, 60, 0, 30, 'customer_address', '{equipment_type}',
               'We find out why your heating or cooling is not working, then explain the fix and its price before any work starts.') returning id`,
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

  test("the page in the visitor's zone at 1440 and 375, the zone changed, then a booking with the keyboard only", async ({ page }) => {
    await open(page);
    await expect(page).toHaveTitle("Book Diagnostic visit · E2E Booking page");
    expect(await robots(page)).toEqual(["noindex, nofollow"]);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Diagnostic visit");
    await expect(page.getByText("$89, nothing to pay now")).toBeVisible();
    await expect(page.getByText("At your address")).toBeVisible();
    await expect(page.getByText("Times shown in Eastern Time", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Call E2E Booking page, (312) 555-0100" })).toBeVisible();
    await axe(page);
    await plainWords(page);
    await at375(page, "the times");
    // 8 AM in Chicago is 9 AM in New York: the first time of a day reads 9:00 AM
    await wholeDay(page).click();
    await expect(page.getByRole("group", { name: "Morning" }).getByRole("button").first()).toHaveText("9:00 AM");

    // the zone changed by hand: Chicago's own clock, applied with Show times
    await page.getByRole("button", { name: "Change the time zone, now Eastern Time" }).click();
    await page.getByLabel("Time zone").selectOption("America/Chicago");
    await expect(page).toHaveURL(/tz=America%2FNew_York/); // choosing is not applying (WCAG 3.2.2)
    await page.getByRole("button", { name: "Show times" }).click();
    await expect(page).toHaveURL(/tz=America%2FChicago/);
    await expect(page.getByText("Times shown in Central Time", { exact: true })).toBeVisible();
    await hydrated(page);
    await wholeDay(page).click();
    await expect(page.getByRole("group", { name: "Morning" }).getByRole("button").first()).toHaveText("8:00 AM");

    // fix round 1 (I2), the keyboard only: "change", two arrow keys through the zones (each a change event on Windows: nothing moves yet),
    // Show times; focus comes back to "change" and the zone is the new one. Then Next month and Previous month: focus stays on the arrow.
    await page.goto(`${link}?tz=America%2FNew_York`);
    await hydrated(page);
    await tabTo(page, (el) => el.text === "change");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Time zone")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByLabel("Time zone")).toBeFocused();
    await expect(page).toHaveURL(/tz=America%2FNew_York/);
    const chosen = await page.getByLabel("Time zone").inputValue();
    expect(chosen).not.toBe("America/New_York");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Show times" })).toBeFocused();
    // fix round 2 (n3): while the new times load (held back 3 s here), focus is already on "change", never on the page's body
    await page.route("**/*", async (route) => {
      if (route.request().headers()["rsc"]) await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.fallback();
    });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Change the time zone, now / })).toBeFocused({ timeout: 1_000 });
    await expect(page).toHaveURL(new RegExp(`tz=${encodeURIComponent(chosen)}`));
    await page.unrouteAll({ behavior: "wait" });
    await expect(page.getByRole("button", { name: /^Change the time zone, now / })).toBeFocused();
    const shown = await page.getByRole("heading", { level: 3 }).first().innerText();
    const focusedArrow = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    await tabTo(page, (el) => el.label === "Next month", 10, "Shift+Tab"); // back past the month's day
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 3 }).first()).not.toHaveText(shown);
    await expect.poll(focusedArrow).toMatch(/^(Next|Previous) month$/); // the arrow used, or the other when Next is now off
    const previous = page.getByRole("button", { name: "Previous month" });
    if (!(await previous.evaluate((el) => el === document.activeElement))) await page.keyboard.press("Shift+Tab"); // Next is still on
    await expect(previous).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 3 }).first()).toHaveText(shown);
    await expect.poll(focusedArrow).toMatch(/^(Next|Previous) month$/); // the arrow used, or the other when Next is now off

    // the keyboard only: Tab to the month's day, a week down with the arrow (when that day is in the month), Enter, Tab to its first time,
    // Enter, then Continue
    await page.goto(`${link}?tz=America%2FNew_York`);
    await hydrated(page);
    const loaded = Date.now();
    await tabTo(page, (el) => el.day !== null);
    const focused = () => page.evaluate(() => document.activeElement!.getAttribute("data-day")!);
    const from = await focused();
    await page.keyboard.press("ArrowDown");
    const week = new Date(Date.parse(`${from}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    const day = await focused();
    expect(day).toBe(week.slice(0, 7) === from.slice(0, 7) ? week : from);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("grid").locator(`[data-day="${day}"]`)).toHaveAccessibleName(/, selected$/);
    await tabTo(page, (el) => /^\d{1,2}:\d{2} (AM|PM)$/.test(el.text));
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => el.text.startsWith("Continue with"));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Your details" })).toBeFocused();
    // fix round 1 (m8): the honeypot is hidden from assistive tech, out of the tab order, and named so that nothing fills it
    const trap = page.locator("#bk-leave-empty");
    await expect(trap).toHaveAttribute("tabindex", "-1");
    await expect(trap).toHaveAttribute("autocomplete", "off");
    expect(await trap.evaluate((el) => el.closest('[aria-hidden="true"]') !== null)).toBe(true);
    expect(await trap.getAttribute("name")).not.toMatch(/web|url|site|name|mail|phone|address/i);
    await axe(page);
    await plainWords(page);
    await at375(page, "the details");
    await tabTo(page, (el) => el.id === "name");
    await page.keyboard.type("Kay Board");
    await page.keyboard.press("Tab");
    await page.keyboard.type("(773) 555-0142");
    await page.keyboard.press("Tab");
    await page.keyboard.type("kay@example.test");
    await page.keyboard.press("Tab");
    await page.keyboard.type("2930 W Fenmore St, Chicago");
    await tabTo(page, (el) => el.id === "reminders");
    await page.keyboard.press("Space");
    await expect(page.getByLabel(/Text me about this appointment/)).toBeChecked();
    await expect(page.getByLabel(/Send me offers and news/)).not.toBeChecked();
    await page.waitForTimeout(Math.max(0, MIN_FILL_MS - (Date.now() - loaded)));
    await tabTo(page, (el) => el.text === "Book this time");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeFocused();
    await expect(page.getByText("By text and email")).toBeVisible();
    await expect(page.getByText("2930 W Fenmore St, Chicago")).toBeVisible();
    await axe(page);
    await plainWords(page);
    await at375(page, "the booked step");
    const booked = sql<{ booked_via: string; timezone: string; n: number }>(
      `select booked_via, timezone, (select count(*)::int from consents c where c.contact_id = a.contact_id) as n from appointments a where a.calendar_id = ${calendarId}`,
    );
    expect(booked).toEqual([{ booked_via: "booking_page", timezone: "America/New_York", n: 1 }]);
  });

  test("a time taken meanwhile: the visitor is told so, offered the next times, and books one with the details kept", async ({ page }) => {
    await open(page);
    const loaded = Date.now();
    await pickFirstTime(page);
    await fillDetails(page, { name: "Tia Late", phone: "(773) 555-0143", email: "tia@example.test" });
    // someone else takes that very time
    sql(`with k as (insert into contacts (client_id, first_name) values (${clientId}, 'Someone') returning id)
         insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id, booked_via)
         select ${clientId}, k.id, 'Taken', f.starts_at, f.starts_at + interval '1 hour', ${calendarId}, '${ownerId}', 'staff'
         from k, (select min(starts_at) as starts_at from calendar_slots_service(${calendarId}, now(), now() + interval '30 days', 'America/New_York') where starts_at is not null) f
         returning id`);
    await page.waitForTimeout(Math.max(0, MIN_FILL_MS - (Date.now() - loaded)));
    await page.getByRole("button", { name: "Book this time" }).click();
    const told = page.getByRole("alert").filter({ hasText: "That time was just taken; here are the next ones." });
    await expect(told).toBeVisible();
    await axe(page);
    await at375(page, "the next times");
    await told.getByRole("button").first().click();
    await expect(page.getByLabel("Full name")).toHaveValue("Tia Late");
    await page.getByRole("button", { name: "Book this time" }).click();
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeVisible();
  });

  test("a phone typed and left is a Started a booking lead the owner sees, with its task", async ({ page, browser }) => {
    await open(page);
    await pickFirstTime(page);
    await page.getByLabel("Full name").fill("Lee Left");
    await page.getByLabel("Mobile phone").fill("(773) 555-0144");
    await page.getByLabel("Email", { exact: true }).focus(); // the phone field is left
    await expect.poll(() => sql<{ n: number }>(`select count(*)::int as n from contacts where client_id = ${clientId} and phone = '+17735550144'`)[0]!.n, { timeout: 10_000 }).toBe(1);

    const team = await browser.newPage();
    await loginWithMfa(team, owner);
    const contactId = sql<{ id: number }>(`select id from contacts where client_id = ${clientId} and phone = '+17735550144'`)[0]!.id;
    await team.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(team);
    await expect(team.getByText("Started a booking", { exact: true }).first()).toBeVisible();
    await expect(team.getByText("Started a booking on Diagnostic visit: follow up if they do not book")).toBeVisible();
    await expect(team.getByText("Started a booking on Diagnostic visit and has not chosen a time yet.")).toBeVisible();
    await team.close();
  });

  test("Settings: Copy link copies the page's real link; letting search engines list the page changes its robots line", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/calendars`);
    await hydrated(page);
    const row = page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name: "Diagnostic visit", exact: true }) });
    await expect(row.getByRole("link", { name: /\/b\/e2e-booking-page\/diagnostic-visit$/ })).toBeVisible();
    await row.getByRole("button", { name: "Copy link to Diagnostic visit" }).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText("Diagnostic visit: booking link copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^https?:\/\/[^/]+\/b\/e2e-booking-page\/diagnostic-visit$/);
    await row.getByRole("button", { name: "Edit Diagnostic visit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Diagnostic visit" });
    await edit.getByRole("button", { name: "Next" }).click();
    await edit.getByRole("button", { name: "Next" }).click();
    await expect(edit.getByText("Step 3 of 3 · Booking rules")).toBeVisible();
    await expect(edit.getByLabel("Save people who start a booking as leads")).toBeChecked();
    await expect(edit.getByLabel("Equipment type")).toBeChecked();
    await axe(page);
    await edit.getByLabel("Let search engines list this page").check();
    await edit.getByRole("button", { name: "Save calendar" }).click();
    await expect(edit).toBeHidden();
    await page.goto(link);
    await expect.poll(() => robots(page)).toEqual(["index, follow"]);
    sql(`update calendars set search_listed = false where id = ${calendarId} returning id`);
  });

  test("every link that books nothing reads the same", async ({ page }) => {
    const off = sql<{ id: number }>(`insert into calendars (client_id, name, slug, type, owner_user_id, active) values (${clientId}, 'Old', 'old', 'personal', '${ownerId}', false) returning id`)[0]!.id;
    const pages: string[] = [];
    for (const path of ["/b/no-such-business/diagnostic-visit", `${link.replace("diagnostic-visit", "no-such-calendar")}`, `${link.replace("diagnostic-visit", "old")}`, `${link.replace("diagnostic-visit", "book-a-visit")}`]) {
      const answer = await page.goto(path);
      expect(answer?.status(), path).toBe(404);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("This booking page is not available");
      pages.push(await page.locator("main").innerText());
    }
    expect(new Set(pages).size).toBe(1);
    await axe(page);
    await at375(page, "the page that is not available");
    sql(`delete from calendars where id = ${off} returning id`);
  });
});
