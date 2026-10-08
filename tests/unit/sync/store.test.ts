import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import type { Database } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { createSyncStore } from "@/lib/sync/store";
import { FakeSupabase } from "../actions/fake-supabase";

function setup() {
  const fake = new FakeSupabase();
  const store = createSyncStore(scopedDb(fake.client() as unknown as SupabaseClient<Database>, 7), 99);
  return { fake, store };
}

test("page reads a client's rows after an id, in id order, up to the limit", async () => {
  const { fake, store } = setup();
  fake.ok("contacts.select", [{ id: 5 }, { id: 6 }]);

  expect(await store.page("contacts", 4, 100)).toEqual([{ id: 5 }, { id: 6 }]);
  expect(fake.one("contacts.select").filters).toEqual([["eq", "client_id", 7], ["gt", "id", 4], ["order", "id", { ascending: true }], ["limit", 100]]);

  await store.page("pipelines", null, 10);
  expect(fake.one("pipelines.select").filters).toEqual([["eq", "client_id", 7], ["order", "id", { ascending: true }], ["limit", 10]]);
});

test("page('notes') reads the activities of type note", async () => {
  const { fake, store } = setup();
  await store.page("notes", null, 100);
  expect(fake.one("activities.select").filters).toContainEqual(["eq", "type", "note"]);
  expect(fake.one("activities.select").filters).toContainEqual(["eq", "client_id", 7]);
});

test("stagesFor reads one pipeline's stages by position; companyNames reads names by id", async () => {
  const { fake, store } = setup();
  fake.ok("pipeline_stages.select", [{ id: 1 }]);
  expect(await store.stagesFor(20)).toEqual([{ id: 1 }]);
  expect(fake.one("pipeline_stages.select").filters).toEqual([["eq", "client_id", 7], ["eq", "pipeline_id", 20], ["order", "position"], ["order", "id"]]);

  fake.ok("companies.select", [{ id: 100, name: "Acme" }]);
  expect(await store.companyNames([100, 101])).toEqual(new Map([[100, "Acme"]]));
  expect(fake.one("companies.select").filters).toContainEqual(["in", "id", [100, 101]]);
  expect(await store.companyNames([])).toEqual(new Map());
  expect(fake.all("companies.select")).toHaveLength(1); // no query for no ids
});

test("getGhlId and getLocalId read the sync map of this client by record type", async () => {
  const { fake, store } = setup();
  fake.ok("sync_map.select", { ghl_id: "g1", local_id: 3 });
  expect(await store.getGhlId("contact", 3)).toBe("g1");
  expect(await store.getLocalId("contact", "g1")).toBe(3);
  expect(fake.all("sync_map.select").map((c) => c.filters)).toEqual([
    [["eq", "client_id", 7], ["eq", "record_type", "contact"], ["eq", "local_id", 3], ["maybeSingle"]],
    [["eq", "client_id", 7], ["eq", "record_type", "contact"], ["eq", "ghl_id", "g1"], ["maybeSingle"]],
  ]);

  fake.ok("sync_map.select", null);
  expect(await store.getGhlId("contact", 4)).toBeNull();
  expect(await store.getLocalId("contact", "nope")).toBeNull();
});

test("setMap upserts on client, type and local id; logError inserts into the job's list", async () => {
  const { fake, store } = setup();
  await store.setMap("opportunity", 40, "g9");
  expect(fake.one("sync_map.upsert")).toMatchObject({
    payload: [{ record_type: "opportunity", local_id: 40, ghl_id: "g9", client_id: 7 }],
    options: { onConflict: "client_id,record_type,local_id" },
  });

  await store.logError("contact", "11", "GHL request failed (HTTP 422)");
  expect(fake.one("sync_errors.insert").payload).toEqual([{ job_id: 99, record_type: "contact", record_id: "11", message: "GHL request failed (HTTP 422)", client_id: 7 }]);
});

test("clearMap deletes the sync map row of one record of this client", async () => {
  const { fake, store } = setup();
  await store.clearMap("task", 50);
  expect(fake.one("sync_map.delete").filters).toEqual([["eq", "client_id", 7], ["eq", "record_type", "task"], ["eq", "local_id", 50]]);
});

test("findSharedContact finds another contact with the same email (any case) or phone, the lowest id", async () => {
  const { fake, store } = setup();
  fake.ok("contacts.select", [{ id: 9, email: "ann@x.com" }]);
  expect(await store.findSharedContact(5, "Ann@X.com ", null)).toBe(9);
  expect(fake.one("contacts.select").filters).toEqual([["eq", "client_id", 7], ["neq", "id", 5], ["ilike", "email", "ann@x.com"], ["order", "id"], ["limit", 50]]);

  // the pattern is matched literally: _ and % are wildcards in ilike, * is one in PostgREST, and the answer is checked exactly
  const { fake: fake2, store: store2 } = setup();
  fake2.ok("contacts.select", [{ id: 4, email: "john.doe@x.com" }, { id: 8, email: "john_doe@x.com" }]);
  expect(await store2.findSharedContact(5, "John_Doe@x.com", null)).toBe(8); // john.doe matched the pattern only by the _ wildcard
  expect(fake2.one("contacts.select").filters).toContainEqual(["ilike", "email", "john\\_doe@x.com"]);
  const { fake: fake3, store: store3 } = setup();
  await store3.findSharedContact(5, "50%*off@x.com", null);
  expect(fake3.one("contacts.select").filters).toContainEqual(["ilike", "email", "50\\%_off@x.com"]);

  const { fake: fake4, store: store4 } = setup();
  fake4.ok("contacts.select", [{ id: 12 }]);
  expect(await store4.findSharedContact(5, null, "+15551230001")).toBe(12);
  expect(fake4.one("contacts.select").filters).toEqual([["eq", "client_id", 7], ["neq", "id", 5], ["eq", "phone", "+15551230001"], ["order", "id"], ["limit", 1]]);

  const { fake: fake5, store: store5 } = setup();
  expect(await store5.findSharedContact(5, null, null)).toBeNull();
  expect(fake5.calls).toHaveLength(0); // nothing to compare, no query
});

test("a database error is thrown with its code and nothing else (its message can quote a contact's email)", async () => {
  const { fake, store } = setup();
  fake.fail("contacts.select", { code: "XX000", message: 'duplicate key value (a@x.com)' });
  const error = await store.page("contacts", null, 100).catch((e: Error) => e);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe("Could not read contacts (database error XX000)");

  fake.fail("sync_map.upsert", { code: "23505", message: "key (ghl_id)=(g1) exists" });
  await expect(store.setMap("contact", 1, "g1")).rejects.toThrow("Could not save the sync map (database error 23505)");
});
