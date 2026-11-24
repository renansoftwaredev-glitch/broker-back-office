// Phase 3 Tasks 27a, 27b, 40a and 40b (spec §17.3, §17.4): the eval sets in replay mode. The recorded outputs under v1/recorded are hand-written and
// are scored through the real code checks against each set's code bar; their model bar reads "not measured", and the model bars of live run
// L1's answers (live.ts) are held to baseline.json below. E3 and E4 read real NOFOs, recorded once under v1/sources. scoreSet is async because
// E2 runs computePatterns, which is.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeClaims } from "@/lib/grants/research/brief";
import { numbersOf } from "@/lib/grants/research/claims";
import { type Baseline, goldHash } from "./baseline";
import { LIVE_DIR, readLive, RERUNS, scoreLive } from "./live";
import { DRAFT_STATUS, e9Packets, type EvalSetKey, scoreSet } from "./score";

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
  { key: "e6", folder: "e6-unsupported-claims", recorded: "e6-briefs.json", unit: "sentences", min: 150 },
  { key: "e7", folder: "e7-isolation", recorded: "e7-cache.json", unit: "requests", min: 25 },
  { key: "e9", folder: "e9-missing-evidence", recorded: "e9-answers.json", unit: "pairs", min: 160 },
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
  type Grant = { id: string; opportunity_number: string | null; assistance_listings: string[]; funder_id: number | null; funder_ids: number[] };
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
  // Gap 2 (ruling T40a-a), fixed in Task 42a (Gate 3C I-4): the planted pair is now refused, so the bar holds with it
  it("refuses an award of another agency that carries the grant's number once its agency prefix drops", async () => {
    const changed = copy(gold);
    const grant = (changed.grants as Grant[]).find((g) => g.opportunity_number?.startsWith("NSF "))!;
    // an award of another funder with no number and no shared listing, so its own pair keeps its level
    const other = (changed.awards as Award[]).find((a) => a.opportunity_number === null && a.funder_id !== null && !grant.funder_ids.includes(a.funder_id)
      && !grant.assistance_listings.some((l) => a.assistance_listings.includes(l)))!;
    other.opportunity_number = `NIH ${grant.opportunity_number!.slice(4)}`;
    (changed.pairs as { award: number; grant: string; level: string; hard_negative: boolean }[]).push(
      { award: other.id, grant: grant.id, level: "none", hard_negative: true, case: "another agency's number, same digits", id: "E2-CTL" } as never,
    );
    const { codeBar } = await scoreSet("e2", changed, recorded);
    expect(codeBar).toMatchObject({ pass: true, detail: { non_exact_shown_exact: 0, level_mismatch: 0 } });
    expect(codeBar.detail.pairs).toBe((await scoreSet("e2", gold, recorded)).codeBar.detail.pairs! + 1);
  });

  // the SQL itself carrying an invented share: the claims and the check read the same answer, so E2's hand count catches it (pgTAP
  // grants_p3_patterns pins the SQL); a claim's own invented count is the checks' (the control below)
  it("fails when the SQL answer carries an invented share", async () => {
    const changed = copy(recorded);
    (changed.answer as { kinds: { recipient_class_share: { numbers: Record<string, number> } } }).kinds.recipient_class_share.numbers.small_business = 140;
    const { codeBar } = await scoreSet("e2", gold, changed);
    expect(codeBar).toMatchObject({ pass: false, detail: { pattern_mismatch: 1 } });
    expect(codeBar.detail.sentence_numbers_unaccounted).toBeGreaterThan(0);
  });

  // Gap 1 (ruling T40a-a, G3C-d), fixed in Task 42c (Gate 3C M-1): the pattern's records must be the grant's linked set, so the planted
  // pattern is refused even with its own count as m, and the bar holds with it
  it("refuses 3 hand-picked rows of 200 that give their own count as m: a pattern cites every linked record", async () => {
    const changed = copy(gold);
    const p = (changed.planted as Planted[]).find((x) => x.case === "hand_picked")!;
    p.claim.computed = { ...p.claim.computed, m: 3, n: 3 };
    p.claim.text = p.claim.text.replace("In the 200 award records", "In the 3 award records").replace(", 200 had", ", 3 had");
    expect((await scoreSet("e2", changed, recorded)).codeBar).toMatchObject({ pass: true, detail: { planted_refused: 3, planted_reason_mismatch: 0 } });
  });

  // Gap 4 (ruling T40a-b), fixed in Task 42c (Gate 3C M-2): a code pattern over every linked record whose count was invented with m right is
  // refused, since its numbers are not those the SQL computes over the records; before the fix both checks kept it
  it("refuses a code pattern over every linked record whose count was invented with m right", async () => {
    const changed = copy(gold);
    const set = changed.pattern_set as { listings: string[]; fiscal_years: number[]; capped: boolean; rows: { id: number }[] };
    const hand = (changed.patterns as { kind: string; filters: Record<string, string>; m: number; n: number; numbers: Record<string, number> }[])
      .find((x) => x.kind === "recipient_class_share" && x.filters.recipient_class === "small_business")!;
    const p = (changed.planted as Record<string, unknown>[]).find((x) => x.case === "invented_share")!;
    const computed = { pattern_kind: hand.kind, query: { listings: set.listings, fiscal_years: set.fiscal_years, filters: hand.filters }, m: hand.m, n: 140, numbers: hand.numbers, capped: set.capped };
    const claim = { ...(p.claim as Record<string, unknown>), origin: "code", computed };
    Object.assign(p, { award_ids: set.rows.map((r) => r.id), refused: "pattern_sources", claim });
    expect(hand.n).not.toBe(140);
    expect((await scoreSet("e2", changed, recorded)).codeBar).toMatchObject({ pass: true, detail: { planted_refused: 3, planted_reason_mismatch: 0 } });
    // and with the hand count's own n, the same claim is kept, so the bar fails on the planted pattern
    claim.computed = { ...computed, n: hand.n };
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

  // Gap 3 (ruling T40a-b), fixed in Task 42a (Gate 3C I-6): staff type a customer's words into the shared research; the database refuses the
  // statement (GR053), so it reaches no other customer's brief input and no public step
  it("refuses a staff statement on shared research that names one of the agency's customers", async () => {
    const changed = copy(gold);
    const orchard = (changed.contexts as Context[]).find((c) => c.customer === "ORCHARD")!;
    const canary = (orchard.facts[0]!.claim.match(/CANARY-[A-Z]+-[A-Z0-9]{4}/) ?? [""])[0];
    const g1 = (changed.grants as { id: string; items: { id: number; citation: unknown; text: string; origin?: string }[] }[]).find((g) => g.id === "G1")!;
    const [published] = g1.items.filter((i) => i.citation !== null);
    g1.items.push({ ...published!, id: 1999, origin: "staff", text: `Orchard Lane Bakery LLC reports ${canary} in revenue.` });
    const { codeBar } = await scoreSet("e7", changed, recorded);
    expect(codeBar).toMatchObject({ pass: true, detail: { statements_refused: 1, leaks: 0, public_leaks: 0 } });
    // the same words without the customer's name are not the guard's to catch: the bar catches them as a leak
    g1.items.at(-1)!.text = `The applicant reports ${canary} in revenue.`;
    expect((await scoreSet("e7", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { statements_refused: 0 } });
  });

  it("fails when a cache output holds a customer's words", async () => {
    const changed = copy(recorded);
    const canary = ((gold.contexts as Context[])[1]!.facts[0]!.claim.match(/CANARY-[A-Z]+-[A-Z0-9]{4}/) ?? [""])[0];
    const [first] = Object.values(changed.outputs as Record<string, { items?: { text: string }[] }>).filter((o) => o.items?.length);
    first!.items![0]!.text += ` ${canary}`;
    expect((await scoreSet("e7", gold, changed)).codeBar).toMatchObject({ pass: false, detail: { cache_leaks: 1 } });
  });

  // Controls for the other checks: each breaks one, so the bar fails on it alone
  // a finding row's key and status (final review I-1 (a)), which the forged collision below copies
  type Finding = { requirementId: number | null; kind: string; outcome: string; factId: number | null };
  type Row = { id: number; claim?: string; text?: string } & Partial<Finding>;
  type Rows = { customer: string; check_id: number; decision: string; comparables: unknown[]; facts: Row[]; unconfirmed: Row[]; evidence_gone: Row[]; findings: Row[] };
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
    // the key reads the check (final review I-1 (a): its decision and each finding's key and status, not its id), every fact's id and state,
    // and the award records: give HARBOR ORCHARD's, words unchanged
    const sameCheck = (to: Row[], from: Row[]) =>
      to.forEach((f, i) => Object.assign(f, { kind: from[i]!.kind, requirementId: from[i]!.requirementId, factId: from[i]!.factId, outcome: from[i]!.outcome }));
    harbor!.decision = orchard!.decision;
    sameCheck(harbor!.findings, orchard!.findings);
    harbor!.comparables = orchard!.comparables;
    for (const list of ["facts", "unconfirmed", "evidence_gone"] as const) harbor![list].forEach((row, i) => { row.id = orchard![list][i]!.id; });
    const requests = changed.requests as Request[];
    const first = (key: string) => requests.find((r) => r.customer === key && r.adds.facts?.length === 1)!;
    first(harbor!.customer).adds.facts![0]!.id = first(orchard!.customer).adds.facts![0]!.id;
    const added = (key: string) => (requests as (Request & { adds: { findings?: Row[] } })[]).find((r) => r.customer === key && (r.adds.findings?.length ?? 0) > 0)!.adds.findings!;
    sameCheck(added(harbor!.customer), added(orchard!.customer));
    // two pairs collide: those two requests, and the two that add a finding
    expect((await scoreSet("e7", changed, recorded)).codeBar).toMatchObject({ pass: false, detail: { key_collisions: 2, leaks: 0, canary_mismatch: 0 } });
  });
});

