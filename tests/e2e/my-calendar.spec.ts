import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { startCalendarMock } from "../integration/mocks/calendar";
import { GOOGLE_MOCK_PORT, GOOGLE_TEST_CLIENT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Task R5c-3: Settings → My calendar, a person's own Google Calendar. An HVAC client (Chicago) with an owner and a staff member; the staff
// member's personal "Video consult" (a video call, 60 minutes every hour all week). At 375 px with the keyboard only, the staff member reads
// what it does, connects their own Google (the Google mock's page: Allow), reads it connected, then broken ("Fix this"), and disconnects it;
// axe at each state, nothing scrolls sideways at 375 and 390, every word passes claimProblems. Then, with their Google connected, a visitor
// books the video consult on its public page and the booked step shows its Google Meet link (D22).
const CLIENT = "E2E My calendar";
const ownerEmail = "e2e-mycal-owner@example.com";
const staffEmail = "e2e-mycal-staff@example.com";
const MINE = "sam.own@gmail.example.test";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r5c-3"; // the ledger's design record: never staged
let owner: Credentials;
let staff: Credentials;
let clientId: number;
let staffId: string;
let link: string;

const sql = <T>(query: string) => localQuery<T>(query);
const settings = () => `/clients/${clientId}/settings/my-calendar`;
const mine = (page: Page) => page.getByRole("region", { name: "Your Google Calendar" });
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function narrow(page: Page, width: number, what: string) {
  await page.setViewportSize({ width, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at ${width} px`).toBe(true);
  await axe(page);
}
const plainWords = async (page: Page) => expect(claimProblems(await page.getByRole("main").innerText())).toEqual([]);
// presses Tab until the focused element's text matches, at most `max` times
async function tabTo(page: Page, text: string, max = 80) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    if ((await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() ?? "")) === text) return;
  }
  throw new Error(`Tab never reached ${text}`);
}
async function visitor(browser: Browser) {
  const context = await browser.newContext({ timezoneId: "America/Chicago" });
  return { context, page: await context.newPage() };
}

test.describe.serial("my calendar", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const member = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: member.password, totpSecret: await enrollTotp(staffEmail, member.password) };
    staffId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${staffEmail}'`)[0]!.id;
    const slug = sql<{ s: string }>(`update clients set booking_slug = 'e2e-my-calendar' where id = ${clientId} returning booking_slug as s`)[0]!.s;
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${staffId}', 'Week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '00:00', '24:00' from generate_series(0, 6) d returning id`);
    const calendar = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
       values (${clientId}, 'Video consult', 'video-consult', 'personal', '${staffId}', 60, 60, 0, 30, 'video') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendar}, '${staffId}', ${schedule}) returning calendar_id`);
    link = `/b/${slug}/video-consult`;
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("at 375 with the keyboard only: connect my Google, read it connected, then broken, then disconnect it", async ({ page }) => {
    test.setTimeout(180_000);
    const google = await startCalendarMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    try {
      google.consent = "page"; // Google's own page, with its Allow and Cancel
      google.accountEmail = MINE;
      await page.setViewportSize({ width: 375, height: 812 });
      await loginWithMfa(page, staff);
      await page.goto(settings());
      await hydrated(page);
      await expect(page.getByRole("heading", { name: "My calendar", level: 2 })).toBeVisible();
      await expect(mine(page)).toContainText("Not connected.");
      await expect(mine(page)).toContainText("Until you connect your own, your bookings are not added to any Google Calendar");
      await narrow(page, 375, "My calendar, not connected");
      await plainWords(page);
      await shot(page, "my-calendar-none-375");

      // the keyboard alone: Connect my Google, then Google's Allow
      await page.locator("body").click({ position: { x: 1, y: 1 } });
      await tabTo(page, "Connect my Google");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: /wants access to your Google Account/ })).toBeVisible();
      await tabTo(page, "Allow");
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/my-calendar\\?connected=google$`));
      await hydrated(page);
      await expect(page.getByRole("status").filter({ hasText: "Your Google Calendar is connected." })).toBeVisible();
      await expect(mine(page)).toContainText(`Connected as ${MINE}.`);
      expect(sql<{ status: string }>(`select status from person_google where client_id = ${clientId} and user_id = '${staffId}'`)).toEqual([{ status: "connected" }]);
      await narrow(page, 375, "My calendar, connected");
      await narrow(page, 390, "My calendar, connected");
      await plainWords(page);
      await shot(page, "my-calendar-connected-375");

      // Google stopped it: the Fix this banner
      sql(`update person_google set status = 'invalid', last_error_code = 'GOOGLE_AUTH_REVOKED' where client_id = ${clientId} and user_id = '${staffId}' returning user_id`);
      await page.goto(settings());
      await hydrated(page);
      await expect(mine(page)).toContainText("Google stopped your connection");
      await expect(mine(page).getByRole("button", { name: "Fix this" })).toBeVisible();
      await narrow(page, 375, "My calendar, broken");
      await plainWords(page);
      await shot(page, "my-calendar-broken-375");
      await page.setViewportSize({ width: 1440, height: 900 });
      await axe(page);
      await shot(page, "my-calendar-broken-1440");

      // Disconnect, by the keyboard: it asks first (fix round EN497 M5), then focus goes to the outcome
      await page.setViewportSize({ width: 375, height: 812 });
      await page.locator("body").click({ position: { x: 1, y: 1 } });
      await tabTo(page, "Disconnect");
      await page.keyboard.press("Enter");
      const ask = page.getByRole("dialog", { name: "Disconnect your Google Calendar?" });
      await expect(ask).toContainText("Bookings already in your Google Calendar stay there and stop updating.");
      await axe(page);
      await shot(page, "my-calendar-disconnect-ask-375");
      await page.keyboard.press("Escape"); // Keep it: nothing changes
      await expect(ask).toBeHidden();
      expect(sql<{ status: string }>(`select status from person_google where client_id = ${clientId} and user_id = '${staffId}'`)).toEqual([{ status: "invalid" }]);
      await mine(page).getByRole("button", { name: "Disconnect" }).focus();
      await page.keyboard.press("Enter");
      await expect(ask).toBeVisible();
      await tabTo(page, "Disconnect");
      await page.keyboard.press("Enter");
      const done = page.getByRole("status").filter({ hasText: "Your Google Calendar was disconnected. Bookings already in it stay there and stop updating." });
      await expect(done).toBeVisible();
      await expect(done).toBeFocused();
      await expect(mine(page)).toContainText("Not connected.");
      expect(sql(`select 1 from person_google where client_id = ${clientId} and user_id = '${staffId}'`)).toEqual([]);
      await axe(page);
    } finally {
      await google.close();
    }
  });

  test("a video booking on the public page shows its Google Meet link on the booked step", async ({ page, browser }) => {
    test.setTimeout(180_000);
    const google = await startCalendarMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    const guest = await visitor(browser);
    try {
      google.accountEmail = MINE;
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, staff);
      await page.goto(settings());
      await hydrated(page);
      await mine(page).getByRole("button", { name: "Connect my Google" }).click();
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/my-calendar\\?connected=google$`));

      sql("delete from private.booking_hits returning id"); // the run's pages all come from this machine's one address
      const p = guest.page;
      await p.goto(link);
      await hydrated(p);
      const loaded = Date.now();
      await p.getByRole("grid").getByRole("button", { name: /^(?!Today)\w+day, .*, (open|selected)$/ }).first().click();
      const time = p.getByRole("group", { name: /Morning|Afternoon|Evening/ }).first().getByRole("button").first();
      const label = (await time.innerText()).trim();
      await time.click();
      await p.getByRole("button", { name: `Continue with ${label}` }).click();
      await p.getByLabel("Full name").fill("Bo Ray");
      await p.getByLabel("Mobile phone").fill("(773) 555-0143");
      await p.getByLabel("Email", { exact: true }).fill("bo.meet@example.test");
      await p.waitForTimeout(Math.max(0, 3_000 - (Date.now() - loaded))); // the page refuses a booking sent sooner after its load
      await p.getByRole("button", { name: "Book this time" }).click();
      await expect(p.getByRole("heading", { name: "You're booked" })).toBeVisible();
      const meet = p.getByRole("link", { name: /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/ });
      await expect(meet).toBeVisible();
      const href = await meet.getAttribute("href");
      expect(sql<{ meeting_url: string }>(`select meeting_url from appointments where client_id = ${clientId}`)).toEqual([{ meeting_url: href }]);
      await expect(p.getByText(`Google Meet: ${href}`)).toBeVisible();
      await axe(p);
      expect(claimProblems(await p.locator("main").innerText())).toEqual([]);
      await shot(p, "booked-meet-1440");
      await narrow(p, 375, "the booked step with its Meet link");
      await shot(p, "booked-meet-375");
    } finally {
      await guest.context.close();
      await google.close();
    }
  });
});
