// Task 101 (template engine gaps): the triggers, conditions and words the research-backed templates needed, and the templates that use them.
import type Stripe from "stripe";
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { actionSpec, triggerSpec } from "@/lib/automation/catalog";
import { type BranchWhen, type ConditionFacts, CONDITION_FIELDS, describeWhen, matchesWhen } from "@/lib/automation/conditions";
import { parseDefinition, type WorkflowDefinition, type WorkflowNode } from "@/lib/automation/definition";
import { templateGoal } from "@/lib/automation/goals";
import { triggerPicks } from "@/lib/automation/trigger-picker";
import { loadAllPacks } from "@/lib/packs/load";
import { ANET_HARD_REASONS, anetCardUnusable, STRIPE_HARD_DECLINES, stripeCardUnusable } from "@/lib/payments/declines";
import { declineKind } from "@/lib/payments/providers/stripe";
import { replacedPlan, type SubscriptionRow } from "@/lib/payments/subscriptions";

const packs = loadAllPacks();
const pack = (key: string) => packs.find((p) => p.key === key)!;
const template = (packKey: string, key: string) => {
  const parsed = parseDefinition(pack(packKey).workflows![key]!.definition, "strict");
  if (!parsed.ok) throw new Error(`${packKey} ${key} does not parse`);
  return parsed.def;
};
const facts = (over: Partial<ConditionFacts> = {}): ConditionFacts => ({
  now: Date.parse("2026-10-18T15:00:00Z"),
  zone: "America/Chicago",
  contact: null,
  deal: null,
  appointment: null,
  invoice: null,
  call: null,
  run: { trigger: null },
  ...over,
});
const when = (field: string, op: "eq" | "lte", value: string | number): BranchWhen => ({ any: [{ all: [{ field, op, value }] }] });
const label = (field: string) => CONDITION_FIELDS.find((f) => f.key === field)?.label ?? field;
const ids = (nodes: WorkflowNode[]): string[] =>
  nodes.flatMap((n) => [n.id, ...(n.type === "if_else" ? [...n.branches.flatMap((b) => ids(b.nodes)), ...ids(n.else)] : [])]);

describe("1. C101: invoices already open when the reminders are switched on", () => {
  test("Invoice sent takes include_open, said in words", () => {
    const spec = triggerSpec("invoice.sent")!;
    expect(spec.params.parse({ include_open: true })).toEqual({ include_open: true });
    expect(spec.params.safeParse({ include_open: false }).success).toBe(false); // a tick left out, never a filter
    expect(spec.describe({ include_open: true })).toBe("An invoice is sent (and, when switched on, each invoice already open)");
    expect(spec.describe({})).toBe("An invoice is sent");
  });

  test("the invoice reminders template asks for it, in every pack", () => {
    for (const p of packs) {
      const reminders = p.workflows?.invoice_reminders?.definition as WorkflowDefinition | undefined;
      if (!reminders) continue;
      expect(reminders.triggers).toEqual([{ id: "t_isent001", kind: "invoice.sent", params: { include_open: true } }]);
      expect(reminders.settings.subject).toBe("invoice");
    }
  });
});

describe("2. a deposit is no job done", () => {
  test("Deposit or part payment: a flagged deposit, or a part of a split invoice", () => {
    const deposit = when("invoice.deposit", "eq", "true");
    expect(label("invoice.deposit")).toBe("Deposit or part payment");
    expect(matchesWhen(deposit, facts({ invoice: { deposit: true } }))).toBe(true);
    expect(matchesWhen(deposit, facts({ invoice: { deposit: false } }))).toBe(false);
    expect(matchesWhen(deposit, facts())).toBe(false); // no invoice
  });

  test("the review request on a paid invoice exits on a deposit, before the asked tag", () => {
    const def = template("visit", "review_request");
    expect(def.nodes[1]).toMatchObject({ type: "if_else", branches: [{ label: "A deposit or part payment", when: when("invoice.deposit", "eq", "true"), nodes: [{ type: "exit" }] }] });
  });

  test("a payment link for the deposit setting or a percent of the deal is a deposit (the step words stay)", () => {
    expect(actionSpec("payment.create_link")!.describe({ amount: "deposit", description: "Deposit" })).toBe('Create a payment link for the deposit in the payment settings: "Deposit"');
  });
});

