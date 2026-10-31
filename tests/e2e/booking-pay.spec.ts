import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { startStripeMock, type StripeMock } from "../integration/mocks/stripe";
import { STRIPE_MOCK_PORT, STRIPE_TEST } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { connectStripeAccount, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// Task R5d-1 (D19): a paid booking, with the keyboard only at 375 px and axe at each step. An HVAC client (Chicago) with its own Stripe
// account connected (the Stripe mock on STRIPE_MOCK_PORT) and chosen, its deposits' state Texas (no cap), and the owner's "Diagnostic visit":
// $100 with a 25% deposit, in person. The visitor reads what is due now, the rest and the cancel rule before anything is paid, books, lands
// on Pending payment with the time held, presses Pay (the provider's own page, stood in for here: nothing leaves the machine), comes back
// to "confirming", and the page turns to You're booked by itself once the payment is recorded (as the connected-accounts webhook records
// it). A booking left unpaid is released and says so. The team's Calendar and panel show Deposit paid and Pending payment; Settings,
// Services takes the deposit rule. Every word passes claimProblems; nothing scrolls sideways at 375; screenshots go to the design record.
const CLIENT = "E2E Paid booking";
const ownerEmail = "e2e-booking-pay-owner@example.com";
const ACCOUNT = "acct_e2ebookingpay01";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r5d-1"; // the ledger's design record: never staged
const MIN_FILL_MS = 3_000; // the page refuses a booking sent sooner after its load (EN368 #2)
let owner: Credentials;
let clientId: number;
let calendarId: number;
let link: string;
let stripe: StripeMock;
let paidId: number;

const sql = <T>(query: string) => localQuery<T>(query);
test.use({ timezoneId: "America/New_York" });

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// axe, plain words (the booker's whole page; on the team's pages, the part this task added: the app's own menus name its tools), and nothing
// scrolls sideways
async function checks(page: Page, what: string, words: Locator = page.locator("body")) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways`).toBe(true);
  await axe(page);
  expect(claimProblems(await words.innerText())).toEqual([]);
}
// presses Tab (or `key`) until the focused element matches, at most `max` times
async function tabTo(page: Page, matches: (el: { text: string; day: string | null; id: string }) => boolean, max = 80, key = "Tab") {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return { text: (a?.innerText ?? "").trim(), day: a?.getAttribute("data-day") ?? null, id: a?.id ?? "" };
    });
    if (matches(el)) return;
  }
  throw new Error("Tab never reached the element");
}
async function open(page: Page) {
  await page.goto(link);
  await expect(page).toHaveURL(/tz=America%2FNew_York/);
  await hydrated(page);
}
const latest = () => sql<{ id: number }>(`select appointment_id as id from booking_payments where client_id = ${clientId} order by appointment_id desc limit 1`)[0]!.id;

test.describe.serial("a paid booking", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    stripe = await startStripeMock({ port: STRIPE_MOCK_PORT, key: STRIPE_TEST.key });
    stripe.connected.add(ACCOUNT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const slug = sql<{ s: string }>(`update clients set booking_slug = 'e2e-booking-pay' where id = ${clientId} returning booking_slug as s`)[0]!.s;
    sql(`update locations set phone = '+13125550100' where client_id = ${clientId} returning id`);
    await connectStripeAccount(clientId, ACCOUNT);
    sql(`insert into payment_settings (client_id, default_provider, deposit_state) values (${clientId}, 'stripe', 'TX')
         on conflict (client_id) do update set default_provider = 'stripe', deposit_state = 'TX' returning client_id`);
    const service = sql<{ id: number }>(`update services set price_cents = 10000, deposit_percent_bp = 2500 where client_id = ${clientId} and name = 'Diagnostic visit' returning id`)[0]!.id;
    const schedule = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    calendarId = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind, location_text)
       values (${clientId}, 'Diagnostic visit', 'diagnostic-visit', 'personal', '${ownerId}', ${service}, 60, 60, 0, 30, 'in_person', '12 Main St') returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendarId}, '${ownerId}', ${schedule}) returning calendar_id`);
    link = `/b/${slug}/diagnostic-visit`;
  });
  test.beforeEach(() => {
    sql("delete from private.booking_hits returning id"); // every page of the run comes from this machine's one address
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await stripe?.close();
    await deleteUserByEmail(ownerEmail);
  });

  test("at 375 with the keyboard only: what is due now and the cancel rule, Pending payment, the provider's page, then booked by itself", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page);
    await expect(page.getByText("$100. $25 due now to hold your time. The other $75 after your visit.")).toBeVisible();
    await checks(page, "the times");
    const loaded = Date.now();
    await tabTo(page, (el) => el.day !== null);
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => /^\d{1,2}:\d{2} (AM|PM)$/.test(el.text));
    await page.keyboard.press("Enter");
    await tabTo(page, (el) => el.text.startsWith("Continue with"));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Your details" })).toBeFocused();
    await tabTo(page, (el) => el.id === "name");
    await page.keyboard.type("Kay Board");
    await page.keyboard.press("Tab");
    await page.keyboard.type("(773) 555-0142");
    await page.keyboard.press("Tab");
    await page.keyboard.type("kay@example.test");
    // before anything is paid: due now, the rest after the visit, the cancel rule, and that the pay page is next
    await expect(page.getByText("$25 due now to hold your time. The other $75 after your visit.", { exact: true })).toBeVisible();
    await expect(page.getByText("Cancel at least 24 hours before for a full refund of the deposit. If the business cancels, it is refunded in full. A missed visit keeps it.")).toBeVisible();
    await expect(page.getByText("Next, you pay the deposit on a secure payment page. Your time is held for 30 minutes.")).toBeVisible();
    await checks(page, "the details");
    await shot(page, "details-375");
    await page.waitForTimeout(Math.max(0, MIN_FILL_MS - (Date.now() - loaded)));
    await tabTo(page, (el) => el.text === "Book and pay the deposit");
    await page.keyboard.press("Enter");

    // Pending payment: the time held, the amounts and the rule again, and one button
    await expect(page).toHaveURL(/\/b\/pay\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    await expect(page.getByRole("heading", { level: 1, name: "Pending payment" })).toBeVisible();
    const token = new URL(page.url()).pathname.split("/").pop()!;
    paidId = latest();
    expect(sql(`select a.status, b.state, b.held from appointments a join booking_payments b on b.appointment_id = a.id where a.id = ${paidId}`)).toEqual([
      { status: "booked", state: "pending", held: true },
    ]);
    await expect(page.getByText(/^We're holding \w+day, \w+ \d+ at \d{1,2}:\d{2} (AM|PM) for you until \d{1,2}:\d{2} (AM|PM)\. Pay the deposit to confirm your booking\.$/)).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: /^\$25$/ })).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: /^\$75$/ })).toBeVisible();
    await checks(page, "Pending payment");
    await shot(page, "pending-375");

    // Pay: the provider's own hosted page takes the card (stood in for here)
    await page.route("https://buy.stripe.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><title>Test payment page</title><h1>Test payment page</h1></html>' }),
    );
    await tabTo(page, (el) => el.text === "Pay $25 now");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/^https:\/\/buy\.stripe\.com\/test_/);
    const links = [...stripe.links.values()].filter((l) => l.account === ACCOUNT);
    expect(links).toHaveLength(1);
    expect(links[0]!.form).toMatchObject({ "line_items[0][price_data][unit_amount]": "2500", "restrictions[completed_sessions][limit]": "1" });
    expect(links[0]!.form["after_completion[redirect][url]"]).toMatch(new RegExp(`/b/pay/${token.replace(/[.]/g, "\\.")}\\?back=1$`));

    // back before the payment's word arrives: the page waits for it by itself, then says booked
    await page.goto(`/b/pay/${token}?back=1`);
    await expect(page.getByText("Thanks. We're confirming your payment. This page updates by itself.")).toBeVisible();
    await checks(page, "confirming");
    sql(`select public.payment_record(${clientId}, jsonb_build_object('type', 'succeeded', 'provider', 'stripe', 'providerPaymentId', 'pi_e2ebookingpay0001',
         'providerInvoiceId', '${links[0]!.id}', 'amountCents', 2500, 'method', 'card')) as id`);
    await expect(page.getByRole("heading", { level: 1, name: "You're booked" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("The other $75 is due after your visit.")).toBeVisible();
    expect(sql(`select a.status, b.state from appointments a join booking_payments b on b.appointment_id = a.id where a.id = ${paidId}`)).toEqual([{ status: "confirmed", state: "paid" }]);
    await checks(page, "booked");
    await shot(page, "paid-375");
  });

  test("left unpaid: the time is released after its hold, and the page says so in plain words", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page);
    const loaded = Date.now();
    await page.getByRole("grid").getByRole("button", { name: /^(?!Today)\w+day, .*, (open|selected)$/ }).first().click();
    const time = page.getByRole("group", { name: /Morning|Afternoon|Evening/ }).first().getByRole("button").first();
    const label = (await time.innerText()).trim();
    await time.click();
    await page.getByRole("button", { name: `Continue with ${label}` }).click();
    await page.getByLabel("Full name").fill("Rex Late");
    await page.getByLabel("Mobile phone").fill("(773) 555-0145");
    await page.getByLabel("Email", { exact: true }).fill("rex@example.test");
    await page.waitForTimeout(Math.max(0, MIN_FILL_MS - (Date.now() - loaded)));
    await page.getByRole("button", { name: "Book and pay the deposit" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Pending payment" })).toBeVisible();
    const id = latest();
    // the hold's 30 minutes run out, and the engine's tick releases it
    sql(`update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = ${id} returning appointment_id`);
    sql("select count(*)::int as n from public.booking_holds_release(10)");
    // I3: back from the payment page after the hold ended, the payment may still be on its way: the page waits for it, says not to pay
    // again, and offers no new booking
    const token = new URL(page.url()).pathname.split("/").pop()!;
    await page.goto(`/b/pay/${token}?back=1`);
    await expect(page.getByRole("heading", { level: 1, name: "Checking your payment" })).toBeVisible();
    await expect(page.getByText("If you paid, your payment may still be on its way. We will confirm your booking if the time is still free, or refund you in full, and tell you by email. Please do not pay again.")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Thanks. We're confirming your payment. This page updates by itself.");
    await expect(page.getByRole("link", { name: "Book a time" })).toHaveCount(0);
    await expect(page.getByText(/Nothing was charged/)).toHaveCount(0);
    await checks(page, "back after the release");
    await shot(page, "released-back-375");
    await page.goto(`/b/pay/${token}`);
    await expect(page.getByRole("heading", { level: 1, name: "This time was released" })).toBeVisible();
    await expect(page.getByText("The deposit did not arrive within 30 minutes, so the time was released. If you paid in the last few minutes, wait for our email: we book the time again if it is still free, or refund you in full.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Book a time" })).toHaveAttribute("href", link);
    await expect(page.getByRole("button", { name: /^Pay / })).toHaveCount(0);
    expect(sql(`select a.status, b.state from appointments a join booking_payments b on b.appointment_id = a.id where a.id = ${id}`)).toEqual([{ status: "cancelled", state: "expired" }]);
    await checks(page, "released");
    await shot(page, "released-375");
  });

  test("the team: the Calendar and the appointment panel show Deposit paid and Pending payment; Settings, Services takes the deposit rule", async ({ page }) => {
    // one more booking, still Pending payment, two days after the paid one
    sql(`select public.booking_page_book(${calendarId},
           (select min(s.starts_at) from calendar_slots_service(${calendarId}, (select starts_at + interval '1 day' from appointments where id = ${paidId}),
                                                               (select starts_at + interval '3 days' from appointments where id = ${paidId}), 'America/Chicago') s
            where (s.starts_at at time zone 'America/Chicago')::time >= time '10:00'),
           '{"name": "Lou Pend", "phone": "+17735550146", "email": "lou@example.test", "reminders": false, "offers": false}', 'America/Chicago', '{}', null) as r`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    const day = sql<{ d: string }>(`select ((starts_at at time zone 'America/Chicago')::date)::text as d from appointments where id = ${paidId}`)[0]!.d;
    await page.goto(`/clients/${clientId}/calendar?view=week&date=${day}`);
    await hydrated(page);
    const main = page.getByRole("main");
    const paid = main.getByRole("button", { name: /^Kay Board, .*, confirmed, deposit paid$/ }).first();
    await expect(paid).toBeVisible();
    await paid.click();
    await expect(main.getByRole("complementary", { name: "Kay Board" })).toContainText("Deposit paid: $25.00. Balance $75.00 after the visit");
    await checks(page, "the Calendar", main);
    await shot(page, "calendar-paid-1440");
    // its own week (it may fall in the next one, by the time of day the run starts)
    const louDay = sql<{ d: string }>(
      `select ((a.starts_at at time zone 'America/Chicago')::date)::text as d from appointments a join contacts k on k.id = a.contact_id where a.client_id = ${clientId} and k.first_name = 'Lou'`,
    )[0]!.d;
    await page.goto(`/clients/${clientId}/calendar?view=week&date=${louDay}`);
    await hydrated(page);
    await main.getByRole("button", { name: /^Lou Pend, .*, booked, pending payment$/ }).first().click();
    await expect(main.getByRole("complementary", { name: "Lou Pend" })).toContainText(/Pending payment: \$25\.00 deposit, held until \d{1,2}:\d{2} (AM|PM)/);
    await checks(page, "Pending payment on the Calendar", main);
    await shot(page, "calendar-pending-1440");

    // Settings, Services: the deposit rule, held under the state's cap
    await page.goto(`/clients/${clientId}/settings/calendars?tab=services`);
    await hydrated(page);
    const row = page.getByRole("tabpanel").getByRole("row").filter({ hasText: "Diagnostic visit" });
    await expect(row).toContainText("$100, 25% deposit, $25 due at booking"); // EN505 (2): what is actually due, after the state's cap
    await row.getByRole("button", { name: "Edit Diagnostic visit" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Diagnostic visit" });
    await expect(dialog.getByLabel("Take when people book")).toHaveValue("percent");
    await expect(dialog.getByLabel("Deposit percent of the price")).toHaveValue("25");
    await expect(dialog.getByText(/^Held under the limit of the state in Settings, Payments/)).toBeVisible();
    await expect(dialog.getByText(/If you cancel a paid booking, the deposit is refunded in full/)).toBeVisible(); // EN505 (1)
    await expect(dialog.getByRole("status")).toHaveText("$25 due at booking");
    await checks(page, "the deposit rule", dialog);
    await shot(page, "service-deposit-1440");
    await dialog.getByLabel("Take when people book").selectOption("fixed");
    await dialog.getByLabel("Deposit in dollars").fill("150");
    await dialog.getByRole("button", { name: "Save service" }).click();
    await expect(dialog.getByText("The deposit is more than the price")).toBeVisible();
    await dialog.getByLabel("Deposit in dollars").fill("40");
    await expect(dialog.getByRole("status")).toHaveText("$40 due at booking");
    await dialog.getByRole("button", { name: "Save service" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("$100, $40 deposit");
    expect(sql(`select deposit_cents, deposit_percent_bp from services where client_id = ${clientId} and name = 'Diagnostic visit'`)).toEqual([{ deposit_cents: 4000, deposit_percent_bp: null }]);
  });
});
