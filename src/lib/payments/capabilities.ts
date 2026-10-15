// What each payment provider can do: one machine-readable matrix the screens and the engine read, so an action a provider cannot do is
// never offered (GHL parity "match" 2, "beat" 14). No server imports: client components read it. Each provider task fills its row from its
// own "Verify first" against the provider's official docs; until then a row is all false, so nothing unverified is offered.

export const PAYMENT_PROVIDERS = ["manual", "stripe", "square", "paypal", "authorize_net", "nmi", "quickbooks", "lawpay"] as const;
export type PaymentProviderKey = (typeof PAYMENT_PROVIDERS)[number];

export type Capabilities = {
  links: boolean;
  invoices: boolean;
  refunds: boolean;
  partialRefunds: boolean;
  recurring: boolean;
  offSessionRetry: boolean;
  cancelSubscription: boolean;
  tips: boolean;
  ach: boolean;
  methodLinks: boolean;
  estimates: boolean;
};

const NOTHING: Capabilities = {
  links: false,
  invoices: false,
  refunds: false,
  partialRefunds: false,
  recurring: false,
  offSessionRetry: false,
  cancelSubscription: false,
  tips: false,
  ach: false,
  methodLinks: false,
  estimates: false,
};

// tips (Task 34b, Verify first, checked 2026-10-15): false for every provider built. Stripe's hosted invoice page lets a customer view,
// pay and download an invoice and, if allowed, pay part of it, but takes no tip (docs.stripe.com/invoicing/hosted-invoice-page); its
// "customers choose what to pay" price cannot sit beside other lines on a payment link (docs.stripe.com/payment-links/create). Authorize.net's
// hosted form takes the amount from the token request, and no hostedPaymentSettings option lets the customer change it
// (developer.authorize.net/api/reference/features/accept-hosted.html). So no tip is offered, and a payment above the total is an overpayment
// (the team is told: src/lib/payments/record.ts), never a tip.
// Manual is a record of cash, a check or another offline payment: no link, no hosted invoice, nothing to refund through a provider.
export const CAPABILITIES: Record<PaymentProviderKey, Capabilities> = {
  manual: NOTHING,
  // Task 26, what Trifecta does through Stripe today (task-26-verify.md rows 33, 36, 38): links, hosted invoices, full and partial refunds.
  // Task 37 (Verify first 2026-10-15): subscriptions on the client's account are mirrored (recurring); a failed invoice is paid again off
  // session with the saved card ("Pay an invoice", POST /v1/invoices/:id/pay, off_session defaults to true;
  // https://docs.stripe.com/api/invoices/pay); a subscription is cancelled now or at its period's end (cancel_at_period_end;
  // https://docs.stripe.com/billing/subscriptions/cancel).
  stripe: { ...NOTHING, links: true, invoices: true, refunds: true, partialRefunds: true, recurring: true, offSessionRetry: true, cancelSubscription: true },
  square: NOTHING, // Task 39
  paypal: NOTHING, // Task 40
  // Task 41 (task-41-verify.md rows 8, 39-43): links and invoices through our /pay/ page and Authorize.net's hosted payment page; refunds
  // (a void before settlement, whole amount only; a refund, partial too, after it)
  // Task 37 (Verify first 2026-10-15): no saved card is kept (hosted page only), so no off-session retry: a failed payment gets its pay link
  // again. Authorize.net's own recurring billing (ARB) has a cancel request and subscription webhooks, but no documented retry of a failed
  // payment (developer.authorize.net/api/reference/features/recurring-billing.html); Trifecta makes no ARB subscriptions, so none is
  // mirrored and none is cancelled here.
  authorize_net: { ...NOTHING, links: true, invoices: true, refunds: true, partialRefunds: true },
  nmi: NOTHING, // Task 42
  quickbooks: NOTHING, // Task 54
  lawpay: NOTHING, // Task 44
};

// The providers by name, as the settings and the invoice rows say them.
export const PROVIDER_NAMES: Record<PaymentProviderKey, string> = {
  manual: "Manual (cash, check)",
  stripe: "Stripe",
  square: "Square",
  paypal: "PayPal",
  authorize_net: "Authorize.net",
  nmi: "NMI",
  quickbooks: "QuickBooks",
  lawpay: "LawPay",
};

export const isPaymentProvider = (key: string): key is PaymentProviderKey => (PAYMENT_PROVIDERS as readonly string[]).includes(key);

/** The buttons an invoice row of this provider may show: "Record a payment" always (cash or a check can pay any invoice), "Refund" only
 *  where the provider refunds. */
export function providerActions(key: string): ("record" | "refund")[] {
  return isPaymentProvider(key) && CAPABILITIES[key].refunds ? ["record", "refund"] : ["record"];
}
