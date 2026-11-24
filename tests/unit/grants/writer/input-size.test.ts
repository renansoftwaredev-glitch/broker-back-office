// Task FW-f (step 3): every writer call carries only what its spec section says it needs, so a packet the size of WL2's real brief 246
// stays under each kind's input limit (GRANT_WRITER_INPUT_MAX, the jobs' guard before any call). The plan notes of one section carry that
// section's own instructions, criteria and guidance, and as sources only what its plan may name (ruling FW-f-a): the applicant's facts and
// eligibility findings, the funder's aims and guidance documents, the brief's case and the brief's claims tied to this section.
import { describe, expect, it } from "vitest";
import { GRANT_WRITER_INPUT_MAX } from "@/lib/ai/step";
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
const dataOf = (built: string) => JSON.parse(built.replace(/^<packet>\n/, "").replace(/\n<\/packet>$/, "")) as {
  section: { instructions: { key: string }[]; criteria: { key: string; guidance: { key: string }[] }[] };
  sources: { key: string }[];
};
const body = (sentences: number, cites: string[]): SectionBody => ({
  paragraphs: [{ sentences: Array.from({ length: sentences }, (_, i) => ({ id: i + 1, kind: "fact" as const, cites: [cites[i % cites.length]!],
    text: `Sentence ${i + 1} says what the applicant will do at the mill site and who it serves, in about one long line of plain words.` })) }],
});

describe("a packet the size of brief 246", () => {
  it("holds 344 funder statements, 300 award records and 199 brief claims", () => {
    const statements = p.requirements.instructions.length + p.requirements.submission.length + p.requirements.budgetRules.length + criteria.length
      + p.funder.reviewerGuidance.length + p.funder.priorities.length + p.funder.restrictions.length + p.funder.purpose.length + p.funder.mission.length
      + p.funder.outcomes.length + p.funder.analysis.length + p.awards.patterns.length;
    expect([statements, p.awards.comparables.length, Object.values(p.strategy.sections).flat().length]).toEqual([344, BIG.awards, 199]);
  });
});

describe("plan notes (ruling FW-f-a)", () => {
  it.each([1, 5, 8])("one section with %i criteria stays under the plan's limit", (n) => {
    const size = buildPlanInput(big, sectionOf(n)).length;
    console.log(`plan input, ${n} criteria: ${size} characters`);
    expect(size).toBeLessThanOrEqual(GRANT_WRITER_INPUT_MAX.grant_outline);
  });

  it("carries as sources the facts, findings, funder aims, the brief's case and the claims tied to the section, and nothing else", () => {
    const section = sectionOf(2, 3);
    const data = dataOf(buildPlanInput(big, section));
    const own = new Set([...section.criterionRefKeys, ...p.funder.reviewerGuidance.filter((g) => section.criterionRefKeys.includes(key("item", g.value!.criterion_item_id!))).map((g) => key("item", g.id))]);
    expect(data.section.instructions.map((i) => i.key)).toEqual(section.sourceRefKeys);
    expect(new Set(data.section.criteria.flatMap((c) => [c.key, ...c.guidance.map((g) => g.key)]))).toEqual(own);
    const aims = [...p.funder.mission, ...p.funder.priorities, ...p.funder.purpose, ...p.funder.restrictions, ...p.funder.outcomes].map((i) => key("item", i.id));
    const ownItems = new Set([...section.sourceRefKeys, ...own]);
    const claims = (["mission_fit", "strengths", "weaknesses", "objectives", "positioning"] as const).flatMap((s) => p.strategy.sections[s].map((c) => key("claim", c.id)));
    const tied = Object.values(p.strategy.sections).flat().filter((c) => c.refs.some((r) => r.kind === "profile_item" && ownItems.has(key("item", r.id)))).map((c) => key("claim", c.id));
    expect(tied.length).toBeGreaterThan(0);
    const guides = p.guidance.sections.map((g) => key("section", g.id)); // the funder's guidance documents (the fixture's two)
    expect(guides.length).toBeGreaterThan(0);
    const expected = new Set([...p.client.facts.map((f) => key("fact", f.id)), ...p.eligibility.findings.map((f) => key("finding", f.id)), ...aims, ...guides, ...claims, ...tied]);
    // in the refs' walk order, as before
    expect(data.sources.map((s) => s.key)).toEqual(refsOf(big).map((r) => r.key).filter((k) => expected.has(k)));
  });

  it("leaves out other sections' instructions and criteria, the submission and budget rules, award records, patterns and analysis", () => {
    const keys = new Set(dataOf(buildPlanInput(big, sectionOf(1))).sources.map((s) => s.key));
    const absent = [p.requirements.instructions[5]!, p.requirements.submission[0]!, p.requirements.budgetRules[0]!, criteria[9]!, p.funder.analysis[0]!, p.awards.patterns[0]!]
      .map((i) => key("item", i.id));
    for (const k of [...absent, key("award", p.awards.comparables[0]!.id), key("claim", p.strategy.sections.budget[0]!.id), key("claim", p.strategy.sections.comparable_awards[0]!.id)])
      expect(keys.has(k), k).toBe(false);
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
