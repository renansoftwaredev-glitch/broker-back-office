// Grant writer Phase 4 Task 11 (spec §11): what each guided edit may change. Improve clarity keeps every cite, every number, date, amount
// and name, every qualifier next to a number and every gap, read by the check's own number reader, and adds none; strengthen evidence
// keeps every sentence of the current version with its cites and adds only fact sentences citing a source the section did not use;
// align with criteria loses no fact as clarity does, may add checked sentences and gaps (ruling T11-a), and maps every criterion of the
// section to a paragraph. checkAnswer keeps a sentence an edit repeats word for word, with its flags (ruling T11-d).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";
import type { Ref } from "@/lib/grants/writer/contract/refs";
import type { SectionBody, Sentence } from "@/lib/grants/writer/draft/body";
import { checkAnswer, editAllowed } from "@/lib/grants/writer/draft/edits";
import { ALIGN_PROMPT_VERSION, ALIGN_SYSTEM, alignAnswerSchema, answersIn } from "@/lib/grants/writer/draft/prompts/align";
import { CLARITY_PROMPT_VERSION, CLARITY_SYSTEM } from "@/lib/grants/writer/draft/prompts/clarity";
import { EVIDENCE_PROMPT_VERSION, EVIDENCE_SYSTEM } from "@/lib/grants/writer/draft/prompts/evidence";
import { bodyOf, buildWriteInput, type SectionRow, WRITE_SYSTEM } from "@/lib/grants/writer/draft/prompts/write";

let next = 0;
const s = (text: string, cites: string[] = ["fact:-1"], kind: Sentence["kind"] = "fact", gap?: Sentence["gap"]): Sentence =>
  ({ id: ++next, text, kind, cites, ...(gap ? { gap } : {}) });
const body = (...paragraphs: Sentence[][]): SectionBody => ({ paragraphs: paragraphs.map((sentences) => ({ sentences })) });
const with_ = (b: SectionBody, at: number, text: string, cites?: string[]): SectionBody => {
  const all = b.paragraphs.flatMap((p) => p.sentences);
  return body(all.map((x, i) => (i === at ? { ...x, text, ...(cites ? { cites } : {}) } : x)));
};

const served = s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]);
const pantries = s("It runs 3 pantries in Greene County.", ["fact:-2"]);
const staffGap = s("Information needed: the number of staff.", [], "gap", { factKey: "employees" });
const before = body([served, pantries, staffGap]);

describe("editAllowed: improve clarity", () => {
  const clarity = (after: SectionBody) => editAllowed("improve_clarity", before, after);

  it("turning about 1,020 into 1,000 changes a fact", () => {
    expect(clarity(with_(before, 0, "Springfield Food Bank served 1,000 clients."))).toEqual({ ok: false, reason: "fact_changed" });
  });

  it("dropping the about before 1,020 changes a fact: qualifiers are in the multiset", () => {
    expect(clarity(with_(before, 0, "Springfield Food Bank served 1,020 clients."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 0, "Springfield Food Bank served nearly 1,020 clients."))).toEqual({ ok: false, reason: "fact_changed" });
  });

  it("adding in 2024 adds a fact", () => {
    expect(clarity(with_(before, 0, "Springfield Food Bank served about 1,020 clients in 2024."))).toEqual({ ok: false, reason: "fact_added" });
  });

  it("reordering two sentences with the same tokens, or rewording around them, is allowed", () => {
    expect(clarity(body([pantries, served, staffGap]))).toEqual({ ok: true });
    expect(clarity(body([s("About 1,020 clients were served by Springfield Food Bank.", ["fact:-1"]), s("In Greene County it runs 3 pantries.", ["fact:-2"])],
      [staffGap]))).toEqual({ ok: true });
    // a capital at a sentence's start is no name of its own
    const families = body([s("Families in Greene County use 3 pantries.", ["fact:-2"])]);
    expect(editAllowed("improve_clarity", families, body([s("In Greene County, families use 3 pantries.", ["fact:-2"])]))).toEqual({ ok: true });
  });

  it("a name changed or dropped changes a fact; a name added adds one", () => {
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene Valley."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 1, "It runs 3 pantries in the county."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene County with Hope Church."))).toEqual({ ok: false, reason: "fact_added" });
  });

  it("every cite is kept and none added; every gap is kept and none added", () => {
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene County.", []))).toEqual({ ok: false, reason: "cite_lost" });
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene County.", ["fact:-2", "fact:-3"]))).toEqual({ ok: false, reason: "fact_added" });
    expect(clarity(body([served, pantries]))).toEqual({ ok: false, reason: "gap_lost" });
    expect(clarity(body([served, pantries, staffGap, s("Information needed: the budget.", [], "gap", { docKind: "budget" })]))).toEqual({ ok: false, reason: "fact_added" });
  });
});