describe("3. estimate.viewed", () => {
  test("a trigger for estimates, in words and in the picker", () => {
    const spec = triggerSpec("estimate.viewed")!;
    expect(spec).toMatchObject({ label: "Estimate viewed", subjects: ["invoice", "contact"] });
    expect(spec.describe({})).toBe("A customer opens an estimate for the first time");
    expect(triggerPicks().find((p) => p.kind === "estimate.viewed")).toMatchObject({ group: "Money", title: "An estimate is opened" });
  });

  test("the nudge: a call task a day after the first open, unless they answer first", () => {
    const def = template("hvac", "estimate_viewed_nudge");
    expect(def.triggers).toEqual([{ id: "t_estview1", kind: "estimate.viewed", params: {} }]);
    expect(def.settings).toMatchObject({ subject: "invoice", reentry: "never", stop_on_reply: true });
    expect(def.goals.map((g) => g.on)).toEqual(["estimate.accepted", "estimate.declined", "estimate.expired", "invoice.voided", "team.replied"]);
    expect(def.nodes).toMatchObject([{ type: "wait", wait: { kind: "duration", minutes: 1440 } }, { type: "action", kind: "create_task", params: { due_in_hours: 0 } }]);
    expect(templateGoal("estimate_viewed_nudge")?.goal).toBe("Get paid");
  });
});

describe("4. appointment.cancelled", () => {
  test("a trigger, any cancellation or only late ones", () => {
    const spec = triggerSpec("appointment.cancelled")!;
    expect(spec).toMatchObject({ label: "Appointment cancelled", subjects: ["appointment", "contact"] });
    expect(spec.params.parse({ late: true })).toEqual({ late: true });
    expect(spec.params.safeParse({ late: false }).success).toBe(false);
    expect(spec.describe({})).toBe("An appointment is cancelled");
    expect(spec.describe({ late: true })).toBe("An appointment is cancelled less than 2 days ahead");
  });

  test("the late-cancel refill alerts the team only (no customer message)", () => {
    const def = template("appointment", "late_cancel_refill");
    expect(def.triggers).toEqual([{ id: "t_latecan1", kind: "appointment.cancelled", params: { late: true } }]);
    expect(def.nodes).toMatchObject([{ kind: "internal_notice", params: { to: "owners_and_admins", channels: ["task", "email", "in_app"] } }]);
    expect(JSON.stringify(def)).not.toMatch(/send_sms|send_email/);
  });
});

describe("5. review stars", () => {
  test("Review stars reads the run's review", () => {
    const low = when("review.rating", "lte", 3);
    expect(matchesWhen(low, facts({ review: { rating: 2 } }))).toBe(true);
    expect(matchesWhen(low, facts({ review: { rating: 3 } }))).toBe(true);
    expect(matchesWhen(low, facts({ review: { rating: 4 } }))).toBe(false);
    expect(matchesWhen(low, facts())).toBe(false); // a run for no review
    expect(describeWhen(low, label)).toBe("Review stars (1 to 5) is at most 3");
  });

  test("the low-star alert tells the team and never replies", () => {
    const def = template("hvac", "low_star_review_alert");
    expect(def.triggers[0]).toMatchObject({ kind: "review.received" });
    expect(def.settings.subject).toBe("review");
    expect(def.nodes).toMatchObject([{ type: "if_else", branches: [{ when: when("review.rating", "lte", 3), nodes: [{ kind: "internal_notice" }] }], else: [] }]);
    expect(JSON.stringify(def)).not.toMatch(/gbp\.reply|ai_draft|send_sms|send_email/);
  });
});

