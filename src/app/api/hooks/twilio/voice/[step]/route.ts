import { createHash } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { keyMatches } from "@/lib/automation/webhooks";
import { identityOf, voiceIdentity } from "@/lib/calls/token";
import { later, requestTranscript } from "@/lib/calls/transcripts";
import { contactFor } from "@/lib/connectors/sms-inbound";
import { twilioCredentials } from "@/lib/connectors/twilio/client";
import { twilioSignatureMatches } from "@/lib/connectors/twilio/signature";
import {
  browserAppUrls,
  callerOf,
  callerVerified,
  defaultGreeting,
  FALLBACK_WORDS,
  HANG_UP,
  keyUrl,
  memberAfterUrl,
  memberRingTwiml,
  NOT_TAKING_CALLS,
  outStatusUrl,
  receptionistAnswer,
  receptionistFallback,
  receptionistStream,
  relayUrl,
  sayOnly,
  screenedAfterUrl,
  screenTwiml,
  screenUrl,
  twiml,
  VOICE_STEPS,
  type VoiceStep,
  voiceAnswer,
  voicemailTwiml,
  voiceStepUrl,
  voiceUrls,
} from "@/lib/connectors/twilio/voice";
import { type ClosedDay, type HoursRange, hoursState } from "@/lib/conversations/hours";
import type { Json } from "@/lib/database.types";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { templateFlags, WRAP_MS } from "@/lib/receptionist/brain";
import { LINES } from "@/lib/receptionist/lines";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// A call to one of a client's numbers (engine Task 83): POST /api/hooks/twilio/voice/<step>, form-encoded, from the client's own Twilio
// account (saveNumberCalls points the number here). The called number (To) names the client. Task 92 (no oracle; Ruling EN236): a number
// Trifecta does not manage (or, for a new call, one with calls switched off), a call no step recorded, a client with no Twilio account or
// no saved token, a client in Deleted (EN100), and a form whose AccountSid is not the client's account all get one plain answer, whatever
// the request holds: "not taking calls" for a new call, an empty TwiML for any other step, nothing written or counted. Phone numbers are
// public, so any other answer would tell outsiders which numbers belong to Trifecta's clients; and (fix round 3, re-review R1-I1) each of
// them is answered after the one lookup below, which reads the client's AccountSid with the number, so the time taken tells nothing
// either. Only a request naming the client's own
// AccountSid whose X-Twilio-Signature is not the HMAC of this address and every field under that client's own Auth Token is refused 403,
// with nothing written (task-83-verify.md row 61). Then:
//   in        the caller's contact is found or made (source "Phone call"; a withheld number makes none), the call row, and the answer:
//             the forward numbers ring, or the voicemail at once (Task C174, C169: only those the call rule allows now, public.ring_to;
//             one saved before the rule, or one the client's switch no longer allows, stays stored and is not rung)
//   after     the Dial ended: completed is answered (a forward phone's own voicemail too, row 10); else unanswered and the voicemail
//   recorded  the Record ended: hang up (its request has no recording id, row 25)
//   recording the recording's callback: its RE id and length (EN142); then (Task R4b-3) the client's own Twilio is asked to write it out
//             (requestTranscript, once per call; its text comes back on /api/hooks/twilio/transcript)
//   status    the end of the call, the only callback Twilio always sends: its length; never answered means missed (EN144)
//   leg       a forward phone answered (<Number statusCallbackEvent="answered">): the call is answered, whatever comes after (review I1)
//   fallback  the number's fallback when `in` fails (EN145): a plain apology, nothing read or written
// The recording callback has no To (verify row 27) and a leg's To is the forward phone, so those two find the client by the call instead:
// the one Twilio call row with that CallSid (recording) or ParentCallSid (leg), which `in` made (review C1); the same AccountSid and
// signature checks follow. Callbacks come in any order and some never come (EN144): call_record builds one row by CallSid from whichever
// arrives. Every answer is TwiML well inside Twilio's 15 seconds (row 62). A failure that every try repeats (C81: SQLSTATE class 22 or 23)
// answers 200 with the fallback's own words (what a 500 makes Twilio fetch); any other answers 500.
// Task R4b-1: a call out (ring-my-phone) ends at status?call=<our id>&k=<its key>, as startCall gave Twilio (its To is the person's cell,
// no number of ours): the call row by our id, holding the hash of that key, names the client, and the same AccountSid and signature checks
// follow (over that address). Its end goes through call_record like any call's (length, never answered means not answered), with `ended`,
// which closes a call out (connecting -> ended, still ringing the person's cell -> not connected); a call out is never a missed call.
// Task R4b-2, calls in the browser: `in` also rings the browser of each person who takes calls there (call_browser_members), each with the
// caller's contact for the pop-up; a browser's `leg` names who answered (answered_by, from its client address on that client); and a call
// the browser made ends at status?way=browser (the client's TwiML App's StatusCallback), found by its CallSid among that client's browser
// calls (call_connect set it), signed over that address, and closed through call_record as a call out's end.
// Outside the proxy's session check (src/proxy.ts): the signature guards it. Logs hold codes and ids only: never a number, a recording
// address or a token.
// Task R4b-3 fix round 1 (review M-4): the recording step asks Twilio to write the recording out after its answer (after() counts inside
// this), up to four requests of 5 s on an account's first transcript, so 60 s, not 20
// Task RXa-3a (spec rx-receptionist-spec.md revision 2.2, §6, §7.5 rule 9, §9.1, §9.2, §9.6, §14): the receptionist's HTTP side, with the
// same lookup, AccountSid and signature checks on every new step (a step's address with its query is the one signed):
//   in        also stores caller_verified (exactly TN-Validation-Passed-A, NI2) and reads the caller as null when withheld, Twilio's keypad
//             digits included (C292). With the number's receptionist on, a read-only check runs session begin's own refusals (C291): a
//             blocked number hears "not taking calls" with nothing written (§9.6); any other refusal takes today's path. Else, by the
//             number's mode (§9.1): always, or after hours while closed: the receptionist at once; backup, after hours while open, or no
//             hours saved (M8): the team rings with the press-1 screen
//   after     ?ring=screen (the screened ring): the call's answered mark decides, not DialCallStatus (a forward phone's voicemail completes a
//             Dial too); nothing is written before the receptionist is tried (C286), so a caller who hangs up during its notice is still a
//             missed call (status); a hand-off, or a caller already gone, takes today's voicemail
//   screen    ?rec=0|1, a forward phone answered the screened ring (found by ParentCallSid, as leg): the screen, saying the call is recorded
//             only on its mark (the Dial's own choice at `in`, EN536 M5); a press of 1 marks the call answered and bridges; any other key,
//             or anything not live, hangs that leg up (an empty answer would bridge it)
//   key       ?rec=0|1, a key in the 1-second window after the notice: only the notice's own session (generation 0, its key never used) gets
//             through; the call becomes the receptionist's (Nm1), the recording starts only when the notice announced it (its mark, never
//             a fresh read of the settings, EN536 I2), and a new stream carries the key to the brain. No minute left (C287): the gas line
//             first on a gas template's key 1, then the plain fallback
//   relay     ?gen=N, the end of the stream at generation N: the session's next (hang up, the voicemail; a transfer is RXa-4's and takes the
//             voicemail until then); no next and a socket that claimed: one reconnect with a new key (NI1), a second drop or one after 11
//             minutes the voicemail; a socket that never claimed (a refused upgrade), no live session, or another generation: the plain
//             fallback (the trouble line and the voicemail, EN536 M1), never the receptionist (NC1)
//   recording RecordVerb is the voicemail, DialVerb the call's recording; any other source is the receptionist's <Start><Recording> on a
//             call with a session: the call's recording [A until RXa-0b reads the value]. No transcript is asked of Twilio on a call the
//             receptionist handled (its own transcript is the call's one row, RXa-5)
// Task F2-O (Ruling EN963): a number given to a team member (call_number_member) rings that member first, alone, for the number's ring time
// (their browser and/or cell, per My calls), unless the receptionist answers at once; its end is after?ring=member (signed over that
// address): answered ends the call there, anything else takes the number's own way as `in` would (the recording notice said once).
// EN536 (I1): a failure inside the app at key, relay, screen or after answers 200 whatever its kind (recorded for Health all the same):
// Twilio neither retries an action or <Number url> request nor uses the number's fallback for it (task-83-verify.md rows 65-67), so a 500
// would cut the caller off. key, relay and after answer the plain fallback (EN538: after too), the screen a hang-up, and recorded (the
// voicemail's own <Record action>, EN539 n3: the message is already saved) a hang-up too.
export const maxDuration = 60;

