import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { importCsvChunk } from "@/lib/actions/import";
import { fake } from "../actions/fake-supabase";

const clientId = 7;
const systemType = { key: "system_type", type: "dropdown", options: ["furnace", "ac"], required: true };

beforeEach(() => {
  fake.reset();
  fake.ok("field_definitions.select", []);
  fake.ok("rpc.import_contacts", [{ idx: 1, contact_id: 10, created: true }]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('invalid phone becomes null with a row warning, row still imported', async () => {
  const r = await importCsvChunk(clientId, [{ email: 'a@x.com', phone: 'call me' }]);
  expect(r).toMatchObject({ ok: true, data: { created: 1, warnings: [{ row: 1, message: 'Phone not valid, left empty' }] } });
  expect(fake.one("rpc.import_contacts").payload).toEqual({
    p_client_id: clientId,
    p_rows: [{ first_name: null, last_name: null, email: "a@x.com", phone: null, source: null, tags: [], custom: {}, missing_required: [] }],
  });
});

test("sends the prepared rows in one call and counts created and updated from the result", async () => {
  fake.ok("rpc.import_contacts", [
    { idx: 1, contact_id: 10, created: true },
    { idx: 2, contact_id: 10, created: false },
    { idx: 3, contact_id: 11, created: false },
  ]);
  const r = await importCsvChunk(clientId, [
    { email: "a@x.com", phone: "(212) 555-1234", tags: ["vip"] },
    { email: "A@x.com", first_name: " Ann " },
    { phone: "212.555.9999" },
  ]);
  expect(r).toEqual({ ok: true, data: { created: 1, updated: 2, warnings: [] } });
  const { payload } = fake.one("rpc.import_contacts");
  expect(payload).toMatchObject({ p_client_id: clientId, p_rows: [{ phone: "+12125551234", tags: ["vip"] }, { first_name: "Ann" }, { phone: "+12125559999" }] });
});

test("ids and other keys inside a row are dropped", async () => {
  await importCsvChunk(clientId, [{ email: "a@x.com", client_id: 99, id: 5, owner_user_id: "x" } as never]);
  const rows = (fake.one("rpc.import_contacts").payload as { p_rows: object[] }).p_rows;
  expect(Object.keys(rows[0]!).sort()).toEqual(["custom", "email", "first_name", "last_name", "missing_required", "phone", "source", "tags"]);
});

test("custom values are checked against the client's contact fields; an invalid row is skipped and not sent", async () => {
  fake.ok("field_definitions.select", [systemType]);
  const r = await importCsvChunk(clientId, [
    { email: "a@x.com", custom: { system_type: "boiler" } },
    { email: "b@x.com", custom: { system_type: "ac" } },
  ]);
  expect(fake.one("field_definitions.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", clientId], ["eq", "object", "contact"]]),
  );
  expect(r).toMatchObject({ ok: true, data: { created: 1, warnings: [{ row: 1 }] } });
  expect(r.ok && r.data.warnings[0]!.message).toContain("system_type");
  expect((fake.one("rpc.import_contacts").payload as { p_rows: object[] }).p_rows).toMatchObject([{ email: "b@x.com", custom: { system_type: "ac" } }]);
});

// The 50-tag cap (P5): import_contacts reports how many tags it left out; the warning is against the row and names no tag.
test("tags the database left out are a warning on their row, in row order", async () => {
  fake.ok("rpc.import_contacts", [
    { idx: 1, contact_id: 10, created: false, tags_dropped: 0 },
    { idx: 2, contact_id: 11, created: false, tags_dropped: 2 },
    { idx: 3, contact_id: 12, created: true, tags_dropped: 1 },
  ]);
  const r = await importCsvChunk(clientId, [{ email: "a@x.com" }, { email: "b@x.com", tags: ["x"] }, { email: "c@x.com", phone: "bad" }]);

  expect(r).toMatchObject({ ok: true, data: { created: 1, updated: 2 } });
  const warnings = (r as { data: { warnings: { row: number; message: string }[] } }).data.warnings;
  expect(warnings).toEqual([
    { row: 2, message: "tags: 2 tags not added, a contact keeps at most 50" },
    { row: 3, message: "Phone not valid, left empty" },
    { row: 3, message: "tags: 1 tag not added, a contact keeps at most 50" },
  ]);
});

// Required fields apply only to rows that create a contact (ruling 25); import_contacts decides which rows those are.
test("a row without a required field is sent with the field listed, and updates a matching contact without a warning", async () => {
  fake.ok("field_definitions.select", [systemType]);
  fake.ok("rpc.import_contacts", [{ idx: 1, contact_id: 10, created: false }]);
  const r = await importCsvChunk(clientId, [{ email: "a@x.com" }]);
  expect(r).toEqual({ ok: true, data: { created: 0, updated: 1, warnings: [] } });
  expect(fake.one("rpc.import_contacts").payload).toMatchObject({ p_rows: [{ email: "a@x.com", custom: {}, missing_required: ["system_type"] }] });
});

test("a new contact that the database did not create gets a warning naming the missing fields, with the file's row number", async () => {
  fake.ok("field_definitions.select", [systemType, { key: "zone", type: "text", options: null, required: true }]);
  // row 1 is invalid and never sent; row 2 is sent as idx 1 and not created; row 3 is sent as idx 2 and created
  fake.ok("rpc.import_contacts", [
    { idx: 1, contact_id: null, created: false },
    { idx: 2, contact_id: 11, created: true },
  ]);
  const r = await importCsvChunk(clientId, [
    { email: "a@x.com", custom: { system_type: "boiler" } },
    { email: "b@x.com" },
    { email: "c@x.com", custom: { system_type: "ac", zone: "north" } },
  ]);
  expect(r).toMatchObject({ ok: true, data: { created: 1, updated: 0 } });
  expect(r.ok && r.data.warnings).toEqual([
    { row: 1, message: expect.stringContaining("system_type") },
    { row: 2, message: "New contact not created: missing required field system_type, zone" },
  ]);
});

test("when every row is skipped nothing is sent", async () => {
  const r = await importCsvChunk(clientId, [{ phone: "call me" }, {}]);
  expect(r).toMatchObject({ ok: true, data: { created: 0, updated: 0, warnings: [{ row: 1 }, { row: 1 }, { row: 2 }] } });
  expect(fake.all("rpc.import_contacts")).toHaveLength(0);
});

test("an empty chunk imports nothing", async () => {
  expect(await importCsvChunk(clientId, [])).toEqual({ ok: true, data: { created: 0, updated: 0, warnings: [] } });
  expect(fake.all("rpc.import_contacts")).toHaveLength(0);
});

test("500 rows are accepted, 501 are refused before any query", async () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ email: `p${i}@x.com` }));
  expect(await importCsvChunk(clientId, rows(500))).toMatchObject({ ok: true });
  fake.reset();
  const r = await importCsvChunk(clientId, rows(501));
  expect(r).toMatchObject({ ok: false, fieldErrors: { rows: expect.stringContaining("500") } });
  expect(fake.calls).toEqual([]);
});

