import { fromGhlType } from "@/lib/ghl/field-types";
import type { GhlCustomField, GhlModel, GhlPipeline, GhlStage } from "@/lib/ghl/types";
import { RecordError } from "./export-common";
import { freeKey, readAll, slug, type ImportCtx, type Phase } from "./import-common";

// The import's first two phases: the custom fields and the pipelines. Both save every GHL record they make in sync_map, so a second
// run (or a run that stopped half way) finds what is there and makes only what is missing.

const nameOf = (value: unknown, fallback: string) => (typeof value === "string" && value.trim() !== "" ? value.trim() : fallback);

// ---------------------------------------------------------------- fields

type FieldItem = { field: GhlCustomField; model: GhlModel };

export function fieldsPhase({ ghl, store, mode }: ImportCtx): Phase<FieldItem> {
  let locals: { id: number; object: string; key: string; type: string }[] | undefined; // our fields, read once per batch, and the ones made since

  return {
    type: "field",

    // GHL's field lists are short and not paged. Deal fields come with a full import only (the contacts-only import has no deals).
    async read() {
      const items: FieldItem[] = [];
      for (const model of mode === "full" ? (["contact", "opportunity"] as const) : (["contact"] as const)) {
        for (const field of await ghl.listCustomFields(model)) items.push({ field, model });
      }
      return { items, next: null };
    },

    id: ({ field }) => field.id,

    async handle({ field, model }) {
      if ((await store.getLocalId("field", field.id)) !== null) return "skipped";
      const label = nameOf(field.name, "");
      if (label === "") throw new RecordError("The GHL field has no name");
      locals ??= (await readAll(store, "field_definitions")).map(({ id, object, key, type }) => ({ id, object, key, type }));

      const type = fromGhlType(field.dataType);
      const hasChoices = type === "dropdown" || type === "multi-select";
      const options = hasChoices ? (field.picklistOptions ?? []).filter((o): o is string => typeof o === "string") : null;
      const base = slug(label, "field");

      // A field of ours with that key is the same field when it has the same type and no other GHL field is mapped to it; otherwise
      // it is a different field and this one takes the next free key (_2, _3, ...).
      for (let attempt = 1; ; attempt++) {
        const key = attempt === 1 ? base : `${base}_${attempt}`;
        const same = locals.find((d) => d.object === model && d.key === key);
        if (!same) {
          const position = locals.filter((d) => d.object === model).length;
          const id = await store.insertFieldDefinition({ object: model, key, label, type, options, position });
          locals.push({ id, object: model, key, type });
          await store.setMap("field", id, field.id);
          return "created";
        }
        if (same.type === type && (await store.getGhlId("field", same.id)) === null) {
          await store.setMap("field", same.id, field.id);
          return "mapped";
        }
      }
    },
  };
}

// ---------------------------------------------------------------- pipelines

// GHL has no stage kinds. A stage is won or lost when its name says so (whole words: "Unpaid" and "Deadline" are neither).
// "Closed Won" and "Closed Lost" are covered by "won" and "lost".
const WON = /\b(won|sold|signed|paid)\b/i;
const LOST = /\b(lost|cancel\w*|dead|disqualified)\b/i;

type Kind = "open" | "won" | "lost";

/** The kind of each stage, by name. A pipeline has one won stage: of several matches the last stays won, the others are open. */
function stageKinds(names: string[]): Kind[] {
  const kinds = names.map((name): Kind => {
    const won = WON.test(name);
    const lost = LOST.test(name);
    return won && !lost ? "won" : lost && !won ? "lost" : "open";
  });
  const last = kinds.lastIndexOf("won");
  return kinds.map((kind, i) => (kind === "won" && i !== last ? "open" : kind));
}

// Every pipeline has an open stage, one won stage and a lost stage (the pipeline rules of the pack schema); a stage GHL lacks is added.
const REQUIRED: [Kind, string][] = [["open", "New"], ["won", "Won"], ["lost", "Lost"]];

const inOrder = (stages: GhlStage[]) => (stages.every((s) => typeof s.position === "number") ? [...stages].sort((a, b) => a.position! - b.position!) : stages);

export function pipelinesPhase({ ghl, store }: ImportCtx): Phase<GhlPipeline> {
  let pipelineKeys: Set<string> | undefined; // keys of our pipelines, read once per batch, and the ones made since

  return {
    type: "pipeline",

    async read() {
      return { items: await ghl.listPipelines(), next: null };
    },

    id: (p) => p.id,

    async handle(p) {
      pipelineKeys ??= new Set((await readAll(store, "pipelines")).map((x) => x.key));
      let localId = await store.getLocalId("pipeline", p.id);
      const isNew = localId === null;
      if (localId === null) {
        const key = freeKey(slug(p.name, "pipeline"), pipelineKeys);
        localId = await store.insertPipeline({ key, name: nameOf(p.name, "Pipeline"), position: pipelineKeys.size });
        pipelineKeys.add(key);
        await store.setMap("pipeline", localId, p.id); // right away: a run that stops after this finds the pipeline and finishes its stages
      }

      // The stages GHL has and we do not (all of them for a new pipeline; the missing ones after a stop, or a stage GHL added since).
      const ghlStages = inOrder(p.stages ?? []);
      const kinds = stageKinds(ghlStages.map((s) => nameOf(s.name, "")));
      const existing = await store.stagesFor(localId);
      const keys = new Set(existing.map((s) => s.key));
      let hasWon = existing.some((s) => s.kind === "won");
      let added = 0;
      for (const [i, stage] of ghlStages.entries()) {
        if ((await store.getLocalId("stage", stage.id)) !== null) continue;
        const key = freeKey(slug(nameOf(stage.name, ""), "stage"), keys);
        keys.add(key);
        const kind = kinds[i] === "won" && hasWon ? "open" : kinds[i]!; // never a second won stage
        hasWon ||= kind === "won";
        const id = await store.insertStage({ pipeline_id: localId, key, name: nameOf(stage.name, "Stage"), position: i, kind });
        await store.setMap("stage", id, stage.id);
        added++;
      }
      if (added === 0 && !isNew) return "skipped";

      const stages = added > 0 ? await store.stagesFor(localId) : existing;
      let position = Math.max(-1, ...stages.map((s) => s.position)) + 1;
      for (const [kind, name] of REQUIRED) {
        if (stages.some((s) => s.kind === kind)) continue;
        const key = freeKey(slug(name, "stage"), keys);
        keys.add(key);
        await store.insertStage({ pipeline_id: localId, key, name, position: position++, kind });
        await store.logError("pipeline", p.id, `Added a "${name}" stage: the GHL pipeline has no ${kind} stage`);
      }
      return isNew ? "created" : "updated";
    },
  };
}