describe("7. hard declines (EN245 b)", () => {
  test("Stripe: its documented hard codes and the issuer's do-not-try-again are hard; do-not-honor and the rest are soft", () => {
    for (const code of ["stolen_card", "lost_card", "pickup_card", "incorrect_number", "revocation_of_authorization", "transaction_not_allowed", "expired_card"]) expect(stripeCardUnusable(code, null)).toBe(true);
    for (const code of ["do_not_honor", "generic_decline", "insufficient_funds", "try_again_later", "processing_error"]) expect(stripeCardUnusable(code, null)).toBe(false);
    expect(stripeCardUnusable("generic_decline", "do_not_try_again")).toBe(true);
    expect(stripeCardUnusable("insufficient_funds", "try_again_later")).toBe(false);
    expect(stripeCardUnusable(undefined, undefined)).toBe(false);
    expect(STRIPE_HARD_DECLINES.size).toBe(10);
  });

  test("Authorize.net: pick up the card, an invalid number, an expired card are hard; a plain decline is soft", () => {
    expect([...ANET_HARD_REASONS].sort((a, b) => a - b)).toEqual([4, 6, 8, 37, 315, 317]);
    expect(anetCardUnusable(4)).toBe(true);
    expect(anetCardUnusable(2)).toBe(false);
    expect(anetCardUnusable(null)).toBe(false);
  });

  test("Card can't be used reads the invoice", () => {
    const unusable = when("invoice.card_unusable", "eq", "true");
    expect(label("invoice.card_unusable")).toBe("Card can't be used");
    expect(matchesWhen(unusable, facts({ invoice: { card_unusable: true } }))).toBe(true);
    expect(matchesWhen(unusable, facts({ invoice: { card_unusable: false } }))).toBe(false);
  });

  test("failed payment: the card's path at the start and before each retry; no retry inside it", () => {
    const def = template("hvac", "failed_payment");
    const at = (id: string) => def.nodes.findIndex((n) => n.id === id);
    expect([at("n_fpcard00"), at("n_fpcard01"), at("n_fpcard02")]).toEqual([0, at("n_fpretry1") - 1, at("n_fpretry2") - 1]);
    for (const id of ["n_fpcard00", "n_fpcard01", "n_fpcard02"]) {
      const node = def.nodes[at(id)]!;
      if (node.type !== "if_else") throw new Error(`${id} is no branch`);
      expect(node.branches[0]!.when).toEqual(when("invoice.card_unusable", "eq", "true"));
      const steps = node.branches[0]!.nodes;
      expect(steps.map((n) => (n.type === "action" ? n.kind : n.type)).filter((k) => k !== "add_tag")).toEqual(["send_email", "internal_notice", "exit"]);
      expect(JSON.stringify(steps)).toContain("{{invoice.link}}");
      expect(JSON.stringify(steps)).not.toContain("payment.retry");
    }
    expect(ids(def.nodes).filter((id) => id.startsWith("n_fpcard"))).toHaveLength(13); // 3 branches of 4 steps, the first with the tag
  });
});

describe("8. has a future appointment", () => {
  test("a plain yes or no, read for the contact", () => {
    const booked = when("contact.future_appointment", "eq", "true");
    expect(label("contact.future_appointment")).toBe("Has a future appointment");
    expect(matchesWhen(booked, facts({ contact: { future_appointment: true } }))).toBe(true);
    expect(matchesWhen(booked, facts({ contact: { future_appointment: false } }))).toBe(false);
    expect(describeWhen(booked, label)).toBe("Has a future appointment is Yes");
  });

  test("the second-visit rebook and the tune-up skip someone already booked", () => {
    for (const [p, key] of [["appointment", "second_visit_rebook"], ["hvac", "seasonal_tune_up"]] as const) {
      expect(JSON.stringify(template(p, key))).toContain('"field":"contact.future_appointment","op":"eq","value":"true"');
      expect(JSON.stringify(template(p, key))).not.toContain("appointment.status");
    }
  });
});

describe("9. agency payment received", () => {
  test("an internal trigger of the agency's own client, and the dunning's goal", () => {
    expect(triggerSpec("agency.payment_received")).toMatchObject({ label: "Agency subscription payment received", subjects: ["contact"] });
    expect(triggerPicks().some((p) => p.kind === "agency.payment_received")).toBe(false);
    expect(triggerPicks({ agencyOwn: true }).find((p) => p.kind === "agency.payment_received")).toMatchObject({ title: "A client pays you" });
    const def = template("ai-agency", "agency_dunning");
    expect(def.goals).toEqual([{ on: "agency.payment_received", then: { exit: true } }]);
  });
});

