// A provider webhook route's answers, counted for the health check (engine Task 89, EN178): failures in a row (a 5xx, a thrown error, or a
// 401/403 signature refusal; webhook_outcome decides) raise one team alert at 5. Recorded after the answer (after()), so the provider never
// waits for it; outside a request (a test calling the route directly) it is written straight away.
import "server-only";
import { after } from "next/server";
import { recordWebhookOutcome, type WebhookProvider } from "./record";

export function watched<A extends unknown[]>(provider: WebhookProvider, handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    let status = 500; // a thrown error is a failed delivery
    try {
      const response = await handler(...args);
      status = response.status;
      return response;
    } finally {
      const write = () => recordWebhookOutcome(provider, status); // never rejects
      try {
        after(write);
      } catch {
        void write(); // after() outside a request scope
      }
    }
  };
}
