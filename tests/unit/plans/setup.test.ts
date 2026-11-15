import { expect, test } from "vitest";
import {
  aiAddonChoices,
  AI_TIERS,
  clientCap,
  clientFeeCents,
  CORE_MODULE_KEYS,
  DEFAULT_SETUP,
  defaultFeeChoice,
  hasModule,
  isCore,
  moduleReason,
  newClientNotice,
  noEntitlements,
  offerSetup,
  pendingSetupFees,
  planFeeCents,
  sellableAddons,
  usageNotice,
  usageState,
  USAGE_METRIC_KEYS,
  USAGE_METRICS,
  visibleNav,
  type Entitlements,
} from "@/lib/plans/setup";
import { MODULE_KEYS, MODULES, type ModuleKey, type ModuleRegistry } from "@/lib/proposals/modules";
import { DEFAULT_OFFER, offerSchema, type AgencyOffer } from "@/lib/proposals/offer";
import { live, offer as fixtureOffer } from "../../fixtures/proposal";

// The same literal is pinned in supabase/tests/plans_entitlements.test.sql (Task 2): change both or neither.
const INCLUDED = ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards", "integrations", "online_store", "website_forms"];
const PINNED = {   // FR72: docs/offers/pricing.md
  plans: {
    starter: { monthly_cents: 49700, includes: INCLUDED, ai_tier: "growth" },
    growth: { monthly_cents: 99700, includes: INCLUDED, ai_tier: "unlimited" },
    complete: { monthly_cents: 229700, includes: INCLUDED, ai_tier: "unlimited" },
  },
  ai: {
    growth: { name: "AI Plus", monthly_cents: 5000, includes: ["ai_agents"], caps: { ai_messages: 1500, ai_voice_minutes: 300 } },
    unlimited: { name: "AI Pro", monthly_cents: 9700, includes: ["ai_agents"], caps: { ai_messages: 5000, ai_voice_minutes: 1500 } },
  },
  addon_prices: { ai_agents: { monthly_cents: null, setup_cents: 49700 }, white_label: { monthly_cents: 4900, setup_cents: 29700 } },   // white_label: FR81 decision 16
};

// A row saved before this feature: plans with prices, no includes or ai_tier, and the addons the plans migration gave every existing
// row ('{}', the column's default).
const oldRow = (): AgencyOffer => {
  const plans = Object.fromEntries(Object.entries(fixtureOffer.plans).map(([k, p]) => [k, { ...p, includes: undefined, ai_tier: undefined }]));
  return offerSchema.parse(JSON.parse(JSON.stringify({ ...fixtureOffer, plans, addons: {} }))); // JSON drops the undefined parts
};

test("the core is crm, automations, the inbox (Ruling EN260) and the calendar (Ruling EN368)", () => expect(CORE_MODULE_KEYS).toEqual(["crm", "automations", "inbox", "calendar"]));
test("isCore", () => expect(MODULE_KEYS.filter(isCore)).toEqual(["crm", "automations", "inbox", "calendar"]));
test("the default setup is pinned", () => expect(DEFAULT_SETUP).toEqual(PINNED));
test("every plan includes each module GoHighLevel includes, and nothing else", () =>
  expect(DEFAULT_SETUP.plans.growth.includes).toEqual(MODULE_KEYS.filter((k) => MODULES[k].ghl === "included" && !isCore(k)).sort()));
test("both AI tiers include each module of GoHighLevel's AI add-on", () =>
  expect(DEFAULT_SETUP.ai.unlimited.includes).toEqual(MODULE_KEYS.filter((k) => MODULES[k].ghl === "ai").sort()));
