import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { DEMO_WORDS } from "@/lib/demo/words";
import { TRADE_FACTS } from "@/lib/demo/trades";
import { LINES } from "@/lib/receptionist/lines";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDemoProspect, signedUp } from "./users";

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
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ds-3";
const FEE = LINES.feeQuote({ cents: 8_900, label: "diagnostic" });
let owner: Credentials;
let clientId = 0;
let prospectId = 0;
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
// a demo client's contact page: none of them, and the reason in their place (by the phone, under Invoices, under Documents for signature)
async function noLiveSends(page: Page) {
  await expect(page.getByText(NO_LIVE)).toHaveCount(3);
  await expect(page.getByText(NO_LIVE).first()).toBeVisible();
  for (const send of liveSends(page)) await expect(send).toHaveCount(0);
}
// a line typed and sent (Enter), and the receptionist's answer in the log
async function say(page: Page, text: string, answer: string | RegExp) {
  const box = page.getByLabel(DEMO_WORDS.line);
  await box.fill("");
  await box.pressSequentially(text);
  await box.press("Enter");
  await expect(log(page)).toContainText(answer);
}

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
    clientId = await createPackClient(owner, CLIENT, "hvac");
    prospectId = await seedDemoProspect(owner, clientId, BUSINESS, TRADE_FACTS.hvac.urgent);
  });
  test.afterAll(async () => {
    await claude?.close();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(PLAIN);
    await deleteUserByEmail(ownerEmail);
    await deleteUserByEmail(adminEmail);
    await deleteUserByEmail(staffEmail);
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
    await say(page, "Can someone come look at my water heater next week?", /I have \w+day at \d/); // DS-8: code reads the times for a visit line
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
    const visits = sql<{ id: number }>(
      `insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
       select client_id, 'Visits', 'visits', 'personal', owner_user_id, 60, 60, 0, 60, 'phone' from public.calendars where client_id = ${clientId} and slug = 'service-visits' returning id`,
    )[0]!.id;
    sql(`insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) select client_id, ${visits}, user_id, schedule_id from public.calendar_members where client_id = ${clientId} and calendar_id <> ${visits} limit 1 returning calendar_id`);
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

  // DS-9 (C541): an admin and a staff member, who cannot read demo_prospects, see the demo contact as the owner does
  for (const role of ["admin", "staff"] as const) {
    test(`an ${role === "admin" ? "admin" : "assigned staff member"} on a demo contact: no call or send, the reason in their place`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1440, height: 1000 });
      const member = await signedUp(role === "admin" ? adminEmail : staffEmail, { role, clientIds: role === "staff" ? [clientId] : [] });
      const contact = sql<{ id: number }>(`insert into public.contacts (client_id, first_name, phone) values (${clientId}, 'Rae', '+1610555018${role === "admin" ? 8 : 9}') returning id`)[0]!.id;
      await loginWithMfa(page, member);
      await page.goto(`/clients/${clientId}/contacts/${contact}`);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1, name: "Rae" })).toBeVisible();
      await noLiveSends(page);
      await axe(page);
    });
  }

  // DS-7 (C537): every other client is unchanged
  test("a client with no demo prospect keeps Call and Send a message on its contact page", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const plain = await createPackClient(owner, PLAIN, "hvac");
    const contact = sql<{ id: number }>(`insert into public.contacts (client_id, first_name, phone) values (${plain}, 'Pat', '+16105550142') returning id`)[0]!.id;
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${plain}/contacts/${contact}`);
    await hydrated(page);
    // DS-9 (C541): and every other send
    for (const send of liveSends(page)) await expect(send).toBeVisible();
    await expect(page.getByText(NO_LIVE)).toHaveCount(0);
  });
});
