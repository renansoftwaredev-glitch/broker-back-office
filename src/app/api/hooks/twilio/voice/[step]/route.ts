import { createHash } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { keyMatches } from "@/lib/automation/webhooks";
import { identityOf, voiceIdentity } from "@/lib/calls/token";
import { later, requestTranscript } from "@/lib/calls/transcripts";
import { contactFor } from "@/lib/connectors/sms-inbound";
import { twilioCredentials } from "@/lib/connectors/twilio/client";
import { twilioSignatureMatches } from "@/lib/connectors/twilio/signature";
import { browserAppUrls, defaultGreeting, FALLBACK_WORDS, HANG_UP, NOT_TAKING_CALLS, outStatusUrl, sayOnly, twiml, VOICE_STEPS, type VoiceStep, voiceAnswer, voicemailTwiml, voiceStepUrl, voiceUrls } from "@/lib/connectors/twilio/voice";
import type { Json } from "@/lib/database.types";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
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
export const maxDuration = 60;

const MAX_BODY = 65_536; // [A] a voice request is a few kilobytes
const E164 = /^\+[1-9][0-9]{1,14}$/;
const CALL = /^CA[0-9a-f]{32}$/;
const RECORDING = /^RE[0-9a-f]{32}$/;
const ENDED = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
const OUT_ID = /^[1-9][0-9]{0,17}$/;
const OUT_KEY = /^[A-Za-z0-9_-]{32}$/;
const xml = (body: string) => new Response(body, { status: 200, headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" } });
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
// Task 92: the one answer for a number, call or client that is not live (see above)
const plain = (step: VoiceStep) => xml(step === "in" ? sayOnly(NOT_TAKING_CALLS) : twiml(""));
const seconds = (value: string | undefined) => (value !== undefined && /^[0-9]{1,6}$/.test(value) ? Number(value) : undefined);

// The steps whose request does not name the called number, and the parameter that names the call `in` recorded
const BY_CALL: Partial<Record<VoiceStep, "CallSid" | "ParentCallSid">> = { recording: "CallSid", leg: "ParentCallSid" };

type Client = { name: string; deleted_at: string | null; messaging_settings: { twilio_account_sid: string | null } | null };
type Owner = { client_id: number; clients: Client | null };
type ByCall = Owner & { id: number; direction: string; way: string | null; provider_call_id: string; out_key_sha256: string | null };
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
  clients: Client | null };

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
    const byCall = BY_CALL[step] ?? (browserEnd ? "CallSid" : undefined);
    const callSid = byCall ? (params[byCall] ?? "") : (params.CallSid ?? "");
    if (out) {
      if (!OUT_ID.test(out.id) || !OUT_KEY.test(out.key)) return plain(step);
    } else if (byCall ? !CALL.test(callSid) : !E164.test(params.To ?? "")) return refused();

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the client that owns the called number, or (recording, leg) the call `in` recorded, or (a call
    // out's end) the call out by our id and key, with that client's Twilio account; everything after it is that client's only
    let number: NumberRow | null = null;
    let owner: Owner | null;
    let outCall: OutCall | null = null;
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
        .select("id, client_id, direction, way, provider_call_id, out_key_sha256, clients(name, deleted_at, messaging_settings(twilio_account_sid))")
        .eq("provider", "twilio")
        .eq("provider_call_id", callSid)
        .limit(2);
      if (error) throw new DbError("find the call", error.code);
      const row = (found as ByCall[] | null)?.length === 1 ? (found as ByCall[])[0]! : null;
      owner = row;
      if (browserEnd) owner = outCall = row?.direction === "out" && row.way === "browser" ? row : null;
    } else {
      const { data: found, error } = await admin
        .from("phone_numbers")
        .select("id, client_id, voice_on, forward_to:ring_to, ring_seconds, voicemail_greeting, record_calls, record_notice, clients(name, deleted_at, messaging_settings(twilio_account_sid))")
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
    const signed = out ? outStatusUrl(Number(out.id), out.key) : browserEnd ? browserAppUrls().status : voiceStepUrl(step);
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
    // a step handled to the end clears the app's streak (R2-1); the early answers above (junk, refusals, a Deleted client) do not
    const answer = await (async () => {
      switch (step) {
        case "in": {
          if (!number) return refused();
          const from = E164.test(params.From ?? "") ? params.From! : null; // a withheld caller (anonymous, restricted …) makes no contact
          const contact = from ? await contactFor(db, from, "Phone call") : null;
          await record({ contact_id: contact?.id ?? null, started_at: new Date().toISOString() });
          // R4b-2: the people who take calls in the browser on this client ring too (a demo agency has no number, so never)
          const members = await db.rpc("call_browser_members", {});
          if (members.error) throw new DbError("read who takes calls in the browser", members.error.code);
          const browsers = ((members.data ?? []) as string[]).map((userId) => voiceIdentity(userId, ownerId));
          return xml(voiceAnswer(number, business, voiceUrls(), { browsers, contactId: contact?.id ?? null }));
        }
        case "after": {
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
            // Task 93: <Dial record> reports RecordingSource DialVerb (task-93-verify.md rows 4, 6): the call's recording; else the voicemail
            const id = await record(
              params.RecordingSource === "DialVerb"
                ? { recording_ref: params.RecordingSid!, recording_seconds: length }
                : { voicemail_ref: params.RecordingSid!, voicemail_seconds: length },
            );
            // Task R4b-3: the client's own Twilio writes it out (after the answer; at once where there is no request scope, as in tests)
            if (id !== null) {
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
        status === 200 ? xml(step === "in" || step === "after" ? sayOnly(FALLBACK_WORDS) : twiml("")) : new Response(null, { status, headers: { "Cache-Control": "no-store" } }),
      { provider: "twilio", clientId },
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
