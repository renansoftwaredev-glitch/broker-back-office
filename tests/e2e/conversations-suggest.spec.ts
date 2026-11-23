import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { ANTHROPIC_MOCK_PORT, TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { aiAssists, aiRules, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedCallingClient, seedReplyThread } from "./users";

// Task R4c-1: "Suggest reply" in the composer, written by the Claude stand-in (never Anthropic). A refused answer says so in plain words and
// keeps the box as it was; a suggestion fills the box with "Suggested by AI" beside Message, which any edit clears; a second press on the
// person's own words asks first; a sent suggestion goes through Send like any text and the thread marks it for staff. A funding client has
// no button. axe at each state, and nothing scrolls sideways at 390 px.
// AIO-1 Part B (B2): the edited suggestion, once sent, offers "Save this as a rule?" (fix round 1, correctness I2: the edit holds the
// contact's name, so the box starts empty with a hint, never a copy of one customer's message), which the owner writes and saves; it is in
// use at once and listed on Settings, AI, where it is turned off and deleted.
const ownerEmail = "e2e-suggest-reply-owner@example.com";
const CLIENT = "E2E Suggest Reply";
const FUNDING = "E2E Suggest Reply Funding";
const REPLY = "Yes, about two feet of space around the unit helps. See you Thursday between 8 and 10 am.";
let owner: Credentials;
let twilio: TwilioMock;
let claude: AnthropicMock;

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
};
const noSidewaysScroll = async (page: Page, what: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at 390 px`).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
};

test.describe.serial("suggest reply", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
    await claude.close();
  });

  test("a suggestion fills the box with its label, an edit clears it, a second press asks first, and the sent text is marked for staff", async ({ page }) => {
    const clientId = await createPackClient(owner, CLIENT, "hvac");
    const account = twilio.addAccount();
    const number = twilio.addNumber(account, "+13125550178");
    // the Messaging Service a text goes through, holding the number (as "Use these numbers" leaves it)
    const service = { sid: `MG${randomUUID().replaceAll("-", "")}`, friendly_name: "Texts", inbound_request_url: null, use_inbound_webhook_on_number: false, numbers: [number.sid] };
    account.services.push(service);
    const ann = await seedCallingClient(clientId, account, "+13125550178");
    const conversation = await seedReplyThread(clientId, ann, true, service.sid);

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/conversations?c=${conversation}`);
    await hydrated(page);
    const reply = page.getByRole("form", { name: "Reply to Ann Caller" });
    const box = reply.getByRole("combobox", { name: "Message" });
    const suggest = reply.getByRole("button", { name: "Suggest reply" });
    const label = reply.getByText("Suggested by AI", { exact: true });
    await expect(suggest).toBeVisible();
    await axe(page);

    // an answer the output checks refuse (an amount): plain words, the box as it was
    claude.answer = { text: "The visit is $89." };
    await suggest.click();
    await expect(reply.getByRole("alert")).toHaveText("A reply could not be written. Try again or write your own.");
    await expect(box).toHaveValue("");
    await expect(suggest).toBeFocused(); // fix round 1, m3: focus comes back to the button
    await axe(page);

    // a suggestion: in the box, labelled, said in the status; the keyboard reaches the button
    claude.answer = { text: REPLY };
    await suggest.focus();
    await page.keyboard.press("Enter");
    await expect(box).toHaveValue(REPLY);
    await expect(label).toBeVisible();
    await expect(reply.getByRole("alert")).toHaveCount(0);
    await expect(reply.getByRole("status")).toHaveText("A suggested reply is in the message box. Edit it, then send.");
    await expect(box).toHaveAccessibleDescription(/Suggested by AI/);
    expect(claude.requests.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);
    await axe(page);
    await noSidewaysScroll(page, "a suggestion");

    // an edit clears the label; a second press asks before it replaces the person's words
    await box.press("End");
    await box.pressSequentially(" Thanks!");
    await expect(label).toBeHidden();
    await suggest.click();
    const ask = reply.getByRole("group", { name: "Replace your draft?" });
    await expect(ask.getByRole("button", { name: "Replace it" })).toBeFocused();
    await axe(page);
    await noSidewaysScroll(page, "the replace question");
    await ask.getByRole("button", { name: "Keep my draft" }).click();
    await expect(ask).toBeHidden();
    await expect(box).toHaveValue(`${REPLY} Thanks!`);
    await expect(suggest).toBeFocused();
    await suggest.click();
    await ask.getByRole("button", { name: "Replace it" }).click();
    await expect(box).toHaveValue(REPLY);
    await expect(label).toBeVisible();

    // edited, then sent: it goes as any text does; the thread marks it for staff, and the message records edited
    await box.press("End");
    await box.pressSequentially(" Thanks, Ann!");
    await reply.getByRole("button", { name: "Send", exact: true }).click();
    await expect(reply.getByRole("status")).toHaveText("Sent.");
    await expect(box).toHaveValue("");
    const sent = page.getByRole("region", { name: /^Messages and calls with Ann Caller/ }).getByRole("listitem").filter({ hasText: `${REPLY} Thanks, Ann!` });
    await expect(sent.getByText("Suggested by AI")).toBeVisible();
    expect(await aiAssists(ann)).toEqual(["edited"]);
    const texts = twilio.requests.filter((r) => r.method === "POST" && /\/Messages\.json$/.test(r.path));
    expect(texts).toHaveLength(1);
    await axe(page);
    await noSidewaysScroll(page, "the thread with the sent suggestion");

    // AIO-1 B2: "Save this as a rule?"; the edit names Ann, so nothing of it is copied (fix round 1, I2); the owner writes it and saves it, in use at once
    const offer = page.getByRole("form", { name: "Save this as a rule?" });
    const rule = offer.getByRole("textbox", { name: "Rule" });
    await expect(rule).toHaveValue("");
    await expect(rule).toHaveAccessibleDescription("Write it for every customer, in your own words, with no name or detail of this one.");
    await axe(page);
    await noSidewaysScroll(page, "the rule offer");
    await rule.fill("Say ChatGPT wrote it.");
    await offer.getByRole("button", { name: "Save rule" }).click();
    await expect(rule).toHaveAccessibleDescription(/A rule cannot name AI or a tool, or promise a result\. Reword it\./);
    await rule.fill("Thank the customer by first name at the end.");
    await offer.getByRole("button", { name: "Save rule" }).click();
    await expect(page.getByText("Rule saved. Suggested replies, Auto-pilot and the receptionist follow it from now on.")).toBeVisible();
    expect(await aiRules(clientId)).toEqual([{ body: "Thank the customer by first name at the end.", status: "confirmed", active: true, from_edit: true }]);

    // Settings, AI lists it; the owner turns it off, then deletes it (a second press)
    await page.goto(`/clients/${clientId}/settings/ai`);
    await hydrated(page);
    const rules = page.getByRole("region", { name: "Standing rules" });
    await expect(rules.getByRole("list", { name: "Rules" }).getByRole("listitem")).toHaveText([/Thank the customer by first name at the end\.\s*In use\./]);
    await axe(page);
    await noSidewaysScroll(page, "Settings, AI's rules");
    await rules.getByRole("button", { name: "Turn off the rule: Thank the customer by first name at the end." }).click();
    await expect(rules.getByRole("status")).toHaveText("Rule turned off.");
    await expect(rules.getByText("Off. The AI does not read it.")).toBeVisible();
    await rules.getByRole("button", { name: "Delete the rule: Thank the customer by first name at the end." }).click();
    await rules.getByRole("button", { name: "Delete the rule for good: Thank the customer by first name at the end." }).click();
    await expect(rules.getByRole("status")).toHaveText("Rule deleted.");
    expect(await aiRules(clientId)).toEqual([]);
  });

  test("a funding client's composer has no Suggest reply", async ({ page }) => {
    const clientId = await createPackClient(owner, FUNDING, "funding");
    const account = twilio.addAccount();
    twilio.addNumber(account, "+13125550179");
    const ann = await seedCallingClient(clientId, account, "+13125550179");
    const conversation = await seedReplyThread(clientId, ann, true);
    const asked = claude.requests.length;
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/conversations?c=${conversation}`);
    await hydrated(page);
    const reply = page.getByRole("form", { name: "Reply to Ann Caller" });
    await expect(reply.getByRole("combobox", { name: "Message" })).toBeVisible();
    await expect(reply.getByRole("button", { name: "Suggest reply" })).toHaveCount(0);
    expect(claude.requests.length).toBe(asked);
  });
});
