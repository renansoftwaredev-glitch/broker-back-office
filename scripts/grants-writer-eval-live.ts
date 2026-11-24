// Grant writer Phase 4 Task 29 (spec §19.5): the paid live runs of the writer evals, behind a guard. Nothing here runs on its own or in a
// gate: each run is a separate yes from the owner, asked with the figure --plan prints, and recorded in the ledger.
//   Plan (no key, no network, nothing spent): npm run eval:grants-writer:live -- --run WL1 --plan   (or WL2)
//   Live (spends on Trifecta's key; only with the owner's yes):
//     GRANT_EVAL_LIVE=1 npx tsx --require ./scripts/server-only-preload.cjs --env-file=.env.local scripts/grants-writer-eval-live.ts --run WL1 --budget <cents>
// (sync S3b: Phase 3's guard module, imported for guardLiveRun, does not load under --conditions=react-server: alone it stops with
// "TypeError: _react.default.createContext is not a function" in next/navigation, run in sync S3c; the preload is Phase 3's own)
// The guard refuses a run without GRANT_EVAL_LIVE=1, without --budget, or with a budget under the plan's estimate, and then no request is
// made; during a run, a call whose most would take the spend past the budget is not made and the run stops. A budget over MAX_BUDGET_CENTS
// is refused as a bad argument (delta review M12).
// WL1 (the first live recording of plan, draft, edits, budget and review, spec §19.5), one model call per job as the writer's jobs make it,
// with their prompts, schemas, efforts and time limits:
//   - the five fixture packets (W7's customers): a plan of each section (write_outline: every AI rule allows it); where the rule allows
//     drafting, a draft of each section, the three guided edits of the first section that answers a criterion (as the recorded nsf edits)
//     and a budget proposal (one period); a review of each published criterion, or of each section with no published rubric
//     (review_proposal: every rule allows it).
//   - W5's six rubrics, each in place of the nsf-rubric-full packet's rubric and instructions as the replay builds them: a draft of each
//     section and a review of each criterion, so W5's level labels can be written on drafted text.
//   The edits, the budget and the reviews read the live drafts (a section whose draft was refused has no text, and its review makes no call,
//   as the job does); under a review-only rule they read a stand-in for staff text. Plan notes are not fed into the drafts.
// WL2 (a full application end to end on one real approved brief, after sync S3) runs through the writer's jobs, not here: this script only
// plans it, at spec §7.3's size (8 sections, 6 criteria, one revision round: one guided edit per section and a second review).
// Each call is costed as the writer jobs' cap check costs it (reserve.ts worstCaseMicrocents: every character a token in, the kind's
// max_tokens out); in the plan, an input that will carry live drafts adds each draft's most (grant_write's max_tokens) to it.
// A live run writes each answer to tests/grants/evals/writer/v1/recorded/live-<date>/<call>.json marked "live <date>": a new folder each
// time, made at the first answer (a second run the same day stops before any request), each file created new, never beside the
// hand-written model answers. Only
// call names, codes, counts and costs are printed, never a prompt or an answer.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { z } from "zod";
import { scriptRun } from "@/lib/ai/run";
import { AI_MODELS, AiError, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import { formatMoney } from "@/lib/money";
import { sectionsToJudge } from "@/lib/grants/writer/review/sections";
import { scopeOf } from "@/lib/grants/research/ai-rule";
import { worstCaseMicrocents } from "@/lib/grants/research/reserve";
import { budgetCheckOf } from "@/lib/grants/writer/budget/reconcile";
import { BUDGET_SYSTEM, budgetAnswerSchema, buildBudgetInput } from "@/lib/grants/writer/budget/prompt";
import { modelView } from "@/lib/grants/writer/contract/model-view";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { namesOf, quoteLimitsOf, refsOf } from "@/lib/grants/writer/contract/refs";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { checkAnswer } from "@/lib/grants/writer/draft/edits";
import { ALIGN_SYSTEM, alignAnswerSchema } from "@/lib/grants/writer/draft/prompts/align";
import { CLARITY_SYSTEM } from "@/lib/grants/writer/draft/prompts/clarity";
import { EVIDENCE_SYSTEM } from "@/lib/grants/writer/draft/prompts/evidence";
import { bodyOf, buildWriteInput, type SectionRow, WRITE_SYSTEM, type WriteAnswer, writeAnswerSchema } from "@/lib/grants/writer/draft/prompts/write";
import { buildPlanInput, PLAN_SYSTEM, planAnswerSchema } from "@/lib/grants/writer/plan/prompt";
import { buildSkeleton, type SkeletonSection } from "@/lib/grants/writer/plan/skeleton";
import { buildReviewInput } from "@/lib/grants/writer/review/input";
import { REVIEW_SYSTEM, reviewAnswerSchema } from "@/lib/grants/writer/review/prompt";
import { guardLiveRun } from "./grants-eval-live-plan"; // Phase 3's guard (its Task 52), sync S3b

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RECORDED = join(ROOT, "tests/grants/evals/writer/v1/recorded");
const LABEL = "TEST DATA: a live model answer on a hand-written fixture packet, not research";
// as costWords in src/lib/grants/costs.ts, whose data loaders this script must not import
const costWords = (microcents: number): string => (microcents > 0 && microcents < 1_000_000 ? "Under $0.01" : formatMoney(microcents / 1_000_000));

type Kind = keyof typeof GRANT_WRITER_MAX_TOKENS;
const STEPS = ["plan", "draft", "edit", "budget", "review"] as const;
type Step = (typeof STEPS)[number];
/** One call as its job makes it; `carries` counts the live drafts its input will hold that the plan's stand-in takes the place of. */
export type PlannedCall = { name: string; step: Step; kind: Kind; system: string; input: string; schema: z.ZodType; effort: "high" | "medium"; carries: number };
export type Case = { name: string; input: WriterInputV1; drafting: boolean; w5: boolean };

/** The most one call can cost: the writer jobs' cap check, plus each carried live draft at grant_write's max_tokens. */
const callMost = (c: PlannedCall) =>
  worstCaseMicrocents({ systemChars: c.system.length, inputChars: c.input.length + c.carries * GRANT_WRITER_MAX_TOKENS.grant_write, maxTokens: GRANT_WRITER_MAX_TOKENS[c.kind] }, AI_MODELS[c.kind]);

const readJson = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const PACKETS = ["nsf-rubric-full", "nih-review-only", "state-no-rubric", "cost-share-indirect", "no-parts"];
type W5Rubric = {
  instructions: { id: number; name: string | null; text: string }[];
  criteria: { id: number; text: string; points: number | null; weight_pct: number | null; parent: number | null; scored: boolean | null }[];
};

function caseOf(name: string, raw: unknown, w5: boolean): Case {
  const parsed = parseWriterInput(raw);
  if (!parsed.ok) throw new Error(`${name}: the fixture packet does not parse (${parsed.code})`);
  return { name, input: parsed.input, drafting: scopeOf(parsed.input.packet.aiUse.rule) === "full_drafting", w5 };
}

export function casesOf(): Case[] {
  const packets = PACKETS.map((name) => caseOf(name, readJson(`tests/fixtures/grants/writer/packets/${name}.json`), false));
  // each rubric in place of the nsf-rubric-full packet's rubric and instructions, as replay.test.ts's W5 builds it
  const { rubrics } = readJson("tests/grants/evals/writer/v1/w5-coverage/gold.json") as { rubrics: Record<string, W5Rubric> };
  const item = (id: number, part: string, text: string, value: unknown) => ({ id, part, claim_type: "official_requirement", text, value, citation: null, awardIds: [], buildsOn: [] });
  const variants = Object.entries(rubrics).map(([key, rubric]) => {
    const raw = readJson("tests/fixtures/grants/writer/packets/nsf-rubric-full.json") as { packet: Record<string, Record<string, unknown>> };
    raw.packet.requirements!.instructions = rubric.instructions.map((i) => item(i.id, "application_instruction", i.text, i.name === null ? null : { name: i.name }));
    // Task 26b (S3-f): writer-packet/1 holds scored as Phase 3 sends it, always stated; the gold's null (not stated) reads as scored, as weightsOf reads it
    raw.packet.rubric = { published: true, criteria: rubric.criteria.map((c) => item(c.id, "criterion", c.text, { points: c.points, weight_pct: c.weight_pct, parent_item_id: c.parent, scored: c.scored ?? true })) };
    raw.packet.funder!.reviewerGuidance = []; // the fixture's guidance names its own criteria
    return caseOf(`w5-${key}`, raw, true);
  });
  return [...packets, ...variants];
}

const rowOf = (s: SkeletonSection): SectionRow => ({
  title: s.title, required: s.required, source_ref_keys: s.sourceRefKeys, criterion_ref_keys: s.criterionRefKeys,
  limit_kind: s.limit?.kind ?? null, limit_value: s.limit?.value ?? null, word_budget: s.wordBudget, plan_notes: null,
});
// shortcut: the text staff would write under a review-only rule, and the plan's stand-in for a live draft: W5's replay sentences; a run on
// staff's own text needs a seeded proposal through the jobs (WL2)
export const standInOf = (input: WriterInputV1): SectionBody => ({ paragraphs: [{ sentences: [
  { id: 1, text: "This section answers the funder's question.", kind: "framing", cites: [] },
  { id: 2, text: "The project is described in the client's own words.", kind: "fact", cites: input.packet.client.facts.filter((f) => f.fieldKey === "project_summary").map((f) => `fact:${f.id}`) },
] }] });
const EDITS = {
  improve_clarity: { system: CLARITY_SYSTEM, schema: writeAnswerSchema },
  strengthen_evidence: { system: EVIDENCE_SYSTEM, schema: writeAnswerSchema },
  align_criteria: { system: ALIGN_SYSTEM, schema: alignAnswerSchema },
} as const;

export const planCalls = (c: Case): PlannedCall[] => c.w5 ? [] : buildSkeleton(c.input).sections.map((s, i) => ({
  name: `${c.name}.plan.s${i + 1}`, step: "plan", kind: "grant_outline", system: PLAN_SYSTEM, input: buildPlanInput(c.input, s), schema: planAnswerSchema, effort: "high", carries: 0,
}));
export const draftCalls = (c: Case): PlannedCall[] => !c.drafting ? [] : buildSkeleton(c.input).sections.map((s, i) => ({
  name: `${c.name}.draft.s${i + 1}`, step: "draft", kind: "grant_write", system: WRITE_SYSTEM, input: buildWriteInput({ packet: c.input }, rowOf(s), "draft", null),
  schema: writeAnswerSchema, effort: "high", carries: 0,
}));

/** The calls that read text: the edits and the budget (drafting rules, fixture packets only) and the reviews, on `texts` (null: no text). */
export function textCalls(c: Case, texts: (SectionBody | null)[], standIn: boolean): PlannedCall[] {
  const sk = buildSkeleton(c.input).sections;
  const p = c.input.packet;
  const live = standIn && c.drafting ? 1 : 0; // a stand-in for a live draft carries that draft's most
  const out: PlannedCall[] = [];
  if (c.drafting && !c.w5) {
    const withText = sk.flatMap((s, i) => (texts[i] ? [i] : []));
    const at = withText.find((i) => sk[i]!.criterionRefKeys.length > 0) ?? withText[0];
    if (at !== undefined) {
      for (const [action, e] of Object.entries(EDITS) as [keyof typeof EDITS, (typeof EDITS)[keyof typeof EDITS]][])
        out.push({ name: `${c.name}.${action}.s${at + 1}`, step: "edit", kind: "grant_write", system: e.system, input: buildWriteInput({ packet: c.input }, rowOf(sk[at]!), action, texts[at]!),
          schema: e.schema, effort: "high", carries: live });
    }
    const sections = sk.map((s, i) => ({ id: i + 1, title: s.title, body: texts[i] ?? ({ paragraphs: [] } satisfies SectionBody) }));
    out.push({ name: `${c.name}.budget`, step: "budget", kind: "grant_budget", system: BUDGET_SYSTEM, input: buildBudgetInput(c.input, 1, sections), schema: budgetAnswerSchema,
      effort: "medium", carries: live * withText.length });
  }
  // as review-proposal.ts: one job per published criterion, else per section with text; the sections sectionsToJudge picks, and no call
  // when it finds none; the instructions and the guidance the job gives; round 1 (no findings before), no confirmed budget
  const all = sk.map((s, i) => ({ id: i + 1, title: s.title, criterion_ref_keys: s.criterionRefKeys, source_ref_keys: s.sourceRefKeys }));
  const reviewed = all.flatMap((s, i) => {
    const body = texts[i];
    return body ? [{ ...s, body }] : [];
  });
  const jobs = p.rubric.published
    ? p.rubric.criteria.map((criterion) => ({ criterion, key: `item:${criterion.id}`, sectionId: null, name: `${c.name}.review.c${criterion.id}` }))
    : all.map((s) => ({ criterion: null, key: null, sectionId: s.id, name: `${c.name}.review.s${s.id}` }));
  for (const j of jobs) {
    const chosen = sectionsToJudge(all, reviewed, j.key, j.sectionId);
    if (chosen === "not_judged" || chosen.length === 0) continue;
    const input = buildReviewInput({
      criterion: j.criterion,
      instructions: j.key !== null ? [] : p.requirements.instructions.filter((i) => chosen[0]!.source_ref_keys.includes(`item:${i.id}`)),
      sections: chosen.map((s, i) => ({ id: i + 1, title: s.title, body: s.body })),
      refs: refsOf(modelView(c.input)), // as the review job passes them (ruling M-k)
      guidance: j.criterion === null ? p.funder.reviewerGuidance.filter((g) => g.value === null)
        : p.funder.reviewerGuidance.filter((g) => g.value === null || g.value.criterion_item_id === j.criterion!.id),
      requirements: p.requirements.submission,
      previousFindings: [],
      budgetLines: [],
      suggestions: c.drafting,
    });
    out.push({ name: j.name, step: "review", kind: "grant_review", system: REVIEW_SYSTEM, input, schema: reviewAnswerSchema, effort: "high", carries: live * chosen.length });
  }
  return out;
}

export const sectionCount = (c: Case) => buildSkeleton(c.input).sections.length;
/** WL1's calls, the most a run makes: every draft kept, so the calls that read text read a stand-in for it. */
export const plannedCalls = (): PlannedCall[] =>
  casesOf().flatMap((c) => [...planCalls(c), ...draftCalls(c), ...textCalls(c, Array<SectionBody>(sectionCount(c)).fill(standInOf(c.input)), true)]);

// spec §7.3: one application of 8 sections and 6 criteria, with one revision round (a guided edit of each section and a second review)
const WL2_CALLS: Record<Step, number> = { plan: 8, draft: 8, edit: 8, budget: 1, review: 12 };

/** Each step's calls and their most; WL2's each at the largest WL1 call of its step, until the real brief exists (after S3). */
export function planSteps(run: "WL1" | "WL2"): { step: Step; calls: number; microcents: number }[] {
  const wl1 = plannedCalls();
  return STEPS.map((step) => {
    const most = wl1.filter((c) => c.step === step).map(callMost);
    return run === "WL1" ? { step, calls: most.length, microcents: most.reduce((a, b) => a + b, 0) } : { step, calls: WL2_CALLS[step], microcents: WL2_CALLS[step] * Math.max(...most) };
  });
}

export function planWriterRun(run: "WL1" | "WL2"): { calls: number; estimateCents: number } {
  const steps = planSteps(run);
  return { calls: steps.reduce((a, s) => a + s.calls, 0), estimateCents: Math.ceil(steps.reduce((a, s) => a + s.microcents, 0) / 1_000_000) };
}

type Answer = { output: unknown; model: string; tokens: { input: number; output: number }; costMicrocents: number };
type Call = (step: { kind: Kind; system: string; input: string; schema: z.ZodType; effort: "high" | "medium"; timeoutMs: number }) => Promise<Answer>;
export type Deps = { env: { GRANT_EVAL_LIVE?: string }; call: Call; out: string; now: () => Date; log: (line: string) => void };
class Stopped extends Error {}

/** A draft as write-section.ts keeps it: the model check's kept sentences, or no text when none is left. */
export function keptDraft(input: WriterInputV1, answer: WriteAnswer): SectionBody | null {
  const { kept } = checkAnswer(bodyOf(answer).body, null, refsOf(input), { names: namesOf(input), ...budgetCheckOf([]), maxQuoteWords: quoteLimitsOf(input) });
  return kept.paragraphs.length > 0 ? kept : null;
}

async function runWL1(budgetCents: number, d: Deps): Promise<number> {
  const date = d.now().toISOString().slice(0, 10);
  const dir = join(d.out, `live-${date}`);
  if (existsSync(dir)) { // a new folder each run: an earlier run's answers are never written over
    d.log(`WL1 not run: live-${date} already exists.`);
    return 1;
  }
  let made = false; // fix wave FW-e (security review L7): the folder is made at the first answer, so a run stopped before one leaves none
  let spent = 0;
  const ask = async (c: PlannedCall): Promise<unknown> => {
    const most = callMost(c);
    if (spent + most > budgetCents * 1_000_000) throw new Stopped(`${c.name} would pass the budget`);
    let record: Record<string, unknown>;
    try {
      const a = await d.call({ kind: c.kind, system: c.system, input: c.input, schema: c.schema, effort: c.effort, timeoutMs: GRANT_WRITER_TIMEOUT_MS[c.kind] });
      spent += a.costMicrocents;
      record = { model: a.model, tokens: a.tokens, costMicrocents: a.costMicrocents, answer: a.output };
    } catch (caught) {
      if (!(caught instanceof AiError)) throw caught;
      if (caught.code === "AI_NOT_CONFIGURED") throw new Stopped("no key");
      const cost = caught.usage?.costMicrocents ?? (caught.code === "AI_NO_ANSWER" ? most : 0); // no answer may still be billed, at its most (the jobs)
      spent += cost;
      record = { error: caught.code, costMicrocents: cost };
    }
    if (!made) {
      mkdirSync(d.out, { recursive: true });
      mkdirSync(dir); // throws if another run made it since: its answers are never written over
      made = true;
    }
    writeFileSync(join(dir, `${c.name}.json`), `${JSON.stringify({ recorded: `live ${date}`, label: LABEL, run: "WL1", call: c.name, kind: c.kind, ...record }, null, 2)}\n`, { flag: "wx" });
    d.log(`${c.name}: ${"error" in record ? String(record.error) : "ok"}`);
    return "answer" in record ? record.answer : null;
  };
  try {
    for (const c of casesOf()) {
      for (const p of planCalls(c)) await ask(p);
      const texts: (SectionBody | null)[] = Array<SectionBody | null>(sectionCount(c)).fill(c.drafting ? null : standInOf(c.input));
      for (const [i, draft] of draftCalls(c).entries()) {
        const answer = await ask(draft);
        if (answer !== null) texts[i] = keptDraft(c.input, answer as WriteAnswer);
      }
      for (const t of textCalls(c, texts, false)) await ask(t);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    d.log(`WL1 stopped: ${error.message}.`);
    return 1;
  } finally {
    d.log(`WL1 spent ${costWords(spent)}.`);
  }
}

const USAGE = "Usage: npm run eval:grants-writer:live -- --run WL1|WL2 (--plan | --budget <cents>)";
// delta review M12 (security review L7): the most one run may be given, so an extra zero typed is refused; a bigger run changes this on purpose
const MAX_BUDGET_CENTS = 5_000;

/** Plans the run, then with --plan stops; else runs WL1 only past the guard. 0 done, 1 refused or stopped, 2 bad arguments. */
export async function main(argv: string[], deps: Partial<Deps> = {}): Promise<number> {
  // the eval's fixture packets, no client: scriptRun (no ledger row); the grant strip as the writer's jobs pass it (funding)
  const call: Call = (step) => runAiStructured({ ...step, funding: true, run: scriptRun() });
  const d: Deps = { env: { GRANT_EVAL_LIVE: process.env.GRANT_EVAL_LIVE }, call, out: RECORDED, now: () => new Date(), log: (line) => console.log(line), ...deps };
  let values: { run?: string; budget?: string; plan?: boolean };
  try {
    ({ values } = parseArgs({ args: argv, options: { run: { type: "string" }, budget: { type: "string" }, plan: { type: "boolean" } }, strict: true }));
  } catch {
    d.log(USAGE);
    return 2;
  }
  const run = values.run;
  if ((run !== "WL1" && run !== "WL2") || (values.budget !== undefined && !/^\d{1,9}$/.test(values.budget))) {
    d.log(USAGE);
    return 2;
  }
  const budget = values.budget === undefined ? null : Number(values.budget);
  if (budget !== null && budget > MAX_BUDGET_CENTS) {
    d.log(`--budget is at most ${MAX_BUDGET_CENTS} cents (${costWords(MAX_BUDGET_CENTS * 1_000_000)}). A bigger run needs MAX_BUDGET_CENTS changed in scripts/grants-writer-eval-live.ts.`);
    return 2;
  }
  const plan = planWriterRun(run);
  for (const s of planSteps(run)) d.log(`${run} ${s.step}: ${s.calls} calls, at most ${costWords(s.microcents)}`);
  d.log(`${run}: ${plan.calls} calls, at most ${plan.estimateCents} cents (${costWords(plan.estimateCents * 1_000_000)})`);
  if (values.plan) return 0;
  const guard = guardLiveRun(d.env, budget, plan.estimateCents);
  if (guard !== "ok") {
    d.log(`${run} not run: ${guard}`);
    return 1;
  }
  if (run === "WL2") {
    d.log("WL2 not run here: it runs through the writer's jobs on one real approved brief after sync S3.");
    return 1;
  }
  return runWL1(budget!, d);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`The run failed: ${error instanceof Error ? error.name : "unknown"}.`);
      process.exit(1);
    },
  );
}
