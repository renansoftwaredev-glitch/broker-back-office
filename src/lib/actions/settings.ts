"use server";

import { z } from "zod";
import {
  attempt, begin, changes, dbFailure, fail, idOnly, invalid, optionalText, phone, recordId, requiredText, tagList, timeZone, writtenId,
} from "./common";
import type { ActionResult } from "./result";

// Every query below is filtered by client_id, so a settings action only ever touches the given client's own rows.
// Fields, pipelines and stages are identified by (client, [object | pipeline], key). The key is fixed once created
// (custom values and packs refer to it); renaming means changing the label or name. New rows go last.

const key = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, "Use lower-case letters, numbers and underscores, starting with a letter")
  .max(64, "Use 64 characters or fewer");
const nextPosition = (rows: { position: number }[]) => rows.reduce((last, row) => Math.max(last, row.position), -1) + 1;
// The ids given must be exactly the existing ids, each once.
const sameIds = (existing: number[], given: number[]) =>
  given.length === existing.length && new Set(given).size === given.length && given.every((id) => existing.includes(id));

// Only dropdowns and multi-selects have options.
const hasOptions = (type: string) => type === "dropdown" || type === "multi-select";

const fieldSchema = z
  .object({
    client_id: recordId(),
    object: z.enum(["contact", "company", "opportunity"], { error: "Choose contact, company or opportunity" }),
    key,
    label: requiredText("Enter a label"),
    type: z.enum(["text", "number", "money", "date", "boolean", "dropdown", "multi-select", "phone", "email", "url"], {
      error: "Choose a field type",
    }),
    options: z
      .array(z.string())
      .max(100)
      .transform((options) => [...new Set(options.map((o) => o.trim()).filter(Boolean))])
      .optional(),
    required: z.boolean().optional(),
  })
  .check((ctx) => {
    if (hasOptions(ctx.value.type) && !ctx.value.options?.length) {
      ctx.issues.push({ code: "custom", message: "Add at least one option", input: ctx.value, path: ["options"] });
    }
  });
const reorderFieldsSchema = z.object({ client_id: recordId(), object: fieldSchema.shape.object, ids: z.array(recordId()) });
const pipelineSchema = z.object({ client_id: recordId(), key, name: requiredText("Enter a name") });
const stageSchema = z.object({
  client_id: recordId(),
  pipeline_id: recordId(),
  key,
  name: requiredText("Enter a name"),
  kind: z.enum(["open", "won", "lost"], { error: "Choose open, won or lost" }),
});
const reorderStagesSchema = z.object({ client_id: recordId(), pipeline_id: recordId(), ids: z.array(recordId()) });
const tagsSchema = z.object({ client_id: recordId(), tags: tagList(100) });
const locationSchema = z.object({
  client_id: recordId(),
  id: recordId().optional(), // none: add a location
  name: requiredText("Enter a name").optional(),
  address: optionalText(500),
  phone,
  timezone: timeZone.nullish(),
});

export async function upsertFieldDefinition(input: z.input<typeof fieldSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(fieldSchema, input);
    const { data: siblings, error: listError } = await supabase
      .from("field_definitions")
      .select("id, key, type, position")
      .eq("client_id", data.client_id)
      .eq("object", data.object);
    if (listError) throw dbFailure(listError, "save the field");
    const existing = siblings?.find((s) => s.key === data.key);
    // Stored custom values follow the type (a number field holds numbers, money holds cents), so it cannot change.
    if (existing && existing.type !== data.type) {
      throw invalid({ type: "A field's type cannot be changed. Add a new field instead." });
    }
    const options = hasOptions(data.type) ? (data.options ?? null) : null;
    const attributes = { label: data.label, type: data.type, options, required: data.required };
    const { data: rows, error } = existing
      ? await supabase.from("field_definitions").update(attributes).eq("id", existing.id).eq("client_id", data.client_id).select("id")
      : await supabase
          .from("field_definitions")
          .insert({ client_id: data.client_id, object: data.object, key: data.key, ...attributes, position: nextPosition(siblings ?? []) })
          .select("id");
    return writtenId(rows, error, "save the field", "Field not found.");
  });
}

// ids: every field of the object, in the new order. Positions become 0..n-1 in one statement.
export async function reorderFields(input: z.input<typeof reorderFieldsSchema>): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reorderFieldsSchema, input);
    const { data: rows, error: listError } = await supabase
      .from("field_definitions")
      .select("id, key, label, type, options, required")
      .eq("client_id", data.client_id)
      .eq("object", data.object);
    if (listError) throw dbFailure(listError, "reorder the fields");
    const existing = rows ?? [];
    if (!sameIds(existing.map((f) => f.id), data.ids)) throw fail("The list must contain exactly the existing fields, once each.");
    // An upsert on the natural key writes every row at once; `id` is generated always, so it cannot be upserted.
    const ordered = data.ids.flatMap((id, position) => {
      const f = existing.find((row) => row.id === id);
      if (!f) return [];
      const { key, label, type, options, required } = f;
      return [{ client_id: data.client_id, object: data.object, key, label, type, options, required, position }];
    });
    if (ordered.length > 0) {
      const { error } = await supabase.from("field_definitions").upsert(ordered, { onConflict: "client_id,object,key" });
      if (error) throw dbFailure(error, "reorder the fields");
    }
    return { ok: true, data: { count: ordered.length } };
  });
}

