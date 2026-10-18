// The payment steps and triggers (engine Task 24). Core steps that need a payment provider: the client's default provider, never a
// connector of their own. No server imports: the builder reads this file too.
import { z } from "zod";
import { dollars } from "@/lib/automation/conditions";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";
import { MAX_VALUE_CENTS } from "@/lib/money";

const AMOUNT = "Choose the deal's value, a percent of it, the deposit, the invoice total or an amount";
const PERCENT = "Enter a percent from 1 to 100";
// Staff-entered amounts only, never an AI's (CW-1.1): the deal's value, a percent of it (a deposit, Task 35: in basis points, 30% = 3000,
// rounded half up to the cent), the deposit set in the payment settings and capped by the state (Task 100b, deposit-caps.ts), the run's
// invoice total, or a fixed amount in cents.
const payAmount = z.union(
  [
    z.literal("deal_value"),
    z.literal("deposit"),
    z.literal("invoice_total"),
    z.strictObject({ cents: z.number(AMOUNT).int("Enter an amount like 500 or 500.50").min(1, "Enter an amount above $0").max(MAX_VALUE_CENTS, "That is too large") }),
    z.strictObject({ deal_percent_bp: z.number(PERCENT).int(PERCENT).min(100, PERCENT).max(10_000, PERCENT) }),
  ],
  AMOUNT,
);
export type PayAmount = z.infer<typeof payAmount>;

const amountWords = (amount: PayAmount) =>
  amount === "deal_value" ? "the deal's value" : amount === "deposit" ? "the deposit in the payment settings" : amount === "invoice_total" ? "the invoice total" : "deal_percent_bp" in amount ? `${amount.deal_percent_bp / 100}% of the deal's value` : dollars(amount.cents);

/** A pay amount's cents: a percent of the deal's value is rounded half up to the cent (Task 35's deposit). */
export const percentOf = (cents: number, bp: number) => Math.floor((cents * bp + 5000) / 10_000);
const clip = (value: string, max = 40) => (value.length > max ? `${value.slice(0, max)}…` : value);

