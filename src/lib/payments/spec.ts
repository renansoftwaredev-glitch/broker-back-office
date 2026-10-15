// The payment steps and triggers (engine Task 24). Core steps that need a payment provider: the client's default provider, never a
// connector of their own. No server imports: the builder reads this file too.
import { z } from "zod";
import { dollars } from "@/lib/automation/conditions";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";
import { MAX_VALUE_CENTS } from "@/lib/money";

const AMOUNT = "Choose the deal's value, a percent of it, the invoice total or an amount";
const PERCENT = "Enter a percent from 1 to 100";
// Staff-entered amounts only, never an AI's (CW-1.1): the deal's value, a percent of it (a deposit, Task 35: in basis points, 30% = 3000,
// rounded half up to the cent), the run's invoice total, or a fixed amount in cents.
const payAmount = z.union(
  [
    z.literal("deal_value"),
    z.literal("invoice_total"),
    z.strictObject({ cents: z.number(AMOUNT).int("Enter an amount like 500 or 500.50").min(1, "Enter an amount above $0").max(MAX_VALUE_CENTS, "That is too large") }),
    z.strictObject({ deal_percent_bp: z.number(PERCENT).int(PERCENT).min(100, PERCENT).max(10_000, PERCENT) }),
  ],
  AMOUNT,
);
export type PayAmount = z.infer<typeof payAmount>;

const amountWords = (amount: PayAmount) =>
  amount === "deal_value" ? "the deal's value" : amount === "invoice_total" ? "the invoice total" : "deal_percent_bp" in amount ? `${amount.deal_percent_bp / 100}% of the deal's value` : dollars(amount.cents);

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
];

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

// Subjects: the invoice (a workflow for invoices runs once per invoice), or its contact.
const paymentTrigger = (kind: string, label: string, sentence: string) =>
  defineTrigger({ kind, connector: "core", label, subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => sentence });

export const paymentTriggers: TriggerSpec[] = [
  paymentTrigger("payment.received", "Payment received", "A payment is received"),
  paymentTrigger("payment.failed", "Payment failed", "A payment fails"),
  paymentTrigger("payment.refunded", "Payment refunded", "A payment is refunded"),
  paymentTrigger("invoice.paid", "Invoice paid", "An invoice is paid in full"),
  paymentTrigger("invoice.sent", "Invoice sent", "An invoice is sent"),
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
  defineTrigger({ kind: "estimate.accepted", connector: "core", label: "Estimate accepted", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "A customer accepts an estimate" }),
  defineTrigger({ kind: "estimate.declined", connector: "core", label: "Estimate declined", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "A customer declines an estimate" }),
  defineTrigger({ kind: "estimate.expired", connector: "core", label: "Estimate expired", subjects: ["invoice", "contact"], params: z.strictObject({}), fields: [], describe: () => "An estimate passes its valid-until day unanswered" }),
];
