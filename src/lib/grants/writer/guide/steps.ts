// Grant writer Phase 4 Task 24 (spec §17): the writing guide, steps 12 to 20, continuing Phase 3's guide after step 11 ("Ready for
// writing"). Pure, like Phase 3's guideFor: one application's state in (WriterSnapshot, loaded by data.ts's loadWriterSnapshot), the steps
// out, each with its title, why it matters, its state, who acts, one action and what stops it, in WRITER_WORDS' words.
// States: the first step not done is `current` (exactly one, until Phase 5's stages move past client review); its `blockedBy`, when set,
// says what has to happen first (no research yet, research that changed, a review running, test data at the release, the client's
// approval at step 20, (fix wave FW-b) at internal review a change only drafting allows, and (fix wave round 1, I1) a critical finding of the
// compliance pass the release refuses). A later step that can never be done on this application is `blocked` (test data: the release and the client's
// approval); any other later step is `done` when its own condition holds already (a sign-off given early), else `upcoming`.
// An action's href is a page of this application; one that ends in #start, #take-research, #send-to-review or #send-back is a control on
// the Writing page itself, which the page draws as a button.
import { beingWritten, type GuideStep } from "@/lib/grants/guide/steps";
import { INELIGIBLE_STEP, PACKET_BLOCK_WORDS, WITHDRAW_LABEL } from "@/lib/grants/guide/words";
import type { PacketBlock } from "@/lib/grants/handoff/types";
import type { SectionStatus } from "../status";
import { type GuideN, WRITER_WORDS } from "./words";

export type GuideWho = "you" | "ask_client" | "grant_professional" | "owner_or_admin" | "client";
export type GuideStepView = {
  n: GuideN;
  title: string;
  why: string;
  state: "done" | "current" | "blocked" | "upcoming";
  who: GuideWho | null;
  past?: true; // the action is the way past what stops the step, `who` its person: Phase 3's step's (null: a check that runs), else anyone
  action: { label: string; href: string } | null;
  blockedBy: string | null;
};

export type WriterSnapshot = {
  base: string; // /clients/<id>/grants/applications/<id>: every action's href starts with it
  stage: string; // the application's stage
  outside: boolean; // prepared outside the platform (Phase 5's prep_track), where no Phase 4 move is allowed
  testData: boolean; // the research, its grant or the proposal is not live (fixture or simulated)
  input: { current: boolean } | null; // the research the writing is on (else the one waiting for Start writing); current: no newer research waits
  // Phase 3's block on the research that waits, with its step's action: live, before Start writing, or (B6-c) while the writing's research is not current;
  // words: the guide's own step, when what eligibility needs or a closed grant comes first (fix round 1, I1, I2), so the two never differ; who: its person
  blocked?: { block: PacketBlock; way: { label: string; href: string } | null; words: string | null; who?: GuideStep["who"] };
  started: boolean; // the writing started: a proposal exists
  scope: string; // what the funder's AI rule allows now: full_drafting, or strategy_outline_review_only
  planConfirmed: boolean;
  sections: { id: number; title: string; required: boolean; status: SectionStatus }[]; // the plan, in order, with sectionStatus
  budget: { needed: boolean; state: "none" | "draft" | "confirmed"; earlierResearch: boolean; askClient: boolean }; // needed: one exists, or the funder states budget rules
  // the newest round; fix wave round 1 (I1): openCritical counts the reviewer's open critical findings, as GR110 does (FW-e M6), and
  // codeCritical says each critical finding of the compliance pass the release refuses (T17-a), its problem then its advice
  review: { state: "none" | "running" | "failed" | "done"; roundNo: number; onCurrentText: boolean; openCritical: number; codeCritical: string[]; openJudgement: number };
  pointsOpen: number; // professional points no counting review or waiver covers
  handChecksOpen: number; // "Check by hand" items no counting sign-off ticks
  released: boolean; // released to the client: a release was recorded and the stage is client review or later
  changedAfterRelease?: string | null; // B6-d: what the note says once the strategy brief went stale after the release (client review, ready to submit)
  ineligible?: boolean; // fix round 1 (M8): the decision is ineligible after the release, so the one step is Phase 3's Withdraw
};

