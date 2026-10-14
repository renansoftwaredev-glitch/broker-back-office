import { DbError } from "@/lib/automation/errors";
import { stripeClient } from "@/lib/connectors/stripe/client";
import { applyPlatformEvent } from "@/lib/connectors/stripe/platform";
import { readEvent } from "@/lib/connectors/resend/webhook";
import { noteWebhook, watched } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";

// Trifecta's own Stripe account's webhook (engine Task 25): POST /api/hooks/stripe/platform, a Snapshot destination on the pinned API
// version (EN161) for the account's own events (@self). The raw body is read with a 1 MB cap (carry 3; Stripe's events are a few KB) and
// the Stripe-Signature is checked on exactly that text with the SDK's 5-minute tolerance (verify rows 1–2) before anything else: 400 on
// a bad or missing signature, nothing written. A delivered event id is applied once (private.stripe_events); the object is re-fetched
// before any write (platform.ts). A failure answers 500 and Stripe tries again (up to 3 days live, verify row 3). Outside the proxy's
// session check (src/proxy.ts): the signature guards it. The body, the secret and Stripe's messages are never logged. Never cached.
export const maxDuration = 20;

const MAX_EVENT_BYTES = 1_048_576; // carry 3
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

async function receive(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) return reply(503); // not set up: Stripe tries again later
  let eventId: string | undefined;
  try {
    const raw = await readEvent(request, MAX_EVENT_BYTES);
    if (raw === null) return reply(413);
    const signature = request.headers.get("stripe-signature");
    if (!signature) return reply(400);
    const stripe = stripeClient();
    let event;
    try {
      event = stripe.webhooks.constructEvent(raw, signature, secret);
    } catch {
      noteWebhook("stripe", "platform", true); // signed, and the signature does not match this endpoint's secret (Task 89, review I2)
      return reply(400);
    }
    noteWebhook("stripe", "platform", false);
    eventId = event.id;
    if (!/^evt_[A-Za-z0-9]{1,250}$/.test(event.id)) return reply(400);
    const admin = createAdminSupabase();
    const { data: seen, error } = await admin.rpc("stripe_event_seen", { p_event_id: event.id });
    if (error) throw new DbError("check the event", error.code);
    if (seen) return reply(200); // a duplicate delivery (verify row 6)
    await applyPlatformEvent(admin, stripe, event);
    const { error: doneError } = await admin.rpc("stripe_event_done", { p_event_id: event.id });
    if (doneError) throw new DbError("mark the event", doneError.code);
    return reply(200);
  } catch (error) {
    console.error("stripe platform event failed", { code: failureCode(error), eventId });
    return reply(500);
  }
}

// A delivery that fails inside the app counts toward the health check's "webhooks failing" problem (Task 89); refusals are reported above.
export const POST = watched("stripe", receive);

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
