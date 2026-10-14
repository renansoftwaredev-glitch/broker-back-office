// Provider webhook outcomes for the health check (engine Task 89, EN178; review I2, EN185). A route reports a refusal only once it knows
// the provider account and a real signature check against that account's own secret failed (noteWebhook(..., true)), and a delivery it
// accepted (noteWebhook(..., false)). Anonymous junk, unsigned posts and "not set up yet" are never reported, so nobody can raise the
// alert from outside. watched() adds the provider's deliveries that failed inside the app (a 500 or a thrown error) as its "app" account.
// Written after the answer (after()), so the provider never waits; outside a request (a test calling the route directly) straight away.
import "server-only";
import { after } from "next/server";
import { recordWebhookOutcome, type WebhookProvider } from "./record";

/** `account`: the client's id for Twilio and Resend, "platform" or "connect" for Stripe's two endpoints. */
export function noteWebhook(provider: WebhookProvider, account: string, refused: boolean): void {
  const write = () => recordWebhookOutcome(provider, account, refused); // never rejects
  try {
    after(write);
  } catch {
    void write(); // after() outside a request scope
  }
}

export function watched<A extends unknown[]>(provider: WebhookProvider, handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    let failed = true; // a thrown error is a delivery that failed inside the app
    try {
      const response = await handler(...args);
      failed = response.status === 500; // the routes' own "failed inside" answer; a 503 "not set up yet" is not counted
      return response;
    } finally {
      if (failed) noteWebhook(provider, "app", true);
    }
  };
}