test("the defaults cannot be changed at run time", () => {
  expect(() => (DEFAULT_SETUP.plans.starter.includes as string[]).push("lender_hub")).toThrow(TypeError);
  expect(() => Object.assign(DEFAULT_SETUP.ai.growth.caps, { ai_messages: 1 })).toThrow(TypeError);
  expect(Object.isFrozen(USAGE_METRICS) && Object.isFrozen(USAGE_METRICS.ai_messages)).toBe(true);
});
test("the metrics and tiers", () => {
  expect(USAGE_METRIC_KEYS).toEqual(["ai_messages", "ai_voice_minutes"]);
  expect(USAGE_METRICS).toEqual({
    ai_messages: { unit: "message", label: "AI messages and drafts", clientLabel: "Written replies and drafts", atCap: "refuse" },
    ai_voice_minutes: { unit: "minute", label: "AI receptionist minutes", clientLabel: "Receptionist minutes", atCap: "hand_off" },
  });
  expect(AI_TIERS).toEqual(["growth", "unlimited"]);
});

test("DEFAULT_OFFER carries the approved launch prices and passes the offer schema", () => {
  expect(offerSchema.safeParse(DEFAULT_OFFER).success).toBe(true);
  expect([DEFAULT_OFFER.plans.starter, DEFAULT_OFFER.plans.growth, DEFAULT_OFFER.plans.complete].map((p) => [p.name, p.monthly_cents, p.setup_cents])).toEqual([
    ["Starter", 49700, 49700],
    ["Growth", 99700, 149700],
    ["Complete", 229700, 299700],
  ]);
  for (const key of ["starter", "growth", "complete"] as const) {
    const p = DEFAULT_OFFER.plans[key];
    expect(p.includes).toEqual(INCLUDED);
    expect(p.ai_tier).toBe(PINNED.plans[key].ai_tier);
    expect(p.term).toBe("Month-to-month, 30 days' notice. Annual prepay: 2 months free; setup is not discounted.");
    expect(p.groups).toEqual([
      { title: "Your platform", lines: [{ module: "crm", title: "Your CRM, set up for your business type", what: "Contacts and pipelines built from your industry pack, kept up to date by us.", why: "Every lead and job in one place, without setting it up yourself.", monthly_cents: p.monthly_cents }] },
    ]);
  }
  expect([DEFAULT_OFFER.plans.starter.usage, DEFAULT_OFFER.plans.growth.usage, DEFAULT_OFFER.plans.complete.usage]).toEqual([
    "1.5 hours of changes a month. Support by the next business day.",
    "3 hours of changes a month. Support by the next business day.",
    "6 hours of done-for-you changes a month. Same-day support.",
  ]);
  expect(DEFAULT_OFFER.annual_discount_bp).toBe(1667);
  expect(DEFAULT_OFFER.addons).toEqual({
    modules: PINNED.addon_prices,
    ai: PINNED.ai,
    services: { connection: { monthly_cents: 9700, setup_cents: 49700 }, gated_connection: { monthly_cents: 19700, setup_cents: null }, content_service: { monthly_cents: 49700, setup_cents: 19700 } },
  });
});

test("offerSetup fills an offer saved before this feature", () => {
  const old = oldRow();
  expect(old.addons).toEqual({ modules: {}, ai: {}, services: {} });
  const setup = offerSetup(old);
  expect(setup.plans).toEqual({
    starter: { ...PINNED.plans.starter, monthly_cents: 49700 },
    growth: { ...PINNED.plans.growth, monthly_cents: 149700 }, // the saved price, not the default
    complete: { ...PINNED.plans.complete, monthly_cents: null },
  });
  expect(setup.ai).toEqual(PINNED.ai);
  expect(setup.addon_prices).toEqual(PINNED.addon_prices);
});