export const paymentActions: ActionSpec[] = [
  // A hosted link from the client's default provider (card numbers never touch Trifecta). The step key is the provider's idempotency key,
  // so a retry finds the same link; {{invoice.pay_link}} reads it in the steps after (vars.pay_link; none for a status-only client, EN10).
  defineAction({
    kind: "payment.create_link",
    connector: "core",
    group: "Payments",
    label: "Create a payment link",
    params: z.strictObject({
      amount: payAmount,
      description: z.string("Enter what it is for").refine((value) => value.trim() !== "", "Enter what it is for").max(200, "Use 200 characters or fewer"),
    }),
    delivery: "idempotent_key",
    needs: "payment_provider",
    defaultOnFail: "task",
    fields: [
      { key: "amount", label: "Amount", input: "pay_amount" },
      { key: "description", label: "What it is for", input: "text", help: "The customer sees it on the payment page. Use {{invoice.pay_link}} in a later message to send the link." },
    ],
    describe: ({ amount, description }) => `Create a payment link for ${amountWords(amount)}: "${clip(description)}"`,
  }),
  // A refund of the run's invoice's payment, through its provider, where the provider refunds (CAPABILITIES). Workflows are published by
  // owners and admins only.
  defineAction({
    kind: "payment.refund",
    connector: "core",
    group: "Payments",
    label: "Refund the payment",
    params: z.strictObject({}),
    delivery: "idempotent_key",
    needs: "payment_provider",
    defaultOnFail: "task",
    fields: [],
    describe: () => "Refund the invoice's payment in full",
  }),
  // Task 36: the run's estimate (the run's own when it runs for one, else the newest draft or open one of its deal, else of its contact),
  // sent with its /e/ link through the send gate, by email or text (it can text, so it is declared a text: the purpose and call-trigger
  // checks apply, progress.md carry l.67). A funding client's goes by email only (the funding offer policy); the words are fixed, with no
  // amount (the page shows it), so nothing staff type reaches the customer here.
  defineAction({
    kind: "estimate.send",
    connector: "core",
    group: "Payments",
    label: "Send an estimate",
    params: z.strictObject({ channel: z.enum(["email", "sms"], "Choose email or text") }),
    delivery: "at_most_once",
    sends: "sms",
    defaultOnFail: "task",
    fields: [{ key: "channel", label: "Send by", input: "select", options: ["email", "sms"], help: "The customer gets the estimate's page, where they accept or decline it. A funding client's estimate goes by email." }],
    describe: (params) => `Send the estimate by ${(params as { channel?: string } | null)?.channel === "sms" ? "text" : "email"}`,
  }),
  // Task 37: a subscription at its provider (the run's own: the event's, else its invoice's, else the contact's newest running one) ended at
  // the end of the period it is paid for, or now; "older_active" ends every other running plan of the contact at the same provider that
  // started there before this one, add-ons too, so an upgrade ends the old plan (GHL row M16). Each subscription is cancelled at the provider once, however often the step runs.
  // Task 101: "replaced" ends only the plan this one replaces: the contact's older running plan at the same provider of the same product;
  // no older plan ends nothing (NO_OTHER_SUBSCRIPTION); anything else (another product, two of it, a product not known) makes a task for
  // a person (PLAN_UNCLEAR, fix round 1 I-2), never a guess.
  defineAction({
    kind: "payment.cancel_subscription",
    connector: "core",
    group: "Payments",
    label: "Cancel the subscription",
    params: z.strictObject({
      at_period_end: z.boolean("Choose when it ends").default(true),
      which: z.enum(["this", "older_active", "replaced"], "Choose which subscription").default("this"),
    }),
    delivery: "idempotent_key",
    needs: "payment_provider",
    defaultOnFail: "task",
    fields: [
      {
        key: "which",
        label: "Which subscription",
        input: "select",
        options: ["this", "replaced", "older_active"],
        help: "Subscriptions live at the payment provider (Stripe), which charges the saved card. The plan this replaces is the contact's older running plan of the same product; when that is not clear (another product, or more than one), a task asks a person which to end. Older plans of the same contact means every other running plan of this contact at that provider that started before this one, add-ons too. Repeating invoices are not subscriptions: stop those on the contact's page.",
      },
      { key: "at_period_end", label: "Let it run to the end of the period already paid", input: "checkbox", checked: true, help: "Untick it to end it now." },
    ],
    describe: ({ at_period_end, which }) =>
      `${which === "older_active" ? "Cancel the contact's other subscriptions" : which === "replaced" ? "Cancel the plan this one replaces" : "Cancel the subscription"} ${at_period_end ? "at the end of the period paid" : "now"}`,
  }),
  // Task 37: the run's open invoice tried again. A provider that keeps the customer's card (Stripe) charges it again under the step's key;
  // any other provider, or an invoice with no provider, gets its pay link again, by the channel the step names (it can text, so it is
  // declared a text: the purpose and call-trigger checks apply). A funding client's goes by email only (the funding offer policy). The
  // words are fixed, with no amount (the page shows it).
  defineAction({
    kind: "payment.retry",
    connector: "core",
    group: "Payments",
    label: "Try the payment again",
    params: z.strictObject({ channel: z.enum(["email", "sms"], "Choose email or text").default("email") }),
    delivery: "at_most_once", // a message is sent at most once; the card's charge (step.ts) is keyed (idempotent_key)
    sends: "sms",
    defaultOnFail: "task",
    fields: [
      {
        key: "channel",
        label: "When the card cannot be charged here, send the pay link by",
        input: "select",
        options: ["email", "sms"],
        help: "Stripe charges the saved card again. Other providers keep no card, so the customer gets the invoice's pay link again. A funding client's goes by email.",
      },
    ],
    describe: ({ channel }) => `Try the payment again (or send the pay link by ${channel === "sms" ? "text" : "email"})`,
  }),
];

/** What "Try the payment again" sends when the card cannot be charged here (Task 37): fixed words with the invoice's number and its
 *  provider's pay page ("pay"), or its own page when it has none ("page"), no amount. */
