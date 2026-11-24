import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { SERIES_WORDS } from "@/lib/calendars/series";
import { claimProblems } from "@/lib/funding/claims";
import { DEMO_WORDS } from "@/lib/demo/words";
import { TRADE_FACTS } from "@/lib/demo/trades";
import { LINES } from "@/lib/receptionist/lines";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { bookSeries, createPackClient, deleteClientsNamed, deleteUserByEmail, makeSingleAgencyOwn, putOnPlan, restoreOwnAgency, seedCallingClient, seedDemoProspect, setCallMode, signedUp } from "./users";

// Task DS-3 (demo spec §2 D-f to D-h, §5 Flow B, §8, §9 DS-3): Try it, the typed demo chat, with real input only (typing, clicks, keys).
// The four code-first lines need no model: "how much to fix a furnace?" (the fee, not the urgent offer, with HVAC's prefilled urgent words),
// "are you a robot?" (the honest answer), "no heat, it's 15 degrees" then "yes" (the on-call card), "I smell gas" (the safety line once with
// its note, the alert card). The sales script's booking lines get no urgent offer (the Claude stand-in answers them; no key reaches
// Anthropic). End: the after-chat panel links to the contact page, which shows the call as "Typed demo". The Missed call card. Axe at 1440
// and 390; the gas chat and the missed-call card by keyboard only. Nothing is sent: no message row for the client. The prospect is seeded with
// DS-2's own definers (DS-4's pages may not exist yet). Screenshots (chromium only) go to the ledger's design record, never staged.
const BUSINESS = "Comfort Air E2E";
const CLIENT = `${BUSINESS} (Demo)`;
const PLAIN = "E2E Demo Chat Plain"; // DS-7 (C537): a client with no demo prospect, whose contact page keeps Call and Send
const NO_LIVE = "Typed demo: no calls or messages";
const ownerEmail = "e2e-demo-chat-owner@example.com";
const adminEmail = "e2e-demo-chat-admin@example.com"; // DS-9 (C541): an admin and a staff member, who cannot read demo_prospects
const staffEmail = "e2e-demo-chat-staff@example.com";
const plainStaffEmail = "e2e-demo-chat-plain-staff@example.com"; // DS-10 fix round 1 (review M1): staff on the plain client
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ds-3";
const FEE = LINES.feeQuote({ cents: 8_900, label: "diagnostic" });
let owner: Credentials;
let clientId = 0;
let prospectId = 0;
let plainId = 0; // DS-9: the client with no demo prospect, made by the first test that needs it
let claude: AnthropicMock;

