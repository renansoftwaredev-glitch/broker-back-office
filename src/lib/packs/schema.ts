import { z } from "zod";
import { FormulaError, parseFormula } from "@/lib/proposals/formula";
import { MODULE_KEYS } from "@/lib/proposals/modules";
import { segmentFilterSchema } from "@/lib/segments/schema";

const key = z.string().regex(/^[a-z0-9_]+$/);
const packKey = z.string().regex(/^[a-z0-9_-]+$/);
const text = z.string().min(1);

// Array of keyed items whose keys must be unique within the list.
export function uniqueKeys<T extends z.ZodType<{ key: string }>>(item: T, label: string) {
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
// The research file's basis code for a benchmark or an estimate's evidence: V = the source's own page was fetched and read; S = a search
// excerpt only; 3P = a third party's reading of it; unverified = no record that anyone read it; vendor = read on a software vendor's own
// page, which a prospect is never shown (Ruling EN405). Only V may be shown as a source (ledger PG5).
export const RESEARCH_BASES = ["V", "S", "3P", "unverified", "vendor"] as const;

export const httpsLink = z.string().regex(/^https:\/\/[^\s;,)]+$/); // stops before ; , ) so a link cut out of a sentence stays clean (F20)

// basis "sourced": a benchmark with a link and research basis V. "business": the prospect's own figure, no default. "assumption": ours,
// labelled as such. A benchmark whose research basis is not V is recorded as an assumption: `source` keeps the research text as written and
// `note` says in plain words why it is not a source. A link sits only on a source, or on a benchmark with a research basis and a note, and
// only when its page shows every figure of the input.
const roiInputSchema = z.strictObject({
  key,
  label: text,
  unit: z.enum(ROI_UNITS),
  conservative: z.number().nullable(),
  base: z.number().nullable(),
  basis: z.enum(["sourced", "assumption", "business"]),
  source: z.string(),
  url: httpsLink.optional(),
  deal_field: z.enum(DEAL_FIELDS).optional(),
  // Only the literal true: the prospect may move this input on the public page (PG2a).
  what_if: z.literal(true).optional(),
  research_basis: z.enum(RESEARCH_BASES).optional(),
  note: text.optional(),
});

// why_basis "V": the evidence behind `why` is a page that was fetched and read, so `why_source` and `why_url` are shown as a citation.
// "assumption": they are not shown as a citation; `why_research_basis` records why (the code of the source), unless the evidence is ours.
// "business": the evidence is the prospect's own figure, so `why` is shown labelled "Your figure" (the `why_source`) and never cited.
const roiEstimateSchema = z.strictObject({
  key,
  section: z.enum(["money", "time"]),
  period: z.enum(["month", "one_time"]),
  module: z.enum(MODULE_KEYS),
  need: text,
  why: text,
  // "Assumption" when the evidence is ours; "Your figure" when it is the prospect's.
  why_source: text,
  why_url: httpsLink.optional(),
  why_basis: z.enum(["V", "assumption", "business"]),
  why_research_basis: z.enum(RESEARCH_BASES).optional(),
  // A time estimate's formula gives hours; the builder applies the wage.
  formula: text,
});

