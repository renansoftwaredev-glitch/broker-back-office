// Provider webhook outcomes for the health check (engine Task 89, EN178; review I2, EN185). A route reports a refusal only once it knows
// the provider account and a real signature check against that account's own secret failed (noteWebhook(..., true)), and a delivery it
// accepted (noteWebhook(..., false)). Anonymous junk, unsigned posts and "not set up yet" are never reported. Twilio's and Resend's alert
// cannot be raised from outside (it takes the client's account ids and a wrong signature); since Task 92 (C06) neither can Stripe's or
// Authorize.net's without the address itself (Stripe's ends in STRIPE_WEBHOOK_PATH_KEY, Authorize.net's in the connection's random key),
// and each "what to do" says how to tell (the provider's dashboard shows its own deliveries). watched() keeps the
// provider's "app" account: a 500 or a thrown error adds to it, a 2xx answer clears it (the accepted call above comes before processing).
// Twilio's routes answer 200 to junk too (Twilio retries nothing and shows the caller no error), and since Task 92 Authorize.net's and
// Resend's answer 200 before any signature to every address that reaches no live target (no oracle), so for them a 2xx clears nothing
// (`clears: false`) and each route clears the streak itself at its own success returns (noteWebhook(provider, "app", false); Task 93 and
// Task 92 C07, task-89-re-review-2.md R2-1): an anonymous post can no longer hide an outage.
// Written after the answer (after()), so the provider never waits; outside a request (a test calling the route directly) straight away.
import "server-only";
import { after } from "next/server";
import { type FailureProvider, type NoticeKind, recordWebhookFailure, recordWebhookOutcome, type WebhookProvider } from "./record";

/** `account`: the client's id for Twilio, Resend and Authorize.net, "platform" or "connect" for Stripe's two endpoints. */
export function noteWebhook(provider: WebhookProvider, account: string, refused: boolean): void {
  const write = () => recordWebhookOutcome(provider, account, refused); // never rejects
  try {
    after(write);
  } catch {
    void write(); // after() outside a request scope
  }
}

// Task 92 (C81, Task 48 review M4): SQLSTATE class 22 (data) or 23 (a constraint) fails the same way on every retry, so the provider would
// retry it for days and then switch the webhook off. Such a failure answers 200 (logged by its code by the route) and still counts as
// failed inside the app; anything else (contention, a timeout, a provider that did not answer) answers 500 and the provider tries again.
// Fix round 2 (Ruling EN240): as the provider never sends it again, it also leaves a lasting trace (webhook_failure_record): Errors counts
// it, a money one (Stripe, Authorize.net) opens a Health problem at once that stays until an owner or admin marks it done, and any other
// opens one when the same code repeats more than 3 times within the hour.
const REPEATS = /^DB_2[23][0-9A-Z]{3}$/;
const EVENT = /^[A-Za-z0-9_.:-]{1,255}$/;
const failed = new WeakSet<Response>();

/** Whether a failure code (failureCode in sync/worker.ts) fails the same way on a retry. */
export const retryRepeats = (code: string): boolean => REPEATS.test(code);

/** Where a delivery failed: its provider, the client when the route knows it, the provider's own event id (never the body) and, for
 *  money, what the notice was about (fix round 3, R1-m4). */
export type FailedAt = { provider: FailureProvider; clientId?: number; event?: string; kind?: NoticeKind };

/** What a Stripe event is about, for the words of its Health problem (fix round 3, R1-m4). */
export function stripeNoticeKind(type: string | undefined): NoticeKind {
  if (type === "account.application.deauthorized") return "deauthorize";
  if (type?.startsWith("charge.dispute.")) return "dispute";
  if (type?.startsWith("customer.subscription.")) return "subscription";
  if (type && /^(checkout\.session\.|payment_intent\.|invoice\.(paid|payment_succeeded|payment_failed)$|charge\.refund(ed$|\.))/.test(type)) return "payment";
  return "other";
}

/** The answer to a delivery that failed inside the app: `reply(500)`, or `reply(200)` when a retry repeats it (then recorded for Health,
 *  noteFailure); watched() counts both. `always200` (RXa-3a, EN536 I1): a request the provider neither retries nor sends to a fallback
 *  (Twilio's <Gather>/<Connect> actions and <Number url>), where a 500 would cut a caller off: the 200 answer, recorded as a repeat is. */
export function failedInside(code: string, reply: (status: number) => Response, at: FailedAt, always200 = false): Response {
  const answered = always200 || retryRepeats(code);
  if (answered) noteFailure(at, code);
  const response = reply(answered ? 200 : 500);
  failed.add(response);
  return response;
}

/** A failure that a retry would repeat, recorded after the answer (as noteWebhook); an event id of another shape is left out. */
export function noteFailure(at: FailedAt, code: string): void {
  const event = at.event !== undefined && EVENT.test(at.event) ? at.event : null;
  const write = () => recordWebhookFailure(at.provider, at.clientId ?? null, event, code, at.kind ?? null); // never rejects
  try {
    after(write);
  } catch {
    void write();
  }
}

export function watched<A extends unknown[]>(provider: WebhookProvider, handler: (...args: A) => Promise<Response>, clears = true): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    let response: Response | undefined; // none: a thrown error, a delivery that failed inside the app
    try {
      response = await handler(...args);
      return response;
    } finally {
      // the routes' own "failed inside" answer counts (a 500, or failedInside's 200); a 2xx clears it; anything else (a refusal, 503
      // "not set up yet") leaves it
      const status = response?.status ?? 500;
      if (status === 500 || (response && failed.has(response))) noteWebhook(provider, "app", true);
      else if (clears && status >= 200 && status < 300) noteWebhook(provider, "app", false);
    }
  };
}
