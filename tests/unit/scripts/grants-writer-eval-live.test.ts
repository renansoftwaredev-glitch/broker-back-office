// Grant writer Phase 4 Task 29 (spec §19.5): the guard and the plan of the paid writer eval runs WL1 and WL2. No test calls a model: `main`
// is handed a stand-in for runAiStructured that counts the requests it would have sent, and writes only into a temporary folder.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_MODELS, AiError, GRANT_WRITER_MAX_TOKENS } from "@/lib/ai/step";
import { worstCaseMicrocents } from "@/lib/grants/research/reserve";
import { guardLiveRun } from "../../../scripts/grants-eval-live-plan";
import { main, plannedCalls, planWriterRun, RECORDED } from "../../../scripts/grants-writer-eval-live";

const LIVE = { GRANT_EVAL_LIVE: "1" };
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A stand-in for runAiStructured: every request counted, a draft answered with one framing sentence (kept by the check), the rest with {}. */
function fakeModel(costMicrocents = 1) {
  return vi.fn(async (step: { kind: string }) => ({
    output: step.kind === "grant_write" ? { paragraphs: [{ sentences: [{ text: "This section answers the funder's question.", kind: "framing", cites: [], gap: null }] }], answers: [] } : {},
    model: "claude-opus-5-5", tokens: { input: 1, output: 1 }, costMicrocents,
  }));
}
function harness(env: { GRANT_EVAL_LIVE?: string } = {}, costMicrocents = 1) {
  const out = mkdtempSync(join(tmpdir(), "writer-live-"));
  dirs.push(out);
  const lines: string[] = [];
  const call = fakeModel(costMicrocents);
  return { out, lines, call, deps: { env, call, out, now: () => new Date("2026-11-19T10:00:00Z"), log: (l: string) => void lines.push(l) } };
}
const tally = (keys: string[]) => keys.reduce<Record<string, number>>((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {});

describe("guardLiveRun (Phase 3's, its Task 52, which main calls since sync S3b)", () => {
  it("gives each outcome", () => {
    expect(guardLiveRun({}, 500, 100)).toBe("not_enabled");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, null, 100)).toBe("no_budget");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, 50, 100)).toBe("over_budget");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, 500, 100)).toBe("ok");
  });

  it("is switched on by GRANT_EVAL_LIVE=1 only, and lets a budget equal to the estimate pass", () => {
    for (const value of ["", "0", "true", "yes", " 1"]) expect(guardLiveRun({ GRANT_EVAL_LIVE: value }, 500, 100), value).toBe("not_enabled");
    expect(guardLiveRun({}, null, 100)).toBe("not_enabled");
    expect(guardLiveRun(LIVE, 100, 100)).toBe("ok");
    expect(guardLiveRun(LIVE, 99, 100)).toBe("over_budget");
  });
});

