import { expect, type Page, test } from "@playwright/test";
import { MONTH_TITLE, stepMonth } from "@/lib/booking/words";
import { claimProblems } from "@/lib/funding/claims";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Task R5b-3: after a booking. An HVAC client (Chicago) with its owner's personal calendar "Diagnostic visit" (60 minutes every hour, 8 to
// 6 every day, at 12 Main St). The booked step's Add to calendar (Google Calendar's link, a calendar file) and its reschedule and cancel
// links; a reschedule with the keyboard only at 375; a cancel inside the calendar's window and the message with Call past it; the one
// "This link has expired" page for every link that can do nothing; a one-time link sent from a contact's Book dialog and one copied from
// Settings that books once; the embed code, and the page booked inside another site's frame. axe at 1440 and 375 throughout.
const CLIENT = "E2E Booking after";
const ownerEmail = "e2e-booking-after-owner@example.com";
const TOKEN = /[A-Za-z0-9_-]{43}$/;
let owner: Credentials;
let clientId: number;
let calendarId: number;
let link: string;
let firstLinks: { reschedule: string; cancel: string };

const sql = <T>(query: string) => localQuery<T>(query);
const MIN_FILL_MS = 3_000;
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
async function tabTo(page: Page, matches: (el: { tag: string; text: string; day: string | null; id: string; label: string; pressed: string | null }) => boolean, max = 80, key = "Tab") {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return {
        tag: a?.tagName ?? "", text: (a?.innerText ?? "").trim(), day: a?.getAttribute("data-day") ?? null, id: a?.id ?? "", label: a?.getAttribute("aria-label") ?? "",
        pressed: a?.getAttribute("aria-pressed") ?? null,
      };
    });
    if (matches(el)) return;
  }
  throw new Error("Tab never reached the element");
}
// Enter on "Next month" (focused), then waits for that month: it comes from the server, and a Tab before it lands in the month still shown
// (2026-10-30: Tab reached October 31, the booking's own day, then November came). Focus is then on an arrow that is on, never the body.
async function nextMonthCame(page: Page, from: string) {
  await page.keyboard.press("Enter");
  await expect(page.getByRole("grid")).toHaveAccessibleName(MONTH_TITLE(stepMonth(from, 1)));
  const arrow = () => page.evaluate(() => {
    const a = document.activeElement as HTMLButtonElement | null;
    return a && !a.disabled ? a.getAttribute("aria-label") : null;
  });
  await expect.poll(arrow).toMatch(/^(Next|Previous) month$/);
}
// Books the first free time of the page (`root`: the page, or the frame it is shown in) as a new visitor; returns the time's label.
async function bookFirst(root: Page | ReturnType<Page["frameLocator"]>, who: { name: string; phone: string; email: string }, loaded: number) {
  await root.getByRole("grid").getByRole("button", { name: /, (open|selected)$/ }).first().click();
  const time = root.getByRole("group", { name: /Morning|Afternoon|Evening/ }).first().getByRole("button").first();
  const label = (await time.innerText()).trim();
  await time.click();
  await root.getByRole("button", { name: `Continue with ${label}` }).click();
  await root.getByLabel("Full name").fill(who.name);
  await root.getByLabel("Mobile phone").fill(who.phone);
  await root.getByLabel("Email", { exact: true }).fill(who.email);
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_FILL_MS - (Date.now() - loaded))));
  await root.getByRole("button", { name: "Book this time" }).click();
  await expect(root.getByRole("heading", { name: "You're booked" })).toBeVisible();
  return label;
}
async function openPage(page: Page, path = link) {
  await page.goto(path);
  await expect(page).toHaveURL(/tz=America%2FNew_York/);
  await hydrated(page);
  return Date.now();
}
const expiredPage = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link has expired");
  return page.locator("main").innerText();
};

