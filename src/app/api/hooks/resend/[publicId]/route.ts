import { DbError } from "@/lib/automation/errors";
import { readEvent, receiveResendEvent } from "@/lib/connectors/resend/webhook";
import { noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// Resend's webhook for one client's own account (engine Task 58, EN139, EN140): POST /api/hooks/resend/<public id>, the address the
// webhook was made with in the client's Resend account. The body is read with a 64 KB cap [A]; the endpoint must be a Resend one; a client
// in Deleted answers 200 and nothing is written (EN100: Resend would retry and then switch the webhook off); the Svix signature is checked
// with this endpoint's own secret before anything is written (else 401). Outside the proxy's session check (src/proxy.ts): the signature
// guards it. The body and the secret are never logged; logs hold codes and ids only. Never cached.
export const maxDuration = 20;

const PUBLIC_ID = /^[A-Za-z0-9_-]{24}$/;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

async function receive(request: Request, context: RouteContext<"/api/hooks/resend/[publicId]">) {
  let clientId: number | undefined;
  try {
    const raw = await readEvent(request);
    if (raw === null) return reply(413);
    const { publicId } = await context.params;
    if (!PUBLIC_ID.test(publicId)) return reply(404);
    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53): the endpoint and its client by the public id; everything after it is that client's only
    const { data, error } = await admin.from("webhook_endpoints").select("id, client_id, preset, direction, enabled, clients(deleted_at)").eq("public_id", publicId).maybeSingle();
    if (error) throw new DbError("find the endpoint", error.code);
    if (!data || data.preset !== "resend" || data.direction !== "in") return reply(404);
    // a client in Deleted, or an endpoint switched off (as /api/hooks/in/ does, review M4): nothing is written
    if (data.clients?.deleted_at != null || !data.enabled) return reply(200);
    clientId = data.client_id;
    // Task 89 (review I2): a signed delivery that does not match this endpoint's secret counts toward "webhooks failing"; a match clears it
    const onCheck = (matched: boolean) => noteWebhook("resend", String(data.client_id), !matched);
    return reply(await receiveResendEvent(scopedDb(admin, data.client_id), data.id, request.headers, raw, Math.floor(Date.now() / 1000), onCheck));
  } catch (error) {
    console.error("resend event failed", { code: failureCode(error), clientId });
    return reply(500); // Resend tries again (row 31)
  }
}

// A delivery that fails inside the app counts toward the health check's "webhooks failing" problem (Task 89); refusals are reported above.
export const POST = watched("resend", receive);

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
