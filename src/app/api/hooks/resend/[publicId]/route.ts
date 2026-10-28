import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { readEvent, receiveResendEvent } from "@/lib/connectors/resend/webhook";
import { failedInside, noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// Resend's webhook for one client's own account (engine Task 58, EN139, EN140): POST /api/hooks/resend/<public id>, the address the
// webhook was made with in the client's Resend account. The body is read with a 64 KB cap [A]. Task 92 (no oracle): an address that
// reaches no live Resend endpoint gets one answer, 200 with nothing written or counted: an id of the wrong shape, no endpoint, another
// kind of endpoint, one switched off (review M4), one whose secret is gone, and a client in Deleted (EN100: Resend would retry and then
// switch the webhook off). Then the Svix signature is checked with this endpoint's own secret before anything is written (else 401).
// Outside the proxy's session check (src/proxy.ts): the signature guards it. The body and the secret are never logged; logs hold codes and
// ids only. Never cached. Health: a failure counts under "app" (watched()); only this route's own answer to a well-signed delivery clears
// it (Task 92, the Task 89 re-review 2 R2-1 shape: the 200s above never do). Task R6d-3: the same webhook also posts email.received (a reply
// to the client's reply subdomain), read through Resend's Receiving API inside the 20 seconds (connectors/resend/inbound.ts).
export const maxDuration = 20;

const PUBLIC_ID = /^[A-Za-z0-9_-]{24}$/;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
const nothingHere = () => reply(200); // Task 92: the one answer of an address that reaches no live endpoint

async function receive(request: Request, context: RouteContext<"/api/hooks/resend/[publicId]">) {
  let clientId: number | undefined;
  try {
    const raw = await readEvent(request);
    if (raw === null) return reply(413);
    const { publicId } = await context.params;
    if (!PUBLIC_ID.test(publicId)) return nothingHere();
    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the endpoint and its client by the public id; everything after it is that client's only
    const { data, error } = await admin.from("webhook_endpoints").select("id, client_id, preset, direction, enabled, clients(deleted_at)").eq("public_id", publicId).maybeSingle();
    if (error) throw new DbError("find the endpoint", error.code);
    if (!data || data.preset !== "resend" || data.direction !== "in" || data.clients?.deleted_at != null || !data.enabled) return nothingHere();
    clientId = data.client_id;
    // Task 89 (review I2): a signed delivery that does not match this endpoint's secret counts toward "webhooks failing"; a match clears it
    let matched = false;
    const onCheck = (ok: boolean) => {
      matched = ok;
      noteWebhook("resend", String(data.client_id), !ok);
    };
    // Task R6d-3: a reply (email.received) is read with the client's key; a stored one resumes or stops runs within the minute
    const inbound = { clientId: data.client_id, onReply: kickEngine };
    const status = await receiveResendEvent(scopedDb(admin, data.client_id), data.id, request.headers, raw, Math.floor(Date.now() / 1000), onCheck, inbound);
    if (status === null) return nothingHere(); // its secret is gone
    if (matched && status === 200) noteWebhook("resend", "app", false); // its own 200 to a well-signed delivery clears the "app" streak (R2-1)
    return reply(status);
  } catch (error) {
    const code = failureCode(error);
    console.error("resend event failed", { code, clientId });
    return failedInside(code, reply, { provider: "resend", clientId }); // Resend tries again (row 31), unless a retry would fail the same way (Task 92, C81: 200)
  }
}

// A delivery that fails inside the app counts toward the health check's "webhooks failing" problem (Task 89); refusals are reported above.
export const POST = watched("resend", receive, false);

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
