import { z } from "zod";
import { FormulaError, parseFormula } from "@/lib/proposals/formula";
import { MODULE_KEYS } from "@/lib/proposals/modules";
import { segmentFilterSchema } from "@/lib/segments/schema";

const key = z.string().regex(/^[a-z0-9_]+$/);
const packKey = z.string().regex(/^[a-z0-9_-]+$/);
const text = z.string().min(1);

// Array of keyed items whose keys must be unique within the list.
function uniqueKeys<T extends z.ZodType<{ key: string }>>(item: T, label: string) {
  return z.array(item).check((ctx) => {
    const seen = new Set<string>();
    ctx.value.forEach((x, i) => {
      if (seen.has(x.key)) {
        ctx.issues.push({ code: "custom", message: `duplicate ${label} key "${x.key}"`, input: ctx.value, path: [i] });
      }
      seen.add(x.key);
    });
  });
}

const stageSchema = z.strictObject({ key, name: text, kind: z.enum(["open", "won", "lost"]) });

const pipelineSchema = z.strictObject({
  key,
  name: text,
  stages: uniqueKeys(stageSchema, "stage"),
}).check((ctx) => {
  const count = (kind: string) => ctx.value.stages.filter((s) => s.kind === kind).length;
  if (count("open") < 1) ctx.issues.push({ code: "custom", message: "pipeline needs at least one open stage", input: ctx.value });
  if (count("won") !== 1) ctx.issues.push({ code: "custom", message: "pipeline needs exactly one won stage", input: ctx.value });
  if (count("lost") < 1) ctx.issues.push({ code: "custom", message: "pipeline needs at least one lost stage", input: ctx.value });
});

// Same list as field_definitions.type in the core schema migration.
const fieldSchema = z.strictObject({
  object: z.enum(["contact", "company", "opportunity"]),
  key,
  label: text,
  type: z.enum(["text", "number", "money", "date", "boolean", "dropdown", "multi-select", "phone", "email", "url"]),
  options: z.array(z.string()).optional(),
  required: z.boolean(),
});

const segmentSchema = z.strictObject({ key, name: text, filter: segmentFilterSchema });

// The 200-character title limit is createTask's.
export const checklistItemSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  due_in_days: z.number().int().min(0).max(365),
});
export type ChecklistItem = z.infer<typeof checklistItemSchema>;
// A stage's whole checklist: 1 to 30 items. Used for the pack format and for reading a stage's stored checklist.
export const checklistListSchema = z.array(checklistItemSchema).min(1).max(30);

// The ROI block: the inputs and estimates behind a proposal's money and time figures. Money is dollars and shares are fractions here.
export const ROI_UNITS = ["count", "share", "money", "hours"] as const;
// The AI-agency deal fields an input can prefill from.
export const DEAL_FIELDS = ["monthly_inbound_calls", "average_job_value"] as const;
// The research file's basis code for a benchmark: V = read on the source's own page; S = search excerpt only; 3P = a third party's
// reading of it; unverified = no record that anyone read it. Only V may be a source on a proposal (ledger PG5).
export const RESEARCH_BASES = ["V", "S", "3P", "unverified"] as const;

// "sourced" = a benchmark with a link and research basis V. "business" = the prospect's own figure, no default. "assumption" = ours,
// labelled as such; a benchmark whose research basis is not V is recorded here, with its source text kept in the note.
const roiInputSchema = z.strictObject({
  key,
  label: text,
  unit: z.enum(ROI_UNITS),
  conservative: z.number().nullable(),
  base: z.number().nullable(),
  basis: z.enum(["sourced", "assumption", "business"]),
  source: z.string(),
  // Stops before ; , ) so a link cut out of a sentence stays clean (F20).
  url: z.string().regex(/^https:\/\/[^\s;,)]+$/).optional(),
  deal_field: z.enum(DEAL_FIELDS).optional(),
  // Only the literal true: the prospect may move this input on the public page (PG2a).
  what_if: z.literal(true).optional(),
  research_basis: z.enum(RESEARCH_BASES).optional(),
  note: text.optional(),
});

const roiEstimateSchema = z.strictObject({
  key,
  section: z.enum(["money", "time"]),
  period: z.enum(["month", "one_time"]),
  module: z.enum(MODULE_KEYS),
  need: text,
  why: text,
  // "Assumption" when the evidence is ours.
  why_source: text,
  why_url: z.string().regex(/^https:\/\/[^\s;,)]+$/).optional(),
  // A time estimate's formula gives hours; the builder applies the wage.
  formula: text,
});

