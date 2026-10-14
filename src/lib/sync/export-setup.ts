import { GHL_BOOLEAN_OPTIONS, toGhlType } from "@/lib/ghl/field-types";
import type { GhlCustomField, GhlModel, GhlPipeline } from "@/lib/ghl/types";
import type { ExportCtx, Outcome, Report } from "./export-common";
import { claim, RecordError, sameName } from "./export-common";
import type { PageRow, StageRow } from "./store";

// The export's first two phases: the custom fields and the pipelines. Both look for a GHL record with the same name
// before creating one, and neither ever changes a GHL record that exists (a pipeline is never updated).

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
      if (!(await claim(store, "field", def.id, match.id))) throw new RecordError("A GoHighLevel field with this name is already used by another field");
      return "mapped";
    }

    const options = def.type === "boolean" ? GHL_BOOLEAN_OPTIONS : def.type === "dropdown" || def.type === "multi-select" ? choices(def.options) : undefined;
    const created = await ghl.createCustomField({ name: def.label, dataType: toGhlType(def.type), model, ...(options ? { options } : {}) });
    fields.push(created);
    await store.setMap("field", def.id, created.id);
    return "created";
  };
}

export function pipelinesPhase({ ghl, store }: ExportCtx, report: Report) {
  let known: GhlPipeline[] | undefined; // GHL's pipelines, read once per batch, and the ones made since

  return async (local: PageRow<"pipelines">): Promise<Outcome> => {
    const mappedId = await store.getGhlId("pipeline", local.id);
    const stages = await store.stagesFor(local.id);
    const unmapped: StageRow[] = [];
    for (const stage of stages) if ((await store.getGhlId("stage", stage.id)) === null) unmapped.push(stage);
    if (mappedId !== null && unmapped.length === 0) return "skipped";

    known ??= await ghl.listPipelines();
    let target: GhlPipeline | undefined;
    let outcome: Outcome;
    let made = false;
    if (mappedId !== null) {
      // Already exported, but a stage was added since: it can only be mapped if the pipeline in GHL has a stage with its name.
      target = known.find((p) => p.id === mappedId);
      if (!target) {
        await store.clearMap("pipeline", local.id);
        throw new RecordError("Deleted in GoHighLevel; it will be recreated on the next run");
      }
      outcome = "skipped";
    } else {
      target = known.find((p) => sameName(p.name, local.name));
      if (target) {
        const owner = await store.getLocalId("pipeline", target.id);
        if (owner !== null && owner !== local.id) throw new RecordError("A GoHighLevel pipeline with this name is already used by another pipeline");
        outcome = "mapped";
      } else {
        target = await ghl.createPipeline({ name: local.name, stages: stages.map((s) => ({ name: s.name })) });
        known.push(target);
        outcome = "created";
        made = true;
      }
    }

    // Stages of a pipeline made just now are matched by position (we sent them in order; names can repeat, ignoring case).
    // Others are matched by name. A local stage GHL does not have stays unmapped and is reported on every run: adding it would
    // mean updating the pipeline, which replaces all its stages, so the export never does it. Its deals are reported too.
    const ghlStages = target.stages ?? [];
    const byPosition = ghlStages.every((s) => typeof s.position === "number") ? [...ghlStages].sort((a, b) => a.position! - b.position!) : ghlStages;
    const toMap = mappedId === null ? stages : unmapped;
    for (const stage of toMap) {
      if (made) {
        const match = byPosition[stages.indexOf(stage)];
        if (match) await store.setMap("stage", stage.id, match.id);
        else await report("stage", String(stage.id), "The GoHighLevel pipeline has no stage with this name");
        continue;
      }
      // By name, taking the first GHL stage of that name that no other local stage owns (names can repeat, ignoring case).
      const named = ghlStages.filter((s) => sameName(s.name, stage.name));
      let mapped = false;
      for (const candidate of named) {
        if (await claim(store, "stage", stage.id, candidate.id)) {
          mapped = true;
          break;
        }
      }
      if (!mapped) await report("stage", String(stage.id), named.length === 0 ? "The GoHighLevel pipeline has no stage with this name" : "The GoHighLevel stages with this name are already used by other stages");
    }

    // Mapped last: if the export stops before this line, the next run finds the pipeline by name and finishes the stages.
    if (mappedId === null) await store.setMap("pipeline", local.id, target.id);
    return outcome;
  };
}
