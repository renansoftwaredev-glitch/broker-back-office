// Task 92 (C81, Task 48 review M4): a delivery that fails the same way on every retry (SQLSTATE class 22 data or 23 constraint) answers 200,
// so the provider does not burn its retries and switch the webhook off, and still counts under "app" for the health check. Fix round 2
// (Ruling EN240): it is also recorded for Health (webhook_failure_record), with the provider, the client and the event id only.
import { afterEach, expect, test, vi } from "vitest";

const outcomes = vi.hoisted(() => [] as [string, string, boolean][]);
const failures = vi.hoisted(() => [] as [string, number | null, string | null, string, string | null][]);
vi.mock("next/server", () => ({ after: (write: () => unknown) => void write() }));
vi.mock("@/lib/monitoring/record", () => ({
  recordWebhookOutcome: async (provider: string, account: string, refused: boolean) => void outcomes.push([provider, account, refused]),
  recordWebhookFailure: async (provider: string, clientId: number | null, event: string | null, code: string, kind: string | null) =>
    void failures.push([provider, clientId, event, code, kind]),
}));

import { failedInside, retryRepeats, stripeNoticeKind, watched } from "@/lib/monitoring/webhooks";

const reply = (status: number) => new Response(null, { status });
const at = { provider: "stripe" as const, clientId: 7, event: "evt_1", kind: "payment" as const };
afterEach(() => {
  outcomes.splice(0);
  failures.splice(0);
});

test("only data and constraint failures repeat on a retry", () => {
  for (const code of ["DB_23514", "DB_23505", "DB_22001", "DB_22P02", "DB_23P01"]) expect(retryRepeats(code)).toBe(true);
  for (const code of ["DB_40001", "DB_40P01", "DB_57014", "DB_08006", "DB_P0001", "DB_CR020", "DB_unknown", "UNEXPECTED", "STRIPE_HTTP_500", "23514"]) expect(retryRepeats(code)).toBe(false);
});

test("a failure answers 500, or 200 when a retry repeats it; either counts under app, and a plain 200 clears it", async () => {
  expect(failedInside("DB_40001", reply, at).status).toBe(500);
  expect(failedInside("DB_23514", reply, at).status).toBe(200);

  const route = watched("stripe", async (code: string | null) => (code ? failedInside(code, reply, at) : reply(200)));
  expect((await route("DB_23514")).status).toBe(200);
  expect((await route("DB_40001")).status).toBe(500);
  expect((await route(null)).status).toBe(200);
  expect(outcomes).toEqual([
    ["stripe", "app", true],
    ["stripe", "app", true],
    ["stripe", "app", false],
  ]);

  // a route that clears the streak itself (clears: false) still counts the 200 that hides a failure
  const own = watched("authorize_net", async () => failedInside("DB_22001", reply, { provider: "authorize_net" }), false);
  expect((await own()).status).toBe(200);
  expect(outcomes.at(-1)).toEqual(["authorize_net", "app", true]);
});

test("only a failure that a retry repeats is recorded for Health, and an event id of another shape is left out", () => {
  failedInside("DB_40001", reply, at); // the provider tries again: nothing lasting
  failedInside("DB_23505", reply, at);
  failedInside("DB_22001", reply, { provider: "calendly" });
  failedInside("DB_23514", reply, { provider: "stripe", event: "evt 1; drop" });
  expect(failures).toEqual([
    ["stripe", 7, "evt_1", "DB_23505", "payment"],
    ["calendly", null, null, "DB_22001", null],
    ["stripe", null, null, "DB_23514", null],
  ]);
});

// Fix round 3 (re-review R1-m4): a Stripe event's kind decides the words of its Health problem
test("a Stripe event is a payment, subscription, dispute or disconnect notice, or another notification", () => {
  for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded", "payment_intent.payment_failed", "invoice.paid", "invoice.payment_failed", "invoice.payment_succeeded", "charge.refunded", "charge.refund.updated"]) {
    expect(stripeNoticeKind(type), type).toBe("payment");
  }
  for (const type of ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"]) expect(stripeNoticeKind(type), type).toBe("subscription");
  for (const type of ["charge.dispute.created", "charge.dispute.closed"]) expect(stripeNoticeKind(type), type).toBe("dispute");
  expect(stripeNoticeKind("account.application.deauthorized")).toBe("deauthorize");
  for (const type of ["invoice.voided", "invoice.marked_uncollectible", "invoice.paidx.y", undefined]) expect(stripeNoticeKind(type), String(type)).toBe("other");
});
