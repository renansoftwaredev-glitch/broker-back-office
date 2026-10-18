// Trifecta's own Stripe account (engine Task 25): the agency's billing of its clients. A client's subscription sets its billing status and
// its AI add-on; nothing here bills a client's usage (FR66, PR6: flat prices only). No server imports: the billing form reads this file.
// Facts from task-25-verify.md (checked 2026-10-13); rulings EN161–EN164.
import type Stripe from "stripe";
import { z } from "zod";
import type { ConnectorCard } from "@/lib/automation/catalog";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";
import type { BillingStatus } from "@/lib/hq/flags";

// EN161: stripe 23.0.0 pins this version (verify rows 22–23); the webhook destination is made with the same one and the Snapshot payload.
export const STRIPE_API_VERSION = "2026-09-30.endive";

// The events the platform webhook acts on (brief; EN162 adds the async success of a delayed payment method). docs/go-live.md 11 (d) lists
// them for the destination, kept equal by tests/unit/docs/go-live-lists.test.ts.
export const PLATFORM_EVENTS = [
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
] as const;

// A subscription's status in the four billing words (verify row 40). `incomplete` (the first payment is still being made) and any status
// Stripe adds later change nothing: null (EN163).
const STATUS_WORDS: Readonly<Record<string, BillingStatus>> = {
  active: "active",
  trialing: "active",
  past_due: "past_due",
  unpaid: "past_due",
  paused: "paused",
  canceled: "canceled",
  incomplete_expired: "canceled",
};
export const stripeStatusWord = (status: string): BillingStatus | null => (Object.hasOwn(STATUS_WORDS, status) ? STATUS_WORDS[status]! : null);

export type AiAddon = "growth" | "unlimited";
export const isAiAddon = (value: string | null | undefined): value is AiAddon => value === "growth" || value === "unlimited";

// The AI add-on: the `trifecta_addon` metadata of the subscription's items' prices (ai_growth, ai_unlimited; verify row 38). Unlimited wins
// over Growth; any other value is ignored. The caller reads every item first when Stripe pages them (row 39).
export function stripeAddon(subscription: Stripe.Subscription): AiAddon | null {
  const values = new Set((subscription.items?.data ?? []).map((item) => item.price?.metadata?.trifecta_addon));
  if (values.has("ai_unlimited")) return "unlimited";
  if (values.has("ai_growth")) return "growth";
  return null;
}

// The billing form (agency owners and admins): the client's AI add-on as Stripe has it, in words. The prices are Renan's Stripe data,
// never written here.
export const addonWords = (addon: AiAddon | null): string => (addon === "unlimited" ? "AI add-on: Unlimited" : addon === "growth" ? "AI add-on: Growth" : "No AI add-on");
export const PROVIDERS_LINE = "Texts, calls and emails are billed to the client by its own providers, not by Trifecta.";

// A Stripe customer id as the billing form takes it.
export const CUSTOMER_ID = /^cus_[A-Za-z0-9]{1,250}$/;

// ---------------------------------------------------------------- the agency's dunning (AW 7.3)

// The step and the trigger of the agency's own client for alerts (Task 21's agencies.alert_client_id): a client's subscription payment
// failed (billing_from_stripe, once per invoice attempt), and the failed invoice's own pay link for the email (EN164: Stripe's
// hosted_invoice_url, where the client pays and updates the card; a portal session's link is short-lived, verify row 47).
export const stripeActions: ActionSpec[] = [
  defineAction({
    kind: "stripe.invoice_pay_link",
    connector: "core",
    group: "Payments",
    label: "Get the failed invoice's pay link",
    params: z.strictObject({}),
    delivery: "idempotent_key", // a read: safe to repeat
    defaultOnFail: "task",
    fields: [],
    describe: () => "Get the pay link of the client's failed subscription invoice for the next email (the agency's own client only)",
  }),
];

