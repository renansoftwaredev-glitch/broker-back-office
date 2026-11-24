// Phase 3 Task 52 (spec §17.4, §17.5): the budget guard, the estimate, the live-run script's refusals and the baseline hash. No test makes a model
// or network call: the request function is a mock, and GRANT_EVAL_LIVE is never read from the real environment.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/ai/step";
import { goldHash } from "../../grants/evals/baseline";
import { guardLiveRun, type LiveAnswer, main, planLiveRun, writeNew } from "../../../scripts/grants-eval-live";
import { loadSets, plannedCalls } from "../../../scripts/grants-eval-live-plan";

const sets = loadSets();
const V1 = "tests/grants/evals/v1";

describe("guardLiveRun", () => {
  it("refuses until the switch, a budget and a big enough budget are all there", () => {
    expect(guardLiveRun({}, 500, 100)).toBe("not_enabled");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "0" }, 500, 100)).toBe("not_enabled");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, null, 100)).toBe("no_budget");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, 50, 100)).toBe("over_budget");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, 500, 100)).toBe("ok");
    expect(guardLiveRun({ GRANT_EVAL_LIVE: "1" }, 100, 100)).toBe("ok");
  });
  it("fails closed on a budget or an estimate that is NaN, Infinity or negative", () => {
    const on = { GRANT_EVAL_LIVE: "1" };
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(guardLiveRun(on, bad, 100)).toBe("no_budget");
      expect(guardLiveRun(on, 500, bad)).toBe("over_budget");
    }
  });
});

describe("planLiveRun", () => {
  type Answers = Record<string, { items?: { part: string }[]; extract?: { items: { part: string }[] } }>;
  const GATING = ["eligibility", "submission_rule", "budget_rule", "criterion", "ai_use_rule"];
  const gated = (items: { part: string }[] = []) => items.some((i) => GATING.includes(i.part));
  const answers = (set: keyof typeof sets.recorded) => (sets.recorded[set] as { answers: Answers }).answers;
  const get = (set: keyof typeof sets.gold) => sets.gold[set] as Record<string, unknown[]>;

  it("L1 counts one extract call per gold section, support per section with gating items, infer per NOFO and four brief calls per brief", () => {
    const e3e4 = new Set([...Object.keys(answers("e3")), ...Object.keys(answers("e4"))]);
    const e1 = Object.keys(answers("e1"));
    const profiles = Object.keys(answers("e10"));
    const nofos = new Set([...e3e4].map((k) => k.split("#")[0]));
    const extract = e1.length + e3e4.size + profiles.length;
    const support =
      e1.filter((k) => gated(answers("e1")[k]!.items)).length +
      [...e3e4].filter((k) => gated((answers("e3")[k] ?? answers("e4")[k])!.items)).length +
      profiles.filter((k) => gated(answers("e10")[k]!.extract!.items)).length;
    const infer = nofos.size + profiles.length;
    const briefs = get("e6").briefs!.length * 4;
    expect(get("e1").sections!.length).toBe(e1.length);
    expect(planLiveRun("L1", sets).calls).toBe(extract + support + infer + briefs);
  });

  it("rounds the worst case up to whole cents and prices every run", () => {
    for (const run of ["L1", "L2", "L3", "L4", "L5"] as const) {
      const { calls, estimateCents } = planLiveRun(run, sets);
      expect(calls).toBeGreaterThan(0);
      expect(Number.isInteger(estimateCents) && estimateCents > 0).toBe(true);
    }
    expect(planLiveRun("L5", sets).calls).toBe(get("e7").requests!.length * 4);
  });
});

