import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { twilioSignature } from "../../src/lib/connectors/twilio/signature";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { type MockAccount, type MockSentence, startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { ANTHROPIC_MOCK_PORT, APP_URL, TWILIO_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { conversationOf, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedCallingClient, seedRecordingNumber, transcriptIdSaved } from "./users";

// Task R4b-3: a recorded call's transcript and AI summary. Twilio's signed requests (to the app, from the Twilio mock's account) record a
// call in; the app asks the mock to write it out, and the thread says it is writing; Twilio's signed transcript callback brings the
// sentences, and the summary is written by the Claude stand-in (never Anthropic). The thread and the contact's timeline show the summary
// in three labelled lines and the transcript, collapsed, with Copy; a funding client's call shows the transcript and why there is no
// summary, with nothing sent to the AI. axe at each step, and nothing scrolls sideways at 390 px.
const ownerEmail = "e2e-call-transcripts-owner@example.com";
const CLIENT = "E2E Call Transcripts";
const FUNDING = "E2E Call Transcripts Funding";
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
const hex = () => randomUUID().replaceAll("-", "");
const post = (account: MockAccount, url: string, fields: Record<string, string>) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(account.token, url, fields) }, body: new URLSearchParams(fields) });
const SENTENCES: MockSentence[] = [
  { sentence_index: 0, media_channel: 1, transcript: "Hi, this is Ann. The AC upstairs blows warm air." },
  { sentence_index: 1, media_channel: 2, transcript: "Sorry to hear that. We can come Thursday between 8 and 10." },
  { sentence_index: 2, media_channel: 1, transcript: "Thursday works. My card is 4111 1111 1111 1111 if you need it." },
  { sentence_index: 3, media_channel: 2, transcript: "No card needed now. I will text you the booking." },
];

// a call in from Ann to the business number, answered, recorded (Dial record) and ended; then the transcript Twilio was asked for
async function recordedCall(account: MockAccount, number: string) {
  const sid = `CA${hex()}`;
  const step = (name: string) => `${APP_URL}/api/hooks/twilio/voice/${name}`;
  const base = { AccountSid: account.sid, CallSid: sid }; // `after` and `status` name the called number, as every voice request does
  const leg = { ...base, From: "+13125550111", To: number, Direction: "inbound" };
  expect((await post(account, step("in"), { ...base, From: "+13125550111", To: number, Direction: "inbound", CallStatus: "ringing" })).status).toBe(200);
  expect((await post(account, step("after"), { ...leg, DialCallStatus: "completed" })).status).toBe(200);
  const recording = `RE${hex()}`;
  expect((await post(account, step("recording"), { ...base, RecordingSid: recording, RecordingStatus: "completed", RecordingDuration: "232", RecordingChannels: "2", RecordingSource: "DialVerb" })).status).toBe(200);
  expect((await post(account, step("status"), { ...leg, CallStatus: "completed", CallDuration: "240" })).status).toBe(200);
  // the app asks Twilio after its answer (next/server after), so the request lands a moment later
  await expect.poll(() => account.transcripts.some((t) => t.source_sid === recording), { timeout: 10_000 }).toBe(true);
  const transcript = account.transcripts.find((t) => t.source_sid === recording);
  expect(transcript, "the app asked Twilio to write the recording out").toBeTruthy();
  // C354: the mock has the request before the app has saved the id it answers with; a ready callback sent before then finds no call (it
  // is dropped and only the engine tick's sweep would fetch the text), so it waits for the saved id
  await expect.poll(() => transcriptIdSaved(transcript!.sid), { timeout: 10_000 }).toBe(true);
  return transcript!;
}
// Twilio's signed callback: the transcript is ready
async function ready(account: MockAccount, transcript: { sid: string; status: string; sentences: MockSentence[] }) {
  transcript.status = "completed";
  transcript.sentences = SENTENCES;
  const fields = { account_sid: account.sid, service_sid: account.intelligence[0]!.sid, transcript_sid: transcript.sid, customer_key: "1", event_type: "voice_intelligence_transcript_available" };
  expect((await post(account, `${APP_URL}/api/hooks/twilio/transcript`, fields)).status).toBe(200);
}

