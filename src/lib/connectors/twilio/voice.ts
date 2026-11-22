// Calls on the client's own Twilio numbers (engine Task 83), as task-83-verify.md records Twilio's pages: the TwiML the voice route answers
// with (<Dial> rows 1-18, <Record> 19-33, <Say> 35-39), a number's voice settings (IncomingPhoneNumber rows 50-54, Ruling EN143) and a
// voicemail's or a recorded call's audio (Recording rows 55-60). A call is recorded only on a number whose owner turned recording on
// (Task 93, EN179; task-93-verify.md), after the caller hears the notice; the audio stays in the client's account and Trifecta keeps its RE id.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { appUrl } from "@/lib/app-url";
import { providerFetch } from "@/lib/connectors/http";
import { LINES } from "@/lib/receptionist/lines";
import { type TwilioAuth, twilioCall, twilioError, twilioUrl } from "./client";
import { readNumber } from "./numbers";

/** The voice route's steps: the call comes in, the Dial ended, the Record ended, the recording is ready, the call ended, a forward phone
 *  answered (review I1); and the number's fallback when the first one fails (EN145). Task RXa-3a: a key in the 1-second window after the
 *  receptionist's notice, a forward phone's screen in backup mode, and the end of the receptionist's stream (<Connect action>). */
export const VOICE_STEPS = ["in", "after", "recorded", "recording", "status", "leg", "fallback", "key", "screen", "relay"] as const;
export type VoiceStep = (typeof VOICE_STEPS)[number];
/** The address Twilio calls for a step; the signature is made over exactly this. */
export const voiceStepUrl = (step: VoiceStep) => appUrl(`/api/hooks/twilio/voice/${step}`);

/** §9.1: the end of a screened team ring (backup mode): `after` then reads the call's answered mark, not DialCallStatus (C286). */
export const screenedAfterUrl = () => appUrl("/api/hooks/twilio/voice/after?ring=screen");
/** F2-O (EN963): the end of the first ring of a number given to a team member: answered ends there; else the number's own way. */
/** Fix round 1 (review I2): `screened` (backup mode) marks a ring whose cell had the screen, so only the call's answered mark ends it. */
export const memberAfterUrl = (screened = false) => appUrl(`/api/hooks/twilio/voice/after?ring=member${screened ? "&screen=1" : ""}`);
/** EN536 (I2, M5): the key window's and the screen's addresses carry what the caller (the notice) and the screened phone (the screen) were
 *  told about recording, signed like `gen`; the key step records only on its mark, and the screen says it only on its own, never on a
 *  fresh read of the settings. */
export const keyUrl = (record: boolean) => appUrl(`/api/hooks/twilio/voice/key?rec=${record ? 1 : 0}`);
export const screenUrl = (record: boolean) => appUrl(`/api/hooks/twilio/voice/screen?rec=${record ? 1 : 0}`);
/** §7.5 rule 9 (NI1): the end of the receptionist's stream at this generation; relay refuses an older one. */
export const relayUrl = (gen: number) => appUrl(`/api/hooks/twilio/voice/relay?gen=${gen}`);
/** §7.7: the receptionist's socket for one session, on the app's own address over wss (no query: Twilio's <Stream> takes none). The one place
 *  its address is made: the socket (RXa-3b) checks Twilio's signature over exactly this, never over request.url. */
export const receptionistStreamUrl = (session: string) => appUrl(`/api/hooks/twilio/receptionist/${session}`).replace(/^http/, "ws");

export type VoiceUrls = { after: string; recorded: string; recording: string; leg: string };
export const voiceUrls = (): VoiceUrls => ({ after: voiceStepUrl("after"), recorded: voiceStepUrl("recorded"), recording: voiceStepUrl("recording"), leg: voiceStepUrl("leg") });

