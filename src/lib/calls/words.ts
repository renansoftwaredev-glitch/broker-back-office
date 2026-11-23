// Calls out by ring-my-phone (Task R4b-1): the rules and words the Call button, the thread, Settings > My calls and the actions share. Pure,
// with no server imports. call_outcome_set (supabase/migrations/20261017212339_calls_outbound.sql) holds the same outcome rules.
import { jobOffCode } from "@/lib/ai/activity-words";
import { callFieldLines } from "@/lib/calls/after-call";
import type { CallReady } from "@/lib/calls/ready";
import { normalizePhone } from "@/lib/contacts/phone";
import { DEMO_WORDS } from "@/lib/demo/words";

/** The outcome buttons, in order [A]; a person picks only these six (call_outcome_set). The call's check (calls_outcome_choice) also takes
 *  the receptionist's own (RECEPTIONIST_OUTCOMES, Task RXa-1). Task R6a-6: Do not call writes a phone block (the number is never called
 *  again from this business), so the button asks first. */
export const OUTCOMES = [
  { key: "connected", words: "Connected" },
  { key: "left_voicemail", words: "Left voicemail" },
  { key: "no_answer", words: "No answer" },
  { key: "wrong_number", words: "Wrong number" },
  { key: "booked", words: "Booked" },
  { key: "do_not_call", words: "Do not call" },
] as const;
export const DO_NOT_CALL_WORDS = {
  ask: "Never call this number again from this business? This cannot be undone.",
  yes: "Yes, do not call",
} as const;

/** Task R6a-6 (spec "Evidence tiers"; lawyer packet item 6): what to say on a test call. True for the trades: it never poses as a
 *  customer, and it asks a genuine question with no offer. */
export const testCallScript = (s: { first: string; company: string; trade: string; city: string }): string =>
  `Hi, this is ${s.first} from ${s.company}. I'm checking how quickly local ${s.trade} businesses answer. Do you take new customers in ${s.city}?`;
export type Outcome = (typeof OUTCOMES)[number]["key"];
export const OUTCOME_KEYS = OUTCOMES.map((o) => o.key) as [Outcome, ...Outcome[]];

/** [A] An outcome can be changed this long after it was first chosen. */
export const OUTCOME_MINUTES = 15;
/** [A] A first outcome can be chosen this long after the call ended (fix round 1, M-3; call_outcome_set holds the same). */
export const OUTCOME_HOURS = 24;

type OutcomeCall = { direction: string; answered: boolean | null; status: string | null; duration_seconds: number | null; created_at: string; outcome_at: string | null };
/** Whether a call has ended: a call out ended, never connected, or a demo; a call in answered, with its length (its end came). */
export const callFinished = (call: Omit<OutcomeCall, "created_at" | "outcome_at">): boolean =>
  call.direction === "out" ? call.status === "ended" || call.status === "not_connected" || call.status === "demo" : call.answered === true && call.duration_seconds !== null;

/** Whether a call gets outcome buttons (a line once locked): a finished call made, or one in that was answered (a missed call has none),
 *  with an outcome already chosen or within a day of its end (its start plus its length). */
export function outcomeOffered(call: OutcomeCall, now: Date): boolean {
  if (!callFinished(call)) return false;
  const ended = Date.parse(call.created_at) + (call.duration_seconds ?? 0) * 1000;
  return call.outcome_at !== null || now.getTime() - ended <= OUTCOME_HOURS * 3_600_000;
}

/** Whether the outcome first chosen at `firstAt` can no longer change. */
export const outcomeLocked = (firstAt: string | null, now: Date): boolean => firstAt !== null && now.getTime() - Date.parse(firstAt) > OUTCOME_MINUTES * 60_000;

/** A cell Trifecta can ring: a valid US or Canada number calls go to (EN350: never one the list refuses; R4b-4 fix round 2, I-2), as
 *  E.164; null otherwise. */
export function cellE164(raw: string): string | null {
  const e164 = normalizePhone(raw.trim());
  return e164 && callableE164(e164) ? e164 : null;
}