const NOT_NEGATIVE = { money: "a money figure", count: "a count", hours: "a number of hours" } as const;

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
      const at = ["estimates", i];
      let names: string[] | null = null; // stays null when the formula does not parse (one message for that)
      try {
        names = parseFormula(e.formula).names;
        for (const name of names) {
          if (!byKey.has(name)) issue(`estimate "${e.key}" names "${name}", which is not an input of this pack`, [...at, "formula"]);
        }
        // PG3: the wage is applied only by the builder, to the hours given back, and only when the owner shows it.
        if (names.includes("cost_per_hour")) issue(`estimate "${e.key}": no formula names cost_per_hour; the builder applies the wage to the hours`, [...at, "formula"]);
        // A constant alone gives hours nobody stated. A formula that is one input name is labelled by that input; anything else stays computed.
        if (e.section === "time" && names.length === 0) issue(`estimate "${e.key}": a time estimate's formula names at least one input`, [...at, "formula"]);
        // The public what-if moves a time figure only when its formula is that one input.
        if (e.section === "time" && e.formula.trim() !== names[0] && names.some((n) => byKey.get(n)?.what_if)) {
          issue(`estimate "${e.key}": a time formula built from more than one name has no what-if input`, [...at, "formula"]);
        }
      } catch (err) {
        if (!(err instanceof FormulaError)) throw err;
        issue(`estimate "${e.key}" has a formula that does not parse: ${err.message}`, [...at, "formula"]);
      }
      if (e.section === "time" && e.period !== "month") issue(`estimate "${e.key}": a time estimate is monthly`, [...at, "period"]);
      if (e.why_basis === "V") {
        if (e.why_source === "Assumption") issue(`estimate "${e.key}": "Assumption" evidence cannot be V`, at);
        if (!e.why_url) issue(`estimate "${e.key}": V evidence needs a link`, at);
        if (e.why_research_basis !== "V") issue(`estimate "${e.key}": V evidence must have research basis V`, at);
      } else if (e.why_basis === "business") {
        // FC23: its own branch, before the rule that evidence which is not V needs a research basis.
        if (e.why_source !== "Your figure") issue(`estimate "${e.key}": business evidence reads "Your figure"`, at);
        if (e.why_url) issue(`estimate "${e.key}": only V evidence carries a link`, at);
        if (e.why_research_basis) issue(`estimate "${e.key}": business evidence has no research basis`, at);
        // A constant alone is nobody's figure.
        if (names !== null && (names.length === 0 || names.some((name) => byKey.get(name)?.basis !== "business"))) {
          issue(`estimate "${e.key}": business evidence rests only on the prospect's figures`, at);
        }
      } else if (e.why_url) {
        issue(`estimate "${e.key}": only V evidence carries a link`, at);
      } else if (e.why_research_basis === "V") {
        issue(`estimate "${e.key}": evidence with research basis V is marked V`, at);
      } else if (e.why_source !== "Assumption" && !e.why_research_basis) {
        issue(`estimate "${e.key}": evidence that is not V needs a research basis`, at);
      }
    });

    if (byKey.get(unit.input)?.unit !== "money") issue(`unit "${unit.input}" must be a money input of this pack`, ["unit", "input"]);
    if (estimates.some((e) => e.section === "time") && byKey.get("cost_per_hour")?.unit !== "money") {
      issue("a time estimate needs the money input cost_per_hour", ["inputs"]);
    }

    inputs.forEach((x, i) => {
      const at = ["inputs", i];
      const values = [x.conservative, x.base];
      if (x.basis === "business") {
        if (x.conservative !== null || x.base !== null) issue(`input "${x.key}": a business figure has no benchmark values`, at);
      } else if (x.conservative === null || x.base === null) {
        issue(`input "${x.key}" needs conservative and base values`, at);
      } else if (x.conservative > x.base) {
        issue(`input "${x.key}": the conservative value is above the base`, at);
      }
      // PG3: a slider on the wage would put a dollar time cost on the public page.
      if (x.key === "cost_per_hour" && x.what_if) issue('input "cost_per_hour" is never a what-if input', at);
      if (x.unit === "share" && values.some((v) => v !== null && (v < 0 || v > 1))) issue(`input "${x.key}": a share is between 0 and 1`, at);
      if (x.unit !== "share" && values.some((v) => v !== null && v < 0)) issue(`input "${x.key}": ${NOT_NEGATIVE[x.unit]} is not negative`, at);
      if (x.basis === "sourced") {
        if (!x.source.trim()) issue(`input "${x.key}" is sourced but has no source`, at);
        if (!x.url) issue(`input "${x.key}" is sourced but has no link`, at);
        if (x.research_basis !== "V") issue(`input "${x.key}" is sourced, so its research basis must be V`, at);
      } else {
        if (x.research_basis && x.research_basis !== "V" && !x.note?.trim()) {
          issue(`input "${x.key}" has research basis ${x.research_basis}, so it needs a note saying why it is not a source`, at);
        } else if (x.url && (x.basis === "business" || !(x.research_basis && x.note?.trim()))) {
          issue(`input "${x.key}" has a link but is neither a source nor a benchmark recorded with a research basis and a note`, at);
        }
      }
    });
  });

