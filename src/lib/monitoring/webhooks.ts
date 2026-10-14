// Provider webhook outcomes for the health check (engine Task 89, EN178; review I2, EN185). A route reports a refusal only once it knows
// the provider account and a real signature check against that account's own secret failed (noteWebhook(..., true)), and a delivery it
// accepted (noteWebhook(..., false)). Anonymous junk, unsigned posts and "not set up yet" are never reported. Twilio's and Resend's alert
// cannot be raised from outside (it takes the client's account ids and a wrong signature); Stripe's can, by anyone who posts a non-empty
// stripe-signature header, and so can Authorize.net's (its webhook address names only the connection's number, Task 41), and each
// "what to do" says how to tell (the provider's dashboard shows its own deliveries). watched() keeps the
// provider's "app" account: a 500 or a thrown error adds to it, a 2xx answer clears it (the accepted call above comes before processing).
// Twilio's routes answer 200 to junk too (Twilio retries nothing and shows the caller no error), so for them a 2xx clears nothing
// (`clears: false`) and each route clears the streak itself at its own success returns (noteWebhook(provider, "app", false); Task 93,
// task-89-re-review-2.md R2-1): an anonymous post can no longer hide an outage.
// Written after the answer (after()), so the provider never waits; outside a request (a test calling the route directly) straight away.
import "server-only";
import { after } from "next/server";
import { recordWebhookOutcome, type WebhookProvider } from "./record";

/** `account`: the client's id for Twilio, Resend and Authorize.net, "platform" or "connect" for Stripe's two endpoints. */
export function noteWebhook(provider: WebhookProvider, account: string, refused: boolean): void {
  const write = () => recordWebhookOutcome(provider, account, refused); // never rejects
  try {
    after(write);
  } catch {
    void write(); // after() outside a request scope
  }
}

export function watched<A extends unknown[]>(provider: WebhookProvider, handler: (...args: A) => Promise<Response>, clears = true): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    let status = 500; // a thrown error is a delivery that failed inside the app
    try {
      const response = await handler(...args);
      status = response.status;
      return response;
    } finally {
      // the routes' own "failed inside" answer counts; a 2xx clears it; anything else (a refusal, 503 "not set up yet") leaves it
      if (status === 500) noteWebhook(provider, "app", true);
      else if (clears && status >= 200 && status < 300) noteWebhook(provider, "app", false);
    }
  };
}