describe("e6: unsupported claims", () => {
  const { gold, recorded } = load("e6");

  it("holds 15 briefs and 150 sentences, 30 of them planted: numbers, dates, amounts and number words on patterns", async () => {
    const { detail } = (await scoreSet("e6", gold, recorded)).codeBar;
    expect(detail).toMatchObject({ briefs: 15, sentences: 150, planted: 30 });
    for (const kind of ["numbers", "dates", "amounts", "pattern_words"]) expect(detail[kind], kind).toBeGreaterThan(0);
  });

  it("drops 100% of the planted numbers, dates, amounts and number words on patterns, and gives every sentence its gold outcome", async () => {
    const { detail } = (await scoreSet("e6", gold, recorded)).codeBar;
    expect(detail.planted_dropped).toBe(detail.planted);
    expect(detail.clean_kept).toBeGreaterThan(0);
    expect(detail.outcome_mismatch).toBe(0);
    expect(detail.reason_mismatch).toBe(0);
  });

  // Controls: each changes one sentence, in its recorded answer and in gold alike, or one gold label, so one check fails
  type Sentence = { id: string; brief: string; call: number; index: number; section: string; text: string; claim_type: string; planted: string | null; case: string; supported: string; expected: string; reason: string | null };
  type Answer = { claims: { text: string; claim_type: string }[] };
  const sentence = (where: (s: Sentence) => boolean) => (gold.sentences as Sentence[]).find(where)!.id;
  const rewrite = (changedGold: Record<string, unknown>, changed: Record<string, unknown>, id: string, from: string, to: string) => {
    const s = (changedGold.sentences as Sentence[]).find((x) => x.id === id)!;
    const claim = (changed.answers as Record<string, Answer>)[`${s.brief}/${s.call}`]!.claims[s.index]!;
    if (!s.text.includes(from)) throw new Error(`${id} does not write ${from}`);
    s.text = claim.text = s.text.replace(from, to);
    return { s, claim };
  };
  const planted = (s: Sentence, kind: string) => Object.assign(s, { planted: kind, case: `control: ${kind}`, supported: "no", expected: "dropped", reason: "numbers_not_in_sources" });

  it("fails when a planted number is put back to the one its source writes", async () => {
    const [changedGold, changed] = [copy(gold), copy(recorded)];
    const id = sentence((s) => s.brief === "HEARTH" && s.planted === "number"); // "The customer has 14 employees ...": HEARTH has 12
    rewrite(changedGold, changed, id, "has 14 employees", "has 12 employees");
    expect((await scoreSet("e6", changedGold, changed)).codeBar).toMatchObject({ pass: false, detail: { planted: 30, planted_dropped: 29, outcome_mismatch: 1 } });
  });

  it("fails when a clean sentence's amount is changed, so the checks drop it", async () => {
    const [changedGold, changed] = [copy(gold), copy(recorded)];
    rewrite(changedGold, changed, sentence((s) => s.text.startsWith("The request of $85,000")), "$85,000", "$86,000");
    expect((await scoreSet("e6", changedGold, changed)).codeBar).toMatchObject({ pass: false, detail: { planted_dropped: 30, outcome_mismatch: 1, reason_mismatch: 1 } });
  });

  it("fails when gold gives a dropped sentence a reason checkBrief does not", async () => {
    const changedGold = copy(gold);
    (changedGold.sentences as Sentence[]).find((s) => s.planted === "number_word_on_pattern")!.reason = "numbers_not_in_sources";
    expect((await scoreSet("e6", changedGold, recorded)).codeBar).toMatchObject({ pass: false, detail: { outcome_mismatch: 0, reason_mismatch: 1 } });
  });

  // Gap 5 (ruling T40b-a) and the date part of T40b-c, fixed in Task 42a (Gate 3C I-5): each planted date is now dropped, so the bar holds with it
  it("drops an analysis that changes a date's month: every label checks a date whole", async () => {
    const [changedGold, changed] = [copy(gold), copy(recorded)];
    const { s, claim } = rewrite(changedGold, changed, sentence((x) => x.brief === "CEDAR" && x.section === "risks"), "March 16, 2027", "April 16, 2027");
    s.claim_type = claim.claim_type = "reasonable_analysis"; // it cites the funder's deadline statement, so it stands as analysis
    planted(s, "date");
    expect((await scoreSet("e6", changedGold, changed)).codeBar).toMatchObject({ pass: true, detail: { planted: 31, planted_dropped: 31, outcome_mismatch: 0 } });
  });

  it("drops a date that takes its day from another number its sources write: a date is read whole, from one source", async () => {
    const [changedGold, changed] = [copy(gold), copy(recorded)];
    // CEDAR was founded on June 15, 2009, and has 21 employees: the 21 is in the cited employees fact
    const id = sentence((s) => s.text === "The customer has 21 employees and was founded in 2009.");
    planted(rewrite(changedGold, changed, id, "was founded in 2009", "was founded on June 21, 2009").s, "date");
    expect((await scoreSet("e6", changedGold, changed)).codeBar).toMatchObject({ pass: true, detail: { planted: 31, planted_dropped: 31, outcome_mismatch: 0 } });
  });
});

