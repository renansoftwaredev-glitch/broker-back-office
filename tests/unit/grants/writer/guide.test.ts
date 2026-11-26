// Grant writer Phase 4 Task 24 (spec §17): writerGuide for every state of a scripted proposal, both scopes of step 14, what stops the current
// step (no research, research changed, a round running, test data, outside the platform), and the words: no banned or vendor word, and the
// other screens' copies of the fixed words equal WRITER_WORDS'.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WritingGuide } from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/guide";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { PACKET_BLOCK_WORDS } from "@/lib/grants/guide/words";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { INTERNAL_MARK } from "@/lib/grants/writer/export/package";
import { SUBMISSION_LINE } from "@/lib/grants/writer/export/checklist";
import { guideFor } from "@/lib/grants/guide/steps";
import { type GuideStepView, researchNote, sectionsLead, writerGuide, type WriterSnapshot } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";
import { scoreSentence } from "@/lib/grants/writer/review/score";

const base = "/clients/7/grants/applications/5";
const sections = (status: "Not started" | "Draft" | "Flagged" | "Over limit" | "Done"): WriterSnapshot["sections"] => [
  { id: 31, title: "Project Summary", required: true, status },
  { id: 32, title: "Optional Letter", required: false, status: "Not started" },
];

// the scripted proposal, one state after another (live data, full drafting)
const NO_INPUT: WriterSnapshot = {
  base, stage: "strategy_approval", outside: false, testData: false, input: null, started: false, scope: "full_drafting", planConfirmed: false,
  sections: [], budget: { needed: true, state: "none", earlierResearch: false, askClient: false },
  review: { state: "none", roundNo: 0, onCurrentText: false, openCritical: 0, codeCritical: [], openJudgement: 0 }, pointsOpen: 3, handChecksOpen: 1, released: false,
};
const READY: WriterSnapshot = { ...NO_INPUT, input: { current: true } };
const INPUT: WriterSnapshot = { ...READY, stage: "drafting", started: true, sections: sections("Not started") };
const PLANNED: WriterSnapshot = { ...INPUT, planConfirmed: true };
const FLAGS: WriterSnapshot = { ...PLANNED, sections: sections("Flagged") };
const BUDGET_MISSING: WriterSnapshot = { ...PLANNED, sections: sections("Done") };
const BUDGET_ASK: WriterSnapshot = { ...BUDGET_MISSING, budget: { needed: true, state: "draft", earlierResearch: false, askClient: true } };
const BUDGET_DONE: WriterSnapshot = { ...BUDGET_MISSING, budget: { needed: true, state: "confirmed", earlierResearch: false, askClient: false } };
const CRITICAL: WriterSnapshot = { ...BUDGET_DONE, review: { state: "done", roundNo: 1, onCurrentText: true, openCritical: 2, codeCritical: [], openJudgement: 0 } };
const PASSED: WriterSnapshot = { ...CRITICAL, review: { state: "done", roundNo: 2, onCurrentText: true, openCritical: 0, codeCritical: [], openJudgement: 0 } };
const IN_REVIEW: WriterSnapshot = { ...PASSED, stage: "internal_review" };
const WAIVED: WriterSnapshot = { ...IN_REVIEW, pointsOpen: 0 };
const CHECKED: WriterSnapshot = { ...WAIVED, handChecksOpen: 0 };
const RELEASED: WriterSnapshot = { ...CHECKED, stage: "client_review", released: true };
const SCRIPT: [string, WriterSnapshot, number][] = [
  ["no input", NO_INPUT, 12], ["input ready to start", READY, 12], ["input", INPUT, 13], ["plan confirmed", PLANNED, 14], ["flags open", FLAGS, 14],
  ["budget missing", BUDGET_MISSING, 15], ["budget asks the client", BUDGET_ASK, 15], ["budget confirmed", BUDGET_DONE, 16],
  ["review done with critical", CRITICAL, 16], ["review passed at drafting", PASSED, 16], ["at internal review", IN_REVIEW, 17], ["waived", WAIVED, 18],
  ["hand checks done", CHECKED, 19], ["released", RELEASED, 20],
];