/** Task R4b-4 fix round 1, I-1 (Ruling EN350): calls go to US and Canada geographic numbers only. The NANP area codes that are not: premium
 *  (900; 976 as an area code too), the N11 service codes, the NANP's Caribbean and Atlantic member countries (not the US territories:
 *  EN353), and the non-geographic personal and carrier codes. Checked 2026-10-19 (nationalnanpa.com could not be
 *  reached from this machine; Wikipedia's "Area codes in the Caribbean" and the NANP member list were read). call_start holds the same list
 *  (private.call_destination_refused; dial.test.ts checks the two match). */
export const REFUSED_AREA_CODES = [
  "900", "976",
  "211", "311", "411", "511", "611", "711", "811", "911",
  // Bahamas, Barbados, Anguilla, Antigua, British Virgin Islands, Cayman, Bermuda, Grenada, Turks and Caicos, Jamaica (658), Montserrat,
  // Sint Maarten, St Lucia, Dominica, St Vincent, Dominican Republic (809, 829, 849), Trinidad and Tobago, St Kitts and Nevis, Jamaica (876)
  "242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721", "758", "767", "784", "809", "829", "849", "868", "869", "876",
  // (Ruling EN353: the US territories are US customers and are called: Puerto Rico 787 and 939, the US Virgin Islands 340, Guam 671, the
  // Northern Mariana Islands 670, American Samoa 684)
  // non-geographic: personal communications (5XX) and 700
  "500", "533", "544", "566", "577", "588", "700",
] as const;
/** The premium exchange inside ordinary area codes ((213) 976-xxxx). */
export const REFUSED_EXCHANGES = ["976"] as const;

/** Task C174 fix round 1 (review I-1): the ITU's global codes, which are not countries, refused whatever the client's switch says (List of
 *  Recommendation ITU-T E.164 assigned country codes, position on 15 December 2016, annex to ITU Operational Bulletin No. 1114; 878, 888
 *  and 991 are unassigned now). private.call_refused holds the same list (dial.test.ts checks the two match). */
export const REFUSED_GLOBAL_CODES = [
  // global and premium services: international freephone, shared cost, personal telecommunications, premium rate, public correspondence trial
  "800", "808", "878", "979", "991",
  // satellite and networks: Inmarsat, global mobile satellite, international networks (two), disaster relief
  "870", "881", "882", "883", "888",
] as const;
/** A number outside the +1 area as E.164 (private.call_refused holds the same pattern). */
export const ABROAD_E164 = /^\+[2-9][0-9]{6,14}$/;

/** Whether a number is one calls may go to: a US or Canada geographic number (EN350). Task C174 (C169, Ruling EN361): with the client's
 *  "Allow calls to other countries" on (`abroad`), a number outside the +1 area too, never one of the global codes; every +1 number keeps
 *  the list above, on or off (the Caribbean and Pacific codes are the one-ring and toll-fraud numbers, and look like domestic ones).
 *  private.call_refused is the same rule. */
export const callableE164 = (e164: string, abroad = false): boolean =>
  (abroad && ABROAD_E164.test(e164) && !(REFUSED_GLOBAL_CODES as readonly string[]).includes(e164.slice(1, 4))) ||
  (/^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/.test(e164) &&
    !(REFUSED_AREA_CODES as readonly string[]).includes(e164.slice(2, 5)) &&
    !(REFUSED_EXCHANGES as readonly string[]).includes(e164.slice(5, 8)));

/** Task C174 (C169): Settings, Phone numbers, "Allow calls to other countries" (owners only), and why a forward number is refused. */
export const ABROAD_WORDS = {
  label: "Allow calls to other countries",
  isOn: "On: contacts and forward numbers in other countries can be called too.",
  isOff: "Off: calls and forwarding go to US and Canada numbers only.",
  help: "These calls are paid by this business's own Twilio account, and Twilio's Geo Permissions must also allow each country. Premium and service numbers in the US and Canada, and international premium-rate, satellite and network numbers, are never called. Premium numbers inside other countries are not blocked here. Some +1 numbers outside the US and Canada stay blocked, because they are often used for call fraud.",
  ownerOnly: "Only an owner can change this.",
  turnedOn: "Saved. Calls to other countries are allowed.",
  turnedOff: "Saved. Calls go to US and Canada numbers only.",
  outside: "Calls go to US and Canada numbers only. An owner can allow calls to other countries on this page.",
  never: "Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called.",
} as const;
/** Why a forward number is not rung, or not saved, in words; null when calls go to it. */
export const forwardRefusal = (e164: string, abroad: boolean): string | null =>
  callableE164(e164, abroad) ? null : callableE164(e164, true) ? ABROAD_WORDS.outside : ABROAD_WORDS.never;

