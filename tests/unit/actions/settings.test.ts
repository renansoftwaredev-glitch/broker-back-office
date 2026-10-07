import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import {
  reorderFields,
  reorderStages,
  setTagOptions,
  upsertFieldDefinition,
  upsertLocation,
  upsertPipeline,
  upsertStage,
} from "@/lib/actions/settings";
import { fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const field = (id: number, key: string) => ({ id, key, label: key.toUpperCase(), type: "text", options: null, required: false });
const stage = (id: number, key: string, kind = "open") => ({ id, key, name: key, kind, position: id - 1 });

// ---------------------------------------------------------------- upsertFieldDefinition

const newField: Parameters<typeof upsertFieldDefinition>[0] = {
  client_id: 7,
  object: "contact",
  key: "system_type",
  label: "System type",
  type: "dropdown",
  options: ["furnace", " ac ", "ac"],
  required: true,
};

test("a new field goes after the existing fields of its object", async () => {
  fake.ok("field_definitions.select", [{ id: 1, key: "a", position: 0 }, { id: 2, key: "b", position: 4 }]);
  fake.ok("field_definitions.insert", [{ id: 9 }]);
  expect(await upsertFieldDefinition(newField)).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one("field_definitions.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "object", "contact"]]),
  );
  expect(fake.one("field_definitions.insert").payload).toEqual({
    client_id: 7,
    object: "contact",
    key: "system_type",
    label: "System type",
    type: "dropdown",
    options: ["furnace", "ac"],
    required: true,
    position: 5,
  });
});

test("the first field of an object gets position 0", async () => {
  fake.ok("field_definitions.select", []);
  fake.ok("field_definitions.insert", [{ id: 9 }]);
  await upsertFieldDefinition({ client_id: 7, object: "company", key: "size", label: "Size", type: "number" });
  expect(fake.one("field_definitions.insert").payload).toMatchObject({ object: "company", options: null, position: 0 });
});

test("an existing key is updated in place: label, type, options and required change, the key and position do not", async () => {
  fake.ok("field_definitions.select", [
    { id: 1, key: "a", type: "text", position: 0 },
    { id: 2, key: "system_type", type: "dropdown", position: 1 },
  ]);
  fake.ok("field_definitions.update", [{ id: 2 }]);
  expect(await upsertFieldDefinition({ ...newField, label: "Equipment" })).toEqual({ ok: true, data: { id: 2 } });
  expect(fake.all("field_definitions.insert")).toHaveLength(0);
  const call = fake.one("field_definitions.update");
  expect(call.payload).toEqual({ label: "Equipment", type: "dropdown", options: ["furnace", "ac"], required: true });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 2], ["eq", "client_id", 7]]));
});

test("a field keeps its type, because stored values already follow it (number to money would break integer cents)", async () => {
  fake.ok("field_definitions.select", [{ id: 2, key: "system_type", type: "number", position: 1 }]);
  const result = await upsertFieldDefinition({ ...newField, type: "money", options: undefined });
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { type: "A field's type cannot be changed. Add a new field instead." },
  });
  expect(fake.all("field_definitions.update")).toHaveLength(0);
  expect(fake.all("field_definitions.insert")).toHaveLength(0);
});

test("options are required for dropdown and multi-select, and dropped for other types", async () => {
  for (const type of ["dropdown", "multi-select"] as const) {
    for (const options of [undefined, [], [" "]]) {
      const result = await upsertFieldDefinition({ client_id: 7, object: "contact", key: "x", label: "X", type, options });
      expect(result).toMatchObject({ ok: false, fieldErrors: { options: "Add at least one option" } });
    }
  }
  expect(fake.calls).toHaveLength(0);
  fake.ok("field_definitions.select", []);
  fake.ok("field_definitions.insert", [{ id: 9 }]);
  await upsertFieldDefinition({ client_id: 7, object: "contact", key: "x", label: "X", type: "text", options: ["stale"] });
  expect(fake.one("field_definitions.insert").payload).toMatchObject({ options: null });
});

test("the key is lower snake case, and the object and type are known", async () => {
  const result = await upsertFieldDefinition({ client_id: 7, object: "deal" as never, key: "Bad Key", label: " ", type: "blob" as never });
  expect(result).toMatchObject({
    ok: false,
    fieldErrors: { object: expect.any(String), key: expect.any(String), label: expect.any(String), type: expect.any(String) },
  });
  expect(await upsertFieldDefinition({ client_id: 7, object: "contact", key: "__proto__", label: "X", type: "text" })).toMatchObject({ ok: false });
});

test("field upsert reports database errors in plain words", async () => {
  fake.fail("field_definitions.select", { code: "XX000", message: "secret" });
  expect(await upsertFieldDefinition(newField)).toEqual({ ok: false, error: "Could not save the field. Please try again." });
  fake.ok("field_definitions.select", []);
  fake.fail("field_definitions.insert", { code: "23505", message: 'duplicate key value violates unique constraint "field_definitions_client_id_object_key_key"' });
  expect(await upsertFieldDefinition(newField)).toEqual({ ok: false, error: "That already exists." });
});