// Polish 1 (M2): step 12 on a live application waiting for Start writing says Phase 3's own words for the block, and links Phase 3's step
describe("writerGuide step 12 on research that waits (Polish 1)", () => {
  const way = { label: "Review the research", href: `${base}/research` };
  it("offers Start writing when Phase 3 blocks nothing", () => {
    expect(step(writerGuide(READY), 12)).toMatchObject({ state: "current", action: { label: "Start writing", href: `${base}/writing#start` }, blockedBy: null });
  });
  it.each(["brief_stale", "disclosure_missing"] as const)("shows Phase 3's words and step for %s", (block) => {
    const s = step(writerGuide({ ...NO_INPUT, blocked: { block, way, words: null } }), 12);
    expect(s).toMatchObject({ state: "current", action: way, blockedBy: PACKET_BLOCK_WORDS[block] });
    expect(s.blockedBy).not.toBe(WRITER_WORDS.notReady);
  });
  it("falls back to the application and the plain words when there is no block to show", () => {
    expect(step(writerGuide(NO_INPUT), 12)).toMatchObject({ action: { label: WRITER_WORDS.actions.openApplication, href: base }, blockedBy: WRITER_WORDS.notReady });
  });
});

const step = (steps: GuideStepView[], n: number) => steps.find((s) => s.n === n)!;
const current = (steps: GuideStepView[]) => steps.filter((s) => s.state === "current");