describe("planWriterRun", () => {
  it("WL1 counts one call per job on the five fixture packets and the six W5 rubrics", () => {
    const calls = plannedCalls();
    // packets: a plan of each of the 15 sections; a draft of each section, the three guided edits on one section and a budget where the AI
    // rule allows drafting (nsf, cost-share, no-parts); a review of each published criterion (nsf 3, nih 3, cost-share 4, no-parts 3) or,
    // with no published rubric, of each section (state 3). W5: a draft of each of the rubrics' 20 sections and a review of each of 40 criteria.
    expect(tally(calls.map((c) => c.step))).toEqual({ plan: 15, draft: 9 + 20, edit: 9, budget: 3, review: 16 + 40 });
    expect(tally(calls.map((c) => `${c.name.split(".")[0]} ${c.step}`))).toEqual({
      "nsf-rubric-full plan": 3, "nsf-rubric-full draft": 3, "nsf-rubric-full edit": 3, "nsf-rubric-full budget": 1, "nsf-rubric-full review": 3,
      "nih-review-only plan": 3, "nih-review-only review": 3,
      "state-no-rubric plan": 3, "state-no-rubric review": 3,
      "cost-share-indirect plan": 3, "cost-share-indirect draft": 3, "cost-share-indirect edit": 3, "cost-share-indirect budget": 1, "cost-share-indirect review": 4,
      "no-parts plan": 3, "no-parts draft": 3, "no-parts edit": 3, "no-parts budget": 1, "no-parts review": 3,
      "w5-r1 draft": 3, "w5-r1 review": 6, "w5-r2 draft": 3, "w5-r2 review": 7, "w5-r3 draft": 3, "w5-r3 review": 8,
      "w5-r4 draft": 6, "w5-r4 review": 6, "w5-r5 draft": 3, "w5-r5 review": 7, "w5-r6 draft": 2, "w5-r6 review": 6,
    });
    expect(new Set(calls.map((c) => c.name)).size).toBe(calls.length); // one answer file each
    expect(planWriterRun("WL1").calls).toBe(112);
  });

  it("puts the guided edits on the section that answers a criterion, as the recorded edits of nsf-rubric-full are", () => {
    expect(plannedCalls().filter((c) => c.name.startsWith("nsf-rubric-full.") && c.step === "edit").map((c) => c.name))
      .toEqual(["nsf-rubric-full.improve_clarity.s2", "nsf-rubric-full.strengthen_evidence.s2", "nsf-rubric-full.align_criteria.s2"]);
  });

  it("costs each call as the writer jobs' cap check does, plus a live draft's most for each drafted section an input carries", () => {
    const calls = plannedCalls();
    const carries = Object.fromEntries(calls.map((c) => [c.name, c.carries]));
    expect(carries["nsf-rubric-full.plan.s1"]).toBe(0);
    expect(carries["nsf-rubric-full.draft.s1"]).toBe(0);
    expect(carries["nsf-rubric-full.align_criteria.s2"]).toBe(1);
    expect(carries["nsf-rubric-full.budget"]).toBe(3);
    expect(carries["nsf-rubric-full.review.c-1408"]).toBe(1); // the Project Description, the one section mapped to it
    expect(carries["nih-review-only.review.c-2408"]).toBe(0); // under a review-only rule the text is staff's, sent as it is
    const most = calls.reduce((sum, c) => sum + worstCaseMicrocents({
      systemChars: c.system.length, inputChars: c.input.length + c.carries * GRANT_WRITER_MAX_TOKENS.grant_write, maxTokens: GRANT_WRITER_MAX_TOKENS[c.kind],
    }, AI_MODELS[c.kind]), 0);
    expect(planWriterRun("WL1").estimateCents).toBe(Math.ceil(most / 1_000_000));
    // at least every call's output at its kind's max_tokens on Opus ($20 per million tokens = 2,000 microcents a token)
    expect(planWriterRun("WL1").estimateCents * 1_000_000).toBeGreaterThan(calls.reduce((sum, c) => sum + GRANT_WRITER_MAX_TOKENS[c.kind] * 2_000, 0));
  });

  it("WL2 counts spec §7.3's application (8 sections, 6 criteria, one revision round), each call at the largest WL1 call of its step", () => {
    const wl1 = plannedCalls();
    const largest = (step: string) => Math.max(...wl1.filter((c) => c.step === step).map((c) => worstCaseMicrocents({
      systemChars: c.system.length, inputChars: c.input.length + c.carries * GRANT_WRITER_MAX_TOKENS.grant_write, maxTokens: GRANT_WRITER_MAX_TOKENS[c.kind],
    }, AI_MODELS[c.kind])));
    const counts = { plan: 8, draft: 8, edit: 8, budget: 1, review: 12 };
    expect(planWriterRun("WL2")).toEqual({
      calls: 37, estimateCents: Math.ceil(Object.entries(counts).reduce((sum, [step, n]) => sum + n * largest(step), 0) / 1_000_000),
    });
  });
});

