// Task FW-f (step 3; fix round 1, ruling FW-f-e): the jobs' guard before any call (GRANT_WRITER_INPUT_MAX) is sized to the model, so every
// input the model can take passes and none it cannot take is sent. The builders keep what their spec sections give them (the plan the
// whole research, as Task 6 built it); a packet the size of WL2's real brief 246 passes each kind's limit, and so do brief 246's measured
// inputs. The map cannot be changed at runtime (M6).
import { describe, expect, it } from "vitest";
import { AI_MODELS, GRANT_WRITER_INPUT_MAX, GRANT_WRITER_MAX_TOKENS, MODEL_CONTEXT_TOKENS } from "@/lib/ai/step";
import { BUDGET_SYSTEM } from "@/lib/grants/writer/budget/prompt";
import { ALIGN_SYSTEM } from "@/lib/grants/writer/draft/prompts/align";
import { CLARITY_SYSTEM } from "@/lib/grants/writer/draft/prompts/clarity";
import { EVIDENCE_SYSTEM } from "@/lib/grants/writer/draft/prompts/evidence";
import { WRITE_SYSTEM } from "@/lib/grants/writer/draft/prompts/write";
import { PLAN_SYSTEM } from "@/lib/grants/writer/plan/prompt";
import { REVIEW_SYSTEM } from "@/lib/grants/writer/review/prompt";
import { buildBudgetInput } from "@/lib/grants/writer/budget/prompt";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { buildWriteInput } from "@/lib/grants/writer/draft/prompts/write";
import { buildPlanInput } from "@/lib/grants/writer/plan/prompt";
import type { SkeletonSection } from "@/lib/grants/writer/plan/skeleton";
import { buildReviewInput } from "@/lib/grants/writer/review/input";
import { BIG, bigPacket } from "./big-packet";

const big = bigPacket();
const p = big.packet;
const criteria = p.rubric.published ? p.rubric.criteria : [];
const key = (kind: string, id: number) => `${kind}:${id}`;
// a section as the skeleton gives one: an instruction and `n` criteria (brief 246's largest held 8)
const sectionOf = (n: number, at = 0): SkeletonSection => ({
  sectionKey: `part-${at}`, title: `Part ${at + 1}`, required: true, sourceRefKeys: [key("item", p.requirements.instructions[at]!.id)],
  criterionRefKeys: criteria.slice(at, at + n).map((c) => key("item", c.id)), wordBudget: null, limit: { kind: "words", value: 2_000, refKey: key("item", p.requirements.submission[0]!.id) },
});
const body = (sentences: number, cites: string[]): SectionBody => ({
  paragraphs: [{ sentences: Array.from({ length: sentences }, (_, i) => ({ id: i + 1, kind: "fact" as const, cites: [cites[i % cites.length]!],
    text: `Sentence ${i + 1} says what the applicant will do at the mill site and who it serves, in about one long line of plain words.` })) }],
});

// every system prompt a writer call sends beside its data, with the kind it is sent under
const SYSTEMS = [
  ["grant_outline", PLAN_SYSTEM], ["grant_write", WRITE_SYSTEM], ["grant_write", CLARITY_SYSTEM], ["grant_write", EVIDENCE_SYSTEM], ["grant_write", ALIGN_SYSTEM],
  ["grant_budget", BUDGET_SYSTEM], ["grant_review", REVIEW_SYSTEM],
] as const;
const WRAPPER = "<input>\n\n</input>"; // what runAiStructured wraps the data in
// brief 246's measured inputs (FW-f report): a section's plan notes, and a review at its scale on the test packet below
const BRIEF_246 = { grant_outline: 198_920, grant_review: 141_749 };

describe("the guard (GRANT_WRITER_INPUT_MAX), sized to the model", () => {
  it("lets brief 246's real inputs through", () => {
    for (const [kind, size] of Object.entries(BRIEF_246)) expect(size, kind).toBeLessThanOrEqual(GRANT_WRITER_INPUT_MAX[kind as keyof typeof BRIEF_246]);
  });

  it("refuses what the model could not take: input, system prompt and the kind's output, one token a character, fit the window with a tenth to spare", () => {
    for (const [kind, system] of SYSTEMS) {
      expect(AI_MODELS[kind], kind).toBe("claude-opus-5-5");
      const most = GRANT_WRITER_INPUT_MAX[kind] + system.length + WRAPPER.length + GRANT_WRITER_MAX_TOKENS[kind];
      expect(most, kind).toBeLessThanOrEqual(0.9 * MODEL_CONTEXT_TOKENS);
    }
  });

  it("cannot be changed at runtime", () => {
    expect(Object.isFrozen(GRANT_WRITER_INPUT_MAX)).toBe(true);
    expect(() => Object.assign(GRANT_WRITER_INPUT_MAX, { grant_outline: 1 })).toThrow(TypeError);
  });
});

