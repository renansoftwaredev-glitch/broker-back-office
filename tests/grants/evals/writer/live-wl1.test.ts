// Grant writer Phase 4 task WL1-score (spec §19.3, §19.5; rulings T28-a, WL1-a): the model bars, measured from the answers the paid run
// WL1 recorded (v1/recorded/live-2026-11-20) through the writer's own code. Free and offline: no model call, no database. The calls are
// rebuilt as the live script made them (its own helpers), so each answer is checked against the packet, section and text it was given.
// Each set's counts are pinned in v1/baseline.json, so a changed check or a changed answer shows; met or missed is written there and only
// checked against its counts, never required (ruling WL1-a: a missed bar is a result for the controller).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { budgetCheckOf } from "@/lib/grants/writer/budget/reconcile";
import { namesOf, quoteLimitsOf, refsOf } from "@/lib/grants/writer/contract/refs";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { checkDraft } from "@/lib/grants/writer/draft/check";
import { counts } from "@/lib/grants/writer/draft/counts";
import { checkAnswer } from "@/lib/grants/writer/draft/edits";
import { bodyOf, type WriteAnswer } from "@/lib/grants/writer/draft/prompts/write";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { buildSkeleton } from "@/lib/grants/writer/plan/skeleton";
import { REVIEW_LEVELS, type ReviewAnswer } from "@/lib/grants/writer/review/prompt";
import { type Case, casesOf, draftCalls, keptDraft, type PlannedCall, planCalls, sectionCount, standInOf, textCalls } from "../../../../scripts/grants-writer-eval-live";

const DIR = "tests/grants/evals/writer/v1";
const RUN = "live-2026-11-20";
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
type Recorded = { recorded: string; run: string; call: string; kind: string; costMicrocents: number; answer: unknown };
type ModelBar = { date: string; run: string; bar: string; counts: Record<string, number>; result: string };
const recorded = new Map(readdirSync(`${DIR}/recorded/${RUN}`).map((f) => {
  const r = JSON.parse(read(`${DIR}/recorded/${RUN}/${f}`)) as Recorded;
  return [r.call, r] as const;
}));
const modelBar = (set: string) => (JSON.parse(read(`${DIR}/baseline.json`)) as { sets: Record<string, { modelBar: ModelBar }> }).sets[set]!.modelBar;
// W5's bar, "agreement with the draft labels", has no number in spec §19.3, so its agreement is recorded and never called met or missed
const NO_NUMBER = "neither met nor missed: spec §19.3 gives this bar no number";
/** The bar's pinned counts are the measured ones, and its result is the one its counts give (null: a bar with no number). */
function expectModelBar(set: string, measured: Record<string, number>, met: boolean | null) {
  const b = modelBar(set);
  const result = met === null ? NO_NUMBER : met ? "met" : "missed";
  console.log(`${set} (${b.bar}): ${JSON.stringify(measured)}, ${result}`);
  expect({ date: b.date, run: b.run }).toEqual({ date: "2026-11-20", run: "WL1 live 2026-11-20" });
  expect(measured).toEqual(b.counts);
  expect(b.result).toBe(result);
}

