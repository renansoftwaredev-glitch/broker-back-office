import { createHash } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { keyMatches } from "@/lib/automation/webhooks";
import { twilioCredentials } from "@/lib/connectors/twilio/client";
import { twilioSignatureMatches } from "@/lib/connectors/twilio/signature";
import { identityOf } from "@/lib/calls/token";
import { browserAppUrls, HANG_UP, type OutDial, outboundTwiml, outUrl, pressOneTwiml, sayOnly, twiml, voiceStepUrl } from "@/lib/connectors/twilio/voice";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// A call out by ring-my-phone (Task R4b-1): POST /api/hooks/twilio/voice/out?call=<our call id>&k=<its random key>, form-encoded, from the
// client's own Twilio account once the person answers their cell (startCall gave Twilio this address). The call row names the client; it
// must hold the hash of this key, be the client's (not in Deleted, EN100), and the form's AccountSid must be that client's account, else
// 404 with nothing read or written: an unknown id, a wrong key and another account all get the same answer, after the same one lookup, so
// outsiders learn nothing about which calls exist. Only then is the client's own Auth Token read, and X-Twilio-Signature must be the HMAC
// of exactly this address and every field (403 otherwise; a signed one counts toward "webhooks failing"). Then (Ruling EN310):
//   (no part)    the person's cell answered: "Press 1 to call Ann." (pressOneTwiml), only while the call still rings them; nothing written. A
//                voicemail, a decline or no press hangs up there, and the status step closes the call as not connected.
//   connect      what they pressed: 1 runs call_connect, which moves the call from ringing_agent to connecting once, under the row's lock,
//                and the answer dials the contact from the business number (outboundTwiml); a replay, or a call already connected, gets
//                404 and is never dialed again; any other digit, or none, hangs up.
//   notice       the recording notice the contact hears before the two are connected (<Number url>), only while the call is connecting.
// Task R4b-2, a call the browser made: the client's TwiML App posts here with no query, and the call's id and key come in the form
// (device.connect's params `call` and `k`), with From the person's client address and no To. The same one lookup and 404s, and also: the
// call must be a browser call, its From must be the person who started it on that client, and a To (a number the browser asks to dial)
// gets 404; the signature is over the app's Voice URL. Then call_connect (once, under the lock) and the Dial at once, with no press 1 (the
// person is already on the call; EN310 is for ring-my-phone). The press-1 steps answer only calls made by phone; the notice, either.
// Outside the proxy's session check (src/proxy.ts; the route list test, EN285): the key and the signature guard it. Logs hold codes and ids
// only: never a number, the key or a token.
export const maxDuration = 20;

const MAX_BODY = 65_536; // [A] a voice request is a few kilobytes
const ID = /^[1-9][0-9]{0,17}$/;
const KEY = /^[A-Za-z0-9_-]{32}$/; // startCall's 24 random bytes, base64url
const PARTS = new Set(["notice", "connect"]);
const CALL = /^CA[0-9a-f]{32}$/;
const xml = (body: string) => new Response(body, { status: 200, headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" } });
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });

type Found = {
  client_id: number;
  way: string | null;
  placed_by: string | null;
  contact_id: number | null;
  status: string | null;
  out_key_sha256: string | null;
  phone_number_id: number | null;
  clients: { deleted_at: string | null; messaging_settings: { twilio_account_sid: string | null } | null } | null;
};

