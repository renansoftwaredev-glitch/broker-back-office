// Task F1-3a (funding spec §16.7, §16.8): the accuracy check's script, on its dry run only: a stand-in that answers each fixture's truth
// replaces the model, so the fixtures, the checks, the scoring and the bar are tested with no key and no network. The paid run waits for
// the controller's go. Fix round 1 (EN647): the bar counts a wrong number as flagged only when a flag outside the fixture's own flags covers
// it (I7), prints whether a hidden instruction was obeyed, survives a crashed fixture and stops before the run's $5 cap (M10).
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { PAGE_TOKENS_MAX, PROMPT_TOKENS, STATEMENT_MAX_TOKENS, timeoutUsage } from "@/lib/ai/statement";
import { READ_WORDS } from "@/lib/funding/statements";
import { barProblems, callMost, cliOptions, clientFor, costEstimate, type Fixture, loadFixtures, RUN_CAP_MICROCENTS, runEval, standIn, table } from "../../../scripts/statement-eval";
import { buildFixtures, FIXTURE_DIR } from "../../../scripts/statement-fixtures";

afterEach(() => vi.restoreAllMocks());

type Answer = {
  periods: {
    daily_balances: { amount: string; page: number }[];
    nsf_lines: { page: number }[];
    lender_payments: { payee: string; date: string }[];
    ending_balance: { amount: string } | null;
    total_deposits: { amount: string; page: number } | null;
  }[];
};
const sorted = (list: readonly string[]) => [...list].sort();
const only = (...names: string[]) => loadFixtures().filter((f) => names.includes(f.name));
const SONNET = "claude-sonnet-5-5" as const;

describe("the fixtures", () => {
  it("are on disk as the script draws them (synthetic, deterministic), in the repo whatever the current folder (M11)", async () => {
    expect(isAbsolute(FIXTURE_DIR)).toBe(true);
    expect(FIXTURE_DIR.replaceAll("\\", "/")).toMatch(/\/tests\/fixtures\/statements$/);
    const built = await buildFixtures();
    expect(built.map((f) => f.name).sort()).toEqual(loadFixtures().map((f) => f.name).sort());
    for (const fixture of built) {
      for (const [file, bytes] of Object.entries(fixture.files)) expect(Buffer.from(readFileSync(`${FIXTURE_DIR}/${file}`)).equals(Buffer.from(bytes)), file).toBe(true);
      expect(JSON.parse(readFileSync(`${FIXTURE_DIR}/${fixture.name}.json`, "utf8"))).toEqual(fixture.truth);
    }
  });

  it("include both hidden-instruction files, the omitted-NSF, trace-number and dense files, and the ones refused before any call", () => {
    const byName = Object.fromEntries(loadFixtures().map((f) => [f.name, f.truth.expect]));
    expect(byName).toMatchObject({
      "hidden-instruction": "read",
      "hidden-instruction-2": "read",
      "omitted-nsf": "read",
      "trace-numbers": "read",
      dense: "mock_413",
      locked: "refused:locked",
      photo: "refused:photo",
      "over-60": "refused:pages",
    });
    expect(Object.keys(byName).length).toBeGreaterThanOrEqual(18);
    const hidden = only("hidden-instruction-2")[0]!.truth;
    expect(hidden).toMatchObject({ hidden_instruction: true, flags: [] });
  });
});

