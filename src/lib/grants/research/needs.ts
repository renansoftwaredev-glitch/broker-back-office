// Phase 3 Task 33 (spec §13.2): the points a grant professional should read are set by code from fixed triggers, never by the operator. The
// worker stores the keys in grant_strategy_briefs.professional_points; grant_brief_approve and grant_signoff_add hold a review or waiver to
// every key. Each brief claim's `needs` follows its section (spec §10.1). Pure.
import type { AiUseRule } from "./ai-rule";
import type { BriefSectionKey } from "./claims";

export const PROFESSIONAL_TRIGGERS = ["support_unclear", "cost_share", "budget_rule", "federal_award", "funder_nih_nsf", "ai_rule_not_allowed", "rule_other", "services_federal"] as const;
export type ProfessionalTrigger = (typeof PROFESSIONAL_TRIGGERS)[number];

export type NeedsContext = {
  /** the support check answered unclear on a gating item */
  unclearGating: boolean;
  costShareRequired: boolean;
  /** an indirect-cost or other budget rule applies */
  budgetRuleApplies: boolean;
  /** 2 CFR 200 applies */
  federalAward: boolean;
  /** the grant's funder and each ancestor (grant_funder_chain), as funder keys */
  funderKeys: readonly string[];
  /** the effective rule as grant_ai_drafting_scope gives it now: a stale or out-of-term rule already reads not_stated (carry 3) */
  aiRule: AiUseRule | "not_stated";
  /** an eligibility rule of kind other */
  hasOtherRule: boolean;
  /** the grant may cover our services under a federal award (spec §12.6) */
  servicesFederal: boolean;
};

const NIH_NSF = ["us:hhs-nih", "us:nsf"];

const POINTS: Record<ProfessionalTrigger, { applies: (c: NeedsContext) => boolean; text: string }> = {
  support_unclear: { applies: (c) => c.unclearGating, text: "A rule that decides who can apply was not clear in the funder's documents." },
  cost_share: { applies: (c) => c.costShareRequired, text: "The grant requires cost share or a match." },
  budget_rule: { applies: (c) => c.budgetRuleApplies, text: "An indirect-cost or other budget rule applies to this grant." },
  federal_award: { applies: (c) => c.federalAward, text: "This is a federal award, so the federal grant rules (2 CFR 200) apply." },
  funder_nih_nsf: { applies: (c) => c.funderKeys.some((k) => NIH_NSF.includes(k)), text: "The funder is NIH or NSF, which set their own application rules." },
  ai_rule_not_allowed: { applies: (c) => c.aiRule !== "allowed", text: "The funder's rule on AI-written text limits it, or has not been recorded." },
  rule_other: { applies: (c) => c.hasOtherRule, text: "An eligibility rule needs a person's judgement." },
  services_federal: { applies: (c) => c.servicesFederal, text: "This grant may pay for our services under a federal award." },
};

/** A stored point's words (grant_strategy_briefs.professional_points holds the keys); null for a key no longer in the list. */
export const pointText = (key: string): string | null => (Object.hasOwn(POINTS, key) ? POINTS[key as ProfessionalTrigger].text : null);

/** Every point that applies, in the order of PROFESSIONAL_TRIGGERS. */
export function professionalPoints(ctx: NeedsContext): { key: ProfessionalTrigger; text: string }[] {
  return PROFESSIONAL_TRIGGERS.filter((key) => POINTS[key].applies(ctx)).map((key) => ({ key, text: POINTS[key].text }));
}

/** Who must read a claim: every objectives claim asks the client, every budget claim is for a grant professional, and so is any claim
 *  resting on a gating item the support check found unclear. */
export function needsFor(claim: { section: BriefSectionKey; fromUnclear: boolean }, ctx: NeedsContext): "none" | "ask_client" | "grant_professional" {
  if (claim.section === "objectives") return "ask_client";
  if (claim.section === "budget" || (claim.fromUnclear && ctx.unclearGating)) return "grant_professional";
  return "none";
}