const W = WRITER_WORDS;
const AFTER_RELEASE = new Set(["client_review", "ready_to_submit", "submitted", "awarded", "declined"]);
const PHASE_5 = new Set(["ready_to_submit", "submitted", "awarded", "declined"]);
/** Where the text can go back to drafting (spec §16.1, contract §12 R-a): the Writing page, and (fix wave FW-b) the pages that say to fix text. */
export const BACK_STAGES: ReadonlySet<string> = new Set(["internal_review", "client_review"]);
/** The way past research Phase 3 holds back: its step's own action, else Open the application (`base`); step 12 shows it, and (delta review
 *  M4) so do Start writing and Take the new research under their refusal. */
export const blockedWay = (action: { label: string; href: string } | null, base: string) => action ?? { label: WRITER_WORDS.actions.openApplication, href: base };

/** Phase 5 bridge B6 (fix round 1, I6): what every page of the writing says about its research, with the one way on, as the guide's stop: while it is
 *  written, the take (at drafting), the send-back, or what Phase 3 asks first; from the release on only B6-d's note; nothing while it is current, on the
 *  outside track, or once submitted. */
export function researchNote(s: Pick<WriterSnapshot, "base" | "stage" | "outside" | "started" | "input" | "blocked" | "changedAfterRelease">)
  : { words: string; way: { label: string; href: string } } | null {
  if (!s.started || !s.input || s.input.current || s.outside) return null;
  const sendBack = { label: W.actions.sendBack, href: `${s.base}/writing#send-back` };
  if (beingWritten(s)) {
    return s.blocked ? { words: s.blocked.words ?? (W.held as Partial<Record<PacketBlock, string>>)[s.blocked.block] ?? PACKET_BLOCK_WORDS[s.blocked.block], way: blockedWay(s.blocked.way, s.base) }
      : s.stage === "drafting" ? { words: W.researchChanged, way: { label: W.actions.takeResearch, href: `${s.base}/writing#take-research` } }
      : { words: W.researchChangedAtReview, way: sendBack };
  }
  if (!s.changedAfterRelease) return null;
  return { words: s.changedAfterRelease, way: s.stage === "client_review" ? sendBack : { label: W.actions.versions, href: `${s.base}#ops-versions` } };
}

