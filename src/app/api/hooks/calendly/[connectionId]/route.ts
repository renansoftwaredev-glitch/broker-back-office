import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { hookBlocked, hookRefused } from "@/lib/automation/webhooks";
import { applyBooking } from "@/lib/connectors/booking";
import { calendlySecret } from "@/lib/connectors/calendly/client";
import { readCalendlyEvent, signatureShape, verifyCalendly } from "@/lib/connectors/calendly/webhook";
import { readEvent } from "@/lib/connectors/resend/webhook";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// The webhook in one client's own Calendly account (engine Task 48): POST /api/hooks/calendly/<connection id>, the address connect gave
// the subscription. Outside the proxy's session check (src/proxy.ts): the signature guards it. In order:
//   1. an address with too many refused posts this minute answers 503 before anything is read (the Task 45/47 counter);
//   2. the raw body with a 256 KB cap (413), before anything parses it;
//   3. the connection by its id, the one cross-client lookup (ruling 53): not a Calendly connection is 404; a client in Deleted is 200 with
//      nothing written (EN100: Calendly retries a non-2xx for 24 hours, then disables the webhook);
//   4. Calendly-Webhook-Signature: a header of the wrong shape is 401 before the signing key is read from Vault; then the timestamp within
//      3 minutes and the HMAC of "t.body" with this connection's own key, compared in constant time (401 otherwise, counted in step 1);
//   5. the event as a booking change (applyBooking: idempotent per invitee event); anything else, or a signed body we cannot read, is 200;
//   6. a change kicks the engine, so the confirmation goes out within the minute.
// A failure answers 500 and Calendly tries again. Logs hold codes and ids only: never the body, the token, the key or the signature.
export const maxDuration = 20;

const MAX_BODY = 262_144;
const CONNECTION_ID = /^[1-9][0-9]{0,17}$/;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request, context: RouteContext<"/api/hooks/calendly/[connectionId]">) {
  let clientId: number | undefined;
  try {
    const { connectionId } = await context.params;
    const address = `calendly:${connectionId}`;
    if (hookBlocked(address)) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
    const raw = await readEvent(request, MAX_BODY);
    if (raw === null) return reply(413);
    if (!CONNECTION_ID.test(connectionId)) return reply(404);
    const admin = createAdminSupabase();
    const { data: found, error } = await admin.from("connections").select("client_id, provider, clients(deleted_at)").eq("id", Number(connectionId)).maybeSingle();
    if (error) throw new DbError("find the connection", error.code);
    if (!found || found.provider !== "calendly") return reply(404);
    if (found.clients?.deleted_at != null) return reply(200);
    clientId = found.client_id;

    const signature = request.headers.get("calendly-webhook-signature");
    const refuse = () => {
      hookRefused(address);
      return reply(401);
    };
    if (!signatureShape(signature)) return refuse();
    const db = scopedDb(admin, found.client_id);
    const secret = await calendlySecret(db, found.client_id);
    if (!secret || !verifyCalendly(signature, raw, secret.signingKey, Math.floor(Date.now() / 1000)).ok) return refuse();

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
    console.error("calendly event failed", { code: failureCode(error), clientId });
    return reply(500);
  }
}

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
