import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { countContacts, createContact, deleteContact, searchContacts, updateContact } from "@/lib/actions/contacts";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const COLLEAGUE = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";

const systemType = { key: "system_type", type: "dropdown", options: ["furnace", "ac"], required: true };
const jobValue = { key: "job_value", type: "money", options: null, required: false };

beforeEach(() => {
  fake.reset();
  fake.user = { id: ME };
  fake.ok("field_definitions.select", []);
  fake.ok("contacts.insert", [{ id: 5 }]);
  fake.ok("contacts.update", [{ id: 5 }]);
  fake.ok("contacts.delete", [{ id: 5 }]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- createContact

test("creates a contact for the client and returns its id", async () => {
  const result = await createContact({
    client_id: 7,
    first_name: " Ann ",
    last_name: "Lee",
    email: "ann@example.com",
    phone: "(212) 555-1234",
    source: "web form",
    tags: ["vip", "vip", " hot "],
    location_id: 2,
    company_id: 3,
    custom: {},
  });
  expect(result).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("contacts.insert").payload).toEqual({
    client_id: 7,
    first_name: "Ann",
    last_name: "Lee",
    email: "ann@example.com",
    phone: "+12125551234",
    source: "web form",
    tags: ["vip", "hot"],
    location_id: 2,
    company_id: 3,
    custom: {},
  });
});

test("blank optional fields become null and fields outside the schema are dropped", async () => {
  await createContact({ client_id: 7, first_name: "  ", email: "", phone: "", id: 99, created_at: "2000-01-01", actor_user_id: STRANGER } as never);
  const payload = fake.one("contacts.insert").payload;
  expect(payload).toEqual({ client_id: 7, first_name: null, email: null, phone: null, custom: {} });
  expect(payload).not.toHaveProperty("id");
  expect(payload).not.toHaveProperty("created_at");
});

test("custom values are checked against the client's contact fields and stored in their stored form", async () => {
  fake.ok("field_definitions.select", [systemType, jobValue]);
  const result = await createContact({ client_id: 7, first_name: "Ann", custom: { system_type: "ac", job_value: "7500.50" } });
  expect(result).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("field_definitions.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "object", "contact"]]),
  );
  expect(fake.one("contacts.insert").payload).toMatchObject({ custom: { system_type: "ac", job_value: 750050 } });
});

test.each([
  ["a missing required field", {}, { "custom.system_type": "Required" }],
  ["a bad dropdown value", { system_type: "boat" }, { "custom.system_type": "Must be one of: furnace, ac" }],
  ["an unknown key", { system_type: "ac", shoe_size: 9 }, { "custom.shoe_size": "Unknown field" }],
])("refuses %s and writes nothing", async (_label, custom, fieldErrors) => {
  fake.ok("field_definitions.select", [systemType]);
  const result = await createContact({ client_id: 7, first_name: "Ann", custom });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors });
  expect(fake.all("contacts.insert")).toHaveLength(0);
});

test("a contact is created with no custom input still has its required fields enforced", async () => {
  fake.ok("field_definitions.select", [systemType]);
  const result = await createContact({ client_id: 7, first_name: "Ann" });
  expect(result).toMatchObject({ ok: false, fieldErrors: { "custom.system_type": "Required" } });
});

test("bad phone, email and ids are field errors, found before anything touches the database", async () => {
  const result = await createContact({ client_id: 0, phone: "call me", email: "not-an-email", tags: [""], owner_user_id: "nope" });
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: expect.objectContaining({
      client_id: expect.any(String),
      phone: "Phone not valid",
      email: "Email not valid",
      "tags.0": expect.any(String),
      owner_user_id: "Not a team member",
    }),
  });
  expect(fake.calls).toHaveLength(0);
});

test("an owner who is not on the client's agency team is refused", async () => {
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", [{ user_id: COLLEAGUE, role: "staff" }]);
  const result = await createContact({ client_id: 7, first_name: "Ann", owner_user_id: STRANGER });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { owner_user_id: "Not a team member for this client" } });
  expect(fake.all("contacts.insert")).toHaveLength(0);
});