export function writerGuide(s: WriterSnapshot): GuideStepView[] {
  const writing = `${s.base}/writing`;
  const approve = `${writing}/approve`;
  const released = s.released && AFTER_RELEASE.has(s.stage);
  const written = s.sections.length > 0 && s.sections.every((x) => (!x.required || x.status !== "Not started") && x.status !== "Flagged" && x.status !== "Over limit");
  const target = s.sections.find((x) => x.status === "Flagged") ?? s.sections.find((x) => x.status === "Over limit")
    ?? s.sections.find((x) => x.required && x.status === "Not started");
  const r = s.review;
  // what the release asks of the round (GR109, GR110, T17-a)
  const reviewPassed = r.state === "done" && r.onCurrentText && r.openCritical === 0 && r.codeCritical.length === 0 && r.openJudgement === 0;

  // each step's own condition (spec §17, "Done when"); once released, everything before the client's approval is done
  const done: Record<GuideN, boolean> = {
    12: s.started,
    13: s.started && s.planConfirmed,
    14: s.started && written,
    15: s.started && (!s.budget.needed || (s.budget.state === "confirmed" && !s.budget.earlierResearch)),
    16: s.started && reviewPassed && (s.stage === "internal_review" || AFTER_RELEASE.has(s.stage)),
    17: s.started && s.pointsOpen === 0,
    18: s.started && s.handChecksOpen === 0,
    19: released,
    20: PHASE_5.has(s.stage),
  };
  if (released) for (const n of [12, 13, 14, 15, 16, 17, 18] as const) done[n] = true;

  const who: Record<GuideN, GuideWho> = {
    12: "you", 13: "you", 14: "you", 15: s.budget.askClient ? "ask_client" : "you", 16: "you", 17: "owner_or_admin", 18: "you", 19: "owner_or_admin", 20: "client",
  };
  const act = (label: string, href: string) => ({ label, href });
  const action: Record<GuideN, { label: string; href: string } | null> = {
    12: s.input && s.stage === "strategy_approval" ? act(W.actions.start, `${writing}#start`) : act(W.actions.openApplication, s.base),
    13: act(W.actions.plan, `${writing}/plan`),
    14: target ? act(`${W.actions.section} ${target.title}`, `${writing}/sections/${target.id}`) : act(W.actions.plan, `${writing}/plan`),
    15: act(s.budget.state === "none" ? W.actions.buildBudget : W.actions.budget, `${writing}/budget`),
    16: s.stage === "drafting" && reviewPassed ? act(W.actions.toReview, `${writing}#send-to-review`) : act(W.actions.review, `${writing}/review`),
    17: act(W.actions.points, `${approve}#points-heading`),
    18: act(W.actions.handChecks, `${approve}#hand-checks-heading`),
    19: act(W.actions.release, `${approve}#release-heading`),
    // the client's approval is Phase 5's: its section of the application page (Phase 5 bridge B4)
    20: act(W.actions.approval, `${s.base}#ops-versions`),
  };

  const at = ([12, 13, 14, 15, 16, 17, 18, 19, 20] as const).find((n) => !done[n]);
  // what stops the current step, and the way past it (the step's own action when none is named)
  const stop: { words: string; way?: { label: string; href: string } | null } | null = at === undefined ? null
    : s.outside ? { words: W.outside, way: null }
    : s.stage === "withdrawn" ? { words: W.withdrawn, way: null }
    : !s.started && !s.input && s.blocked ? { words: PACKET_BLOCK_WORDS[s.blocked.block], way: blockedWay(s.blocked.way, s.base) }
    : !s.started && (!s.input || s.stage !== "strategy_approval") ? { words: W.notReady, way: act(W.actions.openApplication, s.base) }
    // B6-c: research that changed comes first, or what Phase 3 asks before it (eligibility, then the brief)
    : at < 20 && researchNote(s) ? researchNote(s)
    // fix wave FW-b: at internal review nothing a step needs changed can change; the way is back to drafting
    : s.stage === "internal_review" && (at === 13 || at === 14 || at === 15) ? { words: W.toDrafting, way: act(W.actions.sendBack, `${writing}#send-back`) }
    : s.stage === "internal_review" && at === 16 && r.state === "done" && r.openCritical > 0
      ? { words: W.criticalAtReview, way: act(W.actions.sendBack, `${writing}#send-back`) }
    // fix wave round 1 (I1): a critical finding of the compliance pass is cleared outside the text (a document, the funder's word): each one,
    // then the whole-branch review's M6 words; the way is the step's own, the Review page
    : at === 16 && r.state === "done" && r.codeCritical.length > 0 ? { words: [...new Set(r.codeCritical), W.codeCriticalWays].join(" ") }
    : at === 16 && r.state === "running" ? { words: W.running }
    : at === 19 && s.testData ? { words: W.testData, way: null } // never released: no action that cannot succeed
    : at === 20 && s.ineligible ? { words: `${INELIGIBLE_STEP.title}. ${INELIGIBLE_STEP.why}`, way: act(WITHDRAW_LABEL, s.base) }
    : at === 20 ? { words: W.takesOver }
    : null;
  if (at !== undefined && stop?.way !== undefined) action[at] = stop.way;

  return ([12, 13, 14, 15, 16, 17, 18, 19, 20] as const).map((n): GuideStepView => {
    const never = s.testData && (n === 19 || n === 20);
    const state = done[n] ? "done" : n === at ? "current" : never ? "blocked" : "upcoming";
    return {
      n,
      title: W.steps[n].title,
      why: n === 14 && s.scope !== "full_drafting" ? W.reviewOnlyWhy : W.steps[n].why,
      state,
      ...(state === "current" && stop?.way ? { who: s.blocked?.who === undefined ? "you" : s.blocked.who, past: true } : { who: who[n] }),
      action: state === "current" ? action[n] : null,
      blockedBy: state === "current" ? (stop?.words ?? null) : state === "blocked" ? W.testData : null,
    };
  });
}

/** Fix round 1 (I1): whether the plan and the sections lead the guide (its current step is 12, 13 or 14, with nothing stopping it), the
 *  only time the Writing page's per-section next step may show beside it; from the budget on the guide alone says what is next. */
export const sectionsLead = (steps: GuideStepView[]) => steps.some((s) => s.state === "current" && s.n <= 14 && s.blockedBy === null);