export type RoiInput = z.infer<typeof roiInputSchema>;
export type RoiEstimate = z.infer<typeof roiEstimateSchema>;
export type RoiBlock = z.infer<typeof roiSchema>;

// PG5(b): true when any input the formula uses is an assumption. Later steps hide such an estimate unless the owner shows it. A formula
// that does not parse, or an input the pack does not have, also counts: when in doubt the estimate stays hidden. PG8: callers pass the
// effective inputs, so an assumption the prospect has replaced with their own figure (basis "business") no longer counts.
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

// A workflow template (engine Task 17): its shape only, so a stored pack stays readable whatever rules the engine adds later. The strict
// parse and the publish checks run where packs are loaded from files (loadAllPacks, so seed:packs), which also fills `needs`: the
// connections a publish of the definition needs (neededConnectors), which apply_pack turns into providers. The definition is kept
// exactly as written; the key and name fit the workflows table.
export const workflowTemplateSchema = z.strictObject({
  name: text.max(120),
  definition: z.unknown(),
  needs: z.array(z.string().regex(/^[a-z_]+$/)).optional(),
});
export type WorkflowTemplate = z.infer<typeof workflowTemplateSchema>;
// workflows_key_check in the engine tables migration
const workflowKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
export const workflowTemplatesSchema = z.record(workflowKey, workflowTemplateSchema);

// A saved reply (Task R4a-2): Settings, Saved replies, and "/" in the composer. apply_pack seeds each name once (public.snippets' checks).
export const snippetSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  folder: z.string().trim().min(1).max(60).optional(),
  body: z.string().trim().min(1).max(5000),
  channel: z.enum(["sms", "email", "any"]),
});
export type PackSnippet = z.infer<typeof snippetSchema>;
export const snippetsSchema = z.array(snippetSchema).check((ctx) => {
  const seen = new Set<string>();
  ctx.value.forEach((x, i) => {
    if (seen.has(x.name)) ctx.issues.push({ code: "custom", message: `duplicate saved reply "${x.name}"`, input: ctx.value, path: [i] });
    seen.add(x.name);
  });
});

// A service a client books (Task R5a-1): apply_pack adds each name once to public.services, with no price (the owner sets it), and a
// service-menu calendar "Book a visit" that offers them. The lengths are [A].
export const serviceSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  duration_min: z.number().int().min(5).max(720),
});
export type PackService = z.infer<typeof serviceSchema>;
export const servicesSchema = z.array(serviceSchema).max(10).check((ctx) => {
  const seen = new Set<string>();
  ctx.value.forEach((x, i) => {
    if (seen.has(x.name)) ctx.issues.push({ code: "custom", message: `duplicate service "${x.name}"`, input: ctx.value, path: [i] });
    seen.add(x.name);
  });
});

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
  // FR33: only for Trifecta's own businesses. The Packs pages say so and offer no "Use this setup", proposals never offer it as an
  // industry, and the New client form marks it "(internal)".
  internal: z.boolean().optional(),
  // template key -> workflow template (engine Task 17); every base starts with packs/shared/workflows.json (load.ts)
  workflows: workflowTemplatesSchema.optional(),
  // saved replies (Task R4a-2); every base starts with packs/shared/snippets.json (load.ts)
  snippets: snippetsSchema.optional(),
  // what clients book (Task R5a-1); an overlay's list replaces its base's (merge.ts)
  services: servicesSchema.optional(),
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
  internal: lists.internal,
  workflows: lists.workflows,
  snippets: lists.snippets,
  services: lists.services,
});

export type PackDefinition = z.infer<typeof packSchema>;
export type PackOverlay = z.infer<typeof overlaySchema>;

// FR33. A stored definition is not trusted: only internal: true counts.
export const isInternalPack = (definition: unknown): boolean => (definition as { internal?: unknown } | null)?.internal === true;

// FR56: packs the New client form does not offer, and its action refuses, while their product is on hold (credit repair, FR55). The packs
// and their overlays stay as they are. Med spa serves audits and proposals only until the healthcare cell (audit spec §13; the database
// refuses a hipaa pack on a client with BA006).
export const HELD_PACKS: readonly string[] = ["credit-repair", "med-spa"];
