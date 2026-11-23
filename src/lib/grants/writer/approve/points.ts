// Grant writer Phase 4 Task 23 (spec §16.5): the points a grant professional reviews, set by code, never by the operator. Its SQL twin,
// private.grant_writer_points (20261120002300_grants_writer_approvals.sql), gives the same keys in the same order from the database; the
// release (grant_writing_stage_move) asks it, so a sign-off covers what SQL counts. A professional_reviewed sign-off covers points, or an
// owner's or admin's professional_waived acknowledges each one. Pure.
import type { WriterInputV1 } from "../contract/packet-v1";

export const POINT_KEYS = ["budget", "federal", "cost_share", "indirect", "nih_nsf", "ai_rule", "human_judgement", "hand_checks", "strategy_waived"] as const;
export type PointKey = (typeof POINT_KEYS)[number];

export type PointsState = {
  federal: boolean; // the grant's funder is a federal agency, or no funder is known for it (fail closed)
  aiRule: string; // the funder's AI rule as it is now (grant_ai_drafting_scope), not the one frozen in the input
  budgetCategories: string[] | null; // the current budget's line categories; null when the proposal has no budget
  humanJudgement: boolean; // the newest finished review round holds a human_judgement finding
  handChecks: string[]; // every "Check by hand" key: the plan's (plan:<refKey>) and the export's (exportHandChecks)
};

export const POINT_WORDS: Record<PointKey, string> = {
  budget: "The application has a budget. A grant professional checks its costs, where each amount comes from and its justification.",
  federal: "The grant may be a federal award, so federal cost rules (2 CFR 200) may apply.",
  cost_share: "The funder requires cost share or matching funds. A grant professional checks what counts and how it is shown.",
  indirect: "The budget has an indirect cost line, or the funder states an indirect cost rule. A grant professional checks the rate and its base.",
  nih_nsf: "The funder is NIH or NSF, whose application rules are detailed. A grant professional checks the application against them.",
  ai_rule: "The funder's rule on AI use is not \"allowed\", or is not recorded. A grant professional checks how the text was written against it.",
  human_judgement: "The internal review has findings that need a person's judgement.",
  hand_checks: "Some items must be checked by hand against the funder's documents.",
  strategy_waived: "The grant professional's review of the strategy was waived.",
};

// whole words, as the SQL twin's \y boundaries read them
const NIH_NSF = /\b(nih|nsf)\b|national institutes? of health|national science foundation/i;

export function professionalPoints(input: WriterInputV1, state: PointsState): { key: string; words: string }[] {
  // each budget rule's kind; ruling T26b-c: a rule with no typed value is read by its statement's words
  const rules = input.packet.requirements.budgetRules.map((r) => (r.value === null ? r.text.toLowerCase() : r.value.kind));
  const holds: Record<PointKey, boolean> = {
    budget: state.budgetCategories !== null,
    federal: state.federal,
    cost_share: input.opportunity.costSharing === true || rules.some((k) => /cost.?shar|match/.test(k)),
    indirect: (state.budgetCategories ?? []).includes("indirect") || rules.some((k) => k.includes("indirect")),
    nih_nsf: NIH_NSF.test(input.opportunity.funderName ?? ""),
    ai_rule: state.aiRule !== "allowed",
    human_judgement: state.humanJudgement,
    hand_checks: state.handChecks.length > 0,
    strategy_waived: input.packet.strategy.professionalReview === "waived",
  };
  return POINT_KEYS.filter((k) => holds[k]).map((key) => ({ key, words: POINT_WORDS[key] }));
}