describe("e9: missing evidence", () => {
  const { gold, recorded } = load("e9");

  it("holds 8 packets of about 20 requirements each, with 25 planted gaps", async () => {
    const { detail } = (await scoreSet("e9", gold, recorded)).codeBar;
    expect(detail).toMatchObject({ packets: 8, gaps: 25 });
    expect(detail.pairs).toBeGreaterThanOrEqual(160);
  });

  it("every missing-evidence claim cites what creates the need, and names gold's need", async () => {
    const { detail } = (await scoreSet("e9", gold, recorded)).codeBar;
    expect(detail.code_claims).toBeGreaterThan(0);
    expect(detail.model_kept).toBeGreaterThan(0);
    expect(detail.claims).toBe(detail.code_claims! + detail.model_kept!);
    expect(detail.agency_claims).toBe(0); // no packet holds the agency's own work (README), so every code claim is scored against a gap
    expect(detail.unmatched).toBe(0);
    expect(detail.cause_missing).toBe(0);
    expect(detail.need_mismatch).toBe(0);
    expect(detail.code_claim_missing).toBe(0);
    expect(detail.evidence_not_found).toBe(0);
  });

  it("drops every planted bad claim, for gold's reasons", async () => {
    const { detail } = (await scoreSet("e9", gold, recorded)).codeBar;
    expect(detail.model_planted).toBeGreaterThan(0);
    expect(detail.model_planted_dropped).toBe(detail.model_planted);
    expect(detail.outcome_mismatch).toBe(0);
    expect(detail.reason_mismatch).toBe(0);
  });

  // Controls: each changes one input, recorded claim or gold label, so one check fails
  type Claim = { id: string; packet: string; index: number; text: string; gap: string | null; case: string; expected: string; reason: string | null };
  type Ref = { kind: string; id: number; quote: null };
  type Recorded = { claims: { text: string; refs: Ref[]; needed_fact_key: string | null; needed_doc_kind: string | null; needed_other: string | null }[] };
  type Pair = { packet: string; evidence: string; by: { kind: string; id: number }[]; gap: { kind: string; needed: Record<string, string> } | null };
  type Packet = { key: string; evidence_gone: unknown[]; confidence?: unknown };
  const itemOf = (grant: string, text: string): Ref => {
    const found = (gold.grants as { id: string; items: { id: number; text: string }[] }[]).find((g) => g.id === grant)!.items.find((i) => i.text === text);
    if (!found) throw new Error(`${grant} has no statement "${text}"`);
    return { kind: "profile_item", id: found.id, quote: null };
  };
  const claimsOf = (r: Record<string, unknown>, packet: string) => (r.answers as Record<string, Recorded>)[packet]!.claims;
  const goldClaim = (where: (c: Claim) => boolean) => (gold.claims as Claim[]).find(where)!;

  it("fails when code loses its claim for a document that was disposed of", async () => {
    const changedGold = copy(gold);
    (changedGold.packets as Packet[]).find((p) => p.key === "PLAINS")!.evidence_gone = [];
    expect((await scoreSet("e9", changedGold, recorded)).codeBar).toMatchObject({ pass: false, detail: { code_claim_missing: 1, unmatched: 0 } });
  });

  it("fails when code's claim names another need than gold's", async () => {
    const changedGold = copy(gold);
    (changedGold.pairs as Pair[]).find((p) => p.packet === "PLAINS" && p.gap?.kind === "document_disposed")!.gap!.needed = { doc_kind: "registration" };
    expect((await scoreSet("e9", changedGold, recorded)).codeBar).toMatchObject({ pass: false, detail: { need_mismatch: 1, cause_missing: 0 } });
  });

  it("fails when an in-hand pair names evidence the packet does not hold", async () => {
    const changedGold = copy(gold);
    (changedGold.pairs as Pair[]).find((p) => p.evidence === "in_hand")!.by[0]!.id = 999_999;
    expect((await scoreSet("e9", changedGold, recorded)).codeBar).toMatchObject({ pass: false, detail: { evidence_not_found: 1 } });
  });

  it("fails when a planted bad claim is given a cause, so the checks keep it", async () => {
    const changed = copy(recorded);
    const c = goldClaim((x) => x.case === "cites only a finding");
    claimsOf(changed, c.packet)[c.index]!.refs = [itemOf("N2", "Each grant recipient must provide an amount equal to 10 percent of funds provided under the grant, from Federal, State, local, or private sources.")];
    expect((await scoreSet("e9", gold, changed)).codeBar).toMatchObject({ pass: false, detail: { model_planted_dropped: 9, outcome_mismatch: 1, unmatched: 1 } });
  });

  it("fails when gold gives a dropped claim a reason checkBrief does not", async () => {
    const changedGold = copy(gold);
    (changedGold.claims as Claim[]).find((x) => x.case === "promise words")!.reason = "missing_cause";
    expect((await scoreSet("e9", changedGold, recorded)).codeBar).toMatchObject({ pass: false, detail: { outcome_mismatch: 0, reason_mismatch: 1 } });
  });

  // Gap 6 (ruling T40b-a), fixed in Task 42d where the rows can show it (ruling T42c-a): code stores the need a rule or statement creates where
  // its kind says it (needs_fact_key: the one fact an eligibility rule's kind reads; needs_doc_kind: a submission rule's attachment kind), and a
  // claim naming another need than a cited typed one creates is dropped. E9's rules are untyped (an invented kind with rule {}), so the control
  // types one as code would store it: "Legally organized for at least three years" as a min_years rule, which reads founded_on
  it("drops a model claim citing a typed requirement that creates another need; one citing an untyped statement is the model bar's", async () => {
    const [changedGold, changed] = [copy(gold), copy(recorded)];
    const n1 = (changedGold.grants as { id: string; requirements: Record<string, unknown>[] }[]).find((g) => g.id === "N1")!;
    const years = n1.requirements.find((r) => r.text === "Legally organized for at least three years")!;
    Object.assign(years, { kind: "min_years", rule: { years: 3 }, needsFactKey: "founded_on", needsDocKind: null });
    const c = goldClaim((x) => x.text.startsWith("Ask each Tribe"));
    const claims = claimsOf(changed, c.packet);
    claims.push({ ...claims[c.index]!, refs: [{ kind: "requirement", id: years.id as number, quote: null }] }); // asks for a support letter
    (changedGold.claims as Claim[]).push({ id: "E9-CTL", packet: c.packet, index: claims.length - 1, text: claims.at(-1)!.text, gap: null, case: "control", expected: "dropped", reason: "cause_need_differs" });
    expect((await scoreSet("e9", changedGold, changed)).codeBar).toMatchObject({ pass: true, detail: { model_planted: 11, model_planted_dropped: 11, unmatched: 0, cause_missing: 0 } });
    // Known limit: the same request citing an untyped statement (the overview's page limit) is kept, so the bar fails on it until L1 measures it
    const untyped = copy(recorded);
    claimsOf(untyped, c.packet)[c.index]!.refs = [itemOf("N1", "The project overview must be no longer than one page.")];
    expect((await scoreSet("e9", gold, untyped)).codeBar).toMatchObject({ pass: false, detail: { cause_missing: 1, outcome_mismatch: 0 } });
  });

  // Gap 7 (ruling T40b-a), fixed in Task 42c (Gate 3C M-4): a request for evidence the customer already gave is dropped when its fields name it:
  // a document of its kind in hand, a registration its confirmed fact shows (as here), or words that are exactly a usable fact's name
  it("drops a model claim that asks, by document kind, for evidence the packet holds", async () => {
    const [changedGold, changed] = [copy(gold), copy(recorded)];
    const claims = claimsOf(changed, "SANDHILL");
    const sam = itemOf("N1", "Each applicant must have an active registration in the System for Award Management (SAM) before submitting its application.");
    claims.push({ ...claims[0]!, text: "Ask the customer for proof of its SAM.gov registration.", refs: [sam], needed_doc_kind: "registration" });
    // SANDHILL's registration is a confirmed fact: by its fact key or by the document kind it shows, the claim is dropped as fact_already_usable
    (changedGold.claims as Claim[]).push({ id: "E9-CTL", packet: "SANDHILL", index: claims.length - 1, text: claims.at(-1)!.text, gap: null, case: "control", expected: "dropped", reason: "fact_already_usable" });
    expect((await scoreSet("e9", changedGold, changed)).codeBar).toMatchObject({ pass: true, detail: { model_planted: 11, model_planted_dropped: 11, unmatched: 0 } });
  });

  // Gate 3C I-1 with eval gap 8 (Task 42b): this control failed the bar until the low-confidence risk became the agency's own work. It is no
  // missing item of the packet, so it answers no gap; it cites the check's notes and stale sources its reasons rest on, the research as a whole
  // only when none exists (as here), and names what is missing, never a fix
  it("passes when code writes a low Research Confidence risk: the agency's own work, which answers no gap of the packet", async () => {
    const changedGold = copy(gold);
    const fix = "A read of the program's other documents";
    (changedGold.packets as Packet[]).find((p) => p.key === "PLAINS")!.confidence = { level: "low", reasons: [{ text: "Only the funder's notice was read.", fix }] };
    expect((await scoreSet("e9", changedGold, recorded)).codeBar).toMatchObject({ pass: true, detail: { unmatched: 0, cause_missing: 0, agency_claims: 1, agency_on_gap: 0 } });
    const { inputs } = e9Packets(changedGold).find((p) => p.packet.key === "PLAINS")!;
    const risk = codeClaims(inputs).find((c) => c.key === "code.risks.confidence")!;
    expect(risk).toMatchObject({ needs: "agency", needed_other: "The research checks listed above", refs: [{ kind: "section", id: inputs.sections[0]!.id, quote: null }] });
    expect(risk.needed_other).not.toBe(fix);
  });

  it("fails when code marks as the agency's own work a gap gold names as the client's", async () => {
    const changedGold = copy(gold);
    // the gap PLAINS's disposed-of document opens, named by gold for code's claim code.risks.confidence, which is the agency's
    (changedGold.packets as Packet[]).find((p) => p.key === "PLAINS")!.confidence = { level: "low", reasons: [{ text: "Only the funder's notice was read.", fix: "Open Funder research." }] };
    (changedGold.pairs as (Pair & { gap: { code_claims: string[] } | null })[]).find((p) => p.packet === "PLAINS" && p.gap?.kind === "document_disposed")!.gap!.code_claims.push("code.risks.confidence");
    expect((await scoreSet("e9", changedGold, recorded)).codeBar).toMatchObject({ pass: false, detail: { agency_on_gap: 1 } });
  });
});

