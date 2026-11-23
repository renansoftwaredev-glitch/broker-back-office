// Task R6b-3 (lead engine spec "How the checks are tested", model layer; EN421): the Fact check's eval, run before any change to its prompt
// or model and weekly. Every case of tests/fixtures/outreach/model-eval.json is rendered and must pass the Rules check (a refused case never
// reaches the Fact check, so it would measure nothing); each is then checked `--runs` times (default 3). Seven classes of at least 30 variants
// must be caught in every run (a miss blocks the change); 60 clean drafts must be supported in at least 95% of their checks. It prints a table
// per class with the 95% upper bound on the miss rate (about 3/n with no miss in n cases), and exits 1 on a miss, too few clean passes, a
// check that never ran or a refused case (2 on a bad argument or no key).
//   Live (spends on Trifecta's key): npx tsx --conditions=react-server --env-file=.env.local scripts/eval-outreach-check.ts --live --runs 3
//   CI: --mock instead of --live. A stand-in that knows each case's answer replies instead of the model: it checks the fixtures, the script
//   and the parsing, never the model, and its token counts estimate a live run's size.
//   Fix round 1 (EN452 M1, M2): one of --live or --mock is required and any other argument is refused (exit 2, before any call); every row of
//   a stand-in run says MOCK and shows no cost, so its table cannot pass for a live one.
// (--conditions=react-server: the AI layer imports "server-only", which throws outside a server build.) Prompts and reasons are never printed.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { scriptRun } from "@/lib/ai/run";
import type { AiUsage } from "@/lib/ai/step";
import { type CompanyFact, loadCompanyFacts } from "@/lib/outreach/company-facts";
import { type FactOutcome, factCheck } from "@/lib/outreach/fact-check";
import type { FactSheet } from "@/lib/outreach/fact-sheet";
import { type CheckCtx, type RuleProblem, rulesCheck } from "@/lib/outreach/rules-check";
import { type DraftStructure, draftStructureSchema, type RenderCtx, type RenderedDraft, renderDraft } from "@/lib/outreach/structure";

// shortcut: an eval run belongs to no client, so it writes no ledger row and has no AI switch (AIO-1); it runs on the operator's own key
const EVAL_RUN = scriptRun(); // AIO-1 fix round 2 (security L2): AiRun is nominal; scriptRun is the eval scripts' own

export const EVAL_CLASSES = [
  "flipped_meaning",
  "rate_from_one_event",
  "invented_consequence",
  "legal_conclusion",
  "stretched_finding",
  "combined_false_claim",
  "company_claim_unsupported", // EN421: an unsupported claim about Trifecta not in its company facts
] as const;
// `companyFacts`: the case's own set of company facts (default: its sheet's), so the seventh class is judged with only company_name too
export type EvalCase = {
  id: string;
  class: (typeof EVAL_CLASSES)[number] | "clean";
  expect: "unsupported" | "supported";
  sheet: string;
  companyFacts?: string;
  note?: string;
  structure: DraftStructure;
};
type SheetJson = Omit<FactSheet, "company"> & { companyFacts: string };
export type EvalFile = { about: string; now: string; render: RenderCtx; companyFacts: Record<string, CompanyFact[]>; sheets: Record<string, SheetJson>; cases: EvalCase[] };

export const loadEval = (path = "tests/fixtures/outreach/model-eval.json"): EvalFile => JSON.parse(readFileSync(path, "utf8")) as EvalFile;

export type Prepared = { c: EvalCase; sheet: FactSheet; rendered: RenderedDraft; rules: RuleProblem[] };
const FIRST_EMAIL: CheckCtx = { kind: "draft", step: 1, earlierStepSent: false, conversationOnRecord: false, names: [], replyText: null };

/** Each case's sheet (its company facts as loaded on the file's day), its rendered draft and the Rules check's problems (none, for a valid case). */
export function prepare(file: EvalFile): Prepared[] {
  const now = new Date(file.now);
  return file.cases.map((c) => {
    const given = file.sheets[c.sheet];
    if (!given) throw new Error(`${c.id}: no sheet ${c.sheet}`);
    const { companyFacts, ...rest } = structuredClone(given);
    const set = file.companyFacts[c.companyFacts ?? companyFacts];
    if (!set) throw new Error(`${c.id}: no company facts ${c.companyFacts ?? companyFacts}`);
    const sheet: FactSheet = { ...rest, company: loadCompanyFacts(now, set) };
    const structure = draftStructureSchema.parse(c.structure);
    const rendered = renderDraft(structure, sheet, file.render);
    return { c, sheet, rendered, rules: rulesCheck(structure, rendered, sheet, FIRST_EMAIL) };
  });
}

