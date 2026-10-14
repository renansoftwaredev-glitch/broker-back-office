import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { receiveTwilioText } from "@/lib/connectors/twilio/inbound";
import { noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// A text to one of a client's numbers (engine Task 28): POST /api/hooks/twilio/inbound, form-encoded, from the client's own Messaging
// Service (Task 27 points every service here). The service names the client (one service per client); a text for a service no client
// owns, or with none, is someone else's (the client may run other apps on the same Twilio account): 200, nothing written. The form's
// AccountSid must be that client's account and X-Twilio-Signature the HMAC under that client's own Auth Token, else 403 and nothing
// written. Handled and ignored texts answer 200 text/xml <Response/> (task-28-verify.md rows 23, 24: TwiML that sends nothing; text/plain
// would be texted to the person), after the database work (a 5xx is not retried, row 25). Outside the proxy's session check
// (src/proxy.ts): the signature guards it. The body, numbers and token are never logged; logs hold codes and ids only.
export const maxDuration = 20;

const MAX_BODY = 65_536; // [A] carry 4: an inbound text is a few kilobytes at most (Body up to 1600 characters)
const SERVICE = /^MG[0-9a-f]{32}$/;
const twiml = () => new Response("<Response/>", { status: 200, headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" } });
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });

async function receive(request: Request) {
  let clientId: number | undefined;
  try {
    const raw = await readCapped(request);
    if (raw === null) return twiml();
    const params = Object.fromEntries(new URLSearchParams(raw));
    if (!SERVICE.test(params.MessagingServiceSid ?? "")) return twiml();

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the client that owns the Messaging Service; everything after it is that client's only
    const { data: found, error } = await admin
      .from("messaging_settings")
      .select("client_id, twilio_account_sid, clients(name, deleted_at)")
      .eq("messaging_service_sid", params.MessagingServiceSid!)
      .maybeSingle();
    if (error) throw new DbError("find the client", error.code);
    if (!found?.clients) return twiml();
    clientId = found.client_id;
    if (!found.twilio_account_sid || found.twilio_account_sid !== params.AccountSid) return refused();

    const client = { id: found.client_id, name: found.clients.name, deleted: found.clients.deleted_at != null };
    const outcome = await receiveTwilioText(scopedDb(admin, found.client_id), params, request.headers.get("x-twilio-signature"), client);
    // Task 89 (review I2): a signature that does not match this client's Auth Token counts; an accepted text clears the streak
    if (outcome !== "refused") noteWebhook("twilio", String(found.client_id), outcome === "forged"); // unsigned or no token: neither
    if (outcome === "refused" || outcome === "forged") return refused();
    if (outcome === "reply") kickEngine(); // a reply resumes or stops runs within the minute
    noteWebhook("twilio", "app", false); // handled: the app's own success return clears its streak (R2-1)
    return twiml();
  } catch (error) {
    console.error("twilio inbound failed", { code: failureCode(error), clientId });
    return new Response(null, { status: 500, headers: { "Cache-Control": "no-store" } });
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
