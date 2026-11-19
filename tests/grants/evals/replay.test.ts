// Phase 3 Task 27a (spec §17.3, §17.4): the eval sets in replay mode. The recorded outputs under v1/recorded are hand-written and are scored
// through the real code checks against each set's code bar; the model bar reads "not measured" until live run L1 records real outputs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DRAFT_STATUS, type EvalSetKey, scoreSet } from "./score";

const V1 = "tests/grants/evals/v1";
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(`${V1}/${path}`, "utf8"));
const copy = <T>(x: T): T => structuredClone(x);

// each set: its folder, its recorded outputs, what it counts and the smallest size spec §17.3 allows
const SETS: { key: EvalSetKey; folder: string; recorded: string; unit: string; min: number }[] = [
  { key: "e1", folder: "e1-citations", recorded: "e1-extract.json", unit: "pairs", min: 75 },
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
    expect(scoreSet(key, gold, recorded).codeBar.detail[unit]).toBeGreaterThanOrEqual(min);
  });

  it("holds the code bar, and the model bar is not measured", () => {
    const { codeBar, modelBar } = scoreSet(key, gold, recorded);
    expect(codeBar.pass, JSON.stringify(codeBar.detail)).toBe(true);
    expect(modelBar).toBe("not measured");
  });

  it("refuses a gold file without the draft review status", () => {
    const unlabelled = copy(gold);
    delete unlabelled.review_status;
    expect(() => scoreSet(key, unlabelled, recorded)).toThrow(/draft, pending review by a grant professional/);
    expect(() => scoreSet(key, { ...gold, review_status: "reviewed" }, recorded)).toThrow(/draft, pending review by a grant professional/);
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