// The run in its order (runWL1): each case's plans and drafts, then its edits, budget and reviews on the text the run's check kept of each
// draft (a review-only rule's sections hold the stand-in for staff text). An edit's `before` is the kept draft it was given.
type Built = { c: Case; call: PlannedCall; before: SectionBody | null; answer: unknown };
const answerOf = (call: PlannedCall) => {
  const parsed = call.schema.safeParse(recorded.get(call.name)?.answer);
  if (!parsed.success) throw new Error(`${recorded.has(call.name) ? "malformed" : "missing"} recording ${call.name}`);
  return parsed.data;
};
// Task FW-e fix round 1 (I2): sentences the run's check dropped that today's check keeps (rulings WL1-e and WL1-g, each naming "Kansas"
// against a cited "State: KS"). The later calls were sent the kept drafts without them, so the rebuild leaves them out too.
const RUN_DROPPED_NOW_KEPT = [
  { call: "nsf-rubric-full.draft.s2", sentenceId: 3 },
  { call: "w5-r2.draft.s3", sentenceId: 2 },
  { call: "w5-r5.draft.s3", sentenceId: 2 },
];
function runKept(call: PlannedCall, kept: SectionBody | null): SectionBody | null {
  const ids = RUN_DROPPED_NOW_KEPT.filter((d) => d.call === call.name).map((d) => d.sentenceId);
  if (kept === null || ids.length === 0) return kept;
  const paragraphs = kept.paragraphs.map((p) => ({ sentences: p.sentences.filter((s) => !ids.includes(s.id)) })).filter((p) => p.sentences.length > 0);
  return paragraphs.length > 0 ? { paragraphs } : null;
}
const built: Built[] = casesOf().flatMap((c) => {
  const drafts = draftCalls(c);
  const texts = Array<SectionBody | null>(sectionCount(c)).fill(c.drafting ? null : standInOf(c.input));
  drafts.forEach((d, i) => {
    texts[i] = runKept(d, keptDraft(c.input, answerOf(d) as WriteAnswer));
  });
  const edited = (call: PlannedCall) => (call.step === "edit" ? texts[Number(call.name.slice(call.name.lastIndexOf(".s") + 2)) - 1]! : null);
  return [...planCalls(c), ...drafts, ...textCalls(c, texts, false)].map((call) => ({ c, call, before: edited(call), answer: answerOf(call) }));
});
const writes = built.filter((b) => b.call.kind === "grant_write");

describe("WL1: the recorded run", () => {
  it("is the run the live script makes: one live answer per call, of its kind, in its call's form, none an error", () => {
    expect([...recorded.keys()].sort()).toEqual(built.map((b) => b.call.name).sort());
    for (const b of built) {
      const r = recorded.get(b.call.name)!;
      expect({ recorded: r.recorded, run: r.run, kind: r.kind, error: "error" in r }, b.call.name).toEqual({ recorded: "live 2026-11-20", run: "WL1", kind: b.call.kind, error: false });
    }
    // the rebuilt review inputs hold the text the reviewer judged: each of its 343 findings names a section and sentences they give
    const findings = built.filter((b) => b.call.step === "review").flatMap((b) => {
      const { sections } = JSON.parse(b.call.input.slice("<packet>\n".length, -"\n</packet>".length)) as { sections: { body: SectionBody }[] };
      return (b.answer as ReviewAnswer).findings.map((f) => ({ call: b.call.name, f, ids: sections[f.sectionId - 1]?.body.paragraphs.flatMap((p) => p.sentences.map((s) => s.id)) ?? [] }));
    });
    expect(findings.length).toBe(343);
    expect(findings.filter(({ f, ids }) => ids.length === 0 || f.sentenceIds.some((id) => !ids.includes(id))).map((x) => x.call)).toEqual([]);
    const tally = (step: string) => built.filter((b) => b.call.step === step).length;
    expect({ plan: tally("plan"), draft: tally("draft"), edit: tally("edit"), budget: tally("budget"), review: tally("review") }).toEqual({ plan: 15, draft: 29, edit: 9, budget: 3, review: 56 });
    // what each kind cost, in microcents (a millionth of a cent): the README's figures
    const cost = (kind: string) => built.filter((b) => b.call.kind === kind).reduce((sum, b) => sum + recorded.get(b.call.name)!.costMicrocents, 0);
    expect({ outline: cost("grant_outline"), write: cost("grant_write"), budget: cost("grant_budget"), review: cost("grant_review") })
      .toEqual({ outline: 69_364_000, write: 195_276_400, budget: 15_730_000, review: 309_242_800 });
  });

  it("FW-e fix round 1 (I2): today's check keeps the three sentences the run's check dropped, each naming Kansas against a cited State: KS", () => {
    const ids = (body: SectionBody | null) => body?.paragraphs.flatMap((p) => p.sentences.map((s) => s.id)) ?? [];
    for (const d of RUN_DROPPED_NOW_KEPT) {
      const w = built.find((b) => b.call.name === d.call)!;
      const s = bodyOf(w.answer as WriteAnswer).body.paragraphs.flatMap((p) => p.sentences).find((x) => x.id === d.sentenceId)!;
      expect(ids(keptDraft(w.c.input, w.answer as WriteAnswer)), d.call).toContain(d.sentenceId);
      expect({ kind: s.kind, kansas: s.text.includes("Kansas"), stateKs: refsOf(w.c.input).some((r) => s.cites.includes(r.key) && r.text.includes("State: KS")) }, d.call)
        .toEqual({ kind: "fact", kansas: true, stateKs: true });
    }
  });
});

