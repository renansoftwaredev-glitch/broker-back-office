import { expect, test, vi } from "vitest";
import { browserAppUrls, defaultGreeting, outboundTwiml, outStatusUrl, outUrl, pressOneTwiml, RECORD_NOTICE, VOICE, voiceAnswer, voicemailTwiml, VOICEMAIL_NOTICE } from "@/lib/connectors/twilio/voice";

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

// Task R4b-1 (ring-my-phone; Twilio's <Dial> and <Number> pages, see the report): the person answered their cell. They hear who they are
// connected to, then the Dial calls the contact from the business's number (callerId), and the contact's answer reports to `leg`, so a call
// whose contact hangs up first still reads as answered. A number that records: the person hears the notice, the contact hears it on their
// end before the two are connected (<Number url>, which runs only <Say> or <Play>), and the Dial records from the answer as Task 93's does.
const OUT = { notice: "https://app.test/api/hooks/twilio/voice/out?call=7&k=K&part=notice", recording: URLS.recording, leg: URLS.leg };
const dial = (first_name: string | null, record_calls = false, record_notice = RECORD_NOTICE) => ({ first_name, to: "+13125550111", from: "+13125550188", record_calls, record_notice });

// Ruling EN310 (Twilio's <Gather> page): the person's cell answered; one digit goes to `connect`, and with none (a voicemail, a decline,
// nobody pressing) the Gather falls through to the Hangup, so the contact is never dialed
test("the person's cell answered: press 1 to call the contact, else the call hangs up", () => {
  const connect = "https://app.test/api/hooks/twilio/voice/out?call=7&k=K&part=connect";
  expect(pressOneTwiml("Ann", connect)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Gather numDigits="1" timeout="8" action="https://app.test/api/hooks/twilio/voice/out?call=7&amp;k=K&amp;part=connect" method="POST">${say("Press 1 to call Ann.")}</Gather><Hangup/></Response>`,
  );
  expect(pressOneTwiml(null, connect)).toContain(say("Press 1 to call your contact."));
  expect(pressOneTwiml("Jo & <Al>", connect)).toContain("Press 1 to call Jo &amp; &lt;Al&gt;.");
});

test("a call out: who they are connected to, then the Dial from the business's number to the contact", () => {
  expect(outboundTwiml(dial("Ann"), OUT)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say("Connecting you to Ann.")}<Dial callerId="+13125550188"><Number statusCallbackEvent="answered" statusCallback="${URLS.leg}">+13125550111</Number></Dial></Response>`,
  );
});

