import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { listSegmentContacts, saveSegment } from "@/lib/actions/segments";
import { fake } from "./fake-supabase";

const FILTER = { all: [{ field: "tags", op: "contains" as const, value: "vip" }] };
const contacts = (count: number, from = 1) => Array.from({ length: count }, (_, i) => ({ id: from + i, first_name: `c${from + i}` }));

beforeEach(() => {
  fake.reset();
  fake.ok("segments.insert", [{ id: 12 }]);
  fake.ok("segments.select", { filter: FILTER });
  fake.ok("rpc.contacts_in_segment", contacts(3));
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- saveSegment

test("saves a segment under the given key and returns its id", async () => {
  const result = await saveSegment({ clientId: 7, key: "vip_clients", name: " VIP clients ", filter: FILTER });
  expect(result).toEqual({ ok: true, data: { id: 12 } });
  expect(fake.one("segments.insert").payload).toEqual({ client_id: 7, key: "vip_clients", name: "VIP clients", filter: FILTER });
});

test("makes the key from the name when none is given", async () => {
  await saveSegment({ clientId: 7, name: "Última visita: 6+ meses!", filter: { all: [] } });
  expect(fake.one("segments.insert").payload).toMatchObject({ key: "ultima_visita_6_meses", filter: { all: [] } });
});

test("a name with no letters or numbers cannot make a key", async () => {
  const result = await saveSegment({ clientId: 7, name: "!!!", filter: FILTER });
  expect(result).toMatchObject({ ok: false, fieldErrors: { name: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("refuses a filter the schema refuses, and a bad key or name, without touching the database", async () => {
  const result = await saveSegment({
    clientId: 7,
    key: "Not A Key",
    name: " ",
    filter: { all: [{ field: "email", op: "contains", value: "x" }, { field: "created_at", op: "older_than_days", value: 0 }] },
  });
  expect(result).toMatchObject({
    ok: false,
    fieldErrors: { key: expect.any(String), name: expect.any(String), "filter.all.0.op": expect.any(String), "filter.all.1.value": expect.any(String) },
  });
  expect(fake.calls).toHaveLength(0);
});

test("a key or name already taken is reported against that field", async () => {
  fake.fail("segments.insert", { code: "23505", message: 'duplicate key value violates unique constraint "segments_client_id_key_key"' });
  expect(await saveSegment({ clientId: 7, key: "vip", name: "VIP", filter: FILTER })).toMatchObject({
    ok: false,
    fieldErrors: { key: expect.stringMatching(/already exists/) },
  });
  expect(await saveSegment({ clientId: 7, name: "VIP", filter: FILTER })).toMatchObject({
    ok: false,
    fieldErrors: { name: expect.stringMatching(/already exists/) },
  });
});

test("save: maps other database errors to plain messages; needs a signed-in user", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("segments.insert", { code: "XX000", message: "secret" });
  expect(await saveSegment({ clientId: 7, name: "VIP", filter: FILTER })).toEqual({ ok: false, error: "Could not save the segment. Please try again." });
  expect(log).toHaveBeenCalledOnce();
  fake.user = null;
  expect(await saveSegment({ clientId: 7, name: "VIP", filter: FILTER })).toEqual({ ok: false, error: "Sign in to continue." });
});

// ---------------------------------------------------------------- listSegmentContacts

test("lists the first page: loads the segment, runs its filter for the client, 50 rows newest first", async () => {
  const result = await listSegmentContacts(7, 12, 0);
  expect(result).toEqual({ ok: true, data: { contacts: contacts(3), hasMore: false } });
  expect(fake.one("segments.select").filters).toEqual([["eq", "client_id", 7], ["eq", "id", 12], ["maybeSingle"]]);
  const call = fake.one("rpc.contacts_in_segment");
  expect(call.payload).toEqual({ p_client_id: 7, p_filter: FILTER });
  expect(call.filters).toEqual([["order", "created_at", { ascending: false }], ["order", "id", { ascending: false }], ["range", 0, 50]]); // QF-4 (SC4)
});

test("a full page with more behind it has hasMore; the extra row is not returned", async () => {
  fake.ok("rpc.contacts_in_segment", contacts(51));
  const result = await listSegmentContacts(7, 12, 0);
  expect(result).toMatchObject({ ok: true, data: { hasMore: true } });
  expect(result.ok && result.data.contacts).toEqual(contacts(50));
});

test("exactly 50 rows left is the last page", async () => {
  fake.ok("rpc.contacts_in_segment", contacts(50, 101));
  expect(await listSegmentContacts(7, 12, 2)).toMatchObject({ ok: true, data: { hasMore: false } });
  expect(fake.one("rpc.contacts_in_segment").filters).toContainEqual(["range", 100, 150]);
});

test("a segment that is not the client's (or does not exist) is not found, and nothing runs", async () => {
  fake.ok("segments.select", null);
  expect(await listSegmentContacts(7, 99, 0)).toEqual({ ok: false, error: "Segment not found." });
  expect(fake.all("rpc.contacts_in_segment")).toHaveLength(0);
});

test("the page must be a whole number from 0", async () => {
  expect(await listSegmentContacts(7, 12, -1)).toMatchObject({ ok: false, fieldErrors: { page: expect.any(String) } });
  expect(await listSegmentContacts(7, 12, 1.5)).toMatchObject({ ok: false, fieldErrors: { page: expect.any(String) } });
  expect(await listSegmentContacts(0, 12, 0)).toMatchObject({ ok: false, fieldErrors: { clientId: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("list: says so when the stored filter is refused, and when the client is out of reach; hides other errors", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.contacts_in_segment", { code: "22023", message: "invalid segment filter" });
  expect(await listSegmentContacts(7, 12, 0)).toEqual({ ok: false, error: "This segment's filter is not valid." });
  fake.fail("rpc.contacts_in_segment", { code: "42501", message: "client not found" });
  expect(await listSegmentContacts(7, 12, 0)).toMatchObject({ ok: false, error: expect.stringMatching(/do not have access/) });
  fake.fail("rpc.contacts_in_segment", { code: "XX000", message: "secret" });
  expect(await listSegmentContacts(7, 12, 0)).toEqual({ ok: false, error: "Could not list the contacts. Please try again." });
  expect(log).toHaveBeenCalledOnce();
  fake.user = null;
  expect(await listSegmentContacts(7, 12, 0)).toEqual({ ok: false, error: "Sign in to continue." });
});
