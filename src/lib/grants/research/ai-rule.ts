// Phase 3 Task 15 (spec §4.4.1, §8.4): a funder's rule on AI-written applications, for display only. The database decides what AI may do
// (public.grant_ai_drafting_scope, and private.grant_ai_drafting_require in every writer of drafted text); nothing here opens drafting.

/** Strictest first, the order of the gate in 20261124000049_grants_ai_rules.sql (its unit test compares the two). */
export const AI_RULES = ["prohibited", "no_substantial_ai", "disclosure_required", "disclosure_encouraged", "allowed"] as const;
export type AiUseRule = (typeof AI_RULES)[number];
export type DraftingScope = "full_drafting" | "strategy_outline_review_only";

/** The strictest of the rules in force; "not_stated" (check required) when there is none. */
export const strictest = (rules: readonly AiUseRule[]): AiUseRule | "not_stated" => AI_RULES.find((r) => rules.includes(r)) ?? "not_stated";

/** Drafting sections is open for allowed and the two disclosure rules; prohibited, no_substantial_ai and not_stated leave strategy, outlines and review. */
export const scopeOf = (rule: AiUseRule | "not_stated"): DraftingScope =>
  rule === "allowed" || rule === "disclosure_encouraged" || rule === "disclosure_required" ? "full_drafting" : "strategy_outline_review_only";

// Phase 3 Task 16 (spec §8.4, §15.10): each rule in plain words, with what it means for our work, for a person with no grant expertise.
export const RULE_WORDS: Readonly<Record<AiUseRule | "not_stated", { label: string; tip: string }>> = {
  prohibited: { label: "AI-written text not accepted", tip: "The funder does not accept applications written with AI." },
  no_substantial_ai: { label: "No substantial AI-written text", tip: "The funder does not accept applications written mostly by AI." },
  disclosure_required: { label: "Allowed, with disclosure", tip: "AI help is allowed, and the application must say so in the funder's own words." },
  disclosure_encouraged: { label: "Allowed, disclosure asked for", tip: "AI help is allowed, and the funder asks applicants to say so." },
  allowed: { label: "Allowed", tip: "The funder's documents say AI help is allowed." },
  not_stated: { label: "Not recorded", tip: "No approved rule yet, so we treat it as the strictest until one is recorded and approved." },
};
export const SCOPE_WORDS: Readonly<Record<DraftingScope, string>> = {
  full_drafting: "Drafting sections is open.",
  strategy_outline_review_only: "We help with strategy, outlines and review only; sections are not drafted.",
};
/** A link-only document stores no text, so only a rule that limits AI can be recorded from it (GR048, ruling T15-e). */
export const LINK_ONLY_RULES: readonly AiUseRule[] = ["prohibited", "no_substantial_ai"];

/**
 * Task 37 (carry 3): whether a recorded rule needs checking, as public.grant_ai_drafting_scope (20261124000124) reads a rule's freshness. A
 * strict rule only limits, so it never does. One that opens drafting does once its source stopped holding it (`sourceChangedAt` set), its
 * cited item's licence term ended before `today` ("YYYY-MM-DD"), or the item cannot be read (null: it fails closed, as the gate).
 */
export function ruleNeedsChecking(rule: AiUseRule, sourceChangedAt: string | null, item: { licence_expires_on: string | null } | null, today: string): boolean {
  if (scopeOf(rule) !== "full_drafting") return false;
  return sourceChangedAt !== null || item === null || licenceEnded(item, today);
}

/** Task 42d (ruling T42c-c): whether a rule's cited item's licence term ended before `today` (an item the caller cannot read: not known). */
export const licenceEnded = (item: { licence_expires_on: string | null } | null, today: string) =>
  item !== null && item.licence_expires_on !== null && item.licence_expires_on < today;
/** What a rule that needs checking says: its licence ended, in the words of the owners' notice (grant_research_daily, 20261124000138), or its
 *  source document changed. */
export const CHECKING_WORDS = {
  source_changed: "Needs checking: its source document changed",
  licence_ended: "Needs checking: its source document's license has ended",
} as const;
/** Task 42d fix round 1 (M-4): whether a rule that needs checking says its licence ended. A marked rule says why it was marked
 *  (source_changed_reason: the daily run's "licence_ended", as its notice to the owners), so a term moved later never changes its story until
 *  the rule is checked again; one not marked yet, its item's term. */
export const saysLicenceEnded = (sourceChangedAt: string | null, reason: string | null, item: { licence_expires_on: string | null } | null, today: string) =>
  sourceChangedAt !== null ? reason === "licence_ended" : licenceEnded(item, today);
/** The words for rules that need checking: the licence ended only when it ended for every one of them. */
export const checkingWords = (rules: readonly { licenceEnded: boolean }[]) =>
  rules.length > 0 && rules.every((r) => r.licenceEnded) ? CHECKING_WORDS.licence_ended : CHECKING_WORDS.source_changed;
