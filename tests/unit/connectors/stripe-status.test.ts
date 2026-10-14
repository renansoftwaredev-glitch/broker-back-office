import type Stripe from "stripe";
import { expect, test } from "vitest";
import { addonWords, stripeAddon, stripeStatusWord } from "@/lib/connectors/stripe/spec";

// Trifecta's own Stripe account (engine Task 25): a subscription's status in the four billing words (EN163: incomplete changes nothing),
// and the AI add-on from its items' price metadata (ai_unlimited wins over ai_growth; any other value is ignored).

test("each Stripe subscription status maps to a billing word, or to no change", () => {
  const table: [string, string | null][] = [
    ["active", "active"],
    ["trialing", "active"],
    ["past_due", "past_due"],
    ["unpaid", "past_due"],
    ["paused", "paused"],
    ["canceled", "canceled"],
    ["incomplete_expired", "canceled"],
    ["incomplete", null], // EN163: the first payment is still being made; the status stays as it was
    ["something_new", null],
    ["", null],
  ];
  for (const [status, word] of table) expect(stripeStatusWord(status), status).toBe(word);
});

const sub = (...addons: (string | null)[]): Stripe.Subscription =>
  ({ items: { data: addons.map((value) => ({ price: { metadata: value === null ? {} : { trifecta_addon: value } } })), has_more: false } }) as unknown as Stripe.Subscription;

test("the AI add-on is read from the subscription's items", () => {
  expect(stripeAddon(sub())).toBeNull(); // none
  expect(stripeAddon(sub(null))).toBeNull(); // a package price without the metadata
  expect(stripeAddon(sub(null, "ai_growth"))).toBe("growth");
  expect(stripeAddon(sub("ai_unlimited"))).toBe("unlimited");
  expect(stripeAddon(sub("ai_growth", "ai_unlimited"))).toBe("unlimited"); // both: unlimited wins
  expect(stripeAddon(sub("ai_unlimited", "ai_growth"))).toBe("unlimited");
  expect(stripeAddon(sub("ai_pro"))).toBeNull(); // an unknown value is ignored
  expect(stripeAddon(sub("AI_GROWTH"))).toBeNull();
  expect(stripeAddon({ items: undefined } as unknown as Stripe.Subscription)).toBeNull();
});

test("the billing form says the AI add-on in words", () => {
  expect([addonWords("growth"), addonWords("unlimited"), addonWords(null)]).toEqual(["AI add-on: Growth", "AI add-on: Unlimited", "No AI add-on"]);
});
