import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { saveAgencyOffer } from "@/lib/actions/offer";
import { DEFAULT_OFFER, toOfferForm, type OfferFormValues } from "@/lib/proposals/offer";
import { fake } from "./fake-supabase";

// Task 4's test form (tests/unit/proposals/offer.test.ts).
type FormPlan = OfferFormValues["plans"]["starter"];
const line = (title: string, monthly: string, module = "crm") => ({ module, title, what: `${title}: what`, why: `${title}: why`, monthly });
const plan = (name: string, monthly = "", setup = "", groups: FormPlan["groups"] = []): FormPlan => ({ name, monthly, setup, usage: "", term: "", groups, includes: [], ai_tier: "" });
const { addon_prices, service_prices, ai } = toOfferForm(DEFAULT_OFFER);
const form: OfferFormValues = { addon_prices, service_prices, ai, plans: {
    starter: plan("Starter", "497", "497", [{ title: "Your new platform", lines: [line("Every lead in one place", "497")] }]),
    growth: plan("Growth", "1497", "2500", [{ title: "Your new platform", lines: [line("Every lead in one place", "997"), line("Moving your data over", "500")] }]),
    complete: plan("Complete") },
  annual_discount: "16.67", answer_rate: "98", text_share: "95", text_seconds: "60", pilot_days: "14", onboarding_days: "7", validity_days: "30",
  booking_url: "https://cal.example.com/renan", reply_email: "renan@example.com", demo_url: "", faq: [] };