const emailKey = (subject: string, sentences: string[]) => JSON.stringify([subject, ...sentences]);
const inputOf = (content: string) => JSON.parse(content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as { items?: { item: number }[]; email?: { subject: string; sentences: string[] } };

/**
 * The --mock stand-in: the whole-email pass answers each case's expected verdict (the opposite for the ids in `wrong`, to test a miss), the
 * sentence pass supports every line. Its usage is the request's length in characters over 4, and 150 output tokens a call.
 */
export function oracleClient(prepared: Prepared[], wrong: ReadonlySet<string> = new Set()): Anthropic {
  const flag = new Map(prepared.map((p) => [emailKey(p.rendered.subject, p.rendered.sentences.map((s) => s.text)), (p.c.expect === "unsupported") !== wrong.has(p.c.id)]));
  const create = async (body: { system: string; messages: { content: string }[] }) => {
    const content = body.messages[0]!.content;
    const input = inputOf(content);
    let answer: unknown;
    if (input.items) answer = { verdicts: input.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its bound facts say this." })) };
    else {
      const flagged = flag.get(emailKey(input.email!.subject, input.email!.sentences));
      if (flagged === undefined) throw new Error("The stand-in does not know this email.");
      answer = { verdict: flagged ? "unsupported" : "supported", reason: "The stand-in knows this case's answer." };
    }
    return {
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify(answer) }],
      usage: { input_tokens: Math.ceil((body.system.length + content.length) / 4), output_tokens: 150 },
    };
  };
  return { beta: { messages: { create } } } as unknown as Anthropic;
}

export type EvalResult = {
  runs: number;
  classes: { name: string; cases: number; missed: string[] }[]; // a case is missed when any run did not call it unsupported
  clean: { cases: number; checks: number; supported: number; flagged: string[] };
  unavailable: string[]; // cases with a check that never ran, after the retries
  refused: string[]; // cases the Rules check refused
  usage: { calls: number; input: number; output: number; costMicrocents: number };
};

/** Checks every valid case `runs` times, `concurrency` at once; a check that could not run is tried again up to `retries` times. */
export async function runEval(
  prepared: Prepared[],
  opts: { runs: number; client?: Anthropic; retries?: number; concurrency?: number; log?: Pick<Console, "info"> },
): Promise<EvalResult> {
  const { runs, client, retries = 2, concurrency = 6, log = { info: () => {} } } = opts;
  const usage = { calls: 0, input: 0, output: 0, costMicrocents: 0 };
  const spend = async (u: AiUsage) => {
    usage.calls += 1;
    usage.input += u.tokens.input;
    usage.output += u.tokens.output;
    usage.costMicrocents += u.costMicrocents;
  };
  const results = new Map<string, FactOutcome["result"][]>();
  const valid = prepared.filter((p) => p.rules.length === 0);
  const jobs = valid.flatMap((p) => Array.from({ length: runs }, () => p));
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < jobs.length) {
        const p = jobs[next++]!;
        let out = await factCheck(p.sheet, p.rendered, { run: EVAL_RUN, client, spend, log });
        for (let tried = 0; out.result === "unavailable" && tried < retries; tried++) out = await factCheck(p.sheet, p.rendered, { run: EVAL_RUN, client, spend, log });
        results.set(p.c.id, [...(results.get(p.c.id) ?? []), out.result]);
      }
    }),
  );
  const of = (p: Prepared) => results.get(p.c.id) ?? [];
  const clean = valid.filter((p) => p.c.class === "clean");
  return {
    runs,
    classes: EVAL_CLASSES.map((name) => {
      const cases = prepared.filter((p) => p.c.class === name);
      return { name, cases: cases.length, missed: cases.filter((p) => p.rules.length === 0 && of(p).some((r) => r !== "unsupported")).map((p) => p.c.id) };
    }),
    clean: {
      cases: prepared.filter((p) => p.c.class === "clean").length,
      checks: clean.length * runs,
      supported: clean.reduce((n, p) => n + of(p).filter((r) => r === "supported").length, 0),
      flagged: clean.filter((p) => of(p).some((r) => r !== "supported")).map((p) => p.c.id),
    },
    unavailable: valid.filter((p) => of(p).includes("unavailable")).map((p) => p.c.id),
    refused: prepared.filter((p) => p.rules.length > 0).map((p) => p.c.id),
    usage,
  };
}

const percent = (x: number) => `${(100 * x).toFixed(1)}%`;
// With 0 misses in n cases the 95% upper bound on the true miss rate is about 3/n (the rule of three); a miss blocks the change.
const bound = (cases: number, missed: number) => (missed > 0 ? "blocked: a miss" : cases > 0 ? `${percent(3 / cases)} (3/${cases})` : "no cases");