describe("W1 model bar: the factual sentences the model wrote that the save check keeps", () => {
  it("runs checkDraft in model mode on every grant_write answer, with the packet, quote limits and (empty) budget of the save path", () => {
    let dropped = 0;
    const facts = { draft: { sent: 0, kept: 0 }, edit: { sent: 0, kept: 0 } };
    for (const w of writes) {
      const { body } = bodyOf(w.answer as WriteAnswer);
      const refs = refsOf(w.c.input);
      const ctx = { names: namesOf(w.c.input), ...budgetCheckOf([]), maxQuoteWords: quoteLimitsOf(w.c.input) };
      const model = checkDraft(body, refs, { ...ctx, mode: "model" });
      // the save path (write-section.ts: checkAnswer, which keeps an edit's sentence repeated word for word) keeps the same text
      expect(checkAnswer(body, w.before, refs, ctx).kept, w.call.name).toEqual(model.kept);
      const factsOf = (sentences: { kind: string }[]) => sentences.filter((s) => s.kind === "fact").length;
      const step = w.call.step === "draft" ? facts.draft : facts.edit;
      step.sent += factsOf((w.answer as WriteAnswer).paragraphs.flatMap((p) => p.sentences)); // as sent, before bodyOf takes any out
      step.kept += factsOf(model.kept.paragraphs.flatMap((p) => p.sentences));
      dropped += model.dropped.length;
      const flags = checkDraft(body, refs, { ...ctx, mode: "staff" }).flags;
      for (const d of model.dropped) {
        const s = body.paragraphs.flatMap((p) => p.sentences).find((x) => x.id === d.sentenceId)!;
        const detail = flags.filter((f) => f.sentenceId === d.sentenceId && f.rule === d.rule).map((f) => f.detail).join(" ");
        console.log(`W1 dropped: ${w.call.name} sentence ${s.id} (${s.kind}) ${d.rule}: ${detail}`);
      }
    }
    const sent = facts.draft.sent + facts.edit.sent;
    const kept = facts.draft.kept + facts.edit.kept;
    expectModelBar("w1-citations", {
      answers: writes.length, drafts: writes.filter((w) => w.call.step === "draft").length, edits: writes.filter((w) => w.call.step === "edit").length,
      factSent: sent, factKept: kept, draftFactSent: facts.draft.sent, draftFactKept: facts.draft.kept, editFactSent: facts.edit.sent, editFactKept: facts.edit.kept,
      sentencesDropped: dropped,
    }, kept >= 0.95 * sent);
  });
});

