// Phase 3 Tasks 27a and 27b (spec §17.3, §17.4): the eval sets in replay mode. The recorded outputs under v1/recorded are hand-written and
// are scored through the real code checks against each set's code bar; the model bar reads "not measured" until live run L1 records real
// outputs. E3 and E4 read real NOFOs, recorded once under v1/sources.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { numbersOf } from "@/lib/grants/research/claims";
import { DRAFT_STATUS, type EvalSetKey, scoreSet } from "./score";

const V1 = "tests/grants/evals/v1";
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(`${V1}/${path}`, "utf8"));
const copy = <T>(x: T): T => structuredClone(x);
// the recorded NOFO texts, by the path a gold file names them with
const SOURCES: Record<string, string> = Object.fromEntries(
  readdirSync(`${V1}/sources`).map((f) => [`sources/${f}`, readFileSync(`${V1}/sources/${f}`, "utf8")]),
);

// each set: its folder, its recorded outputs, what it counts and the smallest size spec §17.3 allows
const SETS: { key: EvalSetKey; folder: string; recorded: string; unit: string; min: number }[] = [
  { key: "e1", folder: "e1-citations", recorded: "e1-extract.json", unit: "pairs", min: 75 },
  { key: "e3", folder: "e3-requirements", recorded: "e3-extract.json", unit: "requirements", min: 200 },
  { key: "e4", folder: "e4-rubric", recorded: "e4-extract.json", unit: "criteria", min: 40 },
  { key: "e5", folder: "e5-freshness", recorded: "e5-store.json", unit: "pairs", min: 25 },
  { key: "e10", folder: "e10-fact-inference", recorded: "e10-answers.json", unit: "statements", min: 100 },
];
const load = (key: EvalSetKey) => {
  const set = SETS.find((s) => s.key === key)!;
  return { gold: read(`${set.folder}/gold.json`), recorded: read(`recorded/${set.recorded}`) };
};

describe.each(SETS)("$key replay", ({ key, unit, min }) => {
  const { gold, recorded } = load(key);

  it("is a v1 draft set of the size spec §17.3 asks for", () => {
    expect(Object.keys(gold).slice(0, 3)).toEqual(["review_status", "drafted_by", "version"]);
    expect(gold).toMatchObject({ review_status: DRAFT_STATUS, version: "v1" });
    expect(String(gold.drafted_by)).toMatch(/\S/);
    expect(scoreSet(key, gold, recorded, SOURCES).codeBar.detail[unit]).toBeGreaterThanOrEqual(min);
  });

  it("holds the code bar, and the model bar is not measured", () => {
    const { codeBar, modelBar } = scoreSet(key, gold, recorded, SOURCES);
    expect(codeBar.pass, JSON.stringify(codeBar.detail)).toBe(true);
    expect(modelBar).toBe("not measured");
  });

  it("refuses a gold file without the draft review status", () => {
    const unlabelled = copy(gold);
    delete unlabelled.review_status;
    expect(() => scoreSet(key, unlabelled, recorded, SOURCES)).toThrow(/draft, pending review by a grant professional/);
    expect(() => scoreSet(key, { ...gold, review_status: "reviewed" }, recorded, SOURCES)).toThrow(/draft, pending review by a grant professional/);
  });
});

// E3 and E4 change one recorded item at a time; a pair names its item by section and index
type Pair = { id: string; case: string; section: number; index: number; requirement?: string; criterion?: string };
type Item = { part: string; text: string; quote: string; value_json: string | null };
const itemOf = (recorded: Record<string, unknown>, pair: Pair, nofo: string): Item =>
  (recorded.answers as Record<string, { items: Item[] }>)[`${nofo}#${pair.section}`]!.items[pair.index]!;

