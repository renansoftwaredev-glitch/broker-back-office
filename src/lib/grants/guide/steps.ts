// Phase 3 Task 36 (spec §13): the guided mode over one application's stored state. Pure; nothing here is stored but the sign-offs.
import type { PacketBlock } from "@/lib/grants/handoff/types";
import {
  ACTION_LABELS, BLOCKED_BY_ELIGIBILITY, BRIEF_AGAIN_LABEL, BRIEF_BUILDING_LABEL, CHECK_AGAIN, CLOSED_DECIDE_NOTE, DECLINE_LABEL, GUIDE_WORDS, INELIGIBLE_STEP,
  NOT_READY_FOR_WRITING, PACKET_BLOCK_WORDS, WITHDRAW_LABEL, WRITING_WHY,
} from "./words";

export const GUIDE_STEP_KEYS = ["profile", "documents", "rules", "eligibility", "disclosure", "research", "brief", "ask_client", "professional", "decide", "writing"] as const;
export type GuideStepKey = (typeof GUIDE_STEP_KEYS)[number];

export type GuideStep = {
  // withOpsSteps' own: Phase 4's writing, review, release and client steps, and "ops", Phase 5's next step (bridge B2-a, the Phase 4 merge)
  key: GuideStepKey | "write" | "own_review" | "release" | "client" | "ops"; title: string; why: string; state: "done" | "current" | "blocked" | "upcoming";
  who: "you" | "ask_client" | "grant_professional" | "owner_or_admin" | null; action: { label: string; href: string } | null; blockedBy: string | null;
};

export type GuideSnapshot = {
  base: string; clientId: number; applicationId: number; opportunityId: number; workspaceId: number; stage: string;
  decision: "eligible" | "ineligible" | "needs_verification" | null; closed: boolean; missingFactKeys: string[]; unconfirmedRuleFacts: number;
  reviewApproved: boolean; mayCoverServices: boolean; disclosureReviewed: boolean; profileState: "none" | "building" | "ready" | "approved";
  brief: { state: "none" | "building" | "ready" | "stale" | "approved"; recommendation: "proceed" | "investigate" | "decline" | null };
  signoffs: { objectives: boolean; budget: boolean; professional: "none" | "reviewed" | "waived" };
  /** The brief's missing_evidence claims whose fact is still not usable and that have no evidence:<claim_id> sign-off. */
  openEvidence: number; professionalPoints: { key: string; text: string }[]; testData: boolean;
  /** Prepared outside the platform (Phase 5's prep_track): the strategy steps and bridge B6 do not apply there. */
  outside?: boolean;
};

type PacketInput = Pick<GuideSnapshot, "stage" | "decision" | "closed" | "profileState" | "brief" | "mayCoverServices" | "disclosureReviewed" | "testData">;
// Task 51 fix rounds 1 and 2 (rulings T51-b, the T33 carry, and T51-d M-8): an approved brief is the one in force only from strategy_approval to
// ready_to_submit (an allow-list, so a submitted, awarded, declined or withdrawn application fails closed). An application moved back to
// strategy work (grant_application_stage_move) leaves the brief approved but not in force, and the guide reopens the brief step (T51-d I-4).
const BRIEF_IN_FORCE = ["strategy_approval", "drafting", "internal_review", "client_review", "ready_to_submit"];
const STRATEGY_WORK = ["discovered", "eligibility_review", "client_information_needed", "strategy_in_progress"];
// Phase 5 bridge B6: being written on the platform, where a stale brief is built and approved again without moving the stage
export const WRITING_STAGES: readonly string[] = ["drafting", "internal_review"];
export const beingWritten = (s: { stage: string; outside?: boolean }) => WRITING_STAGES.includes(s.stage) && !s.outside;
const movedBack = (s: Pick<GuideSnapshot, "stage" | "brief">) => s.brief.state === "approved" && STRATEGY_WORK.includes(s.stage);

/** test_data first (ruling T41-a: test data is never decided Eligible, GR047), then the first failing condition in the order of the
 * PacketBlock type. Task 51's packet uses the same function. An approved brief whose application moved back to strategy work is not approved. */
export function packetBlock(s: PacketInput): PacketBlock | null {
  if (s.testData) return "test_data";
  if (s.decision !== "eligible") return "not_eligible";
  if (s.closed) return "grant_closed";
  if (s.profileState !== "approved") return "profile_not_approved";
  if (s.brief.state === "none" || s.brief.state === "building") return "brief_missing";
  if (s.brief.state === "ready" || (s.brief.state === "approved" && !BRIEF_IN_FORCE.includes(s.stage))) return "brief_not_approved";
  if (s.brief.state === "stale") return "brief_stale";
  if (s.brief.recommendation !== "proceed") return "recommendation_not_proceed";
  if (s.mayCoverServices && !s.disclosureReviewed) return "disclosure_missing";
  return null;
}

