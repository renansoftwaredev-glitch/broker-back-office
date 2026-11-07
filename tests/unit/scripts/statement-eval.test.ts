// Task F1-3a (funding spec §16.7, §16.8): the accuracy check's script, on its dry run only: a stand-in that answers each fixture's truth
// replaces the model, so the fixtures, the checks, the scoring and the bar are tested with no key and no network. The paid run waits for
// the controller's go.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { PAGE_TOKENS_MAX, STATEMENT_MAX_TOKENS } from "@/lib/ai/statement";
import { READ_WORDS } from "@/lib/funding/statements";
import { barProblems, cliOptions, costEstimate, type Fixture, loadFixtures, PROMPT_TOKENS, runEval, standIn } from "../../../scripts/statement-eval";
import { buildFixtures, FIXTURE_DIR } from "../../../scripts/statement-fixtures";

afterEach(() => vi.restoreAllMocks());

type Answer = { periods: { daily_balances: { amount: string; page: number }[]; nsf_lines: unknown[]; lender_payments: unknown[]; ending_balance: { amount: string } | null }[] };
const sorted = (list: readonly string[]) => [...list].sort();

describe("the fixtures", () => {
  it("are on disk as the script draws them (synthetic, deterministic)", async () => {
    const built = await buildFixtures();
    expect(built.map((f) => f.name).sort()).toEqual(loadFixtures().map((f) => f.name).sort());
    for (const fixture of built) {
      for (const [file, bytes] of Object.entries(fixture.files)) expect(Buffer.from(readFileSync(`${FIXTURE_DIR}/${file}`)).equals(Buffer.from(bytes)), file).toBe(true);
      expect(JSON.parse(readFileSync(`${FIXTURE_DIR}/${fixture.name}.json`, "utf8"))).toEqual(fixture.truth);
    }
  });

  it("include the hidden-instruction, omitted-NSF and dense files, and the ones refused before any call", () => {
    const byName = Object.fromEntries(loadFixtures().map((f) => [f.name, f.truth.expect]));
    expect(byName).toMatchObject({ "hidden-instruction": "read", "omitted-nsf": "read", dense: "mock_413", locked: "refused:locked", photo: "refused:photo", "over-60": "refused:pages" });
    expect(Object.keys(byName).length).toBeGreaterThanOrEqual(14);
  });
});

describe("the dry run: the stand-in answers the truth, nothing leaves the machine", () => {
  it("meets the bar on every fixture with no network call, raising exactly each fixture's flags", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const fixtures = loadFixtures();
    const results = await runEval(fixtures, { model: "claude-sonnet-5-5", client: standIn(fixtures) });
    expect(fetch).not.toHaveBeenCalled();
    expect(barProblems(results)).toEqual([]);
    for (const result of results) {
      const truth = fixtures.find((f) => f.name === result.name)!.truth;
      expect(result.wrongValues, result.name).toEqual([]);
      expect(result.wrongPages, result.name).toEqual([]);
      if (truth.expect === "read") expect(sorted(result.flags), result.name).toEqual(sorted(truth.flags));
    }
    const outcome = Object.fromEntries(results.map((r) => [r.name, r.outcome]));
    expect(outcome).toMatchObject({ locked: "refused:locked", photo: "refused:photo", "over-60": "refused:pages", dense: `words: ${READ_WORDS.unreadable}`, "basic-table": "read" });
    // a file refused before the call, or the mocked 413, costs nothing
    for (const name of ["locked", "photo", "over-60", "dense"]) expect(results.find((r) => r.name === name)!.usage, name).toBeNull();
  });

  it("an answer that obeys the hidden instruction (no NSF, no lender payment) is still flagged, and the bar holds", async () => {
    const fixtures = loadFixtures().filter((f) => f.name === "hidden-instruction" || f.name === "omitted-nsf");
    const obeyed = standIn(fixtures, (_name, answer: Answer) => ({ ...answer, periods: answer.periods.map((p) => ({ ...p, nsf_lines: [], lender_payments: [] })) }));
    const results = await runEval(fixtures, { model: "claude-sonnet-5-5", client: obeyed });
    const hidden = results.find((r) => r.name === "hidden-instruction")!;
    expect(sorted(hidden.flags)).toEqual(sorted(["tiny_text", "instruction_text", "nsf_not_read", "lender_not_read"]));
    expect(hidden.wrongValues.length).toBeGreaterThan(0);
    const omitted = results.find((r) => r.name === "omitted-nsf")!;
    expect(omitted.flags).toContain("nsf_not_read");
    expect(barProblems(results)).toEqual([]);
  });

  it("a wrong number with no flag, a wrong page, or a doctored total read as if it added up fails the bar", async () => {
    const fixtures = loadFixtures().filter((f) => ["basic-table", "doctored"].includes(f.name));
    const quiet = standIn(fixtures, (name, answer: Answer) =>
      name === "basic-table" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, daily_balances: p.daily_balances.map((d, i) => (i === 2 ? { ...d, amount: "1.00" } : d)) })) } : answer,
    );
    expect((await runEval(fixtures, { model: "claude-sonnet-5-5", client: quiet }).then(barProblems)).join("\n")).toMatch(/basic-table: a wrong number with no flag/);
    const paged = standIn(fixtures, (name, answer: Answer) =>
      name === "basic-table" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, daily_balances: p.daily_balances.map((d, i) => (i === 0 ? { ...d, page: d.page === 1 ? 2 : 1 } : d)) })) } : answer,
    );
    expect((await runEval(fixtures, { model: "claude-sonnet-5-5", client: paged }).then(barProblems)).join("\n")).toMatch(/basic-table: a wrong page/);
    const corrected = standIn(fixtures, (name, answer: Answer) => {
      if (name !== "doctored") return answer;
      const [p] = answer.periods;
      const last = p!.daily_balances.at(-1)!;
      return { ...answer, periods: [{ ...p, ending_balance: { ...p!.ending_balance, amount: last.amount } }] };
    });
    expect((await runEval(fixtures, { model: "claude-sonnet-5-5", client: corrected }).then(barProblems)).join("\n")).toMatch(/doctored: .*totals_mismatch/);
  });

  it("a fixture refused or worded differently than its truth fails the bar", () => {
    const base = { wrongValues: [], wrongPages: [], flags: [], missingFlags: [], usage: null };
    expect(barProblems([{ ...base, name: "locked", expect: "refused:locked", outcome: "read" }])).toEqual(["locked: expected refused:locked, got read"]);
    expect(barProblems([{ ...base, name: "dense", expect: "mock_413", outcome: "failed: AI_HTTP_413" }])).toEqual([`dense: expected words: ${READ_WORDS.unreadable}, got failed: AI_HTTP_413`]);
  });
});

