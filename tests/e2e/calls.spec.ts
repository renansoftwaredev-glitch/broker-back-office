import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startTwilioMock, type MockAccount, type MockNumber, type TwilioMock } from "../integration/mocks/twilio";
import { TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa, openConnection } from "./helpers";
import { createMember, createMemberInEmptyAgency, createPackClient, deleteAgency, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedVoicemail } from "./users";

// Calls on the client's own Twilio numbers (engine Task 83): an owner switches calls on for a number with a forward number and the default
// greeting in one form with one Save, and the card says who bills the minutes; a member plays a voicemail from the contact's timeline with
// one click; the voicemail's address answers 404 to a member of another agency. Task R4b-4: the number's call settings are on Settings,
// Phone numbers (the Twilio card links there). Twilio is the mock on TWILIO_MOCK_PORT (the app was
// started with TWILIO_BASE_URL pointing at it, playwright.config.ts).
const ownerEmail = "e2e-calls-owner@example.com";
const staffEmail = "e2e-calls-staff@example.com";
const outsiderEmail = "e2e-calls-outsider@example.com";
const CLIENT = "E2E Calls";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let twilio: TwilioMock;
let account: MockAccount;
let number: MockNumber;
let voicemailPath = "";

const card = (page: Page) =>
  page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Twilio texting", exact: true }) });
// Task R4b-4 (EN345): a number's call settings open under its row on Settings, Phone numbers
async function numberCalls(page: Page, go = true) {
  if (go) {
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
  }
  await page.getByRole("button", { name: "Call settings for (312) 555-0188" }).click();
  return page.getByRole("group", { name: "Calls to +13125550188" });
}