const MAX_BODY = 65_536; // [A] a voice request is a few kilobytes
const E164 = /^\+[1-9][0-9]{1,14}$/;
const CALL = /^CA[0-9a-f]{32}$/;
const RECORDING = /^RE[0-9a-f]{32}$/;
const ENDED = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
const OUT_ID = /^[1-9][0-9]{0,17}$/;
const OUT_KEY = /^[A-Za-z0-9_-]{32}$/;
const GEN = /^(0|[1-9][0-9]{0,8})$/;
const DIGIT = /^[0-9*#]$/;
const xml = (body: string) => new Response(body, { status: 200, headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" } });
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
// Task 92: the one answer for a number, call or client that is not live (see above); a screen's is a hang-up, since an empty answer on a
// forward phone's leg would bridge it (RXa-3a)
const plain = (step: VoiceStep) => xml(step === "in" ? sayOnly(NOT_TAKING_CALLS) : step === "screen" ? HANG_UP : twiml(""));
const seconds = (value: string | undefined) => (value !== undefined && /^[0-9]{1,6}$/.test(value) ? Number(value) : undefined);

// The steps whose request does not name the called number, and the parameter that names the call `in` recorded
const BY_CALL: Partial<Record<VoiceStep, "CallSid" | "ParentCallSid">> = { recording: "CallSid", leg: "ParentCallSid", screen: "ParentCallSid" };

type Client = { name: string; deleted_at: string | null; timezone?: string; messaging_settings: { twilio_account_sid: string | null } | null };
type Owner = { client_id: number; clients: Client | null };
type ByCall = Owner & {
  id: number;
  direction: string;
  way: string | null;
  provider_call_id: string;
  out_key_sha256: string | null;
  handled_by: string | null;
};
type OutCall = Owner & { id: number; provider_call_id: string; out_key_sha256: string | null };
type NumberRow = {
  id: number;
  client_id: number;
  voice_on: boolean;
  forward_to: string[];
  ring_seconds: number;
  voicemail_greeting: string | null;
  record_calls: boolean;
  record_notice: string;
  receptionist_mode: "off" | "backup" | "after_hours" | "always";
  clients: Client | null };
// what the key and relay steps read of the call's session (RXa-1's columns; the service role reads them)
type Session = {
  id: string;
  socket_gen: number;
  key_used_at: string | null;
  notice_sent_at: string | null;
  ended_at: string | null;
  next: { kind: string } | null;
  reconnects: number;
  started_at: string;
};

async function receive(request: Request, context: RouteContext<"/api/hooks/twilio/voice/[step]">) {
  const { step: raw } = await context.params;
  if (!(VOICE_STEPS as readonly string[]).includes(raw)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const step = raw as VoiceStep;
  if (step === "fallback") return xml(sayOnly(FALLBACK_WORDS));
  let clientId: number | undefined;
  try {
    const body = await readCapped(request);
    if (body === null) return refused();
    const params = Object.fromEntries(new URLSearchParams(body));
    const address = new URL(request.url).searchParams;
    // a call out's end (Task R4b-1): found by our id and its key, never by a number
    const out = step === "status" && address.has("call") ? { id: address.get("call") ?? "", key: address.get("k") ?? "" } : null;
    // a browser call's end (R4b-2): by its CallSid, as the by-call steps
    const browserEnd = step === "status" && !out && address.get("way") === "browser";
    // RXa-3a: the end of a screened team ring, and the end of the receptionist's stream at its generation (both in the signed address)
    const screened = step === "after" && address.get("ring") === "screen";
    // F2-O (EN963): the end of a member's own first ring (signed over its address too)
    const memberEnd = step === "after" && address.get("ring") === "member";
    const memberScreened = memberEnd && address.get("screen") === "1"; // fix round 1 (review I2): its cell had the screen
    const gen = step === "relay" ? (address.get("gen") ?? "") : null;
    // EN536 (I2, M5): what the notice (key) or the ring (screen) said about recording, 0 or 1, in the signed address
    const rec = step === "key" || step === "screen" ? (address.get("rec") ?? "") : null;
    const byCall = BY_CALL[step] ?? (browserEnd ? "CallSid" : undefined);
    const callSid = byCall ? (params[byCall] ?? "") : (params.CallSid ?? "");
    if (out) {
      if (!OUT_ID.test(out.id) || !OUT_KEY.test(out.key)) return plain(step);
    } else if (byCall ? !CALL.test(callSid) : !E164.test(params.To ?? "")) return refused();
    if (gen !== null && !GEN.test(gen)) return refused();
    if (rec !== null && rec !== "0" && rec !== "1") return refused();

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the client that owns the called number, or (recording, leg) the call `in` recorded, or (a call
    // out's end) the call out by our id and key, with that client's Twilio account; everything after it is that client's only
    let number: NumberRow | null = null;
    let owner: Owner | null;
    let outCall: OutCall | null = null;
    let byCallRow: ByCall | null = null;
    if (out) {
      const { data: found, error } = await admin
        .from("calls")
        .select("id, client_id, provider_call_id, out_key_sha256, clients(name, deleted_at, messaging_settings(twilio_account_sid))")
        .eq("id", Number(out.id))
        .eq("direction", "out")
        .maybeSingle();
      if (error) throw new DbError("find the call", error.code);
      const row = found as OutCall | null;
      owner = outCall = row?.out_key_sha256 && keyMatches(row.out_key_sha256, createHash("sha256").update(out.key).digest("hex")) ? row : null;
    } else if (byCall) {
      const { data: found, error } = await admin
        .from("calls")
        .select("id, client_id, direction, way, provider_call_id, out_key_sha256, handled_by, clients(name, deleted_at, messaging_settings(twilio_account_sid))")
        .eq("provider", "twilio")
        .eq("provider_call_id", callSid)
        .limit(2);
      if (error) throw new DbError("find the call", error.code);
      const row = (found as ByCall[] | null)?.length === 1 ? (found as ByCall[])[0]! : null;
      owner = byCallRow = row;
      if (browserEnd) owner = outCall = row?.direction === "out" && row.way === "browser" ? row : null;
    } else {
      const { data: found, error } = await admin
        .from("phone_numbers")
        .select(
          "id, client_id, voice_on, forward_to:ring_to, ring_seconds, voicemail_greeting, record_calls, record_notice, receptionist_mode, clients(name, deleted_at, timezone, messaging_settings(twilio_account_sid))",
        )
        .eq("provider", "twilio")
        .eq("e164", params.To!)
        .limit(2);
      if (error) throw new DbError("find the number", error.code);
      owner = number = (found as NumberRow[] | null)?.length === 1 ? (found as NumberRow[])[0]! : null;
      if (step === "in" && !number?.voice_on) return plain(step);
    }
    // no client, one in Deleted (EN100: nothing written), no Twilio account, or another account's request (EN236): all answered here,
    // after the same one lookup (R1-I1)
    const account = owner?.clients?.messaging_settings?.twilio_account_sid;
    if (!owner?.clients || owner.clients.deleted_at !== null || !account || account !== params.AccountSid) return plain(step);
    const business = owner.clients.name;
    const zone = owner.clients.timezone ?? "UTC"; // read with the number (in); the after-hours mode's clock
    clientId = owner.client_id;
    const ownerId = owner.client_id;
    const db = scopedDb(admin, owner.client_id);

    // only a request naming the client's own AccountSid gets this far
    const connection = await db.select("connections", "vault_secret_name").eq("provider", "twilio").maybeSingle();
    if (connection.error) throw new DbError("read the Twilio account", connection.error.code);
    if (!(connection.data as { vault_secret_name: string | null } | null)?.vault_secret_name) return plain(step);
    let token: string;
    try {
      token = (await twilioCredentials(db, { connected: false })).auth.authToken; // an invalid connection still takes its calls
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "TWILIO_NOT_CONNECTED") return plain(step); // the token is gone from Vault
      throw failure;
    }
    const signature = request.headers.get("x-twilio-signature");
    const signed = out
      ? outStatusUrl(Number(out.id), out.key)
      : browserEnd
        ? browserAppUrls().status
        : screened
          ? screenedAfterUrl()
          : memberEnd
            ? memberAfterUrl(memberScreened)
            : gen !== null
              ? relayUrl(Number(gen))
              : rec !== null
                ? (step === "key" ? keyUrl : screenUrl)(rec === "1")
                : voiceStepUrl(step);
    if (!twilioSignatureMatches(token, signed, params, signature)) {
      // the client's own account, and a signature that does not match its Auth Token (Task 89, review I2); unsigned posts do not count
      if (signature) noteWebhook("twilio", String(owner.client_id), true);
      return refused();
    }
    noteWebhook("twilio", String(owner.client_id), false);
    if (!CALL.test(callSid)) return xml(step === "in" || step === "after" ? HANG_UP : twiml(""));
    if (outCall) {
      // the call out's own Twilio id (startCall or call_connect set it; a call whose answer from Twilio was lost has it set here); another
      // call's end changes nothing
      if (outCall.provider_call_id !== callSid) {
        if (!outCall.provider_call_id.startsWith("pending-")) return xml(twiml(""));
        const named = await db.update("calls", { provider_call_id: callSid }).eq("id", outCall.id).like("provider_call_id", "pending-%");
        if (named.error) throw new DbError("name the call", named.error.code);
      }
      if (ENDED.has(params.CallStatus ?? "")) {
        const saved = await db.rpc("call_record", {
          p_call: { provider: "twilio", provider_call_id: callSid, duration_seconds: seconds(params.CallDuration) ?? null, answered: false, ended: true },
        });
        if (saved.error) throw new DbError("record the call", saved.error.code);
      }
      noteWebhook("twilio", "app", false);
      return xml(twiml(""));
    }

    // a by-call step (recording, leg) finds the row `in` or a call out made, so it never creates one and names no direction (R4b-1 review N-1)
    const call = { provider: "twilio", provider_call_id: callSid, ...(!byCall && { direction: "in" }), ...(number && { phone_number_id: number.id }) };
    const record = async (fields: Record<string, Json>): Promise<number | null> => {
      const saved = await db.rpc("call_record", { p_call: { ...call, ...fields } });
      if (saved.error) throw new DbError("record the call", saved.error.code);
      return typeof saved.data === "number" ? saved.data : null;
    };

    // ---- RXa-3a: the receptionist's reads and answers (every one through this client's scopedDb)
    const voicemail = () => xml(voicemailTwiml(number?.voicemail_greeting ?? defaultGreeting(business), voiceUrls()));
    // §6 steps 3-4: no live session behind the step: the trouble line, then the voicemail (EN536 M1); never the receptionist (NC1)
    const fallback = (first: string[] = []) => xml(receptionistFallback(voiceUrls(), first));
    const settingsOf = async () => {
      const read = await db.select("receptionist_settings", "record, template_key").maybeSingle();
      if (read.error) throw new DbError("read the receptionist's settings", read.error.code);
      return read.data as { record: boolean; template_key: string | null } | null;
    };
    const callOf = async () => {
      const read = await db.select("calls", "id, answered, contact_id").eq("provider", "twilio").eq("provider_call_id", callSid).maybeSingle();
      if (read.error) throw new DbError("read the call", read.error.code);
      return read.data as { id: number; answered: boolean | null; contact_id: number | null } | null;
    };
    const sessionOf = async (callId: number) => {
      const read = await db
        .select("receptionist_sessions", "id, socket_gen, key_used_at, notice_sent_at, ended_at, next, reconnects, started_at")
        .eq("call_id", callId)
        .maybeSingle();
      if (read.error) throw new DbError("read the receptionist's session", read.error.code);
      return read.data as Session | null;
    };
    const rotate = async (session: string) => {
      const rotated = await db.rpc("receptionist_key_rotate", { p_session: session });
      if (rotated.error) throw new DbError("rotate the receptionist's key", rotated.error.code);
      return rotated.data;
    };
    // §6 step 3: the receptionist takes the call: its session and one-time key (begin checks everything again), then the notice before
    // any key window, recording or stream (NC1). Null on a hand-off: the caller takes today's path.
    const receptionist = async (callId: number, from: string | null): Promise<Response | null> => {
      const settings = await settingsOf();
      if (!settings) return null;
      const begun = await db.rpc("receptionist_session_begin", { p_call_id: callId, p_from: from as string }); // null: a withheld caller
      if (begun.error) throw new DbError("begin the receptionist", begun.error.code);
      const { session, key } = (begun.data ?? {}) as { session?: string; key?: string };
      if (!session || !key) return null;
      const flags = templateFlags(settings.template_key);
      const notice = LINES.notice(business, { record: settings.record, emergencies: flags.emergencies, lawFirm: flags.lawFirm });
      return xml(receptionistAnswer({ notice, session, key, record: settings.record, keyWindow: flags.emergencies }));
    };
    // §9.1: after hours, open now; null when no hours are saved (M8: the number then runs as backup)
    const openNow = async (): Promise<boolean | null> => {
      const [hours, closed] = await Promise.all([db.select("client_business_hours", "weekday, opens, closes"), db.select("client_closed_days", "starts_on, ends_on, repeats_yearly")]);
      if (hours.error) throw new DbError("read the business hours", hours.error.code);
      if (closed.error) throw new DbError("read the closed days", closed.error.code);
      const ranges = (hours.data ?? []) as HoursRange[];
      if (ranges.length === 0) return null;
      return hoursState({ hours: ranges, closed: (closed.data ?? []) as ClosedDay[], timeZone: zone, now: new Date() }).open;
    };
    // a step handled to the end clears the app's streak (R2-1); the early answers above (junk, refusals, a Deleted client) do not
    // RXa-3a (§9.1): who answers first. Today's path unless the number's receptionist is on and session begin's own checks pass (C291);
    // "blocked": a number the receptionist blocks (§9.6)
    const firstOf = async (n: NumberRow, from: string | null): Promise<"blocked" | "today" | "screen" | "receptionist"> => {
      if (n.receptionist_mode === "off") return "today";
      const check = await db.rpc("receptionist_in_check", { p_number_id: n.id, p_from: from as string }); // null: withheld
      if (check.error) throw new DbError("check the receptionist", check.error.code);
      if (check.data === "RC015") return "blocked";
      if (check.data !== null) return "today";
      const open = n.receptionist_mode === "after_hours" ? await openNow() : null;
      return n.receptionist_mode === "always" || open === false ? "receptionist" : "screen";
    };
    // The number's own way: its forward numbers and the browsers (the screened ring in backup mode), or the receptionist. `noticeSaid`
    // (F2-O): after a member's own ring, which said the recording notice already.
    const numberAnswer = async (n: NumberRow, how: "today" | "screen" | "receptionist", callId: number | null, contactId: number | null, from: string | null, noticeSaid = false) => {
      let first = how;
      // R4b-2: the people who take calls in the browser on this client ring too (a demo agency has no number, so never)
      const members = await db.rpc("call_browser_members", {});
      if (members.error) throw new DbError("read who takes calls in the browser", members.error.code);
      const browsers = ((members.data ?? []) as string[]).map((userId) => voiceIdentity(userId, ownerId));
      // backup with nobody to ring: the receptionist at once; a hand-off takes today's path
      if (first === "receptionist" || (first === "screen" && n.forward_to.length === 0 && browsers.length === 0)) {
        const answer = callId === null ? null : await receptionist(callId, from);
        if (answer) return answer;
        first = "today";
      }
      return xml(voiceAnswer(n, business, voiceUrls(), { browsers, contactId }, first === "screen", noticeSaid));
    };
    // F2-O (EN963): who a number given to a team member rings first (call_number_member: their browser and/or cell, per My calls); null
    // for a shared number, or a member with nothing to ring
    const memberOf = async (numberId: number, contactId: number | null) => {
      const read = await db.rpc("call_number_member", { p_phone_number_id: numberId });
      if (read.error) throw new DbError("read who the number is given to", read.error.code);
      const m = read.data as { user_id: string; browser: boolean; cell: string | null } | null;
      return m && (m.browser || m.cell) ? { identity: m.browser ? voiceIdentity(m.user_id, ownerId) : null, cell: m.cell, contactId } : null;
    };

    const answer = await (async () => {
      switch (step) {
        case "in": {
          if (!number) return refused();
          // a withheld caller (anonymous, restricted …, or Twilio's keypad digits for one, C292) makes no contact
          const from = callerOf(params.From);
          const first = await firstOf(number, from);
          if (first === "blocked") return xml(sayOnly(NOT_TAKING_CALLS)); // §9.6: nothing written
          const contact = from ? await contactFor(db, from, "Phone call") : null;
          // RXb-3: whether this call made its contact (a contact that existed before is the one caller ID could lie about, I3)
          const callId = await record({ contact_id: contact?.id ?? null, started_at: new Date().toISOString(), caller_verified: callerVerified(params.StirVerstat), contact_new: contact?.created ?? false });
          // F2-O (EN963): a number given to a team member rings them first, alone; the receptionist at once (always, or closed) stays first
          if (first !== "receptionist") {
            const member = await memberOf(number.id, contact?.id ?? null);
            if (member) return xml(memberRingTwiml(number, member, voiceUrls(), first === "screen"));
          }
          return numberAnswer(number, first, callId, contact?.id ?? null, from);
        }
        case "after": {
          if (memberEnd) {
            // F2-O (EN963): the member's own ring ended. Answered: the call is theirs and ends there; else the number's own way, as `in`
            // gives it; a caller already gone gets nothing more (the status step records the missed call)
            // fix round 1 (review I2): a screened ring (backup) ends only on the call's answered mark (the screen's press of 1, or a
            // browser's answer): the member's cell voicemail completes the Dial too, and must not take the call from the team and the receptionist
            const row = await callOf();
            if (memberScreened ? row?.answered === true : params.DialCallStatus === "completed") {
              if (!memberScreened) await record({ answered: true });
              return xml(HANG_UP);
            }
            if (!number || ENDED.has(params.CallStatus ?? "")) return xml(HANG_UP);
            const from = callerOf(params.From);
            const first = await firstOf(number, from);
            return numberAnswer(number, first === "blocked" ? "today" : first, row?.id ?? null, row?.contact_id ?? null, from, true);
          }
          if (screened) {
            // §9.1 (C286): the screened ring ended. Only the screen's press of 1 marks the call answered; nothing is written before the
            // receptionist is tried, so a caller who hangs up during its notice stays a missed call (status writes it, Nm1)
            const row = await callOf();
            if (row?.answered) return xml(HANG_UP);
            if (row && !ENDED.has(params.CallStatus ?? "")) {
              const answer = await receptionist(row.id, callerOf(params.From));
              if (answer) return answer;
            }
            await record({ answered: false });
            kickEngine();
            return voicemail();
          }
          const answered = params.DialCallStatus === "completed";
          await record({ answered });
          if (answered) return xml(HANG_UP);
          kickEngine(); // a missed call starts its workflows within the minute
          return xml(voicemailTwiml(number?.voicemail_greeting ?? defaultGreeting(business), voiceUrls()));
        }
        case "recorded":
          return xml(HANG_UP);
        case "leg":
          if (params.CallStatus === "in-progress") {
            await record({ answered: true }); // the "answered" event (Twilio's CallStatus in-progress)
            // R4b-2: a browser answered (its To is the person's client address on this client): who took the call, the first one only
            const who = identityOf(params.To);
            if (who && who.clientId === ownerId) {
              const took = await db.update("calls", { answered_by: who.userId }).eq("provider", "twilio").eq("provider_call_id", callSid).is("answered_by", null);
              if (took.error) throw new DbError("record who answered", took.error.code);
            }
          }
          return xml(twiml(""));
        case "recording":
          if (params.RecordingStatus === "completed" && RECORDING.test(params.RecordingSid ?? "")) {
            const length = seconds(params.RecordingDuration) ?? null;
            const source = params.RecordingSource;
            // Task 93: <Dial record> reports RecordingSource DialVerb (task-93-verify.md rows 4, 6): the call's recording; <Record> the
            // voicemail. RXa-3a (§14): any other source on a call the receptionist took (its session) is its <Start><Recording>, the call's
            // recording, whether or not its socket ever opened [A until RXa-0b reads the value]; on any other call, the voicemail as before
            const callRecording = source === "DialVerb" || (source !== "RecordVerb" && byCallRow !== null && (await sessionOf(byCallRow.id)) !== null);
            const id = await record(
              callRecording ? { recording_ref: params.RecordingSid!, recording_seconds: length } : { voicemail_ref: params.RecordingSid!, voicemail_seconds: length },
            );
            // Task R4b-3: the client's own Twilio writes it out (after the answer; at once where there is no request scope, as in tests).
            // RXa-3a (§14): never on a call the receptionist handled: its own transcript is the call's one row (RXa-5), and none is paid twice
            if (id !== null && byCallRow?.handled_by !== "receptionist") {
              const work = () => requestTranscript(db, { accountSid: account, authToken: token }, { id, recordingSid: params.RecordingSid!, seconds: length });
              await later(work);
            }
          }
          return xml(twiml(""));
        case "status":
          if (ENDED.has(params.CallStatus ?? "")) {
            // a call never marked answered by `after` was not picked up (no forward number, or the caller hung up at the greeting)
            await record({ duration_seconds: seconds(params.CallDuration) ?? null, answered: false });
            kickEngine();
          }
          return xml(twiml(""));
        case "screen": {
          // §9.1 (I8): a forward phone answered the screened ring. Its first request is the screen; only a press of 1 marks the call answered
          // and bridges it (an empty answer); any other key hangs that leg up, and silence or a voicemail falls through the Gather to its
          // hang-up, so the other phones ring on and the call can still reach the receptionist
          if (params.Digits === undefined) return xml(screenTwiml(business, rec === "1")); // the Dial's own choice (EN536 M5)
          if (params.Digits !== "1") return xml(HANG_UP);
          await record({ answered: true });
          return xml(twiml(""));
        }
        case "key": {
          // §9.2 (NC1, Nm1): a key in the 1-second window after the notice. Only the notice's own session gets past here: live, its notice
          // sent, generation 0 and its key never used (the window comes before any stream; a socket is only ever held on a used key, RXa-1
          // m6); anything else is the plain fallback
          const row = await callOf();
          const s = row ? await sessionOf(row.id) : null;
          if (!s || s.notice_sent_at === null || s.ended_at !== null || s.socket_gen !== 0 || s.key_used_at !== null) return fallback();
          const settings = await settingsOf();
          if (!settings) return fallback();
          const digit = DIGIT.test(params.Digits ?? "") ? params.Digits! : undefined;
          const marked = await db.rpc("receptionist_key_answered", { p_session: s.id });
          if (marked.error) throw new DbError("mark the call the receptionist's", marked.error.code);
          // C287: no minute left (or the call has ended): never silence. Key 1 on a gas template hears the gas line first (§9.2, §16.2)
          if (!marked.data) return fallback(digit === "1" && templateFlags(settings.template_key).gas ? [LINES.gas] : []);
          // the window ended the notice's TwiML before its stream, so the stream opens here with a new key (an unused one: no reconnect)
          const key = await rotate(s.id);
          if (!key) return fallback();
          return xml(receptionistStream({ session: s.id, key, gen: s.socket_gen + 1, record: rec === "1", digit })); // what the notice said (I2)
        }
        case "relay": {
          // §6 step 8, §7.5 rule 9 (NI1): the stream at generation `gen` ended. A caller already gone needs nothing
          if (ENDED.has(params.CallStatus ?? "")) return xml(twiml(""));
          const row = await callOf();
          const s = row ? await sessionOf(row.id) : null;
          if (!s || s.notice_sent_at === null || s.ended_at !== null || s.socket_gen !== Number(gen)) return fallback(); // NC1; an old generation
          if (s.next?.kind === "hang_up") return xml(HANG_UP);
          // ponytail: a transfer takes the voicemail until RXa-4 builds the ladder and the team transfer (§9.3)
          if (s.next) return voicemail();
          // no next: the socket ended without saying what comes next. One that never claimed its key (a refused upgrade, no start) gets the
          // plain fallback (§6 step 4); a claimed one that dropped reconnects once, before 11 minutes, with a new key at the next generation
          if (s.key_used_at === null) return fallback();
          if (s.reconnects >= 1 || Date.now() - Date.parse(s.started_at) >= WRAP_MS) return voicemail();
          const key = await rotate(s.id);
          if (!key) return fallback();
          return xml(receptionistStream({ session: s.id, key, gen: s.socket_gen + 1, record: false }));
        }
      }
    })();
    if (answer.status === 200) noteWebhook("twilio", "app", false);
    return answer;
  } catch (failure) {
    const code = failureCode(failure);
    console.error("twilio voice failed", { code, clientId, step });
    return failedInside(
      code,
      (status) =>
        // RXa-3a, EN536 (I1), EN538: the caller is on the line at key, relay and after: the trouble line and the voicemail, so a message
        // can always be left; a screen's leg hangs up, never bridges
        status === 200
          ? xml(
              step === "key" || step === "relay" || step === "after"
                ? receptionistFallback(voiceUrls())
                : step === "in"
                  ? sayOnly(FALLBACK_WORDS)
                  : step === "screen" || step === "recorded"
                    ? HANG_UP
                    : twiml(""),
            )
          : new Response(null, { status, headers: { "Cache-Control": "no-store" } }),
      { provider: "twilio", clientId },
      ["key", "relay", "screen", "after", "recorded"].includes(step), // EN536 (I1), EN539 (n3): never a 500 where Twilio has no fallback
    );
  }
}

// A delivery that fails inside the app counts toward the health check's "webhooks failing" problem (Task 89); refusals are reported above.
export const POST = watched("twilio", receive, false);

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}

// The raw body, cut off past MAX_BODY bytes (a sender that sends no length cannot make it read more); null when it is longer.
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}