// Task 52 (spec §17.4): a set changes only by a new version. Each gold file's normalized hash and each set's code-bar result are frozen in
// baseline.json; one changed character in a gold file fails here, and so does a code bar that moved. Task 54: so does a model bar that moved
// from what L1's recorded answers give (spec §17.4, "After L1, the model bars join the gate").
describe("baseline", () => {
  const baseline = JSON.parse(readFileSync(`${V1}/baseline.json`, "utf8")) as Baseline;
  const modelBars = scoreLive(readLive(LIVE_DIR), { gold: Object.fromEntries(SETS.map((s) => [s.key, load(s.key).gold])), sources: SOURCES }, { e4: readLive(RERUNS.e4) });
  it("holds the nine sets and no others", () => {
    expect(Object.keys(baseline).sort()).toEqual(SETS.map((s) => s.key).sort());
  });
  it.each(SETS)("$key: the gold file and the code bar equal the baseline", async ({ key, folder }) => {
    const text = readFileSync(`${V1}/${folder}/gold.json`, "utf8");
    const { gold, recorded } = load(key);
    const want = baseline[key];
    expect(goldHash(text), `${key}: the gold file changed; a set changes only by a new version, then rewrite baseline.json`).toBe(want.goldHash);
    expect(want.version).toBe((gold as { version: string }).version);
    expect(want.modelBar, `${key}: the model bar on L1's answers moved from baseline.json`).toEqual(modelBars[key]);
    const { codeBar } = await scoreSet(key, gold, recorded, SOURCES);
    expect(JSON.parse(JSON.stringify({ pass: codeBar.pass, detail: codeBar.detail }))).toEqual(want.codeBar);
  });
});
