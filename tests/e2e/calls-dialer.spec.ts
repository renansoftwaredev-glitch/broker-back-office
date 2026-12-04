import { type Browser, type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type MockAccount, startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { TWILIO_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import {
  callContact, contactsWithPhone, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, endCallsOf, enrollTotp, makePlatformOwner, phoneNumbersOf,
  putOnPlan, restorePlatformOwner, seedCallingClient, seedThreadWith, setCallMode, setForwardTo, setMessagingService,
} from "./users";
import { installVoiceShim, type VoiceLog } from "./voice-shim";

// Calling where people expect it (Task R4b-4, Rulings EN344 and EN345), with the dialer's SDK replaced by the test stand-in (voice-shim.ts)
// and Twilio by its mock: the top bar's phone button opens "Make a call" from the keyboard and gives focus back on Escape; a search and
// Call starts a call in this browser; a typed number (keypad and keyboard) that is a contact's calls that contact, and a new one asks
// first, then makes the contact (source Dialer) and calls it; the thread header's "Call <first name>" calls on a ready client, says what is
// missing on one that is not set up, and is disabled for a contact with no phone; Settings, Phone numbers renames a number, buys one after
// the price question, and makes it the default. Task R6a-6: the outcome Do not call asks first, then the number is never called again; in
// Trifecta's own account an owner uploads the national do-not-call list on Settings, Phone numbers (a client account has no such section).
// axe at each step, and nothing scrolls sideways at 390 px.
const ownerEmail = "e2e-calls-dialer-owner@example.com";
const READY = "E2E Dialer Ready";
const NOT_READY = "E2E Dialer Not Ready";
const FUNDING = "E2E Dialer Funding";
const CREDIT = "E2E Dialer Credit";
const OWN = "E2E Dialer Trifecta"; // Task R6a-6: an ai-agency own account, made Trifecta's own for one test
const NUMBER = "+13125550176";
const ANN_PHONE = "(312) 555-0111";
let owner: Credentials;
let clientId = 0;
let bareId = 0;
let fundingId = 0;
let creditId = 0;
let ann = 0;
let twilio: TwilioMock;
let account: MockAccount;

// axe: the shared one (helpers.ts), which waits for running animations first. This file's own scanned at once and once read the "Make a
// call" panel half-way through its 100 ms fade-in (color-contrast on its heading, R6a-6 gate), which no person sees.
// polled: an open panel is placed again a frame after the window changes size
const noSidewaysScroll = async (page: Page, what: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: `${what} does not scroll sideways at 390 px` }).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
};
const voiceLog = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as { __voice: { log: VoiceLog } }).__voice.log)) as VoiceLog);

async function signedIn(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await installVoiceShim(context, "ok");
  const page = await context.newPage();
  await loginWithMfa(page, owner);
  return { context, page };
}
// a page of the client, with the browser registered for calls in
async function onContacts(page: Page) {
  await page.goto(`/clients/${clientId}/contacts`);
  await hydrated(page);
  await expect.poll(async () => (await voiceLog(page)).registered).toBeGreaterThan(0);
}
// the top bar's phone button, pressed: its panel and its field
async function openDialer(page: Page) {
  await onContacts(page);
  await page.getByRole("button", { name: "Make a call" }).click();
  const panel = page.getByRole("dialog", { name: "Make a call" });
  return { panel, field: panel.getByLabel("Search contacts or type a number") };
}
// the contact's quiet hours may ask first, depending on the hour where the contact's number is ("Call anyway?", EN313)
async function calling(panel: Locator) {
  await expect(panel.getByRole("status").filter({ hasText: /Calling your phone ending 0190|Call anyway\?/ })).toBeVisible();
  const asked = panel.getByRole("button", { name: "Call anyway" });
  if (await asked.isVisible()) await asked.click();
  await expect(panel.getByRole("status").filter({ hasText: "Calling your phone ending 0190. Answer it and press 1, and we connect you." })).toBeVisible();
}