test.describe.serial("call transcripts", () => {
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

  test("a recorded call is written out, summarized in three lines and shown in the thread and on the timeline, with Copy", async ({ page, context }) => {
    test.setTimeout(90_000); // C467 (EN740): the setup, the sign-in, the page and axe, then up to one full 20 s look at the notes
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
    const clientId = await createPackClient(owner, CLIENT, "hvac");
    const account = twilio.addAccount();
    twilio.addNumber(account, "+13125550178");
    const ann = await seedCallingClient(clientId, account, "+13125550178");
    await seedRecordingNumber(clientId, true);
    const transcript = await recordedCall(account, "+13125550178");

    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/conversations?c=${await conversationOf(ann)}`);
    await hydrated(page);
    const notes = page.getByRole("region", { name: "Messages and calls with Ann Caller, oldest first" });
    await expect(notes.getByRole("status").filter({ hasText: "Writing out the call. This takes a minute or two." })).toBeVisible();
    await axe(page);

    await ready(account, transcript);
    // fix round 1 (review I-3): no reload; the notes look again every 20 s [A] while the transcript is still coming
    await expect(page.getByRole("region", { name: "Call notes" }).getByRole("heading", { name: "AI summary" })).toBeVisible({ timeout: 45_000 });
    expect(claude.requests).toEqual([{ model: "claude-haiku-5-5" }]);
    const call = page.getByRole("region", { name: "Call notes" });
    await expect(call.getByRole("definition")).toHaveText([claude.answer.wanted!, claude.answer.agreed!, claude.answer.next_step!]);
    await expect(call.getByRole("term")).toHaveText(["Wanted", "Agreed", "Next step"]);
    // the transcript is collapsed until opened; the card number never reached it
    const text = call.getByRole("region", { name: "Transcript of the call" });
    await expect(text).toBeHidden();
    await call.getByText("Transcript", { exact: true }).click();
    await expect(text).toBeVisible();
    await expect(text).toContainText("Contact: Hi, this is Ann. The AC upstairs blows warm air.");
    await expect(text).toContainText("Team: Sorry to hear that.");
    await expect(text).toContainText("My card is [removed] if you need it.");
    await expect(text).not.toContainText("4111");
    await call.getByRole("button", { name: "Copy transcript" }).click();
    await expect(call.getByRole("status").filter({ hasText: "Transcript copied." })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Team: No card needed now. I will text you the booking.");
    await axe(page);
    await noSidewaysScroll(page, "the thread with a call's notes");

    // the contact's timeline: the same notes under the call
    await page.goto(`/clients/${clientId}/contacts/${ann}`);
    await hydrated(page);
    const timeline = page.getByRole("region", { name: "Call notes" });
    await expect(timeline.getByRole("heading", { name: "AI summary" })).toBeVisible();
    await expect(timeline.getByRole("definition").first()).toHaveText(claude.answer.wanted!);
    await axe(page);
    await noSidewaysScroll(page, "the contact page with a call's notes");
  });

  test("a funding client's call shows the transcript and why there is no summary; nothing goes to the AI", async ({ page }) => {
    const clientId = await createPackClient(owner, FUNDING, "funding");
    const account = twilio.addAccount();
    twilio.addNumber(account, "+13125550179");
    const ann = await seedCallingClient(clientId, account, "+13125550179");
    await seedRecordingNumber(clientId, true);
    const transcript = await recordedCall(account, "+13125550179");
    const asked = claude.requests.length;
    await ready(account, transcript);

    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/conversations?c=${await conversationOf(ann)}`);
    await hydrated(page);
    const call = page.getByRole("region", { name: "Call notes" });
    await expect(call.getByText("No AI summary: AI is off for funding and credit clients.")).toBeVisible();
    await expect(call.getByRole("heading", { name: "AI summary" })).toHaveCount(0);
    await call.getByText("Transcript", { exact: true }).click();
    await expect(call.getByRole("region", { name: "Transcript of the call" })).toContainText("Contact: Hi, this is Ann.");
    expect(claude.requests).toHaveLength(asked);
    await axe(page);
    await noSidewaysScroll(page, "a funding client's call notes");
  });
});
