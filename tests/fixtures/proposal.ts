// Task 6's proposal fixture (tests/unit/proposals/build.test.ts), shared by the view test and the proposals e2e: Hartley HVAC with every
// estimate switched on, Growth (with a line on a planned module) as Option A and Starter as Option B, the CRM and AI receptionist live.
// Relative imports, so Playwright loads it as Vitest does.
import { loadAllPacks } from "../../src/lib/packs/load";
import type { OwnFigure, ProposalDraft, RoiPack } from "../../src/lib/proposals/draft";
import { MODULE_KEYS, MODULES, type ModuleKey, type ModuleRegistry } from "../../src/lib/proposals/modules";
import { DEFAULT_OFFER, offerFormSchema, toOfferForm, type OfferFormValues, type PlanKey } from "../../src/lib/proposals/offer";

// The packs are read once per test process (Task 92-12): reading and checking every pack file took about 20 ms a call, and a test that
// builds a hundred proposals spent seconds on it alone and 30 s under a full run's load. Each call still gets its own copy to change.
let packs: ReturnType<typeof loadAllPacks> | undefined;
export const roiPack = (key: string): RoiPack => {
  const p = (packs ??= loadAllPacks()).find((x) => x.key === key)!;
  return structuredClone({ key: p.key, name: p.name, version: p.version, roi: p.roi! });
};
// Exactly these modules live, every other one planned, whatever the real registry says today (the lender hub is live since Funding Task 25).
export const live = (...keys: ModuleKey[]): ModuleRegistry =>
  Object.fromEntries(
    MODULE_KEYS.map((k) => [
      k,
      { ...MODULES[k], ...(keys.includes(k) ? { status: "live", delivered_on: "trifecta", evidence: "src/x" } : { status: "planned", delivered_on: null, evidence: null }) },
    ]),
  ) as ModuleRegistry;
export const own = (typed: Record<string, string>): Record<string, OwnFigure> => Object.fromEntries(Object.entries(typed).map(([k, value]) => [k, { value, basis: "business" }]));

export type FormPlan = OfferFormValues["plans"]["starter"];
export const line = (title: string, monthly: string, module = "crm") => ({ module, title, what: `${title}: what`, why: `${title}: why`, monthly });
// Each plan carries the default includes and AI tier, so entitlements built from it are a real plan's, not an empty one.
const defaults = toOfferForm(DEFAULT_OFFER);
const keyedPlan = (key: PlanKey, name: string, monthly = "", setup = "", groups: FormPlan["groups"] = []): FormPlan =>
  ({ name, monthly, setup, usage: "", term: "", groups, includes: defaults.plans[key].includes, ai_tier: defaults.plans[key].ai_tier });
const { addon_prices, service_prices, ai } = defaults;
const hartleyForm: OfferFormValues = {
  addon_prices, service_prices, ai,
  plans: {
    starter: keyedPlan("starter", "Starter", "497", "497", [{ title: "Your new platform", lines: [line("Every lead in one place", "497")] }]),
    growth: keyedPlan("growth", "Growth", "1497", "2500", [{ title: "Your new platform", lines: [line("Every lead in one place", "1497")] }, { title: "Follow-up", lines: [line("Estimate follow-up", "0", "campaigns")] }]),
    complete: keyedPlan("complete", "Complete"),
  },
  annual_discount: "16.67", answer_rate: "98", text_share: "95", text_seconds: "60", pilot_days: "14", onboarding_days: "7", validity_days: "30",
  booking_url: "https://cal.example.com/renan", reply_email: "renan@example.com", demo_url: "", faq: [],
};
export const offer = offerFormSchema.parse(hartleyForm);

// The offer tests' own form (tests/unit/proposals/offer.test.ts, tests/unit/actions/offer.test.ts): no plan carries includes or an AI tier,
// and Growth's platform group holds two lines, 997 and 500.
export const plan = (name: string, monthly = "", setup = "", groups: FormPlan["groups"] = []): FormPlan => ({ name, monthly, setup, usage: "", term: "", groups, includes: [], ai_tier: "" });
export const form: OfferFormValues = {
  addon_prices, service_prices, ai,
  plans: {
    starter: plan("Starter", "497", "497", [{ title: "Your new platform", lines: [line("Every lead in one place", "497")] }]),
    growth: plan("Growth", "1497", "2500", [{ title: "Your new platform", lines: [line("Every lead in one place", "997"), line("Moving your data over", "500")] }]),
    complete: plan("Complete"),
  },
  annual_discount: "16.67", answer_rate: "98", text_share: "95", text_seconds: "60", pilot_days: "14", onboarding_days: "7", validity_days: "30",
  booking_url: "https://cal.example.com/renan", reply_email: "renan@example.com", demo_url: "", faq: [],
};

export const draft: ProposalDraft = {
  prepared_for: { person: "Pat Hartley", business: "Hartley HVAC" },
  pack_key: "hvac",
  locations: 1,
  figures: own({ inbound_calls_per_month: "500" }),
  show_estimates: { missed_calls_recovered: true, unsold_estimate_follow_up: true, membership_renewals: true, staff_hours_saved: true },
  staff_hours: "",
  gross_margin: "",
  show_wage: true,
  tools: [],
  option_a: "growth",
  include_options: true,
  note: "",
  missed_call_test: { date: "", placed: "", answered: "", recording_url: "" },
};
