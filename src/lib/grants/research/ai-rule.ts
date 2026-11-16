// Phase 3 Task 15 (spec §4.4.1, §8.4): a funder's rule on AI-written applications, for display only. The database decides what AI may do
// (public.grant_ai_drafting_scope, and private.grant_ai_drafting_require in every writer of drafted text); nothing here opens drafting.

/** Strictest first, the order of the gate in 20261115001500_grants_ai_rules.sql (its unit test compares the two). */
export const AI_RULES = ["prohibited", "no_substantial_ai", "disclosure_required", "disclosure_encouraged", "allowed"] as const;
export type AiUseRule = (typeof AI_RULES)[number];
export type DraftingScope = "full_drafting" | "strategy_outline_review_only";

/** The strictest of the rules in force; "not_stated" (check required) when there is none. */
export const strictest = (rules: readonly AiUseRule[]): AiUseRule | "not_stated" => AI_RULES.find((r) => rules.includes(r)) ?? "not_stated";

/** Drafting sections is open for allowed and the two disclosure rules; prohibited, no_substantial_ai and not_stated leave strategy, outlines and review. */
export const scopeOf = (rule: AiUseRule | "not_stated"): DraftingScope =>
  rule === "allowed" || rule === "disclosure_encouraged" || rule === "disclosure_required" ? "full_drafting" : "strategy_outline_review_only";