export const roiSchema = z
  .strictObject({
    unit: z.strictObject({ input: key, label: text }),
    inputs: uniqueKeys(roiInputSchema, "input"),
    estimates: uniqueKeys(roiEstimateSchema, "estimate"),
  })
  .check((ctx) => {
    const { unit, inputs, estimates } = ctx.value;
    const issue = (message: string, path: (string | number)[]) => ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    const byKey = new Map(inputs.map((i) => [i.key, i]));

    estimates.forEach((e, i) => {
      try {
        for (const name of parseFormula(e.formula).names) {
          if (!byKey.has(name)) issue(`estimate "${e.key}" names "${name}", which is not an input of this pack`, ["estimates", i, "formula"]);
        }
      } catch (err) {
        if (!(err instanceof FormulaError)) throw err;
        issue(`estimate "${e.key}" has a formula that does not parse: ${err.message}`, ["estimates", i, "formula"]);
      }
      if (e.section === "time" && e.period !== "month") issue(`estimate "${e.key}": a time estimate is monthly`, ["estimates", i, "period"]);
    });

    if (byKey.get(unit.input)?.unit !== "money") issue(`unit "${unit.input}" must be a money input of this pack`, ["unit", "input"]);
    if (estimates.some((e) => e.section === "time") && byKey.get("cost_per_hour")?.unit !== "money") {
      issue("a time estimate needs the money input cost_per_hour", ["inputs"]);
    }

    inputs.forEach((x, i) => {
      const at = ["inputs", i];
      if (x.basis === "business") {
        if (x.conservative !== null || x.base !== null) issue(`input "${x.key}": a business figure has no benchmark values`, at);
      } else if (x.conservative === null || x.base === null) {
        issue(`input "${x.key}" needs conservative and base values`, at);
      }
      if (x.unit === "share" && [x.conservative, x.base].some((v) => v !== null && (v < 0 || v > 1))) {
        issue(`input "${x.key}": a share is between 0 and 1`, at);
      }
      if (x.basis === "sourced") {
        if (!x.source.trim()) issue(`input "${x.key}" is sourced but has no source`, at);
        if (!x.url) issue(`input "${x.key}" is sourced but has no link`, at);
        if (x.research_basis !== "V") issue(`input "${x.key}" is sourced, so its research basis must be V`, at);
      } else if (x.research_basis && x.research_basis !== "V" && !x.note?.trim()) {
        issue(`input "${x.key}" has research basis ${x.research_basis}, so it needs a note saying why it is not a source`, at);
      }
    });
  });

export type RoiInput = z.infer<typeof roiInputSchema>;
export type RoiEstimate = z.infer<typeof roiEstimateSchema>;
export type RoiBlock = z.infer<typeof roiSchema>;

// PG5(b): true when any input the formula uses is an assumption. Later steps hide such an estimate unless the owner shows it. A formula
// that does not parse, or an input the pack does not have, also counts: when in doubt the estimate stays hidden.
export function estimateRestsOnAssumption(estimate: Pick<RoiEstimate, "formula">, inputs: readonly Pick<RoiInput, "key" | "basis">[]): boolean {
  let names: string[];
  try {
    names = parseFormula(estimate.formula).names;
  } catch (err) {
    if (err instanceof FormulaError) return true;
    throw err;
  }
  const basis = new Map(inputs.map((i) => [i.key, i.basis]));
  return names.some((name) => (basis.get(name) ?? "assumption") === "assumption");
}

const lists = {
  pipelines: uniqueKeys(pipelineSchema, "pipeline"),
  fields: uniqueKeys(fieldSchema, "field"),
  tags: z.array(text),
  segments: uniqueKeys(segmentSchema, "segment"),
  compliance_flags: z.array(text),
  extensions: z.record(z.string(), z.unknown()),
  // pipeline key -> stage key -> tasks to add to a deal at that stage.
  checklists: z.record(key, z.record(key, checklistListSchema)).optional(),
  roi: roiSchema.optional(),
};

export const packSchema = z
  .strictObject({
    key: packKey,
    version: z.number().int().min(1),
    name: text,
    archetype: z.enum(["appointment", "membership", "job-estimate", "consult", "visit", "b2b"]),
    ...lists,
  })
  .check((ctx) => {
    // A checklist belongs to a stage of this pack. Published packs are immutable, so a typo must fail early.
    const stageKeys = new Map(ctx.value.pipelines.map((p) => [p.key, new Set(p.stages.map((s) => s.key))]));
    for (const [pipelineKey, byStage] of Object.entries(ctx.value.checklists ?? {})) {
      for (const stageKey of Object.keys(byStage)) {
        if (stageKeys.get(pipelineKey)?.has(stageKey)) continue;
        ctx.issues.push({
          code: "custom",
          message: `checklist "${pipelineKey}/${stageKey}" names no stage of this pack`,
          input: ctx.value,
          path: ["checklists", pipelineKey, stageKey],
        });
      }
    }
    // Segments filter contacts, so custom.<key> must name a contact field of this pack.
    const contactFields = new Set(ctx.value.fields.filter((f) => f.object === "contact").map((f) => f.key));
    ctx.value.segments.forEach((segment, i) =>
      segment.filter.all.forEach((condition, j) => {
        if (!condition.field.startsWith("custom.")) return;
        const key = condition.field.slice("custom.".length);
        if (contactFields.has(key)) return;
        ctx.issues.push({
          code: "custom",
          message: `segment "${segment.key}" uses ${condition.field}, but the pack defines no contact field "${key}"`,
          input: ctx.value,
          path: ["segments", i, "filter", "all", j, "field"],
        });
      }),
    );
  });

export const overlaySchema = z.strictObject({
  key: packKey,
  version: z.number().int().min(1),
  name: text,
  base: packKey,
  pipelines: lists.pipelines.optional(),
  fields: lists.fields.optional(),
  tags: lists.tags.optional(),
  segments: lists.segments.optional(),
  compliance_flags: lists.compliance_flags.optional(),
  extensions: lists.extensions.optional(),
  checklists: lists.checklists,
  roi: lists.roi,
});

export type PackDefinition = z.infer<typeof packSchema>;
export type PackOverlay = z.infer<typeof overlaySchema>;
