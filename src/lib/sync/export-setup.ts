import { GHL_BOOLEAN_OPTIONS, toGhlType } from "@/lib/ghl/field-types";
import type { GhlCustomField, GhlModel, GhlPipeline } from "@/lib/ghl/types";
import type { ExportCtx, Outcome } from "./export-common";
import { claim, RecordError, sameName } from "./export-common";
import type { PageRow } from "./store";

// The export's first two phases: the custom fields and the pipelines. Both look for a GHL record with the same name
// before creating one, and neither ever changes a GHL record that exists.

const choices = (options: unknown): string[] => (Array.isArray(options) ? options.filter((o): o is string => typeof o === "string") : []);

export function fieldsPhase({ ghl, store, mode }: ExportCtx) {
  const known = new Map<GhlModel, GhlCustomField[]>(); // GHL's fields per model, read once per batch, and the ones made since

  return async (def: PageRow<"field_definitions">): Promise<Outcome> => {
    // GHL has no custom fields on companies; contacts-only leaves the deal fields for the full export.
    if (def.object === "company" || (def.object === "opportunity" && mode === "contacts_only")) return "skipped";
    if ((await store.getGhlId("field", def.id)) !== null) return "skipped";

    const model: GhlModel = def.object === "opportunity" ? "opportunity" : "contact";
    let fields = known.get(model);
    if (!fields) known.set(model, (fields = await ghl.listCustomFields(model)));

    const match = fields.find((f) => sameName(f.name, def.label));
    if (match) {
      if (!(await claim(store, "field", def.id, match.id))) throw new RecordError("A GHL field with this name is already used by another field");
      return "mapped";
    }

    const options = def.type === "boolean" ? GHL_BOOLEAN_OPTIONS : def.type === "dropdown" || def.type === "multi-select" ? choices(def.options) : undefined;
    const created = await ghl.createCustomField({ name: def.label, dataType: toGhlType(def.type), model, ...(options ? { options } : {}) });
    fields.push(created);
    await store.setMap("field", def.id, created.id);
    return "created";
  };
}

export function pipelinesPhase({ ghl, store }: ExportCtx) {
  let known: GhlPipeline[] | undefined; // GHL's pipelines, read once per batch, and the ones made since

  return async (local: PageRow<"pipelines">): Promise<Outcome> => {
    if ((await store.getGhlId("pipeline", local.id)) !== null) return "skipped";

    const stages = await store.stagesFor(local.id);
    known ??= await ghl.listPipelines();
    let target = known.find((p) => sameName(p.name, local.name));
    const outcome: Outcome = target ? "mapped" : "created";
    if (target) {
      const owner = await store.getLocalId("pipeline", target.id);
      if (owner !== null && owner !== local.id) throw new RecordError("A GHL pipeline with this name is already used by another pipeline");
    } else {
      target = await ghl.createPipeline({ name: local.name, stages: stages.map((s) => ({ name: s.name })) });
      known.push(target);
    }

    // The stages are matched by name. A local stage GHL does not have stays unmapped: adding it would mean updating the
    // pipeline, which replaces all its stages, so the export never does it. Its deals are reported when they are exported.
    for (const stage of stages) {
      const match = (target.stages ?? []).find((s) => sameName(s.name, stage.name));
      if (match && (await claim(store, "stage", stage.id, match.id))) continue;
      await store.logError("stage", String(stage.id), match ? "The GHL stage with this name is already used by another stage" : "The GHL pipeline has no stage with this name");
    }

    // The pipeline is mapped last: if the export stops before this line, the next run finds the pipeline by name and finishes the stages.
    await store.setMap("pipeline", local.id, target.id);
    return outcome;
  };
}