// EN145: a named standard voice, so the client's account default (perhaps a premium one, billed per 100 characters) is not used.
export const VOICE = "Polly.Joanna";
export const VOICEMAIL_NOTICE = "Please leave a message after the tone.";
export const defaultGreeting = (business: string) => `You've reached ${business}. We can't answer right now. ${VOICEMAIL_NOTICE}`;
export const NOT_TAKING_CALLS = "This number is not taking calls right now.";
/** Task 93: what a caller hears first while the number records calls, unless the owner wrote their own. */
export const RECORD_NOTICE = "This call may be recorded.";
export const FALLBACK_WORDS = "Sorry, we cannot take your call right now. Please try again later.";

/** NI2: a verified caller only on exactly TN-Validation-Passed-A (not -Diverted, not -Passthrough until RXa-0b measures it, EN516). */
export const callerVerified = (stirVerstat: string | undefined) => stirVerstat === "TN-Validation-Passed-A";

// C292: the digits Twilio puts in From for a withheld caller (help center article 223179988, "Why am I getting calls from these strange
// numbers?", as indexed 2026-11-02: RESTRICTED, BLOCKED, UNKNOWN, ANONYMOUS spelled on a keypad).
// ponytail: UNAVAILABLE (86282452253) is the same keypad spelling, not on that list; RXa-0b's logs confirm the set on real calls.
const WITHHELD = new Set(["+7378742833", "+2562533", "+8656696", "+266696687", "+86282452253"]);
/** The caller's number, or null for a withheld one (a word such as "anonymous", Twilio's keypad digits for it, or anything not E.164). */
export const callerOf = (from: string | undefined): string | null =>
  from !== undefined && /^\+[1-9][0-9]{1,14}$/.test(from) && !WITHHELD.has(from) ? from : null;

const XML = '<?xml version="1.0" encoding="UTF-8"?>';
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const say = (text: string) => `<Say voice="${VOICE}" language="en-US">${esc(text)}</Say>`;

export const twiml = (inner: string) => `${XML}<Response>${inner}</Response>`;
export const sayOnly = (text: string) => twiml(say(text));
export const HANG_UP = twiml("<Hangup/>");

/**
 * The greeting, then the voicemail: up to 120 seconds [A] after the beep; the Record's action only ends the call (it carries no recording
 * id, row 25), and the recording's own callback brings the RE id (EN142). An owner's greeting is followed by the notice, so the caller is
 * always told a message is recorded.
 */
export function voicemailTwiml(greeting: string, urls: Pick<VoiceUrls, "recorded" | "recording">, first = ""): string {
  const notice = greeting.includes(VOICEMAIL_NOTICE) ? "" : say(VOICEMAIL_NOTICE);
  return twiml(`${first}${say(greeting)}${notice}<Record maxLength="120" playBeep="true" action="${esc(urls.recorded)}" recordingStatusCallback="${esc(urls.recording)}"/><Hangup/>`);
}

/** A call to the number: every forward number rings at once for the ring time (Twilio adds about 5 seconds, row 5), and what the Dial did
 *  goes to `after`; with none, the voicemail at once. Each <Number> reports its own answer to `leg` (review I1; Twilio's <Number> page:
 *  statusCallbackEvent "answered", statusCallback, POST by default), so a call whose caller hangs up first, with no Dial action, still reads
 *  as answered. No callerId: Twilio shows the caller's number by default, with no promise (EN145).
 *  Task 93: a number that records calls says its notice first (verbs run in order, verify row 10), and the Dial records from the answer,
 *  each side on its own channel, its recording's id to `recording` (rows 1-4). */
/** Task RXa-3a (§9.1, I8): `screened` (backup mode, or after hours while open) rings each forward phone with the screen (<Number url>, which
 *  runs on the phone once it answers and bridges only when it ends; screenTwiml) and with no "answered" callback, so a voicemail pickup never
 *  marks the call answered; browsers ring as before (a browser answer is a person); the Dial's end goes to the screened `after`. */