test.describe.serial("after a booking", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const slug = sql<{ s: string }>(`update clients set booking_slug = 'e2e-booking-after' where id = ${clientId} returning booking_slug as s`)[0]!.s;
    sql(`update locations set phone = '+13125550100' where client_id = ${clientId} returning id`);
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    calendarId = sql<{ id: number }>(
      // changes online until the visit starts, so a booking for today or tomorrow can still be moved (the window is its own test)
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind, location_text, change_hours)
       values (${clientId}, 'Diagnostic visit', 'diagnostic-visit', 'personal', '${ownerId}', 60, 60, 0, 30, 'in_person', '12 Main St, Chicago', 0) returning id`,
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

  test("the booked step: Add to calendar, then the booking's reschedule and cancel links, at 1440 and 375", async ({ page }) => {
    const loaded = await openPage(page);
    await bookFirst(page, { name: "Ann Lee", phone: "(773) 555-0181", email: "ann.after@example.test" }, loaded);
    const startsAt = sql<{ at: string }>(`select to_char(starts_at at time zone 'UTC', 'YYYYMMDD"T"HH24MISS"Z"') as at from appointments where calendar_id = ${calendarId}`)[0]!.at;
    const added = page.getByRole("region", { name: "Add to calendar" });
    const google = new URL((await added.getByRole("link", { name: "Google Calendar" }).getAttribute("href"))!);
    expect(google.origin + google.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(google.searchParams.get("dates")).toMatch(new RegExp(`^${startsAt}/\\d{8}T\\d{6}Z$`));
    expect(google.searchParams.get("text")).toBe(`Diagnostic visit with ${CLIENT}`);
    expect(google.searchParams.get("location")).toBe("12 Main St, Chicago");
    const file = added.getByRole("link", { name: "Apple, Outlook or another calendar (.ics)" });
    await expect(file).toHaveAttribute("download", "booking.ics");
    const ics = decodeURIComponent((await file.getAttribute("href"))!.replace(/^data:text\/calendar;charset=utf-8,/, ""));
    expect(ics).toContain(`\r\nDTSTART:${startsAt}\r\n`);
    expect(ics).toContain(`\r\nSUMMARY:Diagnostic visit with ${CLIENT}\r\n`);
    expect(ics).toContain("\r\nLOCATION:12 Main St\\, Chicago\r\n");
    expect(ics).toMatch(/\r\nUID:[0-9a-f]{32}@/);
    expect(ics).not.toContain("ann.after@example.test"); // nothing of the booker but what they see
    const changes = page.getByRole("region", { name: "Changes" });
    await expect(changes).toContainText("You can reschedule or cancel online until it starts.");
    const reschedule = (await changes.getByRole("link", { name: "Reschedule" }).getAttribute("href"))!;
    const cancel = (await changes.getByRole("link", { name: "Cancel booking" }).getAttribute("href"))!;
    expect(reschedule).toMatch(new RegExp(`^/b/reschedule/${TOKEN.source}`));
    expect(cancel).toBe(reschedule.replace("/reschedule/", "/cancel/"));
    firstLinks = { reschedule, cancel };
    await axe(page);
    await plainWords(page);
    await at375(page, "the booked step");
  });

  test("reschedule with the keyboard only at 375: the same times in the booker's zone, then moved", async ({ browser }) => {
    // opened from a browser in another zone (the link went by text, the booker travels): the page keeps the zone they booked in
    const away = await browser.newContext({ timezoneId: "America/Los_Angeles", viewport: { width: 1440, height: 900 } }); // axe needs a context's page
    const page = await away.newPage();
    const before = sql<{ starts_at: string }>(`select starts_at::text from appointments where calendar_id = ${calendarId}`)[0]!.starts_at;
    await page.goto(firstLinks.reschedule);
    await hydrated(page);
    await expect(page).toHaveTitle("Reschedule your booking");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Diagnostic visit");
    await expect(page.getByText("Your booking now")).toBeVisible();
    await expect(page.getByText("Times shown in Eastern Time", { exact: true })).toBeVisible(); // the booker's zone, kept
    await expect(page.getByRole("heading", { name: "Pick a new day and time" })).toBeVisible();
    await axe(page);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    await plainWords(page);
    // Tab to the month's day, Enter, Tab to a time other than the booking's own (the list offers it, C210), Enter, Continue, then the move
    const own = sql<{ day: string; time: string }>(`select to_char(starts_at at time zone 'America/New_York', 'YYYY-MM-DD') as day,
      to_char(starts_at at time zone 'America/New_York', 'FMHH12:MI AM') as time from appointments where calendar_id = ${calendarId}`)[0]!;
    let day = null as string | null;
    await tabTo(page, (el) => (day = el.day) !== null);
    // review m10: late in the afternoon the booking's own day offers only its own time, so the move always goes to another day: the next
    // one, or the next month's first open day when the booking is on the month's last day
    if (day === own.day) {
      await page.keyboard.press("ArrowRight");
      day = await page.evaluate(() => document.activeElement?.getAttribute("data-day") ?? null);
      if (day === own.day) {
        await tabTo(page, (el) => el.label === "Next month", 80, "Shift+Tab");
        await nextMonthCame(page, own.day.slice(0, 7));
        await tabTo(page, (el) => (day = el.day) !== null);
      }
    }
    expect(day).not.toBe(own.day);
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => /^\d{1,2}:\d{2} (AM|PM)$/.test(el.text) && !(day === own.day && el.text === own.time));
    const label = await page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim());
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => el.text.startsWith("Continue with"));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Check the new time" })).toBeFocused();
    await axe(page);
    await tabTo(page, (el) => el.text === `Move my booking to ${label}`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Your booking is moved" })).toBeFocused();
    await expect(page.getByRole("region", { name: "Add to calendar" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    await plainWords(page);
    const after = sql<{ starts_at: string; timezone: string; status: string; eastern: string }>(
      `select starts_at::text, timezone, status, to_char(starts_at at time zone 'America/New_York', 'FMHH12:MI AM') as eastern from appointments where calendar_id = ${calendarId}`,
    );
    expect(after).toHaveLength(1);
    expect(after[0]!.starts_at).not.toBe(before);
    expect(after[0]).toMatchObject({ timezone: "America/New_York", status: "booked", eastern: label }); // the time picked, read in Eastern
    await away.close();
  });

  // The month's edge with the keyboard only, whatever today is (the reschedule above takes this path only on a month's last day): from the
  // month before the window's last one, the arrow stops on the month's last day; out of the grid and back in (the day takes focus again),
  // then Next month: the last month shows, focus goes to Previous month (Next is now off; never the body, WCAG 2.4.3) and Tab reaches that
  // month's first day (every day is open). 2026-10-30: after a day took focus again, the new month had no tab stop and Tab skipped the grid.
  test("the month's edge with the keyboard only: the arrow stops on the last day, Next month to the window's last month", async ({ page }) => {
    const last = localDate(new Date(Date.now() + (30 + 1) * 86_400_000), "America/New_York").slice(0, 7); // max_days_ahead 30, read as pageMonth does
    const month = stepMonth(last, -1);
    await page.goto(`${link}?month=${month}&tz=America%2FNew_York`);
    await hydrated(page);
    await expect(page.getByRole("grid")).toHaveAccessibleName(MONTH_TITLE(month));
    const focusedDay = () => page.evaluate(() => document.activeElement?.getAttribute("data-day") ?? null);
    await tabTo(page, (el) => el.day !== null);
    for (let i = 0; i < 31; i++) await page.keyboard.press("ArrowRight");
    expect(await focusedDay()).toBe(addDays(`${last}-01`, -1));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    expect(await focusedDay()).toBe(addDays(`${last}-01`, -1));
    await tabTo(page, (el) => el.label === "Next month", 5, "Shift+Tab");
    await nextMonthCame(page, month);
    await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Previous month" })).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await focusedDay()).toBe(`${last}-01`);
  });

  test("cancel inside the calendar's window; past it, the calendar's message and the Call button", async ({ page }) => {
    await page.goto(firstLinks.cancel);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cancel your booking");
    await expect(page.getByRole("link", { name: "Pick a new time instead" })).toHaveAttribute("href", firstLinks.reschedule);
    await axe(page);
    await plainWords(page);
    await at375(page, "the cancel page");
    await page.getByRole("button", { name: "Cancel my booking" }).click();
    await expect(page.getByRole("heading", { name: "Your booking is cancelled" })).toBeFocused();
    await expect(page.getByRole("status")).toContainText(`${CLIENT} knows you will not be coming.`);
    expect(sql<{ status: string; cancel_reason: string }>(`select status, cancel_reason from appointments where calendar_id = ${calendarId}`)).toEqual([
      { status: "cancelled", cancel_reason: "Cancelled by the customer" },
    ]);
    await axe(page);

    // a second booking, then the calendar allows changes online only until 30 days before: its links show the message and Call
    const loaded = await openPage(page);
    await bookFirst(page, { name: "Bo Day", phone: "(773) 555-0182", email: "bo.after@example.test" }, loaded);
    const cancel = (await page.getByRole("region", { name: "Changes" }).getByRole("link", { name: "Cancel booking" }).getAttribute("href"))!;
    sql(`update calendars set change_hours = 720, change_message = 'Changes this close to the visit: please call us.' where id = ${calendarId} returning id`);
    for (const path of [cancel, cancel.replace("/cancel/", "/reschedule/")]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("This booking can no longer be changed online");
      await expect(page.getByText("Changes this close to the visit: please call us.")).toBeVisible();
      await expect(page.getByRole("link", { name: `Call ${CLIENT}, (312) 555-0100` })).toHaveAttribute("href", "tel:+13125550100");
      await expect(page.getByRole("button", { name: "Cancel my booking" })).toHaveCount(0);
      await axe(page);
      await at375(page, "a change past the window");
    }
    expect(sql<{ n: number }>(`select count(*)::int as n from appointments where calendar_id = ${calendarId} and status = 'booked'`)[0]!.n).toBe(1);
    sql(`update calendars set change_hours = 0, change_message = null where id = ${calendarId} returning id`);
  });

  test("every link that can do nothing reads the same expired page, never framed or indexed", async ({ page, request }) => {
    const unknown = "Z".repeat(43);
    const pages: string[] = [];
    for (const kind of ["t", "confirm", "cancel", "reschedule"]) {
      pages.push(await expiredPage(page, `/b/${kind}/${unknown}`));
      const headers = (await request.get(`/b/${kind}/${unknown}`)).headers();
      expect(headers["x-robots-tag"], kind).toBe("noindex, nofollow");
      expect(headers["content-security-policy"], kind).toContain("frame-ancestors 'none'");
    }
    pages.push(await expiredPage(page, "/b/reschedule/short"));
    expect(new Set(pages).size).toBe(1);
    await expect(page.getByRole("link", { name: /^Call / })).toHaveCount(0); // a link nobody holds names no business
    await axe(page);
    await at375(page, "the expired page");
    // a link of the business (the cancelled booking's) reads the same, with its Call button
    await expiredPage(page, firstLinks.reschedule);
    await expect(page.getByText("To change or confirm a booking, contact the business.")).toBeVisible();
    await expect(page.getByRole("link", { name: `Call ${CLIENT}, (312) 555-0100` })).toBeVisible();
  });

  // QA-1 C22: a business with a long name (the demo's "Northside Heating & Air (Demo)"): its Call button wraps inside the card at 390 px on the
  // used-up cancel and reschedule links and on a one-time link whose calendar is switched off, never past it
  test("QA-1 C22: the Call button of a link that can do nothing wraps inside its card at 390 px", async ({ page }) => {
    const long = `${CLIENT} Heating and Air Conditioning (Demo)`;
    sql(`update clients set name = '${long}' where id = ${clientId} returning id`);
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      for (const path of [firstLinks.cancel, firstLinks.reschedule]) {
        await expiredPage(page, path);
        const call = page.getByRole("link", { name: `Call ${long}, (312) 555-0100` });
        await expect(call, path).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} scrolls sideways`).toBe(true);
        const [button, card] = await Promise.all([call.boundingBox(), page.locator("main section").boundingBox()]);
        expect(button!.x + button!.width, path).toBeLessThanOrEqual(card!.x + card!.width);
        await axe(page);
      }
    } finally {
      sql(`update clients set name = '${CLIENT}' where id = ${clientId} returning id`);
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("a one-time link sent from a contact's Book dialog, and one copied from Settings that books once", async ({ page, context, browser }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const nia = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, email) values (${clientId}, 'Nia', 'Park', 'nia.after@example.test') returning id`)[0]!.id;
    await loginWithMfa(page, owner);
    const agency = sql<{ id: number }>(`select agency_id as id from clients where id = ${clientId}`)[0]!.id;
    sql(`update agencies set is_demo = true where id = ${agency} returning id`); // messages are recorded, never sent
    try {
      await page.goto(`/clients/${clientId}/contacts/${nia}`);
      await hydrated(page);
      const section = page.getByRole("region", { name: "Appointments" });
      await section.getByRole("button", { name: "Book appointment" }).click();
      const dialog = page.getByRole("dialog", { name: "Book an appointment for Nia Park" });
      const once = dialog.getByRole("region", { name: "Send a one-time link" });
      await expect(once).toContainText("Or let Nia Park pick a time on this calendar's page");
      await axe(page);
      await once.getByRole("button", { name: "By email" }).click();
      await expect(dialog).toBeHidden();
      await expect(section.getByRole("status").first()).toHaveText("Sent Nia Park a one-time link by email. It books one time within 7 days.");
      const sent = sql<{ body: string; status: string }>(`select body, status from messages where contact_id = ${nia}`);
      expect(sent).toEqual([{ status: "demo", body: expect.stringContaining("pick a time that suits you here: [booking link]") }]);
      expect(sql<{ n: number }>(`select count(*)::int as n from private.booking_once where contact_id = ${nia}`)[0]!.n).toBe(1);
    } finally {
      sql(`update agencies set is_demo = false where id = ${agency} returning id`);
    }

    await page.goto(`/clients/${clientId}/settings/calendars`);
    await hydrated(page);
    const row = page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name: "Diagnostic visit", exact: true }) });
    await row.getByRole("button", { name: "More for Diagnostic visit" }).click();
    await page.getByRole("menuitem", { name: "Copy one-time link" }).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText("Diagnostic visit: one-time link copied. It books one time within 7 days.");
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url).toMatch(new RegExp(`^https?://[^/]+/b/t/${TOKEN.source}`));

    const stranger = await browser.newContext({ timezoneId: "America/New_York" }); // axe needs a context's page
    const visitor = await stranger.newPage();
    const path = new URL(url).pathname;
    const loaded = await openPage(visitor, path);
    await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Diagnostic visit");
    await axe(visitor);
    await at375(visitor, "a one-time link's page");
    await bookFirst(visitor, { name: "Cy Once", phone: "(773) 555-0183", email: "cy.once@example.test" }, loaded);
    await expiredPage(visitor, path);
    await expect(visitor.getByRole("link", { name: `Call ${CLIENT}, (312) 555-0100` })).toBeVisible();
    // QA-1 C22: the spent one-time link's Call button stays inside its card at 390 px too
    await visitor.setViewportSize({ width: 390, height: 844 });
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the spent one-time link scrolls sideways").toBe(true);
    const [call, card] = await Promise.all([visitor.getByRole("link", { name: /^Call / }).boundingBox(), visitor.locator("main section").boundingBox()]);
    expect(call!.x + call!.width).toBeLessThanOrEqual(card!.x + card!.width);
    await stranger.close();
  });

  test("the embed code, and the page booked inside another site's frame", async ({ page, context, browser, request }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/calendars`);
    await hydrated(page);
    const row = page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name: "Diagnostic visit", exact: true }) });
    await row.getByRole("button", { name: "Copy embed code for Diagnostic visit" }).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText("Diagnostic visit: embed code copied. Paste it into a page of the business's website.");
    const snippet = await page.evaluate(() => navigator.clipboard.readText());
    expect(snippet).toMatch(new RegExp(`^<iframe src="https?://[^"]+${link}" title="Book Diagnostic visit" loading="lazy" style="width:100%;min-height:760px;border:0"></iframe>$`));
    // only a calendar's own page may be framed by another site
    expect((await request.get(link)).headers()["content-security-policy"]).toContain("frame-ancestors *");
    expect((await request.get(`/b/t/${"Z".repeat(43)}`)).headers()["content-security-policy"]).toContain("frame-ancestors 'none'");

    // the business's own site (another origin) with the snippet pasted in: the page books inside the frame, with no cookie of its own.
    // The test app is on this machine, so Chromium's Local Network Access checks would block a public site's frame of it
    // (ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS): the site is https (a secure context) and allowed to reach it. A live app is public.
    const site = await browser.newContext({ timezoneId: "America/New_York", permissions: ["local-network-access"] });
    const visitor = await site.newPage();
    await visitor.route("https://embed.example.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><head><title>Northside</title></head><body><h1>Book with us</h1>${snippet}</body></html>` }),
    );
    await visitor.goto("https://embed.example.test/book");
    const frame = visitor.frameLocator("iframe");
    await expect(frame.getByRole("heading", { level: 1 })).toHaveText("Diagnostic visit");
    await expect(frame.getByText("Times shown in Eastern Time", { exact: true })).toBeVisible();
    await bookFirst(frame, { name: "Dee Frame", phone: "(773) 555-0184", email: "dee.frame@example.test" }, Date.now());
    expect(await site.cookies()).toEqual([]);
    expect(sql<{ n: number }>(`select count(*)::int as n from appointments a join contacts k on k.id = a.contact_id where k.email = 'dee.frame@example.test'`)[0]!.n).toBe(1);
    // fix round 1 (I1): the booked step's change links open in a new tab (their pages are never framed), so they work from the embed too
    const [moving] = await Promise.all([site.waitForEvent("page"), frame.getByRole("region", { name: "Changes" }).getByRole("link", { name: "Reschedule" }).click()]);
    await expect(moving).toHaveURL(new RegExp(`/b/reschedule/${TOKEN.source}`));
    await expect(moving.getByRole("heading", { name: "Pick a new day and time" })).toBeVisible();
    await site.close();
  });
});
