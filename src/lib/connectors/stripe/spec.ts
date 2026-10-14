// Trifecta's own Stripe account (engine Task 25): the agency's billing of its clients. A client's subscription sets its billing status and
// its AI add-on; nothing here bills a client's usage (FR66, PR6: flat prices only). No server imports: the billing form reads this file.
// Facts from task-25-verify.md (checked 2026-10-13); rulings EN161–EN164.
import type Stripe from "stripe";
import { z } from "zod";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";
import type { BillingStatus } from "@/lib/hq/flags";

// EN161: stripe 23.0.0 pins this version (verify rows 22–23); the webhook destination is made with the same one and the Snapshot payload.
export const STRIPE_API_VERSION = "2026-09-30.endive";

// The events the platform webhook acts on (brief; EN162 adds the async success of a delayed payment method).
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
];
