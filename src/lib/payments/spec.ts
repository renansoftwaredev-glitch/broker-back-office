// The payment steps and triggers (engine Task 24). Core steps that need a payment provider: the client's default provider, never a
// connector of their own. No server imports: the builder reads this file too.
import { z } from "zod";
import { dollars } from "@/lib/automation/conditions";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";
import { MAX_VALUE_CENTS } from "@/lib/money";

const AMOUNT = "Choose the deal's value, the invoice total or an amount";
// Staff-entered amounts only, never an AI's (CW-1.1): the deal's value, the run's invoice total, or a fixed amount in cents.
const payAmount = z.union(
  [
    z.literal("deal_value"),
    z.literal("invoice_total"),
    z.strictObject({ cents: z.number(AMOUNT).int("Enter an amount like 500 or 500.50").min(1, "Enter an amount above $0").max(MAX_VALUE_CENTS, "That is too large") }),
  ],
  AMOUNT,
);
export type PayAmount = z.infer<typeof payAmount>;

const amountWords = (amount: PayAmount) => (amount === "deal_value" ? "the deal's value" : amount === "invoice_total" ? "the invoice total" : dollars(amount.cents));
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
];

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
];
