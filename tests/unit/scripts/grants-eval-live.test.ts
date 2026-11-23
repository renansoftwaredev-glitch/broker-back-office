// Phase 3 Task 52 (spec §17.4, §17.5): the budget guard, the estimate, the live-run script's refusals and the baseline hash. No test makes a model
// or network call: the request function is a mock, and GRANT_EVAL_LIVE is never read from the real environment.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { goldHash } from "../../grants/evals/baseline";
import { guardLiveRun, main, planLiveRun, writeNew } from "../../../scripts/grants-eval-live";
import { loadSets } from "../../../scripts/grants-eval-live-plan";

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

  it("stops before the next request once recorded spend passes the budget", async () => {
    const cents = planLiveRun("L1", sets).estimateCents;
    const spend = vi.fn(async () => ({ output: { items: [] }, model: "m", tokens: { input: 1, output: 1 }, costMicrocents: cents * 1_000_000 }));
    expect(await main(["--run", "L1", "--budget", String(cents)], ok, { ...deps, request: spend, exists: () => false })).toBe(1);
    expect(spend).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenLastCalledWith(expect.stringContaining("would pass the budget"));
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