export function voiceAnswer(
  n: { forward_to: string[]; ring_seconds: number; voicemail_greeting: string | null; record_calls: boolean; record_notice: string },
  business: string,
  urls: VoiceUrls,
  ring: { browsers: string[]; contactId: number | null } = { browsers: [], contactId: null },
  screened = false,
  noticeSaid = false, // F2-O: after a member's own ring, which said the recording notice already
): string {
  const first = n.record_calls && !noticeSaid ? say(n.record_notice) : "";
  // Task R4b-2 (Twilio's <Client> page): each person who takes calls in the browser rings too, by identity, with the caller's contact for
  // the pop-up; a Dial rings at most ten nouns [A] (the page says up to ten), the forward numbers first
  const browsers = ring.browsers.slice(0, Math.max(0, DIAL_MAX - n.forward_to.length));
  if (n.forward_to.length === 0 && browsers.length === 0) return voicemailTwiml(n.voicemail_greeting ?? defaultGreeting(business), urls, first);
  const contact = ring.contactId === null ? "" : `<Parameter name="contact" value="${ring.contactId}"/>`;
  const numbers =
    n.forward_to
      .map((e164) =>
        screened ? `<Number url="${esc(screenUrl(n.record_calls))}">${esc(e164)}</Number>` : `<Number statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}">${esc(e164)}</Number>`,
      )
      .join("") +
    browsers.map((identity) => `<Client statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}"><Identity>${esc(identity)}</Identity>${contact}</Client>`).join("");
  const record = n.record_calls
    ? ` record="record-from-answer-dual" recordingStatusCallback="${esc(urls.recording)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"`
    : "";
  return twiml(`${first}<Dial timeout="${n.ring_seconds}" action="${esc(screened ? screenedAfterUrl() : urls.after)}"${record}>${numbers}</Dial>`);
}

/** F2-O (EN963): a call to a number given to a team member rings that member first, alone, for the number's ring time: their browser
 *  (by identity, with the caller's contact for the pop-up) and/or their cell, as their My calls settings say; each answer reports to `leg`,
 *  as the number's own ring does. The recording notice and the recording are the number's own. The Dial's end goes to memberAfterUrl. */
export function memberRingTwiml(
  n: { ring_seconds: number; record_calls: boolean; record_notice: string },
  member: { identity: string | null; cell: string | null; contactId: number | null },
  urls: Pick<VoiceUrls, "leg" | "recording">,
  screened = false, // fix round 1 (review I2): backup mode: the cell gets the press-1 screen, as forward phones do, so its voicemail never takes the call
): string {
  const contact = member.contactId === null ? "" : `<Parameter name="contact" value="${member.contactId}"/>`;
  const nouns =
    (member.identity ? `<Client statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}"><Identity>${esc(member.identity)}</Identity>${contact}</Client>` : "") +
    (!member.cell
      ? ""
      : screened
        ? `<Number url="${esc(screenUrl(n.record_calls))}">${esc(member.cell)}</Number>`
        : `<Number statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}">${esc(member.cell)}</Number>`);
  const record = n.record_calls
    ? ` record="record-from-answer-dual" recordingStatusCallback="${esc(urls.recording)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"`
    : "";
  return twiml(`${n.record_calls ? say(n.record_notice) : ""}<Dial timeout="${n.ring_seconds}" action="${esc(memberAfterUrl(screened))}"${record}>${nouns}</Dial>`);
}

/** §9.1 (I8, EN310's pattern): what a forward phone hears when it answers a screened ring: who the call is for ("This call is recorded."
 *  only while the number records calls), then 8 seconds to press 1, sent to the screen step; a voicemail, a decline or silence presses
 *  nothing, so the leg hangs up and the others ring on. */
export function screenTwiml(business: string, recorded: boolean): string {
  const words = `Call for ${business}.${recorded ? " This call is recorded." : ""} Press 1 to take it.`;
  return twiml(`<Gather numDigits="1" timeout="${PRESS_ONE_SECONDS}" action="${esc(screenUrl(recorded))}" method="POST">${say(words)}</Gather><Hangup/>`);
}

// ---------------------------------------------------------------- the receptionist (Task RXa-3a; spec §6 steps 3-4, §7.5 rule 9, §9.2)

// <Start><Recording> (Twilio's <Recording> page, 2026-06-22: name, recordingStatusCallback, its method and events; track both and two
// channels by default): the whole call from here, its id to the recording step
const startRecording = () =>
  `<Start><Recording name="rx" recordingStatusCallback="${esc(voiceStepUrl("recording"))}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"/></Start>`;