test("offerSetup keeps what was saved, even a blank, and fills only the missing parts", () => {
  const old = oldRow();
  const saved: AgencyOffer = {
    ...old,
    plans: { ...old.plans, starter: { ...old.plans.starter, includes: [], ai_tier: null }, growth: { ...old.plans.growth, includes: ["courses"] } },
    addons: { modules: { white_label: { monthly_cents: null, setup_cents: null }, lender_hub: { monthly_cents: 9700, setup_cents: 0 } }, ai: { growth: { caps: { ai_messages: null } }, unlimited: { name: "AI Max", monthly_cents: null, includes: [] } }, services: {} },
  };
  const setup = offerSetup(saved);
  expect(setup.plans.starter).toEqual({ monthly_cents: 49700, includes: [], ai_tier: null });
  expect(setup.plans.growth).toEqual({ monthly_cents: 149700, includes: ["courses"], ai_tier: "unlimited" });
  expect(setup.ai.growth).toEqual({ name: "AI Plus", monthly_cents: 5000, includes: ["ai_agents"], caps: { ai_messages: null, ai_voice_minutes: 300 } });
  expect(setup.ai.unlimited).toEqual({ name: "AI Max", monthly_cents: null, includes: [], caps: { ai_messages: 5000, ai_voice_minutes: 1500 } });
  expect(setup.addon_prices).toEqual({ ai_agents: { monthly_cents: null, setup_cents: 49700 }, white_label: { monthly_cents: null, setup_cents: null }, lender_hub: { monthly_cents: 9700, setup_cents: 0 } });
});

test("Starter for 1 location with AI Pro instead of its AI Plus is $544.00", () =>
  expect(clientFeeCents({ planMonthly: 49700, locations: 1, addons: [], addonPrices: {}, ownTierPrice: 9700, planTierPrice: 5000 })).toBe(54400));
test("Starter for 2 locations with a $97.00 add-on is $1,188.00", () =>
  expect(clientFeeCents({ planMonthly: 49700, locations: 2, addons: ["lender_hub"], addonPrices: { lender_hub: { monthly_cents: 9700, setup_cents: null } }, ownTierPrice: null, planTierPrice: 5000 })).toBe(118800));
test("the same with AI Pro instead of AI Plus is $1,282.00: every part is per location", () =>
  expect(clientFeeCents({ planMonthly: 49700, locations: 2, addons: ["lender_hub"], addonPrices: { lender_hub: { monthly_cents: 9700, setup_cents: null } }, ownTierPrice: 9700, planTierPrice: 5000 })).toBe(128200));
test("caps are per location: AI Plus at 2 locations allows 3,000 replies; no cap stays no cap; no locations counts as one", () => {
  expect(clientCap(1500, 2)).toBe(3000);
  expect(clientCap(null, 2)).toBeNull();
  expect(clientCap(300, 0)).toBe(300);
});
test("no locations counts as one, an unpriced add-on and a tier below the plan's add nothing, no plan price gives null", () => {
  expect(clientFeeCents({ planMonthly: 49700, locations: 0, addons: ["lender_hub"], addonPrices: {}, ownTierPrice: 5000, planTierPrice: 9700 })).toBe(49700);
  expect(clientFeeCents({ planMonthly: null, locations: 2, addons: [], addonPrices: {}, ownTierPrice: 5000, planTierPrice: null })).toBeNull();
  // A tier of its own on a plan with no tier pays the whole tier price; an add-on with only a setup fee adds nothing a month.
  expect(clientFeeCents({ planMonthly: 49700, locations: 1, addons: ["ai_agents"], addonPrices: { ai_agents: { monthly_cents: null, setup_cents: 49700 } }, ownTierPrice: 5000, planTierPrice: null })).toBe(54700);
});