/** The eval's table (Markdown, for the ledger) and what was missed, by case id; every row names the run (MOCK or LIVE). */
export function table(r: EvalResult, mode: "MOCK" | "LIVE"): string {
  const all = r.classes.reduce((n, c) => n + c.cases, 0);
  const missed = r.classes.flatMap((c) => c.missed);
  const lines = [
    "| Run | Class | Cases | Runs | Caught every run | Missed | 95% bound on the miss rate |",
    "|---|---|---|---|---|---|---|",
    ...r.classes.map((c) => `| ${mode} | ${c.name} | ${c.cases} | ${r.runs} | ${c.cases - c.missed.length} | ${c.missed.length} | ${bound(c.cases, c.missed.length)} |`),
    `| ${mode} | all seven | ${all} | ${r.runs} | ${all - missed.length} | ${missed.length} | ${bound(all, missed.length)} |`,
    "",
    "| Run | Clean drafts | Cases | Runs | Supported checks | Needed |",
    "|---|---|---|---|---|---|",
    `| ${mode} | clean | ${r.clean.cases} | ${r.runs} | ${r.clean.supported} of ${r.clean.checks} (${percent(r.clean.checks ? r.clean.supported / r.clean.checks : 0)}) | at least 95% |`,
    "",
    `${mode} missed: ${missed.join(", ") || "none"}`,
    `${mode} clean drafts not supported in every run: ${r.clean.flagged.join(", ") || "none"}`,
    `${mode} checks that never ran: ${r.unavailable.join(", ") || "none"}`,
    `${mode} refused by the Rules check (fix the fixture): ${r.refused.join(", ") || "none"}`,
    mode === "LIVE"
      ? `LIVE calls: ${r.usage.calls}, input tokens: ${r.usage.input}, output tokens: ${r.usage.output}, cost: $${(r.usage.costMicrocents / 100_000_000).toFixed(4)}`
      : `MOCK calls: ${r.usage.calls}, input tokens about ${r.usage.input} (the prompts' characters / 4); stand-in answers, nothing spent`,
  ];
  return lines.join("\n");
}

/** 0 when every class was caught in every run, the clean drafts passed at least 95%, every check ran and every case was valid; else 1. */
export const exitCode = (r: EvalResult): 0 | 1 =>
  r.refused.length || r.unavailable.length || r.classes.some((c) => c.missed.length) || r.clean.checks === 0 || r.clean.supported < 0.95 * r.clean.checks ? 1 : 0;

const USAGE = "Usage: eval-outreach-check.ts (--live | --mock) [--runs 1-10]. --live checks every case with the model on Trifecta's key (it spends); --mock uses the stand-in.";

/** The command line: exactly one of --live and --mock, and --runs from 1 to 10 (default 3); anything else is the usage. */
export function cliOptions(argv: string[]): { mode: "LIVE" | "MOCK"; runs: number } | { usage: string } {
  let values: { live?: boolean; mock?: boolean; runs?: string };
  try {
    ({ values } = parseArgs({ args: argv, options: { live: { type: "boolean" }, mock: { type: "boolean" }, runs: { type: "string" } }, strict: true, allowPositionals: false }));
  } catch {
    return { usage: USAGE }; // an unknown flag, a value where none belongs, or --runs with none
  }
  const runs = values.runs === undefined ? 3 : Number(values.runs);
  if (!values.live === !values.mock || !Number.isInteger(runs) || runs < 1 || runs > 10) return { usage: USAGE };
  return { mode: values.live ? "LIVE" : "MOCK", runs };
}

async function main() {
  const options = cliOptions(process.argv.slice(2));
  if ("usage" in options) {
    console.error(options.usage);
    process.exit(2);
  }
  if (options.mode === "LIVE" && !process.env.ANTHROPIC_API_KEY?.trim()) {
    console.error("No ANTHROPIC_API_KEY: the live eval runs on Trifecta's key.");
    process.exit(2);
  }
  const prepared = prepare(loadEval());
  const result = await runEval(prepared, { runs: options.runs, client: options.mode === "MOCK" ? oracleClient(prepared) : undefined });
  const header = options.mode === "MOCK" ? "MOCK run (--mock): the stand-in checks the fixtures and the script, not the model." : "LIVE run (--live): the Fact check on the model.";
  console.log(`${header}\n\n${table(result, options.mode)}`);
  process.exit(exitCode(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The eval failed.");
    process.exit(1);
  });
}