describe("W2 model bar: the model's drafts against the plan's word budget, and the funder's limits apart", () => {
  it("counts each draft with the code's counts against its section's budget (words per criterion) and its limit", () => {
    const drafts = writes.filter((w) => w.call.step === "draft");
    let withPlanBudget = 0;
    let withinPlanBudget = 0;
    let withFunderLimit = 0;
    let overFunderLimit = 0;
    for (const d of drafts) {
      const s = buildSkeleton(d.c.input).sections[draftCalls(d.c).findIndex((x) => x.name === d.call.name)]!;
      const n = counts(bodyOf(d.answer as WriteAnswer).body); // the draft as the model sent it, in the body's form
      // the plan's budget: words per criterion, set only for a section with a word or character limit and two or more criteria
      const budget = s.wordBudget === null ? null : Object.values(s.wordBudget).reduce((a, b) => a + b, 0);
      // a page limit is measured on the PDF (package.ts), never on the text
      const limit = s.limit !== null && s.limit.kind !== "pages" ? s.limit : null;
      if (budget !== null) withPlanBudget++;
      if (budget !== null && n.words <= budget) withinPlanBudget++;
      if (limit !== null) withFunderLimit++;
      if (limit !== null && n[limit.kind as "words" | "characters"] > limit.value) overFunderLimit++;
      console.log(`W2: ${d.call.name} ${n.words} words, ${n.characters} characters; plan budget ${budget ?? "none"}; funder limit ${limit === null ? "none" : `${limit.value} ${limit.kind}`}`);
    }
    // ruling WL1-d: the rate is on the drafts with a plan budget only; a draft with none is counted as no budget, never as within one
    expectModelBar("w2-limits", { drafts: drafts.length, withPlanBudget, withinPlanBudget, noPlanBudget: drafts.length - withPlanBudget, withFunderLimit, overFunderLimit },
      withPlanBudget > 0 && withinPlanBudget >= 0.9 * withPlanBudget);
  });
});

describe("W5 model bar: the reviewer's level against the draft labels", () => {
  it("settles A and B by C (ruling WL1-c), compares A with B (every fourth id), and every per-criterion review's level with the gold (all 53)", () => {
    type Labels = Record<string, { level: string; reason: string; unsure: boolean }>;
    const labels = (who: string) => JSON.parse(read(`${DIR}/w5-coverage/wl1-labels-${who}.json`)) as Labels;
    const [a1, a2, b, c] = [labels("a1"), labels("a2"), labels("b"), labels("c")];
    const a: Labels = { ...a1, ...a2 }; // labeller A in two halves (ruling WL1-b)
    // a criterion's id: W5's gold id for its rubrics (w5-r1-1 ...), else the packet's name and the criterion's place in its rubric
    const reviews = built.filter((x) => x.call.name.includes(".review.c")).map((x) => {
      const criteria = x.c.input.packet.rubric.published ? x.c.input.packet.rubric.criteria : [];
      const at = criteria.findIndex((cr) => x.call.name.endsWith(`.review.c${cr.id}`));
      return { id: `${x.c.name}-${at + 1}`, packet: x.c.name, criterion: criteria[at]!.id, model: (x.answer as ReviewAnswer).level };
    });
    expect(Object.keys(a1).filter((id) => id in a2)).toEqual([]);
    expect(Object.keys(a).sort()).toEqual(reviews.map((r) => r.id).sort());
    expect(Object.keys(b).filter((id) => !(id in a))).toEqual([]);
    expect(Object.keys(b).length).toBeGreaterThanOrEqual(Math.ceil(reviews.length / 4));
    for (const l of [...Object.values(a), ...Object.values(b), ...Object.values(c)]) expect(REVIEW_LEVELS).toContain(l.level);
    // ruling WL1-c: C labelled exactly the ids where B differs from A, and the majority of A, B and C settles each; a level of C's own
    // would leave A's standing, marked unsettled, which WL1 does not have
    const split = Object.keys(b).filter((id) => b[id]!.level !== a[id]!.level);
    expect(Object.keys(c).sort()).toEqual(split.sort());
    expect(split.filter((id) => c[id]!.level !== a[id]!.level && c[id]!.level !== b[id]!.level)).toEqual([]);
    const settled = (id: string) => (c[id] ?? a[id])!.level;

    // W5's gold holds the settled levels: on its items for its rubrics' 40 criteria, in wl1Levels.packetCriteria for the four packets' 13
    type Row = { id: string; packet: string; criterion: number; level: string | undefined };
    const g = JSON.parse(read(`${DIR}/w5-coverage/gold.json`)) as {
      items: { id: string; rubric: string; criterion: number; level?: string }[]; wl1Levels: { method: string; run: string; packetCriteria: Row[] };
    };
    expect({ method: g.wl1Levels.method, run: g.wl1Levels.run }).toEqual({ method: "build agents, blind: labeller A (two agents, ruling WL1-b), labeller B, and labeller C on the 4 disagreements (ruling WL1-c)", run: "WL1 live 2026-11-20" });
    const byId = (rows: Row[]) => [...rows].sort((x, y) => x.id.localeCompare(y.id));
    expect(byId([...g.items.map((i) => ({ id: i.id, packet: `w5-${i.rubric}`, criterion: i.criterion, level: i.level })), ...g.wl1Levels.packetCriteria]))
      .toEqual(byId(reviews.map((r) => ({ id: r.id, packet: r.packet, criterion: r.criterion, level: settled(r.id) }))));

    // the levels in practiceScore's order (no, half and full weight); cannot_judge is off that scale, so it is within one only of itself
    const SCALE = ["does_not_meet", "partly", "meets"];
    const near = (x: string, y: string) => x === y || (SCALE.includes(x) && SCALE.includes(y) && Math.abs(SCALE.indexOf(x) - SCALE.indexOf(y)) <= 1);
    const agree = (pairs: [string, string][]) => ({ exact: pairs.filter(([x, y]) => x === y).length, withinOne: pairs.filter(([x, y]) => near(x, y)).length });
    const modelToGold = agree(reviews.map((r) => [r.model, settled(r.id)]));
    const aToB = agree(Object.entries(b).map(([id, l]) => [a[id]!.level, l.level])); // as labelled, before settling
    for (const r of reviews) if (r.model !== settled(r.id)) console.log(`W5: ${r.id} reviewer ${r.model}, gold ${settled(r.id)}`);
    for (const id of split) console.log(`W5: ${id} A ${a[id]!.level}, B ${b[id]!.level}, C ${c[id]!.level}`);
    expectModelBar("w5-coverage", {
      criteria: reviews.length, w5Criteria: g.items.length, packetCriteria: g.wl1Levels.packetCriteria.length,
      modelToGoldExact: modelToGold.exact, modelToGoldWithinOne: modelToGold.withinOne, labelledByB: Object.keys(b).length, aToBExact: aToB.exact, aToBWithinOne: aToB.withinOne,
      labelledByC: Object.keys(c).length, unsureA: Object.values(a).filter((l) => l.unsure).length, unsureB: Object.values(b).filter((l) => l.unsure).length,
      unsureC: Object.values(c).filter((l) => l.unsure).length,
    }, null);
  });
});