/** Task R4b-4: a number typed in the top bar's dialer, as E.164: a US or Canada number written any common way ((484) 555-0123, 484.555.0123,
 *  +1 484 555 0123); null for letters (no vanity words), another country, an impossible area code or exchange, or a refused one (EN350).
 *  Task C174 (C169): with the client's "Allow calls to other countries" on (`abroad`), a number typed with + and a code other than 1
 *  (+44 20 7946 0958) is taken too, by the rule call_start uses (callableE164). */
export function dialE164(raw: string, abroad = false): string | null {
  const typed = raw.trim();
  if (!/^\+?[0-9 ().-]+$/.test(typed)) return null;
  const digits = typed.replace(/\D/g, "");
  if (abroad && typed.startsWith("+") && !digits.startsWith("1")) return callableE164(`+${digits}`, true) ? `+${digits}` : null;
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (typed.startsWith("+") && digits.length !== 11) return null; // a + is +1 here
  return callableE164(`+1${ten}`) ? `+1${ten}` : null;
}

/** (484) 555-0123 for a US or Canada number, else as stored (no phone library in the dialer). */
export const spokenNumber = (e164: string) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

/** Task R4b-4 (EN344): what stops this person calling on this client, in the same words on every Call button and in the dialer, with
 *  where to fix it (a Settings page's slug); null when nothing is missing. Staff get no link for the number: an owner connects it. */
export function missingWords(ready: CallReady, admin: boolean): { words: string; link: { slug: string; text: string } | null } | null {
  if (ready.missing === "pack") return { words: MY_CALLS_WORDS.notSetUp, link: null }; // credit repair (fix round 1, m4; EN962)
  if (ready.missing === "cell") return { words: MY_CALLS_WORDS.needCell, link: { slug: "my-calls", text: "Add your cell in Settings, My calls" } };
  if (ready.missing !== "number") return null;
  return admin
    ? { words: MY_CALLS_WORDS.needNumber, link: { slug: "phone-numbers", text: "Connect a phone number in Settings, Phone numbers" } }
    : { words: MY_CALLS_WORDS.needNumberStaff, link: null };
}

/** Task R4b-4 (EN345): the number a call goes from: the one given to the person calling (F2-O, EN963), else the one the contact last
 *  texted with, else the client's default, else the first. */
export function pickNumber<T extends { e164: string; is_default: boolean; member_user_id?: string | null }>(numbers: T[], last: string | null | undefined, me?: string): T | null {
  return (me ? numbers.find((n) => n.member_user_id === me) : undefined) ?? numbers.find((n) => n.e164 === last) ?? numbers.find((n) => n.is_default) ?? numbers[0] ?? null;
}

/** Task DS-3 (demo spec §8): a typed demo chat's call reads as one, never as a customer's. Provider demo and in: a demo agency's outgoing
 *  demo call is provider demo too, but out ("Demo call: not called"). */
export const TYPED_DEMO = "Typed demo";
export const typedDemo = (call: { provider?: string | null; direction: string }) => call.provider === "demo" && call.direction === "in";

/** Who made a call, in words: "Outgoing call by you", "… by sam@example.com", "Incoming call", or "Typed demo" (DS-3). */
export function placedWords(call: { direction: string; placedBy: string | null; provider?: string | null }, userId: string, emails: ReadonlyMap<string, string>): string {
  if (typedDemo(call)) return TYPED_DEMO;
  if (call.direction !== "out") return "Incoming call";
  if (!call.placedBy) return "Outgoing call";
  return `Outgoing call by ${call.placedBy === userId ? "you" : (emails.get(call.placedBy) ?? "someone no longer on this client")}`;
}

