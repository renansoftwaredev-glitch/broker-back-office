// The Twilio connector (engine Task 27): each client connects its own upgraded Twilio account (FR66, EN28) with its Account SID and Auth
// Token, and pays Twilio directly; Trifecta holds no parent account and meters nothing. No server imports: the Connections card reads this
// file. "Send a text" is the core step (catalog.ts send_sms); this connector is its sender for clients whose sending settings name Twilio.
import type { ConnectorCard } from "@/lib/automation/catalog";
import type { A2pStatus } from "./a2p-checks";

// Twilio's own shapes (task-27-verify.md rows 15-16): an Account SID is AC and 32 hex characters, an Auth Token 32 hex characters.
export const ACCOUNT_SID = /^AC[0-9a-f]{32}$/;
export const AUTH_TOKEN = /^[0-9a-f]{32}$/;

// The card (CONNECTOR_CARDS). Credit-repair clients text through GoHighLevel only (gate 2a), so they never see it; funding accounts do
// (Ruling EN962: they text and call through Twilio too, with gate 2a's content rules; twilioOff in content.ts). Twilio bills
// the client's own account for texts and numbers (PR1: nothing is resold). A client who changes the Auth Token in Twilio must connect
// again: Twilio signs delivery updates with the account's current token (rows 12-13).
export const twilioCard: ConnectorCard = {
  key: "twilio",
  label: "Twilio texting",
  does: "Sends workflow texts from the client's own Twilio account and numbers, and shows when each text is delivered. If you change the Auth Token in Twilio, connect again with the new one.",
  outsideWait: "First: an upgraded Twilio account (trial accounts cannot register for business texting), and the business registered for texting before texts can go out.",
  billedBy: "Texts and numbers are billed by Twilio to your Twilio account.",
  hiddenForPacks: ["credit-repair"],
  afterDisconnect: "Disconnected. We deleted the saved Auth Token and asked Twilio to delete the key and app we made for calls in the browser. Change the Auth Token in your Twilio Console too.",
};

// F2-N fix round 1 (review I1; Rulings EN962, EN968): a funding account's card, which never promises workflow texts (gate 2a refuses them
// there) and names calls: the team's own texts, the queued status updates and appointment reminders.
export const TWILIO_FUNDING_DOES =
  "Sends your team's own texts, status updates and appointment reminders, and makes and takes calls, from the client's own Twilio account and numbers. Shows when each text is delivered. If you change the Auth Token in Twilio, connect again with the new one.";

// A connection Twilio stopped, in words for the card. One neutral message for every "not active" answer (EN111: a wrong or changed
// token, an account suspended or closed, error 20005 whatever its cause); 21608 is the business profile (EN112).
export const INACTIVE_WORDS = "Twilio stopped this account. Fix it in your Twilio Console, then press Check again.";
export const TWILIO_INVALID_WORDS: Readonly<Record<string, string>> = {
  TWILIO_ACCOUNT_INACTIVE: INACTIVE_WORDS,
  TWILIO_NOT_CONNECTED: "Connect Twilio again.",
  TWILIO_21608:
    "Twilio lets this account text only verified numbers until its business profile is approved. Finish it in your Twilio Console, then press Check again.",
};

// What happens to a number when it is added to the client's Messaging Service (EN28 5), said before "Use these numbers".
export const NUMBER_WARNING =
  "Texts to these numbers will come to Trifecta. Whatever they were set up for before (another app, an old GoHighLevel setup) stops getting them.";

// Task F2-O (EN963): each number of the account, on Settings, Phone numbers: in use here, used elsewhere (and where), or free; and what one
// press does: use it (the CRM's own Messaging Service), move it here from a shared service's other app, or move it back.
export type TwilioNumber = {
  provider_ref: string;
  e164: string;
  name: string;
  state: "ours" | "elsewhere" | "free";
  where: string | null;
  action: "use" | "move" | "back" | null;
};
export const NUMBER_STATE_WORDS: Record<TwilioNumber["state"], string> = {
  ours: "in use here",
  elsewhere: "used elsewhere",
  free: "free",
};
export const numberWords = (n: Pick<TwilioNumber, "state" | "where">) => (n.where ? `${NUMBER_STATE_WORDS[n.state]}: ${n.where}` : NUMBER_STATE_WORDS[n.state]);

