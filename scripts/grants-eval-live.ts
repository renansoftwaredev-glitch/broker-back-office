// Usage: npx tsx --require ./scripts/server-only-preload.cjs --env-file=<your key file> scripts/grants-eval-live.ts --run L1 --budget <cents> [--resume]
//        npm run eval:grants:live -- --run L1 --plan   (same as: npx tsx --require ./scripts/server-only-preload.cjs scripts/grants-eval-live.ts --run L1 --plan)
// Phase 3 Task 52 (spec §17.5): the paid live eval runs, Task 54's to start and only after the owner's yes. This script:
//  * does nothing until GRANT_EVAL_LIVE=1 is set, --budget <cents> is given and the run's worst-case estimate fits it (guardLiveRun); any other
//    result prints why and exits 2 with no request made;
//  * never loads .env.local or any env file itself (the operator passes --env-file); with no ANTHROPIC_API_KEY it stops before any request;
//  * stops before a call whose worst case would pass the budget, counting what the earlier calls really cost;
//  * writes each answer under tests/grants/evals/v1/recorded/live-<UTC date>/<step>/<key>.json, marked "live <date>", and refuses to write over
//    an existing file, so a hand-written fixture is never replaced;
//  * refuses to start when any planned answer file exists, unless --resume is given. With --resume a call whose file exists is not asked again:
//    its recorded output is the answer later steps use, and its costMicrocents go into a separate "reused" total, never the budget. The budget
//    and the worst-case guard cover the new calls only. A file is still never written over.
//  * FR-6: --only <names> (sets e1, e3, e4, e10, documents or section keys, comma-separated) runs extract and support on those sections, infer
//    on each document whose sections are all named, and no brief; --tag <name> writes to live-<UTC date>-<name>/, marked "live <date>, rerun
//    <name>", so a rerun never touches the run it repeats. --no-infer asks no infer call.
// Only L1 can run for now; L2 to L5 print their estimate with --plan. Exit: 0 done, 1 a call or write failed, 2 refused or bad argument.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod";
import { scriptRun } from "@/lib/ai/run";
import { AI_MODELS, AiError, GRANT_RESEARCH_MAX_TOKENS, GRANT_RESEARCH_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import { briefAnswerSchema, extractAnswerSchema, inferAnswerSchema, supportAnswerSchema } from "@/lib/grants/research/claims";
import { checkCall, codeClaims } from "@/lib/grants/research/brief";
import { briefInput, EFFORT as BRIEF_EFFORT, SYSTEM as BRIEF_SYSTEM } from "@/lib/grants/research/prompts/brief";
import { EFFORT as EXTRACT_EFFORT, extractInput, SYSTEM as EXTRACT_SYSTEM } from "@/lib/grants/research/prompts/extract";
import { EFFORT as INFER_EFFORT, SYSTEM as INFER_SYSTEM } from "@/lib/grants/research/prompts/infer";
import { EFFORT as SUPPORT_EFFORT, SYSTEM as SUPPORT_SYSTEM } from "@/lib/grants/research/prompts/support";
import { worstCaseMicrocents } from "@/lib/grants/research/reserve";
import {
  briefInputsOf, type CallKind, type EvalSection, type EvalSets, guardLiveRun, inferDocs, inferOf, type Item, LIVE_RUNS, type LiveRun, loadSets, onlySections,
  plannedCalls, planLiveRun, sectionsOf, supportOf, wholeDocSections,
} from "./grants-eval-live-plan";

// Phase 4 imports the guard from grants-eval-live-plan.ts; these re-exports keep the brief's names on this script too.
export { guardLiveRun, planLiveRun } from "./grants-eval-live-plan";

export type LiveAnswer = { output: unknown; model: string; tokens: { input: number; output: number }; costMicrocents: number };
type Effort = "low" | "medium" | "high";
export type LiveRequest = (call: { kind: CallKind; system: string; input: string; effort: Effort }) => Promise<LiveAnswer>;
export type Deps = { request: LiveRequest; sets: () => EvalSets; now: () => Date; write: (path: string, text: string) => void; exists: (path: string) => boolean; read: (path: string) => string; out: (line: string) => void };

const SCHEMAS: Record<CallKind, z.ZodType<unknown>> = {
  grant_extract: extractAnswerSchema, grant_support: supportAnswerSchema, grant_infer: inferAnswerSchema, grant_brief: briefAnswerSchema,
};
/** The real request: runAiStructured on the step's model, which reads ANTHROPIC_API_KEY from the environment. */
const liveRequest: LiveRequest = async ({ kind, system, input, effort }) =>
  // the eval sets' fixtures, no client: scriptRun (no ledger row). FR-5 (merge review M-5): a brief passes the funding strip as production's
  // build_brief does (grantSafe, ruling FR-aw); the research kinds read official text with none, as extract_section and infer_profile do
  runAiStructured({ kind, system, input, schema: SCHEMAS[kind], effort, timeoutMs: GRANT_RESEARCH_TIMEOUT_MS[kind], funding: kind === "grant_brief", run: scriptRun() });

/** Writes a new file, creating its folders, and refuses when the file exists (flag "wx"), so a recorded fixture is never overwritten. */
export function writeNew(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, text, { flag: "wx" });
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Refusing to overwrite ${path}.`);
    throw caught;
  }
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const safe = (key: string) => key.replace(/[^\w.-]/g, "_");

const BAD_BUDGET = "--budget must be a whole number of cents, for example --budget 1200";
type Args = { run: LiveRun | null; budget: number | null; plan: boolean; resume: boolean; only: string[] | null; tag: string | null; infer: boolean; bad: string | null };
function parseArgs(argv: string[]): Args {
  const args: Args = { run: null, budget: null, plan: false, resume: false, only: null, tag: null, infer: true, bad: null };
  const bad = (text: string): Args => ({ ...args, bad: text });
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan") args.plan = true;
    else if (a === "--resume") args.resume = true;
    else if (a === "--no-infer") args.infer = false; // FR-6 round 3: extract and support alone
    else if (a === "--run") {
      const v = argv[++i];
      if (!LIVE_RUNS.includes(v as LiveRun)) return bad(`--run takes one of ${LIVE_RUNS.join(", ")}.`);
      args.run = v as LiveRun;
    } else if (a === "--budget") {
      const v = argv[++i] ?? "";
      if (!/^\d+$/.test(v)) return bad(BAD_BUDGET);
      args.budget = Number(v);
    } else if (a === "--only") {
      // FR-6: set names (e1, e3, e4, e10) or section keys, comma-separated; onlySections refuses one that selects nothing
      args.only = (argv[++i] ?? "").split(",").filter(Boolean);
      if (args.only.length === 0) return bad("--only takes set names or section keys, comma-separated.");
    } else if (a === "--tag") {
      // the folder name's last part, so never a path
      args.tag = argv[++i] ?? "";
      if (!/^[a-z0-9-]+$/i.test(args.tag)) return bad("--tag takes letters, digits and dashes, for example --tag fr6.");
    } else return bad(`Unknown argument ${a}.`);
  }
  return args.run ? args : bad("--run is required.");
}

const GUARD_TEXT = {
  not_enabled: "Refused: GRANT_EVAL_LIVE is not 1. A paid run needs it set, a budget and the owner's yes.",
  no_budget: "Refused: give --budget <cents>.",
  over_budget: "Refused: the worst-case estimate is more than the budget.",
} as const;

/** Runs the script. Returns the exit code; makes no request unless the guard says ok and a key is set. */
export async function main(argv: string[], env: Record<string, string | undefined>, deps: Partial<Deps> = {}): Promise<number> {
  const d: Deps = { request: liveRequest, sets: loadSets, now: () => new Date(), write: writeNew, exists: existsSync, read: (path) => readFileSync(path, "utf8"), out: console.log, ...deps };
  const args = parseArgs(argv);
  if (args.bad || !args.run) {
    d.out(args.bad ?? "--run is required.");
    return 2;
  }
  const sets = d.sets();
  const only = args.only ?? undefined;
  let sections: EvalSection[];
  try {
    sections = only ? onlySections(sectionsOf(sets), sets, only) : sectionsOf(sets);
  } catch (caught) {
    d.out(caught instanceof Error ? caught.message : String(caught));
    return 2;
  }
  const { calls, estimateCents } = planLiveRun(args.run, sets, only, args.infer);
  if (args.plan) {
    const byKind: Record<string, number> = {};
    for (const c of plannedCalls(args.run, sets, only, args.infer)) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    d.out(`${args.run}: ${calls} calls`);
    for (const [kind, n] of Object.entries(byKind)) d.out(`  ${kind}: ${n}`);
    d.out(`Worst-case estimate: ${dollars(estimateCents)} (${estimateCents} cents). No request was made.`);
    return 0;
  }
  const date = d.now().toISOString().slice(0, 10);
  // FR-6: a tagged rerun gets its own folder and mark, so the run it repeats is never written over
  const dir = `tests/grants/evals/v1/recorded/live-${date}${args.tag ? `-${args.tag}` : ""}`;
  const mark = `live ${date}${args.tag ? `, rerun ${args.tag}` : ""}`;
  const pathOf = (kind: string, key: string) => `${dir}/${kind}/${safe(key)}.json`;
  const planned = plannedCalls(args.run, sets, only, args.infer);
  // with --resume the guard prices only the planned calls whose file is missing: the recorded ones are not asked again
  const newMicro = planned.filter((c) => !d.exists(pathOf(c.kind, c.key))).reduce((sum, c) => sum + worstCaseMicrocents(c.size, AI_MODELS[c.kind]), 0);
  const guard = guardLiveRun(env, args.budget, args.resume ? Math.ceil(newMicro / 1_000_000) : estimateCents);
  if (guard !== "ok") {
    d.out(`${GUARD_TEXT[guard]} Estimate: ${dollars(estimateCents)}.`);
    return 2;
  }
  if (args.run !== "L1") {
    d.out(`Only L1 can run for now; ${args.run} has an estimate (--plan) and no runner yet.`);
    return 2;
  }
  if (!env.ANTHROPIC_API_KEY?.trim()) {
    d.out("Refused: ANTHROPIC_API_KEY is not set. Pass an env file with --env-file; this script never reads .env.local.");
    return 2;
  }
  // refuse before paying: a call's answer is written after it is paid for, so an existing file would lose it (the "wx" create is the second line)
  const taken = args.resume ? undefined : planned.map((c) => pathOf(c.kind, c.key)).find((path) => d.exists(path));
  if (taken) {
    d.out(`Refused: ${taken} already exists. Move or remove ${dir} first.`);
    return 2;
  }
  const budgetMicro = (args.budget as number) * 1_000_000;
  let spent = 0;
  let reused = 0; // microcents of answers read back from recorded files (--resume), never in `spent`
  let reusedCalls = 0;
  const ask = async (kind: CallKind, key: string, system: string, input: string, effort: Effort) => {
    const file = pathOf(kind, key);
    if (args.resume && d.exists(file)) {
      const recorded = JSON.parse(d.read(file)) as { output: unknown; costMicrocents: number };
      if (!recorded || typeof recorded !== "object" || !("output" in recorded) || !Number.isFinite(recorded.costMicrocents) || recorded.costMicrocents < 0) throw new Error(`Stopped at ${file}: it has no output or no cost to reuse.`);
      reused += recorded.costMicrocents;
      reusedCalls++;
      return recorded.output;
    }
    const worst = worstCaseMicrocents({ systemChars: system.length, inputChars: input.length, maxTokens: GRANT_RESEARCH_MAX_TOKENS[kind] }, AI_MODELS[kind]);
    if (!Number.isFinite(worst) || !(spent + worst <= budgetMicro)) throw new Error(`Stopped before ${kind} ${key}: its worst case would pass the budget (spent ${dollars(Math.ceil(spent / 1_000_000))}).`);
    let answer: LiveAnswer;
    try {
      answer = await d.request({ kind, system, input, effort });
    } catch (caught) {
      // FR-6 round 2: a failed call can be billed (AI_BAD_OUTPUT on a cut-off answer), so it counts, and the stop line says what was spent
      const billed = caught instanceof AiError && Number.isFinite(caught.usage?.costMicrocents) ? caught.usage!.costMicrocents : 0;
      spent += billed;
      throw new Error(`Stopped at ${kind} ${key}: ${caught instanceof Error ? caught.message : String(caught)}, billed ${dollars(Math.ceil(billed / 1_000_000))}. Spent ${dollars(Math.ceil(spent / 1_000_000))} in all.`);
    }
    if (!Number.isFinite(answer.costMicrocents) || answer.costMicrocents < 0) throw new Error(`Stopped after ${kind} ${key}: its cost is not a number (answer: ${JSON.stringify(answer.output)}).`);
    spent += answer.costMicrocents;
    d.write(file, `${JSON.stringify({ recorded: mark, kind, key, model: answer.model, tokens: answer.tokens, costMicrocents: answer.costMicrocents, input, output: answer.output }, null, 2)}\n`);
    return answer.output;
  };
  try {
    const items = new Map<string, Item[]>();
    for (const s of sections) {
      const out = (await ask("grant_extract", s.key, EXTRACT_SYSTEM, extractInput({ heading: s.heading, section_kind: s.kind as never, text: s.text }, s.doc), EXTRACT_EFFORT)) as { items: Item[] };
      items.set(s.key, out.items);
      const support = supportOf(s.text, out.items);
      if (support) await ask("grant_support", s.key, SUPPORT_SYSTEM, support, SUPPORT_EFFORT);
    }
    // --only: infer on each document whose sections are all named, and no brief (plannedCalls plans the same)
    for (const doc of args.infer ? inferDocs(only ? wholeDocSections(sections, sectionsOf(sets)) : sections, sets, (s) => items.get(s.key) ?? []) : []) await ask("grant_infer", doc.key, INFER_SYSTEM, inferOf(doc.items, doc.patterns), INFER_EFFORT);
    for (const { key, inputs } of only ? [] : briefInputsOf(sets)) {
      const codes = codeClaims(inputs);
      const kept: ReturnType<typeof codeClaims> = [];
      for (const call of [0, 1, 2, 3] as const) {
        const answer = (await ask("grant_brief", `${key}/${call}`, BRIEF_SYSTEM, briefInput(call, inputs, [...codes, ...kept]), BRIEF_EFFORT)) as z.infer<typeof briefAnswerSchema>;
        kept.push(...checkCall(call, answer, inputs, [...codes, ...kept]).kept);
      }
    }
  } catch (caught) {
    d.out(`${caught instanceof Error ? caught.message : String(caught)} Recorded so far is in ${dir}.`);
    return 1;
  }
  d.out(`Done. Spent ${dollars(Math.ceil(spent / 1_000_000))} of ${dollars(args.budget as number)}. Recorded in ${dir}.${args.resume ? ` Reused ${reusedCalls} recorded answers (${dollars(Math.ceil(reused / 1_000_000))}, not billed again).` : ""}`);
  return 0;
}

if (/grants-eval-live\.ts$/.test((process.argv[1] ?? "").replace(/\\/g, "/"))) {
  main(process.argv.slice(2), process.env).then((code) => process.exit(code));
}
