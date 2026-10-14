import { fromGhlType } from "@/lib/ghl/field-types";
import type { GhlCustomField, GhlModel, GhlPipeline, GhlStage } from "@/lib/ghl/types";
import { keyFromName } from "@/lib/settings/keys";
import { RecordError } from "./export-common";
import { readAll, type ImportCtx, type Phase } from "./import-common";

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
      if (label === "") throw new RecordError("The GoHighLevel field has no name");
      locals ??= (await readAll(store, "field_definitions")).map(({ id, object, key, type }) => ({ id, object, key, type }));

      const wanted = fromGhlType(field.dataType);
      const hasChoices = wanted === "dropdown" || wanted === "multi-select";
      const choices = hasChoices ? (field.picklistOptions ?? []).filter((o): o is string => typeof o === "string") : [];
      const type = hasChoices && choices.length === 0 ? "text" : wanted; // a list GoHighLevel gave no choices for would refuse every value
      const options = choices.length > 0 ? choices : null;

      // A field of ours with exactly the key this name gives is the same field when it has the same type and no GHL field is mapped to
      // it: then it is mapped. Only that key is looked at: a field of ours called plan_2 belongs to whoever made it, and is never taken.
      // Otherwise a new field is made, on the first free key (the app's key rule: a-z, 0-9, _, a letter first, 64 characters at most).
      const mine = locals.filter((d) => d.object === model);
      const same = mine.find((d) => d.key === keyFromName(label, []));
      if (same && same.type === type && (await store.getGhlId("field", same.id)) === null) {
        await store.setMap("field", same.id, field.id);
        return "mapped";
      }
      const key = keyFromName(label, mine.map((d) => d.key));
      const id = await store.insertFieldDefinition({ object: model, key, label, type, options, position: mine.length });
      locals.push({ id, object: model, key, type });
      await store.setMap("field", id, field.id);
      return "created";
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
        const key = keyFromName(nameOf(p.name, "Pipeline"), pipelineKeys);
        localId = await store.insertPipeline({ key, name: nameOf(p.name, "Pipeline"), position: pipelineKeys.size });
        pipelineKeys.add(key);
        await store.setMap("pipeline", localId, p.id); // right away: a run that stops after this finds the pipeline and finishes its stages
      }

      // The stages GHL has and we do not (all of them for a new pipeline; the missing ones after a stop, or a stage GHL added since).
      // They go after the stages we have, wherever those were moved to.
      const ghlStages = inOrder(p.stages ?? []);
      const kinds = stageKinds(ghlStages.map((s) => nameOf(s.name, "")));
      const existing = await store.stagesFor(localId);
      const keys = new Set(existing.map((s) => s.key));
      const have: Kind[] = existing.map((s) => s.kind as Kind); // the kinds the pipeline has, as it stands
      let position = Math.max(-1, ...existing.map((s) => s.position)) + 1;
      let changed = false;
      for (const [i, stage] of ghlStages.entries()) {
        if ((await store.getLocalId("stage", stage.id)) !== null) continue;
        const key = keyFromName(nameOf(stage.name, "Stage"), keys);
        keys.add(key);
        const kind = kinds[i] === "won" && have.includes("won") ? "open" : kinds[i]!; // never a second won stage
        have.push(kind);
        const id = await store.insertStage({ pipeline_id: localId, key, name: nameOf(stage.name, "Stage"), position: position++, kind });
        await store.setMap("stage", id, stage.id);
        changed = true;
      }

      // Checked on every run, not only when a stage was added: a run that stopped after the stages and before these ones is finished here.
      for (const [kind, name] of REQUIRED) {
        if (have.includes(kind)) continue;
        const key = keyFromName(name, keys);
        keys.add(key);
        await store.insertStage({ pipeline_id: localId, key, name, position: position++, kind });
        await store.logError("pipeline", p.id, `Added a "${name}" stage: the GoHighLevel pipeline has no ${kind} stage`);
        changed = true;
      }
      return isNew ? "created" : changed ? "updated" : "skipped";
    },
  };
}
