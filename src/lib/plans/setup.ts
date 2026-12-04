// What a plan, an add-on and an AI tier turn on, and the rules every surface shares (plans spec §4–7, §10). Pure: imported by client
// components and by server code alike, so it touches no database and no file system. The SQL side (private.default_setup,
// private.offer_setup, private.client_setup) applies the same rules; the pinning tests keep the two equal.
import { formatMoney } from "@/lib/money";
import { MODULE_KEYS, MODULES, type ModuleKey, type ModuleRegistry } from "@/lib/proposals/modules";
import type { AgencyOffer, PlanKey } from "@/lib/proposals/offer";

// In every plan, never gated, never offered as a choice (FR62). Ruling EN260: Conversations (the inbox) is core, as in every GHL sub-account;
// Ruling EN368: so is the calendar (GHL has calendars on every plan). private.client_has_module, client_setup, client_entitlements and
// client_plan_set hold the same list (20261022200537_calendars.sql).
export const CORE_MODULE_KEYS = ["crm", "automations", "inbox", "calendar"] as const satisfies readonly ModuleKey[];
export const isCore = (key: ModuleKey): boolean => (CORE_MODULE_KEYS as readonly ModuleKey[]).includes(key);

// What costs Trifecta money per use, so an AI tier caps it per month (spec §7.1). `label` is for the agency; `clientLabel` is what the
// client's team reads, and names no AI or tool.
export const USAGE_METRICS = Object.freeze({
  ai_messages: Object.freeze({ unit: "message", label: "AI messages and drafts", clientLabel: "Written replies and drafts", atCap: "refuse" }),
  ai_voice_minutes: Object.freeze({ unit: "minute", label: "AI receptionist minutes", clientLabel: "Receptionist minutes", atCap: "hand_off" }),
} as const);
export type UsageMetric = keyof typeof USAGE_METRICS;
export const USAGE_METRIC_KEYS = Object.freeze(Object.keys(USAGE_METRICS) as UsageMetric[]);

// GoHighLevel's AI add-on mirrored (GR §7): internal keys, shown as their saved display names ("AI Plus", "AI Pro").
export const AI_TIERS = ["growth", "unlimited"] as const;
export type AiTier = (typeof AI_TIERS)[number];

export type Price = { monthly_cents: number | null; setup_cents: number | null };
export type PlanContents = { monthly_cents: number | null; includes: ModuleKey[]; ai_tier: AiTier | null };
export type AiTierSetup = { name: string; monthly_cents: number | null; includes: ModuleKey[]; caps: Record<UsageMetric, number | null> };
export type OfferSetup = { plans: Record<PlanKey, PlanContents>; ai: Record<AiTier, AiTierSetup>; addon_prices: Partial<Record<ModuleKey, Price>> };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

// The GoHighLevel defaults (FR67) at pricing.md's approved launch prices (FR72): plans include every non-core `included` module, both
// AI tiers every `ai` module, each list sorted. The same literal is private.default_setup() (Task 2): change both or neither, with the
// pinning tests in tests/unit/plans/setup.test.ts and supabase/tests/plans_entitlements.test.sql.
const INCLUDED: ModuleKey[] = ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards", "integrations", "online_store", "website_forms"];
export const DEFAULT_SETUP: Readonly<OfferSetup> = deepFreeze<OfferSetup>({
  plans: {
    starter: { monthly_cents: 49700, includes: INCLUDED, ai_tier: "growth" },
    growth: { monthly_cents: 99700, includes: INCLUDED, ai_tier: "unlimited" },
    complete: { monthly_cents: 229700, includes: INCLUDED, ai_tier: "unlimited" },
  },
  ai: {
    growth: { name: "AI Plus", monthly_cents: 5000, includes: ["ai_agents"], caps: { ai_messages: 1500, ai_voice_minutes: 300 } },
    unlimited: { name: "AI Pro", monthly_cents: 9700, includes: ["ai_agents"], caps: { ai_messages: 5000, ai_voice_minutes: 1500 } },
  },
  // The AI receptionist comes with an AI tier and only its setup fee is seeded (spec §5.3); white-label: FR81 decision 16.
  addon_prices: { ai_agents: { monthly_cents: null, setup_cents: 49700 }, white_label: { monthly_cents: 4900, setup_cents: 29700 } },
});