async function receive(request: Request) {
  let clientId: number | undefined;
  try {
    const address = new URL(request.url).searchParams;
    const browser = address.size === 0; // the TwiML App's request for a call the browser made (R4b-2)
    if (!browser && (!ID.test(address.get("call") ?? "") || !KEY.test(address.get("k") ?? ""))) return notFound();
    const body = await readCapped(request);
    if (body === null) return notFound();
    const params = Object.fromEntries(new URLSearchParams(body));
    const [call, key, part] = browser ? [params.call ?? "", params.k ?? "", null] : [address.get("call")!, address.get("k")!, address.get("part")];
    if (!ID.test(call) || !KEY.test(key) || (part !== null && !PARTS.has(part))) return notFound();

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the call out by our id, with its client's Twilio account; everything after it is that
    // client's only
    const { data, error } = await admin
      .from("calls")
      .select("client_id, contact_id, status, way, placed_by, out_key_sha256, phone_number_id, clients(deleted_at, messaging_settings(twilio_account_sid))")
      .eq("id", Number(call))
      .eq("direction", "out")
      .maybeSingle();
    if (error) throw new DbError("find the call", error.code);
    const found = data as Found | null;
    const account = found?.clients?.messaging_settings?.twilio_account_sid;
    const hash = createHash("sha256").update(key).digest("hex");
    if (!found?.out_key_sha256 || !keyMatches(found.out_key_sha256, hash) || !found.clients || found.clients.deleted_at !== null || !account || account !== params.AccountSid) {
      return notFound();
    }
    // a browser call by the person who started it, with nothing to dial but its contact; the press-1 steps are for calls made by phone
    const caller = identityOf(params.From);
    if (browser && (found.way !== "browser" || !caller || caller.userId !== found.placed_by || caller.clientId !== found.client_id || params.To)) return notFound();
    if (!browser && part !== "notice" && found.way !== "phone") return notFound();
    clientId = found.client_id;
    const db = scopedDb(admin, found.client_id);
    let token: string;
    try {
      token = (await twilioCredentials(db, { connected: false })).auth.authToken; // an invalid connection still finishes its calls
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "TWILIO_NOT_CONNECTED") return notFound(); // the token is gone from Vault
      throw failure;
    }
    const signature = request.headers.get("x-twilio-signature");
    const signed = browser ? browserAppUrls().voice : outUrl(Number(call), key, (part ?? undefined) as "notice" | "connect" | undefined);
    if (!twilioSignatureMatches(token, signed, params, signature)) {
      if (signature) noteWebhook("twilio", String(found.client_id), true); // unsigned posts do not count
      return refused();
    }
    noteWebhook("twilio", String(found.client_id), false);

    if (part === "notice") {
      // the contact answered; the person hears the Dial ring on until this ends (Twilio's <Number url>)
      if (found.status !== "connecting" || found.phone_number_id === null) return notFound();
      const number = await db.select("phone_numbers", "record_calls, record_notice").eq("id", found.phone_number_id).maybeSingle();
      if (number.error) throw new DbError("read the number", number.error.code);
      const recording = number.data as { record_calls: boolean; record_notice: string } | null;
      return answered(xml(recording?.record_calls ? sayOnly(recording.record_notice) : twiml("")));
    }
    if (part === null && !browser) {
      // the person's cell answered (or its voicemail did): ask them to press 1; nothing is dialed or written yet
      if (found.status !== "ringing_agent" || found.contact_id === null) return notFound();
      const contact = await db.select("contacts", "first_name").eq("id", found.contact_id).maybeSingle();
      if (contact.error) throw new DbError("read the contact", contact.error.code);
      const first = (contact.data as { first_name: string | null } | null)?.first_name ?? null;
      return answered(xml(pressOneTwiml(first, outUrl(Number(call), key, "connect"))));
    }
    if (!browser && params.Digits !== "1") return answered(xml(HANG_UP)); // another key, or none: the contact is never dialed
    if (!CALL.test(params.CallSid ?? "")) return notFound();
    const connected = await db.rpc("call_connect", { p_call_id: Number(call), p_call_sid: params.CallSid! });
    if (connected.error) throw new DbError("connect the call", connected.error.code);
    const dial = connected.data as OutDial | null;
    if (!dial) return notFound(); // a replay, a call already connected, or its contact or number gone: never a second dial
    return answered(xml(outboundTwiml(dial, { notice: outUrl(Number(call), key, "notice"), recording: voiceStepUrl("recording"), leg: voiceStepUrl("leg") }, browser)));
  } catch (failure) {
    const code = failure instanceof ProviderError ? failure.code : failureCode(failure);
    console.error("twilio call out failed", { code, clientId });
    return failedInside(code, (status) => (status === 200 ? xml(twiml("<Hangup/>")) : new Response(null, { status, headers: { "Cache-Control": "no-store" } })), {
      provider: "twilio",
      clientId,
    });
  }
}

// a signed request handled to the end clears the app's streak (R2-1)
function answered(response: Response): Response {
  noteWebhook("twilio", "app", false);
  return response;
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