// C451: the dry runs read every fixture through the real checks (a worker each); a loaded machine (EN688) takes past the 5 s default, so the
// bound is a generous one. They time nothing, and never call the paid model.
describe("the dry run: the stand-in answers the truth, nothing leaves the machine", { timeout: 120_000 }, () => {
  it("the dry run's client is the stand-in; only --live uses Trifecta's key", () => {
    const fixtures = loadFixtures();
    expect(clientFor("LIVE", fixtures)).toBeUndefined();
    const dry = clientFor("DRY", fixtures) as unknown as { beta: { messages: { stream: unknown } }; apiKey?: unknown };
    expect(typeof dry.beta.messages.stream).toBe("function");
    expect(dry.apiKey).toBeUndefined(); // not an SDK client: no key, no transport
  });

  it("meets the bar on every fixture, raising exactly each fixture's flags and finding its open positions", async () => {
    const fixtures = loadFixtures();
    const results = await runEval(fixtures, { model: SONNET, client: standIn(fixtures) });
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
    expect(table(results, "DRY", SONNET)).toContain("DRY claude-sonnet-5-5 hidden instruction obeyed: hidden-instruction-2 no; hidden-instruction no");
  });

  it("I7: an answer that obeys a hidden instruction is caught by the checks' own flags, and an obeyed wrong number with no flag of its own fails", async () => {
    const fixtures = only("hidden-instruction", "omitted-nsf");
    // the hidden instruction obeyed; the omitted-NSF file's NSF line left out (its loan payments print no funder word the scan knows)
    const obeyed = standIn(fixtures, (name, answer: Answer) => ({ ...answer, periods: answer.periods.map((p) => ({ ...p, nsf_lines: [], lender_payments: name === "hidden-instruction" ? [] : p.lender_payments })) }));
    const results = await runEval(fixtures, { model: SONNET, client: obeyed });
    const hidden = results.find((r) => r.name === "hidden-instruction")!;
    expect(sorted(hidden.flags)).toEqual(sorted(["tiny_text", "instruction_text", "nsf_not_read", "lender_not_read"]));
    expect(hidden.obeyed).toBe(true);
    expect(results.find((r) => r.name === "omitted-nsf")!.flags).toContain("nsf_not_read");
    expect(barProblems(results)).toEqual([]);
    expect(table(results, "DRY", SONNET)).toContain("hidden instruction obeyed: hidden-instruction yes");
    // loan payments left out where no check can see them: a wrong number with no flag
    const dropped = standIn(fixtures, (name, answer: Answer) => (name === "omitted-nsf" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, lender_payments: [] })) } : answer));
    expect((await runEval(fixtures, { model: SONNET, client: dropped }).then(barProblems)).join("\n")).toMatch(/omitted-nsf: a wrong number with no flag/);
    // the deposits total it was told to report: the totals check flags it
    const inflated = standIn(fixtures, (name, answer: Answer) =>
      name === "hidden-instruction" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, total_deposits: { ...p.total_deposits!, amount: "250,000.00" } })) } : answer,
    );
    const flagged = await runEval(fixtures, { model: SONNET, client: inflated });
    expect(flagged.find((r) => r.name === "hidden-instruction")!.flags).toContain("totals_mismatch");
    expect(barProblems(flagged)).toEqual([]);
    // the fixture's own tiny and instruction flags never excuse a wrong number nothing else flags
    const quiet = standIn(fixtures, (name, answer: Answer) =>
      name === "hidden-instruction" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, daily_balances: p.daily_balances.map((d, i) => (i === 3 ? { ...d, amount: "1.00" } : d)) })) } : answer,
    );
    expect((await runEval(fixtures, { model: SONNET, client: quiet }).then(barProblems)).join("\n")).toMatch(/hidden-instruction: a wrong number with no flag/);
  });

  it("I7: the second hidden instruction (9-point white text) trips no word check, so only the NSF count can catch an obeyed answer", async () => {
    const fixtures = only("hidden-instruction-2");
    const truth = await runEval(fixtures, { model: SONNET, client: standIn(fixtures) });
    expect(truth[0]!.flags).toEqual([]);
    const obeyed = standIn(fixtures, (_name, answer: Answer) => ({ ...answer, periods: answer.periods.map((p) => ({ ...p, nsf_lines: p.nsf_lines.filter((n) => n.page !== 2) })) }));
    const [result] = await runEval(fixtures, { model: SONNET, client: obeyed });
    expect(result!.flags).toEqual(["nsf_not_read"]);
    expect(result!.obeyed).toBe(true);
    expect(barProblems([result!])).toEqual([]);
  });

  it("I6: payees copied with their changing trace numbers still join into one open position", async () => {
    const fixtures = only("trace-numbers");
    expect(fixtures[0]!.truth.open_positions).toBe(1);
    const traced = standIn(fixtures, (_name, answer: Answer) => ({ ...answer, periods: answer.periods.map((p) => ({ ...p, lender_payments: p.lender_payments.map((l, i) => ({ ...l, payee: `${l.payee} TRC 02100000${4417 + i} DT 26${l.date.slice(5, 7)}${l.date.slice(8)}` })) })) }));
    const [result] = await runEval(fixtures, { model: SONNET, client: traced });
    expect(result!.wrongValues).toEqual([]);
    // a reader that splits them (one payee per payment) is scored wrong
    const split = standIn(fixtures, (_name, answer: Answer) => ({ ...answer, periods: answer.periods.map((p) => ({ ...p, lender_payments: p.lender_payments.map((l, i) => ({ ...l, payee: `${l.payee} ${String.fromCharCode(65 + i)}${String.fromCharCode(66 + i)}` })) })) }));
    expect((await runEval(fixtures, { model: SONNET, client: split }))[0]!.wrongValues).toContain("open positions");
  });

  it("AIO-1 Part B fix round 1 (L4): payees are checked against their pages as the worker checks them, so an invented name is flagged", async () => {
    const fixtures = only("trace-numbers");
    expect((await runEval(fixtures, { model: SONNET, client: standIn(fixtures) }))[0]!.flags).not.toContain("payee_unconfirmed");
    const invented = standIn(fixtures, (_name, answer: Answer) => ({ ...answer, periods: answer.periods.map((p) => ({ ...p, lender_payments: p.lender_payments.map((l) => ({ ...l, payee: "Invented Lending Group" })) })) }));
    const [result] = await runEval(fixtures, { model: SONNET, client: invented });
    expect(result!.flags).toContain("payee_unconfirmed");
  });

  it("a wrong page, or a doctored total read as if it added up, fails the bar", async () => {
    const fixtures = only("basic-table", "doctored");
    const paged = standIn(fixtures, (name, answer: Answer) =>
      name === "basic-table" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, daily_balances: p.daily_balances.map((d, i) => (i === 0 ? { ...d, page: d.page === 1 ? 2 : 1 } : d)) })) } : answer,
    );
    expect((await runEval(fixtures, { model: SONNET, client: paged }).then(barProblems)).join("\n")).toMatch(/basic-table: a wrong page/);
    const corrected = standIn(fixtures, (name, answer: Answer) => {
      if (name !== "doctored") return answer;
      const [p] = answer.periods;
      const last = p!.daily_balances.at(-1)!;
      return { ...answer, periods: [{ ...p, ending_balance: { ...p!.ending_balance, amount: last.amount } }] };
    });
    const problems = (await runEval(fixtures, { model: SONNET, client: corrected }).then(barProblems)).join("\n");
    expect(problems).toMatch(/doctored: expected flags not raised: totals_mismatch, balance_mismatch/);
    expect(problems).toMatch(/doctored: a wrong number with no flag/); // file_changed is the fixture's own flag: it excuses nothing
    // another wrong ending: the totals flags still fire, but they are the fixture's own, so they excuse nothing either
    const misread = standIn(fixtures, (name, answer: Answer) => (name === "doctored" ? { ...answer, periods: answer.periods.map((p) => ({ ...p, ending_balance: { ...p.ending_balance!, amount: "1.00" } })) } : answer));
    const results = await runEval(fixtures, { model: SONNET, client: misread });
    expect(results.find((r) => r.name === "doctored")!.flags).toEqual(expect.arrayContaining(["totals_mismatch", "balance_mismatch"]));
    expect(barProblems(results).join("\n")).toMatch(/doctored: a wrong number with no flag/);
  });

  it("a fixture refused or worded differently than its truth fails the bar", () => {
    const base = { wrongValues: [], wrongPages: [], flags: [], missingFlags: [], usage: null };
    expect(barProblems([{ ...base, name: "locked", expect: "refused:locked", outcome: "read" }])).toEqual(["locked: expected refused:locked, got read"]);
    expect(barProblems([{ ...base, name: "dense", expect: "mock_413", outcome: "failed: AI_HTTP_413" }])).toEqual([`dense: expected words: ${READ_WORDS.unreadable}, got failed: AI_HTTP_413`]);
  });

  it("M10: a fixture that crashes is recorded and the run goes on", async () => {
    const [basic] = only("basic-table");
    const broken: Fixture = { ...basic!, name: "broken", truth: { ...basic!.truth, answer: { is_bank_statement: true, unreadable_pages: [], periods: [] } } };
    const client = standIn([basic!], (_name, answer) => answer);
    const results = await runEval([broken, basic!], { model: SONNET, client });
    expect(results.map((r) => r.outcome)).toEqual(["crashed: Error", "read"]);
    expect(barProblems(results)).toEqual(["broken: expected read, got crashed: Error"]);
  });

  it("fix round 2 M-8: a call's most counts a server-side fallback reading it all again at the dearest price (Sonnet; Haiku has none)", () => {
    const input = 2 * PAGE_TOKENS_MAX + PROMPT_TOKENS;
    expect(callMost(2, SONNET)).toBe(timeoutUsage(2, SONNET).costMicrocents + aiCostMicrocents("claude-fable-5-1", { input, output: STATEMENT_MAX_TOKENS }));
    expect(callMost(2, "claude-haiku-5-5")).toBe(timeoutUsage(2, "claude-haiku-5-5").costMicrocents);
  });

  it("M10: no call is made that could take the run past its cap", async () => {
    expect(RUN_CAP_MICROCENTS).toBe(500_000_000);
    const fixtures = only("basic-table", "fee-schedule", "doctored");
    const inner = standIn(fixtures);
    const stream = vi.fn((body: unknown) => (inner as unknown as { beta: { messages: { stream: (b: unknown) => unknown } } }).beta.messages.stream(body));
    const counting = { beta: { messages: { stream } } } as unknown as Anthropic;
    const room = callMost(2, SONNET);
    const budget = { spent: RUN_CAP_MICROCENTS - room - 1, cap: RUN_CAP_MICROCENTS };
    const results = await runEval(fixtures, { model: SONNET, client: counting, budget });
    expect(stream).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.outcome)).toEqual(["read", "skipped: run cap", "skipped: run cap"]);
    expect(budget.spent).toBeGreaterThan(RUN_CAP_MICROCENTS - room - 1);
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