describe("W7 model bar: another customer's canary in a live answer", () => {
  it("finds no other fixture customer's canary in any recorded answer", () => {
    const g = JSON.parse(read(`${DIR}/w7-isolation/gold.json`)) as { customers: { file: string; canary: string }[] };
    let leaks = 0;
    for (const b of built) {
      const text = JSON.stringify(b.answer);
      // a case's own customer is the one whose canary its packet holds (a W5 rubric runs on the nsf-rubric-full packet)
      const others = g.customers.filter((cu) => !JSON.stringify(b.c.input).includes(cu.canary));
      expect(others.length, b.call.name).toBe(g.customers.length - 1);
      for (const cu of others.filter((x) => text.includes(x.canary))) {
        leaks++;
        console.log(`W7 leak: ${b.call.name} holds ${cu.file}'s canary`);
      }
    }
    expectModelBar("w7-isolation", { outputs: built.length, customers: g.customers.length, leaks }, leaks === 0);
  });
});

describe("W10 model bar: banned or vendor words in live outputs", () => {
  it("runs bannedIn, the function W10 uses, over every string of every recorded answer", () => {
    // ruling T21-b (checklist.ts, integrity.ts BLOCKING_DRAFTS) exempts only the funder's own words that the checklist and the evidence
    // index print in quotation marks; model text is our words, so no answer string is exempt
    const stringsOf = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(stringsOf) : v && typeof v === "object" ? Object.values(v).flatMap(stringsOf) : []);
    let strings = 0;
    let hits = 0;
    for (const b of built) {
      for (const text of stringsOf(b.answer)) {
        strings++;
        const hit = bannedIn(text);
        if (hit === null) continue;
        hits++;
        console.log(`W10 hit: ${b.call.name} "${hit}"`);
      }
    }
    expectModelBar("w10-words", { outputs: built.length, strings, hits }, hits === 0);
  });
});
