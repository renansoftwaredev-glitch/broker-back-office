import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildSkeleton, limitOf } from "@/lib/grants/writer/plan/skeleton";
import { splitWordBudget } from "@/lib/grants/writer/plan/budget-words";
import type { CriterionView, WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";

type SubmissionItem = WriterInputV1["packet"]["requirements"]["submission"][number];
const load = (n: string) => JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${n}.json`, "utf8")) as WriterInputV1;

describe("buildSkeleton", () => {
  it("nsf: one section per named part in order, criteria mapped, limits by unit", () => {
    const s = buildSkeleton(load("nsf-rubric-full"));
    expect(s.sections.map((x) => x.title)).toEqual(["Project Summary", "Project Description", "Commercialization Plan"]);
    expect(s.sections.every((x) => x.required && x.sourceRefKeys.length === 1)).toBe(true);
    expect(s.sections[1]!.limit).toEqual({ kind: "words", value: 2500, refKey: "item:-1401" });
    expect(s.sections[0]!.limit).toEqual({ kind: "characters", value: 4600, refKey: "item:-1402" });
    expect(s.sections.map((x) => x.criterionRefKeys)).toEqual([[], ["item:-1408", "item:-1409"], ["item:-1410"]]);
    expect(s.unplacedCriteria).toEqual([]);
    expect(s.sections[1]!.wordBudget).toEqual({ "item:-1408": 1563, "item:-1409": 937 });
    expect(s.sections.map((x) => x.wordBudget === null)).toEqual([true, false, true]);
    expect(s.attachments).toEqual(["Letter of support"]);
    expect(s.sections.map((x) => x.title)).not.toContain("Letter of support");
  });
  it("state-no-rubric: sections from instructions only", () => {
    const s = buildSkeleton(load("state-no-rubric"));
    expect(s.sections).toHaveLength(3);
    expect(s.unplacedCriteria).toEqual([]);
  });
  it("no-parts: one section per top-level criterion, limits matched", () => {
    const s = buildSkeleton(load("no-parts"));
    expect(s.sections.map((x) => x.title)).toEqual(["Need", "Solution", "Team"]);
    expect(s.sections[0]!.limit?.kind).toBe("words");
    expect(s.sections[1]!.limit?.kind).toBe("characters");
    expect(s.sections[0]!.criterionRefKeys).toEqual(["item:-5408"]);
  });
  it("a child criterion maps with its parent and is not a section", () => {
    const i = load("no-parts");
    if (!i.packet.rubric.published) throw new Error("fixture");
    const c = i.packet.rubric.criteria as [CriterionView, CriterionView, CriterionView];
    c[2] = { ...c[2], value: { ...c[2].value!, parent_item_id: c[0].id } };
    const s = buildSkeleton(i);
    expect(s.sections.map((x) => x.title)).toEqual(["Need", "Solution"]);
    expect(s.sections[0]!.criterionRefKeys).toEqual(["item:-5408", "item:-5410"]);
    // the parent is not a leaf: only its child counts, so one leaf means no split
    expect(s.sections[0]!.wordBudget).toBeNull();
  });
  it("a parent with two children splits across the children only", () => {
    const i = load("no-parts");
    if (!i.packet.rubric.published) throw new Error("fixture");
    const c = i.packet.rubric.criteria as [CriterionView, CriterionView, CriterionView];
    c[1] = { ...c[1], value: { ...c[1].value!, parent_item_id: c[0].id } };
    c[2] = { ...c[2], value: { ...c[2].value!, parent_item_id: c[0].id } };
    const s = buildSkeleton(i);
    expect(s.sections.map((x) => x.title)).toEqual(["Need"]);
    expect(s.sections[0]!.criterionRefKeys).toEqual(["item:-5408", "item:-5409", "item:-5410"]);
    expect(s.sections[0]!.wordBudget).toEqual({ "item:-5409": 267, "item:-5410": 133 });
  });
  // sync S4: Phase 3 (FR-7) nests a notice's "(2)" under its 4.e, which is under its 4
  it("a sub-criterion of a sub-criterion maps with its top-level parent too", () => {
    const i = load("no-parts");
    if (!i.packet.rubric.published) throw new Error("fixture");
    const c = i.packet.rubric.criteria as [CriterionView, CriterionView, CriterionView];
    c[1] = { ...c[1], value: { ...c[1].value!, parent_item_id: c[0].id } };
    c[2] = { ...c[2], value: { ...c[2].value!, parent_item_id: c[1].id } };
    const s = buildSkeleton(i);
    expect(s.sections.map((x) => x.title)).toEqual(["Need"]);
    expect(s.sections[0]!.criterionRefKeys).toEqual(["item:-5408", "item:-5409", "item:-5410"]);
    expect(s.unplacedCriteria).toEqual([]);
  });
  function withParts(names: [string, string][], criterion: string): WriterInputV1 {
    const i = load("state-no-rubric");
    const tpl = i.packet.requirements.instructions[0]!;
    i.packet.requirements.instructions = names.map(([name, text], n) => ({ ...tpl, id: -9000 - n, text, value: { name } }));
    const crit = (load("no-parts").packet.rubric as { criteria: CriterionView[] }).criteria[0]!;
    i.packet.rubric = { published: true, criteria: [{ ...crit, id: -9100, text: criterion }] };
    return i;
  }
  it("a short criterion name does not match inside a longer word", () => {
    const s = buildSkeleton(withParts([["Plan", "Describe the plan. Funds are needed for it."], ["Team", "Describe the team."]], "Need: why it matters"));
    expect(s.sections.flatMap((x) => x.criterionRefKeys)).toEqual([]);
    expect(s.unplacedCriteria).toEqual(["item:-9100"]);
  });
  it("a whole-word match in one instruction places the criterion", () => {
    const s = buildSkeleton(withParts([["Plan", "Describe the need and the plan."], ["Team", "Describe the team."]], "Need: why it matters"));
    expect(s.sections.map((x) => x.criterionRefKeys)).toEqual([["item:-9100"], []]);
  });
  // ruling M-j: every criterion no section answers is listed for staff, each once, so none is dropped silently
  const rubricOf = (i: WriterInputV1, rows: [number, string, number | null][]) => {
    const tpl = (load("no-parts").packet.rubric as { criteria: CriterionView[] }).criteria[0]!;
    i.packet.rubric = { published: true, criteria: rows.map(([id, text, parent]) => ({ ...tpl, id, text, value: { ...tpl.value!, parent_item_id: parent } })) };
    return i;
  };
  it("M-j: the sub-criteria of a criterion the plan cannot place are listed with it, at any depth, in the rubric's order", () => {
    const i = rubricOf(withParts([["Plan", "Describe the plan."], ["Team", "Describe the team."]], "x"), [
      [-9100, "Capacity: what the applicant can do", null], [-9101, "Capacity a", -9100], [-9102, "Team: who does the work", null], [-9103, "Team a", -9102],
      [-9104, "Capacity a (2)", -9101]]);
    const s = buildSkeleton(i);
    expect(s.sections.map((x) => x.criterionRefKeys)).toEqual([[], ["item:-9102", "item:-9103"]]);
    expect(s.unplacedCriteria).toEqual(["item:-9100", "item:-9101", "item:-9104"]);
  });
  it("M-j: a sub-criterion whose parent the rubric does not hold is listed, with parts and without", () => {
    const rows: [number, string, number | null][] = [[-9100, "Team: who does the work", null], [-9105, "Budget realism", -9999]];
    const parts = buildSkeleton(rubricOf(withParts([["Plan", "Describe the plan."], ["Team", "Describe the team."]], "x"), rows));
    expect([parts.sections.flatMap((x) => x.criterionRefKeys), parts.unplacedCriteria]).toEqual([["item:-9100"], ["item:-9105"]]);
    const none = buildSkeleton(rubricOf(load("no-parts"), rows));
    expect([none.sections.flatMap((x) => x.criterionRefKeys), none.unplacedCriteria]).toEqual([["item:-9100"], ["item:-9105"]]);
  });
  it("M-j: on every fixture each criterion is in one section or listed, never both and never neither", () => {
    for (const name of ["cost-share-indirect", "nih-review-only", "no-parts", "nsf-rubric-full", "state-no-rubric"]) {
      const i = load(name);
      const s = buildSkeleton(i);
      const all = i.packet.rubric.published ? i.packet.rubric.criteria.map((c) => `item:${c.id}`) : [];
      expect([...s.sections.flatMap((x) => x.criterionRefKeys), ...s.unplacedCriteria].sort(), name).toEqual([...all].sort());
    }
  });
  it("a criterion named by two instructions is unplaced, never in both", () => {
    const s = buildSkeleton(withParts([["Plan", "Show the need."], ["Team", "Say why the need is real."]], "Need: why it matters"));
    expect(s.sections.flatMap((x) => x.criterionRefKeys)).toEqual([]);
    expect(s.unplacedCriteria).toEqual(["item:-9100"]);
  });
  it("an exact title wins over instruction mentions", () => {
    const s = buildSkeleton(withParts([["Plan", "Show the need."], ["Need", "Say it."]], "Need: why it matters"));
    expect(s.sections.map((x) => x.criterionRefKeys)).toEqual([[], ["item:-9100"]]);
  });
  it("duplicate titles get -2 and -3 section keys", () => {
    const s = buildSkeleton(withParts([["Plan", "a"], ["Plan", "b"], ["Plan", "c"]], "Other: x"));
    expect(s.sections.map((x) => x.sectionKey)).toEqual(["plan", "plan-2", "plan-3"]);
  });
  it("neither parts nor criteria: empty sections, never throws", () => {
    const i = load("no-parts");
    if (!i.packet.rubric.published) throw new Error("fixture");
    const note = { ...i.packet.rubric.criteria[0], claim_type: "missing_evidence" as const, value: null };
    i.packet.rubric = { published: false, note } as never;
    const s = buildSkeleton(i);
    expect(s.sections).toEqual([]);
    expect(s.handChecks.map((h) => h.reason)).toEqual(["no_matching_section", "no_matching_section"]);
  });
  it("unknown unit and unmatched name go to hand checks", () => {
    const i = load("nsf-rubric-full");
    const [a, b] = i.packet.requirements.submission as [SubmissionItem, SubmissionItem];
    if (a.value?.kind !== "word_limit" || b.value?.kind !== "word_limit") throw new Error("fixture");
    a.value.unit = "lines";
    b.value.name = "Nothing like it";
    const s = buildSkeleton(i);
    expect(s.handChecks).toEqual([
      { refKey: "item:-1401", reason: "unknown_unit" },
      { refKey: "item:-1402", reason: "no_matching_section" },
    ]);
  });
  it("a second limit on one section goes to the hand checks", () => {
    const i = load("no-parts");
    const [a, b] = i.packet.requirements.submission as [SubmissionItem, SubmissionItem];
    if (a.value?.kind !== "word_limit" || b.value?.kind !== "word_limit") throw new Error("fixture");
    b.value.name = a.value.name;
    b.value.unit = "words";
    const s = buildSkeleton(i);
    expect(s.sections[0]!.limit).toEqual({ kind: "words", value: 400, refKey: "item:-5401" });
    expect(s.handChecks).toEqual([{ refKey: "item:-5402", reason: "second_limit" }]);
  });
  // ruling T26b-c: a rule the research stored no typed value for is the funder's rule still: a plan hand check, its statement shown
  it("a submission rule or a budget rule with no typed value goes to the hand checks", () => {
    const i = load("nsf-rubric-full");
    const before = buildSkeleton(i).handChecks;
    const [submission] = i.packet.requirements.submission;
    const [budget] = i.packet.requirements.budgetRules;
    submission!.value = null;
    budget!.value = null;
    expect(buildSkeleton(i).handChecks).toEqual([...before, { refKey: `item:${submission!.id}`, reason: "no_typed_value" },
      { refKey: `item:${budget!.id}`, reason: "no_typed_value" }]);
  });
  it("budgetNeeded from a rule or an award range", () => {
    expect(buildSkeleton(load("cost-share-indirect")).budgetNeeded).toBe(true);
    const i = load("no-parts");
    i.packet.requirements.budgetRules = [];
    i.opportunity.awardFloorCents = null;
    i.opportunity.awardCeilingCents = null;
    expect(buildSkeleton(i).budgetNeeded).toBe(false);
    i.opportunity.awardCeilingCents = 5000;
    expect(buildSkeleton(i).budgetNeeded).toBe(true);
  });
  it("every title and key is clean and every title is in the input", () => {
    for (const n of ["nsf-rubric-full", "state-no-rubric", "no-parts", "cost-share-indirect", "nih-review-only"]) {
      const i = load(n);
      const raw = JSON.stringify(i);
      const s = buildSkeleton(i);
      for (const x of s.sections) {
        expect(raw).toContain(JSON.stringify(x.title).slice(1, -1));
        expect(x.sectionKey).toMatch(/^[a-z0-9-]{1,60}$/);
      }
      expect(new Set(s.sections.map((x) => x.sectionKey)).size).toBe(s.sections.length);
    }
  });
});

describe("splitWordBudget", () => {
  it("splits by points", () => expect(splitWordBudget(500, [{ refKey: "a", points: 30 }, { refKey: "b", points: 20 }])).toEqual({ a: 300, b: 200 }));
  it("splits equally without points, remainder to the first", () => {
    expect(splitWordBudget(10, [{ refKey: "a", points: null }, { refKey: "b", points: null }, { refKey: "c", points: null }])).toEqual({ a: 4, b: 3, c: 3 });
  });
  it("always sums to the limit", () => {
    for (const lim of [1, 7, 333, 2500])
      expect(Object.values(splitWordBudget(lim, [{ refKey: "a", points: 33 }, { refKey: "b", points: 33 }, { refKey: "c", points: 34 }])).reduce((x, y) => x + y, 0)).toBe(lim);
  });
});

// Task 7 fix round 1 (I2): the limits the Plan page lets staff apply are the skeleton's own
describe("limitOf", () => {
  const [words] = load("nsf-rubric-full").packet.requirements.submission;
  const item = (value: Partial<SubmissionItem["value"]>): SubmissionItem => ({ ...words!, id: -9, value: { ...words!.value!, ...value } });
  it("reads words, characters and pages; anything else is checked by hand", () => {
    expect(limitOf(words!)).toEqual({ kind: "words", value: 2500, refKey: "item:-1401" });
    expect(limitOf(item({ unit: "Characters" }))).toEqual({ kind: "characters", value: 2500, refKey: "item:-9" });
    expect(limitOf(item({ kind: "page_limit", number: 15, unit: null }))).toEqual({ kind: "pages", value: 15, refKey: "item:-9" });
    for (const value of [{ unit: "lines" }, { number: null }, { number: 2.5 }, { number: 0 }, { kind: "attachment" as const }])
      expect(limitOf(item(value)), JSON.stringify(value)).toBeNull();
  });
});

