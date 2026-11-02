import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  callerOf,
  callerVerified,
  FALLBACK_WORDS,
  keyUrl,
  RECORD_NOTICE,
  receptionistAnswer,
  receptionistFallback,
  receptionistStream,
  receptionistStreamUrl,
  relayUrl,
  screenedAfterUrl,
  screenTwiml,
  screenUrl,
  VOICE,
  voiceAnswer,
  VOICE_STEPS,
} from "@/lib/connectors/twilio/voice";
import { templateFlags } from "@/lib/receptionist/brain";
import { wordProblem } from "@/lib/receptionist/checks";
import { LINES } from "@/lib/receptionist/lines";

// Task RXa-3a (spec rx-receptionist-spec.md §6 steps 1-4, §7.5 rule 9, §9.1, §9.2, §10.2, §10.10; NC1, NI1, NI2; C292): the TwiML the voice
// route answers with when the receptionist takes a call, the backup screen, and the plain fallback; the caller's number and its STIR check.
const APP = "https://app.test";
const XML = '<?xml version="1.0" encoding="UTF-8"?>';
const esc = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&apos;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const say = (text: string) => `<Say voice="${VOICE}" language="en-US">${esc(text)}</Say>`;
const SESSION = "6f1c2a0e-0b6e-4c58-9a3e-2d1f0c9b7a11";
const KEY = "a".repeat(64);
const recording = `<Start><Recording name="rx" recordingStatusCallback="${APP}/api/hooks/twilio/voice/recording" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"/></Start>`;
// EN536 (I2): the notice's recording choice rides in the key window's signed address
const keyWindow = (rec: 0 | 1) => `<Gather input="dtmf" numDigits="1" timeout="1" action="${APP}/api/hooks/twilio/voice/key?rec=${rec}" method="POST"/>`;
const stream = (gen: number, extra = "") =>
  `<Connect action="${APP}/api/hooks/twilio/voice/relay?gen=${gen}"><Stream url="wss://app.test/api/hooks/twilio/receptionist/${SESSION}"><Parameter name="k" value="${KEY}"/>${extra}</Stream></Connect>`;

beforeEach(() => vi.stubEnv("APP_URL", `${APP}/`));
afterEach(() => vi.unstubAllEnvs());

test("the voice route has the receptionist's steps: key, screen and relay", () => {
  expect(VOICE_STEPS).toEqual(["in", "after", "recorded", "recording", "status", "leg", "fallback", "key", "screen", "relay"]);
});

// NI2: one case per StirVerstat value Twilio lists (trusted calling page, read 2026-11-01): only exactly TN-Validation-Passed-A verifies
test.each([
  ["TN-Validation-Passed-A", true],
  ["TN-Validation-Passed-B", false],
  ["TN-Validation-Passed-C", false],
  ["TN-Validation-Failed-A", false],
  ["TN-Validation-Failed-B", false],
  ["TN-Validation-Failed-C", false],
  ["No-TN-Validation", false],
  ["TN-Validation-Passed-A-Diverted", false], // the diverting carrier's certificate (EN516)
  ["TN-Validation-Passed-A-Passthrough", false], // unverified until RXa-0b measures it (EN516)
  ["TN-Validation-Passed-B-Diverted", false],
  ["TN-Validation-Passed-C-Passthrough", false],
  ["TN-Validation-Failed-A-Diverted", false],
  ["tn-validation-passed-a", false],
  [" TN-Validation-Passed-A", false],
  ["TN-Validation-Passed-A ", false],
  ["", false],
  [undefined, false],
])("StirVerstat %j verifies the caller: %s", (value, verified) => {
  expect(callerVerified(value)).toBe(verified);
});

// C292: Twilio's help center ("Why am I getting calls from these strange numbers?", article 223179988) lists the digits it puts in From for
// a withheld caller: RESTRICTED 7378742833, BLOCKED 2562533, UNKNOWN 8656696, ANONYMOUS 266696687; UNAVAILABLE spelled the same way on a
// keypad is 86282452253. Each is no caller (null), so it makes no contact and shares the withheld bucket
test("a withheld caller's number, in words or in Twilio's keypad digits, is no number", () => {
  for (const from of ["+266696687", "+7378742833", "+2562533", "+8656696", "+86282452253", "anonymous", "Anonymous", "restricted", "RESTRICTED", "unknown", "", undefined]) {
    expect(callerOf(from), String(from)).toBeNull();
  }
  for (const from of ["+12125550177", "+447700900123", "+2665123456"]) expect(callerOf(from)).toBe(from);
  expect(callerOf("2125550177")).toBeNull(); // not E.164
});