test("a call out on a number that records: both hear the notice, and the call is recorded from the answer", () => {
  const number = `<Number statusCallbackEvent="answered" statusCallback="${URLS.leg}" url="${OUT.notice.replaceAll("&", "&amp;")}">+13125550111</Number>`;
  const recorded = ` record="record-from-answer-dual" recordingStatusCallback="${URLS.recording}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"`;
  expect(outboundTwiml(dial("Ann", true, "Calls are recorded for training."), OUT)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say("Connecting you to Ann.")}${say("Calls are recorded for training.")}<Dial callerId="+13125550188"${recorded}>${number}</Dial></Response>`,
  );
});

test("a contact with no first name is 'your contact'; a name is escaped", () => {
  expect(outboundTwiml(dial(null), OUT)).toContain(say("Connecting you to your contact."));
  expect(outboundTwiml(dial("  "), OUT)).toContain(say("Connecting you to your contact."));
  expect(outboundTwiml(dial(`Jo & "Al" <x>`), OUT)).toContain("Connecting you to Jo &amp; &quot;Al&quot; &lt;x&gt;.");
});

test("a call out's addresses carry its id and key only, on the app's own address (EF14)", () => {
  vi.stubEnv("APP_URL", "https://app.test/");
  expect(outUrl(7, "k_ey-1")).toBe("https://app.test/api/hooks/twilio/voice/out?call=7&k=k_ey-1");
  expect(outUrl(7, "k_ey-1", "notice")).toBe("https://app.test/api/hooks/twilio/voice/out?call=7&k=k_ey-1&part=notice");
  expect(outUrl(7, "k_ey-1", "connect")).toBe("https://app.test/api/hooks/twilio/voice/out?call=7&k=k_ey-1&part=connect");
  expect(outStatusUrl(7, "k_ey-1")).toBe("https://app.test/api/hooks/twilio/voice/status?call=7&k=k_ey-1");
  vi.unstubAllEnvs();
});

// Task R4b-2 (Twilio's <Client> page, https://www.twilio.com/docs/voice/twiml/client): a call in also rings, inside the same <Dial>, the
// browser of each person who takes calls there (<Client><Identity>), each reporting its own answer to `leg` (so the call reads answered and
// the leg names who took it), with the caller's contact as a <Parameter> for the pop-up. The page allows up to ten nouns in one Dial.
const leg = `statusCallbackEvent="answered" statusCallback="${URLS.leg}"`;
const browser = (identity: string, contact = 42) => `<Client ${leg}><Identity>${identity}</Identity><Parameter name="contact" value="${contact}"/></Client>`;

test("a call in rings each browser alongside the forward numbers, with the caller's contact", () => {
  expect(voiceAnswer(number(["+13125550100"]), "Northside Heating", URLS, { browsers: ["uA-c7", "uB-c7"], contactId: 42 })).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="25" action="${URLS.after}"><Number ${leg}>+13125550100</Number>${browser("uA-c7")}${browser("uB-c7")}</Dial></Response>`,
  );
});

test("browsers and no forward number: the Dial rings the browsers; an unknown caller carries no contact", () => {
  expect(voiceAnswer(number([]), "Northside Heating", URLS, { browsers: ["uA-c7"], contactId: null })).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="25" action="${URLS.after}"><Client ${leg}><Identity>uA-c7</Identity></Client></Dial></Response>`,
  );
  expect(voiceAnswer(number([]), "Northside Heating", URLS, { browsers: [], contactId: 42 })).not.toContain("<Dial"); // nobody: the voicemail
});

test("at most ten numbers and browsers ring in one Dial: the forward numbers first", () => {
  const many = Array.from({ length: 12 }, (_, i) => `u${i}-c7`);
  const answer = voiceAnswer(number(["+13125550100", "+13125550101", "+13125550102"]), "Northside Heating", URLS, { browsers: many, contactId: 42 });
  expect(answer.match(/<Number /g)).toHaveLength(3);
  expect(answer.match(/<Client /g)).toHaveLength(7);
  expect(answer).toContain(browser("u6-c7"));
  expect(answer).not.toContain("u7-c7");
});

test("a browser call out: no words (the person is already on the call), the Dial from the business's number at once", () => {
  expect(outboundTwiml(dial("Ann"), OUT, true)).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="+13125550188"><Number statusCallbackEvent="answered" statusCallback="${URLS.leg}">+13125550111</Number></Dial></Response>`,
  );
  // a number that records: the contact hears the notice (<Number url>), and the Dial records from the answer
  const recorded = outboundTwiml(dial("Ann", true), OUT, true);
  expect(recorded).not.toContain("<Say");
  expect(recorded).toContain(`record="record-from-answer-dual"`);
  expect(recorded).toContain(`url="${OUT.notice.replaceAll("&", "&amp;")}"`);
});

test("the calling app's addresses: voice/out for its calls, the status step for their end, on the app's own address (EF14)", () => {
  vi.stubEnv("APP_URL", "https://app.test/");
  expect(browserAppUrls()).toEqual({ voice: "https://app.test/api/hooks/twilio/voice/out", status: "https://app.test/api/hooks/twilio/voice/status?way=browser" });
  vi.unstubAllEnvs();
});