// the stream to the receptionist's socket, with its one-time key (and a key pressed in the window, for the brain); its end goes to relay
const connectStream = (session: string, key: string, gen: number, digit?: string) =>
  `<Connect action="${esc(relayUrl(gen))}"><Stream url="${esc(receptionistStreamUrl(session))}"><Parameter name="k" value="${esc(key)}"/>${
    digit === undefined ? "" : `<Parameter name="key" value="${esc(digit)}"/>`
  }</Stream></Connect>`;

/**
 * The receptionist takes the call (§6 step 3, C3, NC1), in this order: the notice, one plain <Say> in the phone line's voice outside any key
 * prompt, so no digit can cut it; then, with emergencies on, a 1-second window for a key (the key step); then the recording, when on; then
 * the stream at generation 0. Nothing is recorded or streamed before the full notice, and only this builder starts a session's first
 * recording or stream.
 */
export function receptionistAnswer(p: { notice: string; session: string; key: string; record: boolean; keyWindow: boolean }): string {
  const window = p.keyWindow ? `<Gather input="dtmf" numDigits="1" timeout="1" action="${esc(keyUrl(p.record))}" method="POST"/>` : "";
  return twiml(`${say(p.notice)}${window}${p.record ? startRecording() : ""}${connectStream(p.session, p.key, 0)}`);
}

/** After the notice: the key step's stream (the recording starts first when on, as on the notice's own path; the key goes to the brain) or
 *  relay's reconnect (no recording: the first runs on). */
export function receptionistStream(p: { session: string; key: string; gen: number; record: boolean; digit?: string }): string {
  return twiml(`${p.record ? startRecording() : ""}${connectStream(p.session, p.key, p.gen, p.digit)}`);
}

/** §6 steps 3-4: a receptionist step with no live session behind it (no notice sent, ended, an old generation, a socket that never opened),
 *  or one that failed inside the app (EN536 I1), plays the trouble line and the voicemail (EN536 M1: one sentence that asks for a message;
 *  FALLBACK_WORDS stays the number's own fallback and any answer with no <Record>); never the receptionist. `first` (C287) goes before it. */
export const receptionistFallback = (urls: Pick<VoiceUrls, "recorded" | "recording">, first: string[] = []) =>
  voicemailTwiml(LINES.trouble, urls, first.map(say).join(""));

// ---------------------------------------------------------------- calls out (Task R4b-1, ring-my-phone)

/** A call out's TwiML address: our call id and its random key, nothing else (EF14). The route compares the key's hash and verifies the
 *  signature over exactly this. No part: the person answered their cell (press 1); `connect`: what they pressed (Ruling EN310); `notice`:
 *  the recording notice the contact hears before the two are connected. */
export const outUrl = (callId: number, key: string, part?: "notice" | "connect") =>
  appUrl(`/api/hooks/twilio/voice/out?call=${callId}&k=${key}${part ? `&part=${part}` : ""}`);
/** Where Twilio posts a call out's end: Task 83's status step, found by the same id and key (the call's To is the person's cell, no number
 *  of ours). */
export const outStatusUrl = (callId: number, key: string) => appUrl(`/api/hooks/twilio/voice/status?call=${callId}&k=${key}`);

/** Twilio's <Client> page: up to ten nouns ring in one <Dial>. */
const DIAL_MAX = 10;

/** Calls in the browser (Task R4b-2): the client's TwiML App asks voice/out for each call the browser makes (the call's id and key come in
 *  its form, never in the address), and posts each call's end to the status step, marked as a browser call (EF14: the app's own address). */
export const browserAppUrls = () => ({ voice: appUrl("/api/hooks/twilio/voice/out"), status: appUrl("/api/hooks/twilio/voice/status?way=browser") });

/** [A] How long the person's cell rings before Twilio gives up (the Calls resource's Timeout; Twilio may add about 5 seconds). */
export const RING_AGENT_SECONDS = 25;