export const RETRY_TEXTS = {
  pay: {
    sms: { body: "{{business.name}}: your payment for invoice {{invoice.number}} did not go through. You can pay it here: {{invoice.pay_link}}" },
    email: {
      subject: "Your payment to {{business.name}} did not go through",
      body: `Hello,

Your payment for invoice {{invoice.number}} did not go through. You can pay it here: {{invoice.pay_link}}

If you already paid, reply to this email and we will check.

{{business.name}}`,
    },
  },
  page: {
    sms: { body: "{{business.name}}: your payment for invoice {{invoice.number}} did not go through. You can see and pay it here: {{invoice.link}}" },
    email: {
      subject: "Your payment to {{business.name}} did not go through",
      body: `Hello,

Your payment for invoice {{invoice.number}} did not go through. You can see and pay it here: {{invoice.link}}

If you already paid, reply to this email and we will check.

{{business.name}}`,
    },
  },
} as const;

/** What "Send an estimate" sends (Task 36): fixed words with the estimate's number and its page. */
export const ESTIMATE_TEXTS = {
  sms: { body: "{{business.name}}: here is estimate {{estimate.number}}. See it and accept or decline it here: {{estimate.link}}" },
  email: {
    subject: "Estimate {{estimate.number}} from {{business.name}}",
    body: `Hello,

Here is estimate {{estimate.number}}. See it, and accept or decline it, here: {{estimate.link}}

{{business.name}}`,
  },
} as const;

const DAYS_BEFORE = "Use a whole number of days from 7 to 60";
const SUBSCRIPTION_INTERVALS = ["day", "week", "month", "year"] as const;
const INTERVAL_WORDS = { day: "daily", week: "weekly", month: "monthly", year: "yearly" } as const;

// Subjects: the invoice (a workflow for invoices runs once per invoice), or its contact.
const paymentTrigger = (kind: string, label: string, sentence: string) =>
  defineTrigger({ kind, connector: "core", label, subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => sentence });