// ---------------------------------------------------------------- reorderFields

test("reorderFields numbers the fields 0..n-1 in the given order, in one statement", async () => {
  fake.ok("field_definitions.select", [field(1, "a"), field(2, "b"), field(3, "c")]);
  fake.ok("field_definitions.upsert", null);
  expect(await reorderFields({ client_id: 7, object: "contact", ids: [3, 1, 2] })).toEqual({ ok: true, data: { count: 3 } });
  const call = fake.one("field_definitions.upsert");
  expect(call.options).toEqual({ onConflict: "client_id,object,key" });
  expect(call.payload).toEqual([
    { client_id: 7, object: "contact", key: "c", label: "C", type: "text", options: null, required: false, position: 0 },
    { client_id: 7, object: "contact", key: "a", label: "A", type: "text", options: null, required: false, position: 1 },
    { client_id: 7, object: "contact", key: "b", label: "B", type: "text", options: null, required: false, position: 2 },
  ]);
  expect(fake.one("field_definitions.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "object", "contact"]]),
  );
});

test.each([
  ["a missing id", [1, 2]],
  ["an extra id", [1, 2, 3, 4]],
  ["a repeated id", [1, 1, 3]],
  ["a foreign id", [1, 2, 99]],
  ["an empty list", []],
])("reorderFields rejects a list with %s", async (_label, ids) => {
  fake.ok("field_definitions.select", [field(1, "a"), field(2, "b"), field(3, "c")]);
  const result = await reorderFields({ client_id: 7, object: "contact", ids });
  expect(result).toEqual({ ok: false, error: "The list must contain exactly the existing fields, once each." });
  expect(fake.all("field_definitions.upsert")).toHaveLength(0);
});

test("reordering an object with no fields is a no-op", async () => {
  fake.ok("field_definitions.select", []);
  expect(await reorderFields({ client_id: 7, object: "contact", ids: [] })).toEqual({ ok: true, data: { count: 0 } });
  expect(fake.all("field_definitions.upsert")).toHaveLength(0);
});

test("reorderFields reports a failed write in plain words", async () => {
  fake.ok("field_definitions.select", [field(1, "a")]);
  fake.fail("field_definitions.upsert", { code: "XX000", message: "secret" });
  expect(await reorderFields({ client_id: 7, object: "contact", ids: [1] })).toEqual({
    ok: false,
    error: "Could not reorder the fields. Please try again.",
  });
});

// ---------------------------------------------------------------- pipelines and stages

test("a new pipeline goes last; an existing key is renamed in place", async () => {
  fake.ok("pipelines.select", [{ id: 1, key: "sales", position: 0 }, { id: 2, key: "service", position: 1 }]);
  fake.ok("pipelines.insert", [{ id: 3 }]);
  expect(await upsertPipeline({ client_id: 7, key: "memberships", name: " Memberships " })).toEqual({ ok: true, data: { id: 3 } });
  expect(fake.one("pipelines.insert").payload).toEqual({ client_id: 7, key: "memberships", name: "Memberships", position: 2 });

  fake.ok("pipelines.update", [{ id: 2 }]);
  expect(await upsertPipeline({ client_id: 7, key: "service", name: "Service calls" })).toEqual({ ok: true, data: { id: 2 } });
  const call = fake.one("pipelines.update");
  expect(call.payload).toEqual({ name: "Service calls" });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 2], ["eq", "client_id", 7]]));
});