test.describe.serial("calls", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
  });

  test("an owner turns calls on for a number with a forward number and the default greeting", async ({ page }) => {
    account = twilio.addAccount();
    number = twilio.addNumber(account, "+13125550188");
    number.voice_url = "https://handler.twilio.com/twiml/EHbefore";
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const twilioCard = card(page);
    await openConnection(twilioCard); // the forms open on demand (Task 96f; one row per account, Task 98-4e)
    await twilioCard.getByLabel("Account SID").fill(account.sid);
    await twilioCard.getByLabel("Auth Token").fill(account.token);
    await twilioCard.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Twilio connected." })).toBeVisible();
    const numbers = twilioCard.getByRole("group", { name: "Numbers in this Twilio account" });
    await numbers.getByRole("checkbox").check();
    await twilioCard.getByRole("button", { name: "Use these numbers" }).click();
    await expect(twilioCard.getByRole("status").filter({ hasText: "Texting through Trifecta now: +13125550188." })).toBeVisible();

    // who bills the minutes, and what the missed-call workflow texts (Task 93)
    await expect(twilioCard).toContainText("Calls and voicemail are billed by Twilio to your Twilio account.");
    await expect(twilioCard).toContainText(`We text callers you miss: "Sorry we missed your call at ${CLIENT}. How can we help?"`);

    // one form, one Save: take calls here, one forward number, the default greeting (Settings, Phone numbers, Task R4b-4)
    await twilioCard.getByRole("link", { name: "Manage phone numbers" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/phone-numbers$`));
    await hydrated(page);
    const calls = await numberCalls(page, false);
    await expect(calls).toContainText("Calls to this number will come to Trifecta. Whatever answered them before stops.");
    await calls.getByLabel("Take calls here").check();
    await calls.getByLabel("Forward to, number 1").fill("+13125550100");
    await expect(calls.getByLabel("Voicemail greeting")).toHaveValue("");
    await calls.getByRole("button", { name: "Save call settings" }).click();
    await expect(calls.getByRole("status").filter({ hasText: "Saved. Calls to +13125550188 come to Trifecta now." })).toBeVisible();
    expect(number.voice_url).toMatch(/\/api\/hooks\/twilio\/voice\/in$/);
    expect(number.status_callback).toMatch(/\/api\/hooks\/twilio\/voice\/status$/);

    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the card does not scroll sideways").toBe(true);
  });

  test("an owner turns recording on for the number: callers hear the notice first, and it cannot be empty (Task 93)", async ({ page }) => {
    await loginWithMfa(page, owner);
    const calls = await numberCalls(page);
    const record = calls.getByLabel("Record calls");
    await expect(record).not.toBeChecked(); // off by default
    await expect(calls).toContainText('Callers hear "This call may be recorded." first');
    await expect(calls.getByLabel("What callers hear first")).toHaveValue("This call may be recorded.");
    await record.check();
    await calls.getByLabel("What callers hear first").fill("");
    await calls.getByRole("button", { name: "Save call settings" }).click();
    await expect(calls).toContainText("Write what callers hear first, or turn recording off.");
    await calls.getByLabel("What callers hear first").fill("This call may be recorded.");
    await calls.getByRole("button", { name: "Save call settings" }).click();
    await expect(calls.getByRole("status").filter({ hasText: "Saved. Calls to +13125550188 come to Trifecta now." })).toBeVisible();
    await page.reload();
    await hydrated(page);
    const group = await numberCalls(page, false);
    await expect(group.getByLabel("Record calls")).toBeChecked();
    // Task R4b-3 fix round 1 (EN325): writing recordings out is on by default, says who bills it, and can be turned off
    const transcribe = group.getByLabel("Write out recorded calls and voicemails");
    await expect(transcribe).toBeChecked();
    await expect(transcribe).toHaveAccessibleDescription(/Twilio bills writing them out to your Twilio account, about \$0\.024 a minute\./);
    await transcribe.uncheck();
    await group.getByRole("button", { name: "Save call settings" }).click();
    await expect(group.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await page.reload();
    await hydrated(page);
    const again = await numberCalls(page, false);
    await expect(again.getByLabel("Write out recorded calls and voicemails")).not.toBeChecked();
    await again.getByLabel("Write out recorded calls and voicemails").check();
    await again.getByRole("button", { name: "Save call settings" }).click();
    await expect(again.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  test("an owner turns the missed-call template on as installed: its text is no longer held (Task 93)", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/workflows`);
    await hydrated(page);
    await page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Answer a missed call/ }) }).getByRole("link", { name: "Answer a missed call" }).click();
    await hydrated(page);
    // the pack installs it as published version 1, so there is nothing to publish (Task 92-10b, C103; Ruling EN269): the owner turns it on
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeDisabled();
    await expect(page.getByText("Nothing to publish: no changes since version 1")).toBeVisible();
    await expect(page.getByText(/only the missed-call reply can text/)).toHaveCount(0);
    await page.goto(`/clients/${clientId}/workflows`);
    await hydrated(page);
    await page.getByRole("switch", { name: "Answer a missed call is off" }).click();
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByRole("switch", { name: "Answer a missed call is on" })).toBeChecked();
  });

  test("staff see the call settings in words", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    await page.getByRole("button", { name: "Call settings for (312) 555-0188" }).click();
    const numbers = page.getByRole("list", { name: "Phone numbers" });
    await expect(numbers).toContainText(
      'Calls to +13125550188: taken here, ringing +13125550100 for 20 seconds, then voicemail with the usual greeting. Calls are recorded; callers hear "This call may be recorded." first. Recorded calls and voicemails are written out.',
    );
    await expect(numbers.locator("input, select, textarea")).toHaveCount(0);
    await expect(numbers.getByRole("button", { name: /^More for/ })).toHaveCount(0); // no Rename or Make default for staff
  });

  test("a member plays a voicemail from the contact's timeline", async ({ page }) => {
    const recording = `RE${"a1".repeat(16)}`;
    const { contactId, callId } = await seedVoicemail(clientId, recording, 42);
    twilio.recordings.set(recording, { account: account.sid, status: "completed", body: Buffer.from("ID3 e2e voicemail") });
    voicemailPath = `/clients/${clientId}/calls/${callId}/voicemail`;
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(page);
    const line = page.getByRole("listitem").filter({ hasText: "Missed call, voicemail 0:42" });
    await expect(line).toBeVisible();
    const audio = line.getByLabel("Voicemail, 0:42");
    await expect(audio).toHaveAttribute("src", voicemailPath);
    await expect(audio).toHaveAttribute("controls", "");
    await expect(line.getByRole("link", { name: "Open the voicemail" })).toHaveAttribute("href", voicemailPath);
    await expect(line).toContainText("A new voicemail can take a minute to be ready.");
    // the one click (Play) loads the audio from the app's own address, never Twilio's
    await audio.evaluate((a: HTMLAudioElement) => a.play().catch(() => undefined));
    const played = await page.request.get(voicemailPath);
    expect(played.status()).toBe(200);
    expect(played.headers()["content-type"]).toBe("audio/mpeg");
    expect(played.headers()["cache-control"]).toBe("no-store");
    expect(await page.content()).not.toContain("twilio.com");
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  test("the voicemail address answers 404 to a member of another agency", async ({ page }) => {
    const outsider = await createMemberInEmptyAgency(outsiderEmail);
    try {
      await loginWithMfa(page, { email: outsiderEmail, password: outsider.password, totpSecret: await enrollTotp(outsiderEmail, outsider.password) });
      const response = await page.request.get(voicemailPath);
      expect(response.status()).toBe(404);
    } finally {
      await deleteUserByEmail(outsiderEmail);
      await deleteAgency(outsider.agencyId);
    }
  });
});
