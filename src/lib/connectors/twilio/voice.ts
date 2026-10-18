// Calls on the client's own Twilio numbers (engine Task 83), as task-83-verify.md records Twilio's pages: the TwiML the voice route answers
// with (<Dial> rows 1-18, <Record> 19-33, <Say> 35-39), a number's voice settings (IncomingPhoneNumber rows 50-54, Ruling EN143) and a
// voicemail's or a recorded call's audio (Recording rows 55-60). A call is recorded only on a number whose owner turned recording on
// (Task 93, EN179; task-93-verify.md), after the caller hears the notice; the audio stays in the client's account and Trifecta keeps its RE id.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { appUrl } from "@/lib/app-url";
import { providerFetch } from "@/lib/connectors/http";
import { type TwilioAuth, twilioCall, twilioError, twilioUrl } from "./client";
import { readNumber } from "./numbers";

/** The voice route's steps: the call comes in, the Dial ended, the Record ended, the recording is ready, the call ended, a forward phone
 *  answered (review I1); and the number's fallback when the first one fails (EN145). */
export const VOICE_STEPS = ["in", "after", "recorded", "recording", "status", "leg", "fallback"] as const;
export type VoiceStep = (typeof VOICE_STEPS)[number];
/** The address Twilio calls for a step; the signature is made over exactly this. */
export const voiceStepUrl = (step: VoiceStep) => appUrl(`/api/hooks/twilio/voice/${step}`);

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
export function voiceAnswer(
  n: { forward_to: string[]; ring_seconds: number; voicemail_greeting: string | null; record_calls: boolean; record_notice: string },
  business: string,
  urls: VoiceUrls,
  ring: { browsers: string[]; contactId: number | null } = { browsers: [], contactId: null },
): string {
  const first = n.record_calls ? say(n.record_notice) : "";
  // Task R4b-2 (Twilio's <Client> page): each person who takes calls in the browser rings too, by identity, with the caller's contact for
  // the pop-up; a Dial rings at most ten nouns [A] (the page says up to ten), the forward numbers first
  const browsers = ring.browsers.slice(0, Math.max(0, DIAL_MAX - n.forward_to.length));
  if (n.forward_to.length === 0 && browsers.length === 0) return voicemailTwiml(n.voicemail_greeting ?? defaultGreeting(business), urls, first);
  const contact = ring.contactId === null ? "" : `<Parameter name="contact" value="${ring.contactId}"/>`;
  const numbers =
    n.forward_to.map((e164) => `<Number statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}">${esc(e164)}</Number>`).join("") +
    browsers.map((identity) => `<Client statusCallbackEvent="answered" statusCallback="${esc(urls.leg)}"><Identity>${esc(identity)}</Identity>${contact}</Client>`).join("");
  const record = n.record_calls
    ? ` record="record-from-answer-dual" recordingStatusCallback="${esc(urls.recording)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"`
    : "";
  return twiml(`${first}<Dial timeout="${n.ring_seconds}" action="${esc(urls.after)}"${record}>${numbers}</Dial>`);
}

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
