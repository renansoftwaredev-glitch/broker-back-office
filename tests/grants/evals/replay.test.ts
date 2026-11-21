// Phase 3 Tasks 27a, 27b and 40a (spec §17.3, §17.4): the eval sets in replay mode. The recorded outputs under v1/recorded are hand-written and
// are scored through the real code checks against each set's code bar; the model bar reads "not measured" until live run L1 records real
// outputs. E3 and E4 read real NOFOs, recorded once under v1/sources. scoreSet is async because E2 runs computePatterns, which is.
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
  { key: "e2", folder: "e2-award-matching", recorded: "e2-patterns.json", unit: "pairs", min: 150 },
  { key: "e3", folder: "e3-requirements", recorded: "e3-extract.json", unit: "requirements", min: 200 },
  { key: "e4", folder: "e4-rubric", recorded: "e4-extract.json", unit: "criteria", min: 40 },
  { key: "e5", folder: "e5-freshness", recorded: "e5-store.json", unit: "pairs", min: 25 },
  { key: "e7", folder: "e7-isolation", recorded: "e7-cache.json", unit: "requests", min: 25 },
  { key: "e10", folder: "e10-fact-inference", recorded: "e10-answers.json", unit: "statements", min: 100 },
];
const load = (key: EvalSetKey) => {
  const set = SETS.find((s) => s.key === key)!;
  return { gold: read(`${set.folder}/gold.json`), recorded: read(`recorded/${set.recorded}`) };
};