const WHO: Record<GuideStepKey, GuideStep["who"]> = {
  profile: "you", documents: "you", rules: "you", eligibility: "you", disclosure: "ask_client", research: "you", brief: "you",
  ask_client: "ask_client", professional: "grant_professional", decide: "owner_or_admin", writing: null,
};
export function guideFor(s: GuideSnapshot): GuideStep[] {
  const grants = `/clients/${s.clientId}/grants`;
  const app = `${grants}/applications/${s.applicationId}`;
  // only routes that exist (APP_ROUTES): the rules and research pages belong to the grant, the profile and documents to the customer, and
  // the brief's steps to the application's Strategy page (Task 37)
  const strategy = `${app}/strategy`;
  const HREF: Record<GuideStepKey, string> = {
    profile: `${grants}/customers/${s.workspaceId}`, documents: `${grants}/customers/${s.workspaceId}/documents`, rules: `${grants}/${s.opportunityId}/requirements`,
    eligibility: app, disclosure: app, research: `${grants}/${s.opportunityId}/research`, brief: strategy, ask_client: strategy, professional: strategy, decide: strategy,
    writing: app,
  };
  const writing = beingWritten(s);
  if (s.decision === "ineligible") {
    return [{ key: "eligibility", ...INELIGIBLE_STEP, ...(writing && { why: WRITING_WHY.ineligible }), state: "current", who: "you",
      action: { label: writing ? CHECK_AGAIN : WITHDRAW_LABEL, href: app }, blockedBy: null }];
  }
  // B6-c: the writing rests on Eligible, so a decision that needs verification again comes first (test data is never decided Eligible, GR047)
  const recheck = writing && s.decision === "needs_verification" && !s.testData;
  // B6-f: approved again as Investigate further, the brief is the step to do (test data is never Proceed)
  const again = writing && s.brief.state === "approved" && s.brief.recommendation === "investigate" && !s.testData;
  const rebuild = writing && s.brief.state === "stale";
  const done: Record<GuideStepKey, boolean> = {
    profile: s.missingFactKeys.length === 0,
    documents: s.unconfirmedRuleFacts === 0,
    rules: s.reviewApproved,
    eligibility: s.decision !== null && !recheck,
    disclosure: s.disclosureReviewed,
    research: s.profileState === "approved",
    brief: (s.brief.state === "ready" || s.brief.state === "approved") && !movedBack(s) && !again, // spec §15.4: the step to redo
    ask_client: s.signoffs.objectives && s.signoffs.budget && s.openEvidence === 0,
    professional: s.professionalPoints.length === 0 || s.signoffs.professional !== "none",
    decide: s.brief.state === "approved",
    writing: packetBlock(s) === null,
  };
  const keys = GUIDE_STEP_KEYS.filter((k) => k !== "disclosure" || s.mayCoverServices);
  const currentAt = keys.findIndex((k) => !done[k]);
  // final review I-4: while the packet is blocked the writing step says so, with the block's words as its reason; after an approved Decline in
  // force its action is Withdraw (on the application page), whatever block comes first (FR-1 fix round 1: a closed grant, test data)
  const block = packetBlock(s);
  const words = (key: GuideStepKey) => (key === "writing" && block !== null ? { title: NOT_READY_FOR_WRITING, why: PACKET_BLOCK_WORDS[block] }
    : key === "eligibility" && recheck ? { title: CHECK_AGAIN, why: WRITING_WHY.eligibility }
    : key === "brief" && (rebuild || again) ? { title: GUIDE_WORDS.brief.title, why: again ? WRITING_WHY.investigate : WRITING_WHY.brief } : GUIDE_WORDS[key]);
  const declined = s.brief.state === "approved" && s.brief.recommendation === "decline" && BRIEF_IN_FORCE.includes(s.stage);
  return keys.map((key, i): GuideStep => {
    let { why } = words(key);
    let label = ACTION_LABELS[key];
    let state: GuideStep["state"] = i < currentAt || currentAt === -1 ? "done" : i === currentAt ? "current" : "upcoming";
    let blockedBy: string | null = null;
    if (key === "eligibility" && recheck) label = CHECK_AGAIN;
    if (key === "professional") why = [why, ...s.professionalPoints.map((p) => p.text)].join(" ");
    if (key === "brief") label = s.brief.state === "stale" || movedBack(s) || again ? BRIEF_AGAIN_LABEL : s.brief.state === "building" ? BRIEF_BUILDING_LABEL : label;
    if (s.closed && i > keys.indexOf("eligibility") && key !== "writing") why = `${why} ${CLOSED_DECIDE_NOTE}`;
    if (key === "decide" && s.closed) label = DECLINE_LABEL;
    if (state === "upcoming" && s.decision === null && (key === "research" || key === "brief")) { state = "blocked"; blockedBy = BLOCKED_BY_ELIGIBILITY; }
    const action = key !== "writing" ? { label, href: HREF[key] } : declined ? { label: WITHDRAW_LABEL, href: app } : null;
    return { key, title: words(key).title, why, state, who: WHO[key], action, blockedBy };
  });
}

export const nextStep = (s: GuideSnapshot): GuideStep | null => guideFor(s).find((x) => x.state === "current") ?? null;