const saved = <T>(value: T | undefined, fallback: T): T => (value === undefined ? fallback : value);

// The saved offer laid over the defaults, part by part (spec §5.1): a part the offer holds wins, even a blank one; a missing part takes its
// default. Caps and add-on prices are read key by key. A plan's monthly price is always the saved one: the schema requires it.
export function offerSetup(offer: Pick<AgencyOffer, "plans" | "addons">): OfferSetup {
  const plan = (key: PlanKey): PlanContents => {
    const { monthly_cents, includes, ai_tier } = offer.plans[key];
    const fallback = DEFAULT_SETUP.plans[key];
    return { monthly_cents, includes: saved(includes, fallback.includes), ai_tier: saved(ai_tier, fallback.ai_tier) };
  };
  const tier = (key: AiTier): AiTierSetup => {
    const own = offer.addons.ai[key] ?? {};
    const fallback = DEFAULT_SETUP.ai[key];
    const caps = Object.fromEntries(USAGE_METRIC_KEYS.map((metric) => [metric, saved(own.caps?.[metric], fallback.caps[metric])])) as Record<UsageMetric, number | null>;
    return { name: saved(own.name, fallback.name), monthly_cents: saved(own.monthly_cents, fallback.monthly_cents), includes: saved(own.includes, fallback.includes), caps };
  };
  return {
    plans: { starter: plan("starter"), growth: plan("growth"), complete: plan("complete") },
    ai: { growth: tier("growth"), unlimited: tier("unlimited") },
    addon_prices: { ...DEFAULT_SETUP.addon_prices, ...offer.addons.modules },
  };
}

// The modules a client on `plan` may take on their own (spec §6.2): live, not core, not in the plan, and not in an AI tier (an AI module
// comes only with a tier), in MODULE_KEYS order. A planned module is never sold before it ships.
export function sellableAddons(registry: ModuleRegistry, setup: OfferSetup, plan: PlanKey): ModuleKey[] {
  const taken = new Set([...setup.plans[plan].includes, ...AI_TIERS.flatMap((tier) => setup.ai[tier].includes)]);
  return MODULE_KEYS.filter((key) => registry[key].status === "live" && !isCore(key) && !taken.has(key));
}

// The monthly fee a client's setup makes (spec §10, FR73): every part is per location, times the locations (at least 1). A tier of the
// client's own adds what it costs above the tier its plan includes, never below 0. null when the plan has no price yet.
export function clientFeeCents(input: {
  planMonthly: number | null;
  locations: number;
  addons: readonly ModuleKey[];
  addonPrices: Partial<Record<ModuleKey, Price>>;
  ownTierPrice: number | null;
  planTierPrice: number | null;
}): number | null {
  const { planMonthly, locations, addons, addonPrices, ownTierPrice, planTierPrice } = input;
  if (planMonthly === null) return null;
  const addonCents = addons.reduce((sum, key) => sum + (addonPrices[key]?.monthly_cents ?? 0), 0);
  const tierCents = ownTierPrice === null ? 0 : Math.max(0, ownTierPrice - (planTierPrice ?? 0));
  return Math.max(1, locations) * (planMonthly + addonCents + tierCents);
}

// The fee a client's saved plan makes (what the Plan tab and Billing show as the plan price): clientFeeCents for a plan row as the database holds
// it, so a key it does not know adds nothing. null with no plan, an unknown plan or a plan with no price.
export function planFeeCents(setup: OfferSetup, plan: { plan_key: string | null; addons: readonly string[]; ai_tier: string | null }, locations: number): number | null {
  if (plan.plan_key === null || !Object.hasOwn(setup.plans, plan.plan_key)) return null;
  const own = setup.plans[plan.plan_key as PlanKey];
  const tierPrice = (key: string | null) => (key !== null && (AI_TIERS as readonly string[]).includes(key) ? setup.ai[key as AiTier].monthly_cents : null);
  const addons = plan.addons.filter((key): key is ModuleKey => (MODULE_KEYS as readonly string[]).includes(key));
  return clientFeeCents({ planMonthly: own.monthly_cents, locations, addons, addonPrices: setup.addon_prices, ownTierPrice: tierPrice(plan.ai_tier), planTierPrice: tierPrice(own.ai_tier) });
}

