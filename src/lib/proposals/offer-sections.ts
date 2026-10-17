import { PLAN_KEYS, type PlanKey } from "./plan-keys";

// The parts of Plans and prices that open one at a time (Task 98-4a): each plan, then the add-ons, terms and answers, in the page's order.
export const EXTRA_SECTIONS = ["addons", "ai", "services", "annual", "guarantee", "terms", "proof", "faq"] as const;
export type ExtraSection = (typeof EXTRA_SECTIONS)[number];
export type OfferSection = PlanKey | ExtraSection;
export const OFFER_SECTIONS: readonly OfferSection[] = [...PLAN_KEYS, ...EXTRA_SECTIONS];

const BY_FIELD: [RegExp, OfferSection][] = [
  [/^addon_prices\./, "addons"],
  [/^ai\./, "ai"],
  [/^service_prices\./, "services"],
  [/^annual_discount$/, "annual"],
  [/^(answer_rate|text_share|text_seconds)$/, "guarantee"],
  [/^(pilot_days|onboarding_days|validity_days|booking_url|reply_email)$/, "terms"],
  [/^demo_url$/, "proof"],
  [/^faq\./, "faq"],
];

// The part a field belongs to, by its id (its path in the save's input: "plans.growth.monthly", "faq.0.answer"); null for one that is in
// none ("recommended" is said above the plans).
export function sectionOf(field: string): OfferSection | null {
  const plan = /^plans\.([a-z]+)\./.exec(field)?.[1];
  if (plan) return (PLAN_KEYS as readonly string[]).includes(plan) ? (plan as PlanKey) : null;
  return BY_FIELD.find(([pattern]) => pattern.test(field))?.[1] ?? null;
}

// The first part, in the page's order, holding one of these fields: the one a failed save opens, so its first field in error takes focus.
export function firstSection(fields: string[]): OfferSection | null {
  const held = new Set(fields.map(sectionOf));
  return OFFER_SECTIONS.find((section) => held.has(section)) ?? null;
}