test("an owner on the team is accepted; the lookup is scoped to the client's agency and the client", async () => {
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", [{ user_id: COLLEAGUE, role: "staff" }]);
  fake.ok("client_assignments.select", [{ user_id: COLLEAGUE }]);
  const result = await createContact({ client_id: 7, first_name: "Ann", owner_user_id: COLLEAGUE });
  expect(result).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  expect(fake.one("agency_members.select").filters).toEqual(
    expect.arrayContaining([["eq", "agency_id", 3], ["in", "user_id", [COLLEAGUE]]]),
  );
  expect(fake.one("client_assignments.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["in", "user_id", [COLLEAGUE]]]));
  expect(fake.one("contacts.insert").payload).toMatchObject({ owner_user_id: COLLEAGUE });
});

test("owning a contact yourself needs no team lookup", async () => {
  await createContact({ client_id: 7, first_name: "Ann", owner_user_id: ME });
  expect(fake.all("clients.select")).toHaveLength(0);
  expect(fake.all("agency_members.select")).toHaveLength(0);
  expect(fake.all("client_assignments.select")).toHaveLength(0);
  expect(fake.one("contacts.insert").payload).toMatchObject({ owner_user_id: ME });
});

test("a client the caller cannot see is reported as not found", async () => {
  fake.ok("clients.select", null);
  const result = await createContact({ client_id: 7, first_name: "Ann", owner_user_id: COLLEAGUE });
  expect(result).toEqual({ ok: false, error: "Client not found." });
});

test("fails when signed out, before any query", async () => {
  fake.user = null;
  expect(await createContact({ client_id: 7, first_name: "Ann" })).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

test.each([
  [{ code: "42501", message: 'new row violates row-level security policy for table "contacts"' }, /do not have access/],
  [{ code: "23503", message: 'violates foreign key constraint "contacts_client_id_company_id_fkey"' }, /linked record/],
])("maps database error %j to a plain message", async (dbError, expected) => {
  fake.fail("contacts.insert", dbError);
  expect(await createContact({ client_id: 7, first_name: "Ann" })).toMatchObject({ ok: false, error: expect.stringMatching(expected) });
});

test("an unknown database error does not leak its text and is logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("contacts.insert", { code: "XX000", message: 'relation "secret_table" exploded' });
  expect(await createContact({ client_id: 7, first_name: "Ann" })).toEqual({
    ok: false,
    error: "Could not save the contact. Please try again.",
  });
  expect(log).toHaveBeenCalledOnce();
});

test("a failed field-definition lookup returns a plain message and writes nothing", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("field_definitions.select", { code: "XX000", message: "boom" });
  expect(await createContact({ client_id: 7, first_name: "Ann" })).toEqual({
    ok: false,
    error: "Could not check the custom fields. Please try again.",
  });
  expect(fake.all("contacts.insert")).toHaveLength(0);
});

// ---------------------------------------------------------------- updateContact

test("updates only the given fields, scoped to the client", async () => {
  const result = await updateContact({ client_id: 7, id: 5, last_name: "Park", phone: "212.555.1234" });
  expect(result).toEqual({ ok: true, data: { id: 5 } });
  const call = fake.one("contacts.update");
  expect(call.payload).toEqual({ last_name: "Park", phone: "+12125551234" });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 5]]));
  expect(fake.all("field_definitions.select")).toHaveLength(0); // custom untouched, so no lookup
  expect(fake.all("contacts.select")).toHaveLength(0); // and the stored values are not read
});

test("null and blank clear a field", async () => {
  await updateContact({ client_id: 7, id: 5, phone: null, email: "", first_name: "  ", owner_user_id: null });
  expect(fake.one("contacts.update").payload).toEqual({ phone: null, email: null, first_name: null, owner_user_id: null });
});