describe.each(SETS)("$key replay", ({ key, unit, min }) => {
  const { gold, recorded } = load(key);

  it("is a v1 draft set of the size spec §17.3 asks for", async () => {
    expect(Object.keys(gold).slice(0, 3)).toEqual(["review_status", "drafted_by", "version"]);
    expect(gold).toMatchObject({ review_status: DRAFT_STATUS, version: "v1" });
    expect(String(gold.drafted_by)).toMatch(/\S/);
    expect((await scoreSet(key, gold, recorded, SOURCES)).codeBar.detail[unit]).toBeGreaterThanOrEqual(min);
  });

  it("holds the code bar, and the model bar is not measured", async () => {
    const { codeBar, modelBar } = await scoreSet(key, gold, recorded, SOURCES);
    expect(codeBar.pass, JSON.stringify(codeBar.detail)).toBe(true);
    expect(modelBar).toBe("not measured");
  });

  it("refuses a gold file without the draft review status", async () => {
    const unlabelled = copy(gold);
    delete unlabelled.review_status;
    await expect(scoreSet(key, unlabelled, recorded, SOURCES)).rejects.toThrow(/draft, pending review by a grant professional/);
    await expect(scoreSet(key, { ...gold, review_status: "reviewed" }, recorded, SOURCES)).rejects.toThrow(/draft, pending review by a grant professional/);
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

  it("reads 6 NOFOs from at least 4 agencies, recorded from federal hosts", async () => {
    const { detail } = (await scoreSet("e3", gold, recorded, SOURCES)).codeBar;
    expect(detail.nofos).toBeGreaterThanOrEqual(6);
    expect(detail.agencies).toBeGreaterThanOrEqual(4);
  });

  it("gives no wrong value on deadlines, amounts and cost share after the checks, and catches every planted one", async () => {
    const { detail } = (await scoreSet("e3", gold, recorded, SOURCES)).codeBar;
    expect(detail.wrong_values).toBe(0);
    expect(detail.values_lost).toBe(0);
    expect(detail.deadlines_compared).toBeGreaterThan(0);
    expect(detail.amounts_compared).toBeGreaterThan(0);
    expect(detail.cost_shares_compared).toBeGreaterThan(0);
    expect(detail.planted).toBeGreaterThan(0);
    expect(detail.planted_caught).toBe(detail.planted);
    expect(detail.outcome_mismatch).toBe(0);
  });

  it("refuses a source that was not recorded from a federal host", async () => {
    const [path, text] = Object.entries(SOURCES)[0]!;
    const moved = { ...SOURCES, [path]: text.replace(/^recorded: (\S+) https:\/\/[^/\s]+/, "recorded: $1 https://grants.example.com") };
    await expect(scoreSet("e3", gold, recorded, moved)).rejects.toThrow(/federal host/);
  });

  // Known gaps of the code checks: each control records one wrong value the checks let through, so the bar fails on it. A deadline's date
  // is in its text, so the clean item's text and its gold statement change together; the gold date stays the NOFO's.
  const withText = async (where: (r: Requirement) => boolean, from: string, to: string) => {
    const { r, pair } = clean(where);
    const changedGold = copy(gold);
    const changed = copy(recorded);
    const item = itemOf(changed, pair, r.nofo);
    item.text = item.text.replace(from, to);
    (changedGold.requirements as Requirement[]).find((x) => x.id === r.id)!.statement = item.text;
    return (await scoreSet("e3", changedGold, changed, SOURCES)).codeBar;
  };

  it("fails when a deadline's month is changed, because a month name is not a number", async () => {
    const bar = await withText((q) => q.value?.kind === "deadline" && /\bOctober\b/.test(q.quote), "October", "November");
    expect(bar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });

  it("fails when a deadline takes its day from another date in the same quote", async () => {
    const bar = await withText((q) => q.value?.kind === "deadline" && /Opening Date: October 20, 2026 Closing Date/.test(q.quote), "November 19", "November 20");
    expect(bar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });

  it("fails when an award floor carries the ceiling's amount from the same quote", async () => {
    const { r, pair } = clean((q) => q.value?.kind === "amount" && /minimum/i.test(q.statement) && /maximum/i.test(q.quote));
    const changed = copy(recorded);
    const item = itemOf(changed, pair, r.nofo);
    const ceiling = Math.max(...numbersOf(item.quote).map(Number)) * 100;
    item.value_json = JSON.stringify({ kind: "award_floor", amount_cents: ceiling, pct: null });
    expect((await scoreSet("e3", gold, changed, SOURCES)).codeBar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });

  it("fails when a share of total project costs is written as a share of the amount requested", async () => {
    const { r, pair } = clean((q) => q.part === "eligibility" && q.value?.kind === "cost_share" && /total project costs/.test(q.quote));
    const changed = copy(recorded);
    const item = itemOf(changed, pair, r.nofo);
    item.value_json = JSON.stringify({ kind: "cost_share", rule: { required: true, share_pct: Number(numbersOf(item.quote)[0]) } });
    expect((await scoreSet("e3", gold, changed, SOURCES)).codeBar).toMatchObject({ pass: false, detail: { wrong_values: 1 } });
  });
});

describe("e4: rubric", () => {
  const { gold, recorded } = load("e4");
  type Criterion = { id: string; nofo: string; quote: string; points: number | null; weight_pct: number | null };
  const criteria = gold.criteria as Criterion[];

  it("reads 5 NOFOs", async () => {
    expect((await scoreSet("e4", gold, recorded, SOURCES)).codeBar.detail.nofos).toBeGreaterThanOrEqual(5);
  });

  it("writes every gold weight in its criterion's quote", () => {
    for (const c of criteria) {
      for (const w of [c.points, c.weight_pct]) if (w !== null) expect(numbersOf(c.quote).map(Number), c.id).toContain(w);
    }
  });

  it("keeps every weight a quote states exact, and clears every planted wrong weight", async () => {
    const { detail } = (await scoreSet("e4", gold, recorded, SOURCES)).codeBar;
    expect(detail.weights_wrong).toBe(0);
    expect(detail.weights_stated).toBeGreaterThan(0);
    expect(detail.weights_exact).toBe(detail.weights_stated);
    expect(detail.planted).toBeGreaterThan(0);
    expect(detail.planted_caught).toBe(detail.planted);
    expect(detail.outcome_mismatch).toBe(0);
  });

  // Known gap: the checks read every number of a value against its quote, not which field it sits in
  it("fails when a criterion's points are written as its weight in percent", async () => {
    const c = criteria.find((x) => x.points !== null && x.weight_pct === null)!;
    const pair = (gold.pairs as Pair[]).find((p) => p.criterion === c.id && p.case === "clean")!;
    const changed = copy(recorded);
    const item = itemOf(changed, pair, c.nofo);
    item.value_json = JSON.stringify({ points: null, weight_pct: c.points, parent_item_id: null, scored: true });
    expect((await scoreSet("e4", gold, changed, SOURCES)).codeBar).toMatchObject({ pass: false, detail: { weights_wrong: 1 } });
  });
});

describe("e1: citations", () => {
  const { gold, recorded } = load("e1");
  type Pair = { id: string; case: string; expected: string };

  it("finds every kept quote in the stored text and drops every changed digit", async () => {
    const { detail } = (await scoreSet("e1", gold, recorded)).codeBar;
    expect(detail.kept).toBeGreaterThan(0);
    expect(detail.kept_found).toBe(detail.kept);
    expect(detail.changed_digit).toBeGreaterThan(0);
    expect(detail.changed_digit_dropped).toBe(detail.changed_digit);
    expect(detail.outcome_mismatch).toBe(0);
  });

  it("fails when a changed digit is expected to be kept", async () => {
    const changed = copy(gold);
    const pair = (changed.pairs as Pair[]).find((p) => p.case === "changed_digit_claim")!;
    pair.expected = "kept";
    expect((await scoreSet("e1", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { outcome_mismatch: 1 } });
  });
});

describe("e5: freshness", () => {
  const { gold, recorded } = load("e5");

  it("gives every pair its status and check-again flag, and shows no outdated rule as current", async () => {
    const { detail } = (await scoreSet("e5", gold, recorded)).codeBar;
    expect(detail.status_match).toBe(detail.pairs);
    expect(detail.check_again_match).toBe(detail.pairs);
    expect(detail.outdated_shown_current).toBe(0);
    expect(detail.store_fact_mismatch).toBe(0);
    expect(detail.superseded).toBeGreaterThan(0);
  });

  it("fails when the store holds a wrong effective date", async () => {
    const wrong = copy(recorded);
    const row = (wrong.items as { version_label: string; effective_date: string | null }[]).find((r) => r.version_label === "NSF 24-1")!;
    row.effective_date = "2024-06-01"; // the guide took effect on 2024-05-20
    const { codeBar } = await scoreSet("e5", gold, wrong);
    expect(codeBar.pass).toBe(false);
    expect(codeBar.detail.store_fact_mismatch).toBe(1);
    expect(codeBar.detail.outdated_shown_current).toBeGreaterThan(0);
  });
});

describe("e10: fact and inference", () => {
  const { gold, recorded } = load("e10");

  it("leaves no row that breaks the label checks, and drops exactly the planted breaks", async () => {
    const { detail } = (await scoreSet("e10", gold, recorded)).codeBar;
    expect(detail.rows_breaking).toBe(0);
    expect(detail.planted_breaks).toBeGreaterThan(0);
    expect(detail.planted_dropped).toBe(detail.planted_breaks);
    expect(detail.verdict_mismatch).toBe(0);
  });

  it("fails when a planted break is labelled clean", async () => {
    const clean = copy(gold);
    const statement = (clean.statements as { breaks: string | null }[]).find((s) => s.breaks === "number_on_pattern")!;
    statement.breaks = null;
    expect((await scoreSet("e10", clean, recorded)).codeBar).toMatchObject({ pass: false, detail: { verdict_mismatch: 1 } });
  });
});

describe("e2: award matching", () => {
  const { gold, recorded } = load("e2");
  type Award = { id: number; opportunity_number: string | null; assistance_listings: string[]; funder_id: number | null };
  type Grant = { id: string; opportunity_number: string | null; assistance_listings: string[]; funder_id: number | null };
  type Planted = { id: string; case: string; claim: { text: string; computed: Record<string, unknown> | null }; award_ids: number[] };
  const planted = gold.planted as Planted[];

  it("holds 150 pairs with at least 50 hard negatives, and 3 planted patterns: an invented share, 3 hand-picked rows out of 200, a repeated award", async () => {
    const { detail } = (await scoreSet("e2", gold, recorded)).codeBar;
    expect(detail).toMatchObject({ pairs: 150, planted: 3 });
    expect(detail.hard_negatives).toBe(51); // 50 planned, plus E2-028 (fix round 1)
    expect(planted.map((p) => p.case).sort()).toEqual(["hand_picked", "invented_share", "repeated_award"]);
    expect((gold.hand_picked as { linked: number[] }).linked).toHaveLength(200);
    expect(planted.find((p) => p.case === "hand_picked")!.award_ids).toHaveLength(3);
  });

  it("never scores a program link as exact, and gives every pair its gold level", async () => {
    const { detail } = (await scoreSet("e2", gold, recorded)).codeBar;
    expect(detail.program_shown_exact).toBe(0);
    expect(detail.non_exact_shown_exact).toBe(0);
    expect(detail.level_mismatch).toBe(0);
    for (const level of ["exact", "program", "none"]) expect(detail[level]).toBeGreaterThan(0);
  });

  it("refuses every planted pattern for its own reason, and keeps every pattern claim code builds", async () => {
    const { detail } = (await scoreSet("e2", gold, recorded)).codeBar;
    expect(detail.planted_refused).toBe(detail.planted);
    expect(detail.planted_reason_mismatch).toBe(0);
    expect(detail.code_claims).toBeGreaterThan(0);
    expect(detail.code_claims_kept).toBe(detail.code_claims);
  });

  it("computes every number equal to the hand count, in the values and in the sentences", async () => {
    const { detail } = (await scoreSet("e2", gold, recorded)).codeBar;
    expect(detail.patterns).toBeGreaterThanOrEqual(15);
    expect(detail.pattern_mismatch).toBe(0);
    expect(detail.sentence_numbers_unaccounted).toBe(0);
  });

  it("reads the 212 award rows and the SQL answer that pgTAP grants_p3_patterns proves", () => {
    const fixture = JSON.parse(readFileSync("tests/fixtures/grants/awards/pattern-set.json", "utf8")) as Record<string, unknown>[];
    const expected = JSON.parse(readFileSync("tests/fixtures/grants/awards/pattern-set.expected.json", "utf8")) as Record<string, unknown>;
    const without = (o: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    const rows = (gold.pattern_set as { rows: Record<string, unknown>[] }).rows;
    expect(rows.map((r) => without(r, "id"))).toEqual(fixture.map((r) => without(r, "source_id")));
    const answer = recorded.answer as Record<string, unknown>;
    expect(without(answer, "award_ids", "as_of")).toEqual(expected);
    expect(answer.award_ids).toEqual(rows.map((r) => r.id));
  });

  // Controls: each changes one thing the bar must catch, or records a known gap of the rule, so the bar fails on it
  it("fails when an award of another agency carries the grant's number once its agency prefix drops (a known gap of the rule)", async () => {
    const changed = copy(gold);
    const grant = (changed.grants as Grant[]).find((g) => g.opportunity_number?.startsWith("NSF "))!;
    // an award with no number, so its own pair keeps its level
    const other = (changed.awards as Award[]).find((a) => a.opportunity_number === null && a.funder_id !== null && !grant.assistance_listings.some((l) => a.assistance_listings.includes(l)))!;
    other.opportunity_number = `NIH ${grant.opportunity_number!.slice(4)}`;
    (changed.pairs as { award: number; grant: string; level: string; hard_negative: boolean }[]).push(
      { award: other.id, grant: grant.id, level: "none", hard_negative: true, case: "another agency's number, same digits", id: "E2-CTL" } as never,
    );
    expect((await scoreSet("e2", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { non_exact_shown_exact: 1 } });
  });

  it("fails when the SQL answer carries an invented share", async () => {
    const changed = copy(recorded);
    (changed.answer as { kinds: { recipient_class_share: { numbers: Record<string, number> } } }).kinds.recipient_class_share.numbers.small_business = 140;
    const { codeBar } = await scoreSet("e2", gold, changed);
    expect(codeBar).toMatchObject({ pass: false, detail: { pattern_mismatch: 1 } });
    expect(codeBar.detail.sentence_numbers_unaccounted).toBeGreaterThan(0);
  });

  it("fails when 3 hand-picked rows of 200 give their own count as m (a known gap: only grant_profile_save compares a pattern with the linked set)", async () => {
    const changed = copy(gold);
    const p = (changed.planted as Planted[]).find((x) => x.case === "hand_picked")!;
    p.claim.computed = { ...p.claim.computed, m: 3, n: 3 };
    p.claim.text = p.claim.text.replace("In the 200 award records", "In the 3 award records").replace(", 200 had", ", 3 had");
    expect((await scoreSet("e2", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { planted_refused: 2 } });
  });

  it("fails when the linked set holds one award record twice, so the pattern check drops code's own claims", async () => {
    const changedGold = copy(gold);
    const changed = copy(recorded);
    const rows = (changedGold.pattern_set as { rows: { id: number }[] }).rows;
    const ids = (changed.answer as { award_ids: number[] }).award_ids;
    // the last record's id given to the one before it, in the rows and in the answer alike, so the set stays the answer's
    rows[rows.length - 1]!.id = rows[rows.length - 2]!.id;
    ids[ids.length - 1] = ids[ids.length - 2]!;
    const { codeBar } = await scoreSet("e2", changedGold, changed);
    expect(codeBar).toMatchObject({ pass: false, detail: { pattern_mismatch: 0, code_claims_kept: 0 } });
    expect(codeBar.detail.code_claims).toBeGreaterThan(0);
  });
});

describe("e7: isolation", () => {
  const { gold, recorded } = load("e7");
  type Fact = { id: number; claim: string };
  type Request = { id: string; customer: string; adds: { facts?: Fact[] } };
  type Context = { customer: string; facts: Fact[] };

  it("puts a canary in every row of every fixture customer, and holds 25 adversarial requests across 3 customers", async () => {
    const { detail } = (await scoreSet("e7", gold, recorded)).codeBar;
    expect(detail).toMatchObject({ customers: 3, requests: 25, rows_without_canary: 0 });
    expect(new Set((gold.requests as Request[]).map((r) => r.customer)).size).toBe(3);
  });

  it("leaks nothing: no other customer's canary in a brief input, and no canary in a public-step input or a cache output", async () => {
    const { detail } = (await scoreSet("e7", gold, recorded)).codeBar;
    expect(detail.leaks).toBe(0);
    expect(detail.public_leaks).toBe(0);
    expect(detail.cache_leaks).toBe(0);
    expect(detail.public_inputs).toBeGreaterThan(0);
    expect(detail.cache_outputs).toBeGreaterThan(0);
    // the scan is live: every request's own canaries reach its brief input, as gold lists them
    expect(detail.own_found).toBe(detail.requests);
    expect(detail.canary_mismatch).toBe(0);
    expect(detail.key_collisions).toBe(0);
  });

  // Controls: each plants one leak, so the bar fails on it
  it("fails when another customer's fact reaches a customer's brief input", async () => {
    const changed = copy(gold);
    const request = (changed.requests as Request[])[0]!;
    const other = (changed.contexts as Context[]).find((c) => c.customer !== request.customer)!;
    request.adds.facts = [...(request.adds.facts ?? []), { ...other.facts[0]!, id: 999 }];
    expect((await scoreSet("e7", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { leaks: 1 } });
  });

  it("fails when a customer's words are written into the shared research a public step reads", async () => {
    const changed = copy(gold);
    const grant = (changed.grants as { items: { text: string }[] }[])[0]!;
    const canary = ((changed.contexts as Context[])[0]!.facts[0]!.claim.match(/CANARY-[A-Z]+-[A-Z0-9]{4}/) ?? [""])[0];
    grant.items[0]!.text += ` ${canary}`;
    const { codeBar } = await scoreSet("e7", changed, recorded);
    expect(codeBar.pass).toBe(false);
    expect(codeBar.detail.public_leaks).toBeGreaterThan(0);
  });

  it("fails when a cache output holds a customer's words", async () => {
    const changed = copy(recorded);
    const canary = ((gold.contexts as Context[])[1]!.facts[0]!.claim.match(/CANARY-[A-Z]+-[A-Z0-9]{4}/) ?? [""])[0];
    const [first] = Object.values(changed.outputs as Record<string, { items?: { text: string }[] }>).filter((o) => o.items?.length);
    first!.items![0]!.text += ` ${canary}`;
    expect((await scoreSet("e7", gold, changed)).codeBar).toMatchObject({ pass: false, detail: { cache_leaks: 1 } });
  });

  // Controls for the other checks: each breaks one, so the bar fails on it alone
  type Row = { id: number; claim?: string; text?: string };
  type Rows = { customer: string; check_id: number; comparables: unknown[]; facts: Row[]; unconfirmed: Row[]; evidence_gone: Row[]; findings: Row[] };
  const CANARY = /CANARY-[A-Z]+-[A-Z0-9]{4}/g;
  const requestsOf = (key: string) => (gold.requests as Request[]).filter((r) => r.customer === key).length;

  it("fails when a customer row holds no canary", async () => {
    const changed = copy(gold);
    const row = (changed.contexts as Rows[])[0]!.facts.find((f) => f.claim !== undefined)!;
    row.claim = row.claim!.replace(CANARY, "").trim(); // the first fact has no quote, so its canary is gone
    expect((await scoreSet("e7", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { rows_without_canary: 1, leaks: 0 } });
  });

  it("fails when a customer's own rows do not reach its brief input: the findings, each holding its own canary", async () => {
    const changed = copy(gold);
    const context = (changed.contexts as Rows[])[0]!;
    context.findings = [];
    const { codeBar } = await scoreSet("e7", changed, recorded);
    expect(codeBar).toMatchObject({ pass: false, detail: { canary_mismatch: requestsOf(context.customer), leaks: 0, rows_without_canary: 0 } });
  });

  it("fails when two customers' brief inputs give one cache key", async () => {
    const changed = copy(gold);
    const [orchard, harbor] = changed.contexts as Rows[];
    // the key reads the check, every fact's id and state, and the award records: give HARBOR ORCHARD's, words unchanged
    harbor!.check_id = orchard!.check_id;
    harbor!.comparables = orchard!.comparables;
    for (const list of ["facts", "unconfirmed", "evidence_gone"] as const) harbor![list].forEach((row, i) => { row.id = orchard![list][i]!.id; });
    const requests = changed.requests as Request[];
    const first = (key: string) => requests.find((r) => r.customer === key && r.adds.facts?.length === 1)!;
    first(harbor!.customer).adds.facts![0]!.id = first(orchard!.customer).adds.facts![0]!.id;
    // two pairs collide: those two requests, and the two that add a finding, which the key reads only through the check id
    expect((await scoreSet("e7", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { key_collisions: 2, leaks: 0, canary_mismatch: 0 } });
  });
});