test("a new stage goes last in its pipeline; an existing key is renamed in place", async () => {
  fake.ok("pipeline_stages.select", [stage(1, "new_lead"), stage(2, "won", "won")]);
  fake.ok("pipeline_stages.insert", [{ id: 5 }]);
  expect(await upsertStage({ client_id: 7, pipeline_id: 4, key: "financing", name: "Financing", kind: "open" })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("pipeline_stages.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "pipeline_id", 4]]),
  );
  expect(fake.one("pipeline_stages.insert").payload).toEqual({
    client_id: 7,
    pipeline_id: 4,
    key: "financing",
    name: "Financing",
    kind: "open",
    position: 2,
  });

  fake.ok("pipeline_stages.update", [{ id: 2 }]);
  expect(await upsertStage({ client_id: 7, pipeline_id: 4, key: "won", name: "Sold", kind: "won" })).toEqual({ ok: true, data: { id: 2 } });
  expect(fake.one("pipeline_stages.update").payload).toEqual({ name: "Sold" });
});

test("a stage keeps its kind, because open deals already sit in stages by kind", async () => {
  fake.ok("pipeline_stages.select", [stage(2, "won", "won")]);
  const result = await upsertStage({ client_id: 7, pipeline_id: 4, key: "won", name: "Won", kind: "lost" });
  expect(result).toMatchObject({ ok: false, fieldErrors: { kind: expect.stringMatching(/cannot be changed/) } });
  expect(fake.all("pipeline_stages.update")).toHaveLength(0);
});

test("a stage in a pipeline of another client is a plain message", async () => {
  fake.ok("pipeline_stages.select", []);
  fake.fail("pipeline_stages.insert", { code: "23503", message: 'violates foreign key constraint "pipeline_stages_client_id_pipeline_id_fkey"' });
  expect(await upsertStage({ client_id: 7, pipeline_id: 99, key: "x", name: "X", kind: "open" })).toMatchObject({
    ok: false,
    error: expect.stringMatching(/linked record/),
  });
});

test("reorderStages numbers one pipeline's stages 0..n-1 and rejects a list that is not exactly its stages", async () => {
  fake.ok("pipeline_stages.select", [stage(1, "a"), stage(2, "b", "won"), stage(3, "c", "lost")]);
  fake.ok("pipeline_stages.upsert", null);
  expect(await reorderStages({ client_id: 7, pipeline_id: 4, ids: [2, 3, 1] })).toEqual({ ok: true, data: { count: 3 } });
  const call = fake.one("pipeline_stages.upsert");
  expect(call.options).toEqual({ onConflict: "pipeline_id,key" });
  expect(call.payload).toEqual([
    { client_id: 7, pipeline_id: 4, key: "b", name: "b", kind: "won", position: 0 },
    { client_id: 7, pipeline_id: 4, key: "c", name: "c", kind: "lost", position: 1 },
    { client_id: 7, pipeline_id: 4, key: "a", name: "a", kind: "open", position: 2 },
  ]);
  expect(fake.one("pipeline_stages.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "pipeline_id", 4]]),
  );

  expect(await reorderStages({ client_id: 7, pipeline_id: 4, ids: [1, 2] })).toEqual({
    ok: false,
    error: "The list must contain exactly the pipeline's stages, once each.",
  });
  expect(fake.all("pipeline_stages.upsert")).toHaveLength(1);
});

// ---------------------------------------------------------------- tags and locations

test("setTagOptions replaces the client's tag list with trimmed, unique tags", async () => {
  fake.ok("clients.update", [{ id: 7 }]);
  expect(await setTagOptions({ client_id: 7, tags: [" vip ", "hot", "vip"] })).toEqual({ ok: true, data: { id: 7 } });
  const call = fake.one("clients.update");
  expect(call.payload).toEqual({ tag_options: ["vip", "hot"] });
  expect(call.filters).toContainEqual(["eq", "id", 7]);
  expect(await setTagOptions({ client_id: 7, tags: [] })).toEqual({ ok: true, data: { id: 7 } });
});

test("setTagOptions refuses blank tags and reports a client the caller cannot see", async () => {
  expect(await setTagOptions({ client_id: 7, tags: ["ok", " "] })).toMatchObject({ ok: false, fieldErrors: { "tags.1": expect.any(String) } });
  fake.ok("clients.update", []);
  expect(await setTagOptions({ client_id: 7, tags: ["ok"] })).toEqual({ ok: false, error: "Client not found." });
});

test("a new location is inserted with its phone in E.164", async () => {
  fake.ok("locations.insert", [{ id: 12 }]);
  const result = await upsertLocation({ client_id: 7, name: " Main office ", address: "1 Main St", phone: "(212) 555-1234", timezone: "America/Chicago" });
  expect(result).toEqual({ ok: true, data: { id: 12 } });
  expect(fake.one("locations.insert").payload).toEqual({
    client_id: 7,
    name: "Main office",
    address: "1 Main St",
    phone: "+12125551234",
    timezone: "America/Chicago",
  });
});

test("a location with an id is updated, scoped to the client; null clears a field", async () => {
  fake.ok("locations.update", [{ id: 12 }]);
  expect(await upsertLocation({ client_id: 7, id: 12, phone: null, timezone: "UTC" })).toEqual({ ok: true, data: { id: 12 } });
  const call = fake.one("locations.update");
  expect(call.payload).toEqual({ phone: null, timezone: "UTC" });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 12], ["eq", "client_id", 7]]));
  expect(fake.all("locations.insert")).toHaveLength(0);
});

test("location: a new one needs a name; bad phone and time zone are field errors; update can find nothing", async () => {
  expect(await upsertLocation({ client_id: 7 })).toMatchObject({ ok: false, fieldErrors: { name: expect.any(String) } });
  expect(await upsertLocation({ client_id: 7, name: "HQ", phone: "call me", timezone: "Mars/Olympus" })).toMatchObject({
    ok: false,
    fieldErrors: { phone: "Phone not valid", timezone: expect.any(String) },
  });
  expect(fake.calls).toHaveLength(0);
  fake.ok("locations.update", []);
  expect(await upsertLocation({ client_id: 7, id: 12, name: "HQ" })).toEqual({ ok: false, error: "Location not found." });
  expect(await upsertLocation({ client_id: 7, id: 12 })).toEqual({ ok: false, error: "Nothing to change." });
});

test("settings fail when signed out", async () => {
  fake.user = null;
  expect(await setTagOptions({ client_id: 7, tags: [] })).toEqual({ ok: false, error: "Sign in to continue." });
  expect(await reorderFields({ client_id: 7, object: "contact", ids: [] })).toEqual({ ok: false, error: "Sign in to continue." });
});