describe("writerGuide (spec §17)", () => {
  it("gives steps 12 to 20 in order, each with its title and reason, and exactly one current step until Phase 5 moves on", () => {
    for (const [name, snapshot, at] of SCRIPT) {
      const steps = writerGuide(snapshot);
      expect(steps.map((s) => s.n), name).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20]);
      expect(current(steps).map((s) => s.n), name).toEqual([at]);
      for (const s of steps) {
        expect(s.title, name).toBe(WRITER_WORDS.steps[s.n as 12].title);
        if (s.n < at) expect(s.state, `${name}: step ${s.n}`).toBe("done");
        if (s.action) expect(s.action.href.startsWith(base), `${name}: step ${s.n}`).toBe(true);
      }
    }
    // after the client package moves on (Phase 5's stages), every step is done
    expect(writerGuide({ ...RELEASED, stage: "ready_to_submit" }).every((s) => s.state === "done")).toBe(true);
  });

  it("names the one action of each current step, and who acts", () => {
    const at = (snapshot: WriterSnapshot) => current(writerGuide(snapshot))[0]!;
    expect(at(NO_INPUT)).toMatchObject({ action: { label: "Open the application", href: base }, blockedBy: WRITER_WORDS.notReady, who: "you" });
    expect(at(READY)).toMatchObject({ action: { label: "Start writing", href: `${base}/writing#start` }, blockedBy: null });
    expect(at(INPUT).action).toEqual({ label: "Open the plan", href: `${base}/writing/plan` });
    expect(at(PLANNED).action).toEqual({ label: "Open Project Summary", href: `${base}/writing/sections/31` });
    expect(at(FLAGS).action).toEqual({ label: "Open Project Summary", href: `${base}/writing/sections/31` });
    expect(at(BUDGET_MISSING)).toMatchObject({ action: { label: "Build the budget", href: `${base}/writing/budget` }, who: "you" });
    expect(at(BUDGET_ASK)).toMatchObject({ action: { label: "Open the budget" }, who: "ask_client" });
    expect(at(BUDGET_DONE).action).toEqual({ label: "Open the review", href: `${base}/writing/review` });
    expect(at(CRITICAL).action).toEqual({ label: "Open the review", href: `${base}/writing/review` });
    expect(at(PASSED).action).toEqual({ label: "Send to internal review", href: `${base}/writing#send-to-review` });
    expect(at(IN_REVIEW)).toMatchObject({ action: { href: `${base}/writing/approve#points-heading` }, who: "owner_or_admin" });
    expect(at(WAIVED)).toMatchObject({ action: { href: `${base}/writing/approve#hand-checks-heading` }, who: "you" });
    expect(at(CHECKED)).toMatchObject({ action: { label: "Release to the client", href: `${base}/writing/approve#release-heading` }, who: "owner_or_admin", blockedBy: null });
  });

  it("step 20 names the client's approval, which Phase 5 records, and links to it on the application page (Phase 5 bridge B4)", () => {
    const s = step(writerGuide(RELEASED), 20);
    expect(s).toMatchObject({ title: "Client approval and submission", who: "client", blockedBy: WRITER_WORDS.takesOver,
      action: { label: "Go to Versions and client approval", href: `${base}#ops-versions` } });
    expect(s.why).toContain("approves");
    expect(s.blockedBy).toContain("client's approval");
    for (let n = 12; n < 20; n++) expect(step(writerGuide(RELEASED), n).state).toBe("done");
  });

  it("an optional section not written yet does not hold step 14; one over its limit does", () => {
    expect(step(writerGuide(BUDGET_MISSING), 14).state).toBe("done");
    const over = { ...BUDGET_MISSING, sections: [{ id: 31, title: "Project Summary", required: true, status: "Done" as const },
      { id: 32, title: "Optional Letter", required: false, status: "Over limit" as const }] };
    expect(current(writerGuide(over))[0]).toMatchObject({ n: 14, action: { label: "Open Optional Letter" } });
  });

  it("no budget is needed when the funder states no budget rule and none was started", () => {
    expect(step(writerGuide({ ...BUDGET_MISSING, budget: { needed: false, state: "none", earlierResearch: false, askClient: false } }), 15).state).toBe("done");
    expect(step(writerGuide({ ...BUDGET_DONE, budget: { ...BUDGET_DONE.budget, earlierResearch: true } }), 15).state).toBe("current");
  });

  it("the review counts only on the current text, with no open critical finding and every finding for a person noted", () => {
    expect(step(writerGuide({ ...IN_REVIEW, review: { ...IN_REVIEW.review, onCurrentText: false } }), 16).state).toBe("current");
    expect(step(writerGuide({ ...IN_REVIEW, review: { ...IN_REVIEW.review, openJudgement: 1 } }), 16).state).toBe("current");
    const running = current(writerGuide({ ...BUDGET_DONE, review: { state: "running", roundNo: 1, onCurrentText: false, openCritical: 0, codeCritical: [], openJudgement: 0 } }))[0];
    expect(running).toMatchObject({ n: 16, blockedBy: WRITER_WORDS.running, action: { label: "Open the review" } });
  });

  it("step 14's words follow the AI scope", () => {
    expect(step(writerGuide(PLANNED), 14).why).toBe("Draft each section from the verified facts, then read it.");
    expect(step(writerGuide({ ...PLANNED, scope: "strategy_outline_review_only" }), 14).why)
      .toBe("This funder's rule does not allow AI-written text. Write each section yourself; the plan shows what to cover.");
  });

  it("test data walks to step 19, which says GR102's words; the release and the client's approval are blocked from the start", () => {
    const fixture = (s: WriterSnapshot) => writerGuide({ ...s, testData: true });
    expect(current(fixture(CHECKED))[0]).toMatchObject({ n: 19, blockedBy: CODE_MESSAGES.GR102, action: null });
    expect(step(fixture(CHECKED), 20)).toMatchObject({ state: "blocked", blockedBy: CODE_MESSAGES.GR102 });
    for (const [, s] of SCRIPT.slice(0, -1)) {
      const steps = fixture(s);
      expect(current(steps)).toHaveLength(1);
      if (current(steps)[0]!.n < 19) expect([step(steps, 19).state, step(steps, 20).state]).toEqual(["blocked", "blocked"]);
    }
  });

  // fix wave FW-b (whole-branch review I2): at internal review the text, the plan and the budget do not change, so a step that needs them
  // changed says so and its way is "Send back to drafting"; a finding for a person to judge is noted there, with no text change
  it("at internal review, a step that needs the text changed is stopped, and its way is Send back to drafting", () => {
    const back = { label: "Send back to drafting", href: `${base}/writing#send-back` };
    expect(current(writerGuide({ ...IN_REVIEW, sections: sections("Flagged") }))[0]).toMatchObject({ n: 14, blockedBy: WRITER_WORDS.toDrafting, action: back });
    expect(current(writerGuide({ ...IN_REVIEW, budget: { ...IN_REVIEW.budget, earlierResearch: true } }))[0])
      .toMatchObject({ n: 15, blockedBy: WRITER_WORDS.toDrafting, action: back });
    expect(current(writerGuide({ ...IN_REVIEW, review: { ...IN_REVIEW.review, openCritical: 1 } }))[0])
      .toMatchObject({ n: 16, blockedBy: WRITER_WORDS.criticalAtReview, action: back });
    expect(current(writerGuide({ ...IN_REVIEW, review: { ...IN_REVIEW.review, openJudgement: 1 } }))[0])
      .toMatchObject({ n: 16, blockedBy: null, action: { label: "Open the review", href: `${base}/writing/review` } });
    // at drafting the same states keep their own actions
    expect(current(writerGuide(FLAGS))[0]).toMatchObject({ n: 14, blockedBy: null });
    expect(current(writerGuide(CRITICAL))[0]).toMatchObject({ n: 16, blockedBy: null });
  });

  // fix wave round 1 (I1): a critical finding of the compliance pass that the release refuses is cleared outside the text (a document added,
  // the funder's word), so it never sends the text back: step 16 says each one, then the whole-branch review's M6 words, and its way is the
  // Review page
  it("a critical finding of the compliance pass the release refuses holds step 16 with its words, and its way is the Review page", () => {
    const closed = "The grant is closed: its deadline has passed, or the funder closed it or archived it. Check with the funder whether it still takes this application before going on.";
    const letters = "The funder asks for \"Letters of support\". There is no letter of support document in the workspace. Add a current document of that kind on the Documents page.";
    const code: WriterSnapshot = { ...IN_REVIEW, review: { ...IN_REVIEW.review, codeCritical: [closed, letters, closed] } };
    const review = { label: "Open the review", href: `${base}/writing/review` };
    expect(current(writerGuide(code))[0]).toMatchObject({ n: 16, blockedBy: `${closed} ${letters} ${WRITER_WORDS.codeCriticalWays}`, action: review });
    // a critical finding of the reviewer's beside it: the text goes back first
    expect(current(writerGuide({ ...code, review: { ...code.review, openCritical: 1 } }))[0])
      .toMatchObject({ n: 16, blockedBy: WRITER_WORDS.criticalAtReview, action: { label: "Send back to drafting", href: `${base}/writing#send-back` } });
    // at drafting it holds the move to internal review, with the same words
    expect(current(writerGuide({ ...PASSED, review: { ...PASSED.review, codeCritical: [closed] } }))[0])
      .toMatchObject({ n: 16, blockedBy: `${closed} ${WRITER_WORDS.codeCriticalWays}`, action: review });
    expect(WRITER_WORDS.codeCriticalWays).toBe("Ask for a new review, or have an owner or admin reject the finding with a note.");
  });

  it("research that changed stops the current step: take it at drafting, send the text back from internal review", () => {
    expect(current(writerGuide({ ...PLANNED, input: { current: false } }))[0])
      .toMatchObject({ n: 14, blockedBy: WRITER_WORDS.researchChanged, action: { label: "Take the new research", href: `${base}/writing#take-research` } });
    expect(current(writerGuide({ ...IN_REVIEW, input: { current: false } }))[0])
      .toMatchObject({ n: 17, blockedBy: WRITER_WORDS.researchChangedAtReview, action: { label: "Send back to drafting", href: `${base}/writing#send-back` } });
    // fix round 1 (release loops e2e): the way past it is anyone's, so the step never names an owner or admin, or the client, for it
    for (const s of [IN_REVIEW, CHECKED, { ...BUDGET_ASK, stage: "drafting" }]) {
      expect(current(writerGuide({ ...s, input: { current: false } }))[0]!.who, s.stage).toBe("you");
    }
    expect(current(writerGuide(CHECKED))[0]).toMatchObject({ n: 19, who: "owner_or_admin" }); // its own release is theirs
    // what Phase 3 asks first names the person its own step names, on the Writing page as on the application page; a check that runs, no one
    const way = { label: "See what the check lists", href: `${base}#findings-heading` };
    for (const [who, words] of [["owner_or_admin", "Who: An owner or admin"], ["ask_client", "Who: Ask the client"], [null, null]] as const) {
      const steps = writerGuide({ ...CHECKED, input: { current: false }, blocked: { block: "not_eligible", way, words: "Settle it.", who } });
      expect(current(steps)[0]!.who).toBe(who);
      const now = /<li aria-current="step"[\s\S]*?<\/li>/.exec(renderToStaticMarkup(createElement(WritingGuide, { steps, control: null })))![0];
      expect(now.match(/Who: [^<]*/)?.[0] ?? null).toBe(words);
    }
    const sendBack = renderToStaticMarkup(createElement(WritingGuide, { steps: writerGuide({ ...CHECKED, input: { current: false } }), control: null }));
    expect(/<li aria-current="step"[\s\S]*?<\/li>/.exec(sendBack)![0]).toContain("Who: You<");
    // spec §17's words for a step's own action, whatever stops it: the release, test data's, a round that runs
    for (const [s, words] of [[CHECKED, "Who: Owner or admin<"], [{ ...CHECKED, testData: true }, "Who: Owner or admin<"],
      [{ ...PASSED, review: { ...PASSED.review, state: "running" as const } }, "Who: You, then an owner or admin<"]] as const) {
      const html = renderToStaticMarkup(createElement(WritingGuide, { steps: writerGuide(s), control: null }));
      expect(/<li aria-current="step"[\s\S]*?<\/li>/.exec(html)![0]).toContain(words);
    }
  });

  // Phase 5 bridge B6 (B6-c): while Phase 3 holds its research back, the step says what comes first and links Phase 3's own step; the take comes
  // after (at drafting), or the way back to drafting (at internal review)
  it("research that changed while Phase 3 holds it back: eligibility, then the brief, then the research, with Phase 3's step as the way", () => {
    const brief = { label: "Build the brief again", href: `${base}/strategy` };
    for (const stage of ["drafting", "internal_review"]) {
      const held = (block: NonNullable<WriterSnapshot["blocked"]>["block"], way: typeof brief | null, words: string | null = null) =>
        current(writerGuide({ ...PLANNED, stage, input: { current: false }, blocked: { block, way, words } }))[0]!;
      // fix round 1 (I1, I2): what eligibility needs, or a closed grant, in the words of the guide's own current step, so no two pages differ
      const snapshot = { base, clientId: 7, applicationId: 5, opportunityId: 9, workspaceId: 3, stage, decision: "needs_verification" as const, closed: false, missingFactKeys: [],
        unconfirmedRuleFacts: 0, reviewApproved: true, mayCoverServices: false, disclosureReviewed: false, profileState: "approved" as const,
        brief: { state: "stale" as const, recommendation: null }, signoffs: { objectives: true, budget: true, professional: "reviewed" as const }, openEvidence: 0,
        professionalPoints: [], testData: false };
      for (const over of [{ check: { queued: true, outdated: false, needs: {} } }, { check: { queued: false, outdated: true, needs: {} } }, {}, { closed: true }, { decision: "ineligible" as const }]) {
        const now = guideFor({ ...snapshot, ...over }).find((s) => s.state === "current")!;
        expect(held("not_eligible", now.action, `${now.title}. ${now.why}`), `${stage} ${JSON.stringify(over)}`)
          .toMatchObject({ blockedBy: `${now.title}. ${now.why}`, action: now.action ?? { label: "Open the application", href: base } });
      }
      expect(held("brief_stale", brief)).toMatchObject({ action: brief,
        blockedBy: "The research changed. The strategy brief is out of date. Build it again and have it approved first, then take the new research." });
      expect(held("brief_missing", brief).blockedBy).toBe("The research changed. The strategy brief is being built again. Have it approved when it is ready, then take the new research.");
      expect(held("brief_not_approved", brief).blockedBy).toBe("The research changed. The strategy brief is not approved. Have it approved first, then take the new research.");
      expect(held("recommendation_not_proceed", brief)).toMatchObject({ action: brief,
        blockedBy: "The research changed. The approved recommendation is not Proceed. Settle what the Strategy page lists, or withdraw the application." });
    }
    for (const words of Object.values(WRITER_WORDS.held)) expect(words.startsWith("The research changed. ")).toBe(true);
  });

  // fix round 1 (I6): the one note every page of the writing shows, with its way; nothing where the guide says nothing
  it("researchNote: the same words and way as the guide's stop; only B6-d's note from the release on, and nothing once submitted", () => {
    const changed = { ...PLANNED, input: { current: false } };
    for (const s of [changed, { ...changed, stage: "internal_review" }, { ...changed, blocked: { block: "brief_stale" as const, way: { label: "Build the brief again", href: `${base}/strategy` }, words: null } },
      { ...changed, blocked: { block: "not_eligible" as const, way: null, words: "Eligibility is being checked again. Something changed." } }]) {
      const at = current(writerGuide(s))[0]!;
      expect(researchNote(s)).toEqual({ words: at.blockedBy, way: at.action });
    }
    expect(researchNote({ ...changed, blocked: { block: "brief_stale", way: null, words: null } })?.way).toEqual({ label: "Open the application", href: base });
    // fix round 2 (M-j): at our own review nothing holds it back, and the words say first what the link does (as the approval's notice, M9)
    expect(researchNote({ ...changed, stage: "internal_review" })).toEqual({ words: "The research changed. Send the writing back to drafting first, then take the new research there.",
      way: { label: "Send back to drafting", href: `${base}/writing#send-back` } });
    expect(researchNote(changed)?.words).toBe("The research changed. Take the new research to go on.");
    expect(researchNote(PLANNED)).toBeNull(); // current research
    expect(researchNote({ ...READY, input: null })).toBeNull(); // not started
    const NOTE = "Something the brief rests on changed after the client package was made. If it matters, send the writing back to drafting.";
    expect(researchNote({ ...RELEASED, input: { current: false }, changedAfterRelease: NOTE })).toEqual({ words: NOTE, way: { label: "Send back to drafting", href: `${base}/writing#send-back` } });
    expect(researchNote({ ...RELEASED, stage: "ready_to_submit", input: { current: false }, changedAfterRelease: NOTE })?.way).toEqual({ label: "Open the versions", href: `${base}#ops-versions` });
    for (const stage of ["client_review", "ready_to_submit", "submitted", "awarded", "declined", "withdrawn"]) {
      expect(researchNote({ ...RELEASED, stage, input: { current: false }, blocked: { block: "brief_stale", way: null, words: null } }), stage).toBeNull();
    }
    expect(researchNote({ ...changed, outside: true })).toBeNull(); // the outside track writes nothing here
  });

  // fix round 1 (M8): one instruction, the application page's
  it("an ineligible decision after the release: step 20 says the guide's own words, and its way is Withdraw", () => {
    expect(current(writerGuide({ ...RELEASED, ineligible: true }))[0]).toMatchObject({ n: 20, action: { label: "Withdraw", href: base },
      blockedBy: "This customer no longer meets a hard rule. A hard rule of this grant is not met, so the application cannot go on. Withdraw it and tell the client." });
  });

  it("outside the platform, withdrawn, or before the strategy is approved: the step says so", () => {
    expect(current(writerGuide({ ...PLANNED, outside: true }))[0]).toMatchObject({ n: 14, blockedBy: WRITER_WORDS.outside, action: null });
    expect(current(writerGuide({ ...PLANNED, stage: "withdrawn" }))[0]).toMatchObject({ blockedBy: WRITER_WORDS.withdrawn, action: null });
    expect(current(writerGuide({ ...READY, stage: "strategy_in_progress" }))[0]).toMatchObject({ n: 12, blockedBy: WRITER_WORDS.notReady });
  });
});