/** [A] How long the person has to press 1 once their cell answers (Twilio's <Gather> waits 5 seconds by default). */
export const PRESS_ONE_SECONDS = 8;

/**
 * The person's cell answered (Ruling EN310, Twilio's <Gather> page): "Press 1 to call Ann.", one digit, sent to `connect`. A voicemail, a
 * declined call or nobody pressing sends nothing (Gather falls to the next verb when it times out), so the call hangs up before the contact
 * is ever dialed, and its end comes to the status step as not connected. The contact never hears the person's own greeting.
 */
export function pressOneTwiml(firstName: string | null, connect: string): string {
  const name = firstName?.trim() || "your contact";
  return twiml(`<Gather numDigits="1" timeout="${PRESS_ONE_SECONDS}" action="${esc(connect)}" method="POST">${say(`Press 1 to call ${name}.`)}</Gather><Hangup/>`);
}

/** What call_connect hands the route: the contact's number and first name, and the business number with its recording settings. */
export type OutDial = { first_name: string | null; to: string; from: string; record_calls: boolean; record_notice: string };

/**
 * The person answered their cell and pressed 1 (Twilio's <Dial> and <Number> pages): they hear who they are connected to, then the Dial calls the contact
 * from the business number (callerId: a Twilio number of the account), and the contact's answer reports to `leg` (Task 83's step), so a
 * call whose contact hangs up first still reads as answered. With recording on (Task 93's rule) the person hears the notice, the contact
 * hears it on their end after they answer and before the two are connected (<Number url>, which may hold only <Say> or <Play>), and the
 * Dial records from the answer, each side on its own channel, its recording's id to `recording`. Every value is XML-escaped.
 */
export function outboundTwiml(d: OutDial, urls: { notice: string; recording: string; leg: string }, browser = false): string {
  const name = d.first_name?.trim() || "your contact";
  // Task R4b-2: in the browser the person is already on the call and the dialer shows who it is, so nothing is said to them
  const notice = d.record_calls && !browser ? say(d.record_notice) : "";
  const record = d.record_calls
    ? ` record="record-from-answer-dual" recordingStatusCallback="${esc(urls.recording)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"`
    : "";
  const whisper = d.record_calls ? ` url="${esc(urls.notice)}"` : "";
  return twiml(
    `${browser ? "" : say(`Connecting you to ${name}.`)}${notice}<Dial callerId="${esc(d.from)}"${record}><Number statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}"${whisper}>${esc(d.to)}</Number></Dial>`,
  );
}

const CALL_SID = /^CA[0-9a-f]{32}$/;

/**
 * Rings the person's cell from the business number through the client's own account (Calls create: To, From, Url, Method, StatusCallback,
 * StatusCallbackMethod, Timeout; see the report for the page). Twilio's Call SID, or a ProviderError (TWILIO_<code>, a timeout …).
 */
