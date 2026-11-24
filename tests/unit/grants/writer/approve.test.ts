// Grant writer Phase 4 Task 23 (spec §16.4, §16.5): the professional points set by code, and the client's "What to check before you approve"
// list. supabase/tests/grants_p4_approvals.test.sql runs the SQL twin of professionalPoints (private.grant_writer_points) on a proposal with
// the same triggers as the "the SQL twin's case" test below.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clientChecks } from "@/lib/grants/writer/approve/confirm";
import { POINT_KEYS, type PointsState, professionalPoints } from "@/lib/grants/writer/approve/points";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { bodyHashOf } from "@/lib/grants/writer/export/integrity";
import type { ExportRows } from "@/lib/grants/writer/export/manifest";
import { countsNow, versionsHashOf } from "@/lib/grants/writer/data";

const load = (name: string): WriterInputV1 => {
  const parsed = parseWriterInput(JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${name}.json`, "utf8")));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.input;
};
const keysOf = (input: WriterInputV1, state: PointsState) => professionalPoints(input, state).map((p) => p.key);
const none: PointsState = { federal: false, aiRule: "allowed", budgetCategories: null, humanJudgement: false, handChecks: [] };

describe("professionalPoints", () => {
  it("cost-share-indirect: a budget, cost share and indirect costs are each a point", () => {
    const cs = load("cost-share-indirect");
    expect(keysOf(cs, { ...none, budgetCategories: ["personnel", "indirect"] })).toEqual(["budget", "cost_share", "indirect"]);
    // the funder's indirect rate rule is a point with no indirect line yet, and cost share with no budget at all
    expect(keysOf(cs, none)).toEqual(["cost_share", "indirect"]);
  });

  it("a grant with none of the triggers has no point", () => {
    expect(keysOf(load("state-no-rubric"), none)).toEqual([]);
  });

  it("the funder is NIH or NSF, and the strategy's professional review was waived", () => {
    expect(keysOf(load("nsf-rubric-full"), none)).toEqual(["nih_nsf"]);
    expect(keysOf(load("nih-review-only"), none)).toEqual(["nih_nsf", "strategy_waived"]);
  });

  it("each state trigger alone: federal, an AI rule but allowed, a human_judgement finding, a Check by hand item", () => {
    const plain = load("state-no-rubric");
    expect(keysOf(plain, { ...none, federal: true })).toEqual(["federal"]);
    for (const rule of ["prohibited", "no_substantial_ai", "disclosure_required", "disclosure_encouraged", "not_stated"])
      expect(keysOf(plain, { ...none, aiRule: rule }), rule).toEqual(["ai_rule"]);
    expect(keysOf(plain, { ...none, humanJudgement: true })).toEqual(["human_judgement"]);
    expect(keysOf(plain, { ...none, handChecks: ["plan:item:-1"] })).toEqual(["hand_checks"]);
  });

  it("the SQL twin's case: a federal grant with cost share, a budget, a hand check and an allowed rule", () => {
    const cs = load("cost-share-indirect");
    const input: WriterInputV1 = { ...cs, packet: { ...cs.packet, requirements: { ...cs.packet.requirements, budgetRules: cs.packet.requirements.budgetRules.slice(0, 1) } } };
    expect(keysOf(input, { ...none, federal: true, budgetCategories: ["personnel"], handChecks: ["format:item:-21"] }))
      .toEqual(["budget", "federal", "cost_share", "hand_checks"]);
  });

  // ruling T26b-c (review Minor 9): a budget rule with no typed value raises the point its statement names
  it("a budget rule with no typed value raises the cost share or indirect point its statement names", () => {
    const plain = load("state-no-rubric");
    const untyped = (text: string): WriterInputV1 => ({ ...plain, packet: { ...plain.packet, requirements: { ...plain.packet.requirements,
      budgetRules: [{ ...plain.packet.requirements.budgetRules[0]!, id: -9100, text, value: null }] } } });
    expect(keysOf(untyped("Applicants must match one quarter of the amount asked for."), none)).toEqual(["cost_share"]);
    expect(keysOf(untyped("Cost sharing of 10 percent is required."), none)).toEqual(["cost_share"]);
    expect(keysOf(untyped("The indirect cost rate may not exceed 10 percent."), none)).toEqual(["indirect"]);
    expect(keysOf(untyped("Equipment over $5,000 needs a quote."), none)).toEqual([]);
  });

  it("every point in POINT_KEYS order, in words with no banned or vendor word, none twice", () => {
    const all = professionalPoints(load("nih-review-only"), {
      federal: true, aiRule: "not_stated", budgetCategories: ["indirect"], humanJudgement: true, handChecks: ["pages:1"],
    });
    expect(all.map((p) => p.key)).toEqual(["budget", "federal", "indirect", "nih_nsf", "ai_rule", "human_judgement", "hand_checks", "strategy_waived"]);
    expect(POINT_KEYS.filter((k) => all.every((p) => p.key !== k))).toEqual(["cost_share"]);
    for (const p of all) {
      expect(p.words.length, p.key).toBeGreaterThan(20);
      expect(bannedIn(p.words), p.key).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------------------------------- what the client checks (spec §16.4)

const nsf = load("nsf-rubric-full");
const PLAN = "The team will build and field-test twenty sensor units during the project.";
const SECOND_PLAN = "The team will report results to the funder each quarter.";
const FIGURE = "The company has 14 employees.";
const BUDGET_FACT = "The budget asks for $275,000 for the lead engineer.";
const bodies: Record<number, SectionBody> = {
  1: { paragraphs: [{ sentences: [{ id: 1, text: "This summary describes the work.", kind: "framing", cites: [] }] }] },
  2: {
    paragraphs: [
      { sentences: [{ id: 1, text: FIGURE, kind: "fact", cites: ["fact:-1105"] }, { id: 2, text: PLAN, kind: "plan", cites: ["claim:-1507"] }] },
      { sentences: [{ id: 3, text: SECOND_PLAN, kind: "plan", cites: [] }] },
    ],
  },
  3: { paragraphs: [{ sentences: [{ id: 1, text: BUDGET_FACT, kind: "fact", cites: ["budget:1"] }] }] },
};
const LINE = { position: 1, period: 1, quantityUnit: null, quantityHundredths: 100, basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null,
  indirectRateBp: null, justification: null } as const;
const rowsOf = (input: WriterInputV1, budget: ExportRows["budget"]): Pick<ExportRows, "input" | "sections" | "versions" | "budget" | "aiRule"> => ({
  input,
  aiRule: { rule: input.packet.aiUse.rule, disclosureText: input.packet.aiUse.disclosureText }, // the funder's rule now: as frozen
  sections: [1, 2, 3].map((id) => ({ id, title: ["Project Summary", "Project Description", "Budget Narrative"][id - 1]!, required: true, limit: null, currentVersionId: 10 + id })),
  versions: [1, 2, 3].map((n) => ({ id: 10 + n, sectionId: n, inputId: 7, action: "manual_edit", body: bodies[n]!, bodyHash: bodyHashOf(bodies[n]!), flags: [] })),
  budget,
});
const budget: ExportRows["budget"] = {
  id: 3,
  lines: [
    { ...LINE, id: 1, category: "personnel", description: "Lead engineer salary", unitCostCents: 27_500_000, amountCents: 27_500_000, fundingSource: "request" },
    { ...LINE, id: 2, position: 2, category: "travel", description: "Field test trips", unitCostCents: 300_000, amountCents: 300_000, fundingSource: "request" },
    { ...LINE, id: 3, position: 3, category: "supplies", description: "Sensor parts", unitCostCents: 1_250_000, amountCents: 1_250_000, fundingSource: "cost_share" },
  ],
};

describe("clientChecks", () => {
  it("lists every plan sentence with its section, every figure with its source, and the budget totals", () => {
    const c = clientChecks(rowsOf(nsf, budget));
    expect(c.plans).toEqual([
      { sectionId: 2, sentenceId: 2, text: PLAN },
      { sectionId: 2, sentenceId: 3, text: SECOND_PLAN },
    ]);
    expect(c.figures).toEqual([
      { sectionId: 2, sentenceId: 1, text: "14", source: "Client fact: Employees: 14 (payroll, October 2026), confirmed 2026-11-05" },
      { sectionId: 2, sentenceId: 2, text: "twenty", source: "Client fact: Expected outcomes: Twenty field-tested sensor units by the end of the project., confirmed 2026-11-06" },
      { sectionId: 3, sentenceId: 1, text: "$275,000", source: "Budget line: Lead engineer salary, $275,000.00" },
    ]);
    // requested, cost share, total
    expect(c.budgetTotalsCents).toEqual([27_800_000, 1_250_000, 29_050_000]);
    expect(c.aiDisclosure).toBeNull(); // the funder's rule is allowed
  });

  it("a figure in a plan sentence counts, a figure with no source says so, and no budget means no totals", () => {
    const body: SectionBody = { paragraphs: [{ sentences: [{ id: 4, text: "The team will hire 2 field technicians.", kind: "plan", cites: [] }] }] };
    const rows = rowsOf(nsf, null);
    const c = clientChecks({ ...rows, versions: [...rows.versions.filter((v) => v.sectionId !== 1), { ...rows.versions[0]!, body, bodyHash: bodyHashOf(body) }] });
    expect(c.figures[0]).toEqual({ sectionId: 1, sentenceId: 4, text: "2", source: "none cited" });
    expect(c.plans[0]).toEqual({ sectionId: 1, sentenceId: 4, text: "The team will hire 2 field technicians." });
    expect(c.budgetTotalsCents).toEqual([]);
  });

  it("gives the AI-use disclosure the funder requires in its own words", () => {
    const cs = load("cost-share-indirect");
    expect(clientChecks({ ...rowsOf(cs, null), sections: [], versions: [] }).aiDisclosure).toBe(
      `The funder requires a disclosure of AI use: "Applicants who use software that generates text must say so in the Project Narrative." The wording to use: "This application was prepared with the help of software that generates text."`,
    );
  });

  // fix round 1 (ruling T23-c): the disclosure is the funder's rule now, not the one frozen in the research
  it("takes the disclosure from the funder's current rule: none once it allows AI, the new wording when it newly asks for one", () => {
    const cs = load("cost-share-indirect");
    expect(clientChecks({ ...rowsOf(cs, null), sections: [], versions: [], aiRule: { rule: "allowed", disclosureText: null } }).aiDisclosure).toBeNull();
    // the frozen rule's quote is of another rule, so only the current wording is given
    expect(clientChecks({ ...rowsOf(nsf, null), aiRule: { rule: "disclosure_required", disclosureText: "Say which parts used AI." } }).aiDisclosure)
      .toBe('The funder requires a disclosure of AI use. The wording to use: "Say which parts used AI."');
    expect(clientChecks({ ...rowsOf(nsf, null), aiRule: { rule: "disclosure_encouraged", disclosureText: null } }).aiDisclosure)
      .toBe("The funder encourages a disclosure of AI use. The funder gives no wording for it.");
  });
});

// Fix wave FW-e M3: countsNow, the twin of private.grant_writer_signoffs_counting, also binds a sign-off to the plan as confirmed
describe("countsNow", () => {
  const budget = { id: 9, confirmed_at: "2026-11-19T12:00:00Z" };
  const given = { versions_hash: versionsHashOf([3, 1]), budget_id: 9, budget_confirmed_at: "2026-11-19T12:00:00Z", plan_hash: "d".repeat(64) };
  it("counts on the same versions, budget confirmation and plan only", () => {
    expect(countsNow(given, versionsHashOf([1, 3]), budget, "d".repeat(64))).toBe(true);
    expect(countsNow(given, versionsHashOf([1, 3]), budget, "e".repeat(64))).toBe(false); // the plan confirmed again with another hash
    expect(countsNow(given, versionsHashOf([1, 3]), budget, null)).toBe(false); // the plan no longer confirmed
    expect(countsNow({ ...given, plan_hash: null }, versionsHashOf([1, 3]), budget, null)).toBe(true);
    expect(countsNow(given, versionsHashOf([1, 4]), budget, "d".repeat(64))).toBe(false);
  });
});
