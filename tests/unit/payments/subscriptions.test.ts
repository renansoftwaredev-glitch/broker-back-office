// Subscriptions (engine Task 37): how a Stripe subscription is mirrored, and when "Try the payment again" charges the saved card.
import type Stripe from "stripe";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { chargesSavedCard } from "@/lib/automation/executors";
import { RETRY_TEXTS } from "@/lib/payments/spec";
import { priceWords } from "@/lib/payments/subscription-view";
import { mirrorOf } from "@/lib/payments/providers/stripe";

const item = (cents: number, quantity: number, end: number, interval = "month", count = 1) => ({
  price: { unit_amount: cents, nickname: null, recurring: { interval, interval_count: count } },
  quantity,
  current_period_end: end,
});
const sub = (over: Record<string, unknown>) =>
  ({ id: "sub_1", customer: "cus_1", status: "active", description: null, cancel_at_period_end: false, canceled_at: null, trial_end: null, items: { data: [] }, ...over }) as unknown as Stripe.Subscription;

test("a subscription's amount is every item's price times its quantity, in cents; the next charge is the earliest period end", () => {
  const m = mirrorOf(sub({ items: { data: [item(4_900, 2, 1_800_000_000), item(1_000, 1, 1_700_000_000, "month", 3)] } }), "ana@example.test");
  expect(m).toMatchObject({ amountCents: 10_800, interval: "month", intervalCount: 1, nextChargeAt: new Date(1_700_000_000_000).toISOString(), email: "ana@example.test", status: "active" });
});

test("Stripe's statuses: incomplete_expired is cancelled, a new status Stripe adds is refused, not guessed", () => {
  expect(mirrorOf(sub({ status: "incomplete_expired" }), null).status).toBe("canceled");
  expect(mirrorOf(sub({ status: "trialing", trial_end: 1_750_000_000 }), null)).toMatchObject({ status: "trialing", trialEndsAt: new Date(1_750_000_000_000).toISOString() });
  expect(() => mirrorOf(sub({ status: "frozen" }), null)).toThrow("STRIPE_UNKNOWN_STATUS");
});

test("the description a team sees has long numbers masked and is at most 200 characters", () => {
  const m = mirrorOf(sub({ description: `Card 4242 4242 4242 4242 ${"x".repeat(300)}` }), null);
  expect(m.description).not.toContain("4242 4242 4242 4242");
  expect(m.description!.length).toBeLessThanOrEqual(200);
  expect(mirrorOf(sub({}), null).description).toBeNull();
  // the product's name when Stripe gives it (expanded), after the subscription's own words and the price's nickname
  const named = { ...item(4_900, 1, 1_800_000_000), price: { ...item(4_900, 1, 1_800_000_000).price, product: { id: "prod_1", name: "Gold membership" } } };
  expect(mirrorOf(sub({ items: { data: [named] } }), null).description).toBe("Gold membership");
});

test("only a subscription renewal at a provider that keeps the card is charged again; anything else gets its pay link", () => {
  expect(chargesSavedCard({ provider: "stripe", subscription_id: 7 })).toBe(true);
  expect(chargesSavedCard({ provider: "stripe", subscription_id: null })).toBe(false); // a hosted invoice: its customer may have no saved card
  expect(chargesSavedCard({ provider: "authorize_net", subscription_id: 7 })).toBe(false);
  expect(chargesSavedCard({ provider: "manual", subscription_id: null })).toBe(false);
  expect(chargesSavedCard(null)).toBe(false);
});

test("the pay link sent again names no amount and uses the provider's page when there is one", () => {
  for (const texts of [RETRY_TEXTS.pay, RETRY_TEXTS.page]) for (const text of [texts.sms.body, texts.email.subject, texts.email.body]) expect(text).not.toMatch(/\$|amount|total/i);
  expect(RETRY_TEXTS.pay.sms.body).toContain("{{invoice.pay_link}}");
  expect(RETRY_TEXTS.page.email.body).toContain("{{invoice.link}}");
});

// Task 37 fix round 1: Stripe's start (I-2), when the copy was read (M-1), and a price with no fixed amount (M-4)
test("the mirror keeps Stripe's start and when it was read, and marks a metered or tiered price as varying", () => {
  const at = new Date("2026-10-15T12:00:00Z");
  const metered = { ...item(0, 1, 1_800_000_000), price: { unit_amount: null, nickname: null, recurring: { interval: "month", interval_count: 1 } } };
  const m = mirrorOf(sub({ start_date: 1_700_000_000, items: { data: [item(4_900, 1, 1_800_000_000), metered] } }), null, at);
  expect(m).toMatchObject({ startedAt: new Date(1_700_000_000_000).toISOString(), syncedAt: at.toISOString(), amountVaries: true });
  expect(mirrorOf(sub({ items: { data: [item(4_900, 1, 1_800_000_000)] } }), null).amountVaries).toBe(false);
  expect(priceWords({ amount_cents: 4_900, amount_varies: false, interval: "month", interval_count: 3 })).toBe("$49.00 every 3 months");
});

// Task 37 re-review N-4: "a month" never splits over two lines (a non-breaking space), and a varying price reads "Varies, monthly"
test("a price's words keep \"a month\" together, and a varying price says how often", () => {
  expect(priceWords({ amount_cents: 4_900, amount_varies: false, interval: "month", interval_count: 1 })).toBe("$49.00 a month");
  expect(priceWords({ amount_cents: 0, amount_varies: true, interval: "month", interval_count: 1 })).toBe("Varies, monthly");
  expect(priceWords({ amount_cents: 0, amount_varies: true, interval: "year", interval_count: 1 })).toBe("Varies, yearly");
  expect(priceWords({ amount_cents: 0, amount_varies: true, interval: "day", interval_count: 1 })).toBe("Varies, daily");
  expect(priceWords({ amount_cents: 0, amount_varies: true, interval: "week", interval_count: 2 })).toBe("Varies, every 2 weeks");
});
