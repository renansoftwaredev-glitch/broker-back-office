// Grant writer Phase 4 Task 16 (spec §13.1, §13.3 to §13.5; W4): the reviewer's input holds only what §13.1 lists, so a string planted in
// the plan notes, a run's output, an old version or the brief's analysis never reaches it; the internal practice score is points, never a
// share; the compliance pass gives code findings; the no-gain streak.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { buildSkeleton } from "@/lib/grants/writer/plan/skeleton";
import { compliance, type ComplianceState, documentsOf, unrejectedCritical } from "@/lib/grants/writer/review/compliance";
import { buildReviewInput } from "@/lib/grants/writer/review/input";
import { NO_GAIN_ADVICE, noGainStreak, REVIEW_NO_GAIN_ROUNDS } from "@/lib/grants/writer/review/loop";
import { NO_RUBRIC, NO_WEIGHTS, practiceScore, SCORE_RULE, scoreLine, scoreSentence, weightsOf } from "@/lib/grants/writer/review/score";

const load = (name: string): WriterInputV1 => {
  const parsed = parseWriterInput(JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${name}.json`, "utf8")));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.input;
};
const clone = <T>(v: T): T => structuredClone(v);
const body = (...sentences: { id: number; text: string; kind: "fact" | "plan" | "framing" | "gap"; cites?: string[] }[]): SectionBody => ({
  paragraphs: [{ sentences: sentences.map((s) => ({ id: s.id, text: s.text, kind: s.kind, cites: s.cites ?? [] })) }],
});
const short = body({ id: 1, text: "This section answers the question.", kind: "framing" }); // 5 words

describe("buildReviewInput (W4 seed cases)", () => {
  const PLANTED = {
    notes: "PLANTED-PLAN-NOTE-7f1",
    run: "PLANTED-RUN-OUTPUT-2c9",
    old: "PLANTED-OLD-VERSION-5b3",
    brief: "PLANTED-BRIEF-ANALYSIS-9d4",
    funder: "PLANTED-FUNDER-ANALYSIS-4e8",
  };
  const input = clone(load("nsf-rubric-full"));
  const p = input.packet;
  p.strategy.sections.weaknesses[0]!.text += ` ${PLANTED.brief}`; // claim:-1505, reasonable_analysis
  p.funder.analysis[0]!.text += ` ${PLANTED.funder}`; // item:-1415
  if (!p.rubric.published) throw new Error("fixture");
  const criterion = p.rubric.criteria[0]!; // item:-1408, Intellectual Merit
  const current = body(
    { id: 1, text: "Lakeview Sensors builds low-cost soil moisture sensors.", kind: "fact", cites: ["fact:-1104"] },
    // a staff sentence that cites the brief's analysis is flagged, not dropped: its cite still must not carry the analysis into the input
    { id: 2, text: "The work plan names the field-test lead.", kind: "plan", cites: ["claim:-1505", "item:-1415"] },
  );
  // the state the review job reads from: each row carries more than the reviewer may see
  const state = {
    sections: [{
      id: 41, title: "Project Description", body: current,
      planNotes: { purpose: PLANTED.notes, answers: ["item:-1408"], evidence: [], carry: [], gaps: [], questions: [] },
      versions: [{ id: 7, body: body({ id: 1, text: `An earlier draft. ${PLANTED.old}`, kind: "framing" }) }],
      run: { id: 3, output: { text: PLANTED.run }, prompt: PLANTED.run },
    }],
    runs: [{ id: 3, output: PLANTED.run }],
  };
  const args = {
    criterion,
    instructions: [],
    sections: state.sections, // passed as stored: extra fields must not leak
    refs: refsOf(input),
    guidance: [...p.funder.reviewerGuidance, ...p.funder.analysis], // an analysis item slipped into the guidance list stays out
    requirements: [...p.requirements.submission, ...p.requirements.instructions],
    previousFindings: [{ id: 9, text: "The merit section does not name the field-test site.", status: "open" }],
  };
  const built = buildReviewInput(args);
  const data = JSON.parse(built) as { // final merge: JSON alone, no packet tags
    criterion: { key: string; text: string; points: number | null; weightPct: number | null } | null;
    sections: { id: number; title: string; body: SectionBody }[];
    sources: { key: string; claimType: string; usableFor: string; text: string | null }[];
    guidance: { key: string }[];
    requirements: { key: string }[];
    previousFindings: { id: number; text: string; status: string }[];
  };

  it("holds none of the planted strings", () => {
    for (const s of Object.values(PLANTED)) expect(built).not.toContain(s);
  });
  it("holds what §13.1 lists: the current text with ids and cites, the criterion with its weight, guidance, requirements, cited refs, last findings", () => {
    expect(built.startsWith("{")).toBe(true);
    expect(data.criterion).toEqual({ key: "item:-1408", text: criterion.text, points: 50, weightPct: null });
    expect(data.sections).toEqual([{ id: 41, title: "Project Description", body: current }]);
    expect(data.guidance.map((g) => g.key)).toEqual(["item:-1414"]);
    expect(data.requirements.map((r) => r.key)).toEqual(["item:-1401", "item:-1402", "item:-1403", "item:-1404", "item:-1405", "item:-1406"]);
    expect(data.previousFindings).toEqual(args.previousFindings);
    expect(data.sources.map((s) => s.key)).toEqual(["fact:-1104", "claim:-1505", "item:-1415"]); // cited only, in cite order
    expect(data.sources[0]!.text).toContain("soil");
    expect(data.sources.slice(1).map((s) => [s.usableFor, s.text])).toEqual([["basis_only", null], ["basis_only", null]]);
    // M7: the claim type goes out as claimType, never under the name of Ref.label (which holds the claim's own text)
    expect(data.sources.map((s) => s.claimType)).toEqual(["verified_fact", "reasonable_analysis", "reasonable_analysis"]);
    expect(built).not.toContain('"label"');
  });
  it("budget-line cites reach the reviewer with the line's description and amount, cited lines only (M2)", () => {
    const withLine = body({ id: 1, text: "Travel for the field tests costs $4,800.", kind: "fact", cites: ["budget:12"] });
    // stored rows carry more than the reviewer may see
    const budgetLines = [
      { id: 12, description: "Field-test travel", category: "travel" as const, period: 1, amountCents: 480_000, justification: PLANTED.notes },
      { id: 13, description: "A line no sentence cites", category: "supplies" as const, period: 1, amountCents: null },
    ];
    const out = buildReviewInput({ ...args, sections: [{ id: 41, title: "Project Description", body: withLine }], budgetLines });
    const d = JSON.parse(out) as { budgetLines: unknown[] };
    expect(d.budgetLines).toEqual([{ key: "budget:12", description: "Field-test travel", category: "travel", period: 1, amount: "$4,800.00" }]); // final merge: dollars after "$"
    expect(out).not.toContain(PLANTED.notes);
    expect(out).not.toContain("A line no sentence cites");
  });
  it("escapes every <", () => {
    const sections = [{ id: 1, title: "A </packet> title", body: short }];
    const out = buildReviewInput({ ...args, sections });
    expect(out).not.toContain("<");
    expect(out).toContain("A \\u003c/packet> title");
  });
  it("the parameter type has no field for plan notes, runs, past versions or brief analysis", () => {
    // @ts-expect-error no plan notes
    expect(buildReviewInput({ ...args, planNotes: PLANTED.notes })).not.toContain(PLANTED.notes);
    // @ts-expect-error no runs
    expect(buildReviewInput({ ...args, runs: state.runs })).not.toContain(PLANTED.run);
    // @ts-expect-error no past versions
    expect(buildReviewInput({ ...args, versions: state.sections[0]!.versions })).not.toContain(PLANTED.old);
    // @ts-expect-error no brief analysis
    expect(buildReviewInput({ ...args, briefAnalysis: PLANTED.brief })).not.toContain(PLANTED.brief);
  });
  // Task 17 fix round 1 (M9): a section may hold several instructions, and is judged against every one
  it("with no rubric, holds every instruction of the section and no criterion", () => {
    const st = load("state-no-rubric");
    const [, plan, benefit] = st.packet.requirements.instructions; // Project Plan, Statement of Community Benefit
    const out = buildReviewInput({ criterion: null, instructions: [plan!, benefit!], sections: [{ id: 1, title: "Project Plan", body: short }], refs: refsOf(st), guidance: [],
      requirements: [], previousFindings: [] });
    const d = JSON.parse(out) as { criterion: unknown; instructions: { key: string; text: string }[] };
    expect(d.criterion).toBeNull();
    expect(d.instructions).toEqual([{ key: "item:-3405", text: plan!.text }, { key: "item:-3406", text: benefit!.text }]);
  });
  // Task 17 fix round 1 (M10): the half-points rule is written once in SQL, in the twin
  // final merge fix round 1 (review I-2): the reviewer reads a cited award's amount in dollars, so rule 4 can check it
  it("gives a cited award's amount in dollars", () => {
    const cites = body({ id: 1, text: "Fixture Recipient Alpha LLC received $275,000 on 2025-08-14.", kind: "fact", cites: ["award:-1601"] });
    const d = JSON.parse(buildReviewInput({ ...args, sections: [{ id: 41, title: "Project Description", body: cites }] })) as { sources: { key: string; text: string }[] };
    expect(d.sources.map((s) => s.text)).toEqual(["Phase I: low-power soil moisture sensor array\nFixture Recipient Alpha LLC\n$275,000.00\n2025-08-14"]);
  });
  it("the reviews migration writes the half-points rule once, in private.grant_practice_score", () => {
    const sql = readFileSync("supabase/migrations/20261124100430_grants_writer_reviews.sql", "utf8").replace(/--.*$/gm, "");
    expect(sql.match(/floor\(/g)).toHaveLength(1);
  });
});

describe("practiceScore and weightsOf (spec §13.3)", () => {
  const noShare = (v: unknown) => {
    const json = JSON.stringify(v);
    expect(json).not.toMatch(/%|share|pct|percent|ratio|rate/i);
    for (const n of json.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []) expect(Number(n) > 0 && Number(n) < 1).toBe(false);
  };

  it("meets 30, partly 20, cannot_judge 15, does_not_meet 20: 40 of 70, 15 not judged", () => {
    const s = practiceScore([
      { weightPoints: 30, level: "meets" }, { weightPoints: 20, level: "partly" },
      { weightPoints: 15, level: "cannot_judge" }, { weightPoints: 20, level: "does_not_meet" },
    ]);
    expect(s).toEqual({ points: 40, possible: 70, notJudged: 15 });
    noShare(s);
  });
  // Task 17: grant_review_save's SQL twin (private.grant_practice_score) runs the same case table in grants_p4_reviews.test.sql
  it("gives every score of the shared case table the SQL twin is tested on", () => {
    const sql = readFileSync("supabase/tests/grants_p4_reviews.test.sql", "utf8").split("$score$");
    expect(sql).toHaveLength(3);
    const t = JSON.parse(sql[1]!) as { cases: { name: string; results: Parameters<typeof practiceScore>[0]; score: ReturnType<typeof practiceScore> }[] };
    expect(t.cases.length).toBeGreaterThan(3);
    for (const c of t.cases) expect(practiceScore(c.results), c.name).toEqual(c.score);
  });
  it("half points round down to whole points", () => {
    expect(practiceScore([{ weightPoints: 15, level: "partly" }, { weightPoints: 5, level: "partly" }])).toEqual({ points: 9, possible: 20, notJudged: 0 });
    expect(practiceScore([])).toEqual({ points: 0, possible: 0, notJudged: 0 });
  });
  it("weightsOf: null when the rubric is not published", () => {
    expect(weightsOf(load("state-no-rubric").packet.rubric)).toBeNull();
  });
  it("weightsOf: points as published", () => {
    const w = weightsOf(load("nsf-rubric-full").packet.rubric);
    expect(w).toEqual([{ refKey: "item:-1408", weightPoints: 50 }, { refKey: "item:-1409", weightPoints: 30 }, { refKey: "item:-1410", weightPoints: 20 }]);
    noShare(w);
  });
  it("weightsOf: a published share as points out of 100, never a fraction", () => {
    const r = clone(load("nsf-rubric-full").packet.rubric);
    if (!r.published) throw new Error("fixture");
    r.criteria = r.criteria.map((c, i) => ({ ...c, value: { ...c.value!, points: null, weight_pct: [60, 25, 15][i]! } }));
    const w = weightsOf(r);
    expect(w?.map((x) => x.weightPoints)).toEqual([60, 25, 15]);
    noShare(w);
  });
  it("weightsOf: a child whose parent carries the points is not counted twice; an unscored criterion carries none", () => {
    const w = weightsOf(load("cost-share-indirect").packet.rubric);
    expect(w?.map((x) => x.refKey)).toEqual(["item:-4408", "item:-4409", "item:-4410"]);
    expect(w?.reduce((n, x) => n + x.weightPoints, 0)).toBe(100);
    const r = clone(load("nsf-rubric-full").packet.rubric);
    if (!r.published) throw new Error("fixture");
    r.criteria[2] = { ...r.criteria[2]!, value: { ...r.criteria[2]!.value!, scored: false } };
    expect(weightsOf(r)?.map((x) => x.refKey)).toEqual(["item:-1408", "item:-1409"]);
  });
  it("weightsOf: children count when their parent states no points", () => {
    const r = clone(load("cost-share-indirect").packet.rubric);
    if (!r.published) throw new Error("fixture");
    r.criteria = r.criteria.map((c) => (c.id === -4410 ? { ...c, value: { ...c.value!, points: null } } : c));
    expect(weightsOf(r)?.map((x) => x.refKey)).toEqual(["item:-4408", "item:-4409", "item:-4419"]);
  });
  it("weightsOf: one unit only (M6): a rubric mixing points and shares has no score; shares when every weighted criterion states one", () => {
    const mixed = clone(load("nsf-rubric-full").packet.rubric);
    if (!mixed.published) throw new Error("fixture");
    mixed.criteria[2] = { ...mixed.criteria[2]!, value: { ...mixed.criteria[2]!.value!, points: null, weight_pct: 20 } };
    expect(weightsOf(mixed)).toBeNull();
    const shares = clone(load("nsf-rubric-full").packet.rubric);
    if (!shares.published) throw new Error("fixture");
    shares.criteria = shares.criteria.map((c, i) => ({ ...c, value: { ...c.value!, points: i === 0 ? 60 : null, weight_pct: [60, 25, 15][i]! } }));
    expect(weightsOf(shares)?.map((x) => x.weightPoints)).toEqual([60, 25, 15]);
  });
  it("weightsOf: a parent with 0 points carries no weight, so its children count (M6)", () => {
    const r = clone(load("cost-share-indirect").packet.rubric);
    if (!r.published) throw new Error("fixture");
    r.criteria = r.criteria.map((c) => (c.id === -4410 ? { ...c, value: { ...c.value!, points: 0 } } : c));
    expect(weightsOf(r)?.map((x) => x.refKey)).toEqual(["item:-4408", "item:-4409", "item:-4419"]);
  });
  it("weightsOf: null when a published rubric states no weights (no score)", () => {
    expect(weightsOf(load("nih-review-only").packet.rubric)).toBeNull();
  });
});

// Task 18 fix round 1: the score's words on the Review page
describe("scoreLine (spec §13.3, §18)", () => {
  const NO_SCORE = "The funder's criteria in the documents we read do not give points or weights that add up to one score, so the review judges each criterion and gives no score.";
  const published = (name: string) => {
    const r = clone(load(name).packet.rubric);
    if (!r.published) throw new Error("fixture");
    return r;
  };
  it("a scored round: the fixed sentence, points only", () => {
    expect(scoreLine(load("nsf-rubric-full").packet.rubric, { points: 55, possible: 80, notJudged: 20 })).toBe(
      "Internal practice score: 55 of 80 points assessed. 20 points not judged. This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision.");
    expect(scoreSentence({ points: 55, possible: 80, notJudged: 20 })).not.toMatch(/%|percent|chance|likely|band/i);
    expect(scoreLine(load("nsf-rubric-full").packet.rubric, null)).toBeNull(); // weighted, not reviewed yet
  });
  it("no published rubric: the no-rubric sentence, before and after a round", () => {
    const r = load("state-no-rubric").packet.rubric;
    expect(scoreLine(r, null)).toBe(NO_RUBRIC);
    expect(scoreLine(r, { points: null, possible: null, notJudged: null })).toBe(NO_RUBRIC);
  });
  // I1: true in every case weightsOf gives no weights, and never says the funder states none when it states some
  it("every published rubric weightsOf gives no weights for: words true in each case", () => {
    const mixed = published("nsf-rubric-full");
    mixed.criteria[2] = { ...mixed.criteria[2]!, value: { ...mixed.criteria[2]!.value!, points: null, weight_pct: 20 } };
    const childShare = published("cost-share-indirect"); // a share under a parent with points
    childShare.criteria = childShare.criteria.map((c) => (c.id === -4419 ? { ...c, value: { ...c.value!, points: null, weight_pct: 10 } } : c));
    for (const [name, r] of [["no points or weights", load("nih-review-only").packet.rubric], ["points and shares mixed", mixed], ["a child share under points", childShare]] as const) {
      expect(weightsOf(r), name).toBeNull();
      expect(scoreLine(r, null), name).toBe(NO_SCORE);
      expect(scoreLine(r, { points: null, possible: null, notJudged: null }), name).toBe(NO_SCORE);
    }
    expect(NO_WEIGHTS).toBe(NO_SCORE);
    expect(bannedIn(NO_WEIGHTS)).toBeNull();
  });
  // M3: half points round down (practiceScore), and the words say so
  it("the counting rule says half points round down", () => {
    expect(SCORE_RULE).toMatch(/half, rounded down to whole points/);
    expect(practiceScore([{ weightPoints: 25, level: "partly" }]).points).toBe(12);
  });
});

describe("compliance (spec §13.4)", () => {
  const TODAY = "2026-11-18";
  // every section of the skeleton with a short current version on this input: only the rule under test fails
  const clean = (input: WriterInputV1, documents: ComplianceState["documents"] = []): ComplianceState => ({
    today: TODAY,
    inputId: 1,
    sections: buildSkeleton(input).sections.map((s, i) => ({ id: i + 1, title: s.title, required: s.required, sourceRefKeys: s.sourceRefKeys, limit: s.limit, current: { body: short, inputId: 1 } })),
    handChecks: buildSkeleton(input).handChecks.map((h) => h.refKey),
    documents,
    closed: false,
  });
  const checkWords = (findings: ReturnType<typeof compliance>) => {
    for (const f of findings) {
      expect(f.origin).toBe("code");
      expect(["critical", "major"]).toContain(f.severity);
      expect(Array.from(f.text).length).toBeLessThanOrEqual(600);
      expect(Array.from(f.advice).length).toBeLessThanOrEqual(600);
      expect(bannedIn(`${f.text} ${f.advice}`)).toBeNull();
      expect(f.rule).toMatch(/^[a-z_]{1,40}$/); // Task 17 (T16-d): the rule a later round matches it by
    }
  };
  const nsf = load("nsf-rubric-full");

  it("a missing attachment gives one critical compliance finding", () => {
    const f = compliance(nsf, clean(nsf, [{ kind: "business_plan", textStatus: "read", validUntil: null }]));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "critical", kind: "compliance", origin: "code", sectionId: null, evidenceRefKeys: ["item:-1403"] });
    expect(f[0]!.text).toContain("Letter of support");
    checkWords(f);
  });
  // fix wave FW-e M5: a grant that is closed (private.grant_application_closed, read through grant_writer_grant_closed) is a critical finding
  it("a closed grant, its deadline passed, gives one critical code finding: deadline_passed", () => {
    const docs = [{ kind: "support_letter", textStatus: "read", validUntil: null }];
    expect(compliance(nsf, clean(nsf, docs))).toEqual([]);
    const f = compliance(nsf, { ...clean(nsf, docs), closed: true });
    expect(f).toEqual([expect.objectContaining({ rule: "deadline_passed", severity: "critical", kind: "compliance", origin: "code", sectionId: null, evidenceRefKeys: [] })]);
    checkWords(f);
  });
  it("an attachment counts only when a document of its kind is read and not expired", () => {
    const doc = (textStatus: string, validUntil: string | null) => [{ kind: "support_letter", textStatus, validUntil }];
    expect(compliance(nsf, clean(nsf, doc("read", null)))).toEqual([]);
    expect(compliance(nsf, clean(nsf, doc("read", TODAY)))).toEqual([]); // valid through its last day
    expect(compliance(nsf, clean(nsf, doc("read", "2026-11-17")))[0]?.text).toMatch(/expired/);
    expect(compliance(nsf, clean(nsf, doc("pending", null)))[0]?.text).toMatch(/been read/);
  });
  it("an attachment of no stated kind is a major hand check", () => {
    const i = clone(nsf);
    i.packet.requirements.submission[2]!.value!.doc_kind = null;
    const f = compliance(i, clean(i));
    expect(f.map((x) => [x.severity, x.kind])).toEqual([["major", "compliance"]]);
    checkWords(f);
  });
  it("a deadline with close_time_basis 'unknown' writes \"time unknown\"", () => {
    const st = load("state-no-rubric");
    const f = compliance(st, clean(st, [{ kind: "project_budget", textStatus: "read", validUntil: "2027-01-20" }]));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "major", kind: "compliance" });
    expect(f[0]!.text).toContain("time unknown");
    expect(f[0]!.text).toContain("Applications are reviewed as they arrive until funds run out.");
    checkWords(f);
  });
  it("a deadline with no zone, and a grant record that disagrees with the research, are major findings", () => {
    const noZone = clone(nsf);
    noZone.opportunity.closeTz = null;
    expect(compliance(noZone, clean(noZone, [{ kind: "support_letter", textStatus: "read", validUntil: null }])).map((x) => x.text)).toEqual([expect.stringMatching(/time zone unknown/)]);
    const moved = clone(nsf);
    moved.packet.requirements.deadline.closeAt = "2027-03-05T22:00:00+00:00";
    const f = compliance(moved, clean(moved, [{ kind: "support_letter", textStatus: "read", validUntil: null }]));
    expect(f.map((x) => x.severity)).toEqual(["major"]);
    expect(f[0]!.text).toContain("Mar 4, 2027");
    expect(f[0]!.text).toContain("Mar 5, 2027");
    checkWords(f);
  });
  it("a grant record with no time says \"time unknown\" even when the research gives one, and names the research's time (M1)", () => {
    const i = clone(nsf);
    i.opportunity.closeTimeBasis = "unknown";
    const f = compliance(i, clean(i, [{ kind: "support_letter", textStatus: "read", validUntil: null }]));
    expect(f.map((x) => [x.severity, x.kind])).toEqual([["major", "compliance"]]);
    expect(f[0]!.text).toContain("time unknown");
    expect(f[0]!.text).toMatch(/research reads Mar 4, 2027, 5:00\sPM ET/);
    checkWords(f);
  });
  it("a required section with no text, or with text on earlier research, is critical", () => {
    const s = clean(nsf, [{ kind: "support_letter", textStatus: "read", validUntil: null }]);
    s.sections[0]!.current = null;
    s.sections[1]!.current = { body: { paragraphs: [] }, inputId: 1 };
    s.sections[2]!.current = { body: short, inputId: 0 };
    const f = compliance(nsf, s);
    expect(f.map((x) => [x.severity, x.kind, x.sectionId])).toEqual([["critical", "compliance", 1], ["critical", "compliance", 2], ["critical", "compliance", 3]]);
    expect(f[2]!.text).toMatch(/earlier research/);
    checkWords(f);
  });
  it("an optional section with no text is not a finding", () => {
    const s = clean(nsf, [{ kind: "support_letter", textStatus: "read", validUntil: null }]);
    s.sections[0] = { ...s.sections[0]!, required: false, current: null };
    expect(compliance(nsf, s)).toEqual([]);
  });
  it("a general instruction (names no part) is a major hand check for the person, with no Plan-page advice (T16-a)", () => {
    const np = load("no-parts");
    const f = compliance(np, clean(np));
    expect(f.map((x) => [x.severity, x.kind, x.evidenceRefKeys])).toEqual([
      ["major", "compliance", ["item:-5404"]], ["major", "compliance", ["item:-5405"]], ["major", "compliance", ["item:-5406"]],
    ]);
    for (const x of f) {
      expect(x.text).toMatch(/^Check by hand that the application meets this instruction of the funder: "/);
      expect(x.advice).not.toMatch(/Plan page/);
    }
    checkWords(f);
  });
  it("an instruction that names a part must be held by a section", () => {
    const s = clean(nsf, [{ kind: "support_letter", textStatus: "read", validUntil: null }]);
    s.sections[2]!.sourceRefKeys = ["item:-1405"]; // Commercialization Plan's instruction is held by no section
    const f = compliance(nsf, s);
    expect(f.map((x) => [x.severity, x.kind, x.evidenceRefKeys])).toEqual([["major", "compliance", ["item:-1406"]]]);
    expect(f[0]!.text).toMatch(/^No section holds this instruction/);
    expect(f[0]!.advice).toMatch(/Plan page/);
    checkWords(f);
  });
  // Task 26a (whole-branch review I3; ruling T26a-b): new research can bring a limit the plan never applied (the skeleton is built once), so
  // every word or page limit that no section applies and the plan's hand checks do not hold is critical, on every review and at the release
  it("a word or page limit that no section applies and no hand check holds is a critical finding: limit_unapplied", () => {
    const docs = [{ kind: "support_letter", textStatus: "read", validUntil: null }];
    const state = clean(nsf, docs); // the plan as built on the research before the funder added two limits
    const amended = clone(nsf);
    const base = amended.packet.requirements.submission[0]!;
    amended.packet.requirements.submission.push(
      { ...base, id: -1498, text: "The Project Narrative may not exceed 5 pages.", value: { ...base.value!, kind: "page_limit", number: 5, unit: "pages", name: "Project Narrative" } },
      { ...base, id: -1499, text: "Each answer may not exceed 40 lines.", value: { ...base.value!, kind: "word_limit", number: 40, unit: "lines", name: null } },
    );
    const f = compliance(amended, state);
    expect(f.map((x) => [x.rule, x.severity, x.kind, x.sectionId, x.evidenceRefKeys])).toEqual([
      ["limit_unapplied", "critical", "limit", null, ["item:-1498"]], ["limit_unapplied", "critical", "limit", null, ["item:-1499"]],
    ]);
    expect(f[0]!.text).toBe('This limit of the funder is not applied to any section: "The Project Narrative may not exceed 5 pages."');
    // what the product can do: the Plan page applies a limit in pages, words or characters; one in another unit it cannot apply. Either way
    // the way past a limit checked otherwise is an owner's or admin's rejection with a note, which the release honours (T17-a)
    expect(f[0]!.advice).toBe("Apply it to a section on the Plan page. If it was checked another way, an owner or admin can reject this finding with a note saying how.");
    expect(f[1]!.advice).toBe("The Plan page cannot apply a limit in this unit, so check it by hand. Then an owner or admin can reject this finding with a note saying how it was checked.");
    checkWords(f);
    // applied to a section, or held by the plan's hand checks, it is no finding; the limits the plan already applies are none either
    state.sections[2]!.limit = { kind: "pages", value: 5, refKey: "item:-1498" };
    expect(compliance(amended, state).map((x) => x.evidenceRefKeys)).toEqual([["item:-1499"]]);
    expect(compliance(amended, { ...state, handChecks: ["item:-1499"] })).toEqual([]);
    expect(compliance(nsf, clean(nsf, docs))).toEqual([]);
    // the release refuses it until an owner or admin rejects it in the round (the same rule and subject)
    const rejected = f.map((x) => ({ code_rule: x.rule, kind: x.kind, section_id: x.sectionId, sentence_ids: x.sentenceIds, evidence_ref_keys: x.evidenceRefKeys, text: x.text }));
    expect(unrejectedCritical(f, [])).toHaveLength(2);
    expect(unrejectedCritical(f, rejected)).toEqual([]);
  });
  it("a count over the section's limit is a critical limit finding; a page limit is measured at export", () => {
    const s = clean(nsf, [{ kind: "support_letter", textStatus: "read", validUntil: null }]);
    s.sections[1]!.limit = { kind: "words", value: 3, refKey: "item:-1401" };
    s.sections[0]!.limit = { kind: "pages", value: 1, refKey: "item:-1402" };
    const f = compliance(nsf, s);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "critical", kind: "limit", sectionId: 2, evidenceRefKeys: ["item:-1401"] });
    expect(f[0]!.text).toContain("5 words");
    checkWords(f);
  });
  it("every gap sentence is listed as a critical finding on its sentence", () => {
    const s = clean(nsf, [{ kind: "support_letter", textStatus: "read", validUntil: null }]);
    s.sections[2]!.current = { body: body({ id: 1, text: "Intro.", kind: "framing" }, { id: 2, text: "Information needed: the pilot's start date.", kind: "gap" }), inputId: 1 };
    const f = compliance(nsf, s);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "critical", kind: "missing_evidence", sectionId: 3, sentenceIds: [2] });
    expect(f[0]!.text).toContain("Information needed: the pilot's start date.");
  });
  // the disclosure in the first section, so only the registration rules are under test
  const disclosed = (i: WriterInputV1) => {
    const s = clean(i);
    s.sections[0]!.current = { body: body({ id: 1, text: i.packet.aiUse.disclosureText!, kind: "framing" }), inputId: 1 };
    return s;
  };
  it("registrations against the eligibility findings", () => {
    const cs = load("cost-share-indirect");
    // a registration the funder lists with no registration finding at all: checked by hand
    const f = compliance(cs, disclosed(cs));
    expect(f.map((x) => [x.severity, x.kind, x.evidenceRefKeys])).toEqual([["major", "compliance", ["item:-4403"]]]);
    // a registration requirement the check could not show as met is critical
    const i = clone(cs);
    withSamRegistration(i);
    i.packet.eligibility.findings.at(-1)!.outcome = "unknown";
    const g = compliance(i, disclosed(i));
    expect(g.map((x) => [x.severity, x.evidenceRefKeys])).toEqual([["critical", ["requirement:-4303", "finding:-4203"]], ["major", ["item:-4403"]]]);
    // once it is met, both pass: the listed "SAM.gov registration" is named in the met requirement
    i.packet.eligibility.findings.at(-1)!.outcome = "met";
    expect(compliance(i, disclosed(i))).toEqual([]);
    checkWords([...f, ...g]);
  });
  it("each registration the funder lists needs a met finding tied to it by name; fail closed (T16-b)", () => {
    const i = clone(load("cost-share-indirect"));
    withSamRegistration(i); // met
    const sam = i.packet.requirements.submission[2]!;
    i.packet.requirements.submission.push({ ...sam, id: -4407, text: "The applicant is registered in Grants.gov before applying.", value: { ...sam.value!, name: "Grants.gov registration" } });
    // one met (SAM.gov), one with no finding: the second stays a hand check
    const f = compliance(i, disclosed(i));
    expect(f.map((x) => [x.severity, x.evidenceRefKeys])).toEqual([["major", ["item:-4407"]]]);
    expect(f[0]!.text).toContain("Grants.gov registration");
    // one met, one not met: the requirement is critical and the listed registration stays a hand check
    i.packet.requirements.rules.push({ ...i.packet.requirements.rules[0]!, id: -4304, kind: "registration", rule: { name: "grants_gov" }, text: "The applicant holds a Grants.gov registration." });
    i.packet.eligibility.findings.push({ ...i.packet.eligibility.findings[0]!, id: -4204, requirementId: -4304, kind: "registration", outcome: "not_met", text: "Registered in Grants.gov: no." });
    const g = compliance(i, disclosed(i));
    expect(g.map((x) => [x.severity, x.evidenceRefKeys])).toEqual([["critical", ["requirement:-4304", "finding:-4204"]], ["major", ["item:-4407"]]]);
    checkWords([...f, ...g]);
  });
  it("the AI-use disclosure where the rule requires one", () => {
    const cs = load("cost-share-indirect");
    withSamRegistration(cs);
    const f = compliance(cs, clean(cs));
    expect(f.map((x) => [x.severity, x.kind])).toEqual([["major", "compliance"]]);
    expect(f[0]!.text).toContain(cs.packet.aiUse.disclosureText!);
    const s = clean(cs);
    s.sections[2]!.current = { body: body({ id: 1, text: `Note:  ${cs.packet.aiUse.disclosureText!.toUpperCase()}`, kind: "framing" }), inputId: 1 };
    expect(compliance(cs, s)).toEqual([]); // held in a section, case and spacing aside
    const none = clone(cs);
    none.packet.aiUse.disclosureText = null;
    // T16-c: a funder may require a disclosure and prescribe no wording (P3 §4.4): a hand check, never critical
    const g = compliance(none, clean(none));
    expect(g.map((x) => [x.severity, x.kind])).toEqual([["major", "compliance"]]);
    expect(g[0]!.text).toMatch(/gives no wording/);
    checkWords([...f, ...g]);
  });
  // Task 17 (carried from the Task 16 re-review): a listed registration whose name is blank is named by its text, so it can never pass on
  // an empty name
  it("a registration listed with a blank name is checked by its text", () => {
    const i = clone(load("cost-share-indirect"));
    withSamRegistration(i); // met
    const sam = i.packet.requirements.submission[2]!;
    i.packet.requirements.submission.push({ ...sam, id: -4407, text: "The applicant is registered in Grants.gov before applying.", value: { ...sam.value!, name: "" } });
    const f = compliance(i, disclosed(i));
    expect(f.map((x) => [x.severity, x.evidenceRefKeys])).toEqual([["major", ["item:-4407"]]]);
    expect(f[0]!.text).toContain("The applicant is registered in Grants.gov before applying.");
  });
  // Task 17 (ruling T16-d): each finding names the rule it comes from, so a person's decision on it carries into the next round when the
  // same rule and subject recur
  it("each finding names its rule, so the same subject under two rules is two findings", () => {
    const s = clean(nsf, [{ kind: "support_letter", textStatus: "read", validUntil: null }]);
    s.sections[0]!.current = null;
    s.sections[2]!.current = { body: short, inputId: 0 };
    const noZone = clone(nsf);
    noZone.opportunity.closeTz = null;
    noZone.packet.requirements.deadline.closeAt = "2027-03-05T22:00:00+00:00";
    expect(compliance(noZone, s).map((x) => x.rule)).toEqual(["section_missing", "section_stale", "deadline_zone", "deadline_mismatch"]);
    expect(compliance(nsf, clean(nsf)).map((x) => x.rule)).toEqual(["attachment_missing"]);
  });
  it("documentsOf leaves out disposed documents", () => {
    expect(documentsOf([
      { kind: "support_letter", text_status: "read", valid_until: null, vault_documents: { status: "disposed" } },
      { kind: "support_letter", text_status: "read", valid_until: "2027-01-01", vault_documents: null }, // its vault row is gone
      { kind: "business_plan", text_status: "read", valid_until: null, vault_documents: { status: "stored" } },
    ])).toEqual([{ kind: "business_plan", textStatus: "read", validUntil: null }]);
    const f = compliance(nsf, clean(nsf, documentsOf([{ kind: "support_letter", text_status: "read", valid_until: null, vault_documents: { status: "disposed" } }])));
    expect(f.map((x) => x.rule)).toEqual(["attachment_missing"]);
  });
  function withSamRegistration(i: WriterInputV1) {
    i.packet.requirements.rules.push({ ...i.packet.requirements.rules[0]!, id: -4303, kind: "registration", rule: { name: "sam_gov" }, text: "The applicant has an active SAM.gov registration." });
    i.packet.eligibility.findings.push({ ...i.packet.eligibility.findings[0]!, id: -4203, requirementId: -4303, kind: "registration", outcome: "met", text: "Active in SAM.gov: yes." });
  }
});

describe("noGainStreak (spec §13.5)", () => {
  const flat = { openCriticalMajor: 4, points: 40 };
  it("counts two flat rounds as 2, and the advice shows at REVIEW_NO_GAIN_ROUNDS", () => {
    expect(REVIEW_NO_GAIN_ROUNDS).toBe(2);
    expect(noGainStreak([flat, flat, flat])).toBe(2);
    expect(noGainStreak([flat, flat])).toBe(1);
    expect(noGainStreak([flat])).toBe(0);
    expect(noGainStreak([])).toBe(0);
    expect(NO_GAIN_ADVICE).toBe("Two review rounds brought no gain. A person should decide what to change next.");
    // M8: the advice's number is REVIEW_NO_GAIN_ROUNDS, so a change to one fails here until the other follows
    expect(NO_GAIN_ADVICE.split(" ")[0]).toBe(["Zero", "One", "Two", "Three", "Four", "Five"][REVIEW_NO_GAIN_ROUNDS]);
  });
  it("resets on a gain: fewer open critical and major findings, or more points", () => {
    expect(noGainStreak([flat, flat, { openCriticalMajor: 3, points: 40 }])).toBe(0);
    expect(noGainStreak([flat, flat, { openCriticalMajor: 4, points: 45 }])).toBe(0);
    expect(noGainStreak([flat, { openCriticalMajor: 3, points: 40 }, { openCriticalMajor: 3, points: 40 }])).toBe(1);
    expect(noGainStreak([flat, { openCriticalMajor: 5, points: 38 }])).toBe(1); // worse is no gain
  });
  it("with no score, only the findings count", () => {
    expect(noGainStreak([{ openCriticalMajor: 2, points: null }, { openCriticalMajor: 2, points: null }, { openCriticalMajor: 2, points: null }])).toBe(2);
    expect(noGainStreak([{ openCriticalMajor: 2, points: null }, { openCriticalMajor: 1, points: null }])).toBe(0);
  });
});