export const paymentTriggers: TriggerSpec[] = [
  paymentTrigger("payment.received", "Payment received", "A payment is received"),
  paymentTrigger("payment.failed", "Payment failed", "A payment fails"),
  paymentTrigger("payment.refunded", "Payment refunded", "A payment is refunded"),
  paymentTrigger("invoice.paid", "Invoice paid", "An invoice is paid in full"),
  // Task 101 (C101, EN248): include_open also starts it, once per invoice, for the invoices already sent and still open (due today or
  // later) when it is switched on (private.invoice_catch_up_sweep, hourly, in the 2 days after the switch-on); a workflow for invoices only
  defineTrigger({
    kind: "invoice.sent",
    connector: "core",
    label: "Invoice sent",
    subjects: ["invoice", "contact"],
    params: z.strictObject({ include_open: z.literal(true).optional() }),
    fields: [{ key: "include_open", label: "When it is switched on, also start for invoices already sent and still open (a workflow for invoices only)", input: "checkbox" }],
    describe: ({ include_open }) => (include_open ? "An invoice is sent (and, when switched on, each invoice already open)" : "An invoice is sent"),
  }),
  // Task 26: the hourly sweep, once per invoice per local day after its due date (a missed Stripe event cannot lose a chase); and an
  // invoice voided or marked uncollectible at the provider (the chaser's goal)
  defineTrigger({ kind: "invoice.overdue", connector: "core", label: "Invoice overdue", subjects: ["invoice"], params: z.strictObject({}), fields: [], describe: () => "An invoice is past its due date (checked every hour)" }),
  defineTrigger({ kind: "invoice.voided", connector: "core", label: "Invoice voided", subjects: ["invoice"], params: z.strictObject({}), fields: [], describe: () => "An invoice is voided, here or at the payment provider" }),
  // Task 34a: the customer first opens the invoice's page (/i/)
  defineTrigger({ kind: "invoice.viewed", connector: "core", label: "Invoice viewed", subjects: ["invoice"], params: z.strictObject({}), fields: [], describe: () => "A customer opens an invoice for the first time" }),
  // Task 35: a repeating invoice makes its next invoice (the hourly sweep, on the client's local date); Trifecta then sends it by email
  defineTrigger({ kind: "invoice.created", connector: "core", label: "Repeating invoice made", subjects: ["invoice"], params: z.strictObject({}), fields: [], describe: () => "A repeating invoice makes its next invoice" }),
  // Task 36: an estimate is sent, answered on its page, or passes its valid-until day (the hourly sweep, on the client's local date)
  defineTrigger({ kind: "estimate.sent", connector: "core", label: "Estimate sent", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "An estimate is sent" }),
  // Task 101: the customer first opens the estimate's page (/e/), once per estimate, only after the page loaded in a browser (a scanner's GET
  // counts nothing) and while it is still open
  defineTrigger({ kind: "estimate.viewed", connector: "core", label: "Estimate viewed", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "A customer opens an estimate for the first time" }),
  defineTrigger({ kind: "estimate.accepted", connector: "core", label: "Estimate accepted", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "A customer accepts an estimate" }),
  defineTrigger({ kind: "estimate.declined", connector: "core", label: "Estimate declined", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "A customer declines an estimate" }),
  defineTrigger({ kind: "estimate.expired", connector: "core", label: "Estimate expired", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "An estimate passes its valid-until day unanswered" }),
  // Task 37: a subscription at the provider starts (first seen running: trialing or active), is cancelled, or renews in 3 days (the hourly
  // sweep, on the client's local date, once per renewal). Each run carries the subscription ({{event.renews_on}}: the day in words).
  defineTrigger({
    kind: "subscription.created", connector: "core", label: "Subscription started", subjects: ["contact"], vars: ["subscription_id"], params: z.strictObject({}), fields: [],
    help: "A subscription at the payment provider (Stripe) starts. Repeating invoices are a different thing: they start nothing here.",
    describe: () => "A subscription starts",
  }),
  defineTrigger({ kind: "subscription.cancelled", connector: "core", label: "Subscription cancelled", subjects: ["contact"], vars: ["subscription_id"], params: z.strictObject({}), fields: [], describe: () => "A subscription is cancelled" }),
  // Task 100b: {{event.amount}} (none for a funding or credit-repair client, EN10) and {{event.frequency}} ("every year"), which a renewal
  // reminder states (California AB 2863)
  defineTrigger({
    kind: "subscription.charge_upcoming", connector: "core", label: "Subscription renews soon", subjects: ["contact"], vars: ["subscription_id", "renews_on", "amount", "frequency"], params: z.strictObject({}), fields: [],
    help: "3 days before each renewal, checked every hour. {{event.renews_on}} is the day, in words; {{event.amount}} the plan's amount; {{event.frequency}} how often it renews.",
    describe: () => "A subscription renews in 3 days",
  }),
  // Task 100b: a renewal notice days_before (7 to 60) days ahead (the hourly sweep, once per renewal), for every plan or one interval: an
  // annual plan's notice 15 to 45 days ahead in California, 5 to 30 in Massachusetts, 30 to 60 in Utah (template research 1.9)
  defineTrigger({
    kind: "subscription.renewal_notice", connector: "core", label: "Subscription renewal notice", subjects: ["contact"], vars: ["subscription_id", "renews_on", "amount", "frequency"],
    params: z.strictObject({
      days_before: z.number(DAYS_BEFORE).int(DAYS_BEFORE).min(7, DAYS_BEFORE).max(60, DAYS_BEFORE),
      interval: z.enum(SUBSCRIPTION_INTERVALS, "Choose how often the plan renews").optional(),
    }),
    fields: [
      { key: "days_before", label: "Days before the renewal", input: "number", min: 7, max: 60, unit: "days", help: "Checked every hour. An annual plan's notice is often due 30 days ahead." },
      { key: "interval", label: "Only plans that renew every (optional)", input: "select", options: [...SUBSCRIPTION_INTERVALS], help: "Empty sends it for every plan." },
    ],
    help: "{{event.renews_on}} is the day, in words; {{event.amount}} the plan's amount; {{event.frequency}} how often it renews.",
    describe: ({ days_before, interval }) => `A ${interval ? `${INTERVAL_WORDS[interval]} ` : ""}subscription renews in ${days_before} days`,
  }),
];