beforeEach(() => {
  fake.reset();
  fake.ok("agency_offer.upsert", [{ agency_id: 1 }]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const errorsFor = async (values: OfferFormValues, agency_id = 1) => {
  const result = await saveAgencyOffer({ agency_id, ...values });
  return result.ok ? null : (result.fieldErrors ?? {});
};

test("saves cents, basis points, the approved answers and the session user as updated_by, upserting on the agency", async () => {
  fake.ok("agency_offer.upsert", [{ agency_id: 1 }]);
  expect(await saveAgencyOffer({ agency_id: 1, ...form, faq: [{ question: "How long is setup?", answer: "Seven days." }] })).toEqual({ ok: true, data: { agency_id: 1 } });
  const call = fake.one("agency_offer.upsert");
  expect(fake.calls.map((c) => c.key)).toEqual(["agency_offer.upsert"]); // the save writes the offer and nothing else: no client's fee is touched (FR69)
  expect(call.payload).toMatchObject({ agency_id: 1, annual_discount_bp: 1667, updated_by: "user-1", plans: { starter: { monthly_cents: 49_700, groups: [{ lines: [{ monthly_cents: 49_700 }] }] } },
    terms: { demo_url: "" }, faq: [{ question: "How long is setup?", answer: "Seven days." }] });
  expect(Object.keys(call.payload as object).sort()).toEqual(["addons", "agency_id", "annual_discount_bp", "faq", "guarantee", "plans", "terms", "updated_by"]);
  expect(call.options).toEqual({ onConflict: "agency_id" });
});

test("an admin's save is refused by the database with the access message", async () => {
  fake.fail("agency_offer.upsert", { code: "42501", message: "new row violates row-level security policy" });
  expect(await saveAgencyOffer({ agency_id: 1, ...form })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
});

test("refuses text-back wording, bad amounts and lines that do not add up before any write", async () => {
  const short = plan("Growth", "1497", "2500", [{ title: "Text back every missed call", lines: [line("Every lead in one place", "1000")] }]);
  // A bad amount is a field error; the checks across fields (the sum, the text-back wording) wait until every field reads.
  expect(await errorsFor({ ...form, plans: { ...form.plans, starter: plan("Starter", "4.975", "497", form.plans.starter.groups), growth: short } }))
    .toEqual({ "plans.starter.monthly": "Enter an amount like 497 or 497.50" });
  expect(await errorsFor({ ...form, plans: { ...form.plans, growth: short } })).toEqual({
    "plans.growth.groups.0.title": "Missed-call text-back is on hold until counsel confirms it.",
    "plans.growth.monthly": "The line prices add up to $1,000.00; the monthly fee is $1,497.00. Make them equal.",
  });
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
});

test("a bad agency id never reaches the database, and no row back is Agency not found", async () => {
  expect(await errorsFor(form, 0)).toEqual({ agency_id: "Invalid id" });
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
  fake.ok("agency_offer.upsert", []);
  expect(await saveAgencyOffer({ agency_id: 1, ...form })).toEqual({ ok: false, error: "Agency not found." });
});

// ---- Task 5: what each plan includes, add-on prices, the AI add-on and the services
const MONEY = "Enter an amount like 497 or 497.50";
const CAP = "Use a whole number, or leave it blank for no cap";
// The form with a change laid over it.
const changed = (change: { plans?: Partial<OfferFormValues["plans"]>; addon_prices?: OfferFormValues["addon_prices"]; service_prices?: Partial<OfferFormValues["service_prices"]>; ai?: Partial<OfferFormValues["ai"]> }): OfferFormValues => ({
  ...form,
  plans: { ...form.plans, ...change.plans },
  addon_prices: { ...form.addon_prices, ...change.addon_prices },
  service_prices: { ...form.service_prices, ...change.service_prices },
  ai: { ...form.ai, ...change.ai },
});
const tier = (name: string, patch: Partial<OfferFormValues["ai"]["growth"]> = {}) => ({ ...form.ai.growth, name, ...patch });

test("saves addons with the plans", async () => {
  const values = changed({
    addon_prices: { lender_hub: { monthly: "97", setup: "" }, calendar: { monthly: "", setup: "49.50" } },
    service_prices: { content_service: { monthly: "500", setup: "200" } },
    ai: { unlimited: tier("AI Max", { monthly: "99", includes: ["ai_agents", "calendar"], caps: { ai_messages: "4000", ai_voice_minutes: "" } }) },
  });
  expect(await saveAgencyOffer({ agency_id: 1, ...values })).toEqual({ ok: true, data: { agency_id: 1 } });
  const { addons } = fake.one("agency_offer.upsert").payload as { addons: Record<string, unknown> };
  expect(addons).toMatchObject({
    modules: { lender_hub: { monthly_cents: 9_700, setup_cents: null }, calendar: { monthly_cents: null, setup_cents: 4_950 }, ai_agents: { monthly_cents: null, setup_cents: 49_700 } },
    ai: { growth: { name: "AI Plus", monthly_cents: 5_000, includes: ["ai_agents"], caps: { ai_messages: 1_500, ai_voice_minutes: 300 } } },
    services: { content_service: { monthly_cents: 50_000, setup_cents: 20_000 }, connection: { monthly_cents: 9_700, setup_cents: 49_700 } },
  });
  // A blank cap is no cap: it is stored as null, never 0 and never left out.
  expect((addons.ai as Record<string, unknown>).unlimited).toEqual({ name: "AI Max", monthly_cents: 9_900, includes: ["ai_agents", "calendar"], caps: { ai_messages: 4_000, ai_voice_minutes: null } });
});

test("saves what each plan includes and its AI tier inside the plans", async () => {
  const starter = { ...form.plans.starter, includes: ["billing", "lender_hub"], ai_tier: "unlimited" };
  await saveAgencyOffer({ agency_id: 1, ...changed({ plans: { starter } }) });
  expect(fake.one("agency_offer.upsert").payload).toMatchObject({ plans: { starter: { includes: ["billing", "lender_hub"], ai_tier: "unlimited" }, growth: { ai_tier: null } } });
});

test("refuses a save whose plan sells a live module it does not include", async () => {
  // lender_hub is live in the real registry; the plan has a line on it and neither the plan nor its AI tier includes it.
  const sells = { ...form.plans.starter, groups: [{ title: "Your new platform", lines: [line("Lender matching", "497", "lender_hub")] }] };
  const result = await saveAgencyOffer({ agency_id: 1, ...changed({ plans: { starter: sells } }) });
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { "plans.starter.includes": "This plan has a line on Lender matching, submissions and commissions but does not include it. Tick it under What this plan includes, or remove the line." },
  });
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
  // Ticked under the plan, or included by its AI tier, it saves.
  expect((await saveAgencyOffer({ agency_id: 1, ...changed({ plans: { starter: { ...sells, includes: ["lender_hub"] } } }) })).ok).toBe(true);
  const viaTier = { ...sells, ai_tier: "growth" };
  expect((await saveAgencyOffer({ agency_id: 1, ...changed({ plans: { starter: viaTier }, ai: { growth: tier("AI Plus", { includes: ["lender_hub"] }) } }) })).ok).toBe(true);
});

test("refuses a price, a setup fee or a cap that is not a whole number of cents or units, with no write", async () => {
  const bad: [string, OfferFormValues, string][] = [
    ["plans.starter.setup", changed({ plans: { starter: { ...form.plans.starter, setup: "-1" } } }), MONEY],
    ["addon_prices.calendar.monthly", changed({ addon_prices: { calendar: { monthly: "12.345", setup: "" } } }), MONEY],
    ["addon_prices.calendar.setup", changed({ addon_prices: { calendar: { monthly: "", setup: "-5" } } }), MONEY],
    ["service_prices.connection.monthly", changed({ service_prices: { connection: { monthly: "1e3", setup: "" } } }), MONEY],
    ["service_prices.content_service.setup", changed({ service_prices: { content_service: { monthly: "", setup: "NaN" } } }), MONEY],
    ["ai.growth.monthly", changed({ ai: { growth: tier("AI Plus", { monthly: "abc" }) } }), MONEY],
    ["addon_prices.calendar.monthly", changed({ addon_prices: { calendar: { monthly: "100000001", setup: "" } } }), "Use an amount up to $100,000,000.00"],
    ["ai.growth.caps.ai_messages", changed({ ai: { growth: tier("AI Plus", { caps: { ai_messages: "-1", ai_voice_minutes: "300" } }) } }), CAP],
    ["ai.growth.caps.ai_messages", changed({ ai: { growth: tier("AI Plus", { caps: { ai_messages: "1.5", ai_voice_minutes: "300" } }) } }), CAP],
    ["ai.unlimited.caps.ai_voice_minutes", changed({ ai: { unlimited: tier("AI Pro", { caps: { ai_messages: "5000", ai_voice_minutes: "many" } }) } }), CAP],
    ["ai.growth.caps.ai_messages", changed({ ai: { growth: tier("AI Plus", { caps: { ai_messages: "10000001", ai_voice_minutes: "300" } }) } }), CAP],
  ];
  for (const [path, values, message] of bad) expect(await errorsFor(values), `${path}: ${message}`).toEqual({ [path]: message });
  // Called directly with numbers instead of text, it is refused too.
  expect(await errorsFor(changed({ ai: { growth: tier("AI Plus", { monthly: 50 as unknown as string }) } }))).toHaveProperty("ai.growth.monthly");
  expect(await errorsFor(changed({ ai: { growth: tier("AI Plus", { caps: { ai_messages: -1 as unknown as string, ai_voice_minutes: "300" } }) } }))).toHaveProperty(["ai.growth.caps.ai_messages"]);
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
});

test("a core module, an unknown module and a monthly price on an AI tier's module are refused as add-ons", async () => {
  expect(await errorsFor(changed({ addon_prices: { crm: { monthly: "5", setup: "" } } }))).toEqual({ "addon_prices.crm": "Core modules are always included" });
  expect(await errorsFor(changed({ addon_prices: { nonsense: { monthly: "5", setup: "" } } }))).toEqual({ "addon_prices.nonsense": "Choose a module" });
  // The AI receptionist comes with an AI tier: its setup fee is sold, its monthly price is the tier's.
  const asAddon = { ai_agents: { monthly: "97", setup: "497" } };
  const message = "This comes with an AI tier, not on its own. Clear its monthly price; its setup fee can stay.";
  expect(await errorsFor(changed({ addon_prices: asAddon }))).toEqual({ "addon_prices.ai_agents.monthly": message });
  // A tier an owner adds a priced module to takes that module off the one-module list too.
  expect(await errorsFor(changed({ addon_prices: { calendar: { monthly: "19", setup: "" } }, ai: { unlimited: tier("AI Pro", { includes: ["ai_agents", "calendar"] }) } }))).toEqual({ "addon_prices.calendar.monthly": message });
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
  expect((await saveAgencyOffer({ agency_id: 1, ...changed({ addon_prices: { ai_agents: { monthly: "", setup: "497" } } }) })).ok).toBe(true); // the seeded default
});

test("a seeded add-on price counts even when the save omits its key, and a tier needs its own name", async () => {
  // white_label is seeded at $49 a month; a direct call that leaves it out and puts it in a tier still reads it, so it is refused.
  const without = Object.fromEntries(Object.entries(form.addon_prices).filter(([key]) => key !== "white_label"));
  const inTier = tier("AI Pro", { includes: ["ai_agents", "white_label"] });
  expect(await errorsFor({ ...form, addon_prices: without, ai: { ...form.ai, unlimited: inTier } })).toEqual({
    "addon_prices.white_label.monthly": "This comes with an AI tier, not on its own. Clear its monthly price; its setup fee can stay.",
  });
  // Cleared in the form (a blank entry wins over the default), the same save passes.
  expect((await saveAgencyOffer({ agency_id: 1, ...form, addon_prices: { ...form.addon_prices, white_label: { monthly: "", setup: "297" } }, ai: { ...form.ai, unlimited: inTier } })).ok).toBe(true);
  // Names are compared trimmed and without case; the error is on the second tier's field.
  const dup = { "ai.unlimited.name": "Give each tier its own name." };
  expect(await errorsFor({ ...form, ai: { ...form.ai, unlimited: tier("  ai PLUS ") } })).toEqual(dup);
  expect(await errorsFor({ ...form, ai: { growth: tier("AI Pro"), unlimited: tier("AI Pro") } })).toEqual(dup);
  expect((await saveAgencyOffer({ agency_id: 1, ...form, ai: { ...form.ai, unlimited: tier("AI Max") } })).ok).toBe(true);
});