// planFeeCents reads a client's saved plan row (strings from the database) with the offer's setup: the price the Plan tab and Billing show.
test("planFeeCents is the fee a saved plan makes at the launch prices, per location", () => {
  const setup = offerSetup(DEFAULT_OFFER);
  const plan = (over: object) => ({ plan_key: "starter", addons: [] as string[], ai_tier: null, ...over });
  const withHub = offerSetup({ ...DEFAULT_OFFER, addons: { ...DEFAULT_OFFER.addons, modules: { lender_hub: { monthly_cents: 9700, setup_cents: null } } } });
  expect(planFeeCents(setup, plan({}), 1)).toBe(49700);
  expect(planFeeCents(withHub, plan({ addons: ["lender_hub"], ai_tier: "unlimited" }), 1)).toBe(64100); // $497 + $97 + (AI Pro $97 - AI Plus $50)
  expect(planFeeCents(withHub, plan({ addons: ["lender_hub"], ai_tier: "unlimited" }), 2)).toBe(128200);
  expect(planFeeCents(setup, plan({ plan_key: "growth", ai_tier: "growth" }), 1)).toBe(99700); // AI Plus is below Growth's AI Pro: nothing is added
  expect(planFeeCents(setup, plan({ addons: ["nope", "white_label"] }), 1)).toBe(49700 + 4900); // a key it does not know adds nothing
});
test("planFeeCents is null with no plan, an unknown plan or a plan with no price", () => {
  const setup = offerSetup(DEFAULT_OFFER);
  expect(planFeeCents(setup, { plan_key: null, addons: [], ai_tier: null }, 1)).toBeNull();
  expect(planFeeCents(setup, { plan_key: "gold", addons: [], ai_tier: null }, 1)).toBeNull();
  expect(planFeeCents(offerSetup({ ...DEFAULT_OFFER, plans: { ...DEFAULT_OFFER.plans, starter: { ...DEFAULT_OFFER.plans.starter, monthly_cents: null, groups: [] } } }), { plan_key: "starter", addons: [], ai_tier: null }, 1)).toBeNull();
});

// The AI add-on's radios on the Plan tab: one per outcome (PL11), the FR73 difference above the plan's tier, nothing at or below it.
test("aiAddonChoices: with no plan tier, None and each tier at its own price", () => {
  const setup = offerSetup(DEFAULT_OFFER);
  expect(aiAddonChoices(setup, null)).toEqual([
    { tier: null, label: "None" },
    { tier: "growth", label: "AI Plus: $50.00 a month per location" },
    { tier: "unlimited", label: "AI Pro: $97.00 a month per location" },
  ]);
  const unpriced = offerSetup({ ...DEFAULT_OFFER, addons: { ...DEFAULT_OFFER.addons, ai: { growth: { monthly_cents: null } } } });
  expect(aiAddonChoices(unpriced, null)[1]).toEqual({ tier: "growth", label: "AI Plus: no monthly price set" });
});
test("aiAddonChoices: the plan's own tier is the first choice, a higher tier reads as the difference, a lower one is not offered", () => {
  const setup = offerSetup(DEFAULT_OFFER);
  expect(aiAddonChoices(setup, "growth")).toEqual([
    { tier: null, label: "Included in the plan: AI Plus" },
    { tier: "unlimited", label: "AI Pro instead of AI Plus: $47.00 more a month per location" },
  ]);
  expect(aiAddonChoices(setup, "unlimited")).toEqual([{ tier: null, label: "Included in the plan: AI Pro" }]); // AI Plus is below it
});
test("aiAddonChoices: an unpriced plan tier counts as $0 for the difference, and a tier that costs no more changes nothing", () => {
  const withPrices = (growth: number | null, unlimited: number | null) =>
    offerSetup({ ...DEFAULT_OFFER, addons: { ...DEFAULT_OFFER.addons, ai: { growth: { monthly_cents: growth }, unlimited: { monthly_cents: unlimited } } } });
  expect(aiAddonChoices(withPrices(null, 9700), "growth")[1]!.label).toBe("AI Pro instead of AI Plus: $97.00 more a month per location"); // as clientFeeCents and SQL
  expect(aiAddonChoices(withPrices(9700, 9700), "growth")[1]!.label).toBe("AI Pro instead of AI Plus: no change to the fee");
  expect(aiAddonChoices(withPrices(5000, null), "growth")[1]!.label).toBe("AI Pro instead of AI Plus: no change to the fee");
  // the label and the fee agree: AI Pro on a plan with an unpriced AI Plus adds the whole $97.00
  expect(clientFeeCents({ planMonthly: 49700, locations: 1, addons: [], addonPrices: {}, ownTierPrice: 9700, planTierPrice: null })).toBe(59400);
});