describe("editAllowed: strengthen evidence", () => {
  const evidence = (after: SectionBody) => editAllowed("strengthen_evidence", before, after);
  const added = s("The food bank opened in 2015.", ["fact:-4"]);

  it("dropping an old sentence loses it", () => {
    expect(evidence(body([served, added], [staffGap]))).toEqual({ ok: false, reason: "sentence_lost" });
    expect(evidence(with_(before, 1, "It runs three pantries in Greene County."))).toEqual({ ok: false, reason: "sentence_lost" });
  });

  it("keeps every old sentence with its cites, adding fact sentences that cite a source the section did not use", () => {
    expect(evidence(body([served, added, pantries], [staffGap]))).toEqual({ ok: true });
    expect(evidence(body([served, { ...pantries, cites: ["fact:-2", "fact:-4"] }, staffGap]))).toEqual({ ok: true });
    expect(evidence(body([served, { ...pantries, cites: [] }, staffGap]))).toEqual({ ok: false, reason: "cite_lost" });
  });

  it("adds no sentence that is not a fact citing an unused source", () => {
    expect(evidence(body([served, pantries, staffGap, s("The food bank opened in 2015.", ["fact:-1"])]))).toEqual({ ok: false, reason: "fact_added" });
    expect(evidence(body([served, pantries, staffGap, s("The pantries will open on Saturdays.", ["claim:-5"], "plan")]))).toEqual({ ok: false, reason: "fact_added" });
  });
});

describe("editAllowed: align with criteria", () => {
  const criteria = ["item:-11", "item:-12"];
  const need = s("Information needed: how the pantries are evaluated.", [], "gap", { other: "how the pantries are evaluated" });
  const aligned = body([s("This part answers the need.", [], "framing"), served, pantries], [staffGap, need]);

  it("every criterion answered by a paragraph, one of them only by an added gap, is allowed", () => {
    expect(editAllowed("align_criteria", before, aligned, { criterionRefKeys: criteria,
      answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }, { paragraph: 1, criterionRefKeys: ["item:-12"] }] })).toEqual({ ok: true });
  });

  it("leaving a criterion out with no gap is criterion_unanswered", () => {
    expect(editAllowed("align_criteria", before, aligned, { criterionRefKeys: criteria, answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }] }))
      .toEqual({ ok: false, reason: "criterion_unanswered" });
    // a paragraph the body does not have, or one holding only framing, answers nothing
    expect(editAllowed("align_criteria", before, aligned, { criterionRefKeys: criteria,
      answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }, { paragraph: 5, criterionRefKeys: ["item:-12"] }] }))
      .toEqual({ ok: false, reason: "criterion_unanswered" });
    const framed = body([s("This part answers the need.", [], "framing")], [served, pantries, staffGap]);
    expect(editAllowed("align_criteria", before, framed, { criterionRefKeys: ["item:-11"], answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }] }))
      .toEqual({ ok: false, reason: "criterion_unanswered" });
  });

  it("may add sentences the check passed, new cites, numbers and names included (ruling T11-a)", () => {
    const added = body([served, pantries, s("Springfield Food Bank opened its first pantry in 2015.", ["fact:-4"])], [staffGap]);
    expect(editAllowed("align_criteria", before, added, { criterionRefKeys: ["item:-11"], answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }] }))
      .toEqual({ ok: true });
  });

  it("changes no fact and loses no gap", () => {
    const answers = [{ paragraph: 0, criterionRefKeys: criteria }];
    expect(editAllowed("align_criteria", before, with_(before, 0, "Springfield Food Bank served 1,020 clients."), { criterionRefKeys: criteria, answers }))
      .toEqual({ ok: false, reason: "fact_changed" });
    expect(editAllowed("align_criteria", before, body([served, pantries]), { criterionRefKeys: criteria, answers })).toEqual({ ok: false, reason: "gap_lost" });
  });

  it("answersIn: an answer's paragraph number becomes the saved body's paragraph, or none once the check emptied it", () => {
    const answer = {
      paragraphs: [
        { sentences: [{ text: "Untraced 40 percent.", kind: "fact" as const, cites: ["fact:-1"], gap: null }] },
        { sentences: [{ text: "Kept.", kind: "framing" as const, cites: [], gap: null }] },
      ],
      answers: [{ paragraph: 1, criterionRefKeys: ["item:-11"] }, { paragraph: 2, criterionRefKeys: ["item:-12"] }, { paragraph: 9, criterionRefKeys: ["item:-13"] }],
    };
    const { paragraphIds } = bodyOf(answer);
    const kept = body([{ id: 2, text: "Kept.", kind: "framing", cites: [] }]); // the first paragraph's one sentence dropped
    expect(answersIn(answer.answers, paragraphIds, kept).map((a) => a.paragraph)).toEqual([-1, 0, -1]);
  });
});

