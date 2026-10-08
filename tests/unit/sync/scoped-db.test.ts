import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import type { Database } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { FakeSupabase } from "../actions/fake-supabase";

function setup(clientId = 7) {
  const fake = new FakeSupabase();
  const db = scopedDb(fake.client() as unknown as SupabaseClient<Database>, clientId);
  return { fake, db };
}

const scopeOf = (filters: unknown[][]) => filters.filter((f) => f[0] === "eq" && f[1] === "client_id");

test("scopedDb adds client_id to select, update, delete and insert", async () => {
  const { fake, db } = setup();

  await db.select("contacts", "id, email");
  await db.update("contacts", { first_name: "A" });
  await db.delete("contacts");
  await db.insert("contacts", { first_name: "B" });

  expect(scopeOf(fake.one("contacts.select").filters)).toEqual([["eq", "client_id", 7]]);
  expect(scopeOf(fake.one("contacts.update").filters)).toEqual([["eq", "client_id", 7]]);
  expect(scopeOf(fake.one("contacts.delete").filters)).toEqual([["eq", "client_id", 7]]);
  expect(fake.one("contacts.insert").payload).toEqual([{ first_name: "B", client_id: 7 }]);
});

test("every operation is scoped: the whole API is covered here, and each call carries the client", async () => {
  const { fake, db } = setup(42);
  // a new operation added to scopedDb fails here until it is scoped and listed
  expect(Object.keys(db).sort()).toEqual(["delete", "insert", "rpc", "select", "update", "upsert"]);

  await db.select("tasks", "id");
  await db.insert("tasks", [{ title: "a" }, { title: "b" }]);
  await db.update("tasks", { title: "c" });
  await db.upsert("tasks", { title: "d" }, { onConflict: "client_id,id" });
  await db.delete("tasks");
  await db.rpc("find_shared_contact", { p_exclude: 1, p_email: "a@x.com" });

  for (const call of fake.calls) {
    const scoped = call.key.endsWith(".insert") || call.key.endsWith(".upsert")
      ? [call.payload].flat().every((row) => (row as { client_id?: number }).client_id === 42)
      : call.key.startsWith("rpc.")
        ? (call.payload as { p_client_id?: number }).p_client_id === 42
        : scopeOf(call.filters).length === 1 && scopeOf(call.filters)[0]![2] === 42;
    expect(scoped, call.key).toBe(true);
  }
  expect(fake.calls).toHaveLength(6);
});

test("further filters add to the scope, they never replace it", async () => {
  const { fake, db } = setup();
  await db.select("contacts", "id").gt("id", 5).order("id").limit(100);
  await db.update("contacts", { first_name: "A" }).eq("id", 3);
  await db.delete("contacts").in("id", [1, 2]);
  expect(fake.one("contacts.select").filters).toEqual([["eq", "client_id", 7], ["gt", "id", 5], ["order", "id"], ["limit", 100]]);
  expect(fake.one("contacts.update").filters).toEqual([["eq", "client_id", 7], ["eq", "id", 3]]);
  expect(fake.one("contacts.delete").filters).toEqual([["eq", "client_id", 7], ["in", "id", [1, 2]]]);
});

test("insert sets client_id on every row and overrides a client_id the caller gave", async () => {
  const { fake, db } = setup();
  await db.insert("contacts", [{ first_name: "A" }, { first_name: "B", client_id: 999 }]);
  expect(fake.one("contacts.insert").payload).toEqual([
    { first_name: "A", client_id: 7 },
    { first_name: "B", client_id: 7 },
  ]);
});

test("update cannot move a row to another client", async () => {
  const { fake, db } = setup();
  await db.update("contacts", { first_name: "A", client_id: 999 });
  expect(fake.one("contacts.update").payload).toEqual({ first_name: "A" });
});

test("upsert scopes the rows and passes the options through", async () => {
  const { fake, db } = setup();
  await db.upsert("sync_map", [{ record_type: "contact", local_id: 1, ghl_id: "g1", client_id: 999 }], { onConflict: "client_id,record_type,local_id" });
  const call = fake.one("sync_map.upsert");
  expect(call.payload).toEqual([{ record_type: "contact", local_id: 1, ghl_id: "g1", client_id: 7 }]);
  expect(call.options).toEqual({ onConflict: "client_id,record_type,local_id" });
});

test("two scoped databases do not share a client", async () => {
  const a = setup(1);
  const b = setup(2);
  await a.db.select("contacts", "id");
  await b.db.select("contacts", "id");
  expect(scopeOf(a.fake.one("contacts.select").filters)).toEqual([["eq", "client_id", 1]]);
  expect(scopeOf(b.fake.one("contacts.select").filters)).toEqual([["eq", "client_id", 2]]);
});

test("upsert needs onConflict, and onConflict must include client_id: otherwise it could update another client's row", () => {
  const { fake, db } = setup();
  const row = { record_type: "contact", local_id: 1, ghl_id: "g1" };
  expect(() => db.upsert("sync_map", row, undefined as never)).toThrow(/onConflict/);
  expect(() => db.upsert("sync_map", row, {} as never)).toThrow(/onConflict/);
  expect(() => db.upsert("sync_map", row, { onConflict: "" })).toThrow(/client_id/);
  expect(() => db.upsert("sync_map", row, { onConflict: "id" })).toThrow(/client_id/);
  expect(() => db.upsert("sync_map", row, { onConflict: "record_type,local_id" })).toThrow(/client_id/);
  expect(() => db.upsert("sync_map", row, { onConflict: "client_identifier" })).toThrow(/client_id/);
  expect(fake.calls).toHaveLength(0);
  expect(() => db.upsert("sync_map", row, { onConflict: "record_type, client_id ,local_id" })).not.toThrow();
});

test("rpc sets p_client_id to this client, replacing one the caller gave, and returns the data and error", async () => {
  const { fake, db } = setup();
  fake.ok("rpc.find_shared_contact", 12);
  const result = await db.rpc("find_shared_contact", { p_exclude: 3, p_email: "a@x.com", p_client_id: 999 } as never);
  expect(result).toEqual({ data: 12, error: null });
  expect(fake.one("rpc.find_shared_contact").payload).toEqual({ p_exclude: 3, p_email: "a@x.com", p_client_id: 7 });

  fake.fail("rpc.find_shared_contact", { code: "42501" });
  expect((await db.rpc("find_shared_contact", { p_exclude: 3 })).error).toEqual({ code: "42501" });
});
