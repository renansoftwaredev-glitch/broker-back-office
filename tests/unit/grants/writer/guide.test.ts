// Grant writer Phase 4 Task 24 (spec §17): writerGuide for every state of a scripted proposal, both scopes of step 14, what stops the current
// step (no research, research changed, a round running, test data, outside the platform), and the words: no banned or vendor word, and the
// other screens' copies of the fixed words equal WRITER_WORDS'.
import { describe, expect, it } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { INTERNAL_MARK } from "@/lib/grants/writer/export/package";
import { SUBMISSION_LINE } from "@/lib/grants/writer/export/checklist";
import { type GuideStepView, writerGuide, type WriterSnapshot } from "@/lib/grants/writer/guide/steps";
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
  review: { state: "none", roundNo: 0, onCurrentText: false, openCritical: 0, openJudgement: 0 }, pointsOpen: 3, handChecksOpen: 1, released: false,
};
const READY: WriterSnapshot = { ...NO_INPUT, input: { current: true } };
const INPUT: WriterSnapshot = { ...READY, stage: "drafting", started: true, sections: sections("Not started") };
const PLANNED: WriterSnapshot = { ...INPUT, planConfirmed: true };
const FLAGS: WriterSnapshot = { ...PLANNED, sections: sections("Flagged") };
const BUDGET_MISSING: WriterSnapshot = { ...PLANNED, sections: sections("Done") };
const BUDGET_ASK: WriterSnapshot = { ...BUDGET_MISSING, budget: { needed: true, state: "draft", earlierResearch: false, askClient: true } };
const BUDGET_DONE: WriterSnapshot = { ...BUDGET_MISSING, budget: { needed: true, state: "confirmed", earlierResearch: false, askClient: false } };
const CRITICAL: WriterSnapshot = { ...BUDGET_DONE, review: { state: "done", roundNo: 1, onCurrentText: true, openCritical: 2, openJudgement: 0 } };
const PASSED: WriterSnapshot = { ...CRITICAL, review: { state: "done", roundNo: 2, onCurrentText: true, openCritical: 0, openJudgement: 0 } };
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
    expect(at(IN_REVIEW)).toMatchObject({ action: { href: `${base}/writing/approve#points-heading` }, who: "grant_professional" });
    expect(at(WAIVED)).toMatchObject({ action: { href: `${base}/writing/approve#hand-checks-heading` }, who: "you" });
    expect(at(CHECKED)).toMatchObject({ action: { label: "Release to the client", href: `${base}/writing/approve#release-heading` }, who: "owner_or_admin", blockedBy: null });
  });

  it("step 20 names the client's approval, which Phase 5 records, and links nothing", () => {
    const s = step(writerGuide(RELEASED), 20);
    expect(s).toMatchObject({ title: "Client approval and submission", who: "client", action: null, blockedBy: WRITER_WORDS.takesOver });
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
    const running = current(writerGuide({ ...BUDGET_DONE, review: { state: "running", roundNo: 1, onCurrentText: false, openCritical: 0, openJudgement: 0 } }))[0];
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

  it("research that changed stops the current step: take it at drafting, send the text back from internal review", () => {
    expect(current(writerGuide({ ...PLANNED, input: { current: false } }))[0])
      .toMatchObject({ n: 14, blockedBy: WRITER_WORDS.researchChanged, action: { label: "Take the new research", href: `${base}/writing#take-research` } });
    expect(current(writerGuide({ ...IN_REVIEW, input: { current: false } }))[0])
      .toMatchObject({ n: 17, blockedBy: WRITER_WORDS.researchChanged, action: { label: "Send back to drafting", href: `${base}/writing#send-back` } });
  });

  it("outside the platform, withdrawn, or before the strategy is approved: the step says so", () => {
    expect(current(writerGuide({ ...PLANNED, outside: true }))[0]).toMatchObject({ n: 14, blockedBy: WRITER_WORDS.outside, action: null });
    expect(current(writerGuide({ ...PLANNED, stage: "withdrawn" }))[0]).toMatchObject({ blockedBy: WRITER_WORDS.withdrawn, action: null });
    expect(current(writerGuide({ ...READY, stage: "strategy_in_progress" }))[0]).toMatchObject({ n: 12, blockedBy: WRITER_WORDS.notReady });
  });
});

describe("WRITER_WORDS", () => {
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

  it("holds no promise, odds, award called an application, or AI tool, vendor or model", () => {
    const all = strings(WRITER_WORDS);
    expect(all.length).toBeGreaterThan(40);
    // the funder's rule stated as the spec fixes it (GR114's words too) names no tool, promises nothing and gives no odds; bannedIn's
    // "AI-written" guards text that claims to be AI-written
    for (const text of all) expect(bannedIn(text.replaceAll("does not allow AI-written text", "")), text).toBeNull();
  });

  it("the other screens' copies are the same words", () => {
    expect(WRITER_WORDS.testData).toBe(CODE_MESSAGES.GR102);
    expect(WRITER_WORDS.submissionLine).toBe(SUBMISSION_LINE);
    expect(WRITER_WORDS.internalMark).toBe(INTERNAL_MARK);
    expect(scoreSentence({ points: 1, possible: 2, notJudged: 3 })).toBe(WRITER_WORDS.practiceScore.replace("P of Q", "1 of 2").replace("R points", "3 points"));
  });
});
