import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { receiveTwilioText } from "@/lib/connectors/twilio/inbound";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// A text to one of a client's numbers (engine Task 28): POST /api/hooks/twilio/inbound, form-encoded, from the client's own Messaging
// Service (Task 27 points every service here). The service names the client (one service per client); a text for a service no client
// owns, or with none, is someone else's (the client may run other apps on the same Twilio account): 200, nothing written. The form's
// AccountSid must be that client's account (else, Ruling EN236, the same 200 as a service no client owns) and X-Twilio-Signature the HMAC
// under that client's own Auth Token, else 403 and nothing written. Handled and ignored texts answer 200 text/xml <Response/> (task-28-verify.md rows 23, 24: TwiML that sends nothing; text/plain
// would be texted to the person), after the database work (a 5xx is not retried, row 25). Task 92 (no oracle): a service whose client
// has no Twilio account or no saved token, and one of a client in Deleted, get what a service no client owns gets, whatever the post holds
// (no signature, a wrong one, another AccountSid), and nothing is counted; a client in Deleted still records a signed opt-out (EN109).
// A failure that every try repeats (C81: SQLSTATE class 22 or 23) answers the same empty TwiML 200; any other answers 500. Outside the
// proxy's session check (src/proxy.ts): the signature guards it. The body, numbers and token are never logged; logs hold codes and ids only.
// F2-O (EN964): on a shared registered service, only the numbers moved to the CRM point their own SMS address here; Twilio still names the
// service (MessagingServiceSid) and signs with the same Auth Token, so they are found and checked as above.
export const maxDuration = 20;

const MAX_BODY = 65_536; // [A] carry 4: an inbound text is a few kilobytes at most (Body up to 1600 characters)
const SERVICE = /^MG[0-9a-f]{32}$/;
const ACCOUNT = /^AC[0-9a-f]{32}$/;
const E164 = /^\+[1-9][0-9]{1,14}$/;
const twiml = () => new Response("<Response/>", { status: 200, headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" } });
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
const failure = (status: number) => (status === 200 ? twiml() : new Response(null, { status, headers: { "Cache-Control": "no-store" } }));

async function receive(request: Request) {
  let clientId: number | undefined;
  try {
    const raw = await readCapped(request);
    if (raw === null) return twiml();
    const params = Object.fromEntries(new URLSearchParams(raw));
    const byService = SERVICE.test(params.MessagingServiceSid ?? "");
    // F2-O fix round 1 (review m7a): a text that names no Messaging Service (a number on a shared service that defers to its own address may
    // come without one) is found by the number it was sent to instead, then checked exactly as below; anything else is someone else's
    if (!byService && !(ACCOUNT.test(params.AccountSid ?? "") && E164.test(params.To ?? ""))) return twiml();

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the client that owns the Messaging Service (else the one twilio number with that To);
    // everything after it is that client's only
    const found = await (async (): Promise<{ client_id: number; twilio_account_sid: string | null; clients: { name: string; deleted_at: string | null } | null } | null> => {
      if (byService) {
        const { data, error } = await admin
          .from("messaging_settings")
          .select("client_id, twilio_account_sid, clients(name, deleted_at)")
          .eq("messaging_service_sid", params.MessagingServiceSid!)
          .maybeSingle();
        if (error) throw new DbError("find the client", error.code);
        return data;
      }
      const { data, error } = await admin
        .from("phone_numbers")
        .select("client_id, clients(name, deleted_at, messaging_settings(twilio_account_sid))")
        .eq("provider", "twilio")
        .eq("e164", params.To!)
        .limit(2);
      if (error) throw new DbError("find the client", error.code);
      const row = data?.length === 1 ? data[0]! : null;
      const client = row?.clients as { name: string; deleted_at: string | null; messaging_settings: { twilio_account_sid: string | null } | null } | null;
      return row && { client_id: row.client_id, twilio_account_sid: client?.messaging_settings?.twilio_account_sid ?? null, clients: client && { name: client.name, deleted_at: client.deleted_at } };
    })();
    if (!found?.clients || !found.twilio_account_sid) return twiml(); // no client, or no Twilio account (Task 92: one answer)
    clientId = found.client_id;
    const deleted = found.clients.deleted_at != null;
    if (found.twilio_account_sid !== params.AccountSid) return twiml(); // EN236: another account's text, as a service no client owns

    const client = { id: found.client_id, name: found.clients.name, deleted };
    const outcome = await receiveTwilioText(scopedDb(admin, found.client_id), params, request.headers.get("x-twilio-signature"), client);
    if (outcome === "keyless" || (deleted && (outcome === "refused" || outcome === "forged"))) return twiml(); // Task 92: one answer
    // Task 89 (review I2): a signature that does not match this client's Auth Token counts; an accepted text clears the streak
    if (outcome !== "refused") noteWebhook("twilio", String(found.client_id), outcome === "forged"); // unsigned: neither
    if (outcome === "refused" || outcome === "forged") return refused();
    if (outcome === "reply") kickEngine(); // a reply resumes or stops runs within the minute
    noteWebhook("twilio", "app", false); // handled: the app's own success return clears its streak (R2-1)
    return twiml();
  } catch (error) {
    const code = failureCode(error);
    console.error("twilio inbound failed", { code, clientId });
    return failedInside(code, failure, { provider: "twilio", clientId });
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
