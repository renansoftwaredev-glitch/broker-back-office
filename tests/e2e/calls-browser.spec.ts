import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, type Browser, expect, type Page, test } from "@playwright/test";
import { twilioSignature } from "../../src/lib/connectors/twilio/signature";
import { type MockAccount, startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { APP_URL, TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedCallingClient, seedOpenDeal, setCallMode } from "./users";
import { installVoiceShim, type VoiceLog } from "./voice-shim";

// Calls in the browser (Task R4b-2), with the dialer's SDK replaced by a test-only stand-in (voice-shim.ts) and Twilio by its mock: an owner
// in Both opens a contact; the page registers for calls in (one key and one app made in the client's own account); Call asks how; This
// browser opens the dialer (Mute, Keypad, Hang up, a timer); Twilio's signed request through the client's app dials the contact once; a call
// in shows the pop-up with the caller's card and open deal, and Decline and Answer work; answering in one tab stops the ring in another; a
// refused microphone says how to allow it and offers My phone. axe at each step, and nothing scrolls sideways at 390 px.
const ownerEmail = "e2e-calls-browser-owner@example.com";
const CLIENT = "E2E Calls Browser";
const NUMBER = "+13125550178";
const ANN_PHONE = "(312) 555-0111";
let owner: Credentials;
let ownerId = "";
let clientId = 0;
let ann = 0;
let stage = "";
let twilio: TwilioMock;
let account: MockAccount;

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
};
const noSidewaysScroll = async (page: Page, what: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways at 390 px`).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
};
const voiceLog = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as { __voice: { log: VoiceLog } }).__voice.log)) as VoiceLog);
const ring = (page: Page, callSid: string) =>
  page.evaluate(([contact, sid]) => (window as unknown as { __voice: { ring: (f: string, c: string, s: string) => boolean } }).__voice.ring("+13125550111", contact!, sid!), [String(ann), callSid]);
const sid = () => `CA${crypto.randomUUID().replaceAll("-", "")}`;

async function signedIn(browser: Browser, mic: "ok" | "denied" = "ok"): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  await installVoiceShim(context, mic);
  const page = await context.newPage();
  await loginWithMfa(page, owner);
  return { context, page };
}
// the contact page, with the browser registered for calls in (the Device's token came from the client's own key)
async function openAnn(page: Page) {
  await page.goto(`/clients/${clientId}/contacts/${ann}`);
  await hydrated(page);
  await expect.poll(async () => (await voiceLog(page)).registered).toBeGreaterThan(0);
}

test.describe.serial("calls in the browser", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    account = twilio.addAccount();
    twilio.addNumber(account, NUMBER);
    ann = await seedCallingClient(clientId, account, NUMBER);
    stage = await seedOpenDeal(clientId, ann, "New furnace");
    ownerId = await setCallMode(ownerEmail, "both", "+13125550190");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
  });

  test("Both asks how; This browser opens the dialer, and Twilio's request through the client's app dials the contact once", async ({ browser }) => {
    const { context, page } = await signedIn(browser);
    await openAnn(page);
    // registering made one key and one app in the client's own account, the app pointing at voice/out
    expect([account.keys.length, account.apps.length]).toEqual([1, 1]);
    expect(account.apps[0]!.voice_url).toBe(`${APP_URL}/api/hooks/twilio/voice/out`);

    const callButton = page.getByRole("button", { name: `Call ${ANN_PHONE}` }).first();
    const how = page.getByRole("group", { name: "Call how?" });
    // N-3: Escape and Cancel close the question and put focus back on Call
    await callButton.click();
    await expect(how.getByRole("button", { name: "This browser" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(how).toHaveCount(0);
    await expect(callButton).toBeFocused();
    await callButton.click();
    await how.getByRole("button", { name: "Cancel" }).click();
    await expect(how).toHaveCount(0);
    await expect(callButton).toBeFocused();
    await callButton.click();
    await expect(how.getByRole("button", { name: "This browser" })).toBeVisible();
    await expect(how.getByRole("button", { name: "My phone" })).toBeVisible();
    await axe(page);
    await how.getByRole("button", { name: "This browser" }).click();

    const dialer = page.getByRole("region", { name: "Call in this browser" });
    await expect(dialer).toBeVisible();
    await expect(dialer.getByRole("button", { name: "Mute" })).toBeVisible();
    await expect(dialer.getByRole("button", { name: "Keypad" })).toBeVisible();
    await expect(dialer.getByRole("button", { name: "Hang up" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: `Calling ${ANN_PHONE} in this browser.` })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: `Calling ${ANN_PHONE}` })).toHaveCount(1); // M-4: one region says it
    await expect(dialer).toContainText("Leaving this business's pages ends the call."); // M-2
    expect(account.calls).toHaveLength(0); // nothing placed through the API: the browser connects it

    // the browser handed Twilio the call's id and key; Twilio asks the client's app's Voice URL with them, from the person's client address
    const [params] = (await voiceLog(page)).connects;
    expect(Object.keys(params!).sort()).toEqual(["call", "k"]);
    const url = `${APP_URL}/api/hooks/twilio/voice/out`;
    const fields = { AccountSid: account.sid, ApiVersion: "2010-04-01", ApplicationSid: account.apps[0]!.sid, CallSid: sid(), CallStatus: "ringing", Direction: "inbound", From: `client:u${ownerId.replaceAll("-", "")}_c${clientId}`, To: "", ...params };
    const post = (body: Record<string, string>) =>
      fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(account.token, url, body) }, body: new URLSearchParams(body) });
    expect((await post({ ...fields, To: "+13125550111" })).status).toBe(404); // a number the browser names is never dialled
    const dial = await post(fields);
    expect(dial.status).toBe(200);
    expect(await dial.text()).toContain(`<Dial callerId="${NUMBER}"><Number statusCallbackEvent="answered"`);
    expect((await post(fields)).status).toBe(404); // a replay never dials again

    // the call is up: the timer runs (and is never announced), Mute, the keypad's digits, Hang up
    await page.evaluate(() => (window as unknown as { __voice: { last: () => { accept: () => void } } }).__voice.last().accept());
    await expect(dialer).toContainText("On the call");
    await expect(dialer.getByRole("timer")).toHaveText(/^0:0[1-9]$/, { timeout: 5_000 });
    await dialer.getByRole("button", { name: "Mute" }).click();
    await expect(dialer.getByRole("button", { name: "Unmute" })).toBeVisible();
    await dialer.getByRole("button", { name: "Keypad" }).click();
    await dialer.getByRole("group", { name: "Keypad" }).getByRole("button", { name: "5", exact: true }).click();
    await dialer.getByRole("group", { name: "Keypad" }).getByRole("button", { name: "#", exact: true }).click();
    // N-1: an error that leaves the call up keeps the dialer (and Hang up)
    await page.evaluate(() => (window as unknown as { __voice: { last: () => { fail: (code: number) => void } } }).__voice.last().fail(31005));
    await expect(dialer.getByRole("button", { name: "Hang up" })).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "the dialer");
    // M-7: at 390 the page makes room for the dialer (its end scrolls clear of it) and the dialer sits above the pinned Send a message bar
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const box = await dialer.boundingBox();
    const pageEnd = await page.locator("main").evaluate((main) => main.getBoundingClientRect().bottom); // scrolled to the end
    expect(pageEnd, "the page's end scrolls above the dialer").toBeLessThanOrEqual(box!.y + 1);
    const pinned = await page.locator("[data-pinned-bar]").first().boundingBox();
    expect(pinned, "the contact page pins Send a message at 390").not.toBeNull();
    expect(box!.y + box!.height, "the dialer sits above the pinned bar").toBeLessThanOrEqual(pinned!.y);
    await page.setViewportSize({ width: 1440, height: 900 });
    const during = (await voiceLog(page)).calls.at(-1)!;
    expect([during.muted, during.digits]).toEqual([true, "5#"]);
    await dialer.getByRole("button", { name: "Hang up" }).click();
    await expect(dialer).toHaveCount(0);
    expect((await voiceLog(page)).calls.at(-1)!.ended).toBe(true);
    await expect(page.getByText(`Calling ${ANN_PHONE} in this browser.`)).toHaveCount(0); // M-4: the line goes with the call
    // Twilio posts the browser call's end to the client's app's StatusCallback: the call is over, with its length
    const status = `${APP_URL}/api/hooks/twilio/voice/status?way=browser`;
    const end = { AccountSid: account.sid, CallSid: fields.CallSid, CallStatus: "completed", CallDuration: "42", From: fields.From, To: "", ApiVersion: "2010-04-01" };
    const ended = await fetch(status, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(account.token, status, end) }, body: new URLSearchParams(end) });
    expect(ended.status).toBe(200);
    await context.close();
  });

  test("a call in shows the caller, their card and open deal; Decline stops it and Answer takes it, and the other tab stops ringing", async ({ browser }) => {
    const { context, page } = await signedIn(browser);
    await openAnn(page);
    const call = page.getByRole("button", { name: `Call ${ANN_PHONE}` }).first();
    await call.focus();

    const first = sid();
    expect(await ring(page, first)).toBe(true);
    const popup = page.getByRole("alertdialog", { name: "Incoming call" });
    await expect(popup).toBeVisible();
    await expect(popup.getByRole("button", { name: "Answer" })).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: `Incoming call from ${ANN_PHONE}.` })).toBeAttached();
    await expect(popup).toContainText("Ann Caller");
    await expect(popup).toContainText(ANN_PHONE);
    await expect(popup).toContainText(`Open deal: New furnace, ${stage}`);
    await expect(popup.getByRole("link", { name: "Open contact" })).toHaveAttribute("href", `/clients/${clientId}/contacts/${ann}`);
    await axe(page);
    await noSidewaysScroll(page, "the incoming call");
    await popup.getByRole("button", { name: "Decline" }).click();
    await expect(popup).toHaveCount(0);
    await expect(call).toBeFocused(); // focus goes back
    // EN315: Decline ignores the call (only this ring stops; colleagues and forward numbers keep ringing), never rejects it
    expect((await voiceLog(page)).calls.at(-1)).toMatchObject({ ignored: true, rejected: false });
    await expect(page.getByRole("status").filter({ hasText: "Call declined here. Anyone else it rings can still answer." })).toBeAttached();
    expect(await ring(page, sid())).toBe(true);
    await expect(popup.getByRole("button", { name: "Answer" })).toBeFocused();
    await page.keyboard.press("Escape"); // Escape is Decline
    await expect(popup).toHaveCount(0);
    expect((await voiceLog(page)).calls.at(-1)).toMatchObject({ ignored: true, rejected: false });

    // the same call rings in two tabs; declining in one stops the other too (N-10)
    const other = await context.newPage();
    await openAnn(other);
    const declined = sid();
    expect(await ring(page, declined)).toBe(true);
    expect(await ring(other, declined)).toBe(true);
    await expect(other.getByRole("alertdialog", { name: "Incoming call" })).toBeVisible();
    await popup.getByRole("button", { name: "Decline" }).click();
    await expect(other.getByRole("alertdialog", { name: "Incoming call" })).toHaveCount(0);
    expect((await voiceLog(other)).calls.at(-1)).toMatchObject({ ignored: true, rejected: false });

    // answering in one stops the other; Answer is unavailable while the microphone check runs (N-11), so a second press does nothing
    const second = sid();
    expect(await ring(page, second)).toBe(true);
    expect(await ring(other, second)).toBe(true);
    await expect(other.getByRole("alertdialog", { name: "Incoming call" })).toBeVisible();
    await expect(popup).toContainText("Ann Caller");
    await page.evaluate(() => void ((window as unknown as { __voice: { micDelay: number } }).__voice.micDelay = 1500));
    await popup.getByRole("button", { name: "Answer" }).click();
    await expect(popup.getByRole("button", { name: "Answer" })).toHaveAttribute("aria-disabled", "true");
    await popup.getByRole("button", { name: "Answer" }).click({ force: true }); // pressed again while it checks
    await expect(popup).toHaveCount(0);
    await page.evaluate(() => void ((window as unknown as { __voice: { micDelay: number } }).__voice.micDelay = 0));
    await expect(other.getByRole("alertdialog", { name: "Incoming call" })).toHaveCount(0);
    expect((await voiceLog(other)).calls.at(-1)!.ignored).toBe(true);
    expect((await voiceLog(page)).calls.at(-1)!.accepted).toBe(true);
    const dialer = page.getByRole("region", { name: "Call in this browser" });
    await expect(dialer).toContainText("Ann Caller");
    await expect(dialer.getByRole("button", { name: "Hang up" })).toBeVisible();
    await dialer.getByRole("button", { name: "Hang up" }).click();
    await expect(dialer).toHaveCount(0);
    await context.close();
  });

  test("a refused microphone says how to allow it, and My phone is offered instead", async ({ browser }) => {
    const { context, page } = await signedIn(browser, "denied");
    await openAnn(page);
    const before = (await voiceLog(page)).connects.length;
    await page.getByRole("button", { name: `Call ${ANN_PHONE}` }).first().click();
    await page.getByRole("group", { name: "Call how?" }).getByRole("button", { name: "This browser" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Your browser blocked the microphone. Click the icon beside the address, allow Microphone, then try again." })).toBeVisible();
    expect((await voiceLog(page)).connects.length).toBe(before); // nothing started
    const callsBefore = account.calls.length;
    await page.getByRole("button", { name: "Call from my phone" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Calling your phone ending 0190." })).toBeVisible();
    expect(account.calls).toHaveLength(callsBefore + 1);
    await axe(page);
    // N-2: answering a call in with the microphone blocked says why, and leaves the call ringing for the others
    expect(await ring(page, sid())).toBe(true);
    const popup = page.getByRole("alertdialog", { name: "Incoming call" });
    await popup.getByRole("button", { name: "Answer" }).click();
    await expect(popup.getByRole("alert")).toHaveText("Your browser blocked the microphone. Click the icon beside the address, allow Microphone, then try again.");
    expect((await voiceLog(page)).calls.at(-1)!.accepted).toBe(false);
    await axe(page);
    await popup.getByRole("button", { name: "Decline" }).click();
    await expect(popup).toHaveCount(0);
    await context.close();
  });

  test("My calls offers Browser, My phone and Both; choosing Browser checks the microphone once and says so", async ({ browser }) => {
    const { context, page } = await signedIn(browser);
    await page.goto(`/clients/${clientId}/settings/my-calls`);
    await hydrated(page);
    const how = page.getByRole("group", { name: "How I take calls" });
    for (const name of ["Browser", "My phone", "Both"]) await expect(how.getByRole("radio", { name: new RegExp(`^${name}`) })).toBeVisible();
    await expect(how.getByRole("radio", { name: /^Both/ })).toBeChecked();
    await how.getByRole("radio", { name: /^Browser/ }).check();
    await expect(page.getByRole("status").filter({ hasText: "Microphone ready. Calls can ring in this browser." })).toBeVisible();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved. Calls ring in this browser while this business is open in the app." })).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "My calls");
    await setCallMode(ownerEmail, "both", "+13125550190"); // as the other tests left it
    await context.close();
  });
});