const sql = <T>(query: string) => localQuery<T>(query);
async function shot(page: Page, browser: string, name: string) {
  if (browser !== "chromium") return; // one record of each screen (C420)
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function checks(page: Page, what: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways`).toBe(true);
  await axe(page);
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeEnabled(); // DS-7: Start chat is disabled while Try it loads; Tab presses before that ran out under load
  for (let i = 0; i < 80 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
const open = async (page: Page) => {
  await page.goto(`/agency/demo/${prospectId}/receptionist`);
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1, name: `Try it: ${BUSINESS}` })).toBeVisible();
};
const log = (page: Page) => page.getByRole("log");
// DS-9 (C541): everything on a contact page that calls or sends: Call, Send a message, the top bar's phone button, Request a payment, Send for
// signature, New invoice and New estimate
const liveSends = (page: Page) => [
  page.getByRole("button", { name: /^Call / }),
  page.getByRole("button", { name: "Send a message" }),
  page.getByRole("button", { name: "Make a call" }),
  page.locator("summary").filter({ hasText: /^Request a payment$/ }),
  page.locator("summary").filter({ hasText: /^Send for signature$/ }),
  page.getByRole("button", { name: "New invoice" }),
  page.getByRole("button", { name: "New estimate" }),
];
// a demo client's contact or deal page: none of them, nor an invoice's own Send, and the reason in their place (by the phone, under Invoices,
// under Documents for signature)
async function noLiveSends(page: Page) {
  await expect(page.getByText(NO_LIVE)).toHaveCount(3);
  await expect(page.getByText(NO_LIVE).first()).toBeVisible();
  for (const send of liveSends(page)) await expect(send).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Send / })).toHaveCount(0); // DS-9 fix round 1 (EN846 I1): the draft invoice's Send too
}
// DS-9 fix round 1 (EN846 I1): the Book dialog opened from `where` books but sends nothing: no one-time link. DS-10 fix round 1 (EN852 R2):
// and says why only where it took one out; on the receptionist's service menu (no booking page, no deposit) it has none to take out. Fix
// round 2 (re-review m2): from a record (`record`: a contact, a deal, a thread), "Visits", whose page books, would offer the link, so the
// reason stands in its place: the page told the dialog its client is a demo
async function bookSendsNothing(page: Page, where: Locator, record: boolean) {
  await where.getByRole("button", { name: "Book appointment" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Calendar").selectOption({ label: "Service visits" });
  await expect(dialog.getByRole("button", { name: /^Book/ })).toBeVisible();
  await expect(dialog.getByText(NO_LIVE)).toHaveCount(0);
  await expect(dialog.getByRole("region", { name: "Send a one-time link" })).toHaveCount(0);
  if (record) {
    await dialog.getByLabel("Calendar").selectOption({ label: "Visits" });
    await expect(dialog.getByText(NO_LIVE)).toBeVisible();
    await expect(dialog.getByRole("region", { name: "Send a one-time link" })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}
// DS-10 (C549): the draft invoice's Change opens the editor, which saves but sends nothing: no Save and send, and the reason in its place
async function changeSendsNothing(page: Page) {
  await page.getByRole("region", { name: "Invoices" }).getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: /^Change / }).click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByRole("button", { name: "Save draft" })).toBeVisible();
  await expect(editor.getByText(NO_LIVE)).toBeVisible();
  await expect(editor.getByRole("button", { name: "Save and send" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
}
// DS-10 (C551): Payments' New invoice, Documents' Send to many (and its page, opened by its address) and Win-back's Start, each with the
// reason in its place on a demo client (`demo`), or there on any other client. Fix round 1 (review M1): the Send to many form itself (each
// client has a template the contact signs) and Start win-back too; `staff` are told that owners and admins start one
async function pageSends(page: Page, id: number, demo: boolean, staff = false) {
  const at = async (path: string, heading: string) => {
    await page.goto(`/clients/${id}${path}`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
    await expect(page.getByText(NO_LIVE)).toHaveCount(demo ? 1 : 0);
  };
  await at("/invoices", "Payments");
  await expect(page.getByRole("button", { name: "New invoice" })).toHaveCount(demo ? 0 : 1);
  await at("/documents", "Documents");
  await expect(page.getByRole("link", { name: "Send to many" })).toHaveCount(demo ? 0 : 1);
  await at("/documents/bulk/new", "Send to many");
  await expect(page.getByLabel("Which template")).toHaveCount(demo ? 0 : 1);
  await at("/win-back?audience=no_visit", "Who it reaches");
  await expect(page.getByRole("button", { name: "Start win-back" })).toHaveCount(demo || staff ? 0 : 1);
  await expect(page.getByText("Owners and admins start a win-back.")).toHaveCount(!demo && staff ? 1 : 0);
}
// DS-10 fix round 1 (review M1): a template the contact signs, so Send to many has its form (a stored file's row; the page reads no file)
function seedTemplate(id: number) {
  sql(`with d as (insert into public.vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
         values (${id}, 'contract', 'contract-1.pdf', 'application/pdf', 1000, 'stored', 'staff', '${id}/${randomUUID()}') returning id)
       insert into public.signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles)
       select ${id}, 'Service agreement', 'Service agreement', d.id, decode(repeat('ab', 32), 'hex'), 1, '[{"position": 1, "role": "Client", "signer": "contact"}]' from d returning id`);
}
// DS-7 (C536): a calendar whose page books ("Visits", personal, the owner's), made by the first test that needs it. DS-10 fix round 2
// (re-review m2): so a run of one test (-g) finds it too; not in beforeAll, since the 390 test checks the missed-call text has no link yet
function visitsCalendar(): number {
  const made = sql<{ id: number }>(`select id from public.calendars where client_id = ${clientId} and slug = 'visits'`)[0];
  if (made) return made.id;
  const visits = sql<{ id: number }>(
    `insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
     select client_id, 'Visits', 'visits', 'personal', owner_user_id, 60, 60, 0, 60, 'phone' from public.calendars where client_id = ${clientId} and slug = 'service-visits' returning id`,
  )[0]!.id;
  sql(`insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) select client_id, ${visits}, user_id, schedule_id from public.calendar_members where client_id = ${clientId} and calendar_id <> ${visits} limit 1 returning calendar_id`);
  return visits;
}
// DS-9 fix round 1 (EN846 I1): a demo contact with a deal, a draft invoice on that deal and a missed call, whose conversation the inbox opens
function seedDemoRecords(first: string, phone: string): { contact: number; deal: number; conversation: number } {
  const { contact, deal } = sql<{ contact: number; deal: number }>(
    `with k as (insert into public.contacts (client_id, first_name, phone) values (${clientId}, '${first}', '${phone}') returning id),
     p as (select id from public.pipelines where client_id = ${clientId} order by position, id limit 1),
     s as (select x.id from public.pipeline_stages x join p on p.id = x.pipeline_id where x.kind = 'open' order by x.position, x.id limit 1),
     d as (insert into public.opportunities (client_id, pipeline_id, stage_id, name, contact_id) select ${clientId}, p.id, s.id, '${first} furnace', k.id from p, s, k returning id, contact_id),
     i as (insert into public.invoices (client_id, contact_id, opportunity_id, provider, kind, status, total_cents, description)
           select ${clientId}, d.contact_id, d.id, 'manual', 'invoice', 'draft', 8900, 'Diagnostic visit' from d returning id)
     select k.id as contact, d.id as deal from k, d, i`,
  )[0]!;
  sql(`insert into public.calls (client_id, contact_id, provider, provider_call_id, direction, answered, started_at) values (${clientId}, ${contact}, 'twilio', 'CAds9${contact}', 'in', false, now() - interval '5 minutes') returning id`);
  const conversation = sql<{ id: number }>(`select id from public.conversations where client_id = ${clientId} and contact_id = ${contact}`)[0]!.id;
  return { contact, deal, conversation };
}
// a line typed and sent (Enter), and the receptionist's answer in the log
async function say(page: Page, text: string, answer: string | RegExp) {
  const box = page.getByLabel(DEMO_WORDS.line);
  await box.fill("");
  await box.pressSequentially(text);
  await box.press("Enter");
  await expect(log(page)).toContainText(answer);
}

let ownBefore: number | null | undefined;
test.describe.serial("the typed demo chat", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(PLAIN);
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    // the receptionist's turns (streamed) get one plain sentence; the call summary keeps the stand-in's three lines
    claude.reply = (body) =>
      body.stream === true
        ? { status: 200, body: { id: "msg_demo", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: "Sure, I can help with that." }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 900, output_tokens: 20 } } }
        : null;
    owner = await signedUp(ownerEmail, { role: "owner" });
    ownBefore = await makeSingleAgencyOwn(); // C609: only our own agency's demo prospects start a chat
    clientId = await createPackClient(owner, CLIENT, "hvac");
    prospectId = await seedDemoProspect(owner, clientId, BUSINESS, TRADE_FACTS.hvac.urgent);
    seedTemplate(clientId);
  });
  test.afterAll(async () => {
    if (ownBefore !== undefined) restoreOwnAgency(ownBefore);
    await claude?.close();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(PLAIN);
    await deleteUserByEmail(ownerEmail);
    await deleteUserByEmail(adminEmail);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(plainStaffEmail);
  });

  test("at 1440: the fee, the honest answer, booking lines with no urgent offer; End and the contact page's Typed demo call; then urgent, yes, the on-call card", async ({ page, browserName }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await loginWithMfa(page, owner);
    await open(page);
    await checks(page, "Try it before a chat");
    await page.getByRole("button", { name: DEMO_WORDS.start }).click();
    await expect(log(page)).toContainText(LINES.notice(BUSINESS, { record: true, emergencies: false, lawFirm: false }));
    await expect(log(page)).toContainText(LINES.opener(null));
    await expect(page.getByLabel(DEMO_WORDS.line)).toBeFocused();

    await say(page, "how much to fix a furnace?", FEE);
    await expect(log(page)).not.toContainText(LINES.urgentOffer);
    await say(page, "are you a robot?", LINES.ai(BUSINESS));
    // DS-8: code reads the times for a visit line; spokenTime adds the date once a slot is 6 or more days away ("Monday, November 23 at 8 AM")
    await say(page, "Can someone come look at my water heater next week?", /I have \w+day(, \w+ \d{1,2})? at \d/);
    await say(page, "I'd like a tune-up on my AC", "Sure, I can help with that.");
    await expect(log(page)).not.toContainText(LINES.urgentOffer); // the sales script's booking lines (C514)

    await page.getByRole("button", { name: DEMO_WORDS.end }).click();
    const after = page.getByRole("region", { name: DEMO_WORDS.after.title });
    await expect(after).toBeVisible();
    await expect(page.getByRole("heading", { name: DEMO_WORDS.after.title })).toBeFocused();
    await expect(after).toContainText("Wanted");
    await expect(after).toContainText("A visit for the upstairs AC, which blows warm air.");
    await checks(page, "the after-chat panel at 1440");
    expect(claimProblems(await page.getByRole("main").innerText())).toEqual([]);
    await shot(page, browserName, "after-chat-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await checks(page, "the after-chat panel at 390");
    await shot(page, browserName, "after-chat-390");
    await page.setViewportSize({ width: 1440, height: 1000 });

    await after.getByRole("link", { name: DEMO_WORDS.after.open }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/contacts/\\d+$`));
    await expect(page.getByText(/^Typed demo, \d+ (sec|min)$/).first()).toBeVisible();
    await expect(page.getByRole("region", { name: /^Call notes, / }).first()).toBeVisible();
    // DS-7 (C537): a demo client's contact offers no live Call or Send a message (Call rang the owner's own phone), and says why; DS-9
    // (C541): nor the top bar's phone button, a payment request, a signature request or a new invoice
    await noLiveSends(page);
    await shot(page, browserName, "contact-typed-demo-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText(/^Typed demo, \d+ (sec|min)$/).first()).toBeVisible();
    await shot(page, browserName, "contact-typed-demo-390");
    await page.setViewportSize({ width: 1440, height: 1000 });

    await open(page);
    await page.getByRole("button", { name: DEMO_WORDS.start }).click();
    await expect(page.getByLabel(DEMO_WORDS.line)).toBeFocused();
    await say(page, "no heat, it's 15 degrees", LINES.urgentOffer);
    await say(page, "yes", LINES.transferOnCall);
    const card = log(page).getByRole("group", { name: DEMO_WORDS.cards.on_call.title });
    await expect(card).toContainText(DEMO_WORDS.cards.on_call.tag);
    await expect(card).toContainText("ending 9876");
    await expect(page.getByRole("region", { name: DEMO_WORDS.after.title })).toBeVisible();
    await checks(page, "the on-call card at 1440");
    await shot(page, browserName, "on-call-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await checks(page, "the on-call card at 390");
    await shot(page, browserName, "on-call-390");

    // D-g: nothing reached anyone: no message of any channel for the client; the demo contacts hold only 555-01xx numbers and no email
    expect(sql<{ n: number }>(`select count(*)::int as n from messages where client_id = ${clientId}`)[0]!.n).toBe(0);
    expect(sql<{ phone: string; email: string | null }>(`select phone, email from contacts where client_id = ${clientId} and source = 'Typed demo'`).every((c) => /^\+161055501\d\d$/.test(c.phone) && c.email === null)).toBe(true);
  });

  test("at 390 by keyboard only: I smell gas, the safety line once with its note and the alert card; the missed-call card", async ({ page, browserName }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await open(page);
    await checks(page, "Try it at 390");
    await tabTo(page, page.getByRole("button", { name: DEMO_WORDS.start }));
    await page.keyboard.press("Enter");
    const box = page.getByLabel(DEMO_WORDS.line);
    await expect(box).toBeFocused();
    await page.keyboard.type("I smell gas");
    await page.keyboard.press("Enter");
    await expect(log(page)).toContainText(LINES.gas);
    await expect(log(page).getByText(LINES.gas)).toHaveCount(1); // said twice on a call, shown once (D-h, EN813)
    await expect(log(page)).toContainText(DEMO_WORDS.saidTwice);
    const card = log(page).getByRole("group", { name: DEMO_WORDS.cards.gas.title });
    await expect(card).toContainText(DEMO_WORDS.cards.gas.tag);
    await expect(page.getByRole("heading", { name: DEMO_WORDS.after.title })).toBeFocused();
    await checks(page, "the gas card at 390");
    await shot(page, browserName, "gas-390");

    const missed = page.getByRole("button", { name: DEMO_WORDS.missedCallButton });
    await tabTo(page, missed);
    await page.keyboard.press("Enter");
    const text = page.getByRole("region", { name: DEMO_WORDS.textBackTitle });
    await expect(text).toContainText(DEMO_WORDS.textBackTag);
    // DS-7 (C536): the receptionist's calendar is the service menu, whose page books nothing, and no other page opens: no link
    await expect(text).toContainText(`Sorry we missed your call at ${BUSINESS}. How can we help? Reply STOP to opt out.`);
    await expect(text).not.toContainText("Book online");
    await expect(page.getByRole("button", { name: DEMO_WORDS.hideMissedCall })).toBeFocused();
    await checks(page, "the missed-call card at 390");
    await shot(page, browserName, "missed-call-390");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await checks(page, "the gas card and the missed-call card at 1440");
    await shot(page, browserName, "gas-1440");
    expect(sql<{ n: number }>(`select count(*)::int as n from messages where client_id = ${clientId}`)[0]!.n).toBe(0);
  });

  // DS-7 (C536): the link is a page that opens (the client's booking page, by the booking page's own rule), never the service menu's
  test("once a calendar books online, the missed-call text links its page, and the page opens", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    visitsCalendar();
    await loginWithMfa(page, owner);
    await open(page);
    await page.getByRole("button", { name: DEMO_WORDS.missedCallButton }).click();
    const text = page.getByRole("region", { name: DEMO_WORDS.textBackTitle });
    await expect(text).toContainText(`Sorry we missed your call at ${BUSINESS}. How can we help? Book online: `);
    const link = /Book online: (\S+) Reply STOP/.exec(await text.innerText())?.[1];
    expect(link).toMatch(/\/b\/[^/]+\/visits$/);
    await page.goto(link!);
    await expect(page).toHaveTitle(/^Book Visits · /);
    await expect(page.getByText("This booking page is not available")).toHaveCount(0);
  });

  // DS-9 (C541): an admin and a staff member, who cannot read demo_prospects, see the demo contact as the owner does. Fix round 1 (EN846 I1,
  // M7): the deal page and a Conversations thread too (Call <first>, Call back, the composer), for the owner as well
  for (const role of ["owner", "admin", "staff"] as const) {
    const who = { owner: "the owner", admin: "an admin", staff: "an assigned staff member" }[role];
    test(`${who} on a demo client's contact, deal and thread: no call or send, the reason in their place`, async ({ page }) => {
      test.setTimeout(360_000); // DS-10: and the editor, a repeating visit's Cancel and four more pages
      await page.setViewportSize({ width: 1440, height: 1000 });
      const member = role === "owner" ? owner : await signedUp(role === "admin" ? adminEmail : staffEmail, { role, clientIds: role === "staff" ? [clientId] : [] });
      const first = { owner: "Rae", admin: "Sol", staff: "Ty" }[role];
      const { contact, deal, conversation } = seedDemoRecords(first, { owner: "+16105550187", admin: "+16105550188", staff: "+16105550189" }[role]);
      const books = role !== "staff"; // staff on no calendar book nothing, so they have no Book appointment
      visitsCalendar(); // DS-10 fix round 2 (re-review m2): the Book dialog's calendar whose page books
      // the owner can call (a Twilio number and their cell), so a call's Call back would show on any other client
      if (role === "owner") {
        await seedCallingClient(clientId, { sid: `AC${"d59".padEnd(32, "0")}`, token: "ds9-e2e-token" }, "+16105550900");
        await setCallMode(ownerEmail, "phone", "+13125550190");
      }
      await loginWithMfa(page, member);
      await page.goto(`/clients/${clientId}/contacts/${contact}`);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
      await noLiveSends(page);
      await axe(page);
      await changeSendsNothing(page);
      if (books) await bookSendsNothing(page, page.getByRole("region", { name: "Appointments" }), true);

      await page.goto(`/clients/${clientId}/opportunities/${deal}`);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1, name: `${first} furnace` })).toBeVisible();
      await noLiveSends(page);
      if (books) await bookSendsNothing(page, page.getByRole("region", { name: "Appointments" }), true);

      if (books) {
        await page.goto(`/clients/${clientId}/calendar`);
        await hydrated(page);
        await bookSendsNothing(page, page.getByRole("main"), false); // the board: no record, so no link to take out
        // DS-10 (C549): a repeating visit's Cancel in the panel tells no one (a weekday 9 days on, 11 AM or 1 PM in Chicago, either offset)
        const day = new Date(Date.now() + 9 * 86_400_000);
        while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
        day.setUTCHours(role === "owner" ? 17 : 19, 0, 0, 0);
        const calendar = sql<{ id: number }>(`select id from public.calendars where client_id = ${clientId} and slug = 'service-visits'`)[0]!.id;
        const visit = await bookSeries(owner, calendar, contact, day);
        await page.goto(`/clients/${clientId}/calendar?date=${day.toISOString().slice(0, 10)}&open=${visit}`);
        await hydrated(page);
        await page.locator("aside[aria-labelledby='appointment-name']").getByRole("button", { name: "Cancel", exact: true }).click();
        const cancel = page.getByRole("dialog");
        await expect(cancel.getByText(SERIES_WORDS.scope)).toBeVisible(); // a repeating visit's cancel
        await expect(cancel.getByText(NO_LIVE)).toBeVisible();
        await expect(cancel.getByRole("checkbox", { name: /^Tell / })).toHaveCount(0);
        await cancel.getByRole("button", { name: "Keep it" }).click();
        await expect(cancel).toHaveCount(0);
      }
      // before the thread: the inbox redraws itself when the thread is read (router.refresh()), and a page change during that redraw is cut
      // off by Next.js's own reload of the inbox (WebKit)
      await pageSends(page, clientId, true);

      await page.goto(`/clients/${clientId}/conversations?c=${conversation}`);
      await hydrated(page);
      await expect(page.locator("#thread-name")).toHaveText(first); // the thread's heading (the details pane has its own)
      await expect(page.getByRole("button", { name: `Call ${first}` })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Call back" })).toHaveCount(0);
      await expect(page.getByRole("radiogroup", { name: "Write as" })).toHaveCount(0); // the composer
      await expect(page.getByText(NO_LIVE)).toHaveCount(2); // in place of Call <first> and of the composer
      await axe(page);
      if (books) await bookSendsNothing(page, page.getByRole("complementary", { name: `About ${first}` }), true);
    });
  }

  // DS-7 (C537): every other client is unchanged; DS-9 fix round 1 (EN846 M7): for an admin too
  const plain = async () => {
    if (plainId) return plainId;
    plainId = await createPackClient(owner, PLAIN, "hvac");
    await putOnPlan(plainId, { plan_key: "starter" }); // DS-10: Win-back's campaigns module, as the demo client has
    seedTemplate(plainId);
    return plainId;
  };
  for (const role of ["owner", "admin"] as const) {
    test(`a client with no demo prospect keeps every call and send on its contact page (${role})`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await plain();
      const member = role === "owner" ? owner : await signedUp(adminEmail, { role: "admin" });
      const contact = sql<{ id: number }>(`insert into public.contacts (client_id, first_name, phone) values (${plainId}, 'Pat', '+1610555014${role === "owner" ? 2 : 3}') returning id`)[0]!.id;
      await loginWithMfa(page, member);
      await page.goto(`/clients/${plainId}/contacts/${contact}`);
      await hydrated(page);
      // DS-9 (C541): and every other send
      for (const send of liveSends(page)) await expect(send).toBeVisible();
      await expect(page.getByText(NO_LIVE)).toHaveCount(0);
      await pageSends(page, plainId, false); // DS-10 (C551)
    });
  }
  // DS-10 fix round 1 (review M1): an assigned staff member on that client: New invoice, Send to many and its form; Start is for owners and
  // admins, said in words
  test("a client with no demo prospect keeps New invoice and Send to many for an assigned staff member", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const staff = await signedUp(plainStaffEmail, { role: "staff", clientIds: [await plain()] });
    await loginWithMfa(page, staff);
    await pageSends(page, plainId, false, true);
  });
});