// What a change adds to the one-time bill, to bill by hand (PL9): a new plan's setup fee, each new add-on's and each newly on AI-tier module's.
test("pendingSetupFees lists the new plan, each new add-on and the AI tier's modules, once, and only fees above $0", () => {
  const withHub = offerSetup({ ...DEFAULT_OFFER, addons: { ...DEFAULT_OFFER.addons, modules: { lender_hub: { monthly_cents: 9700, setup_cents: 29700 } } } });
  const plans = { starter: { name: "Starter", setup_cents: 49700 }, growth: { name: "Growth", setup_cents: 149700 }, complete: { name: "Complete", setup_cents: null } };
  const fees = (saved: { plan_key: "starter" | "growth" | "complete" | null; addons: ModuleKey[]; ai_tier: "growth" | "unlimited" | null }, plan: "starter" | "growth" | "complete", addons: ModuleKey[], ownTier: "growth" | "unlimited" | null) =>
    pendingSetupFees({ setup: withHub, plans, saved, plan, addons, ownTier });
  const none = { plan_key: null, addons: [], ai_tier: null };
  // A client with nothing yet: the plan, the add-on and the receptionist that comes with Starter's AI Plus.
  expect(fees(none, "starter", ["lender_hub"], null)).toEqual([
    { label: "Starter plan", cents: 49700 },
    { label: "Lender matching, submissions and commissions", cents: 29700 },
    { label: "AI receptionist (with AI Plus)", cents: 49700 },
  ]);
  // The tier named in the label is the one in force: an own AI Pro on Starter.
  expect(fees(none, "starter", [], "unlimited").at(-1)).toEqual({ label: "AI receptionist (with AI Pro)", cents: 49700 });
  // Already on Starter with AI Plus and the add-on: nothing new. Moving to AI Pro does not bill the receptionist again (it was on).
  const held = { plan_key: "starter" as const, addons: ["lender_hub" as const], ai_tier: null };
  expect(fees(held, "starter", ["lender_hub"], null)).toEqual([]);
  expect(fees(held, "starter", ["lender_hub"], "unlimited")).toEqual([]);
  // A new plan, though: Growth's setup fee only (its AI Pro does not turn on anything new).
  expect(fees(held, "growth", ["lender_hub"], null)).toEqual([{ label: "Growth plan", cents: 149700 }]);
  // A plan with no setup fee, and a client who has the receptionist on through an add-on, add nothing.
  expect(fees(none, "complete", [], null)).toEqual([{ label: "AI receptionist (with AI Pro)", cents: 49700 }]);
  expect(fees({ plan_key: "complete", addons: ["ai_agents"], ai_tier: null }, "complete", [], null)).toEqual([]);
});

