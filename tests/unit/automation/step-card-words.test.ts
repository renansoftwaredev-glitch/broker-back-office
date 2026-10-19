import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { type Builder, BuilderContext, CalcFields, ConditionSets, fitted, ParamFields } from "@/components/step-card";
import { actionSpec, triggerSpec } from "@/lib/automation/catalog";
import { CONDITION_FIELDS } from "@/lib/automation/conditions";
import type { BranchWhen } from "@/lib/automation/conditions";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import type { BuilderOptions } from "@/lib/automation/load";
import { describeNames } from "@/lib/automation/registry";

// Task 92-10b fix round 1 (M2, M3): what the step card's selects and the condition editor say, rendered as the builder renders them. The
// words are the components' own, so a component that stops using them fails here (builder-words.test.ts only lists them).
const fields = [
  { object: "contact", key: "last_service", label: "Last service", type: "date", options: null },
  { object: "contact", key: "visits", label: "Visits", type: "number", options: null },
];
const pipelines = [{ key: "sales", name: "Sales", stages: [{ key: "quote", name: "Quote sent" }] }];
const options = { pipelines, fields, tags: [], endpoints: [] } as unknown as BuilderOptions;
const def = {
  schema: 1,
  triggers: [{ id: "t_stage001", kind: "opportunity.stage_entered", params: { pipeline_key: "sales", stage_key: "quote" } }],
  nodes: [],
  settings: { subject: "opportunity" },
} as unknown as WorkflowDefinition;

const render = (node: ReactElement, over: Partial<Builder> = {}) =>
  renderToStaticMarkup(
    createElement(
      BuilderContext.Provider,
      { value: { options, def, names: describeNames(fields, [], pipelines), timezone: "UTC", sample: {}, statusOnly: false, ...over } as unknown as Builder },
      node,
    ),
  );
const noop = () => {};