describe("the live-run script's main", () => {
  const request = vi.fn();
  const out = vi.fn();
  const write = vi.fn();
  const deps = { request, out, write, sets: () => sets };
  const run = (argv: string[], env: Record<string, string>) => main(argv, env, deps);

  it("makes 0 requests and exits non-zero on every guard result but ok", async () => {
    expect(await run(["--run", "L1", "--budget", "100000"], {})).toBe(2);
    expect(await run(["--run", "L1"], { GRANT_EVAL_LIVE: "1", ANTHROPIC_API_KEY: "x" })).toBe(2);
    expect(await run(["--run", "L1", "--budget", "1"], { GRANT_EVAL_LIVE: "1", ANTHROPIC_API_KEY: "x" })).toBe(2);
    expect(request).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("stops with no key before any request, and refuses a bad argument or a run with no runner", async () => {
    expect(await run(["--run", "L1", "--budget", "100000"], { GRANT_EVAL_LIVE: "1" })).toBe(2);
    expect(out).toHaveBeenLastCalledWith(expect.stringContaining("ANTHROPIC_API_KEY"));
    expect(await run(["--run", "L9"], {})).toBe(2);
    expect(await run(["--run", "L2", "--budget", "100000"], { GRANT_EVAL_LIVE: "1", ANTHROPIC_API_KEY: "x" })).toBe(2);
    expect(request).not.toHaveBeenCalled();
  });

  const ok = { GRANT_EVAL_LIVE: "1", ANTHROPIC_API_KEY: "x" };
  it("refuses a malformed --budget with its cause and makes 0 requests", async () => {
    for (const bad of ["abc", "12.5.3", "", "-5", "12.5"]) {
      out.mockClear();
      expect(await run(["--run", "L1", "--budget", bad], ok)).toBe(2);
      expect(out).toHaveBeenLastCalledWith("--budget must be a whole number of cents, for example --budget 1200");
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses the run before any request when a file for a planned call already exists", async () => {
    const exists = vi.fn((path: string) => path.endsWith("/grant_extract/e1_c-eligibility.json"));
    expect(await main(["--run", "L1", "--budget", "100000"], ok, { ...deps, exists })).toBe(2);
    expect(out).toHaveBeenLastCalledWith(expect.stringMatching(/already exists.*Move or remove .*live-/));
    expect(request).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  describe("--resume", () => {
    const planned = plannedCalls("L1", sets);
    const firstSupport = planned.find((c) => c.kind === "grant_support")!;
    const fileOf = (c: { kind: string; key: string }) => `/${c.kind}/${c.key.replace(/[^\w.-]/g, "_")}.json`;
    const gating = [{ part: "eligibility", text: "RECORDED-ITEM-TEXT", quote: "q" }];
    // every file exists and is read back as a recorded answer costing 7 microcents, except the ones named in `missing`
    const resumed = (missing: string[], req = request) => {
      const exists = (path: string) => !missing.some((m) => path.endsWith(m));
      const read = vi.fn((path: string) => JSON.stringify({ costMicrocents: 7, output: path.includes("/grant_extract/") ? { items: gating } : path.includes("/grant_brief/") ? { claims: [] } : { items: [] } }));
      const write = vi.fn();
      return { read, write, go: () => main(["--run", "L1", "--budget", "100000", "--resume"], ok, { ...deps, request: req, exists, read, write }) };
    };
    const asked = vi.fn<(call: { kind: string; input: string }) => Promise<LiveAnswer>>(async () => ({ output: { items: [] }, model: "m", tokens: { input: 1, output: 1 }, costMicrocents: 5 }));

    it("asks only the missing calls, and says how many answers it reused", async () => {
      asked.mockClear();
      const r = resumed([fileOf(firstSupport)], asked);
      expect(await r.go()).toBe(0);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(asked.mock.calls[0]![0]).toMatchObject({ kind: "grant_support" });
      expect(r.write).toHaveBeenCalledTimes(1);
      expect(r.write.mock.calls[0]![0]).toMatch(/grant_support/);
      expect(out).toHaveBeenLastCalledWith(expect.stringMatching(/Done\. Spent \$0\.01 of .*Reused \d+ recorded answers/));
      const reusedCount = Number(/Reused (\d+)/.exec(String(out.mock.calls.at(-1)![0]))![1]);
      expect(reusedCount).toBe(r.read.mock.calls.length);
      expect(reusedCount).toBeGreaterThan(planned.length / 2);
    });
    it("passes a recorded output on to the later steps", async () => {
      asked.mockClear();
      await resumed([fileOf(firstSupport)], asked).go();
      expect(asked.mock.calls[0]![0].input).toContain("RECORDED-ITEM-TEXT");
    });
    it("never counts a reused answer against the budget, so a budget under the whole run's estimate still starts", async () => {
      asked.mockClear();
      const r = resumed([fileOf(firstSupport)]);
      const budget = 50;
      expect(planLiveRun("L1", sets).estimateCents).toBeGreaterThan(budget);
      expect(await main(["--run", "L1", "--budget", String(budget), "--resume"], ok, { ...deps, request: asked, exists: (p) => !p.endsWith(fileOf(firstSupport)), read: r.read, write: r.write })).toBe(0);
      expect(asked).toHaveBeenCalledTimes(1);
    });
    it("without --resume still refuses when a planned file exists, and never writes over a file with --resume", async () => {
      request.mockClear();
      expect(await main(["--run", "L1", "--budget", "100000"], ok, { ...deps, exists: () => true })).toBe(2);
      expect(request).not.toHaveBeenCalled();
      asked.mockClear();
      const r = resumed([fileOf(firstSupport)], asked);
      await r.go();
      const written = r.write.mock.calls.map((c) => String(c[0]));
      expect(written).toHaveLength(1);
      expect(written[0]!.endsWith(fileOf(firstSupport))).toBe(true);
    });
  });

  // FR-6 round 2: a failed call is billed too (AI_BAD_OUTPUT on a cut-off answer), so its cost goes into the total and the stop line
  it("counts a failed call's billed cost and names it in the stop line", async () => {
    const fails = vi.fn(async () => {
      throw new AiError("AI_BAD_OUTPUT", null, null, { model: "m", tokens: { input: 1, output: 1 }, costMicrocents: 7_000_000 });
    });
    out.mockClear();
    expect(await main(["--run", "L1", "--budget", "100000"], ok, { ...deps, request: fails, exists: () => false })).toBe(1);
    expect(out).toHaveBeenLastCalledWith(expect.stringMatching(/^Stopped at grant_extract .+: AI_BAD_OUTPUT, billed \$0\.07\. Spent \$0\.07 in all\./));
  });

  it("stops before the next request once recorded spend passes the budget", async () => {
    const cents = planLiveRun("L1", sets).estimateCents;
    const spend = vi.fn(async () => ({ output: { items: [] }, model: "m", tokens: { input: 1, output: 1 }, costMicrocents: cents * 1_000_000 }));
    expect(await main(["--run", "L1", "--budget", String(cents)], ok, { ...deps, request: spend, exists: () => false })).toBe(1);
    expect(spend).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenLastCalledWith(expect.stringContaining("would pass the budget"));
  });

  // FR-6: a rerun of one set's calls (--only) into its own folder (--tag), never the run it repeats
  describe("--only and --tag", () => {
    const e4Keys = Object.keys((sets.recorded.e4 as { answers: object }).answers).sort();
    it("--only e4 plans extract and support on E4's sections only; a section key adds that section", () => {
      const calls = plannedCalls("L1", sets, ["e4"]);
      expect(new Set(calls.map((c) => c.kind))).toEqual(new Set(["grant_extract", "grant_support"]));
      expect(calls.filter((c) => c.kind === "grant_extract").map((c) => c.key).sort()).toEqual(e4Keys);
      const more = plannedCalls("L1", sets, ["e4", "sba-sbdc-kansas-2027#1"]).filter((c) => c.kind === "grant_extract").map((c) => c.key);
      expect(more.sort()).toEqual([...e4Keys, "sba-sbdc-kansas-2027#1"].sort());
      expect(planLiveRun("L1", sets, ["e4"]).estimateCents).toBeLessThan(planLiveRun("L1", sets).estimateCents);
    });

    // FR-6 round 2 (ruling FR-bd): a whole document's calls, infer included, so every extract-based bar can be rerun in batches; never a brief
    it("a document's name selects all its sections, and infer runs on each document whose sections are all named", () => {
      const usda = plannedCalls("L1", sets, ["usda-rcdi-2025"]);
      expect(usda.filter((c) => c.kind === "grant_extract").map((c) => c.key).sort()).toEqual(["usda-rcdi-2025#1", "usda-rcdi-2025#2", "usda-rcdi-2025#3"]);
      expect(usda.filter((c) => c.kind === "grant_infer").map((c) => c.key)).toEqual(["usda-rcdi-2025"]);
      expect(plannedCalls("L1", sets, ["e10/P1"]).filter((c) => c.kind === "grant_infer").map((c) => c.key)).toEqual(["e10/P1"]);
      expect(plannedCalls("L1", sets, ["usda-rcdi-2025#1", "usda-rcdi-2025#2"]).some((c) => c.kind === "grant_infer")).toBe(false);
      // every set named: L1's extract, support and infer calls, and no brief
      const all = plannedCalls("L1", sets, ["e1", "e3", "e4", "e10"]);
      const l1 = plannedCalls("L1", sets).filter((c) => c.kind !== "grant_brief");
      expect(all.map((c) => `${c.kind} ${c.key}`).sort()).toEqual(l1.map((c) => `${c.kind} ${c.key}`).sort());
    });

    // FR-6 round 3 (ruling FR-be): extract and support alone, even on whole documents
    it("--no-infer plans and asks no infer call", async () => {
      expect(plannedCalls("L1", sets, ["usda-rcdi-2025"], false).some((c) => c.kind === "grant_infer")).toBe(false);
      const asked = vi.fn<(call: { kind: string; input: string }) => Promise<LiveAnswer>>(async (call) => ({
        output: call.kind === "grant_extract" ? { items: [{ part: "eligibility", text: "t", quote: "q", value_json: null }] } : { answers: [] },
        model: "m", tokens: { input: 1, output: 1 }, costMicrocents: 5,
      }));
      expect(await main(["--run", "L1", "--budget", "100000", "--only", "e10/P1", "--tag", "t", "--no-infer"], ok, { ...deps, request: asked, exists: () => false, write: () => {} })).toBe(0);
      expect(asked.mock.calls.map((c) => c[0].kind)).toEqual(["grant_extract", "grant_support"]);
    });

    it("main asks a whole document's infer call after its extract and support calls, and no brief", async () => {
      const asked = vi.fn<(call: { kind: string; input: string }) => Promise<LiveAnswer>>(async (call) => ({
        output: call.kind === "grant_extract" ? { items: [{ part: "eligibility", text: "t", quote: "q", value_json: null }] } : call.kind === "grant_support" ? { answers: [] } : { items: [] },
        model: "m", tokens: { input: 1, output: 1 }, costMicrocents: 5,
      }));
      expect(await main(["--run", "L1", "--budget", "100000", "--only", "e10/P1", "--tag", "t"], ok, { ...deps, request: asked, exists: () => false, write: () => {} })).toBe(0);
      expect(asked.mock.calls.map((c) => c[0].kind)).toEqual(["grant_extract", "grant_support", "grant_infer"]);
    });

    it("refuses a name that selects no section, and a tag that is not a plain name, before any request", async () => {
      request.mockClear();
      out.mockClear();
      expect(await run(["--run", "L1", "--budget", "100000", "--only", "e4,nope"], ok)).toBe(2);
      expect(out).toHaveBeenLastCalledWith(expect.stringMatching(/--only: nope selects no section/));
      expect(await run(["--run", "L1", "--budget", "100000", "--tag", "../x"], ok)).toBe(2);
      expect(out).toHaveBeenLastCalledWith(expect.stringMatching(/--tag takes letters, digits and dashes/));
      expect(request).not.toHaveBeenCalled();
    });

    it("asks only the named sections' extract and support calls and writes them to live-<date>-<tag>, marked as that rerun", async () => {
      const asked = vi.fn<(call: { kind: string; input: string }) => Promise<LiveAnswer>>(async (call) => ({
        output: call.kind === "grant_extract" ? { items: [{ part: "criterion", text: "t", quote: "q", value_json: null }] } : { answers: [] },
        model: "m", tokens: { input: 1, output: 1 }, costMicrocents: 5,
      }));
      const written: [string, string][] = [];
      const code = await main(["--run", "L1", "--budget", "100000", "--only", "nih-par-25-439#10", "--tag", "fr6"], ok, {
        ...deps, request: asked, exists: () => false, write: (path, text) => void written.push([path, text]), now: () => new Date("2026-11-24T05:00:00Z"),
      });
      expect(code).toBe(0);
      expect(asked.mock.calls.map((c) => c[0].kind)).toEqual(["grant_extract", "grant_support"]);
      expect(written.map(([path]) => path)).toEqual([
        "tests/grants/evals/v1/recorded/live-2026-11-24-fr6/grant_extract/nih-par-25-439_10.json",
        "tests/grants/evals/v1/recorded/live-2026-11-24-fr6/grant_support/nih-par-25-439_10.json",
      ]);
      for (const [, text] of written) expect(JSON.parse(text)).toMatchObject({ recorded: "live 2026-11-24, rerun fr6" });
    });
  });

  it("--plan prints the estimate by kind and exits 0 without a request, with the switch unset", async () => {
    expect(await run(["--run", "L1", "--plan"], {})).toBe(0);
    const text = out.mock.calls.map((c) => String(c[0])).join("\n");
    expect(text).toMatch(/grant_extract: \d+/);
    expect(text).toMatch(/Worst-case estimate: \$\d+\.\d\d/);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("writeNew", () => {
  it("writes a new file and refuses to write over an existing one", () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-live-"));
    const file = join(dir, "live-2026-11-23", "grant_extract", "a.json");
    writeNew(file, "first");
    expect(() => writeNew(file, "second")).toThrow(/Refusing to overwrite/);
    expect(readFileSync(file, "utf8")).toBe("first");
  });
});

describe("goldHash", () => {
  const text = readFileSync(`${V1}/e1-citations/gold.json`, "utf8");
  it("gives a file and its CRLF copy, with or without a BOM, one hash", () => {
    const crlf = text.replace(/\r?\n/g, "\r\n");
    expect(goldHash(crlf)).toBe(goldHash(text.replace(/\r\n/g, "\n")));
    expect(goldHash(`﻿${text}`)).toBe(goldHash(text));
    const dir = mkdtempSync(join(tmpdir(), "eval-hash-"));
    writeFileSync(join(dir, "gold.json"), crlf);
    expect(goldHash(readFileSync(join(dir, "gold.json"), "utf8"))).toBe(goldHash(text));
  });
  it("gives one changed character another hash", () => {
    expect(goldHash(`${text.slice(0, 500)}${text[500] === "x" ? "y" : "x"}${text.slice(501)}`)).not.toBe(goldHash(text));
  });
});
