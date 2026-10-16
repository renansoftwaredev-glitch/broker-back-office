import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { hookBlocked, hookRefused } from "@/lib/automation/webhooks";
import { applyBooking } from "@/lib/connectors/booking";
import { calendlySecret } from "@/lib/connectors/calendly/client";
import { readCalendlyEvent, signatureShape, verifyCalendly } from "@/lib/connectors/calendly/webhook";
import { readEvent } from "@/lib/connectors/resend/webhook";
import { failedInside } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// The webhook in one client's own Calendly account (engine Task 48): POST /api/hooks/calendly/<hook key>, the address connect gave the
// subscription. The hook key is 24 random bytes kept on the connection (fix round 1, I1), so the address cannot be guessed and pushed into
// step 1's lockout by someone who only knows the connection's number. Outside the proxy's session check (src/proxy.ts): the signature guards it. In order:
//   1. an address with too many refused posts this minute answers 503 before anything is read (the Task 45/47 counter);
//   2. the raw body with a 256 KB cap (413), before anything parses it;
//   3. the connection by its hook key, the one cross-client lookup (ruling 53). Task 92 (no oracle): an address that reaches no live
//      connection gets one answer, 200 with nothing read, written or counted: a key of the wrong shape, no Calendly connection, a connect
//      still in progress (pending), a connection with no saved token, and a client in Deleted (EN100: Calendly retries a non-2xx for 24
//      hours, then disables the webhook). A token gone from Vault while the row still names it is found only when read, after step 4's
//      shape check, and then gets the same answer;
//   4. Calendly-Webhook-Signature: a header of the wrong shape is 401 before the signing key is read from Vault; then the timestamp within
//      3 minutes and the HMAC of "t.body" with this connection's own key, compared in constant time (401 otherwise, counted in step 1);
//   5. the event as a booking change (applyBooking: idempotent per invitee event); anything else, or a signed body we cannot read, is 200;
//   6. a change kicks the engine, so the confirmation goes out within the minute.
// A failure answers 500 and Calendly tries again, except one every retry repeats (Task 92, C81: SQLSTATE class 22 or 23), which answers
// 200 so Calendly does not retry it for 24 hours and then disable the webhook. Logs hold codes and ids only: never the body, the token,
// the key or the signature.
export const maxDuration = 20;

const MAX_BODY = 262_144;
const HOOK_KEY = /^[A-Za-z0-9_-]{32}$/;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
const nothingHere = () => reply(200); // Task 92: the one answer of an address that reaches no live connection (step 3)

export async function POST(request: Request, context: RouteContext<"/api/hooks/calendly/[hookKey]">) {
  let clientId: number | undefined;
  try {
    const { hookKey } = await context.params;
    const address = `calendly:${hookKey}`;
    if (hookBlocked(address)) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
    const raw = await readEvent(request, MAX_BODY);
    if (raw === null) return reply(413);
    if (!HOOK_KEY.test(hookKey)) return nothingHere();
    const admin = createAdminSupabase();
    const { data: found, error } = await admin
      .from("connections")
      .select("client_id, status, vault_secret_name, clients(deleted_at)")
      .eq("hook_key", hookKey)
      .eq("provider", "calendly")
      .maybeSingle();
    if (error) throw new DbError("find the connection", error.code);
    if (!found || found.status === "pending" || !found.vault_secret_name || found.clients?.deleted_at != null) return nothingHere();
    clientId = found.client_id;

    const signature = request.headers.get("calendly-webhook-signature");
    const refuse = () => {
      hookRefused(address);
      return reply(401);
    };
    if (!signatureShape(signature)) return refuse();
    const db = scopedDb(admin, found.client_id);
    const secret = await calendlySecret(db, found.client_id);
    if (!secret) return nothingHere();
    if (!verifyCalendly(signature, raw, secret.signingKey, Math.floor(Date.now() / 1000)).ok) return refuse();

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      console.error("calendly event not read", { code: "CALENDLY_EVENT_UNREADABLE", clientId });
      return reply(200);
    }
    const booking = readCalendlyEvent(body);
    if (!booking) return reply(200);
    const applied = await applyBooking(db, "calendly", booking);
    if (applied) kickEngine();
    return reply(200);
  } catch (error) {
    const code = failureCode(error);
    console.error("calendly event failed", { code, clientId });
    return failedInside(code, reply, { provider: "calendly", clientId });
  }
}

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
