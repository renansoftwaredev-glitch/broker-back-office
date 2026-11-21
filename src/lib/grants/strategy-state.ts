// Phase 3 Task 37 fix round 1 (task-37-review.md I-2, I-3, M-6, M-7; rulings T37-b, T37-c): the Strategy page's state, pure, and the one
// definition of an open missing item, which the guide's count, the "Missing items" list and the "Still open" list all read.
import { RECOMMENDATION_WORDS } from "./guide/words";

export type Recommendation = keyof typeof RECOMMENDATION_WORDS;
const RANK: readonly Recommendation[] = ["decline", "investigate", "proceed"];

/**
 * The brief's missing items still open, by claim id: neither accepted by the client with a note (`accepted` holds the step keys of this build's
 * client confirmations, evidence:<claim id>) nor fixed: a usable fact of its key, or a read document of its kind on or before its last day
 * (`today`, "YYYY-MM-DD"). A missing item named in words only is fixed by its acceptance alone. Task 39 fix round 1 (ruling T39-i):
 * reviewer comments are never read in Phase 3, so a stored (not disposed) one of them is enough; `stored` is its vault row's status.
 */
export function openGapIds(
  gaps: readonly { id: number; neededFactKey: string | null; neededDocKind: string | null }[],
  o: {
    usableKeys: ReadonlySet<string>;
    documents: readonly { kind: string; text_status: string; valid_until: string | null; stored: boolean }[];
    accepted: ReadonlySet<string>;
    today: string;
  },
): number[] {
  const present = (d: (typeof o.documents)[number]) => (d.kind === "reviewer_feedback" ? d.stored : d.text_status === "read");
  const fixed = (g: (typeof gaps)[number]) => g.neededFactKey !== null ? o.usableKeys.has(g.neededFactKey)
    : g.neededDocKind !== null && o.documents.some((d) => d.kind === g.neededDocKind && present(d) && (d.valid_until === null || d.valid_until >= o.today));
  return gaps.filter((g) => !o.accepted.has(`evidence:${g.id}`) && !fixed(g)).map((g) => g.id);
}

export type StrategyInput = {
  stage: string;
  decision: "eligible" | "ineligible" | "needs_verification" | null;
  ended: boolean;
  archived: boolean;
  /** the grant is certainly closed now */
  closed: boolean;
  profileState: "none" | "building" | "ready" | "approved";
  /** an owner or admin of the client's agency */
  admin: boolean;
  /** the newest built brief (ready, approved or stale) */
  brief: { status: string; recommendation: Recommendation | null; cap: Recommendation | null; testData: boolean; professionalReview: string | null } | null;
  /** a newer brief still building, or one that failed */
  pending: "building" | "failed" | null;
  /** the brief's live missing items, and those still open (openGapIds) */
  gaps: readonly { id: number; text: string }[];
  openGapIds: readonly number[];
  /** the client's confirmations recorded for this build of the brief, by step key */
  confirmed: ReadonlySet<string>;
  /** the points the brief lists for a grant professional, and the review or waiver recorded for every one */
  points: readonly string[];
  professional: "reviewed" | "waived" | "none";
};
export type StrategyState = {
  /** strategy work can change: not ended, not archived, not INELIGIBLE */
  open: boolean;
  /** the grant has research, ready or still building, so Start strategy research reads nothing (M-6) */
  researched: boolean;
  /** the page's one primary action */
  primary: "start" | "build" | "rebuild" | "submit" | "approve" | null;
  /** the recommendations the approval form offers (carry 7), and why each other one is not offered */
  allowed: Recommendation[];
  notOffered: { recommendation: Recommendation; why: string }[];
  /** what is still open, listed under Investigate further */
  openItems: string[];
  /** Not reviewed by a grant professional */
  waived: boolean;
};

/** The Strategy page's state (spec §10.3, §10.4, §13.2, §15.3): one primary action per state, the approval choices, what is still open. */
export function strategyState(i: StrategyInput): StrategyState {
  const open = !i.ended && !i.archived && i.decision !== "ineligible";
  const status = i.brief?.status ?? null;
  const buildable = i.profileState === "approved" && !i.closed;
  const before = i.stage === "eligibility_review" || i.stage === "client_information_needed";
  const primary: StrategyState["primary"] =
    !open ? null
      : before ? (i.decision !== null && !i.closed ? "start" : null)
      : i.pending === "building" ? null
      : status === "ready" ? (i.stage === "strategy_in_progress" ? "submit" : i.admin ? "approve" : null)
      : status === "stale" ? (buildable ? "build" : null)
      // T37-c: an approved brief to investigate further is built again from here, once the open items are settled
      : status === "approved" ? (i.brief!.recommendation === "investigate" && buildable ? "rebuild" : null)
      : i.stage === "strategy_in_progress" && buildable ? "build"
      : null;

  const cap = i.brief?.cap ?? "decline";
  const why = (rec: Recommendation) => i.closed && rec !== "decline" ? "the grant is closed."
    : rec === "proceed" && i.brief?.testData ? "this brief is built from test data."
    : RANK.indexOf(rec) > RANK.indexOf(cap) ? `the most this brief allows is ${RECOMMENDATION_WORDS[cap].label}.` : null;
  const choices = [...RANK].reverse();
  const stillOpen = new Set(i.openGapIds);
  return {
    open,
    researched: i.profileState !== "none",
    primary,
    allowed: choices.filter((rec) => why(rec) === null),
    notOffered: choices.flatMap((rec) => {
      const w = why(rec);
      return w ? [{ recommendation: rec, why: w }] : [];
    }),
    openItems: [
      ...i.gaps.filter((g) => stillOpen.has(g.id)).map((g) => g.text),
      ...(!i.confirmed.has("objectives") ? ["The client's confirmation of the objectives"] : []),
      ...(!i.confirmed.has("budget") ? ["The client's confirmation of the budget"] : []),
      ...(i.points.length > 0 && i.professional === "none" ? ["A grant professional's review of the points listed"] : []),
    ],
    waived: i.brief?.professionalReview === "waived" || (i.brief?.professionalReview == null && i.professional === "waived"),
  };
}