export async function ringAgent(auth: TwilioAuth, call: { cell: string; from: string; url: string; statusCallback: string }): Promise<string> {
  const answer = await twilioCall<{ sid?: unknown }>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/Calls.json`, {
    method: "POST",
    form: {
      To: call.cell,
      From: call.from,
      Url: call.url,
      Method: "POST",
      StatusCallback: call.statusCallback,
      StatusCallbackMethod: "POST",
      Timeout: String(RING_AGENT_SECONDS),
    },
  });
  if (typeof answer.sid !== "string" || !CALL_SID.test(answer.sid)) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
  return answer.sid;
}

/** What answered the number's calls before Trifecta (IncomingPhoneNumber's own fields), kept to put back when calls are switched off. */
export type VoiceBefore = {
  voice_url: string;
  voice_method: string;
  voice_fallback_url: string;
  voice_fallback_method: string;
  status_callback: string;
  status_callback_method: string;
};
type VoiceNumber = Partial<VoiceBefore> & { voice_application_sid?: string | null; trunk_sid?: string | null };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const verb = (value: unknown) => (value === "GET" ? "GET" : "POST");

/**
 * Points the number's calls at Trifecta (`on`) or puts back what answered them before (EN143). On: the number is read first; one on a
 * Twilio app or trunk is refused (TWILIO_VOICE_ELSEWHERE, its VoiceUrl would be ignored, row 51), else its settings are returned to keep
 * (null when they are already Trifecta's) and Trifecta's addresses go in, with the inbound step's own fallback (EN145). Off: `before`
 * goes back (a blank address only when it was blank).
 */
export async function setNumberVoice(auth: TwilioAuth, numberSid: string, on: boolean, before: VoiceBefore | null = null): Promise<VoiceBefore | null> {
  const path = `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers/${numberSid}.json`;
  if (!on) {
    await twilioCall(auth, "api", path, {
      method: "POST",
      form: {
        VoiceUrl: before?.voice_url ?? "",
        VoiceMethod: verb(before?.voice_method),
        VoiceFallbackUrl: before?.voice_fallback_url ?? "",
        VoiceFallbackMethod: verb(before?.voice_fallback_method),
        StatusCallback: before?.status_callback ?? "",
        StatusCallbackMethod: verb(before?.status_callback_method),
      },
    });
    return null;
  }
  const now = (await readNumber(auth, numberSid)) as VoiceNumber;
  if (now.voice_application_sid || now.trunk_sid) throw new ProviderError("TWILIO_VOICE_ELSEWHERE", 409, false, null);
  const ours = voiceStepUrl("in");
  const kept: VoiceBefore | null =
    text(now.voice_url) === ours
      ? null
      : {
          voice_url: text(now.voice_url),
          voice_method: verb(now.voice_method),
          voice_fallback_url: text(now.voice_fallback_url),
          voice_fallback_method: verb(now.voice_fallback_method),
          status_callback: text(now.status_callback),
          status_callback_method: verb(now.status_callback_method),
        };
  await twilioCall(auth, "api", path, {
    method: "POST",
    form: {
      VoiceUrl: ours,
      VoiceMethod: "POST",
      VoiceFallbackUrl: voiceStepUrl("fallback"),
      VoiceFallbackMethod: "POST",
      StatusCallback: voiceStepUrl("status"),
      StatusCallbackMethod: "POST",
    },
  });
  return kept;
}

/** [A] A voicemail of 120 seconds is well under 2 MB as MP3; anything past 10 MB is not passed on. */
export const VOICEMAIL_MAX_BYTES = 10 * 1024 * 1024;
const VOICEMAIL_TIMEOUT_MS = 20_000; // [A] the whole download, headers and audio

/**
 * A voicemail's audio from the client's own account (rows 55-56: the .mp3 address, HTTP Basic auth; with the Auth Token, Carry to go-live),
 * as a stream of at most VOICEMAIL_MAX_BYTES within VOICEMAIL_TIMEOUT_MS. "processing": Twilio has no media for it yet (404, rows 29, 60).
 */
export async function voicemailAudio(auth: TwilioAuth, recordingSid: string): Promise<ReadableStream<Uint8Array> | "processing"> {
  let response: Response;
  try {
    response = await providerFetch(
      "twilio",
      twilioUrl("api", `/2010-04-01/Accounts/${auth.accountSid}/Recordings/${recordingSid}.mp3`),
      { method: "GET", headers: { authorization: `Basic ${Buffer.from(`${auth.accountSid}:${auth.authToken}`).toString("base64")}` } },
      { mapError: twilioError, timeoutMs: VOICEMAIL_TIMEOUT_MS },
    );
  } catch (error) {
    if (error instanceof ProviderError && error.status === 404) return "processing";
    throw error;
  }
  const length = Number(response.headers.get("content-length") ?? 0);
  if (!response.body || length > VOICEMAIL_MAX_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new ProviderError("TWILIO_VOICEMAIL_TOO_LARGE", response.status, true, null);
  }
  let size = 0;
  return response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > VOICEMAIL_MAX_BYTES) controller.error(new ProviderError("TWILIO_VOICEMAIL_TOO_LARGE", 200, true, null));
        else controller.enqueue(chunk);
      },
    }),
  );
}
