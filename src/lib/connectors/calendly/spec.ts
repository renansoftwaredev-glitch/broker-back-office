// Calendly (engine Task 48): bookings on a client's Calendly pages come in as appointments through a webhook in the client's Calendly
// account. An owner or admin pastes a personal access token (Vault only, never shown again); the app adds one webhook subscription with a
// signing key of its own. No server imports: the Connections card reads this file. Facts (read 2026-10-15):
//  * developer.calendly.com/receive-data-from-scheduled-events-in-real-time-with-webhook-subscriptions: POST /webhook_subscriptions with
//    url, events, organization, scope (user or organization); any member may use scope "user" for their own events.
//  * developer.calendly.com/openapi/calendly-api.yaml: signing_key (optional) on create; organization required even for scope "user";
//    201 { resource: { uri, callback_url, state } }; 409 "already exists"; DELETE /webhook_subscriptions/{uuid} answers 204; GET /users/me
//    gives resource.uri and resource.current_organization; the invitee carries uri, email, name, first_name, last_name,
//    text_reminder_number, rescheduled, old_invitee, new_invitee and scheduled_event { uri, name, start_time, end_time }.
//  * developer.calendly.com/api-docs/overview/webhooks/webhook-signatures: Calendly-Webhook-Signature "t=<unix>,v1=<hex>", HMAC-SHA256
//    of "<t>.<body>" with the signing key; reject a timestamp outside 3 minutes.
//  * developer.calendly.com/docs/api-guides/see-how-webhook-payloads-change-when-invitees-reschedule-events: a reschedule fires both
//    invitee.canceled (rescheduled true) and invitee.created (old_invitee set), in no stated order.
//  * developer.calendly.com/api-docs/overview/webhooks/webhook-errors: a non-2xx is retried for 24 hours, then the webhook is disabled.
//  * developer.calendly.com/api-docs/overview/rate-limits: 500 requests per user a minute on paid plans, 50 on Free; 429 with
//    X-RateLimit-Reset (no Retry-After). The app makes 2 to 4 calls per Connect and 1 per Disconnect.
//  * calendly.com/help/calendly-api-overview (via search): webhooks need a paid plan.
import type { ConnectorCard } from "@/lib/automation/catalog";

// A personal access token is a JWT: base64url parts joined by dots. No page gives a length: 20 to 4,096 characters [A].
export const CALENDLY_TOKEN = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;
export const CALENDLY_TOKEN_MAX = 4_096;

export const CALENDLY_EVENTS = ["invitee.created", "invitee.canceled"] as const;
export const CALENDLY_TOLERANCE_SEC = 180;

export const calendlyCard: ConnectorCard = {
  key: "calendly",
  label: "Calendly",
  does:
    "Brings bookings made on your Calendly pages in as appointments, so your reminder and follow-up workflows run for them. A new invitee becomes a contact. Cancelled and moved bookings follow.",
  outsideWait:
    "First: webhooks need a paid Calendly plan. In Calendly, open Integrations & apps, then API & webhooks, and make a personal access token. Only bookings on the pages of the person who makes the token come in.",
  billedBy: "Calendly bills its own plan. This app charges nothing for this.",
  afterDisconnect: "Disconnected. We asked Calendly to remove our webhook and deleted the saved token. To be sure, delete the token in Calendly too.",
};

// Funding offer policy and the gate: a booking records no consent, so no workflow texts an invitee until they agree to texts.
export const CALENDLY_TEXTS = "Invitees get no texts from your workflows until they agree to texts.";

// The card's status for a connection whose webhook Calendly would not add (connectCalendly).
export const CALENDLY_INVALID_WORDS: Readonly<Record<string, string>> = {
  CALENDLY_WEBHOOK_REFUSED: "Calendly would not add the webhook, so no bookings come in. Webhooks need a paid Calendly plan: check it, then connect again.",
  // the daily check (fix round 1, I2)
  CALENDLY_WEBHOOK_DISABLED: "Calendly stopped sending bookings to us. Connect again to turn it back on.",
  CALENDLY_TOKEN_REVOKED: "Calendly no longer accepts the saved token. Make a new one and connect again.",
};
