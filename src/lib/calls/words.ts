// Calls out by ring-my-phone (Task R4b-1): the rules and words the Call button, the thread, Settings > My calls and the actions share. Pure,
// with no server imports. call_outcome_set (supabase/migrations/20261017212339_calls_outbound.sql) holds the same outcome rules.
import { normalizePhone } from "@/lib/contacts/phone";

/** The outcome buttons, in order [A]; the database accepts these five only (calls_outcome_choice). */
export const OUTCOMES = [
  { key: "connected", words: "Connected" },
  { key: "left_voicemail", words: "Left voicemail" },
  { key: "no_answer", words: "No answer" },
  { key: "wrong_number", words: "Wrong number" },
  { key: "booked", words: "Booked" },
] as const;
export type Outcome = (typeof OUTCOMES)[number]["key"];
export const OUTCOME_KEYS = OUTCOMES.map((o) => o.key) as [Outcome, ...Outcome[]];

/** [A] An outcome can be changed this long after it was first chosen. */
export const OUTCOME_MINUTES = 15;

/** Whether a call gets outcome buttons: one made, or one in that was answered (a missed call has none). */
export const outcomeOffered = (call: { direction: string; answered: boolean | null }): boolean => call.direction === "out" || call.answered === true;

/** Whether the outcome first chosen at `firstAt` can no longer change. */
export const outcomeLocked = (firstAt: string | null, now: Date): boolean => firstAt !== null && now.getTime() - Date.parse(firstAt) > OUTCOME_MINUTES * 60_000;

/** A cell Trifecta can ring: a valid US or Canada number, as E.164; null otherwise. */
export function cellE164(raw: string): string | null {
  const e164 = normalizePhone(raw.trim());
  return e164 && /^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/.test(e164) ? e164 : null;
}

/** Who made a call, in words: "Outgoing call by you", "… by sam@example.com", or "Incoming call". */
export function placedWords(call: { direction: string; placedBy: string | null }, userId: string, emails: ReadonlyMap<string, string>): string {
  if (call.direction !== "out") return "Incoming call";
  if (!call.placedBy) return "Outgoing call";
  return `Outgoing call by ${call.placedBy === userId ? "you" : (emails.get(call.placedBy) ?? "someone no longer on this client")}`;
}

/** Where a call stands, after who made it: "answered", "not answered", "in progress"; a call out also "starting" (ringing the cell of the
 *  person who made it), "connecting", "not connected" (that cell never answered, or the provider refused it) and "Demo: not called". */
export function callStateWords(call: { direction: string; answered: boolean | null; status: string | null }): string {
  if (call.direction === "out") {
    if (call.status === "demo") return "Demo: not called";
    if (call.status === "not_connected") return "not connected";
    if (call.status === "ringing_agent") return "starting";
    if (call.status === "connecting" && call.answered !== true) return "connecting";
  }
  return call.answered === true ? "answered" : call.answered === false ? "not answered" : "in progress";
}

/** Settings > My calls, and what the Call button says when something is missing (Ruling EN309: My phone only, until the browser works). */
export const MY_CALLS_WORDS = {
  intro: "How you take calls. These settings are yours: they apply on every client you work on.",
  how: "When you press Call, we ring your cell first. Answer, and we connect you to the contact from the business number.",
  mode: "My phone",
  cellHint: "A US or Canada mobile number. The contact sees the business number, never this one.",
  cellInvalid: "Enter a US or Canada number, like (312) 555-0123.",
  saved: "Saved. Call buttons ring this cell first.",
  cleared: "Saved. Add a cell to make calls.",
  needCell: "To call, add your cell in My calls.",
  needNumber: "To call, connect a texting and calling number in Connections.",
  needNumberStaff: "Calls need a texting and calling number. An owner or admin can connect one in Connections.",
  ringing: "Calling your phone. Answer it, and we connect you.",
  demo: "Demo: not called.",
  notConnected: "Texting and calling is not connected for this business. An owner or admin can connect it in Settings, Connections.",
  failed: "The call could not start. Try again in a minute.",
  unsure: "We could not confirm the call started. If your phone does not ring in a minute, try again.",
} as const;

const when = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
// the gate's time as Postgres writes it ("2026-10-19 05:00:00+00") read as an instant
const instant = (text: string): string => text.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");

/** Why the voice gate does not let a call start now (call_start's refused reason), in words. */
export function callRefusal(reason: string, until: string | undefined, timeZone: string): string {
  if (reason === "DND") return "Do not disturb is on for calls to this contact.";
  if (reason === "OPTED_OUT") return "This contact asked not to be called.";
  if (reason === "COUNSEL_HOLD") return "Messages and calls for this business are paused by the owner.";
  if (reason === "CLOSED_DAY" && until) return `Today is a closed day for this business. Calls can start again ${when(instant(until), timeZone)}.`;
  return "This call cannot start right now. Try again in a few minutes.";
}