/** Where a call stands, after who made it: "answered", "not answered", "in progress"; a call out also "starting" (ringing the cell of the
 *  person who made it), "connecting", "not connected" (that cell never answered, or the provider refused it) and "demo: not called". */
export function callStateWords(call: { direction: string; answered: boolean | null; status: string | null }): string {
  if (call.direction === "out") {
    if (call.status === "demo") return "demo: not called"; // mid-line (review N-2)
    if (call.status === "not_connected") return "not connected";
    if (call.status === "ringing_agent") return "starting";
    if (call.status === "connecting" && call.answered !== true) return "connecting";
  }
  return call.answered === true ? "answered" : call.answered === false ? "not answered" : "in progress";
}

/** How a person takes calls (Settings > My calls; R4b-2 lifts EN309: all three are offered). */
export const CALL_MODES = [
  {
    key: "browser",
    label: "Browser",
    how: "Calls in this browser. Call rings the contact from here, and calls to the business ring here while this business is open in the app. You talk through your computer's microphone.",
  },
  { key: "phone", label: "My phone", how: "When you press Call, we ring your cell first. Answer and press 1, and we connect you to the contact from the business number." },
  { key: "both", label: "Both", how: "Each Call asks: this browser or your phone. Calls to the business ring here while this business is open in the app." },
] as const;
export type CallMode = (typeof CALL_MODES)[number]["key"];
export const takesBrowserCalls = (mode: string | null | undefined) => mode === "browser" || mode === "both";

/** Settings > My calls, and what the Call button says when something is missing. */
export const MY_CALLS_WORDS = {
  intro: "How you take calls. These settings are yours: they apply on every client you work on.",
  how: "When you press Call, we ring your cell first. Answer and press 1, and we connect you to the contact from the business number.",
  cellHint: "A US or Canada mobile number. The contact sees the business number, never this one.",
  cellInvalid: "Enter a US or Canada number, like (312) 555-0123.",
  dialInvalidAbroad: "Enter a US or Canada number, like (312) 555-0123, or another country's with + and its code, like +44 20 7946 0958.", // C169
  saved: "Saved. Call buttons ring this cell first.",
  savedBrowser: "Saved. Calls ring in this browser while this business is open in the app.",
  cleared: "Saved. Add a cell to make calls.",
  // Task R4b-4: the same words on every Call button and in the dialer (missingWords)
  needCell: "To call by your phone, we ring your cell first.",
  needNumber: "Calls need a phone number on this business.",
  needNumberStaff: "Calls need a phone number on this business. Ask an owner to connect a phone number.",
  notSetUp: "Calls are not set up for this business.", // a credit-repair client: its texts go through GoHighLevel only (EN962)
  ringing: "Calling your phone. Answer it and press 1, and we connect you.",
  demo: "Demo: not called.",
  notConnected: "Texting and calling is not connected for this business. An owner or admin can connect it in Settings, Connections.",
  failed: "The call could not start. Try again in a minute.",
  unsure: "We could not confirm the call started. If your phone does not ring in a minute, try again.",
  // Task R4b-2: calls in this browser
  browserOff: "Calls in this browser are off for you. Choose Browser or Both in Settings, My calls.",
  notFound: "This business was not found. Open it again.",
  demoBrowser: "Demo: calls in this browser are not made.",
  browserFailed: "Calls in this browser could not start. Try again in a minute.",
  micBlocked: "Your browser blocked the microphone. Click the icon beside the address, allow Microphone, then try again.",
  micMissing: "No microphone was found. Plug one in and try again, or call from your phone.",
  micReady: "Microphone ready. Calls can ring in this browser.",
  leaveEnds: "Leaving this business's pages ends the call.", // the Device lives in the client's layout (fix round 1, M-2)
  declined: "Call declined here. Anyone else it rings can still answer.", // Decline ignores the call (Ruling EN315)
  howAsk: "Call how?",
} as const;

const when = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
// the gate's time as Postgres writes it ("2026-10-19 05:00:00+00") read as an instant
const instant = (text: string): string => text.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");