// fix round 1 (I1): the Writing page's per-section "Next step" line shows only while the plan and the sections lead the guide
describe("sectionsLead", () => {
  it("is true at steps 12 to 14 with nothing stopping them, false from the budget on, after the release and after Phase 5 moves on", () => {
    for (const [name, snapshot, at] of SCRIPT) expect(sectionsLead(writerGuide(snapshot)), name).toBe(at <= 14 && snapshot !== NO_INPUT);
    expect(sectionsLead(writerGuide({ ...RELEASED, stage: "ready_to_submit" }))).toBe(false);
    expect(sectionsLead(writerGuide({ ...PLANNED, outside: true }))).toBe(false);
    expect(sectionsLead(writerGuide({ ...PLANNED, input: { current: false } }))).toBe(false);
  });
});

// spec §17's text and the global constraints' fixed words, as the spec gives them
const SPEC_WHO = {
  12: "You", 13: "You", 14: "You", 15: "You; ask the client", 16: "You, then an owner or admin", 17: "An owner or admin, recording a grant professional's review or a waiver",
  18: "You", 19: "Owner or admin", 20: "The client",
};
const SPEC_FIXED = {
  practiceScore: "Internal practice score: P of Q points assessed. R points not judged. This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision.",
  dropped: "N sentences were removed because they could not be traced to a source.",
  researchChanged: "The research changed. Take the new research to go on.",
  reviewOnly: "Write this section by hand. This funder's rule does not allow AI-written text.",
  submissionLine: "The client reviews, signs and submits. We never submit or certify for them.",
  internalMark: "Internal: do not submit",
  awardLine: "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.",
};
const REVIEW_ONLY_WHY = "This funder's rule does not allow AI-written text. Write each section yourself; the plan shows what to cover.";

