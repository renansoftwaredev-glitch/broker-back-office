import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task R5c-1: round robin and groups. An HVAC client (Chicago) with an owner and two staff members, Ana and Bo, each named (the booking's
// confirmation says the first name). Settings: a round robin calendar of the three is made through the steps (Bo's priority Low, Ana's
// daily max 4, equal turns), its "Who gets the next booking" line read, and a group of it and Ana's personal calendar made, its link
// copied. The group page at 375 px with the keyboard only: the visitor picks the round robin calendar, then books it (nobody is named
// before; the confirmation says who). The Calendar: Ana leaves the client, her booking ahead is flagged, and the owner reassigns it to Bo.
// axe at each state, nothing scrolls sideways at 375 or 390 px, every word passes claimProblems.
const CLIENT = "E2E Round Robin";
const ownerEmail = "e2e-rr-owner@example.com";
const anaEmail = "e2e-rr-ana@example.com";
const boEmail = "e2e-rr-bo@example.com";
const SLUG = "e2e-round-robin";
const MIN_FILL_MS = 3_000;
test.use({ timezoneId: "America/New_York" }); // the visitor's zone: the booking page moves to it once loaded
let owner: Credentials;
let clientId = 0;
let ids: { owner: string; ana: string; bo: string };

const sql = <T>(query: string) => localQuery<T>(query);
const settings = () => `/clients/${clientId}/settings/calendars`;
const status = (page: Page) => page.getByRole("tabpanel").getByRole("status");
const row = (page: Page, name: string) => page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
const plainWords = async (page: Page, text: string) => expect(claimProblems(text)).toEqual([]);
async function narrow(page: Page, width: number, what: string) {
  await page.setViewportSize({ width, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at ${width} px`).toBe(true);
  await axe(page);
}
// presses Tab until the focused element matches, at most `max` times
async function tabTo(page: Page, matches: (el: { text: string; day: string | null; id: string }) => boolean, max = 60) {
  const seen: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return { text: (a?.innerText ?? "").trim(), day: a?.getAttribute("data-day") ?? null, id: a?.id ?? "" };
    });
    if (matches(el)) return;
    seen.push(`${el.id}|${el.text.slice(0, 20)}`);
  }
  throw new Error(`Tab never reached the element: ${seen.slice(0, 12).join(" ; ")}`);
}

test.describe.serial("round robin and groups", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    await signedUp(anaEmail, { role: "staff", clientIds: [clientId] });
    await signedUp(boEmail, { role: "staff", clientIds: [clientId] });
    const id = (email: string, name: string) =>
      sql<{ id: string }>(`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"full_name": "${name}"}' where email = '${email}' returning id::text as id`)[0]!.id;
    ids = { owner: id(ownerEmail, "Oona Owner"), ana: id(anaEmail, "Ana Rivera"), bo: id(boEmail, "Bo Lane") };
    sql(`update clients set booking_slug = '${SLUG}' where id = ${clientId} returning id`);
    // Ana's own personal calendar, every day 8 to 6
    const hours = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ids.ana}', 'Ana week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${hours}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    const install = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
       values (${clientId}, 'Install estimate', 'install-estimate', 'personal', '${ids.ana}', 45, 60, 0, 30) returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${install}, '${ids.ana}', ${hours}) returning id`);
  });
  test.beforeEach(() => {
    sql("delete from private.booking_hits returning id"); // every page of the run comes from this machine's one address
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    for (const email of [anaEmail, boEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("Settings: a round robin calendar of three (priorities, a daily max, equal turns), who gets the next booking, and a group", async ({ page, context }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(settings());
    await hydrated(page);
    await page.getByRole("button", { name: "New calendar" }).click();
    const dialog = page.getByRole("dialog", { name: "New calendar" });
    await dialog.getByRole("radio", { name: /^Round robin/ }).check();
    await expect(dialog.getByRole("radio", { name: /^Round robin/ })).not.toHaveAccessibleName(/opens soon/); // it books now (R5c-1)
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByLabel("Name", { exact: true }).fill("Team visits");
    await dialog.getByRole("button", { name: "Next" }).click();
    for (const email of [ownerEmail, anaEmail, boEmail]) await dialog.getByRole("checkbox", { name: email }).check();
    await dialog.getByRole("combobox", { name: `Priority of ${boEmail}` }).selectOption({ label: "Low" });
    await dialog.getByLabel(`Most a day for ${anaEmail}`).fill("4");
    await expect(dialog.getByText("Everyone gets the same number of bookings over time", { exact: false })).toBeVisible();
    await dialog.getByRole("radio", { name: /^Equal turns/ }).check();
    await expect(dialog.getByText("The booking page never names who will take a booking; the confirmation says who.")).toBeVisible();
    await axe(page);
    await plainWords(page, await dialog.innerText());
    // fix round 1 (m6): the people step at 375 and 390 px, then back
    await narrow(page, 375, "the round robin people step");
    await narrow(page, 390, "the round robin people step");
    await page.setViewportSize({ width: 1440, height: 900 });
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "Make calendar" }).click();
    await expect(dialog).toBeHidden();
    await expect(status(page)).toHaveText("Made Team visits.");
    expect(
      sql<{ rr_mode: string; people: string }>(
        `select k.rr_mode, string_agg(u.email || ':' || m.priority || ':' || coalesce(m.daily_max::text, '-'), ', ' order by m.id) as people
         from calendars k join calendar_members m on m.calendar_id = k.id join auth.users u on u.id = m.user_id where k.client_id = ${clientId} and k.slug = 'team-visits' group by k.rr_mode`,
      ),
    ).toEqual([{ rr_mode: "equal", people: `${ownerEmail}:1:-, ${anaEmail}:1:4, ${boEmail}:3:-` }]);
    // its link is under its name, and its people step says who gets the next booking (all level: the one added first)
    await expect(row(page, "Team visits").getByRole("link", { name: new RegExp(`/b/${SLUG}/team-visits$`) })).toBeVisible();
    await row(page, "Team visits").getByRole("button", { name: "Edit Team visits" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Team visits" });
    await edit.getByRole("button", { name: "Next" }).click();
    await expect(edit.getByText(`Who gets the next booking: ${ownerEmail}, if free at the time booked; then ${anaEmail}, then ${boEmail}.`)).toBeVisible();
    await edit.getByRole("button", { name: "Cancel" }).click();

    // the Groups tab: a group of the round robin calendar and Ana's own, its link copied
    await page.getByRole("tab", { name: /^Groups/ }).click();
    await expect(page).toHaveURL(/tab=groups$/);
    await hydrated(page);
    await expect(page.getByText("No groups yet. A group puts several calendars behind one link.")).toBeVisible();
    await page.getByRole("button", { name: "New group" }).click();
    const group = page.getByRole("dialog", { name: "New group" });
    await group.getByLabel("Name", { exact: true }).fill("Book with us");
    await expect(group.getByLabel("Link name")).toHaveValue("book-with-us");
    await group.getByRole("checkbox", { name: "Team visits" }).check();
    await group.getByRole("checkbox", { name: "Install estimate" }).check();
    await axe(page);
    await group.getByRole("button", { name: "Save group" }).click();
    await expect(group).toBeHidden();
    await expect(status(page)).toHaveText("Made Book with us.");
    const made = row(page, "Book with us");
    await expect(made).toContainText("Install estimate, Team visits");
    await expect(made.getByRole("link", { name: new RegExp(`/b/${SLUG}/g/book-with-us$`) })).toBeVisible();
    await made.getByRole("button", { name: "Copy link to Book with us" }).click();
    await expect(status(page)).toHaveText("Book with us: booking link copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^https?://[^/]+/b/${SLUG}/g/book-with-us$`));
    await made.getByRole("button", { name: "Copy embed code for Book with us" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^<iframe src="https?://[^/"]+/b/${SLUG}/g/book-with-us" title="Book with Book with us"`));
    await axe(page);
    await plainWords(page, await page.getByRole("tabpanel").innerText());
    await narrow(page, 390, "the Groups tab");
  });

  test("the group page at 375 px, keyboard only: pick the round robin calendar, book it, and only then read who takes it", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/b/${SLUG}/g/book-with-us`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Book with us"); // a page of links only: nothing for React to take over
    await expect(page.getByRole("link", { name: /^Install estimate/ })).toContainText("With Ana"); // a personal calendar's person
    await expect(page.getByRole("link", { name: /^Team visits/ })).not.toContainText(/With /); // a round robin one names nobody
    await narrow(page, 375, "the group page");
    await plainWords(page, await page.locator("body").innerText());

    await tabTo(page, (el) => el.text.startsWith("Team visits"));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/b/${SLUG}/team-visits\\?.*tz=America%2FNew_York`)); // the visitor's zone (the link kept none)
    await hydrated(page);
    const loaded = Date.now();
    expect(await page.locator("body").innerText()).not.toMatch(/Oona|Ana Rivera|Bo Lane/); // nobody named before the booking
    await tabTo(page, (el) => el.day !== null);
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => /^\d{1,2}:\d{2} (AM|PM)$/.test(el.text));
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => el.text.startsWith("Continue with"));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Your details" })).toBeFocused();
    await narrow(page, 375, "the details");
    await tabTo(page, (el) => el.id === "name");
    await page.keyboard.type("Rory Pick");
    await page.keyboard.press("Tab");
    await page.keyboard.type("(773) 555-0190");
    await page.keyboard.press("Tab");
    await page.keyboard.type("rory@example.test");
    await page.waitForTimeout(Math.max(0, MIN_FILL_MS - (Date.now() - loaded)));
    await tabTo(page, (el) => el.text === "Book this time");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeFocused();
    // the first in line free then took it (equal turns, nobody booked yet: the one added first, unless the day is only Ana's, as a weekend
    // is), and the confirmation says who
    const [made] = sql<{ who: string; via: string }>(`select assigned_user_id::text as who, booked_via as via from appointments a join calendars k on k.id = a.calendar_id where k.client_id = ${clientId} and k.slug = 'team-visits'`);
    expect(made!.via).toBe("booking_page");
    const first = { [ids.owner]: "Oona", [ids.ana]: "Ana", [ids.bo]: "Bo" }[made!.who];
    expect(first).toBeDefined();
    await expect(page.locator("dt", { hasText: /^With$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText(first!);
    await narrow(page, 375, "the booked step");
    await plainWords(page, await page.locator("main").innerText());

    // a group link that books nothing reads the same page as any other
    const answer = await page.goto(`/b/${SLUG}/g/no-such-group`);
    expect(answer?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This booking page is not available");
  });

  test("the Calendar: Ana leaves the client, her booking ahead is flagged, and the owner reassigns it to Bo", async ({ page }) => {
    test.setTimeout(120_000);
    // Ana's booking on Team visits, at 10 on the next weekday in Chicago (inside everyone's hours, 9 to 5)
    const day = sql<{ d: string }>(
      `select min(d)::date::text as d from generate_series((now() at time zone 'America/Chicago')::date + 1, (now() at time zone 'America/Chicago')::date + 7, interval '1 day') d
       where extract(isodow from d) between 1 and 5`,
    )[0]!.d;
    const kim = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name, phone) values (${clientId}, 'Kim', 'Flagged', '+13125550191') returning id`)[0]!.id;
    const visit = sql<{ id: number }>(
      `insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id, booked_via)
       select ${clientId}, ${kim}, 'Team visits', ('${day}'::date + time '10:00') at time zone 'America/Chicago', ('${day}'::date + time '11:00') at time zone 'America/Chicago',
              k.id, '${ids.ana}', 'staff' from calendars k where k.client_id = ${clientId} and k.slug = 'team-visits' returning id`,
    )[0]!.id;
    // Bo already has a Team visits booking that day, and a daily max of 1 there: Ana's goes to him only by Assign anyway (fix round 1, m1)
    sql(`update calendar_members set daily_max = 1 where user_id = '${ids.bo}' and calendar_id = (select id from calendars where client_id = ${clientId} and slug = 'team-visits') returning id`);
    sql(`insert into appointments (client_id, contact_id, title, starts_at, ends_at, calendar_id, assigned_user_id, booked_via)
         select ${clientId}, ${kim}, 'Team visits', ('${day}'::date + time '14:00') at time zone 'America/Chicago', ('${day}'::date + time '15:00') at time zone 'America/Chicago',
                k.id, '${ids.bo}', 'staff' from calendars k where k.client_id = ${clientId} and k.slug = 'team-visits' returning id`);
    // Ana is taken off the client (Settings → Team does the same through set_client_assignments): she leaves its calendars at once
    sql(`delete from client_assignments where client_id = ${clientId} and user_id = '${ids.ana}' returning id`);
    expect(sql<{ n: number }>(`select count(*)::int as n from calendar_members m join calendars k on k.id = m.calendar_id where k.slug = 'team-visits' and k.client_id = ${clientId} and m.user_id = '${ids.ana}'`)).toEqual([{ n: 0 }]);
    expect(sql<{ active: boolean }>(`select active from calendars where client_id = ${clientId} and slug = 'install-estimate'`)).toEqual([{ active: false }]);

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/calendar?view=day&date=${day}&open=${visit}`);
    await hydrated(page);
    const panel = page.getByRole("complementary", { name: "Kim Flagged" });
    await expect(panel.getByText("Assigned to someone who left this account")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Kim Flagged, .*assigned to someone who left this account/ }).first()).toBeVisible();
    await expect(panel.getByRole("button", { name: "Move" })).toBeDisabled(); // fix round 1 (m7): Reassign first
    await axe(page);
    const to = panel.getByLabel("Give it to");
    await expect(to.locator("option")).toHaveText([ownerEmail, boEmail]); // the calendar's people still on the client
    await to.selectOption({ label: boEmail });
    await panel.getByRole("button", { name: "Reassign" }).click();
    // fix round 1 (m1): Bo is at his daily max that day: the panel says so, and Assign anyway needs a reason
    const ask = panel.getByRole("alert");
    await expect(ask).toContainText(`${boEmail} already has their most bookings that day. Assign anyway?`);
    await expect(panel.getByLabel("Reason (needed to assign it anyway)")).toBeFocused();
    await axe(page);
    await panel.getByRole("button", { name: "Assign anyway" }).click();
    await expect(panel.getByText("Give a reason to assign it anyway")).toBeVisible();
    await panel.getByLabel("Reason (needed to assign it anyway)").fill("Bo covers Ana's area this week");
    await panel.getByRole("button", { name: "Assign anyway" }).click();
    await expect(page.getByRole("main").getByRole("status").filter({ hasText: `Kim Flagged: given to ${boEmail}.` })).toBeVisible();
    expect(sql<{ reason: string; outside: string }>(`select after ->> 'reason' as reason, after ->> 'outside' as outside from audit_log where action = 'appointment.reassigned' and object_id = '${visit}'`)).toEqual([
      { reason: "Bo covers Ana's area this week", outside: "BK018" },
    ]);
    await expect(panel.getByText(`With ${boEmail}`)).toBeVisible();
    await expect(panel.getByText("Assigned to someone who left this account")).toBeHidden();
    expect(sql<{ who: string }>(`select assigned_user_id::text as who from appointments where id = ${visit}`)).toEqual([{ who: ids.bo }]);
    await axe(page);
    await plainWords(page, await page.getByRole("main").innerText());
    // fix round 1 (m6): the panel after Reassign at 375 and 390 px
    await narrow(page, 375, "the appointment panel");
    await narrow(page, 390, "the appointment panel");
  });
});