test("the template key says whether emergencies, the gas script and the law-firm line are on (until RXd-1 ships the templates)", () => {
  expect(templateFlags("hvac")).toEqual({ emergencies: true, gas: true, lawFirm: false });
  expect(templateFlags("plumbing")).toEqual({ emergencies: true, gas: true, lawFirm: false });
  expect(templateFlags("roofing")).toEqual({ emergencies: true, gas: false, lawFirm: false });
  expect(templateFlags("law-firm")).toEqual({ emergencies: false, gas: false, lawFirm: true });
  for (const key of ["ai-agency", "generic", "appointment", null]) expect(templateFlags(key)).toEqual({ emergencies: false, gas: false, lawFirm: false });
});

test("the socket's address is the app's own, on wss, named by the session; relay and the screened ring carry their marks (§7.7, EF14)", () => {
  expect(receptionistStreamUrl(SESSION)).toBe(`wss://app.test/api/hooks/twilio/receptionist/${SESSION}`);
  vi.stubEnv("APP_URL", "http://localhost:3100");
  expect(receptionistStreamUrl(SESSION)).toBe(`ws://localhost:3100/api/hooks/twilio/receptionist/${SESSION}`);
  vi.stubEnv("APP_URL", APP);
  expect(relayUrl(3)).toBe(`${APP}/api/hooks/twilio/voice/relay?gen=3`);
  expect(screenedAfterUrl()).toBe(`${APP}/api/hooks/twilio/voice/after?ring=screen`);
  // EN536 (I2, M5): what the caller and the screened phone were told about recording, signed into the key window's and the screen's address
  expect(keyUrl(true)).toBe(`${APP}/api/hooks/twilio/voice/key?rec=1`);
  expect(keyUrl(false)).toBe(`${APP}/api/hooks/twilio/voice/key?rec=0`);
  expect(screenUrl(true)).toBe(`${APP}/api/hooks/twilio/voice/screen?rec=1`);
  expect(screenUrl(false)).toBe(`${APP}/api/hooks/twilio/voice/screen?rec=0`);
});

// §6 step 3 (C3, NC1): the notice is one plain <Say>, first, outside any key prompt; then (emergencies on) a 1-second window for key 1; then
// the recording (when on); then the stream. Nothing is recorded or streamed before the full notice
test("the receptionist's answer: the notice, the key window, the recording, then the stream, in that order", () => {
  const notice = LINES.notice("Northside Heating", { record: true, emergencies: true, lawFirm: false });
  expect(notice).toBe(
    "Thanks for calling Northside Heating. This call is recorded and written down. I'm Northside Heating's automated assistant, not a person. You can ask for a person at any time. If this is an emergency, press 1.",
  );
  const twiml = receptionistAnswer({ notice, session: SESSION, key: KEY, record: true, keyWindow: true });
  expect(twiml).toBe(`${XML}<Response>${say(notice)}${keyWindow(1)}${recording}${stream(0)}</Response>`);
  const at = (part: string) => twiml.indexOf(part);
  expect(at("<Say")).toBeLessThan(at("<Gather"));
  expect(at("<Gather")).toBeLessThan(at("<Start>"));
  expect(at("<Start>")).toBeLessThan(at("<Connect"));
  // the notice is never inside a key prompt: the Gather holds nothing, so no digit cuts it
  expect(twiml).not.toMatch(/<Gather[^>]*>[^]*<Say/);
  expect(twiml.match(/<Say/g)).toHaveLength(1);
});

test("emergencies off: no key window; recording off: no recording, and the notice says so", () => {
  const notice = LINES.notice("Ann & Co", { record: false, emergencies: false, lawFirm: true });
  expect(notice).toBe("Thanks for calling Ann & Co. This call is written down. I'm Ann & Co's automated assistant, not a person. I'm not a lawyer and can't give legal advice. You can ask for a person at any time.");
  const twiml = receptionistAnswer({ notice, session: SESSION, key: KEY, record: false, keyWindow: false });
  expect(twiml).toBe(`${XML}<Response>${say(notice)}${stream(0)}</Response>`);
  expect(twiml).toContain("Ann &amp; Co");
  expect(twiml).not.toContain("<Gather");
  expect(twiml).not.toContain("<Recording");
  // with emergencies on and recording off, the key window's address says so (EN536, I2)
  const quiet = LINES.notice("Northside Heating", { record: false, emergencies: true, lawFirm: false });
  expect(receptionistAnswer({ notice: quiet, session: SESSION, key: KEY, record: false, keyWindow: true })).toBe(`${XML}<Response>${say(quiet)}${keyWindow(0)}${stream(0)}</Response>`);
});