// the text of the option a select shows as chosen
const chosen = (html: string, id: string): string | undefined => {
  const block = new RegExp(`<select[^>]*\\bid="${id}"[^>]*>(.*?)</select>`, "s").exec(html)?.[1] ?? "";
  return /<option[^>]*\bselected=""[^>]*>([^<]*)</.exec(block)?.[1];
};
const params = (fieldsOf: Parameters<typeof ParamFields>[0]["fields"], saved: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  render(createElement(ParamFields, { id: "p", fields: fieldsOf, params: saved, where: "trigger", onChange: noop, ...extra }));

// C109 / C112: a saved pipeline, stage or field the client lacks keeps its place in the select, in words, never the blank choice
test("a trigger's pipeline and stage selects name a saved pipeline or stage that is gone, not 'Choose a ...'", () => {
  const stageTrigger = triggerSpec("opportunity.stage_entered")!.fields;
  const known = params(stageTrigger, { pipeline_key: "sales", stage_key: "quote" });
  expect(chosen(known, "p-pipeline_key")).toBe("Sales");
  expect(chosen(known, "p-stage_key")).toBe("Quote sent");

  const stageGone = params(stageTrigger, { pipeline_key: "sales", stage_key: "deleted" });
  expect(chosen(stageGone, "p-stage_key")).toBe("A stage this pipeline does not have");

  const pipelineGone = params(stageTrigger, { pipeline_key: "removed", stage_key: "quote" });
  expect(chosen(pipelineGone, "p-pipeline_key")).toBe("A pipeline this client does not have");
  // a stage of a pipeline the client lacks has no stage list to be in
  expect(chosen(pipelineGone, "p-stage_key")).toBe("A stage this pipeline does not have");

  // nothing saved yet: the blank choice, with no "does not have" option
  const empty = params(stageTrigger, {});
  expect(chosen(empty, "p-pipeline_key")).toBe("Choose a pipeline");
  expect(empty).not.toContain("does not have");
});

test("a step's field select names a saved field the client lacks, and a known one by its label", () => {
  const setField = actionSpec("set_field")!.fields;
  expect(chosen(params(setField, { object: "contact", key: "last_service" }), "p-key")).toBe("Last service");
  expect(chosen(params(setField, { object: "contact", key: "gone_field" }), "p-key")).toBe("A field this client does not have");
  expect(chosen(params(setField, { object: "contact" }), "p-key")).toBe("Choose a field");
});

// C112: the same words in "Calculate a value" and in a condition's field and choice
test("'Calculate a value' and a condition say a field the client lacks and a choice that is gone in the gallery's words", () => {
  const calc = render(createElement(CalcFields, { id: "c", params: { object: "contact", field: "gone_field" }, onChange: noop }));
  expect(chosen(calc, "c-field")).toBe("A field this client does not have");
  expect(calc).not.toContain("no longer exists");

  const when = (condition: BranchWhen["any"][number]["all"][number]): BranchWhen => ({ any: [{ all: [condition] }] });
  const conditions = (condition: BranchWhen["any"][number]["all"][number]) => render(createElement(ConditionSets, { id: "w", legend: "Conditions", lead: "Takes this path when", when: when(condition), onChange: noop }));

  const fieldGone = conditions({ field: "contact.custom.gone_field", op: "is_empty" });
  expect(chosen(fieldGone, "w-s0-c0-field")).toBe("A field this client does not have");
  expect(fieldGone).toContain("Takes this path when: A field this client does not have is empty");

  const choiceGone = conditions({ field: "deal.stage_kind", op: "eq", value: "archived" });
  expect(chosen(choiceGone, "w-s0-c0-value")).toBe("A choice that is not available");
  expect(choiceGone).toContain("Takes this path when: Deal stage type is a choice that is not available");
  expect(choiceGone).not.toContain("no longer exists");
});

// M3: a "Workflow trigger" condition reads the trigger's sentence quoted and in lower case, as the gallery says it
test("a 'Workflow trigger' condition reads naturally, never 'is A deal enters'", () => {
  const html = render(createElement(ConditionSets, { id: "w", legend: "Conditions", lead: "Takes this path when", when: { any: [{ all: [{ field: "run.trigger", op: "eq", value: "t_stage001" }] }] }, onChange: noop }));
  // the select still lists the trigger's sentence as a label of its own
  expect(chosen(html, "w-s0-c0-value")).toBe("A deal enters the stage Quote sent in the Sales pipeline");
  // the sentence is quoted and starts in lower case
  expect(html).toContain("Takes this path when: Workflow trigger is “a deal enters the stage Quote sent in the Sales pipeline”");
  expect(html).not.toMatch(/Workflow trigger is (?:not )?A deal/);

  // a trigger the workflow no longer has is not quoted as if it were a sentence, and reads as the gallery reads it (C142 d)
  const gone = render(createElement(ConditionSets, { id: "w", legend: "Conditions", lead: "Takes this path when", when: { any: [{ all: [{ field: "run.trigger", op: "neq", value: "t_gone0001" }] }] }, onChange: noop }));
  expect(gone).toContain("Workflow trigger is not a trigger it no longer has");
});

// C117: "now" is a choice of its own on the appointment's start
const startsAt = CONDITION_FIELDS.find((f) => f.key === "appointment.starts_at")!;

test("an appointment start compared with now shows 'Now, when this step runs' and no date box; a day shows the box", () => {
  const row = (condition: { field: string; op: "gte" | "lte"; value: string }) =>
    render(createElement(ConditionSets, { id: "w", legend: "Conditions", lead: "Takes this path when", when: { any: [{ all: [condition] }] }, onChange: noop }));

  const now = row({ field: "appointment.starts_at", op: "gte", value: "now" });
  expect(chosen(now, "w-s0-c0-when")).toBe("Now, when this step runs");
  expect(now).toContain(">A date</option>");
  expect(now).not.toContain('type="date"');

  const day = row({ field: "appointment.starts_at", op: "gte", value: "2026-10-20" });
  expect(chosen(day, "w-s0-c0-when")).toBe("A date");
  expect(day).toMatch(/<input[^>]*type="date"[^>]*value="2026-10-20"/);

  // a calendar date (a due date) is never compared with now
  const due = row({ field: "invoice.due_on", op: "lte", value: "2026-10-20" });
  expect(due).not.toContain("Compared with");
  expect(due).toMatch(/<input[^>]*type="date"/);
});

test("changing the operator keeps 'now'; a day stays a day; changing the field starts from today", () => {
  const was = { field: "appointment.starts_at", op: "gte", value: "now" } as const;
  for (const op of ["gte", "lte", "eq"] as const) expect(fitted(startsAt, op, was, [], "UTC")).toEqual({ field: "appointment.starts_at", op, value: "now" });
  expect(fitted(startsAt, "lte", { ...was, value: "2026-10-20" }, [], "UTC")).toEqual({ field: "appointment.starts_at", op: "lte", value: "2026-10-20" });
  // a different field has no 'now' to keep: today's date
  const other = fitted(startsAt, "gte", { field: "invoice.due_on", op: "gte", value: "now" }, [], "UTC");
  expect(other.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
