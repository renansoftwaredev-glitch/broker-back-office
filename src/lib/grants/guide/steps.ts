// Phase 3 Task 36 (spec §13): the guided mode over one application's stored state. Pure; nothing here is stored but the sign-offs.
import type { RecordRead } from "@/lib/grants/findings";
import type { PacketBlock } from "@/lib/grants/handoff/types";
import {
  ACTION_LABELS, BLOCKED_BY_ELIGIBILITY, BRIEF_AGAIN_LABEL, BRIEF_BUILDING_LABEL, CHECK_AGAIN, CHECK_RUNNING, CLOSED_DECIDE_NOTE, DECLINE_LABEL, GUIDE_WORDS,
  INELIGIBLE_STEP, NOT_READY_FOR_WRITING, PACKET_BLOCK_WORDS, SEE_FINDINGS, SETTLE_TITLE, SETTLE_THEN, WITHDRAW_LABEL, WRITING_WHY, changedWhy,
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
  /** Why the newest built brief is out of date, in the Strategy page's words (bridge B6, fix round 1, M3); null when it is not. */
  staleReason?: string | null;
  /** Bridge B6 (fix round 1, I2): the eligibility check of an application being written, read only where it decides the next step (none for an Eligible
   *  one whose brief is in force): `queued`, a check waits or runs; `outdated`, a check now would answer differently; `needs`, what the latest one lists
   *  that a person settles, under the guide step it belongs to; `read`, what reads the grant's record again (fix round 4: the findings table's too). */
  check?: { queued: boolean; outdated: boolean; needs: Partial<Record<"profile" | "documents" | "eligibility", CheckNeed>>; read?: RecordRead | null };
};
/** One thing the latest check lists: the finding's words, who settles it, and the place the finding links. Fix round 3 (I-A): none of either for a
 *  record being read again by itself, with the step's own `title`; `only`, nothing else is left (a grant its source no longer lists: Withdraw). Fix round
 *  4 (review-fix3.md m-1): `then`, what follows it in place of SETTLE_THEN. */
export type CheckNeed = { words: string; who: GuideStep["who"]; action: { label: string; href: string } | null; title?: string; only?: true; then?: string };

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
  const only = (step: Pick<GuideStep, "key" | "title" | "why" | "who" | "action">): GuideStep[] => [{ ...step, state: "current", blockedBy: null }];
  const withdraw = { label: WITHDRAW_LABEL, href: app };
  // fix round 1 (I1): a grant that closed while it was written has nothing left but Withdraw (GR006 refuses the check and the brief); test data is
  // written to the end whatever its dates
  if (writing && s.closed && !s.testData) return only({ key: "writing", title: NOT_READY_FOR_WRITING, why: WRITING_WHY.closed, who: "you", action: withdraw });
  // B6-c: while it is written on the platform, live (test data is never decided Eligible, GR047), what the decision needs comes first. Fix round 1 (I2):
  // a check that waits or runs, then the check again when it would answer differently, then what the latest one lists for a person
  const check = writing && !s.testData ? s.check : undefined;
  const running = { key: "eligibility" as const, ...CHECK_RUNNING, who: null, action: null };
  const recheckStep = { key: "eligibility" as const, title: CHECK_AGAIN, why: WRITING_WHY.eligibility, who: "you" as const, action: { label: CHECK_AGAIN, href: app } };
  if (s.decision === "ineligible") {
    return only(check?.queued ? running : check?.outdated ? recheckStep
      : { key: "eligibility", ...INELIGIBLE_STEP, ...(writing && { why: WRITING_WHY.ineligible }), who: "you", action: withdraw });
  }
  const unsettled = writing && s.decision === "needs_verification" && !s.testData;
  // B6-f: approved again as Investigate further, the brief is the step to do (test data is never Proceed)
  const again = writing && s.brief.state === "approved" && s.brief.recommendation === "investigate" && !s.testData;
  const rebuild = writing && s.brief.state === "stale";
  const checking = check?.queued === true && (unsettled || rebuild || again); // GR058 refuses the brief meanwhile
  const recheck = unsettled && !checking && check?.outdated === true;
  const settle = unsettled && !checking && !recheck;
  const listed = !checking && !recheck; // an outdated check's list is no one's step
  // fix round 3 (I-A): a grant its source no longer lists has nothing left but Withdraw, as a closed one
  const last = settle ? check?.needs.eligibility : undefined;
  if (last?.only) return only({ key: "eligibility", title: last.title ?? SETTLE_TITLE, why: last.words, who: last.who, action: last.action });
  const done: Record<GuideStepKey, boolean> = {
    profile: !listed || s.missingFactKeys.length === 0,
    documents: !listed || s.unconfirmedRuleFacts === 0,
    rules: !listed || s.reviewApproved,
    eligibility: s.decision !== null && !unsettled && !checking,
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
  const need = (key: GuideStepKey): CheckNeed | undefined => (!settle ? undefined
    : key === "eligibility" ? (check?.needs.eligibility ?? { words: SETTLE_TITLE + ".", who: "you", action: { label: SEE_FINDINGS, href: `${app}#findings-heading` } })
    : key === "profile" || key === "documents" ? check?.needs[key] : undefined);
  const words = (key: GuideStepKey) => (key === "writing" && block !== null ? { title: NOT_READY_FOR_WRITING, why: PACKET_BLOCK_WORDS[block] }
    : key === "eligibility" && checking ? CHECK_RUNNING
    : key === "eligibility" && recheck ? recheckStep
    : key === "eligibility" && settle ? { title: SETTLE_TITLE, why: need("eligibility")!.words }
    : key === "brief" && (rebuild || again) ? { title: GUIDE_WORDS.brief.title, why: again ? WRITING_WHY.investigate : changedWhy(s.staleReason ?? null) } : GUIDE_WORDS[key]);
  const declined = s.brief.state === "approved" && s.brief.recommendation === "decline" && BRIEF_IN_FORCE.includes(s.stage);
  return keys.map((key, i): GuideStep => {
    let { why } = words(key);
    let label = ACTION_LABELS[key];
    let state: GuideStep["state"] = i < currentAt || currentAt === -1 ? "done" : i === currentAt ? "current" : "upcoming";
    let blockedBy: string | null = null;
    const own = state === "current" ? need(key) : undefined;
    if (own) why = `${own.words} ${own.then ?? SETTLE_THEN}`;
    if (key === "eligibility" && recheck) label = CHECK_AGAIN;
    if (key === "professional") why = [why, ...s.professionalPoints.map((p) => p.text)].join(" ");
    if (key === "brief") label = s.brief.state === "stale" || movedBack(s) || again ? BRIEF_AGAIN_LABEL : s.brief.state === "building" ? BRIEF_BUILDING_LABEL : label;
    if (s.closed && i > keys.indexOf("eligibility") && key !== "writing") why = `${why} ${CLOSED_DECIDE_NOTE}`;
    if (key === "decide" && s.closed) label = DECLINE_LABEL;
    if (state === "upcoming" && s.decision === null && (key === "research" || key === "brief")) { state = "blocked"; blockedBy = BLOCKED_BY_ELIGIBILITY; }
    const action = own ? own.action : key === "eligibility" && checking ? null : key !== "writing" ? { label, href: HREF[key] } : declined ? withdraw : null;
    return { key, title: own?.title ?? words(key).title, why, state, who: own ? own.who : key === "eligibility" && checking ? null : WHO[key], action, blockedBy };
  });
}

export const nextStep = (s: GuideSnapshot): GuideStep | null => guideFor(s).find((x) => x.state === "current") ?? null;
