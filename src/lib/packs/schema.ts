import { z } from "zod";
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

const lists = {
  pipelines: uniqueKeys(pipelineSchema, "pipeline"),
  fields: uniqueKeys(fieldSchema, "field"),
  tags: z.array(text),
  segments: uniqueKeys(segmentSchema, "segment"),
  compliance_flags: z.array(text),
  extensions: z.record(z.string(), z.unknown()),
  // pipeline key -> stage key -> tasks to add to a deal at that stage.
  checklists: z.record(key, z.record(key, checklistListSchema)).optional(),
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
});

export type PackDefinition = z.infer<typeof packSchema>;
export type PackOverlay = z.infer<typeof overlaySchema>;
