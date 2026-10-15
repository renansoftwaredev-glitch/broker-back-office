import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { STATUS_ONLY_PACKS } from "@/lib/automation/content";
import { CREDIT_REPAIR_PROVIDERS } from "@/lib/funding/thresholds";
import { CAPABILITIES, PAYMENT_PROVIDERS, providerActions } from "@/lib/payments/capabilities";
import { NO_STRIPE_PACKS, paymentProvider, paymentProvidersFor } from "@/lib/payments/provider";

test("credit repair is offered Authorize.net and NMI and never Stripe", () => {
  expect(paymentProvidersFor("credit-repair", ["stripe", "authorize_net", "nmi", "square"])).toEqual(["manual", "authorize_net", "nmi"]);
  expect(paymentProvidersFor("funding", ["stripe", "authorize_net"])).toEqual(["manual", "authorize_net"]); // EN3
  expect(paymentProvidersFor("hvac", ["stripe"])).toEqual(["manual", "stripe"]);
  expect(paymentProvidersFor(null, [])).toEqual(["manual"]);
});

test("Stripe says what Trifecta does through it: links, invoices, refunds and subscriptions (Task 37), nothing unbuilt", () => {
  expect(CAPABILITIES.stripe).toMatchObject({ links: true, invoices: true, refunds: true, partialRefunds: true, recurring: true, offSessionRetry: true, cancelSubscription: true });
  expect(providerActions("stripe")).toEqual(["record", "refund"]);
});

test("Authorize.net keeps no saved card: no off-session retry and no subscription to cancel (Task 37)", () => {
  expect(CAPABILITIES.authorize_net).toMatchObject({ offSessionRetry: false, cancelSubscription: false, recurring: false });
});

test("a provider without refunds shows no Refund action", () => {
  expect(CAPABILITIES.manual.refunds).toBe(false);
  expect(providerActions("manual")).not.toContain("refund"); // the invoice row has no Refund button
  expect(providerActions("manual")).toContain("record");
});

test("CREDIT_REPAIR_PROVIDERS never includes stripe", () => expect(CREDIT_REPAIR_PROVIDERS).not.toContain("stripe")); // EF3

test("the packs that never get Stripe are the status-only packs, and the database refuses the same two (PY001)", () => {
  expect(NO_STRIPE_PACKS).toEqual(STATUS_ONLY_PACKS);
  const migration = readdirSync("supabase/migrations").filter((name) => readFileSync(`supabase/migrations/${name}`, "utf8").includes("function private.refuse_stripe_for_status_only")).at(-1)!;
  expect(readFileSync(`supabase/migrations/${migration}`, "utf8")).toContain("c.pack_key in ('funding', 'credit-repair')");
});

test("every provider has a row in the capability matrix, and the manual provider makes no link", async () => {
  expect(Object.keys(CAPABILITIES).sort()).toEqual([...PAYMENT_PROVIDERS].sort());
  const manual = paymentProvider("manual")!;
  expect(manual.key).toBe("manual");
  await expect(manual.createLink({ clientId: 1 } as never, { amountCents: 100, description: "x", contact: { email: null, name: null } }, "k")).rejects.toMatchObject({ code: "NO_PAY_LINKS" });
  expect(await manual.parseWebhook("{}", new Headers(), "", 0)).toBeNull();
  expect(paymentProvider("stripe")?.key).toBe("stripe"); // Task 26
  expect(paymentProvider("square")).toBeNull(); // not built yet
});