describe("10. plan change ends only the plan it replaces", () => {
  test("Cancel the subscription: the plan this replaces", () => {
    const spec = actionSpec("payment.cancel_subscription")!;
    expect(spec.params.parse({ which: "replaced" })).toEqual({ which: "replaced", at_period_end: true });
    expect(spec.describe({ which: "replaced", at_period_end: true })).toBe("Cancel the plan this one replaces at the end of the period paid");
    expect(template("hvac", "plan_change").nodes).toMatchObject([{ kind: "payment.cancel_subscription", params: { which: "replaced", at_period_end: true }, on_fail: { mode: "task" } }]);
  });
});

describe("fix round 1", () => {
  const plan = (id: number, plan_ref: string | null): SubscriptionRow => ({
    id, contact_id: 1, provider: "stripe", provider_subscription_id: `sub_${id}`, status: "active", cancel_at_period_end: false, next_charge_on: null,
    synced_at: null, provider_started_at: null, plan_ref,
  });

  // I-2: the plan an upgrade replaces is ended only when it is clear; otherwise a person chooses (the step's on_fail: a task)
  test("replacedPlan: none older, one of the same product, anything else for a person", () => {
    const unclear = (sub: { plan_ref: string | null }, older: SubscriptionRow[]) => {
      try {
        replacedPlan(sub, older);
        return "ended one";
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    expect(replacedPlan({ plan_ref: "prod_gold" }, [])).toBeNull(); // NO_OTHER_SUBSCRIPTION
    expect(replacedPlan({ plan_ref: "prod_gold" }, [plan(1, "prod_gold")])?.id).toBe(1);
    expect(replacedPlan({ plan_ref: "prod_gold" }, [plan(1, "prod_gold"), plan(2, "prod_towels")])?.id).toBe(1); // an add-on of another product stays
    expect(unclear({ plan_ref: "prod_premium" }, [plan(1, "prod_basic")])).toBe("PLAN_UNCLEAR"); // Basic to Premium
    expect(unclear({ plan_ref: "prod_gold" }, [plan(1, "prod_gold"), plan(2, "prod_gold")])).toBe("PLAN_UNCLEAR"); // two of it
    expect(unclear({ plan_ref: null }, [plan(1, "prod_gold")])).toBe("PLAN_UNCLEAR"); // the new plan's product not known
    expect(unclear({ plan_ref: "prod_gold" }, [plan(1, "prod_gold"), plan(2, null)])).toBe("PLAN_UNCLEAR"); // an older one's not known
  });

  // M-1, M-3: the newest attempt by its created time, whatever the list's order; a read that fails is "unread", never "soft"
  test("declineKind: the newest unpaid attempt decides; a failed read is unread", async () => {
    const errors: Record<string, { decline_code?: string; advice_code?: string } | "fails"> = { pi_old: { decline_code: "stolen_card" }, pi_new: { decline_code: "insufficient_funds" }, pi_broken: "fails" };
    const stripe = {
      paymentIntents: {
        retrieve: async (id: string) => {
          const e = errors[id];
          if (e === "fails") throw new Error("network");
          return { last_payment_error: e };
        },
      },
    } as unknown as Stripe;
    const invoice = (payments: [string, number, string][]) =>
      ({ payments: { data: payments.map(([pi, created, status]) => ({ status, created, payment: { type: "payment_intent", payment_intent: pi } })) } }) as unknown as Stripe.Invoice;
    const opts = { stripeAccount: "acct_1" };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await declineKind(stripe, invoice([["pi_old", 100, "open"], ["pi_new", 200, "open"]]), opts)).toBe("soft");
    expect(await declineKind(stripe, invoice([["pi_new", 100, "open"], ["pi_old", 200, "open"]]), opts)).toBe("hard");
    expect(await declineKind(stripe, invoice([["pi_old", 300, "paid"], ["pi_new", 200, "open"]]), opts)).toBe("soft"); // a paid one is no attempt
    expect(await declineKind(stripe, invoice([["pi_broken", 200, "open"]]), opts)).toBe("unread");
    expect(await declineKind(stripe, invoice([]), opts)).toBe("unread"); // re-review O-1: no attempt found is nothing read
    expect(await declineKind(stripe, invoice([["pi_old", 300, "paid"]]), opts)).toBe("unread"); // only a paid one: no unpaid attempt
    expect(await declineKind(stripe, {} as Stripe.Invoice, opts)).toBe("unread"); // no payments list at all
    quiet.mockRestore();
  });
});