export const stripeTriggers: TriggerSpec[] = [
  defineTrigger({
    kind: "agency.payment_failed",
    connector: "core",
    label: "Agency subscription payment failed",
    subjects: ["contact"],
    params: z.strictObject({}),
    fields: [],
    describe: () => "A client's subscription payment to the agency fails",
  }),
  // Task 101: a client's subscription payment to the agency went through (billing_payment_received, once per Stripe invoice); internal:
  // the agency's own client for alerts only. The dunning ends on it.
  defineTrigger({
    kind: "agency.payment_received",
    connector: "core",
    label: "Agency subscription payment received",
    subjects: ["contact"],
    params: z.strictObject({}),
    fields: [],
    describe: () => "A client's subscription payment to the agency goes through",
  }),
];

// ---------------------------------------------------------------- Stripe Connect: the client's own Stripe account (Task 26)

// A client connects the Stripe account it already has through Stripe's OAuth (EN28 11, EN168: the only documented way to attach an
// existing Standard account; Stripe calls OAuth "not recommended for new platforms", task-26-verify.md row 2). Every link, invoice and
// refund is made on that account (Stripe-Account header, direct charges): the client pays Stripe's fees to Stripe and Trifecta sets no
// application fee anywhere (FR66, PR5; rows 40-42). Facts: task-26-verify.md (checked 2026-10-13).
export const stripeCard: ConnectorCard = {
  key: "stripe",
  label: "Stripe",
  does: "Takes card payments for this client's invoices and payment links on the client's own Stripe account.",
  // verify row 3: an account another platform controls cannot be connected; Stripe then asks for a new account
  outsideWait: "First: a Stripe account of the client's own. If another app made that account, Stripe asks you to make a new one here.",
  billedBy: "Card fees are charged by Stripe to your Stripe account. Trifecta takes no fee.",
  hiddenForPacks: ["funding", "credit-repair"], // EN3, A7: PY001
  afterDisconnect: "Disconnected. To remove Trifecta completely, check the connected apps in your Stripe dashboard.",
};

// The card's status for a connection Stripe stopped (account.application.deauthorized), or a disconnect that did not finish.
export const STRIPE_INVALID_WORDS: Readonly<Record<string, string>> = {
  STRIPE_DEAUTHORIZED: "Stripe access was removed in Stripe. Connect again to take payments.",
  STRIPE_HTTP_401: "Stripe access was removed in Stripe. Connect again to take payments.",
  STRIPE_DISCONNECTING: "Disconnecting did not finish. Select Disconnect again.",
};

// The events of the connected-accounts webhook destination (@accounts): the brief's list, EN168's four and Task 37's five subscription
// events (Release 3). docs/go-live.md 11 (d) lists them for the destination, kept equal by tests/unit/docs/go-live-lists.test.ts (C136).
export const CONNECT_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.voided",
  "invoice.marked_uncollectible",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
  "account.application.deauthorized",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
] as const;

// Where Stripe's OAuth page sends the owner back: the Connections page with ?connected=stripe or ?error=stripe_<kind>.
const RETURN_ERRORS = {
  stripe_state: "That Stripe sign-in expired or was already used, so nothing was saved. Select Connect Stripe to try again.",
  stripe_denied: "Stripe was not connected: access was not allowed on Stripe's page, so nothing was saved. Select Connect Stripe to try again.",
  stripe_failed: "Stripe did not finish connecting, so nothing was saved. Select Connect Stripe to try again.",
  stripe_not_allowed: "Stripe cannot be used for funding or credit repair clients, so nothing was saved.",
  stripe_in_use: "That Stripe account is already connected to another client here, so nothing was saved. Connect a different Stripe account.",
} as const;
export type StripeReturnError = keyof typeof RETURN_ERRORS;

export function stripeReturnNotice(query: { connected?: unknown; error?: unknown }): { kind: "status" | "alert"; text: string } | null {
  if (query.connected === "stripe") return { kind: "status", text: "Stripe connected." };
  if (typeof query.error === "string" && Object.hasOwn(RETURN_ERRORS, query.error)) return { kind: "alert", text: RETURN_ERRORS[query.error as StripeReturnError] };
  return null;
}