const WHY = { before: "before calling hours", after: "after calling hours", sunday: "on a Sunday morning" } as const;
export type QuietWhy = keyof typeof WHY;

/** The question before a call on a closed day (Ruling EN312) or in the contact's quiet hours (EN313): their own time and why when their
 *  zone is known, else that it is not (fix round 2, M-6). */
export function askWords(a: { business: string; first: string | null; closed: boolean; quiet: boolean; local: string | null; why: QuietWhy | null }): string {
  const who = a.first?.trim() || "this contact";
  const hours = a.local && a.why ? `it's ${a.local} for ${who}, ${WHY[a.why]}` : `we don't know ${who}'s time zone`;
  if (a.closed && a.quiet) return `${a.business} is closed today, and ${hours}. Call anyway?`;
  if (a.closed) return `${a.business} is closed today. Call anyway?`;
  return `${hours.charAt(0).toUpperCase()}${hours.slice(1)}. Call anyway?`;
}

/** Why the voice gate does not let a call start now (call_start's refused reason), in words. */
export function callRefusal(reason: string, until: string | undefined, timeZone: string): string {
  if (reason === "DND") return "Do not disturb is on for calls to this contact.";
  if (reason === "OPTED_OUT") return "This contact asked not to be called.";
  if (reason === "COUNSEL_HOLD") return "Messages and calls for this business are paused by the owner.";
  if (reason === "DEMO_CLIENT") return DEMO_WORDS.refused; // Task DS-9 (C541)
  if (reason === "CLOSED_DAY" && until) return `Today is a closed day for this business. Calls can start again ${when(instant(until), timeZone)}.`;
  return "This call cannot start right now. Try again in a few minutes.";
}

// ---------------------------------------------------------------- Task R4b-3: a call's transcript and summary

export const SUMMARY_LABELS = ["Wanted", "Agreed", "Next step"] as const;
// who said each transcript line: Twilio's (Contact, Team) and the receptionist's own (Caller, Receptionist; DS-3, EN812 M4)
export const SPEAKER = /^(Contact|Team|Caller|Receptionist): /;
/** EN812 M4: a transcript's notes are a call's (not a voicemail's) when the call was recorded or the receptionist wrote them. */
export const notesNoun = (recorded: boolean, origin: string | null | undefined): "call" | "voicemail" => (recorded || origin === "receptionist" ? "call" : "voicemail");
export const summaryLines = (summary: string | null): string[] | null => (summary === null ? null : summary.split("\n"));
const TRANSCRIPT_SLOW_MINUTES = 30; // [A] Twilio's batch transcription takes minutes; past this it is "still being written"
// EN327: the engine tick's sweep fetches a transcript whose callback never came until 24 h [A] after the request; only then it did not arrive
export const TRANSCRIPT_SWEEP_HOURS = 24;
// the summary is written right after the transcript; the sweep writes a lost one again until an hour [A] after the text was stored
export const SUMMARY_SWEEP_MINUTES = 60;
// review I-3 and re-review R-2: how often the notes look again while something is still coming: every 20 s [A] while it should come soon
// (the first 30 minutes of a transcript, the first 10 of a summary), then every 5 minutes [A]
export const REFRESH_MS = { early: 20_000, late: 300_000 } as const;
const SUMMARY_SOON_MINUTES = 10;

const SKIP_WORDS: Record<string, string> = {
  AI_PACK_EXCLUDED: "No AI summary: AI is off for funding and credit clients.",
  AI_HEALTHCARE_EXCLUDED: "No AI summary: AI is off for healthcare clients.",
  AI_ADDON_NEEDED: "No AI summary: this client's plan has no AI.",
  AI_OFF: "No AI summary: AI is off for this client.", // AIO-1 B3
  // AIO-1 fix round 1, item 12
  [jobOffCode("call_summary")]: 'No AI summary: the AI job "Call summaries" is off for this client. An owner or admin can turn it back on in Settings, AI.',
  AI_CAP_REACHED: "No AI summary: this month's AI spending cap is reached.",
  AI_REPLIES_USED_UP: "No AI summary: this month's written replies are used up.",
  AI_NOT_CONFIGURED: "No AI summary: AI is not set up yet.",
  NO_SPEECH: "Nobody spoke on this recording.",
};
const NOT_WRITTEN = "No AI summary: it could not be written for this call.";