// F2-O (EN964): a number moved from a shared Messaging Service's other app (GoHighLevel) keeps what it had, to be put back
export const MOVE_WARNING = "Moving a number points its texts and calls here. Move back puts back exactly what it had before.";
// A shared service set to send every text to one address (not deferring to each number's own), or with no address to drop them (Twilio's
// "Drop the message"): said plainly, never changed by the CRM; Move here waits until it defers (fix round 1, review m4, m6)
export const oneAddressWords = (name: string, host: string | null) =>
  (host
    ? `${name} sends every text it gets to ${host}, so texts to numbers you move here would go there too.`
    : `${name} drops every text it gets, so texts to numbers you move here would be lost.`) +
  ` To get them here, open Messaging, then Services, then ${name}, then Integration in your Twilio Console, and under Incoming Messages ` +
  `choose "Defer to sender's webhook". Numbers without their own messaging address then stop getting texts there, so check those first. ` +
  `Move here is off until then.`;
// Fix round 2 (re-review N2): the question before Clear on a stored move whose number left this account: what it forgets, and where the
// number's texts went before, since it may still point here in another account
export const forgetWords = (e164: string, was: string | null) =>
  `Forget what ${e164} had before?${was ? ` Its texts went to ${was}.` : ""} If it is still in another Twilio account, connect that account here ` +
  `and press Move back instead.`;
// A service's A2P campaign, as Twilio reads it, in the list of services
export const CAMPAIGN_WORDS: Record<A2pStatus, string> = {
  approved: "A2P approved",
  submitted: "A2P in review",
  rejected: "A2P rejected",
  suspended: "A2P suspended",
  not_started: "no A2P campaign",
};

// ---- calls on the client's numbers (engine Task 83)

// Twilio bills the client's own account for every call leg and for voicemail and recording storage (task-83-verify.md rows 69-72).
export const CALLS_BILLED = "Calls and voicemail are billed by Twilio to your Twilio account.";
// Task 93 (EN179): what the missed-call workflow does, in the words of the card (the template's own text)
export const textBackLine = (business: string) =>
  `We text callers you miss: "Sorry we missed your call at ${business || "your business"}. How can we help?" (with how to stop texts), at most once every 20 minutes, while the "Answer a missed call" workflow is on.`;
// Said before the first switch-on (the number's earlier call setup is kept and put back when calls are switched off, EN143).
export const CALLS_WARNING = "Calls to this number will come to Trifecta. Whatever answered them before stops.";
// EN143: Twilio ignores a number's voice address while an app or a trunk answers it (verify row 51).
export const VOICE_ELSEWHERE_WORDS = "This number's calls are set up elsewhere in Twilio (an app or a trunk). Clear that in Twilio first.";
export const FORWARD_MAX = 3; // [A] numbers that ring at once (Twilio allows 10, verify row 2)

/** A number's call settings as members read them (phone_numbers). */
export type NumberCalls = {
  id: number;
  e164: string;
  voice_on: boolean;
  forward_to: string[];
  ring_seconds: number;
  voicemail_greeting: string | null;
  record_calls: boolean;
  record_notice: string;
  transcribe_calls: boolean; // Task R4b-3 fix round 1 (EN325): recorded calls and voicemails written out
};

/** The settings in one sentence, for staff (no promise that the caller's number shows on the forward phone, EN145). */
export function callsSentence(n: NumberCalls): string {
  if (!n.voice_on) return `Calls to ${n.e164}: not taken here.`;
  const greeting = n.voicemail_greeting ? "your own greeting" : "the usual greeting";
  const written = n.transcribe_calls ? (n.record_calls && n.forward_to.length > 0 ? " Recorded calls and voicemails are written out." : " Voicemails are written out.") : "";
  if (n.forward_to.length === 0) return `Calls to ${n.e164}: taken here, straight to voicemail with ${greeting}.${written}`;
  const recorded = n.record_calls ? ` Calls are recorded; callers hear "${n.record_notice}" first.` : "";
  return `Calls to ${n.e164}: taken here, ringing ${n.forward_to.join(", ")} for ${n.ring_seconds} seconds, then voicemail with ${greeting}.${recorded}${written}`;
}