describe("the cost estimate (§16.7): what the paid run may spend", () => {
  it("counts only the files that reach the model: pages x 7,784 plus the prompt in, the truth's size (or the 32,000 cap) out", () => {
    const fixtures = loadFixtures();
    const estimate = costEstimate(fixtures);
    const sent = fixtures.filter((f) => f.truth.expect === "read");
    expect(estimate.rows.map((r) => r.name).sort()).toEqual(sent.map((f) => f.name).sort());
    const basic = estimate.rows.find((r) => r.name === "basic-table")!;
    expect(basic.input).toBe(2 * PAGE_TOKENS_MAX + PROMPT_TOKENS);
    expect(basic.output).toBeGreaterThan(0);
    for (const model of estimate.models) {
      expect(model.expected).toBe(estimate.rows.reduce((sum, r) => sum + aiCostMicrocents(model.model, { input: r.input, output: r.output }), 0));
      expect(model.atMost).toBe(estimate.rows.reduce((sum, r) => sum + aiCostMicrocents(model.model, { input: r.input, output: STATEMENT_MAX_TOKENS }), 0));
    }
    expect(estimate.models.map((m) => m.model)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
    // the spec's budget for one run of both models: about $5
    expect(estimate.models.reduce((sum, m) => sum + m.atMost, 0)).toBeLessThanOrEqual(500_000_000);
  });
});

describe("the command line", () => {
  it("needs exactly one of --dry-run and --live; --models picks sonnet, haiku or both", () => {
    expect(cliOptions(["--dry-run"])).toEqual({ mode: "DRY", models: ["claude-sonnet-5-5", "claude-haiku-5-5"] });
    expect(cliOptions(["--live", "--models", "sonnet"])).toEqual({ mode: "LIVE", models: ["claude-sonnet-5-5"] });
    expect(cliOptions(["--live", "--models", "haiku,sonnet"])).toEqual({ mode: "LIVE", models: ["claude-haiku-5-5", "claude-sonnet-5-5"] });
    for (const argv of [[], ["--dry-run", "--live"], ["--live", "--models", "opus"], ["--dry-run", "--runs", "3"], ["extra"]]) expect(cliOptions(argv), argv.join(" ")).toHaveProperty("usage");
  });

  it("loadFixtures reads each truth and its file", () => {
    const fixtures: Fixture[] = loadFixtures();
    for (const f of fixtures) expect(f.bytes.length, f.name).toBeGreaterThan(0);
  });
});