// The "On now" column of the Plan tab: why a module is on, in the order core, own account, plan, add-on, AI tier.
test("moduleReason says why a module is on, or null", () => {
  const setup = offerSetup(DEFAULT_OFFER);
  const client = (over: object) => ({ internal: false, plan_key: "starter", addons: [] as string[], ai_tier: null, ...over });
  expect(moduleReason(setup, client({}), "crm")).toBe("Core");
  expect(moduleReason(setup, client({ plan_key: null }), "automations")).toBe("Core");
  expect(moduleReason(setup, client({}), "courses")).toBe("In the plan");
  expect(moduleReason(setup, client({}), "lender_hub")).toBeNull();
  expect(moduleReason(setup, client({ addons: ["lender_hub"] }), "lender_hub")).toBe("Add-on");
  expect(moduleReason(setup, client({ addons: ["courses"] }), "courses")).toBe("In the plan"); // the plan wins over an add-on it now includes
  expect(moduleReason(setup, client({}), "ai_agents")).toBe("AI tier"); // Starter's own AI Plus
  expect(moduleReason(setup, client({ plan_key: null }), "ai_agents")).toBeNull(); // no plan, no tier
  expect(moduleReason(setup, client({ plan_key: null, ai_tier: "unlimited" }), "ai_agents")).toBe("AI tier"); // a tier of its own with no plan
  expect(moduleReason(setup, client({ plan_key: null }), "courses")).toBeNull();
  expect(moduleReason(setup, client({ internal: true, plan_key: null }), "lender_hub")).toBe("Own account");
  expect(moduleReason(setup, client({ internal: true }), "crm")).toBe("Core");
  expect(moduleReason(setup, client({ plan_key: "gold", ai_tier: "gold" }), "courses")).toBeNull(); // an unknown plan or tier grants nothing
});

test.each([[1199, 1500, "ok"], [1200, 1500, "near"], [1500, 1500, "full"], [0, 0, "full"], [10_000, null, "ok"], [240, 300, "near"], [301, 300, "full"]] as const)("usageState(%i, %s) is %s", (used, included, state) =>
  expect(usageState(used, included)).toBe(state));
test("usageNotice uses client words and says when more come", () => {
  expect(usageNotice("ai_messages", { used: 1200, included: 1500 })).toBe("Written replies and drafts: 1,200 of 1,500 used this month.");
  expect(usageNotice("ai_messages", { used: 5000, included: 5000 })).toBe("Written replies and drafts: all 5,000 for this month are used. More come on the 1st, or sooner if the plan changes.");
  expect(usageNotice("ai_voice_minutes", { used: 300, included: 300 })).toBe("Receptionist minutes: all 300 for this month are used. Calls go to your usual line until the 1st, or sooner if the plan changes.");
  expect(usageNotice("ai_messages", { used: 0, included: 0 })).toBeNull();   // no AI tier: nothing to warn about
  expect(usageNotice("ai_messages", { used: 99, included: null })).toBeNull(); // no cap
  expect(usageNotice("ai_messages", { used: 1199, included: 1500 })).toBeNull();
});
test("no client-team label or notice names AI or a tool", () => {
  const banned = /\b(AI|GPT|Claude|Anthropic|chatbot|GoHighLevel|HighLevel|Supabase|Vercel|CRM)\b/i;
  for (const metric of USAGE_METRIC_KEYS) {
    expect(USAGE_METRICS[metric].clientLabel).not.toMatch(banned);
    for (const used of [1200, 1500]) {
      const notice = usageNotice(metric, { used, included: 1500 });
      expect(notice, `${metric} ${used}`).not.toBeNull();
      expect(notice).not.toMatch(banned);
    }
  }
});