// What a change adds to a client's one-time bill, to bill by hand (spec §6.2, PL9): the chosen plan's setup fee when the plan is new, each add-on
// not held before, and the setup fee of each module the AI tier now in force (the client's own, else the plan's) turns on that was not on
// before (the seeded AI receptionist). Only fees above $0 are listed. This feature never writes setup fees anywhere.
export function pendingSetupFees(input: {
  setup: OfferSetup;
  plans: Record<PlanKey, { name: string; setup_cents: number | null }>;
  saved: { plan_key: PlanKey | null; addons: readonly ModuleKey[]; ai_tier: AiTier | null };
  plan: PlanKey;
  addons: readonly ModuleKey[];
  ownTier: AiTier | null;
}): { label: string; cents: number }[] {
  const { setup, plans, saved, plan, addons, ownTier } = input;
  const tier = ownTier ?? setup.plans[plan].ai_tier;
  const wasOn = { ...saved, internal: false };
  return [
    ...(plan !== saved.plan_key ? [{ label: `${plans[plan].name} plan`, cents: plans[plan].setup_cents }] : []),
    ...addons.filter((key) => !saved.addons.includes(key)).map((key) => ({ label: MODULES[key].name, cents: setup.addon_prices[key]?.setup_cents ?? null })),
    ...(tier === null ? [] : setup.ai[tier].includes.filter((key) => moduleReason(setup, wasOn, key) === null).map((key) => ({ label: `${MODULES[key].name} (with ${setup.ai[tier].name})`, cents: setup.addon_prices[key]?.setup_cents ?? null }))),
  ].flatMap((item) => (item.cents !== null && item.cents > 0 ? [{ label: item.label, cents: item.cents }] : []));
}

// The radios of the AI add-on on a client's Plan tab (spec §6.2, FR73), one per outcome: the plan's own tier (or none) first, then only the
// tiers above it, each by what it adds: its own price when the plan has no tier, else the difference per location, never below 0 (a missing
// price counts as 0, as in clientFeeCents and SQL). A tier at or below the plan's is not offered: it would add nothing. `tier: null` is "no
// tier of its own", which also stands for an own tier equal to the plan's.
export function aiAddonChoices(setup: OfferSetup, planTier: AiTier | null): { tier: AiTier | null; label: string }[] {
  const name = (tier: AiTier) => setup.ai[tier].name;
  const above = AI_TIERS.filter((tier) => planTier === null || AI_TIERS.indexOf(tier) > AI_TIERS.indexOf(planTier));
  return [
    { tier: null, label: planTier === null ? "None" : `Included in the plan: ${name(planTier)}` },
    ...above.map((tier) => {
      const price = setup.ai[tier].monthly_cents;
      if (planTier === null) return { tier, label: `${name(tier)}: ${price === null ? "no monthly price set" : `${formatMoney(price)} a month per location`}` };
      const more = price === null ? 0 : price - (setup.ai[planTier].monthly_cents ?? 0);
      return { tier, label: `${name(tier)} instead of ${name(planTier)}: ${more > 0 ? `${formatMoney(more)} more a month per location` : "no change to the fee"}` };
    }),
  ];
}

// Why a module is on for a client, as the Plan tab's "On now" says it (spec §6.2), or null when it is off. The same union as private.client_setup:
// the plan's includes, the add-ons and the tier's includes (the client's own tier, else its plan's); an own account has everything.
export type ModuleReason = "Core" | "Own account" | "In the plan" | "Add-on" | "AI tier";
export function moduleReason(setup: OfferSetup, client: { internal: boolean; plan_key: string | null; addons: readonly string[]; ai_tier: string | null }, key: ModuleKey): ModuleReason | null {
  if (isCore(key)) return "Core";
  if (client.internal) return "Own account";
  const plan = client.plan_key !== null && Object.hasOwn(setup.plans, client.plan_key) ? setup.plans[client.plan_key as PlanKey] : null;
  if (plan?.includes.includes(key)) return "In the plan";
  if (client.addons.includes(key)) return "Add-on";
  const tier = client.ai_tier ?? plan?.ai_tier ?? null;
  return tier !== null && Object.hasOwn(setup.ai, tier) && setup.ai[tier as AiTier].includes.includes(key) ? "AI tier" : null;
}