describe("WRITER_WORDS", () => {
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

  it("holds no promise, odds, award called an application, or AI tool, vendor or model", () => {
    const all = strings(WRITER_WORDS);
    expect(all.length).toBeGreaterThan(40);
    // fix round 1 (check 2): only the spec's two fixed sentences that state the funder's rule get the "AI-written" exemption, and only
    // while they are those sentences word for word; bannedIn's "AI-written" guards text that claims to be AI-written, everywhere else
    const RULE = [REVIEW_ONLY_WHY, SPEC_FIXED.reviewOnly];
    expect([WRITER_WORDS.reviewOnlyWhy, WRITER_WORDS.reviewOnly]).toEqual(RULE);
    for (const text of all) expect(bannedIn(RULE.includes(text) ? text.replaceAll("does not allow AI-written text", "") : text), text).toBeNull();
  });

  it("the Who column and all seven fixed sentences are the spec's words (fix round 1, M1, M2)", () => {
    expect(WRITER_WORDS.who).toEqual(SPEC_WHO);
    for (const [key, words] of Object.entries(SPEC_FIXED)) expect(WRITER_WORDS[key as keyof typeof SPEC_FIXED], key).toBe(words);
  });

  it("the other screens' copies are the same words", () => {
    expect(WRITER_WORDS.testData).toBe(CODE_MESSAGES.GR102);
    expect(WRITER_WORDS.submissionLine).toBe(SUBMISSION_LINE);
    expect(WRITER_WORDS.internalMark).toBe(INTERNAL_MARK);
    expect(scoreSentence({ points: 1, possible: 2, notJudged: 3 })).toBe(WRITER_WORDS.practiceScore.replace("P of Q", "1 of 2").replace("R points", "3 points"));
  });
});
