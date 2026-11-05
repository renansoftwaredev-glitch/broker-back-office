import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { ANTHROPIC_MOCK_PORT, TWILIO_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedCallingClient, seedReplyThread, seedSuggestedSent, sentMarks, textInQueued } from "./users";

// Task R4c-2: Business hours, then Auto-pilot locked with the count and turned on at 20; a text in (queued as the inbound route queues it)
// gets "Sent by Auto-pilot" with "What it used" after the engine's tick; asking for a person hands over (the note, the task, the tag) and
// More turns it back on; with auto-suggest, the waiting "Suggested reply" fills the box (Edit) or goes as written (Send). The AI is the
// Claude stand-in, the texts the Twilio stand-in. axe at each state, and nothing scrolls sideways at 390 px.
const ownerEmail = "e2e-autopilot-owner@example.com";
const CLIENT = "E2E Autopilot";
const AUTO = "Yes, about two feet of space around the unit helps the technician.";
const SUGGESTION = "Thanks Ann, the technician will text you when they are on the way.";
let owner: Credentials;
let twilio: TwilioMock;
let claude: AnthropicMock;

const noSidewaysScroll = async (page: Page, what: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at 390 px`).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
};
const tick = async (request: APIRequestContext) => expect((await request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
// today and tomorrow in Chicago (the client's zone), Sunday 0
const weekday = (offsetDays: number) =>
  ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].indexOf(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long" }).format(new Date(Date.now() + offsetDays * 86_400_000)));
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

test.describe.serial("auto-pilot", () => {
  let clientId: number;
  let ann: number;
  let conversation: number;

  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const account = twilio.addAccount();
    const number = twilio.addNumber(account, "+13125550188");
    const service = { sid: `MG${randomUUID().replaceAll("-", "")}`, friendly_name: "Texts", inbound_request_url: null, use_inbound_webhook_on_number: false, numbers: [number.sid] };
    account.services.push(service);
    ann = await seedCallingClient(clientId, account, "+13125550188");
    conversation = await seedReplyThread(clientId, ann, true, service.sid);
    await seedSuggestedSent(clientId, 14);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
    await claude.close();
  });

  test("business hours, then Auto-pilot locked with the count and turned on at 20", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/business-hours`);
    await hydrated(page);
    await expect(page.getByText("No business hours are set")).toBeVisible();
    for (const day of new Set([weekday(0), weekday(1)])) {
      const name = DAY_NAMES[day]!;
      await page.getByRole("checkbox", { name: `${name}: Open` }).check();
      await page.getByLabel(`${name} opens`, { exact: true }).fill("00:00");
      await page.getByLabel(`${name} closes`, { exact: true }).fill("23:59");
    }
    await page.getByRole("button", { name: "Save hours" }).click();
    await expect(page.getByRole("region", { name: "Business hours" }).getByRole("status")).toHaveText("Saved.");
    await expect(page.getByText(/^Open now, until 11:59 PM$/)).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "Business hours");

    await page.goto(`/clients/${clientId}/settings/ai-replies`);
    await hydrated(page);
    const pilot = page.getByRole("switch", { name: "Auto-pilot for texts" });
    await expect(pilot).toBeDisabled();
    // Ruling EN584 (RXc-4 review M2, C1): what it answers from, and money and offers among what it hands over
    await expect(page.getByText("It answers from the conversation, your business details and your receptionist knowledge.")).toBeVisible();
    await expect(page.getByText("money, prices, discounts, offers, dates or funding come up")).toBeVisible();
    await expect(page.getByText("14 of 20 suggested replies sent. Auto-pilot unlocks at 20")).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "AI replies, locked");

    await seedSuggestedSent(clientId, 6);
    await page.reload();
    await hydrated(page);
    await expect(page.getByText("20 of 20 suggested replies sent.")).toBeVisible();
    await expect(pilot).toBeEnabled();
    await pilot.check();
    await expect(page.getByRole("region", { name: "AI replies" }).getByRole("status")).toHaveText("Auto-pilot is on.");
    await expect(pilot).toBeChecked();
    await axe(page);
    await noSidewaysScroll(page, "AI replies, on");
  });

  test("a text in gets Sent by Auto-pilot with What it used", async ({ page, request }) => {
    claude.answer = { action: "reply", text: AUTO, reason: "none" };
    await textInQueued(clientId, ann, "Should I clear some space around the unit?");
    await tick(request);
    await expect.poll(async () => (await sentMarks(ann)).map((m) => m.ai_assist)).toEqual(["auto"]);

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/conversations?c=${conversation}`);
    await hydrated(page);
    const sent = page.getByRole("region", { name: /^Messages and calls with Ann Caller/ }).getByRole("listitem").filter({ hasText: AUTO });
    await expect(sent.getByText("Sent by Auto-pilot")).toBeVisible();
    await sent.getByText("What it used").click();
    await expect(sent.getByRole("listitem").filter({ hasText: /^The last \d+ messages? in this conversation$/ })).toBeVisible();
    await expect(sent.getByText("The business hours")).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "the thread with an auto reply");
  });

  test("asking for a person hands over: the note, the task and the tag; More turns it back on", async ({ page, request }) => {
    const asked = claude.requests.length;
    await textInQueued(clientId, ann, "Can I talk to a real person please?");
    await tick(request);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/conversations?c=${conversation}`);
    await hydrated(page);
    const note = page.locator('[data-slot="auto-pilot-paused"]');
    await expect(note).toHaveText(/^Auto-pilot handed this conversation to a person: the contact asked for a person\./);
    expect(claude.requests.length).toBe(asked); // no AI call
    await expect(page.getByText("Reply to Ann: the contact asked for a person").first()).toBeVisible();
    await expect(page.getByText("Needs a person", { exact: true }).first()).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "a handover");

    await page.getByRole("button", { name: "More for this conversation" }).click();
    await page.getByRole("menuitem", { name: "Turn Auto-pilot back on here" }).click();
    await expect(note).toHaveCount(0);
    await page.getByRole("button", { name: "More for this conversation" }).click();
    await expect(page.getByRole("menuitem", { name: "Pause Auto-pilot here" })).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("auto-suggest: the waiting suggestion fills the box with Edit, and goes as written with Send", async ({ page, request }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/ai-replies`);
    await hydrated(page);
    const settings = page.getByRole("region", { name: "AI replies" });
    await page.getByRole("switch", { name: "Auto-pilot for texts" }).uncheck();
    await expect(settings.getByRole("status")).toHaveText("Auto-pilot is off.");
    await page.getByRole("switch", { name: "Suggest a reply when a text comes in" }).check();
    await expect(settings.getByRole("status")).toHaveText("Suggested replies are on.");

    claude.answer = { text: SUGGESTION };
    const before = (await sentMarks(ann)).length;
    await textInQueued(clientId, ann, "Thanks! When will they get here?");
    await tick(request);
    await page.goto(`/clients/${clientId}/conversations?c=${conversation}`);
    await hydrated(page);
    const reply = page.getByRole("form", { name: "Reply to Ann Caller" });
    const card = reply.getByRole("region", { name: "Suggested reply" });
    await expect(card).toContainText(SUGGESTION);
    expect((await sentMarks(ann)).length).toBe(before); // nothing was sent by itself
    await axe(page);
    await noSidewaysScroll(page, "the waiting suggestion");

    await card.getByRole("button", { name: "Edit the suggested reply" }).click();
    await expect(reply.getByRole("combobox", { name: "Message" })).toHaveValue(SUGGESTION);
    await expect(reply.getByText("Suggested by AI", { exact: true })).toBeVisible();
    await expect(card).toHaveCount(0);

    await page.reload();
    await hydrated(page);
    await reply.getByRole("region", { name: "Suggested reply" }).getByRole("button", { name: "Send the suggested reply" }).click();
    await expect(reply.getByRole("status")).toHaveText("Sent.");
    await expect.poll(async () => (await sentMarks(ann)).at(-1)).toEqual({ ai_assist: "suggested", body: expect.stringContaining(SUGGESTION) });
    await expect(page.getByRole("region", { name: /^Messages and calls with Ann Caller/ }).getByRole("listitem").filter({ hasText: SUGGESTION }).getByText("Suggested by AI")).toBeVisible();
    await axe(page);
  });
});