// A client's monthly cap: the tier's cap per location times the locations, at least 1 (FR73). For display; SQL computes the enforced one.
export const clientCap = (tierCap: number | null, locations: number): number | null => (tierCap === null ? null : tierCap * Math.max(1, locations));

// Which fee choice the Plan tab starts on (spec §10). An added location is priced by hand until Plans and prices has a price for it
// (FR81 decision 20), so more than one location keeps the fee; otherwise the plan price, unless the fee was negotiated away from it.
export function defaultFeeChoice(current: number | null, oldFee: number | null, locations: number): "plan" | "keep" {
  if (locations > 1) return "keep";
  return current === null || current === 0 || current === oldFee ? "plan" : "keep";
}

// The share of a cap at which the notice starts [A, Decision 2].
export const NEAR_SHARE = 0.8;
export function usageState(used: number, included: number | null): "ok" | "near" | "full" {
  if (included === null) return "ok";
  if (used >= included) return "full";
  return used / included >= NEAR_SHARE ? "near" : "ok";
}

// The notice above a client's pages (spec §7.3), in the client's team's words. null with no AI tier (a cap of 0), no cap, or room left.
export function usageNotice(metric: UsageMetric, usage: { used: number; included: number | null }): string | null {
  const { used, included } = usage;
  if (included === null || included === 0) return null;
  const state = usageState(used, included);
  if (state === "ok") return null;
  const { clientLabel, atCap } = USAGE_METRICS[metric];
  const count = (n: number) => n.toLocaleString("en-US");
  if (state === "near") return `${clientLabel}: ${count(used)} of ${count(included)} used this month.`;
  const until = atCap === "refuse" ? "More come on the 1st" : "Calls go to your usual line until the 1st";
  return `${clientLabel}: all ${count(included)} for this month are used. ${until}, or sooner if the plan changes.`;
}

// What public.client_entitlements answers for one client: no plan name and no price.
export type Entitlements = { client_id: number; all: boolean; modules: ModuleKey[]; usage: Partial<Record<UsageMetric, { used: number; included: number | null }>> };
export const noEntitlements = (clientId: number): Entitlements => ({ client_id: clientId, all: false, modules: [...CORE_MODULE_KEYS], usage: {} });

// The module part of Entitlements: all a menu needs. The app shell gets only this, never the usage counts (spec §7.3: the client's team
// reads the notice text, not the raw numbers).
export type ModuleAccess = Pick<Entitlements, "all" | "modules">;

// Core is always on; an own account has everything; otherwise only what is listed. No entitlements read means the core only.
export const hasModule = (ent: ModuleAccess | undefined, key: ModuleKey): boolean => isCore(key) || (ent !== undefined && (ent.all || ent.modules.includes(key)));

// A menu lists only what the account can use (spec §8); an item with no module is never hidden.
export const visibleNav = <T extends { module?: ModuleKey }>(items: T[], ent: ModuleAccess | undefined): T[] =>
  items.filter((item) => item.module === undefined || hasModule(ent, item.module));

// What the Plan tab says to someone sent there from the New client form (as ?notice=<key>): the client was created, but nothing put it on a
// plan (a failed call) or marked it as Trifecta's own account (a client on an internal pack, made by an admin: only an owner may).
export const NEW_CLIENT_NOTICES = {
  plan: "The client was created, but its plan could not be set. Set it here.",
  own: "The client was created. An owner must mark it as the platform's own account here.",
} as const;

// The notice for `?notice=<asked>`, only while it is still true of the client: "plan" while it has no plan and is not an own account (which
// needs none), "own" while it is not one. Any other value shows nothing.
export function newClientNotice(asked: unknown, client: { plan_key: string | null; internal: boolean }): string | null {
  if (typeof asked !== "string" || !Object.hasOwn(NEW_CLIENT_NOTICES, asked)) return null;
  const key = asked as keyof typeof NEW_CLIENT_NOTICES;
  const open = key === "plan" ? client.plan_key === null && !client.internal : !client.internal;
  return open ? NEW_CLIENT_NOTICES[key] : null;
}
