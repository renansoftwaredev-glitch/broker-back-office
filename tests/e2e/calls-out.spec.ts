import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { twilioSignature } from "../../src/lib/connectors/twilio/signature";
import { type MockAccount, startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { contactTags, conversationOf, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedCallingClient, seedOutcomeWorkflow } from "./users";

// Calls out by ring-my-phone (Task R4b-1): an owner with no cell is told where to add one; My calls saves it; Call on the contact page rings
// that cell from the business number (the Twilio mock on TWILIO_MOCK_PORT records it); Twilio's signed requests answer the call and end it;
// the thread shows the call made, its length and the outcome buttons; Booked is pressed and stays pressed, and an After a call workflow
// tags the contact. axe at each step, and nothing scrolls sideways at 390 px.
const ownerEmail = "e2e-calls-out-owner@example.com";
const CLIENT = "E2E Calls Out";
const NUMBER = "+13125550177";
let owner: Credentials;
let clientId = 0;
let ann = 0;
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
// Twilio's request to an address it was given, signed with the account's Auth Token over that address and every field
const twilioPost = (url: string, fields: Record<string, string>) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(account.token, url, fields) }, body: new URLSearchParams(fields) });

test.describe.serial("calls out", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    account = twilio.addAccount();
    twilio.addNumber(account, NUMBER);
    ann = await seedCallingClient(clientId, account, NUMBER);
    await seedOutcomeWorkflow(clientId);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await twilio.close();
  });

  test("My calls saves a cell; Call on the contact rings it; the thread shows the call and its outcome starts a workflow", async ({ page }) => {
    await loginWithMfa(page, owner);
    // no cell yet: Call on the contact page says what is missing and where to add it (Task R4b-4: the button shows; pressing it says so)
    await page.goto(`/clients/${clientId}/contacts/${ann}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Call (312) 555-0111" }).click();
    await expect(page.getByRole("status").filter({ hasText: "To call by your phone, we ring your cell first." })).toBeVisible();
    await page.getByRole("link", { name: "Add your cell in Settings, My calls" }).click();

    // Settings, My calls: My phone, why, and the cell
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/my-calls$`));
    await hydrated(page);
    await expect(page.getByText("When you press Call, we ring your cell first. Answer and press 1, and we connect you to the contact from the business number.")).toBeVisible();
    const cell = page.getByLabel("My cell number");
    await cell.fill("44 20 7946 0958");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Enter a US or Canada number, like (312) 555-0123.")).toBeVisible();
    await cell.fill("(312) 555-0190");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved. Call buttons ring this cell first." })).toBeVisible();
    await axe(page);
    await noSidewaysScroll(page, "My calls");

    // Call on the contact page: the button names the number; the mock records the call to the cell from the business number
    await page.goto(`/clients/${clientId}/contacts/${ann}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Call (312) 555-0111" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Calling your phone ending 0190. Answer it and press 1, and we connect you." })).toBeVisible();
    await axe(page);
    expect(account.calls).toHaveLength(1);
    const placed = account.calls[0]!;
    expect([placed.to, placed.from, placed.timeout]).toEqual(["+13125550190", NUMBER, "25"]);

    // Twilio: the person answers and is asked to press 1 (EN310), presses 1 (the app dials Ann), Ann answers, the call ends after 185 seconds
    const answered = { AccountSid: account.sid, CallSid: placed.sid, From: NUMBER, To: "+13125550190", Direction: "outbound-api", CallStatus: "in-progress", ApiVersion: "2010-04-01" };
    const asked = await twilioPost(placed.url, answered);
    expect(asked.status).toBe(200);
    expect(await asked.text()).toContain("Press 1 to call Ann.");
    const connect = `${placed.url}&part=connect`;
    const dial = await twilioPost(connect, { ...answered, Digits: "1" });
    expect(dial.status).toBe(200);
    expect(await dial.text()).toContain(`<Dial callerId="${NUMBER}"><Number statusCallbackEvent="answered"`);
    expect((await twilioPost(connect, { ...answered, Digits: "1" })).status).toBe(404); // a replay never dials again
    const leg = { AccountSid: account.sid, CallSid: `CA${"e".repeat(32)}`, ParentCallSid: placed.sid, CallStatus: "in-progress", From: NUMBER, To: "+13125550111", Direction: "outbound-dial" };
    expect((await twilioPost(`${new URL(placed.url).origin}/api/hooks/twilio/voice/leg`, leg)).status).toBe(200);
    expect((await twilioPost(placed.status_callback, { ...answered, CallStatus: "completed", CallDuration: "185" })).status).toBe(200);

    // the thread: the call made, by whom, how long; the outcome group; Booked pressed stays pressed and is said
    await page.goto(`/clients/${clientId}/conversations?c=${await conversationOf(ann)}`);
    await hydrated(page);
    const thread = page.getByRole("region", { name: "Messages and calls with Ann Caller, oldest first" });
    await expect(thread.getByText("Call, 4 min")).toBeVisible();
    await expect(thread.getByText("Outgoing call by you, answered")).toBeVisible();
    const outcome = thread.getByRole("group", { name: "Outcome of this call" });
    await expect(outcome.getByRole("button")).toHaveText(["Connected", "Left voicemail", "No answer", "Wrong number", "Booked", "Do not call"]); // R6a-6: Do not call
    await outcome.getByRole("button", { name: "Booked" }).click();
    await expect(thread.getByRole("status").filter({ hasText: "Outcome saved: Booked." })).toBeVisible();
    await expect(outcome.getByRole("button", { name: "Booked" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Call Ann (312) 555-0111" })).toBeVisible(); // the header's Call (Task R4b-4: Call <first name>)
    await expect(thread.getByRole("button", { name: "Call back (312) 555-0111" })).toBeVisible();
    await page.mouse.move(0, 0); // review N-3: axe reads the pressed button's settled colours
    await page.waitForTimeout(500);
    await axe(page);
    await noSidewaysScroll(page, "the thread");

    // the After a call workflow (Booked) tags Ann within the engine's kick
    await expect.poll(() => contactTags(ann), { timeout: 60_000 }).toContain("booked_by_phone");
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("group", { name: "Outcome of this call" }).getByRole("button", { name: "Booked" })).toHaveAttribute("aria-pressed", "true");
  });
});