test.each([
  ["a client id that is not a positive integer", 0, [{ email: "a@x.com" }]],
  ["a row that is not an object", clientId, ["a@x.com"]],
  ["tags that are not a list", clientId, [{ tags: "vip" }]],
  ["a custom value that is not an object", clientId, [{ custom: "x" }]],
])("refuses %s", async (_name, id, rows) => {
  const r = await importCsvChunk(id, rows as never);
  expect(r).toMatchObject({ ok: false, error: "Check the highlighted fields." });
  expect(fake.calls).toEqual([]);
});

test("needs a signed-in user", async () => {
  fake.user = null;
  expect(await importCsvChunk(clientId, [{ email: "a@x.com" }])).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.all("rpc.import_contacts")).toHaveLength(0);
});

test("a client the user cannot reach gets the access message", async () => {
  fake.fail("rpc.import_contacts", { code: "42501", message: 'new row violates row-level security policy for table "contacts"' });
  const r = await importCsvChunk(clientId, [{ email: "a@x.com" }]);
  expect(r).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
});

test("any other database error is a plain message with no SQL text, and the row values stay out of the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.import_contacts", { code: "XX000", message: 'relation "public.contacts" exploded' });
  const r = await importCsvChunk(clientId, [{ email: "secret@x.com" }]);
  expect(r).toEqual({ ok: false, error: "Could not import the contacts. Please try again." });
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret@x.com");
});

test("a failed field-definition lookup stops the import", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("field_definitions.select", { code: "XX000", message: "boom" });
  expect(await importCsvChunk(clientId, [{ email: "a@x.com" }])).toEqual({
    ok: false,
    error: "Could not check the custom fields. Please try again.",
  });
  expect(fake.all("rpc.import_contacts")).toHaveLength(0);
});

// Task QF-2 (QA-1 C1): "New lead;VIP" in a file is the pack's new_lead, never a second tag that reads the same
test("tags in the file are stored as the client's keys where the words match, and new ones as keys", async () => {
  fake.ok("clients.select", { tag_options: ["new_lead", "do_not_contact", "vip"] });
  await importCsvChunk(clientId, [{ email: "a@x.com", tags: ["New lead", "VIP", "new_lead", "Spring promo"] }]);
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", clientId]);
  expect(fake.one("rpc.import_contacts").payload).toMatchObject({ p_rows: [{ tags: ["new_lead", "vip", "spring_promo"] }] });
});

// QF-2 review I1: a tag the client's contacts already carry, though not an option, is matched by its words too
test("a tag in the file matches a tag the client's contacts already use before it becomes a new key", async () => {
  fake.ok("clients.select", { tag_options: ["new_lead"] });
  fake.ok("rpc.client_tags_in_use", ["Facebook Lead"]);
  await importCsvChunk(clientId, [{ email: "a@x.com", tags: ["facebook lead", "FACEBOOK-LEAD", "New Lead"] }]);
  expect(fake.one("rpc.client_tags_in_use").payload).toEqual({ p_client_id: clientId });
  expect(fake.one("rpc.import_contacts").payload).toMatchObject({ p_rows: [{ tags: ["Facebook Lead", "new_lead"] }] });
});