test("hasModule: core always, own account everything, otherwise only what is listed", () => {
  expect(hasModule(undefined, "crm")).toBe(true);
  expect(hasModule(undefined, "automations")).toBe(true);
  expect(hasModule(undefined, "inbox")).toBe(true); // Ruling EN260: Conversations for every client, plan or no plan
  expect(hasModule(undefined, "calendar")).toBe(true); // Ruling EN368: calendars for every client too
  expect(hasModule(undefined, "courses")).toBe(false);
  const ent: Entitlements = { client_id: 7, all: false, modules: ["crm", "automations", "courses"], usage: {} };
  expect(hasModule(ent, "courses")).toBe(true);
  expect(hasModule(ent, "lender_hub")).toBe(false);
  expect(hasModule({ ...ent, all: true, modules: [] }, "lender_hub")).toBe(true);
  const none = noEntitlements(9);
  expect(none).toEqual({ client_id: 9, all: false, modules: ["crm", "automations", "inbox", "calendar"], usage: {} });
  expect(MODULE_KEYS.filter((k) => hasModule(none, k))).toEqual(["crm", "automations", "inbox", "calendar"]);
});
test("visibleNav drops items whose module is off and keeps items with no module", () => {
  const items: { href: string; module?: ModuleKey }[] = [{ href: "/a" }, { href: "/b", module: "lender_hub" }, { href: "/c", module: "crm" }, { href: "/d", module: "courses" }];
  const ent: Entitlements = { client_id: 7, all: false, modules: ["crm", "automations", "courses"], usage: {} };
  expect(visibleNav(items, ent).map((i) => i.href)).toEqual(["/a", "/c", "/d"]);
  expect(visibleNav(items, undefined).map((i) => i.href)).toEqual(["/a", "/c"]);
  expect(visibleNav(items, { ...ent, all: true })).toEqual(items);
});
test("sellableAddons leaves out core, included, AI-tier and planned modules", () => {
  const registry: ModuleRegistry = live("crm", "automations", "courses", "lender_hub", "ai_agents");
  expect(sellableAddons(registry, DEFAULT_SETUP, "starter")).toEqual(["lender_hub"]);
  expect(sellableAddons(MODULES, DEFAULT_SETUP, "growth")).toEqual(["lender_hub", "grant_desk"]); // the real registry: the lender hub and the grant desk (grant Task 21) are the live extras
  // A plan that leaves Courses out can sell it on its own; a tier that leaves the AI receptionist out still keeps it in the other tier.
  const setup = { ...DEFAULT_SETUP, plans: { ...DEFAULT_SETUP.plans, starter: { ...DEFAULT_SETUP.plans.starter, includes: [] } }, ai: { ...DEFAULT_SETUP.ai, growth: { ...DEFAULT_SETUP.ai.growth, includes: [] } } };
  expect(sellableAddons(registry, setup, "starter")).toEqual(["courses", "lender_hub"]);
  expect(sellableAddons(registry, { ...setup, ai: { growth: setup.ai.growth, unlimited: { ...setup.ai.unlimited, includes: [] } } }, "starter")).toEqual(["ai_agents", "courses", "lender_hub"]);
});
test.each([[null, 54400, 1, "plan"], [0, 54400, 1, "plan"], [49700, 49700, 1, "plan"], [45000, 49700, 1, "keep"], [0, null, 2, "keep"], [99400, 99400, 2, "keep"]] as const)("defaultFeeChoice(%s, %s, %i) is %s", (current, oldFee, locations, choice) =>
  expect(defaultFeeChoice(current, oldFee, locations)).toBe(choice)); // more than one location: keep (FR81 decision 20)
// What the Plan tab says after the New client form (?notice=): only while it is still true.
test("newClientNotice shows the plan notice only for a client with no plan that is not an own account", () => {
  const plan = "The client was created, but its plan could not be set. Set it here.";
  expect(newClientNotice("plan", { plan_key: null, internal: false })).toBe(plan);
  expect(newClientNotice("plan", { plan_key: "starter", internal: false })).toBeNull(); // set since
  expect(newClientNotice("plan", { plan_key: null, internal: true })).toBeNull(); // marked since: an own account needs no plan
  expect(newClientNotice("plan", { plan_key: "growth", internal: true })).toBeNull();
});
test("newClientNotice shows the own-account notice only while the client is not an own account", () => {
  const own = "The client was created. An owner must mark it as Trifecta's own account here.";
  expect(newClientNotice("own", { plan_key: null, internal: false })).toBe(own);
  expect(newClientNotice("own", { plan_key: "starter", internal: false })).toBe(own); // a plan set by hand does not mark it
  expect(newClientNotice("own", { plan_key: null, internal: true })).toBeNull(); // an owner marked it since
});
test.each([undefined, "", "gold", "toString", "__proto__", "constructor", ["plan", "own"], 1])("newClientNotice shows nothing for %j", (asked) => {
  expect(newClientNotice(asked, { plan_key: null, internal: false })).toBeNull();
});
