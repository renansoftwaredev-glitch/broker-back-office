// Hard declines (Task 101, EN245 b): a card the bank refused for good. Retrying it is never right (Visa and Mastercard forbid retries on
// these, and Stripe does not retry them itself), so "Try the payment again" stops and the workflow asks for another card; every other
// decline is soft and keeps the retry ladder. From the providers' own documented codes, checked 2026-10-18:
//   Stripe: the hard decline codes Smart Retries never retries (https://docs.stripe.com/billing/revenue-recovery/smart-retries, "Hard
//   decline codes"), expired_card ("The customer needs to use another card", https://docs.stripe.com/declines/codes), and the issuer's
//   advice do_not_try_again ("you shouldn't use it again for the same transaction", https://docs.stripe.com/declines/card).
//   Authorize.net: response reason codes 4 (the card must be picked up), 6, 37 and 315 (the card number is invalid), 8 and 317 (the card
//   has expired) (https://developer.authorize.net/api/reference/responseCodes.html, read from its dist/json/responseCodes.json).
// A do-not-honor or generic decline is soft by both providers' documents (Stripe: "contact their card issuer"; it is not on the hard list).

export const STRIPE_HARD_DECLINES: ReadonlySet<string> = new Set([
  "incorrect_number",
  "lost_card",
  "pickup_card",
  "stolen_card",
  "revocation_of_authorization",
  "revocation_of_all_authorizations",
  "authentication_required",
  "highest_risk_level",
  "transaction_not_allowed",
  "expired_card",
]);
export const ANET_HARD_REASONS: ReadonlySet<number> = new Set([4, 6, 8, 37, 315, 317]);

/** Whether Stripe's decline is a hard one: its decline code is on the hard list, or the issuer advised not to try again. */
export const stripeCardUnusable = (declineCode: string | null | undefined, adviceCode: string | null | undefined): boolean =>
  adviceCode === "do_not_try_again" || (typeof declineCode === "string" && STRIPE_HARD_DECLINES.has(declineCode));

/** Whether Authorize.net's declined transaction's response reason code is a hard one. */
export const anetCardUnusable = (reasonCode: number | null | undefined): boolean => typeof reasonCode === "number" && ANET_HARD_REASONS.has(reasonCode);