describe("a packet the size of brief 246", () => {
  it("holds 344 funder statements, 300 award records and 199 brief claims", () => {
    const statements = p.requirements.instructions.length + p.requirements.submission.length + p.requirements.budgetRules.length + criteria.length
      + p.funder.reviewerGuidance.length + p.funder.priorities.length + p.funder.restrictions.length + p.funder.purpose.length + p.funder.mission.length
      + p.funder.outcomes.length + p.funder.analysis.length + p.awards.patterns.length;
    expect([statements, p.awards.comparables.length, Object.values(p.strategy.sections).flat().length]).toEqual([344, BIG.awards, 199]);
  });
});

describe("plan notes (the whole research, ruling FW-f-e)", () => {
  it.each([1, 5, 8])("one section with %i criteria stays under the plan's limit", (n) => {
    const size = buildPlanInput(big, sectionOf(n)).length;
    console.log(`plan input, ${n} criteria: ${size} characters`);
    expect(size).toBeLessThanOrEqual(GRANT_WRITER_INPUT_MAX.grant_outline);
  });
});

describe("the other builders on the same packet", () => {
  it("a section draft whose notes name the most keys stays under the writer's limit", () => {
    const section = sectionOf(8);
    const claims = Object.values(p.strategy.sections).flat();
    const notes = {
      purpose: "Show the reviewers the cleanup plan.", answers: criteria.slice(0, 20).map((c) => key("item", c.id)),
      evidence: [...p.client.facts, ...p.eligibility.findings].slice(0, 30).map((f) => key("fieldKey" in f ? "fact" : "finding", f.id)),
      carry: claims.slice(0, 15).map((c) => key("claim", c.id)), gaps: [], questions: [],
    };
    const input = buildWriteInput({ packet: big }, {
      title: section.title, required: true, source_ref_keys: section.sourceRefKeys, criterion_ref_keys: section.criterionRefKeys, limit_kind: "words",
      limit_value: 2_000, word_budget: null, plan_notes: notes,
    }, "align_criteria", body(60, notes.evidence));
    console.log(`grant_write input: ${input.length} characters`);
    expect(input.length).toBeLessThanOrEqual(GRANT_WRITER_INPUT_MAX.grant_write);
  });

  it("a budget proposal over 16 written sections stays under the budget's limit", () => {
    const facts = p.client.facts.map((f) => key("fact", f.id));
    const input = buildBudgetInput(big, 5, Array.from({ length: 16 }, (_, i) => ({ id: i + 1, title: `Part ${i + 1}`, body: body(25, facts) })));
    console.log(`grant_budget input: ${input.length} characters`);
    expect(input.length).toBeLessThanOrEqual(GRANT_WRITER_INPUT_MAX.grant_budget);
  });

  it("one criterion's review over the four sections that answer it stays under the review's limit", () => {
    const refs = refsOf(big);
    const cited = refs.filter((r) => r.usableFor === "fact").map((r) => r.key);
    const input = buildReviewInput({
      criterion: criteria[0]!, instructions: [], sections: Array.from({ length: 4 }, (_, i) => ({ id: i + 1, title: `Part ${i + 1}`, body: body(40, cited.slice(i * 40)) })),
      refs, guidance: p.funder.reviewerGuidance.filter((g) => g.value === null || g.value.criterion_item_id === criteria[0]!.id), requirements: p.requirements.submission,
      previousFindings: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, text: "The section names no partner for the cleanup work and gives no timeline.", status: "open" })),
    });
    console.log(`grant_review input: ${input.length} characters`);
    expect(input.length).toBeLessThanOrEqual(GRANT_WRITER_INPUT_MAX.grant_review);
  });
});