export async function upsertPipeline(input: z.input<typeof pipelineSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(pipelineSchema, input);
    const { data: siblings, error: listError } = await supabase.from("pipelines").select("id, key, position").eq("client_id", data.client_id);
    if (listError) throw dbFailure(listError, "save the pipeline");
    const existing = siblings?.find((s) => s.key === data.key);
    const { data: rows, error } = existing
      ? await supabase.from("pipelines").update({ name: data.name }).eq("id", existing.id).eq("client_id", data.client_id).select("id")
      : await supabase.from("pipelines").insert({ ...data, position: nextPosition(siblings ?? []) }).select("id");
    return writtenId(rows, error, "save the pipeline", "Pipeline not found.");
  });
}

export async function upsertStage(input: z.input<typeof stageSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stageSchema, input);
    const { data: siblings, error: listError } = await supabase
      .from("pipeline_stages")
      .select("id, key, kind, position")
      .eq("client_id", data.client_id)
      .eq("pipeline_id", data.pipeline_id);
    if (listError) throw dbFailure(listError, "save the stage");
    const existing = siblings?.find((s) => s.key === data.key);
    // Opportunities took their status from the stage kind when they moved in, so the kind cannot change under them.
    if (existing && existing.kind !== data.kind) throw invalid({ kind: "A stage's type cannot be changed. Add a new stage instead." });
    const { data: rows, error } = existing
      ? await supabase.from("pipeline_stages").update({ name: data.name }).eq("id", existing.id).eq("client_id", data.client_id).select("id")
      : await supabase.from("pipeline_stages").insert({ ...data, position: nextPosition(siblings ?? []) }).select("id");
    return writtenId(rows, error, "save the stage", "Stage not found.");
  });
}

// ids: every stage of the pipeline, in the new order. Positions become 0..n-1 in one statement.
export async function reorderStages(input: z.input<typeof reorderStagesSchema>): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reorderStagesSchema, input);
    const { data: rows, error: listError } = await supabase
      .from("pipeline_stages")
      .select("id, key, name, kind")
      .eq("client_id", data.client_id)
      .eq("pipeline_id", data.pipeline_id);
    if (listError) throw dbFailure(listError, "reorder the stages");
    const existing = rows ?? [];
    if (!sameIds(existing.map((s) => s.id), data.ids)) throw fail("The list must contain exactly the pipeline's stages, once each.");
    const ordered = data.ids.flatMap((id, position) => {
      const s = existing.find((row) => row.id === id);
      return s ? [{ client_id: data.client_id, pipeline_id: data.pipeline_id, key: s.key, name: s.name, kind: s.kind, position }] : [];
    });
    if (ordered.length > 0) {
      const { error } = await supabase.from("pipeline_stages").upsert(ordered, { onConflict: "pipeline_id,key" });
      if (error) throw dbFailure(error, "reorder the stages");
    }
    return { ok: true, data: { count: ordered.length } };
  });
}

// Deletes a stage that holds no deals. A pipeline keeps at least one open stage, exactly one won stage and at least one
// lost stage (the pack rule), so the last stage of a kind stays. Two people deleting at once could still both pass the check.
export async function deleteStage(id: number): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, { id });
    const { data: stage, error: stageError } = await supabase
      .from("pipeline_stages")
      .select("id, client_id, pipeline_id, kind")
      .eq("id", data.id)
      .maybeSingle();
    if (stageError) throw dbFailure(stageError, "delete the stage");
    if (!stage) throw fail("Stage not found.");
    const { count, error: countError } = await supabase
      .from("opportunities")
      .select("id", { count: "exact", head: true })
      .eq("client_id", stage.client_id)
      .eq("stage_id", stage.id);
    if (countError) throw dbFailure(countError, "delete the stage");
    if (count) throw fail(`Move the ${count} ${count === 1 ? "deal" : "deals"} out of this stage first.`);
    const { data: siblings, error: listError } = await supabase
      .from("pipeline_stages")
      .select("id, kind")
      .eq("client_id", stage.client_id)
      .eq("pipeline_id", stage.pipeline_id);
    if (listError) throw dbFailure(listError, "delete the stage");
    if ((siblings ?? []).filter((s) => s.kind === stage.kind).length <= 1) {
      throw fail(
        stage.kind === "won"
          ? "This is the pipeline's only won stage, so it cannot be deleted. Rename it instead."
          : `This is the pipeline's last ${stage.kind} stage, so it cannot be deleted. Add another ${stage.kind} stage first, or rename this one.`,
      );
    }
    const { data: rows, error } = await supabase.from("pipeline_stages").delete().eq("id", stage.id).eq("client_id", stage.client_id).select("id");
    if (error?.code === "23503") throw fail("Move the deals out of this stage first."); // a deal arrived after the count
    return writtenId(rows, error, "delete the stage", "Stage not found.");
  });
}

// Replaces the tag list the client's contacts can be tagged from. Tags already on contacts are left alone.
export async function setTagOptions(input: z.input<typeof tagsSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(tagsSchema, input);
    const { data: rows, error } = await supabase.from("clients").update({ tag_options: data.tags }).eq("id", data.client_id).select("id");
    return writtenId(rows, error, "save the tags", "Client not found.");
  });
}

// With an id, updates the given fields of that location (null clears one); without, adds a location.
export async function upsertLocation(input: z.input<typeof locationSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(locationSchema, input);
    const { client_id, id, ...rest } = data;
    if (id === undefined) {
      if (!rest.name) throw invalid({ name: "Enter a name" });
      const { data: rows, error } = await supabase.from("locations").insert({ client_id, ...rest, name: rest.name }).select("id");
      return writtenId(rows, error, "save the location", "Location not found.");
    }
    const { data: rows, error } = await supabase.from("locations").update(changes(rest)).eq("id", id).eq("client_id", client_id).select("id");
    return writtenId(rows, error, "save the location", "Location not found.");
  });
}