// AIO-1 B11: the after-call fields (intent, urgency, follow_up), when the row has them
export type TranscriptRow = { status: string; body: string | null; summary: string | null; summary_skip: string | null; failure: string | null; created_at: string; updated_at: string } & Partial<Record<"intent" | "urgency" | "follow_up", unknown>>;
export type TranscriptView =
  | { kind: "pending" | "failed"; words: string; late?: boolean }
  | { kind: "done"; body: string; summary: string[] | null; fields?: { label: string; value: string }[]; why: string | null; writing: boolean; late?: boolean };

/** What the thread and the timeline show under a call with a recording or voicemail: "Writing out …" until Twilio's callback, a failure in
 *  words, or the text with its summary (or why there is none, or that it is being written). */
export function transcriptView(row: TranscriptRow, now: Date, noun: "call" | "voicemail"): TranscriptView {
  const minutes = (iso: string) => (now.getTime() - Date.parse(iso)) / 60_000;
  // review M-9: a failure says what to do instead
  const listen = noun === "call" ? "Play the recording to hear the call." : "Play the voicemail to hear it.";
  if (row.status === "requested") {
    const age = minutes(row.created_at);
    if (age > TRANSCRIPT_SWEEP_HOURS * 60) return { kind: "failed", words: `The transcript did not arrive. ${listen}` };
    const late = age > TRANSCRIPT_SLOW_MINUTES;
    return { kind: "pending", words: late ? "The transcript is still being written." : `Writing out the ${noun}. This takes a minute or two.`, late };
  }
  if (row.status !== "done" || row.body === null) {
    return { kind: "failed", words: row.failure === "TOO_SHORT" ? "The recording is too short to write out." : `The transcript could not be made. ${listen}` };
  }
  const summary = summaryLines(row.summary);
  const writing = !summary && !row.summary_skip && minutes(row.updated_at) <= SUMMARY_SWEEP_MINUTES;
  const why = summary || writing ? null : (SKIP_WORDS[row.summary_skip ?? ""] ?? NOT_WRITTEN);
  const fields = summary ? callFieldLines(row) : []; // AIO-1 B11: Reason, Urgency, Follow-up, beside the summary
  return { kind: "done", body: row.body, summary, fields, why, writing, ...(writing && { late: minutes(row.updated_at) > SUMMARY_SOON_MINUTES }) };
}

/** Whether nothing more can arrive for these notes (review I-3): no refresh is needed. */
export const settled = (view: TranscriptView): boolean => view.kind === "failed" || (view.kind === "done" && !view.writing);

// One timer per page (re-review R-2): every unsettled card registers what it wants, the shortest wins, and the page refreshes once per
// period however many cards wait (each card's refresh is the same router.refresh()). Nothing while the tab is hidden; one look when it is
// shown again. The last card to stop clears the timer and the listener.
const waiting = new Map<symbol, { refresh: () => void; ms: number }>();
let timer: ReturnType<typeof setInterval> | null = null;
let period = 0;
const hidden = () => typeof document !== "undefined" && document.hidden;
const look = () => {
  if (!hidden()) waiting.values().next().value?.refresh();
};
const onVisible = () => {
  if (!hidden()) look();
};
function retime() {
  const ms = Math.min(...[...waiting.values()].map((w) => w.ms));
  if (waiting.size === 0) {
    if (timer) clearInterval(timer);
    timer = null;
    period = 0;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    return;
  }
  if (ms === period && timer) return;
  if (timer) clearInterval(timer);
  else if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  period = ms;
  timer = setInterval(look, ms);
}

/** Registers one unsettled card: the page refreshes every 20 s, or 5 minutes once `late`, until the returned stop is called. */
export function refreshWhile(refresh: () => void, late = false): () => void {
  const key = Symbol("call notes");
  waiting.set(key, { refresh, ms: late ? REFRESH_MS.late : REFRESH_MS.early });
  retime();
  return () => {
    waiting.delete(key);
    retime();
  };
}
