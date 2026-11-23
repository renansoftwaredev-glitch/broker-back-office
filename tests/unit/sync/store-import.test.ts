import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import type { PreparedRow } from "@/lib/contacts/prepare-import";
import type { Database } from "@/lib/database.types";
import { RecordError } from "@/lib/sync/export-common";
import { scopedDb } from "@/lib/sync/scoped-db";
import { createSyncStore } from "@/lib/sync/store";
import { FakeSupabase } from "../actions/fake-supabase";

function setup() {
  const fake = new FakeSupabase();
  const store = createSyncStore(scopedDb(fake.client() as unknown as SupabaseClient<Database>, 7), 99);
  return { fake, store };
}

const row: PreparedRow = { first_name: "Ann", last_name: null, email: "a@x.com", phone: null, source: null, tags: [], custom: {}, missing_required: [] };

test("importContacts calls import_contacts for this client in fill-only mode and returns one result per row, in order", async () => {
  const { fake, store } = setup();
  fake.ok("rpc.import_contacts", [{ idx: 2, contact_id: null, created: false, tags_dropped: 0 }, { idx: 1, contact_id: 5, created: true, tags_dropped: 3 }]);

  expect(await store.importContacts([row, row])).toEqual([{ contactId: 5, created: true, tagsDropped: 3 }, { contactId: null, created: false, tagsDropped: 0 }]);
  expect(fake.one("rpc.import_contacts").payload).toEqual({ p_rows: [row, row], p_fill_only: true, p_client_id: 7 });

  fake.fail("rpc.import_contacts", { code: "42501", message: "permission denied for function import_contacts (a@x.com)" });
  await expect(store.importContacts([row])).rejects.toThrow("Could not import contacts (database error 42501)");
});

test("getContact and updateContact work on one contact of this client", async () => {
  const { fake, store } = setup();
  fake.ok("contacts.select", { id: 5, email: "a@x.com" });
  expect(await store.getContact(5)).toEqual({ id: 5, email: "a@x.com" });
  expect(fake.one("contacts.select").filters).toEqual([["eq", "client_id", 7], ["eq", "id", 5], ["maybeSingle"]]);

  fake.ok("contacts.select", null);
  expect(await store.getContact(6)).toBeNull();

  // through sync_update_contact, which keeps the change from starting automations (engine Task 6)
  await store.updateContact(5, { first_name: "Ann", tags: ["a"] });
  expect(fake.one("rpc.sync_update_contact").payload).toEqual({ p_contact_id: 5, p_changes: { first_name: "Ann", tags: ["a"] }, p_client_id: 7 });

  fake.fail("rpc.sync_update_contact", { code: "CR020", message: "Sensitive number (a@x.com)" });
  await expect(store.updateContact(5, { custom: { note: "x" } })).rejects.toBeInstanceOf(RecordError);
});

test("the inserts put the row in this client and return its id", async () => {
  const { fake, store } = setup();
  fake.ok("field_definitions.insert", { id: 11 });
  fake.ok("pipelines.insert", { id: 12 });
  fake.ok("pipeline_stages.insert", { id: 13 });
  fake.ok("rpc.sync_import_opportunity", 14);
  fake.ok("rpc.sync_import_task", 15);
  fake.ok("activities.insert", { id: 16 });

  expect(await store.insertFieldDefinition({ object: "contact", key: "plan", label: "Plan", type: "dropdown", options: ["A"], position: 0 })).toBe(11);
  expect(await store.insertPipeline({ key: "sales", name: "Sales", position: 0 })).toBe(12);
  expect(await store.insertStage({ pipeline_id: 12, key: "lead", name: "Lead", position: 0, kind: "open" })).toBe(13);
  expect(await store.insertOpportunity({ pipeline_id: 12, stage_id: 13, contact_id: 5, name: "Roof", value_cents: 100, status: "open", closed_at: null })).toBe(14);
  expect(await store.insertTask({ contact_id: 5, title: "Call", due_at: null, done_at: null })).toBe(15);
  expect(await store.insertNote({ contact_id: 5, text: "Hi", created_at: "2026-09-30T12:00:00.000Z" })).toBe(16);
  await store.insertNote({ contact_id: 5, text: "No date", created_at: null });

  expect(fake.one("field_definitions.insert").payload).toEqual([{ object: "contact", key: "plan", label: "Plan", type: "dropdown", options: ["A"], position: 0, client_id: 7 }]);
  expect(fake.one("pipelines.insert").payload).toEqual([{ key: "sales", name: "Sales", position: 0, client_id: 7 }]);
  expect(fake.one("pipeline_stages.insert").payload).toMatchObject([{ pipeline_id: 12, kind: "open", client_id: 7 }]);
  // deals and tasks go through functions that keep them from starting automations (engine Task 6)
  expect(fake.one("rpc.sync_import_opportunity").payload).toEqual({
    p_row: { pipeline_id: 12, stage_id: 13, contact_id: 5, name: "Roof", value_cents: 100, status: "open", closed_at: null },
    p_client_id: 7,
  });
  expect(fake.one("rpc.sync_import_task").payload).toEqual({ p_row: { contact_id: 5, title: "Call", due_at: null, done_at: null }, p_client_id: 7 });
  expect(fake.all("activities.insert").map((c) => c.payload)).toEqual([
    [{ contact_id: 5, type: "note", body: { text: "Hi" }, created_at: "2026-09-30T12:00:00.000Z", client_id: 7 }],
    [{ contact_id: 5, type: "note", body: { text: "No date" }, client_id: 7 }],
  ]);

  fake.fail("rpc.sync_import_task", { code: "23503", message: "key (contact_id)=(5) is not present (a@x.com)" });
  await expect(store.insertTask({ contact_id: 5, title: "x", due_at: null, done_at: null })).rejects.toThrow("Could not save a task (database error 23503)");
});

