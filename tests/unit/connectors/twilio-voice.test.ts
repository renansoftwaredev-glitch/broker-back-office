import { expect, test } from "vitest";
import { defaultGreeting, RECORD_NOTICE, VOICE, voiceAnswer, voicemailTwiml, VOICEMAIL_NOTICE } from "@/lib/connectors/twilio/voice";

// The TwiML the voice route answers with (engine Task 83; task-83-verify.md rows 1-9, 19-23, 35-38): every forward number rings at once
// inside one <Dial> for the number's ring time, and what the Dial did goes to `after`; with no forward number the greeting and the voicemail
// come at once. The greeting is said in a named standard voice (EN145) and always ends with the notice that a message is recorded (lawyer
// question 9: voicemail only after a greeting that says so). Every value is XML-escaped.
const URLS = {
  after: "https://app.test/api/hooks/twilio/voice/after",
  recorded: "https://app.test/api/hooks/twilio/voice/recorded",
  recording: "https://app.test/api/hooks/twilio/voice/recording",
  leg: "https://app.test/api/hooks/twilio/voice/leg",
};
const number = (forward_to: string[], voicemail_greeting: string | null = null, record_calls = false, record_notice = RECORD_NOTICE) => ({
  forward_to,
  ring_seconds: 25,
  voicemail_greeting,
  record_calls,
  record_notice,
});
const say = (text: string) => `<Say voice="${VOICE}" language="en-US">${text.replaceAll("'", "&apos;")}</Say>`;
const record = `<Record maxLength="120" playBeep="true" action="${URLS.recorded}" recordingStatusCallback="${URLS.recording}"/>`;

test("voiceAnswer rings every forward number at once for ring_seconds, and each one reports when it answers (review I1)", () => {
  const leg = `statusCallbackEvent="answered" statusCallback="${URLS.leg}"`;
  expect(voiceAnswer(number(["+13125550100", "+13125550101"]), "Northside Heating", URLS)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="25" action="${URLS.after}"><Number ${leg}>+13125550100</Number><Number ${leg}>+13125550101</Number></Dial></Response>`,
  );
});

test("no forward number goes straight to the greeting and the recording", () => {
  const twiml = `<?xml version="1.0" encoding="UTF-8"?><Response>${say(defaultGreeting("Northside Heating"))}${record}<Hangup/></Response>`;
  expect(voiceAnswer(number([]), "Northside Heating", URLS)).toBe(twiml);
  expect(voicemailTwiml(defaultGreeting("Northside Heating"), URLS)).toBe(twiml);
  expect(defaultGreeting("Northside Heating")).toBe("You've reached Northside Heating. We can't answer right now. Please leave a message after the tone.");
});

test("a greeting of the owner's own still ends with the notice that a message is recorded", () => {
  expect(voiceAnswer(number([], "Thanks for calling Northside."), "Northside Heating", URLS)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say("Thanks for calling Northside.")}${say(VOICEMAIL_NOTICE)}${record}<Hangup/></Response>`,
  );
  expect(VOICEMAIL_NOTICE).toBe("Please leave a message after the tone.");
  // the default already says it, so it is said once
  expect(voicemailTwiml(defaultGreeting("X"), URLS).match(/after the tone/g)).toHaveLength(1);
});

test("a greeting with < and & is escaped", () => {
  const twiml = voiceAnswer(number([], `Smith & Sons <Plumbing> "24/7" it's us`), "A & B", { ...URLS, recorded: "https://app.test/r?a=1&b=2" });
  expect(twiml).toContain(say("Smith &amp; Sons &lt;Plumbing&gt; &quot;24/7&quot; it&apos;s us"));
  expect(twiml).toContain('action="https://app.test/r?a=1&amp;b=2"');
  expect(twiml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
  expect(voiceAnswer(number([]), "A & B", URLS)).toContain("You&apos;ve reached A &amp; B.");
});

// Task 93 (EN179, task-93-verify.md rows 1-4, 9-10): with recording on, the caller hears the notice first (verbs run top to bottom), then the
// forward numbers ring and the call is recorded from the answer, each side on its own channel; the recording's id comes to `recording`
test("recording on: the notice is said first, then the Dial records from the answer and reports the recording", () => {
  const leg = `statusCallbackEvent="answered" statusCallback="${URLS.leg}"`;
  const dial = `<Dial timeout="25" action="${URLS.after}" record="record-from-answer-dual" recordingStatusCallback="${URLS.recording}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed">`;
  expect(voiceAnswer(number(["+13125550100"], null, true), "Northside Heating", URLS)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say("This call may be recorded.")}${dial}<Number ${leg}>+13125550100</Number></Dial></Response>`,
  );
  expect(RECORD_NOTICE).toBe("This call may be recorded.");
});

test("recording on with no forward number: the owner's notice, then the greeting and the voicemail", () => {
  expect(voiceAnswer(number([], null, true, "Calls are recorded for training."), "Northside Heating", URLS)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say("Calls are recorded for training.")}${say(defaultGreeting("Northside Heating"))}${record}<Hangup/></Response>`,
  );
});

test("recording off: no notice and no record attribute", () => {
  const twiml = voiceAnswer(number(["+13125550100"], null, false), "Northside Heating", URLS);
  expect(twiml).not.toContain("recorded.");
  expect(twiml).not.toContain("record=");
});