// Task 86: the Owner picker sends the owner alone; the database's own refusal (owner_guard, CR038) is shown in plain words.
test("the owner can be changed alone, and the database's refusal of a non-member reads in plain words", async () => {
  expect(await updateContact({ client_id: 7, id: 5, owner_user_id: ME })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("contacts.update").payload).toEqual({ owner_user_id: ME });
  fake.fail("contacts.update", { code: "CR038", message: "database text" });
  expect(await updateContact({ client_id: 7, id: 5, owner_user_id: ME })).toEqual({ ok: false, error: "Choose someone who works on this client." });
  expect(await updateContact({ client_id: 7, id: 5, owner_user_id: "not-a-person" })).toMatchObject({ ok: false, fieldErrors: { owner_user_id: "Not a team member" } });
});

test("custom is merged over the stored values: unsent keys stay, and stored money is not converted again", async () => {
  fake.ok("field_definitions.select", [systemType, jobValue]);
  fake.ok("contacts.select", { custom: { system_type: "ac", job_value: 750050 } });
  await updateContact({ client_id: 7, id: 5, custom: { job_value: "12.50" } });
  expect(fake.one("contacts.update").payload).toEqual({ custom: { system_type: "ac", job_value: 1250 } });
  expect(fake.one("contacts.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 5]]));
  await updateContact({ client_id: 7, id: 5, custom: { system_type: "furnace" } });
  expect(fake.all("contacts.update")[1]?.payload).toEqual({ custom: { system_type: "furnace", job_value: 750050 } });
});

test("a custom key set to null is removed; removing a required key is refused", async () => {
  fake.ok("field_definitions.select", [systemType, jobValue]);
  fake.ok("contacts.select", { custom: { system_type: "ac", job_value: 750050 } });
  await updateContact({ client_id: 7, id: 5, custom: { job_value: null } });
  expect(fake.one("contacts.update").payload).toEqual({ custom: { system_type: "ac" } });
  const refused = await updateContact({ client_id: 7, id: 5, custom: { system_type: null } });
  expect(refused).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { "custom.system_type": "Required" },
  });
  expect(fake.all("contacts.update")).toHaveLength(1);
});

test("a bad or unknown custom value on update is refused, and a contact that is not there is not found", async () => {
  fake.ok("field_definitions.select", [systemType]);
  fake.ok("contacts.select", { custom: { system_type: "ac" } });
  const result = await updateContact({ client_id: 7, id: 5, custom: { system_type: "boat", shoe_size: 9 } });
  expect(result).toMatchObject({
    ok: false,
    fieldErrors: { "custom.system_type": "Must be one of: furnace, ac", "custom.shoe_size": "Unknown field" },
  });
  fake.ok("contacts.select", null);
  expect(await updateContact({ client_id: 7, id: 5, custom: {} })).toEqual({ ok: false, error: "Contact not found." });
  expect(fake.all("contacts.update")).toHaveLength(0);
});

test("the client and the id cannot be changed", async () => {
  await updateContact({ client_id: 7, id: 5, first_name: "A", created_at: "2000-01-01" } as never);
  expect(fake.one("contacts.update").payload).toEqual({ first_name: "A" });
});

test("an owner outside the team is refused on update too", async () => {
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", []);
  const result = await updateContact({ client_id: 7, id: 5, owner_user_id: STRANGER });
  expect(result).toMatchObject({ ok: false, fieldErrors: { owner_user_id: "Not a team member for this client" } });
  expect(fake.all("contacts.update")).toHaveLength(0);
});

test("a contact that does not exist, or belongs to another client, is not found", async () => {
  fake.ok("contacts.update", []);
  expect(await updateContact({ client_id: 7, id: 5, first_name: "A" })).toEqual({ ok: false, error: "Contact not found." });
});

test("an update that changes nothing is refused instead of sent", async () => {
  expect(await updateContact({ client_id: 7, id: 5 })).toEqual({ ok: false, error: "Nothing to change." });
  expect(fake.all("contacts.update")).toHaveLength(0);
});

test("update maps database errors without leaking text", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("contacts.update", { code: "XX000", message: "secret" });
  expect(await updateContact({ client_id: 7, id: 5, first_name: "A" })).toEqual({
    ok: false,
    error: "Could not save the contact. Please try again.",
  });
});