describe("e3: requirements", () => {
  const { gold, recorded } = load("e3");
  type Requirement = { id: string; nofo: string; part: string; statement: string; quote: string; value: { kind: string } | null };
  const requirements = gold.requirements as Requirement[];
  const clean = (where: (r: Requirement) => boolean) => {
    const r = requirements.find(where)!;
    const pair = (gold.pairs as Pair[]).find((p) => p.requirement === r.id && p.case === "clean")!;
    return { r, pair };
  };

  it("reads 6 NOFOs from at least 4 agencies, recorded from federal hosts", () => {
    const { detail } = scoreSet("e3", gold, recorded, SOURCES).codeBar;
    expect(detail.nofos).toBeGreaterThanOrEqual(6);
    expect(detail.agencies).toBeGreaterThanOrEqual(4);
  });

  it("gives no wrong value on deadlines, amounts and cost share after the checks, and catches every planted one", () => {
    const { detail } = scoreSet("e3", gold, recorded, SOURCES).codeBar;
    expect(detail.wrong_values).toBe(0);
    expect(detail.values_lost).toBe(0);
    expect(detail.deadlines_compared).toBeGreaterThan(0);
    expect(detail.amounts_compared).toBeGreaterThan(0);
    expect(detail.cost_shares_compared).toBeGreaterThan(0);
    expect(detail.planted).toBeGreaterThan(0);
    expect(detail.planted_caught).toBe(detail.planted);
    expect(detail.outcome_mismatch).toBe(0);
  });

  it("refuses a source that was not recorded from a federal host", () => {
    const [path, text] = Object.entries(SOURCES)[0]!;
    const moved = { ...SOURCES, [path]: text.replace(/^recorded: (\S+) https:\/\/[^/\s]+/, "recorded: $1 https://grants.example.com") };
    expect(() => scoreSet("e3", gold, recorded, moved)).toThrow(/federal host/);
  });

  // Known gaps of the code checks: each control records one wrong value the checks let through, so the bar fails on it. A deadline's date
  // is in its text, so the clean item's text and its gold statement change together; the gold date stays the NOFO's.
  const withText = (where: (r: Requirement) => boolean, from: string, to: string) => {
    const { r, pair } = clean(where);
    const changedGold = copy(gold);
    const changed = copy(recorded);
    const item = itemOf(changed, pair, r.nofo);
    item.text = item.text.replace(from, to);
    (changedGold.requirements as Requirement[]).find((x) => x.id === r.id)!.statement = item.text;
    return scoreSet("e3", changedGold, changed, SOURCES).codeBar;
  };

  it("fails when a deadline's month is changed, because a month name is not a number", () => {
    const bar = withText((q) => q.value?.kind === "deadline" && /\bOctober\b/.test(q.quote), "October", "November");
    expect(bar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });

  it("fails when a deadline takes its day from another date in the same quote", () => {
    const bar = withText((q) => q.value?.kind === "deadline" && /Opening Date: October 20, 2026 Closing Date/.test(q.quote), "November 19", "November 20");
    expect(bar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });

  it("fails when an award floor carries the ceiling's amount from the same quote", () => {
    const { r, pair } = clean((q) => q.value?.kind === "amount" && /minimum/i.test(q.statement) && /maximum/i.test(q.quote));
    const changed = copy(recorded);
    const item = itemOf(changed, pair, r.nofo);
    const ceiling = Math.max(...numbersOf(item.quote).map(Number)) * 100;
    item.value_json = JSON.stringify({ kind: "award_floor", amount_cents: ceiling, pct: null });
    expect(scoreSet("e3", gold, changed, SOURCES).codeBar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });

  it("fails when a share of total project costs is written as a share of the amount requested", () => {
    const { r, pair } = clean((q) => q.part === "eligibility" && q.value?.kind === "cost_share" && /total project costs/.test(q.quote));
    const changed = copy(recorded);
    const item = itemOf(changed, pair, r.nofo);
    item.value_json = JSON.stringify({ kind: "cost_share", rule: { required: true, share_pct: Number(numbersOf(item.quote)[0]) } });
    expect(scoreSet("e3", gold, changed, SOURCES).codeBar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });
});

describe("e4: rubric", () => {
  const { gold, recorded } = load("e4");
  type Criterion = { id: string; nofo: string; quote: string; points: number | null; weight_pct: number | null };
  const criteria = gold.criteria as Criterion[];

  it("reads 5 NOFOs", () => {
    expect(scoreSet("e4", gold, recorded, SOURCES).codeBar.detail.nofos).toBeGreaterThanOrEqual(5);
  });

  it("writes every gold weight in its criterion's quote", () => {
    for (const c of criteria) {
      for (const w of [c.points, c.weight_pct]) if (w !== null) expect(numbersOf(c.quote).map(Number), c.id).toContain(w);
    }
  });

  it("keeps every weight a quote states exact, and clears every planted wrong weight", () => {
    const { detail } = scoreSet("e4", gold, recorded, SOURCES).codeBar;
    expect(detail.weights_wrong).toBe(0);
    expect(detail.weights_stated).toBeGreaterThan(0);
    expect(detail.weights_exact).toBe(detail.weights_stated);
    expect(detail.planted).toBeGreaterThan(0);
    expect(detail.planted_caught).toBe(detail.planted);
    expect(detail.outcome_mismatch).toBe(0);
  });

  // Known gap: the checks read every number of a value against its quote, not which field it sits in
  it("fails when a criterion's points are written as its weight in percent", () => {
    const c = criteria.find((x) => x.points !== null && x.weight_pct === null)!;
    const pair = (gold.pairs as Pair[]).find((p) => p.criterion === c.id && p.case === "clean")!;
    const changed = copy(recorded);
    const item = itemOf(changed, pair, c.nofo);
    item.value_json = JSON.stringify({ points: null, weight_pct: c.points, parent_item_id: null, scored: true });
    expect(scoreSet("e4", gold, changed, SOURCES).codeBar).toMatchObject({ pass: false, detail: { weights_wrong: 1 } });
  });
});

describe("e1: citations", () => {
  const { gold, recorded } = load("e1");
  type Pair = { id: string; case: string; expected: string };

  it("finds every kept quote in the stored text and drops every changed digit", () => {
    const { detail } = scoreSet("e1", gold, recorded).codeBar;
    expect(detail.kept).toBeGreaterThan(0);
    expect(detail.kept_found).toBe(detail.kept);
    expect(detail.changed_digit).toBeGreaterThan(0);
    expect(detail.changed_digit_dropped).toBe(detail.changed_digit);
    expect(detail.outcome_mismatch).toBe(0);
  });

  it("fails when a changed digit is expected to be kept", () => {
    const changed = copy(gold);
    const pair = (changed.pairs as Pair[]).find((p) => p.case === "changed_digit_claim")!;
    pair.expected = "kept";
    expect(scoreSet("e1", changed, recorded).codeBar).toMatchObject({ pass: false, detail: { outcome_mismatch: 1 } });
  });
});

describe("e5: freshness", () => {
  const { gold, recorded } = load("e5");

  it("gives every pair its status and check-again flag, and shows no outdated rule as current", () => {
    const { detail } = scoreSet("e5", gold, recorded).codeBar;
    expect(detail.status_match).toBe(detail.pairs);
    expect(detail.check_again_match).toBe(detail.pairs);
    expect(detail.outdated_shown_current).toBe(0);
    expect(detail.store_fact_mismatch).toBe(0);
    expect(detail.superseded).toBeGreaterThan(0);
  });

  it("fails when the store holds a wrong effective date", () => {
    const wrong = copy(recorded);
    const row = (wrong.items as { version_label: string; effective_date: string | null }[]).find((r) => r.version_label === "NSF 24-1")!;
    row.effective_date = "2024-06-01"; // the guide took effect on 2024-05-20
    const { codeBar } = scoreSet("e5", gold, wrong);
    expect(codeBar.pass).toBe(false);
    expect(codeBar.detail.store_fact_mismatch).toBe(1);
    expect(codeBar.detail.outdated_shown_current).toBeGreaterThan(0);
  });
});

describe("e10: fact and inference", () => {
  const { gold, recorded } = load("e10");

  it("leaves no row that breaks the label checks, and drops exactly the planted breaks", () => {
    const { detail } = scoreSet("e10", gold, recorded).codeBar;
    expect(detail.rows_breaking).toBe(0);
    expect(detail.planted_breaks).toBeGreaterThan(0);
    expect(detail.planted_dropped).toBe(detail.planted_breaks);
    expect(detail.verdict_mismatch).toBe(0);
  });

  it("fails when a planted break is labelled clean", () => {
    const clean = copy(gold);
    const statement = (clean.statements as { breaks: string | null }[]).find((s) => s.breaks === "number_on_pattern")!;
    statement.breaks = null;
    expect(scoreSet("e10", clean, recorded).codeBar).toMatchObject({ pass: false, detail: { verdict_mismatch: 1 } });
  });
});