// Funding Task 2: the database refuses a Social Security or card number (CR020). That is one record's problem: a RecordError, which the
// import logs and counts as failed and then goes on, instead of a plain Error that fails the batch (and after 3, the whole job).
test("a CR020 refusal is a RecordError, which fails one record; other database errors stay plain errors", async () => {
  const { fake, store } = setup();
  fake.fail("activities.insert", { code: "CR020", message: "Sensitive number: store it in the vault" });
  const note = store.insertNote({ contact_id: 5, text: "x", created_at: null });
  await expect(note).rejects.toBeInstanceOf(RecordError);
  await expect(note).rejects.toThrow("Could not save a note (database error CR020)");

  fake.fail("rpc.import_contacts", { code: "CR020", message: "Sensitive number: store it in the vault" });
  await expect(store.importContacts([row])).rejects.toBeInstanceOf(RecordError);

  fake.fail("rpc.sync_import_task", { code: "23503", message: "key (contact_id)=(5) is not present" });
  await expect(store.insertTask({ contact_id: 5, title: "x", due_at: null, done_at: null })).rejects.not.toBeInstanceOf(RecordError);
});

// C576 fix round 1 (EN900 item 6): a custom value past the database's bound (CF001) is that one record's problem too
test("a CF001 refusal (a custom value past the bound) is a RecordError too", async () => {
  const { fake, store } = setup();
  fake.fail("rpc.import_contacts", { code: "CF001", message: "A custom field value is longer than 5000 characters" });
  await expect(store.importContacts([row])).rejects.toBeInstanceOf(RecordError);
});

test("a CR021 refusal (attested figures) is a RecordError too", async () => {
  const { fake, store } = setup();
  fake.fail("rpc.sync_import_opportunity", { code: "CR021", message: "attested" });
  await expect(store.insertOpportunity({ pipeline_id: 1, stage_id: 1, name: "x" })).rejects.toBeInstanceOf(RecordError);
});

// Final review I2: a deal GHL has won, in a funding client's funding pipeline, is refused (CR024: funding deals close with Mark funded).
// That record fails with a plain log text and the import goes on; a plain Error would stop the batch on it for good.
test("a CR024 refusal (a won funding deal) is a RecordError with a plain log text", async () => {
  const { fake, store } = setup();
  fake.fail("rpc.sync_import_opportunity", { code: "CR024", message: "Use Mark funded to close a funding deal." });
  const deal = store.insertOpportunity({ pipeline_id: 1, stage_id: 1, name: "x", status: "won" });
  await expect(deal).rejects.toBeInstanceOf(RecordError);
  await expect(deal).rejects.toThrow("Could not save a deal (database error CR024). Funding deals close with Mark funded in the CRM.");
});

test("recordConsent adds a row unless the newest one of that contact, channel and purpose already has the status", async () => {
  const { fake, store } = setup();
  const consent = { contact_id: 5, channel: "sms", purpose: "marketing", status: "revoked", source: "ghl_import" } as const;

  fake.ok("consents.select", null); // no row yet
  expect(await store.recordConsent(consent)).toBe(true);
  expect(fake.one("consents.select").filters).toEqual([
    ["eq", "client_id", 7],
    ["eq", "contact_id", 5],
    ["eq", "channel", "sms"],
    ["eq", "purpose", "marketing"],
    ["order", "captured_at", { ascending: false }],
    ["order", "id", { ascending: false }],
    ["limit", 1],
    ["maybeSingle"],
  ]);
  expect(fake.one("consents.insert").payload).toEqual([{ ...consent, client_id: 7 }]);

  fake.ok("consents.select", { status: "revoked" });
  expect(await store.recordConsent(consent)).toBe(false);
  expect(fake.all("consents.insert")).toHaveLength(1);

  fake.ok("consents.select", { status: "granted" });
  expect(await store.recordConsent(consent)).toBe(true);
  expect(fake.all("consents.insert")).toHaveLength(2);
});

test("turnOnDnd turns the switches on through contact_dnd_auto for this client, as the import's (Task 28b)", async () => {
  const { fake, store } = setup();
  fake.ok("rpc.contact_dnd_auto", []);
  await store.turnOnDnd(5, ["sms", "voice"]);
  expect(fake.one("rpc.contact_dnd_auto").payload).toEqual({ p_contact_id: 5, p_channels: ["sms", "voice"], p_on: true, p_source: "ghl", p_client_id: 7 });
  fake.fail("rpc.contact_dnd_auto", { code: "23503", message: "contact 5" });
  await expect(store.turnOnDnd(5, ["sms"])).rejects.toThrow("Could not turn on do not disturb (database error 23503)");
});
