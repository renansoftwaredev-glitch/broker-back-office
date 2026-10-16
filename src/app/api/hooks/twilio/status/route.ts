import { DbError } from "@/lib/automation/errors";
import { twilioSignatureMatches } from "@/lib/connectors/twilio/signature";
import { applyTwilioStatus, statusCallbackUrl } from "@/lib/connectors/twilio/sms";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// Twilio's status callback for a text (engine Task 27): POST /api/hooks/twilio/status?m=<our message id>, form-encoded (task-27-verify.md
// row 11). The message names its client; that client's own Twilio account must be the form's AccountSid (else, Ruling EN236, the 200 of
// an unknown message: our ids are sequential, so a refusal would tell outsiders which messages exist; nothing written), and
// X-Twilio-Signature must be the HMAC of the address we gave Twilio and every field, under that client's own Auth Token (rows 1-7, 14;
// else 403). Only then is the message moved forward, and only when MessageSid is the id Twilio gave us for it (a forged id changes
// nothing). Callbacks come out of order and are retried at most once (EN115): anything stale, unknown, for a Deleted client (EN100),
// without an AccountSid, or (Task 92, no oracle) for a client with no Twilio account or no saved token answers 200 and writes nothing,
// whatever the post holds. A failure that a retry repeats (C81: SQLSTATE class 22 or 23) answers 200 too; any other answers 500. Outside
// the proxy's session check (src/proxy.ts): the signature guards it. The body and the token are never logged; logs hold codes and ids only.
export const maxDuration = 20;

const MAX_BODY = 16_384; // a status callback is a few hundred bytes
const ID = /^[1-9][0-9]{0,17}$/;
const ok = () => new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
// a signed callback handled to the end: the app's own success return clears its streak (R2-1); the early 200s for junk do not
const handled = () => {
  noteWebhook("twilio", "app", false);
  return ok();
};
const refused = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });

async function receive(request: Request) {
  let clientId: number | undefined;
  try {
    const raw = await readCapped(request);
    const m = new URL(request.url).searchParams.get("m") ?? "";
    if (raw === null || !ID.test(m)) return ok();
    const messageId = Number(m);
    const params = Object.fromEntries(new URLSearchParams(raw));

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the message's client, by our own message id, with that client's Twilio account; everything
    // after it is that client's only. An unknown message, a client in Deleted, no AccountSid, no Twilio account or another account's
    // callback (EN236) is answered right after it, so neither the answer nor the time taken tells which messages exist (fix round 3, R1-m1)
    const { data: found, error } = await admin
      .from("messages")
      .select("client_id, clients(deleted_at, messaging_settings(twilio_account_sid))")
      .eq("id", messageId)
      .maybeSingle();
    if (error) throw new DbError("find the message", error.code);
    const account = found?.clients?.messaging_settings?.twilio_account_sid;
    if (!found || found.clients?.deleted_at != null || !params.AccountSid || !account || account !== params.AccountSid) return ok();
    clientId = found.client_id;
    const db = scopedDb(admin, found.client_id);

    // only a callback naming the client's own AccountSid gets this far
    const connection = await db.select("connections", "vault_secret_name").eq("provider", "twilio").maybeSingle();
    if (connection.error) throw new DbError("read the Twilio account", connection.error.code);
    const secretName = (connection.data as { vault_secret_name: string | null } | null)?.vault_secret_name;
    if (!secretName) return ok(); // Task 92: no saved token, as an unknown message
    const secret = await db.rpc("connection_secret_read", { p_name: secretName });
    if (secret.error) throw new DbError("read the Twilio token", secret.error.code);
    if (!secret.data) return ok(); // Task 92: the token is gone from Vault, as above
    const signature = request.headers.get("x-twilio-signature");
    if (!twilioSignatureMatches(secret.data, statusCallbackUrl(messageId), params, signature)) {
      // the client's own account, and a signature that does not match its Auth Token (Task 89, review I2); unsigned posts do not count
      if (signature) noteWebhook("twilio", String(found.client_id), true);
      return refused();
    }
    noteWebhook("twilio", String(found.client_id), false);

    const message = await db.select("messages", "id, status, contact_id, provider_id").eq("id", messageId).maybeSingle();
    if (message.error) throw new DbError("read the message", message.error.code);
    const row = message.data as { id: number; status: string; contact_id: number | null; provider_id: string | null } | null;
    if (!row?.provider_id || row.provider_id !== params.MessageSid) return handled();
    await applyTwilioStatus(db, row, params.MessageStatus ?? "", params.ErrorCode ?? null, params.To ?? null);
    // 30002: Twilio suspended the account after it queued the text (EN111): the connection waits for the owner like any "not active"
    if (params.ErrorCode === "30002") {
      const marked = await db.update("connections", { status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" }).eq("provider", "twilio").neq("status", "invalid");
      if (marked.error) throw new DbError("mark the connection", marked.error.code);
    }
    return handled();
  } catch (error) {
    const code = failureCode(error);
    console.error("twilio status failed", { code, clientId });
    return failedInside(code, (status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } }), { provider: "twilio", clientId });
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