test.describe.serial("calling where people expect it", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(READY); // left by an interrupted run
    await deleteClientsNamed(NOT_READY);
    await deleteClientsNamed(FUNDING);
    await deleteClientsNamed(CREDIT);
    await deleteClientsNamed(OWN);
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, READY, "hvac");
    bareId = await createPackClient(owner, NOT_READY, "hvac");
    fundingId = await createPackClient(owner, FUNDING, "funding");
    creditId = await createPackClient(owner, CREDIT, "credit-repair");
    account = twilio.addAccount();
    twilio.addNumber(account, NUMBER);
    ann = await seedCallingClient(clientId, account, NUMBER);
    await setCallMode(ownerEmail, "both", "+13125550190");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(READY);
    await deleteClientsNamed(NOT_READY);
    await deleteClientsNamed(FUNDING);
    await deleteClientsNamed(CREDIT);
    await deleteClientsNamed(OWN);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
  });

  test("the top bar's phone button: the keyboard opens it and Escape gives focus back; a search and Call calls in this browser", async ({ browser }) => {
    const { context, page } = await signedIn(browser);
    await onContacts(page);
    const button = page.getByRole("button", { name: "Make a call" });
    await button.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog", { name: "Make a call" });
    const field = panel.getByLabel("Search contacts or type a number");
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await field.fill("Ann");
    const found = panel.getByRole("list", { name: "Contacts found" });
    await expect(found).toContainText("Ann Caller");
    await expect(found).toContainText(ANN_PHONE);
    await expect(panel.getByRole("status").filter({ hasText: "1 contact found." })).toBeAttached(); // said to screen readers (fix round 1, m6)
    await axe(page);
    await noSidewaysScroll(page, "the dialer");
    await found.getByRole("button", { name: `Call ${ANN_PHONE}` }).click();
    await panel.getByRole("group", { name: "Call how?" }).getByRole("button", { name: "This browser" }).click();
    const dialer = page.getByRole("region", { name: "Call in this browser" });
    await expect(dialer).toBeVisible();
    await expect.poll(async () => (await voiceLog(page)).connects.length).toBe(1);
    expect(await callContact(Number((await voiceLog(page)).connects[0]!.call))).toBe(ann); // the call is Ann's, by her contact id
    await dialer.getByRole("button", { name: "Hang up" }).click();
    await expect(dialer).toHaveCount(0);
    await context.close();
  });

  test("a typed number: a contact's calls that contact; a new one asks, then Add and call makes the contact and calls it", async ({ browser }) => {
    await endCallsOf(ownerEmail);
    const { context, page } = await signedIn(browser);
    // Ann's number, typed: the panel lists Ann, and the big Call finds her (no new contact) and calls her by my phone
    let { panel, field } = await openDialer(page);
    await field.fill(ANN_PHONE);
    await expect(panel.getByRole("list", { name: "Contacts found" })).toContainText("Ann Caller");
    await panel.getByRole("button", { name: `Call ${ANN_PHONE}`, exact: true }).last().click();
    await panel.getByRole("group", { name: "Call how?" }).getByRole("button", { name: "My phone" }).click();
    await calling(panel);
    expect(await contactsWithPhone(clientId, "+13125550111")).toEqual([{ id: ann, source: null }]);
    const placed = account.calls.length;
    expect(account.calls.at(-1)!.to).toBe("+13125550190");

    // a new number, part on the keypad (real buttons with names) and part on the keyboard
    await endCallsOf(ownerEmail);
    ({ panel, field } = await openDialer(page));
    await panel.getByRole("button", { name: "Keypad" }).click();
    const pad = panel.getByRole("group", { name: "Keypad" });
    for (const digit of "484") await pad.getByRole("button", { name: digit, exact: true }).click();
    await field.focus();
    await page.keyboard.press("End"); // typing goes on after the keypad's digits
    await field.pressSequentially("5550123");
    await expect(field).toHaveValue("4845550123");
    await pad.getByRole("button", { name: "Delete the last digit" }).click();
    await pad.getByRole("button", { name: "3", exact: true }).click();
    await expect(panel.getByRole("status").filter({ hasText: "(484) 555-0123, ready to call." })).toBeAttached(); // fix round 1, m6
    await panel.getByRole("button", { name: "Call (484) 555-0123" }).click();
    const ask = panel.getByRole("group", { name: "Add (484) 555-0123 as a new contact and call?" });
    await expect(ask.getByRole("button", { name: "Add and call" })).toBeFocused();
    expect(await contactsWithPhone(clientId, "+14845550123")).toEqual([]); // asking makes nothing
    await axe(page);
    await ask.getByRole("button", { name: "Add and call" }).click();
    await panel.getByRole("group", { name: "Call how?" }).getByRole("button", { name: "My phone" }).click();
    await calling(panel);
    expect(await contactsWithPhone(clientId, "+14845550123")).toEqual([{ id: expect.any(Number), source: "Dialer" }]);
    expect(account.calls).toHaveLength(placed + 1);
    await noSidewaysScroll(page, "the dialer after a call");
    await context.close();
  });

  test("the thread header's Call <first name>: it calls on a ready client, says what is missing on one not set up, and is disabled with no phone", async ({ browser }) => {
    await endCallsOf(ownerEmail);
    const { context, page } = await signedIn(browser);
    const bea = await seedThreadWith(clientId, "Bea", "+13125550131");
    await page.goto(`/clients/${clientId}/conversations?c=${bea.conversationId}`);
    await hydrated(page);
    const call = page.getByRole("button", { name: "Call Bea (312) 555-0131" });
    await expect(call).toBeVisible();
    await call.click();
    await expect(page.getByRole("group", { name: "Call how?" }).getByRole("button", { name: "This browser" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(call).toBeFocused();
    await axe(page);

    // not set up: the button shows; pressing it says what is missing, with the link for an owner; the top bar's panel says the same
    const cy = await seedThreadWith(bareId, "Cy", "+13125550132");
    await page.goto(`/clients/${bareId}/conversations?c=${cy.conversationId}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Call Cy (312) 555-0132" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Calls need a phone number on this business." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Connect a phone number in Settings, Phone numbers" })).toHaveAttribute("href", `/clients/${bareId}/settings/phone-numbers`);
    await page.getByRole("button", { name: "Make a call" }).click();
    const panel = page.getByRole("dialog", { name: "Make a call" });
    await expect(panel).toContainText("Calls need a phone number on this business. Connect a phone number in Settings, Phone numbers.");
    await axe(page);
    await page.keyboard.press("Escape");

    // Ruling EN962 (F2-N): a funding account calls through its own Twilio as every other pack: the phone button shows and says what is
    // missing; a credit-repair client (texts through GoHighLevel only) has none (fix round 1, m4)
    await page.goto(`/clients/${fundingId}/contacts`);
    await hydrated(page);
    await page.getByRole("button", { name: "Make a call" }).click();
    await expect(page.getByRole("dialog", { name: "Make a call" })).toContainText("Calls need a phone number on this business. Connect a phone number in Settings, Phone numbers.");
    await page.keyboard.press("Escape");
    await page.goto(`/clients/${creditId}/contacts`);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Make a call" })).toHaveCount(0);

    // no phone on the contact: shown, disabled, and why
    const dee = await seedThreadWith(bareId, "Dee", null);
    await page.goto(`/clients/${bareId}/conversations?c=${dee.conversationId}`);
    await hydrated(page);
    const none = page.getByRole("button", { name: "Call Dee" });
    await expect(none).toHaveAttribute("aria-disabled", "true");
    await expect(none).toHaveAccessibleDescription("No phone number on this contact");
    await none.hover();
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("No phone number on this contact"); // the tooltip
    await axe(page);
    await noSidewaysScroll(page, "the thread header");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "Call Dee" })).toBeVisible(); // its name stays for screen readers below 768 px
    await context.close();
  });

  test("Settings, Phone numbers: rename a number, buy one after the price question, and make it the default", async ({ browser }) => {
    const { context, page } = await signedIn(browser);
    const service = { sid: `MG${"a".repeat(32)}`, friendly_name: `Funding desk ${clientId}`, inbound_request_url: null, use_inbound_webhook_on_number: false, numbers: [] as string[] };
    account.services.push(service);
    await setMessagingService(clientId, service.sid);
    twilio.available = [
      { phone_number: "+14845550123", friendly_name: "(484) 555-0123", address_requirements: "none", locality: "Allentown", region: "PA" },
      { phone_number: "+14845550168", friendly_name: "(484) 555-0168", address_requirements: "none", locality: "Bethlehem", region: "PA" },
    ];
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    const list = page.getByRole("list", { name: "Phone numbers" });
    await expect(list).toContainText("(312) 555-0176");
    await expect(list).toContainText("Default");

    // rename from the row's menu: the field takes focus; Save; the menu button gets focus back
    const more = page.getByRole("button", { name: "More for (312) 555-0176" });
    await more.click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const name = page.getByLabel("Name", { exact: true });
    await expect(name).toBeFocused();
    await name.fill("Front desk");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Renamed to Front desk." })).toBeVisible();
    await expect(list).toContainText("Front desk");
    await expect(page.getByRole("button", { name: "More for Front desk" })).toBeFocused();

    // Add a number: search, Twilio's price, choose, the question in words, the yes
    const add = page.getByRole("region", { name: "Add a number" });
    await add.getByLabel("Area code").fill("484");
    await add.getByRole("button", { name: "Search" }).click();
    await expect(add.getByRole("status").filter({ hasText: "Twilio's price for a local number: $1.15 a month." })).toBeVisible();
    const found = add.getByRole("list", { name: "Numbers Twilio has" });
    await expect(found).toContainText("Allentown, PA");
    expect(account.numbers).toHaveLength(1); // searching buys nothing
    await found.getByRole("button", { name: "Choose (484) 555-0123" }).click();
    const question = add.getByRole("group", { name: "Buy (484) 555-0123 for $1.15 a month on your Twilio account?" });
    await expect(question.getByRole("button", { name: "Yes, buy it" })).toBeFocused();
    // Cancel gives focus back to the number's Choose (fix round 1, m5)
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(found.getByRole("button", { name: "Choose (484) 555-0123" })).toBeFocused();
    await found.getByRole("button", { name: "Choose (484) 555-0123" }).click();
    await axe(page);
    await noSidewaysScroll(page, "Phone numbers with the price question");
    await question.getByRole("button", { name: "Yes, buy it" }).click();
    await expect(add.getByRole("status").filter({ hasText: "Bought (484) 555-0123." })).toBeVisible();
    await expect(add.getByRole("status").filter({ hasText: "Bought (484) 555-0123." })).toBeFocused(); // focus is not lost (m5)
    await expect(list).toContainText("(484) 555-0123");
    expect(account.numbers.map((n) => n.phone_number)).toEqual([NUMBER, "+14845550123"]);
    expect(service.numbers).toHaveLength(1); // it texts through the client's service

    // make the bought number the default
    await page.getByRole("button", { name: "More for (484) 555-0123" }).click();
    await page.getByRole("menuitem", { name: "Make default" }).click();
    await expect(page.getByRole("status").filter({ hasText: "(484) 555-0123 is the default number now." })).toBeVisible();
    expect(await phoneNumbersOf(clientId)).toEqual([
      { e164: NUMBER, label: "Front desk", is_default: false },
      { e164: "+14845550123", label: null, is_default: true },
    ]);
    await axe(page);
    await context.close();
  });

  // Task C174 (C169): "Allow calls to other countries" is off by default and the owner's; a forward number saved before the call rule is
  // stored and not rung, and the number's row says so until the switch allows it. axe and no sideways scroll at 1440 and 390.
  test("Settings, Phone numbers: the owner allows calls to other countries, and a stored forward number abroad is rung only then", async ({ browser }) => {
    await setForwardTo(clientId, NUMBER, ["+13125550177", "+442079460958"]);
    const { context, page } = await signedIn(browser);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    const abroad = page.getByRole("region", { name: "Allow calls to other countries" });
    await expect(abroad).toContainText("Off: calls and forwarding go to US and Canada numbers only.");
    await expect(abroad).toContainText("Twilio's Geo Permissions must also allow each country");
    await expect(abroad).toContainText("Some +1 numbers outside the US and Canada stay blocked, because they are often used for call fraud."); // EN361
    const notRung = page.getByText("Not rung: +442079460958.");
    await expect(notRung).toBeVisible();
    await expect(page.getByRole("list", { name: "Phone numbers" })).toContainText(
      "Not rung: +442079460958. Calls go to US and Canada numbers only. An owner can allow calls to other countries on this page.",
    );
    await expect(page.getByText("Not rung: +13125550177.")).toHaveCount(0);
    await axe(page);
    await noSidewaysScroll(page, "Phone numbers with a forward number not rung");

    await abroad.getByRole("button", { name: "Turn on" }).click();
    await expect(abroad.getByRole("status")).toHaveText("Saved. Calls to other countries are allowed.");
    await expect(abroad).toContainText("On: contacts and forward numbers in other countries can be called too.");
    await expect(notRung).toHaveCount(0);
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(abroad.getByRole("button", { name: "Turn off" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "the switch does not scroll sideways at 390 px" }).toBe(true);
    await axe(page);

    await abroad.getByRole("button", { name: "Turn off" }).click();
    await expect(abroad.getByRole("status")).toHaveText("Saved. Calls go to US and Canada numbers only.");
    await expect(notRung).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await context.close();
  });
  // Task R6a-6: Do not call writes a phone block for this business (never deleted), so it asks first; Cancel gives focus back
  test("the outcome Do not call asks first, then the number is never called again from this business", async ({ browser }) => {
    await endCallsOf(ownerEmail);
    const { context, page } = await signedIn(browser);
    const dot = await seedThreadWith(clientId, "Dot", "+13125550135");
    const thread = `/clients/${clientId}/conversations?c=${dot.conversationId}`;
    const callDot = async () => {
      await page.getByRole("button", { name: "Call Dot (312) 555-0135" }).click();
      await page.getByRole("group", { name: "Call how?" }).getByRole("button", { name: "My phone" }).click();
    };
    await page.goto(thread);
    await hydrated(page);
    await callDot();
    await calling(page.locator("body"));
    await endCallsOf(ownerEmail);
    await page.goto(thread);
    await hydrated(page);
    const outcome = page.getByRole("group", { name: "Outcome of this call" });
    await expect(outcome.getByRole("button")).toHaveText(["Connected", "Left voicemail", "No answer", "Wrong number", "Booked", "Do not call"]);
    const ask = page.getByRole("group", { name: "Never call this number again from this business? This cannot be undone." });
    await outcome.getByRole("button", { name: "Do not call" }).click();
    await expect(ask.getByRole("button", { name: "Yes, do not call" })).toBeFocused();
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toHaveCount(0);
    await expect(outcome.getByRole("button", { name: "Do not call" })).toBeFocused();
    await expect(outcome.getByRole("button", { name: "Do not call" })).toHaveAttribute("aria-pressed", "false"); // nothing saved
    await outcome.getByRole("button", { name: "Do not call" }).click();
    await axe(page);
    await noSidewaysScroll(page, "the Do not call question");
    await ask.getByRole("button", { name: "Yes, do not call" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Outcome saved: Do not call." })).toBeVisible();
    await expect(outcome.getByRole("button", { name: "Do not call" })).toHaveAttribute("aria-pressed", "true");
    const placed = account.calls.length;
    await callDot();
    await expect(page.getByRole("alert").filter({ hasText: "This number asked not to be called." })).toBeVisible();
    expect(account.calls).toHaveLength(placed); // nothing rang
    await axe(page);
    await context.close();
  });

  test("Settings, Phone numbers in Trifecta's own account: an owner uploads the do-not-call list; a client account has none", async ({ browser }) => {
    const { context, page } = await signedIn(browser);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    await expect(page.getByRole("list", { name: "Phone numbers" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Do-not-call lists" })).toHaveCount(0); // a client account

    const own = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(own, { internal: true });
    const before = await makePlatformOwner(own);
    try {
      await page.goto(`/clients/${own}/settings/phone-numbers`);
      await hydrated(page);
      const lists = page.getByRole("region", { name: "Do-not-call lists" });
      await expect(lists).toContainText("No lists yet, so no sales calls go out.");
      // a full list only (EN443): a line that is not a number refuses the whole file, which is not sent, and says which line
      const file = lists.getByLabel("List file");
      await file.setInputFiles("tests/fixtures/outreach/dnc-malformed.txt");
      await lists.getByRole("button", { name: "Upload list" }).click();
      await expect(lists).toContainText("Line 3 is not a phone number, so this file was not uploaded. Upload the full list file as it was downloaded.");
      await expect(file).toBeFocused();
      await expect(lists).toContainText("No lists yet, so no sales calls go out.");
      await axe(page);
      await file.setInputFiles("tests/fixtures/outreach/dnc-sample.txt");
      await lists.getByRole("button", { name: "Upload list" }).click();
      await expect(lists.getByRole("status")).toHaveText("Uploaded 6 numbers for area codes 727, 813.");
      const listed = lists.getByRole("list", { name: "Do-not-call lists" });
      await expect(listed).toContainText("727: 2 numbers, downloaded");
      await expect(listed).toContainText("813: 4 numbers, downloaded");
      await expect(listed).toContainText("Counts until");
      await axe(page);
      await noSidewaysScroll(page, "the do-not-call lists");
    } finally {
      await restorePlatformOwner(before, ownerEmail);
      await deleteClientsNamed(OWN);
    }
    await context.close();
  });
});
