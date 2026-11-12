import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { type MockAccount, startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { RESEND_MOCK_PORT, TWILIO_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedCallingClient, seedSigningSender, signedUp } from "./users";

// Task R5c-4 (C201): Settings, My appointment alerts, and a booking that alerts its person by email and by text. An HVAC client (Chicago)
// texting through its own Twilio account (the Twilio stand-in, approved) and emailing through Resend (the Resend stand-in); Ana, staff, with
// her personal calendar. Ana's settings at 375 px with the keyboard only: email for a reschedule too, a text for a new booking, the opt-in,
// saved; her cell checked by the code the stand-in received. Then the owner books Ana's calendar and the engine's tick sends Ana the email
// and the text through the stand-ins. axe at each state, nothing scrolls sideways at 375 or 390 px, every word passes claimProblems.
const CLIENT = "E2E Staff Alerts";
const ownerEmail = "e2e-alerts-owner@example.com";
const anaEmail = "e2e-alerts-ana@example.com";
const DOMAIN = "northside-alerts.example.test";
const ANA_CELL = "+13125550190";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r5c-4"; // the ledger's design record: never staged
test.use({ timezoneId: "America/Chicago" });
let owner: Credentials;
let ana: Credentials;
let anaId = "";
let clientId = 0;
let calendarId = 0;
let twilio: TwilioMock;
let resend: ResendMock;
let texts: MockAccount;
let mail: MockResendAccount;

const sql = <T>(query: string) => localQuery<T>(query);
// QF-3 SA2: a member's token carries the live session their real sign-in made (the newest one not past its time-box)
const liveSession = (user: string) =>
  `(select s.id from auth.sessions s where s.user_id = '${user}' and (s.not_after is null or s.not_after > now()) order by s.created_at desc limit 1)`;
const hourIn = (zone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
// whole-hour offsets only (the calendar's slots start on the hour in its zone)
const dayZone = () =>
  ["Pacific/Kiritimati", "Pacific/Auckland", "Asia/Tokyo", "Asia/Dubai", "Europe/Berlin", "America/Sao_Paulo", "America/Chicago", "America/Los_Angeles", "Pacific/Honolulu"].find(
    (z) => hourIn(z) >= 9 && hourIn(z) <= 18,
  )!;
const settings = () => `/clients/${clientId}/settings/my-alerts`;
const region = (page: Page) => page.getByRole("region", { name: "My appointment alerts" });
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function narrow(page: Page, width: number, what: string) {
  await page.setViewportSize({ width, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at ${width} px`).toBe(true);
  await axe(page);
}
// presses Tab until the focused element matches, at most `max` times
async function tabTo(page: Page, matches: (el: { name: string; type: string; value: string; text: string }) => boolean, max = 80) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const el = await page.evaluate(() => {
      const a = document.activeElement as HTMLInputElement | null;
      return { name: a?.name ?? "", type: a?.type ?? "", value: a?.value ?? "", text: (a?.innerText ?? "").trim() };
    });
    if (matches(el)) return;
  }
  throw new Error("Tab never reached the element");
}

test.describe.serial("staff alerts by email and text", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    ana = await signedUp(anaEmail, { role: "staff", clientIds: [clientId] });
    anaId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${anaEmail}'`)[0]!.id;
    // texting through the client's own Twilio account (its Messaging Service holds the number), approved
    texts = twilio.addAccount();
    const number = twilio.addNumber(texts, "+13125550188");
    const service = { sid: `MG${randomUUID().replaceAll("-", "")}`, friendly_name: "Texts", inbound_request_url: null, use_inbound_webhook_on_number: false, numbers: [number.sid] };
    texts.services.push(service);
    const kim = await seedCallingClient(clientId, texts, "+13125550188");
    sql(`update messaging_settings set a2p_status = 'approved', a2p_provider = 'twilio', messaging_service_sid = '${service.sid}' where client_id = ${clientId} returning client_id`);
    // email through Resend, from a verified domain
    mail = resend.addAccount();
    mail.domains.push({ id: "00000000-0000-4000-8000-000000000001", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    await seedSigningSender(clientId, kim, "kim@example.test", { key: mail.key, from: `office@${DOMAIN}` });
    // Ana's personal calendar, every day all day, in a zone where it is daytime now (her texts wait through her nights)
    const hours = sql<{ id: number }>(`insert into availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${anaId}', 'Ana week', '${dayZone()}') returning id`)[0]!.id;
    sql(`insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${hours}, d, '00:00', '24:00' from generate_series(0, 6) d returning id`);
    calendarId = sql<{ id: number }>(
      `insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead)
       values (${clientId}, 'Install estimate', 'install-estimate', 'personal', '${anaId}', 60, 60, 0, 30) returning id`,
    )[0]!.id;
    sql(`insert into calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendarId}, '${anaId}', ${hours}) returning id`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    for (const email of [anaEmail, ownerEmail]) await deleteUserByEmail(email);
    await twilio.close();
    await resend.close();
  });

  test("Ana's settings with the keyboard only at 375 px: her kinds by email and text, the opt-in, and her cell checked by a code", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, ana);
    await page.goto(settings());
    await hydrated(page);
    await expect(region(page).getByText("Texts need your cell number. Add it in Settings, My calls, then check it here.")).toBeVisible();
    await expect(region(page).getByRole("link", { name: "Go to My calls" })).toHaveAttribute("href", `/clients/${clientId}/settings/my-calls`);
    await axe(page);
    await shot(page, "my-alerts-no-cell-1440");
    // her cell on My calls (as she would save it there)
    sql(`insert into user_call_settings (user_id, mode, cell_e164) values ('${anaId}', 'phone', '${ANA_CELL}') on conflict (user_id) do update set cell_e164 = excluded.cell_e164 returning user_id`);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await hydrated(page);
    const email = region(page).getByRole("group", { name: "By email" });
    const text = region(page).getByRole("group", { name: "By text" });
    await expect(email.getByRole("checkbox", { name: "New booking" })).toBeChecked(); // [A] the defaults
    await expect(email.getByRole("checkbox", { name: "Cancelled" })).toBeChecked();
    await expect(text.getByRole("checkbox", { name: "New booking" })).not.toBeChecked();
    await expect(region(page).getByText("Your cell ending 0190 is not checked yet. Texts go only to a checked cell.")).toBeVisible();
    await narrow(page, 375, "My appointment alerts");
    await shot(page, "my-alerts-unchecked-375");
    // the keyboard only (from the top of the page): Rescheduled by email, New booking by text, the opt-in, Save
    await tabTo(page, (el) => el.name === "email" && el.value === "moved");
    await page.keyboard.press("Space");
    await tabTo(page, (el) => el.name === "sms" && el.value === "booked");
    await page.keyboard.press("Space");
    await tabTo(page, (el) => el.name === "others");
    await page.keyboard.press("Space");
    await tabTo(page, (el) => el.text === "Save alerts");
    await page.keyboard.press("Enter");
    await expect(region(page).getByRole("status").first()).toHaveText("Saved.");
    expect(sql<{ e: string; t: string; o: boolean }>(`select email_kinds::text as e, sms_kinds::text as t, others as o from user_alert_settings where user_id = '${anaId}'`)).toEqual([
      { e: "{booked,cancelled,moved}", t: "{booked}", o: true },
    ]);
    // the code, texted from the business's own number to her cell; typed in; checked
    await tabTo(page, (el) => el.text === "Text me a code");
    await page.keyboard.press("Enter");
    await expect(region(page).getByText("We texted a code to your cell ending 0190. Enter it below.")).toBeVisible();
    expect(texts.messages.map((m) => m.to)).toEqual([ANA_CELL]);
    const code = /is (\d{6})\./.exec(texts.messages[0]!.body)![1]!;
    await tabTo(page, (el) => el.name === "code");
    await page.keyboard.type(code);
    await page.keyboard.press("Enter");
    await expect(region(page).getByText("Your cell is checked. Alerts you chose by text go to it.")).toBeVisible();
    // EN494 M4: the form that held the focus is gone; the focus is on the line that says the cell is checked
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Texts go to your cell ending 0190. It is checked.");
    await expect(region(page).getByText("Texts go to your cell ending 0190. It is checked.")).toBeVisible();
    await narrow(page, 375, "My appointment alerts, checked");
    await narrow(page, 390, "My appointment alerts, checked");
    await shot(page, "my-alerts-checked-375");
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot(page, "my-alerts-checked-1440");
    expect(claimProblems(await region(page).innerText())).toEqual([]);
    await expect(region(page)).not.toContainText(/\b(AI|Twilio|Resend|GoHighLevel|Trifecta)\b/);
  });

  test("the owner books Ana's calendar: the engine tells Ana by email and by text, through the client's own senders", async ({ page }) => {
    test.setTimeout(120_000);
    const ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const kim = sql<{ id: number }>(`select id from contacts where client_id = ${clientId} and first_name = 'Ann'`)[0]!.id;
    const at = new Date(Math.floor((Date.now() + 2 * 86_400_000) / 3_600_000) * 3_600_000).toISOString();
    // the owner's own booking (their session: membership, MFA and, QF-3 SA2, the live session their sign-in made), as the Calendar's Book
    // makes it
    sql(`with claims as materialized (select set_config('request.jwt.claims', json_build_object('sub', '${ownerId}', 'session_id', ${liveSession(ownerId)}, 'aal', 'aal2', 'role', 'authenticated')::text, true) as set)
         select appointment_book(${calendarId}, '${at}'::timestamptz, p_contact => ${kim}) as id from claims`);
    const sentBefore = mail.emails.length;
    expect((await page.request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
    const toAna = mail.emails.slice(sentBefore).filter((m) => [m.to].flat().includes(anaEmail));
    expect(toAna.map((m) => m.subject)).toEqual([expect.stringMatching(/^New booking: [^,]+, /)]);
    expect(toAna[0]!.text).toContain(`/clients/${clientId}/calendar?view=day&date=`);
    const alertText = texts.messages.filter((m) => m.to === ANA_CELL).at(-1)!;
    expect(alertText.body).toMatch(new RegExp(`^${CLIENT}: New booking: `));
    expect(alertText.body).not.toMatch(/Ann|Caller|555-?0111/); // never the customer in a text
    // recorded as the team's messages (no contact), sent
    expect(sql<{ channel: string; status: string }>(`select channel, status from messages where client_id = ${clientId} and kind = 'staff_alert' order by id`)).toEqual([
      { channel: "email", status: "sent" },
      { channel: "sms", status: "sent" },
    ]);
  });

  test("EN494 M3: after Ana's cell texts STOP to the business, her settings say so", async ({ page }) => {
    test.setTimeout(90_000);
    sql(`insert into private.sms_suppressions (client_id, phone_sha256, source) values (${clientId}, private.phone_hash('${ANA_CELL}'), 'stop') returning client_id`);
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, ana);
    await page.goto(settings());
    await hydrated(page);
    await expect(region(page).getByText("Your cell texted STOP to this business, so no alerts go to it by text. Text START to the business's number to get them again.")).toBeVisible();
    await expect(region(page).getByText(/It is checked\./)).toHaveCount(0);
    await narrow(page, 375, "My appointment alerts, opted out");
    await shot(page, "my-alerts-opted-out-375");
  });
});