describe("checkAnswer (ruling T11-d)", () => {
  const refs = [{ key: "fact:-1", kind: "fact", claimType: "verified_fact", label: "Clients", text: "Springfield Food Bank served about 1,020 clients.", textHash: "h",
                  usableFor: "fact" }] as Ref[];
  const ctx = { names: [], budgetLines: [], budgetTotals: [], maxQuoteWords: {} };
  const intro = s("This section describes the need.", [], "framing");
  const flagged = s("Springfield Food Bank served 2,000 clients.", ["fact:-1"]); // staff text its cite does not hold: kept and flagged
  const current = body([intro, flagged]);

  it("a sentence the edit repeats word for word is kept with its number flag; a new one goes through the model check", () => {
    const answer = body([s("This section sets out the need.", [], "framing"), { ...flagged, id: 99, text: ` ${flagged.text}` }]);
    expect(checkAnswer(answer, current, refs, ctx)).toEqual({
      kept: answer, dropped: 0, trace: [{ sentenceId: 99, rule: "number_untraced", detail: expect.stringContaining("2,000") }],
    });
  });

  it("a changed sentence, a second copy of an old one, and every failing sentence of a draft are dropped", () => {
    expect(checkAnswer(body([intro, s("Springfield Food Bank served 3,000 clients.", ["fact:-1"])]), current, refs, ctx))
      .toEqual({ kept: body([intro]), dropped: 1, trace: [] });
    expect(checkAnswer(body([intro, flagged, { ...flagged, id: 98 }]), current, refs, ctx)).toMatchObject({ dropped: 1, trace: [{ sentenceId: flagged.id }] });
    expect(checkAnswer(current, null, refs, ctx)).toEqual({ kept: body([intro]), dropped: 1, trace: [] });
  });
});

describe("the edit prompts", () => {
  it("each holds the section writer's rules and its own, under a version, naming no vendor; align's answers are bounded", () => {
    expect([CLARITY_PROMPT_VERSION, EVIDENCE_PROMPT_VERSION, ALIGN_PROMPT_VERSION]).toEqual(["clarity-1", "evidence-1", "align-1"]);
    for (const system of [CLARITY_SYSTEM, EVIDENCE_SYSTEM, ALIGN_SYSTEM]) {
      expect(system.startsWith(WRITE_SYSTEM)).toBe(true);
      expect(system).toMatch(/draft/);
      expect(system).not.toMatch(/claude|anthropic|openai|\bgpt/i);
    }
    expect(CLARITY_SYSTEM).toMatch(/about, approximately, up to, at least, nearly, over, under, more than, less than/);
    const json = z.toJSONSchema(alignAnswerSchema) as unknown as { properties: { answers: { maxItems?: number; items: { properties: { criterionRefKeys: { maxItems?: number } } } } } };
    expect([json.properties.answers.maxItems, json.properties.answers.items.properties.criterionRefKeys.maxItems].every((n) => (n ?? 0) > 0)).toBe(true);
  });

  it("an edit's input says the task and carries the current version in its draft block", () => {
    const parsed = parseWriterInput(JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8")));
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    const row: SectionRow = { title: "Project Description", required: true, source_ref_keys: [], criterion_ref_keys: [], limit_kind: null, limit_value: null, word_budget: null, plan_notes: null };
    const tasks = (["improve_clarity", "strengthen_evidence", "align_criteria"] as const).map((action) => {
      const built = buildWriteInput({ packet: parsed.input }, row, action, before);
      expect(built).toContain(`<draft>\n${JSON.stringify(before)}\n</draft>`);
      return (JSON.parse(built.slice("<packet>\n".length, built.indexOf("\n</packet>"))) as { task: string }).task;
    });
    expect(tasks).toEqual([expect.stringMatching(/clarity/i), expect.stringMatching(/evidence/i), expect.stringMatching(/criteria/i)]);
  });
});