// ---------------------------------------------------------------- deleteContact

test("deletes a contact for good", async () => {
  expect(await deleteContact(5)).toEqual({ ok: true, data: { id: 5 } });
  const call = fake.one("contacts.delete");
  expect(call.filters).toContainEqual(["eq", "id", 5]);
  expect(fake.all("contacts.update")).toHaveLength(0); // a hard delete, not an archive flag
});

test("deleting a contact that is not there is not found", async () => {
  fake.ok("contacts.delete", []);
  expect(await deleteContact(5)).toEqual({ ok: false, error: "Contact not found." });
});

test("deleting a contact with stored identity values needs vault access (CR007, ruling FR21)", async () => {
  fake.fail("contacts.delete", { code: "CR007", message: "database text" });
  expect(await deleteContact(5)).toEqual({
    ok: false,
    error: "Only owners, admins and staff with vault access can delete a contact with stored identity values.",
  });
});

test("a contact with a value under legal hold is not deleted (55000)", async () => {
  fake.fail("contacts.delete", { code: "55000", message: "database text" });
  expect(await deleteContact(5)).toEqual({ ok: false, error: "This item is under legal hold." });
});

test("delete refuses a bad id and a signed-out caller before any query", async () => {
  expect(await deleteContact(0)).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  fake.user = null;
  expect(await deleteContact(5)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- searchContacts

const person = (id: number) => ({ id, first_name: "Pat", last_name: `P${id}`, email: null, phone: "+12124567890", source: null, tags: ["vip"], owner_user_id: null });

// Ruling 48: the search runs in the database function search_contacts (pgTAP: supabase/tests/search_contacts.test.sql), called
// with rpc, a POST, so the text is in the request body and never in a URL. The action only sends the arguments as they are.
test("searches one client's contacts through the search_contacts function and returns display-ready rows", async () => {
  fake.ok("rpc.search_contacts", [person(1), person(2)]);
  const result = await searchContacts(7, "pat riv", "");
  expect(result).toEqual({
    ok: true,
    data: {
      contacts: [
        { id: 1, name: "Pat P1", email: null, phone: "(212) 456-7890", source: null, tags: ["vip"], ownerId: null },
        { id: 2, name: "Pat P2", email: null, phone: "(212) 456-7890", source: null, tags: ["vip"], ownerId: null },
      ],
      hasMore: false,
      newer: false,
      restarted: false,
    },
  });
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.search_contacts"]); // no table read, whose filter would sit in the URL
  expect(fake.one("rpc.search_contacts").payload).toEqual({ p_client_id: 7, p_q: "pat riv", p_tag: "", p_no_owner: false });
});

test("the text, tag and page reach the function unchanged, quotes and wildcards included", async () => {
  fake.ok("rpc.search_contacts", [person(1)]); // a page that finds its cursor (fix round 1: one that finds nothing starts again)
  await searchContacts(7, 'x),id.gt.0,(y"%_', "vip", { after: 2 });
  expect(fake.one("rpc.search_contacts").payload).toEqual({ p_client_id: 7, p_q: 'x),id.gt.0,(y"%_', p_tag: "vip", p_after: 2, p_no_owner: false });
  expect(fake.one("rpc.search_contacts").filters).toEqual([]);
});

// Task 86: the owner filter is one person's id, "none" (no owner) or blank (anyone's); each row carries its owner's id.
test("the owner filter reaches the function as one person or as no owner", async () => {
  const OWNER = "44444444-4444-4444-4444-444444444444";
  fake.ok("rpc.search_contacts", [{ ...person(1), owner_user_id: OWNER }]);
  const result = await searchContacts(7, "", "", null, OWNER);
  expect(fake.one("rpc.search_contacts").payload).toMatchObject({ p_owner: OWNER, p_no_owner: false });
  expect(result).toMatchObject({ ok: true, data: { contacts: [{ id: 1, ownerId: OWNER }] } });
  fake.reset();
  fake.user = { id: OWNER };
  fake.ok("rpc.search_contacts", []);
  await searchContacts(7, "", "", null, "none");
  expect(fake.one("rpc.search_contacts").payload).toEqual({ p_client_id: 7, p_q: "", p_tag: "", p_no_owner: true }); // and no p_owner
  expect(await searchContacts(7, "", "", null, "mine")).toMatchObject({ ok: false, fieldErrors: { owner: "Choose an owner from the list" } });
});

test("the 51st row only says there is another page", async () => {
  fake.ok("rpc.search_contacts", Array.from({ length: 51 }, (_, i) => person(i + 1)));
  const result = await searchContacts(7, "", "");
  expect(result).toMatchObject({ ok: true, data: { hasMore: true, newer: false } });
  if (result.ok) expect(result.data.contacts.map((c) => c.id)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
});

// Task QF-4 (QA-2 SC4): pages by keyset, newest first. After a cursor (the last row shown) newer rows are there, and the 51st row says older
// ones follow; before a cursor (the first row shown) older rows are there, and the extra row, the newest, says a page before follows.
test("a page after a cursor and a page before one: the cursor reaches the function, and which pages follow", async () => {
  const rows = Array.from({ length: 51 }, (_, i) => person(i + 1));
  fake.ok("rpc.search_contacts", rows);
  const after = await searchContacts(7, "", "", { after: 99 });
  expect(fake.one("rpc.search_contacts").payload).toMatchObject({ p_after: 99 });
  expect(after).toMatchObject({ ok: true, data: { hasMore: true, newer: true } });
  if (after.ok) expect(after.data.contacts.map((c) => c.id)).toEqual(rows.slice(0, 50).map((r) => r.id));
  fake.reset();
  fake.ok("rpc.search_contacts", rows);
  const before = await searchContacts(7, "", "", { before: 99 });
  expect(fake.one("rpc.search_contacts").payload).toMatchObject({ p_before: 99 });
  expect(before).toMatchObject({ ok: true, data: { hasMore: true, newer: true } });
  if (before.ok) expect(before.data.contacts.map((c) => c.id)).toEqual(rows.slice(1).map((r) => r.id)); // the newest is the extra one
  fake.reset();
  fake.ok("rpc.search_contacts", rows.slice(0, 20));
  expect(await searchContacts(7, "", "", { before: 99 })).toMatchObject({ ok: true, data: { hasMore: true, newer: false } }); // the first page
});

// Task QF-4 (QA-2 SC4): the list's total, with the list's filters (no search text), from count_contacts (capped at 10,001 in SQL)
test("the total counts the list's filters through count_contacts, and refuses what the list refuses", async () => {
  fake.ok("rpc.count_contacts", 11_905);
  const OWNER = "44444444-4444-4444-4444-444444444444";
  const leads = { from: "2025-06-01T05:00:00Z", to: "2025-07-01T05:00:00Z", sourceKey: "746b549f50629a50", noSource: false };
  expect(await countContacts(7, "vip", OWNER, leads)).toEqual({ ok: true, data: { total: 11_905 } });
  expect(fake.one("rpc.count_contacts").payload).toEqual({
    p_client_id: 7, p_tag: "vip", p_owner: OWNER, p_no_owner: false, p_leads_from: leads.from, p_leads_to: leads.to, p_source_key: leads.sourceKey, p_no_source: false,
  });
  fake.reset();
  fake.ok("rpc.count_contacts", 3);
  expect(await countContacts(7, "", "none")).toEqual({ ok: true, data: { total: 3 } });
  expect(fake.one("rpc.count_contacts").payload).toEqual({ p_client_id: 7, p_tag: "", p_no_owner: true });
  fake.reset();
  expect(await countContacts(7, "", "mine")).toMatchObject({ ok: false, fieldErrors: { owner: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

// QF-4 fix round 1 (Minor 3): a cursor whose contact was deleted finds nothing; the list then starts again at its first page, never an empty
// page with no way back
test("a cursor that finds nothing shows the first page, said so", async () => {
  fake.okOnce("rpc.search_contacts", []);
  fake.okOnce("rpc.search_contacts", [person(9), person(8)]);
  const result = await searchContacts(7, "", "vip", { after: 404 });
  const calls = fake.all("rpc.search_contacts");
  expect(calls.map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_q: "", p_tag: "vip", p_after: 404, p_no_owner: false },
    { p_client_id: 7, p_q: "", p_tag: "vip", p_no_owner: false },
  ]);
  expect(result).toMatchObject({ ok: true, data: { hasMore: false, newer: false, restarted: true } });
  if (result.ok) expect(result.data.contacts.map((c) => c.id)).toEqual([9, 8]);
  fake.reset();
  fake.ok("rpc.search_contacts", []); // no cursor and nothing found: no second call
  expect(await searchContacts(7, "", "")).toMatchObject({ ok: true, data: { contacts: [], restarted: false } });
  expect(fake.all("rpc.search_contacts")).toHaveLength(1);
});

test("search refuses bad input and a signed-out caller before any query", async () => {
  expect(await searchContacts(0, "", "")).toMatchObject({ ok: false, fieldErrors: { clientId: expect.any(String) } });
  expect(await searchContacts(7, "x".repeat(201), "")).toMatchObject({ ok: false, fieldErrors: { q: expect.any(String) } });
  expect(await searchContacts(7, "", "a,b")).toMatchObject({ ok: false, fieldErrors: { tag: "Tag not valid" } });
  expect(await searchContacts(7, "", "", { after: -1 })).toMatchObject({ ok: false, fieldErrors: { "cursor.after": expect.any(String) } });
  expect(await searchContacts(7, "", "", { after: 1, before: 2 } as never)).toMatchObject({ ok: false, fieldErrors: { cursor: expect.any(String) } });
  fake.user = null;
  expect(await searchContacts(7, "", "")).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

test("search maps database errors without leaking text", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.search_contacts", { code: "XX000", message: "secret" });
  expect(await searchContacts(7, "a", "")).toEqual({ ok: false, error: "Could not search the contacts. Please try again." });
  expect(log).toHaveBeenCalledTimes(1);
});

test("search logs only the error code, never the message that can echo the search text", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.search_contacts", { code: "2201X", message: 'could not search for "needle-text"' });
  await searchContacts(7, "needle-text", "");
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]![0]).toBe("could not search the contacts");
  expect(log.mock.calls[0]![1]).toEqual({ code: "2201X", message: undefined });
  expect(JSON.stringify(log.mock.calls)).not.toContain("needle-text");
});

// ---------------------------------------------------------------- Task QF-2: tags as keys (QA-1 C1) and duplicates (C2)

const PACK_TAGS = { tag_options: ["new_lead", "do_not_contact", "vip"] };

test("Add contact stores a tag typed as words as the client's key, and a new tag as a key", async () => {
  fake.ok("clients.select", PACK_TAGS);
  expect(await createContact({ client_id: 7, first_name: "Ann", tags: ["Do not contact", "New Lead", "Hot buyer", "VIP"] })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]);
  expect(fake.one("contacts.insert").payload).toMatchObject({ tags: ["do_not_contact", "new_lead", "hot_buyer", "vip"] });
});

test("Edit contact maps typed tags too, and keeps a tag the contact already has as it is", async () => {
  fake.ok("contacts.select", { tags: ["Started a booking"] });
  fake.ok("clients.select", PACK_TAGS);
  await updateContact({ client_id: 7, id: 5, tags: ["started a booking", "do not contact", "Gold member"] });
  expect(fake.one("contacts.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 5]]));
  expect(fake.one("contacts.update").payload).toEqual({ tags: ["Started a booking", "do_not_contact", "gold_member"] });
});

// QF-2 review I1: a word tag the client's contacts already carry (a GoHighLevel import's "Facebook Lead") is that tag, never a second key
test("Add contact stores a typed tag as the tag the client's contacts already use, before making a new key", async () => {
  fake.ok("clients.select", PACK_TAGS);
  fake.ok("rpc.client_tags_in_use", ["Facebook Lead", "do_not_contact"]);
  await createContact({ client_id: 7, first_name: "Ann", tags: ["facebook lead", "Do not contact"] });
  expect(fake.one("rpc.client_tags_in_use").payload).toEqual({ p_client_id: 7 });
  expect(fake.one("contacts.insert").payload).toMatchObject({ tags: ["Facebook Lead", "do_not_contact"] });
});

// QF-2 review I3: the contact's own stored tags come first, so an unrelated save sends every stored tag back verbatim: the row's tags do
// not change, and engine_contact_tags (when old.tags is distinct from new.tags) emits no tag_added or tag_removed
test("Edit contact keeps a stored word tag verbatim even when a tag option has its words", async () => {
  fake.ok("contacts.select", { tags: ["New Lead", "vip"], clients: PACK_TAGS }); // the options as before QF-2 review I3 read them too
  fake.ok("clients.select", PACK_TAGS);
  fake.ok("rpc.client_tags_in_use", ["New Lead", "vip"]);
  await updateContact({ client_id: 7, id: 5, first_name: "Ann", tags: ["New Lead", "vip"] });
  expect(fake.one("contacts.update").payload).toEqual({ first_name: "Ann", tags: ["New Lead", "vip"] });
  fake.reset();
  fake.ok("field_definitions.select", []);
  fake.ok("contacts.update", [{ id: 5 }]);
  fake.ok("contacts.select", { tags: ["New Lead"], clients: PACK_TAGS });
  fake.ok("clients.select", PACK_TAGS);
  await updateContact({ client_id: 7, id: 5, tags: ["New Lead", "new lead", "do not contact"] }); // newly typed words still map to the option
  expect(fake.one("contacts.update").payload).toEqual({ tags: ["New Lead", "do_not_contact"] });
});

test("clearing the tags reads nothing", async () => {
  await updateContact({ client_id: 7, id: 5, tags: [] });
  expect(fake.all("contacts.select")).toHaveLength(0);
  expect(fake.one("contacts.update").payload).toEqual({ tags: [] });
});

test("Add contact finds a contact of the client with the same email, by its key, and saves nothing", async () => {
  fake.okOnce("contacts.select", [{ id: 9, first_name: "Qaone", last_name: "Crmtester", email: "QA@example.com", phone: null }]);
  const result = await createContact({ client_id: 7, first_name: "Q", email: "Qa@Example.com", phone: "(212) 555-1234" });
  expect(result).toEqual({ ok: false, error: "Qaone Crmtester already has this email. Open their page, or add anyway.", duplicate: 9 });
  expect(fake.one("contacts.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "email_key", "qa@example.com"]]));
  expect(fake.all("contacts.insert")).toHaveLength(0);
});

test("with no email match, the phone is checked, in its stored form", async () => {
  fake.okOnce("contacts.select", []);
  fake.okOnce("contacts.select", [{ id: 11, first_name: null, last_name: null, email: null, phone: "+12125551234" }]);
  const result = await createContact({ client_id: 7, email: "new@example.com", phone: "(212) 555-1234" });
  expect(result).toEqual({ ok: false, error: "(212) 555-1234 already has this phone number. Open their page, or add anyway.", duplicate: 11 });
  expect(fake.all("contacts.select")[1]!.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "phone", "+12125551234"]]));
  expect(fake.all("contacts.insert")).toHaveLength(0);
});

test("add anyway saves as before, with no lookup; a contact with no email or phone needs none", async () => {
  fake.ok("contacts.select", [{ id: 9, first_name: "Ann", last_name: null, email: "ann@example.com", phone: null }]);
  expect(await createContact({ client_id: 7, email: "ann@example.com", anyway: true })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.all("contacts.select")).toHaveLength(0);
  expect(fake.one("contacts.insert").payload).toEqual({ client_id: 7, email: "ann@example.com", custom: {} });
  fake.reset();
  fake.ok("field_definitions.select", []);
  fake.ok("contacts.insert", [{ id: 6 }]);
  expect(await createContact({ client_id: 7, first_name: "Bo" })).toEqual({ ok: true, data: { id: 6 } });
  expect(fake.all("contacts.select")).toHaveLength(0);
});