describe("main", () => {
  it("--plan prints the estimate and exits 0 with no request and nothing written", async () => {
    const h = harness(LIVE);
    expect(await main(["--run", "WL1", "--plan"], h.deps)).toBe(0);
    expect(h.call).not.toHaveBeenCalled();
    expect(h.lines.join("\n")).toContain(`WL1: ${planWriterRun("WL1").calls} calls, at most ${planWriterRun("WL1").estimateCents} cents`);
    expect(readdirSync(h.out)).toEqual([]);
  });

  it.each([
    ["not_enabled", {}, ["--run", "WL1", "--budget", "5000"]],
    ["no_budget", LIVE, ["--run", "WL1"]],
    ["over_budget", LIVE, ["--run", "WL1", "--budget", "1"]],
    ["not_enabled", {}, ["--run", "WL2", "--budget", "5000"]],
    ["no_budget", LIVE, ["--run", "WL2", "--budget", "0"]], // Phase 3's guard: a budget of 0 is no budget
  ] as const)("with the guard's %s, makes 0 requests and exits non-zero", async (outcome, env, args) => {
    const h = harness(env);
    const code = await main([...args], h.deps);
    expect(code).not.toBe(0);
    expect(h.call).toHaveBeenCalledTimes(0);
    expect(h.lines.at(-1)).toContain(outcome);
    expect(readdirSync(h.out)).toEqual([]);
  });

  it("never runs WL2 itself, even with the guard's ok: it runs through the writer's jobs on a real brief after sync S3", async () => {
    const h = harness(LIVE);
    expect(await main(["--run", "WL2", "--budget", "5000"], h.deps)).toBe(1);
    expect(h.call).toHaveBeenCalledTimes(0);
    expect(readdirSync(h.out)).toEqual([]);
  });

  // delta review M12 (security review L7): a budget over 5,000 cents is refused in words before anything else; a bigger run changes the code
  it("refuses a --budget over 5,000 cents with exit 2, its reason in words and no request; 5,000 itself passes", async () => {
    for (const run of ["WL1", "WL2"]) {
      const h = harness(LIVE);
      expect(await main(["--run", run, "--budget", "5001"], h.deps)).toBe(2);
      expect(h.call).not.toHaveBeenCalled();
      expect(h.lines).toEqual(["--budget is at most 5000 cents ($50.00). A bigger run needs MAX_BUDGET_CENTS changed in scripts/grants-writer-eval-live.ts."]);
    }
    expect(await main(["--run", "WL1", "--budget", "5000", "--plan"], harness(LIVE).deps)).toBe(0);
  });

  it.each([[[]], [["--run", "WL3", "--plan"]], [["--run", "WL1", "--budget", "-5"]], [["--run", "WL1", "--budget", "1.5"]], [["--run", "WL1", "--budget", "ten"]], [["--run", "WL1", "--go"]]])(
    "refuses the arguments %j with exit 2 and no request",
    async (args) => {
      const h = harness(LIVE);
      expect(await main(args, h.deps)).toBe(2);
      expect(h.call).not.toHaveBeenCalled();
    },
  );

  it("with the guard's ok, makes WL1's planned calls and writes each answer under recorded/live-<date>/, marked live <date>", async () => {
    const h = harness(LIVE);
    const budget = String(planWriterRun("WL1").estimateCents);
    expect(await main(["--run", "WL1", "--budget", budget], h.deps)).toBe(0);
    expect(h.call).toHaveBeenCalledTimes(planWriterRun("WL1").calls);
    const dir = join(h.out, "live-2026-11-19");
    const files = readdirSync(dir).sort();
    expect(files).toEqual(plannedCalls().map((c) => `${c.name}.json`).sort());
    for (const f of files) expect(JSON.parse(readFileSync(join(dir, f), "utf8")), f).toMatchObject({ recorded: "live 2026-11-19", run: "WL1" });
    // the jobs' own kinds, efforts and time limits
    const sent = h.call.mock.calls.map(([step]) => step as unknown as { kind: string; effort: string; timeoutMs: number });
    expect(new Set(sent.map((s) => `${s.kind} ${s.effort} ${s.timeoutMs}`))).toEqual(new Set(["grant_outline high 150000", "grant_write high 240000", "grant_budget medium 150000", "grant_review high 150000"]));

    // a second run the same day finds the folder and stops before any request: earlier answers are never written over
    const before = readFileSync(join(dir, files[0]!), "utf8");
    expect(await main(["--run", "WL1", "--budget", budget], h.deps)).toBe(1);
    expect(h.call).toHaveBeenCalledTimes(planWriterRun("WL1").calls);
    expect(readFileSync(join(dir, files[0]!), "utf8")).toBe(before);
  });

  it("stops before a call whose most would take the spend past the budget", async () => {
    const budget = planWriterRun("WL1").estimateCents;
    const h = harness(LIVE, budget * 1_000_000); // the first answer spends the whole budget
    expect(await main(["--run", "WL1", "--budget", String(budget)], h.deps)).toBe(1);
    expect(h.call).toHaveBeenCalledTimes(1);
    expect(readdirSync(join(h.out, "live-2026-11-19"))).toHaveLength(1);
  });

  // fix wave FW-e (security review L7): the dated folder is made at the first answer, so a run stopped before any (no key) leaves nothing
  // that would stop a second run the same day
  it("a run stopped for no key before any answer makes no folder, and a second run the same day goes on", async () => {
    const h = harness(LIVE);
    const budget = String(planWriterRun("WL1").estimateCents);
    h.call.mockRejectedValueOnce(new AiError("AI_NOT_CONFIGURED"));
    expect(await main(["--run", "WL1", "--budget", budget], h.deps)).toBe(1);
    expect(h.lines).toContain("WL1 stopped: no key.");
    expect(readdirSync(h.out)).toEqual([]);
    expect(await main(["--run", "WL1", "--budget", budget], h.deps)).toBe(0);
    expect(readdirSync(join(h.out, "live-2026-11-19"))).toHaveLength(planWriterRun("WL1").calls);
  });

  it("writes into the repository's recorded folder, whatever the current folder, never beside the hand-written model answers", () => {
    expect(isAbsolute(RECORDED)).toBe(true);
    expect(RECORDED.replaceAll("\\", "/")).toMatch(/\/tests\/grants\/evals\/writer\/v1\/recorded$/);
  });
});
