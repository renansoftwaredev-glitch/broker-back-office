import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { startCalendarMock } from "../integration/mocks/calendar";
import { startGoogleMock } from "../integration/mocks/google";
import { GOOGLE_MOCK_PORT, GOOGLE_TEST_CLIENT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Task R5b-1: Google busy times on Settings → Calendars and My availability. An HVAC client (its pack's "Book a visit" has nobody on it)
// with an owner and a staff member. Google connected before busy times (only Gmail and Calendar allowed) shows "Reconnect Google to block
// busy times" with a Reconnect button, which asks Google again with the busy scope (the Google mock on GOOGLE_MOCK_PORT); then each person
// on the people step reads "Google busy times: on" or "not connected" from what Google last showed; a connection Google stopped shows
// the "Fix this" banner and "needs reconnect", and staff on My availability are told whom to ask. axe at each state, nothing scrolls
// sideways at 390 px, and every word on screen passes claimProblems. Task R5b-4: the same page says whether bookings are added to Google
// Calendar (its own banner only when the busy times notice does not already offer the same fix), Preferences has "Invite the person booked
// to the Google event", and a booking in the app is added by the engine's job (the Calendar mock) and the appointment says so.
const CLIENT = "E2E Google busy";
const ownerEmail = "e2e-busy-owner@example.com";
const staffEmail = "e2e-busy-staff@example.com";
const FREEBUSY = "https://www.googleapis.com/auth/calendar.events.freebusy";
let owner: Credentials;
let staff: Credentials;
let clientId: number;
let ownerId: string;
let staffId: string;

const sql = <T>(query: string) => localQuery<T>(query);
const calendars = () => `/clients/${clientId}/settings/calendars`;
const notice = (page: Page) => page.getByRole("region", { name: "Google busy times" });
const bookings = (page: Page) => page.getByRole("region", { name: "Google Calendar bookings" }); // Task R5b-4's banner
const WRITE_OFF = "Bookings are not added to Google Calendar: connect Google with calendar access.";
const noSidewaysScroll = async (page: Page, what: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at 390 px`).toBe(true);
  await axe(page);
  await page.setViewportSize({ width: 1440, height: 900 });
};
const plainWords = async (page: Page, region: string) => expect(claimProblems(await page.getByRole("region", { name: region, exact: true }).innerText())).toEqual([]);
// "Book a visit" opened on its People and hours step: each person and their Google busy times
async function peopleStep(page: Page) {
  await page.goto(calendars());
  await hydrated(page);
  await page.getByRole("button", { name: "Add people so customers can book this calendar" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Book a visit" });
  await expect(dialog.getByText("Step 2 of 3 · People and hours")).toBeVisible();
  return dialog;
}
const personLine = (dialog: ReturnType<Page["getByRole"]>, email: string) => dialog.getByRole("listitem").filter({ hasText: email });

test.describe.serial("google busy times", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const member = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: member.password, totpSecret: await enrollTotp(staffEmail, member.password) };
    ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    staffId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${staffEmail}'`)[0]!.id;
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("connected before busy times: Reconnect asks Google again; then each person's status; a stopped connection says Fix this", async ({ page }) => {
    test.setTimeout(180_000);
    const google = await startGoogleMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      // no Google yet: one plain line, and the way to Connections
      await page.goto(calendars());
      await hydrated(page);
      await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText(
        "Booking times come from each person's hours in the app only. Connect Google to keep busy times in Google Calendar out of them.",
      );
      await expect(notice(page)).toHaveCount(0);
      // Task R5b-4: bookings are not added either; the busy line above already links to Connections, so this one is words only
      await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText(WRITE_OFF);
      await expect(bookings(page)).toHaveCount(0);

      // Google connected the way it was before this task: Gmail and Calendar only
      google.grant = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/calendar.events", "openid", "email"];
      await page.goto(`/clients/${clientId}/settings/connections`);
      await hydrated(page);
      const card = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Google", exact: true }) });
      await card.getByRole("button", { name: "Connect Google", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections\\?connected=google$`));
      // asked for busy times and not given them, so the business's switch went off (fix round 2, R2); a connection made before this task
      // had the switch on (its default) and no busy scope: put it back to that
      expect(sql<{ on: boolean }>(`select calendar_google_busy as on from clients where id = ${clientId}`)).toEqual([{ on: false }]);
      sql(`update clients set calendar_google_busy = true where id = ${clientId} returning id`);

      await page.goto(calendars());
      await hydrated(page);
      await expect(notice(page)).toContainText("Reconnect Google to block busy times. Until then, booking times come from each person's hours in the app only.");
      await expect(notice(page).getByRole("button", { name: "Reconnect Google" })).toBeVisible();
      // Task R5b-4: calendar access was given, so bookings go to Google Calendar
      await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText(
        "Bookings made in the app are added to the Google Calendar of owner@client.example.test, with the name of the person booked when it is someone else.",
      );
      await axe(page);
      await plainWords(page, "Calendars");
      await noSidewaysScroll(page, "Calendars with Reconnect");
      let dialog = await peopleStep(page);
      await expect(personLine(dialog, ownerEmail)).toContainText("Google busy times: needs reconnect");
      await expect(personLine(dialog, staffEmail)).toContainText("Google busy times: needs reconnect");
      await axe(page);
      await dialog.getByRole("button", { name: "Cancel" }).click();

      // Reconnect: Google is asked again with the busy scope; the person allows everything
      google.grant = null;
      await notice(page).getByRole("button", { name: "Reconnect Google" }).click();
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections\\?connected=google$`));
      expect(google.authorizations.at(-1)!.scope!.split(" ")).toContain(FREEBUSY);
      expect(sql<{ on: boolean }>(`select scopes @> array['${FREEBUSY}'] as on from connections where client_id = ${clientId} and provider = 'google'`)).toEqual([{ on: true }]);

      // what Google last showed: the owner's calendar, not the staff member's
      sql(`insert into calendar_busy (client_id, user_id, seen) values (${clientId}, '${ownerId}', true), (${clientId}, '${staffId}', false) returning client_id`);
      await page.goto(calendars());
      await hydrated(page);
      await expect(notice(page)).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText(
        "Busy times in Google Calendar stay out of booking times. They are read through owner@client.example.test",
      );
      dialog = await peopleStep(page);
      await expect(personLine(dialog, ownerEmail)).toContainText("Google busy times: on");
      await expect(personLine(dialog, staffEmail)).toContainText("Google busy times: not connected");
      await axe(page);
      await dialog.getByRole("button", { name: "Cancel" }).click();

      // Google stopped the connection (a revoked token): Fix this, and in-app hours only
      sql(`update connections set status = 'invalid', last_error_code = 'GOOGLE_AUTH_REVOKED' where client_id = ${clientId} and provider = 'google' returning id`);
      await page.goto(calendars());
      await hydrated(page);
      await expect(notice(page)).toContainText(
        "Google stopped the connection, so busy times in Google Calendar no longer stay out of booking times. Until it is fixed, booking times come from each person's hours in the app only.",
      );
      await expect(notice(page).getByRole("link", { name: "Fix this" })).toHaveAttribute("href", `/clients/${clientId}/settings/connections`);
      // Task R5b-4: bookings stop too; one Fix this on the page, the busy times banner's
      await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText(WRITE_OFF);
      await expect(bookings(page)).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Fix this" })).toHaveCount(1);
      await axe(page);
      await plainWords(page, "Calendars");
      await noSidewaysScroll(page, "Calendars with Fix this");
      dialog = await peopleStep(page);
      await expect(personLine(dialog, ownerEmail)).toContainText("Google busy times: needs reconnect");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      // the other tabs show it too
      await page.goto(`${calendars()}?tab=availability`);
      await expect(notice(page).getByRole("link", { name: "Fix this" })).toBeVisible();
      // and the owner's own My availability
      await page.goto(`/clients/${clientId}/settings/my-availability`);
      await hydrated(page);
      await expect(page.getByRole("region", { name: "My availability", exact: true })).toContainText("Google busy times: needs reconnect");
      await expect(notice(page).getByRole("link", { name: "Fix this" })).toBeVisible();
    } finally {
      await google.close();
    }
  });

  test("staff on My availability: their own status, and whom to ask, with no buttons", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/my-availability`);
    await hydrated(page);
    const mine = page.getByRole("region", { name: "My availability", exact: true });
    await expect(mine).toContainText("Google busy times: needs reconnect");
    await expect(notice(page)).toContainText("Ask an owner or admin to connect Google again.");
    await expect(notice(page).getByRole("link")).toHaveCount(0);
    await expect(notice(page).getByRole("button")).toHaveCount(0);
    await axe(page);
    await plainWords(page, "My availability");
    await noSidewaysScroll(page, "My availability");
    // connected again with busy times on: their calendar is one Google did not show
    sql(`update connections set status = 'connected', last_error_code = null where client_id = ${clientId} and provider = 'google' returning id`);
    await page.reload();
    await hydrated(page);
    await expect(mine).toContainText("Google busy times: not connected");
    await expect(notice(page)).toHaveCount(0);
    await expect(mine).toContainText("Someone it cannot see shows \"not connected\" and is offered on their hours in the app only.");
  });

  // Task R5b-1 fix round 2 (R2): the business's own switch, Preferences → "Block busy times from Google"
  test("an owner switches busy times from Google off in Preferences: Settings and each person say so; on again", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${calendars()}?tab=preferences`);
    await hydrated(page);
    const box = page.getByRole("checkbox", { name: "Block busy times from Google" });
    await expect(box).toBeChecked();
    await expect(box).toHaveAccessibleDescription(/Times that are busy in each person's Google Calendar are not offered for booking\./);
    await box.uncheck();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText("Saved.");
    expect(sql<{ on: boolean }>(`select calendar_google_busy as on from clients where id = ${clientId}`)).toEqual([{ on: false }]);
    await page.goto(calendars());
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText(
      "Busy times from Google are off for this business, so booking times come from each person's hours in the app only.",
    );
    await expect(notice(page)).toHaveCount(0);
    await axe(page);
    await plainWords(page, "Calendars");
    const dialog = await peopleStep(page);
    await expect(personLine(dialog, ownerEmail)).toContainText("Google busy times: off");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.goto(`${calendars()}?tab=preferences`);
    await hydrated(page);
    await page.getByRole("checkbox", { name: "Block busy times from Google" }).check();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText("Saved.");
    expect(sql<{ on: boolean }>(`select calendar_google_busy as on from clients where id = ${clientId}`)).toEqual([{ on: true }]);
    // Task R5b-4 (EN412): the invite is off until an owner turns it on
    const invite = page.getByRole("checkbox", { name: "Invite the person booked to the Google event" });
    await expect(invite).not.toBeChecked();
    await expect(invite).toHaveAccessibleDescription(/On: the person booked is added as a guest, and Google emails them its invitation and any change\./);
    await invite.check();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText("Saved.");
    expect(sql<{ on: boolean }>(`select calendar_google_invite as on from clients where id = ${clientId}`)).toEqual([{ on: true }]);
    await page.goto(calendars());
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText("The person booked is invited by Google too.");
    sql(`update clients set calendar_google_invite = false where id = ${clientId} returning id`);
    await page.goto(`${calendars()}?tab=preferences`);
    await hydrated(page);
    await noSidewaysScroll(page, "Preferences");
  });

  // Task R5b-4: connected without calendar access, the bookings banner offers Reconnect Google; then a booking in the app is added by the
  // engine's job (the Calendar mock on GOOGLE_MOCK_PORT), the appointment says "Added to Google Calendar", and the event's link opens it
  test("a booking in the app is added to Google Calendar after the job runs, and the appointment says so", async ({ page }) => {
    test.setTimeout(180_000);
    const google = await startCalendarMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      sql(`update connections set scopes = array['https://www.googleapis.com/auth/gmail.send', '${FREEBUSY}'] where client_id = ${clientId} and provider = 'google' returning id`);
      await loginWithMfa(page, owner);
      await page.goto(calendars());
      await hydrated(page);
      await expect(bookings(page)).toContainText(WRITE_OFF);
      await expect(notice(page)).toHaveCount(0); // busy times are on: only this banner
      await axe(page);
      await plainWords(page, "Calendars");
      await noSidewaysScroll(page, "Calendars with bookings off");
      await bookings(page).getByRole("button", { name: "Reconnect Google" }).click();
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections\\?connected=google$`));
      await page.goto(calendars());
      await hydrated(page);
      await expect(bookings(page)).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Calendars", exact: true })).toContainText("Bookings made in the app are added to the Google Calendar of owner@client.example.test");

      // a calendar the owner takes bookings on, every day, and a contact
      const day = sql<{ d: string }>(`select ((now() at time zone 'America/Chicago')::date + 1)::text as d`)[0]!.d;
      sql(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Write week', 'America/Chicago') returning id`);
      sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select client_id, id, d, '08:00', '17:00' from availability_schedules, generate_series(0, 6) d
           where client_id = ${clientId} and name = 'Write week' returning id`);
      sql(`insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, color)
           values (${clientId}, 'Tune-up', 'tune-up', 'personal', '${ownerId}', 60, 60, 0, 30, 'blue') returning id`);
      sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) select k.client_id, k.id, k.owner_user_id, h.id from calendars k
           join availability_schedules h on h.client_id = k.client_id and h.name = 'Write week' where k.client_id = ${clientId} and k.slug = 'tune-up' returning id`);
      sql(`insert into contacts (client_id, first_name, last_name, phone, email) values (${clientId}, 'Gail', 'Writeback', '+13125550199', 'gail@example.test') returning id`);

      // booked in the app: a free time on the day, the contact, Book
      await page.goto(`/clients/${clientId}/calendar?view=day&date=${day}`);
      await hydrated(page);
      const free = page.getByRole("main").getByRole("button", { name: /^Book 10:00 AM, / });
      await free.first().hover();
      await free.first().click();
      const dialog = page.getByRole("dialog", { name: /^Book an appointment/ });
      await dialog.getByLabel("Find a contact").fill("Gail");
      await dialog.getByRole("radio", { name: /Gail Writeback/ }).check();
      await dialog.getByRole("button", { name: "Book 10:00 AM" }).click();
      await expect(dialog).toBeHidden();
      const [booked] = sql<{ id: number; sync: string }>(
        `select id, google_sync as sync from appointments where client_id = ${clientId} and calendar_id = (select id from calendars where client_id = ${clientId} and slug = 'tune-up')`,
      );
      expect(booked).toMatchObject({ sync: "pending" }); // the booking did not wait on Google

      // the engine's job (the cron's tick, every 30 seconds; called here so the test does not wait)
      expect((await page.request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
      const event = google.events.get(`trb${clientId}a${booked!.id}`);
      expect(event).toMatchObject({ summary: expect.stringMatching(/^Tune-up — .+ — Gail$/), attendees: [] });
      expect(JSON.stringify(event)).not.toContain("gail@example.test");
      expect(JSON.stringify(event)).not.toContain("5550199");
      const link = new URL(/Open the appointment: (\S+)/.exec(String(event!.description))![1]!);
      await page.goto(link.pathname + link.search);
      await hydrated(page);
      const panel = page.getByRole("complementary", { name: "Gail Writeback" });
      await expect(panel).toContainText("Added to Google Calendar");
      await axe(page);
    } finally {
      await google.close();
    }
  });
});