// §9.2: a key in the window: the recording starts (when on) and the stream opens with the key for the brain; a reconnect (§7.5 rule 9)
// opens the stream again for the same session at its new generation, with no second recording (the first runs on)
test("the key step's and relay's stream: the generation in relay's address, the key as a parameter, the recording only when asked", () => {
  expect(receptionistStream({ session: SESSION, key: KEY, gen: 1, record: true, digit: "1" })).toBe(
    `${XML}<Response>${recording}${stream(1, '<Parameter name="key" value="1"/>')}</Response>`,
  );
  expect(receptionistStream({ session: SESSION, key: KEY, gen: 1, record: false, digit: "#" })).toBe(`${XML}<Response>${stream(1, '<Parameter name="key" value="#"/>')}</Response>`);
  expect(receptionistStream({ session: SESSION, key: KEY, gen: 2, record: false })).toBe(`${XML}<Response>${stream(2)}</Response>`);
});

// §6 steps 3-4 (EN536, M1): a step with no live session for it plays the trouble line and the voicemail, one sentence asking for a
// message (never "try again later"); C287 puts the gas line first
test("the plain fallback: the trouble line, then the voicemail; anything asked for goes first", () => {
  const urls = { recorded: `${APP}/api/hooks/twilio/voice/recorded`, recording: `${APP}/api/hooks/twilio/voice/recording` };
  const record = `<Record maxLength="120" playBeep="true" action="${urls.recorded}" recordingStatusCallback="${urls.recording}"/>`;
  expect(LINES.trouble).toBe("Sorry, I'm having trouble right now. Please leave a message after the tone.");
  expect(receptionistFallback(urls)).toBe(`${XML}<Response>${say(LINES.trouble)}${record}<Hangup/></Response>`);
  expect(receptionistFallback(urls, [LINES.gas])).toBe(`${XML}<Response>${say(LINES.gas)}${say(LINES.trouble)}${record}<Hangup/></Response>`);
  expect(receptionistFallback(urls)).not.toContain(FALLBACK_WORDS);
});

// §9.1 (I8, EN310's pattern): in backup mode each forward phone hears a screen and takes the call only by pressing 1; it carries no
// "answered" callback, so a voicemail pickup never marks the call answered. Browsers ring as today (a browser answer is a person)
test("the screen: who the call is for, the recording line only when the number records, press 1 within 8 seconds, else the leg hangs up", () => {
  const gather = (rec: 0 | 1) => `<Gather numDigits="1" timeout="8" action="${APP}/api/hooks/twilio/voice/screen?rec=${rec}" method="POST">`;
  expect(screenTwiml("Northside Heating", true)).toBe(`${XML}<Response>${gather(1)}${say("Call for Northside Heating. This call is recorded. Press 1 to take it.")}</Gather><Hangup/></Response>`);
  expect(screenTwiml("Northside Heating", false)).toBe(`${XML}<Response>${gather(0)}${say("Call for Northside Heating. Press 1 to take it.")}</Gather><Hangup/></Response>`);
  for (const recorded of [true, false]) expect(wordProblem(`Call for Northside Heating.${recorded ? " This call is recorded." : ""} Press 1 to take it.`)).toBeNull();
});

test("the screened ring: each forward number runs the screen, browsers report their answer, and the Dial's end comes to the screened after", () => {
  const urls = { after: `${APP}/api/hooks/twilio/voice/after`, recorded: `${APP}/api/hooks/twilio/voice/recorded`, recording: `${APP}/api/hooks/twilio/voice/recording`, leg: `${APP}/api/hooks/twilio/voice/leg` };
  const n = { forward_to: ["+13125550100", "+13125550101"], ring_seconds: 20, voicemail_greeting: null, record_calls: true, record_notice: RECORD_NOTICE };
  // EN536 (M5): the Dial's recording choice (record_calls at `in`) rides in the screen's signed address
  const screen = (e164: string, rec: 0 | 1 = 1) => `<Number url="${APP}/api/hooks/twilio/voice/screen?rec=${rec}">${e164}</Number>`;
  const browser = `<Client statusCallbackEvent="answered" statusCallback="${urls.leg}"><Identity>uA-c7</Identity><Parameter name="contact" value="42"/></Client>`;
  const record = ` record="record-from-answer-dual" recordingStatusCallback="${urls.recording}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"`;
  expect(voiceAnswer(n, "Northside Heating", urls, { browsers: ["uA-c7"], contactId: 42 }, true)).toBe(
    `${XML}<Response>${say(RECORD_NOTICE)}<Dial timeout="20" action="${APP}/api/hooks/twilio/voice/after?ring=screen"${record}>${screen("+13125550100")}${screen("+13125550101")}${browser}</Dial></Response>`,
  );
  expect(voiceAnswer({ ...n, record_calls: false }, "Northside Heating", urls, { browsers: [], contactId: null }, true)).toContain(screen("+13125550100", 0));
  // not screened: today's ring, unchanged
  expect(voiceAnswer(n, "Northside Heating", urls, { browsers: [], contactId: null })).toContain(`<Number statusCallbackEvent="answered" statusCallback="${urls.leg}">+13125550100</Number>`);
});
