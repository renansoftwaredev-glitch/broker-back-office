import { expect, test } from "vitest";
import { consentsInForce } from "@/lib/consents";
import { contact, fieldDef } from "./fake-store";
import { ghl, localContact, n, runToEnd, setupImportFixture, store } from "./import-fixture";

setupImportFixture();

const messages = () => store.errors.map((e) => `${e.type} ${e.recordId}: ${e.message}`);

// ---------------------------------------------------------------- phones and values

test("a phone that is not valid is stored empty, logged for that contact, and the contact still imports", async () => {
  ghl.contacts.push({ id: "gc9", firstName: "Dee", email: "d@x.com", phone: "12345" });
  const { counts } = await runToEnd("contacts_only");

  expect(localContact("d@x.com").phone).toBeNull();
  expect(counts.contacts).toEqual(n({ created: 4 }));
  expect(messages()).toContain("contact gc9: Phone not valid, left empty");
  expect(localContact("a@x.com").phone).toBe("+12125551234"); // a valid one is stored as E.164
});

test("custom values are converted for their field type: money to cents, a date time to a day, one option for a multi-select", async () => {
  ghl.fields.push({ id: "gf6", name: "Customer since", dataType: "DATE", model: "contact" });
  ghl.contacts[1]!.customFields = [{ id: "gf2", value: "99.5" }, { id: "gf6", value: "2026-01-15T00:00:00.000Z" }, { id: "gf4", value: "A" }, { id: "gf1", value: 42 }];
  await runToEnd("contacts_only");

  expect(localContact("b@x.com").custom).toEqual({ budget: 9950, customer_since: "2026-01-15", interests: ["A"], plan: "42" });
  expect(messages()).toEqual(["contact gc1: Field seats: Enter a number"]);
});

test("a value that is not one of the options is dropped and logged, and so is a bad day", async () => {
  ghl.fields.push({ id: "gf6", name: "Customer since", dataType: "DATE", model: "contact" });
  ghl.contacts[1]!.customFields = [{ id: "gf4", value: ["A", "Z"] }, { id: "gf6", value: "last spring" }, { id: "gf1", value: "Basic" }];
  await runToEnd("contacts_only");

  expect(localContact("b@x.com").custom).toEqual({ plan: "Basic" });
  expect(messages()).toContain("contact gc2: Field interests: Must be one of: A, B");
  expect(messages()).toContain("contact gc2: Field customer_since: Use the format YYYY-MM-DD");
});

test("a contact with nothing to import is skipped and says so", async () => {
  ghl.contacts.push({ id: "gc9", companyName: "Acme Ltd" });
  const { counts } = await runToEnd("contacts_only");

  expect(counts.contacts).toEqual(n({ created: 3, skipped: 1 }));
  expect(messages()).toContain("contact gc9: Row skipped. It has no data");
});

// ---------------------------------------------------------------- length limits (ruling 49)

test("a contact over the length limits is imported cut down, with one warning per field and no contact data in it", async () => {
  const tags = Array.from({ length: 55 }, (_, i) => `automation-tag-${i}`);
  ghl.contacts.push({ id: "gc9", firstName: "Long" + "n".repeat(120), email: "long@x.com", source: "s".repeat(150), tags: [...tags, "t".repeat(80)] });
  const { counts } = await runToEnd("contacts_only");

  const imported = localContact("long@x.com");
  expect(imported.first_name).toHaveLength(100);
  expect(imported.source).toHaveLength(100);
  expect(imported.tags).toEqual(tags.slice(0, 50));
  expect(counts.contacts).toEqual(n({ created: 4 }));
  expect(messages().filter((m) => m.startsWith("contact gc9"))).toEqual([
    "contact gc9: first_name: cut to 100 characters",
    "contact gc9: source: cut to 100 characters",
    "contact gc9: tags: 1 tag over 50 characters left out",
    "contact gc9: tags: only the first 50 tags kept, 5 left out",
  ]);
});

// C576 fix round 1 (EN900 item 4): a text value past its field's 5000 is cut to it and noted, never dropped whole
test("a custom text value past 5000 characters is imported cut to 5000, with a note that names the field only", async () => {
  ghl.contacts[1]!.customFields = [{ id: "gf1", value: "p".repeat(6000) }];
  await runToEnd("contacts_only");

  expect(localContact("b@x.com").custom).toEqual({ plan: "p".repeat(5000) });
  expect(messages()).toContainEqual(expect.stringMatching(/^contact gc\d: custom\.plan: cut to 5000 characters$/));
  expect(messages().join("\n")).not.toContain("ppp");
});

// ---------------------------------------------------------------- the 50-tag cap (P5)

test("a mapped contact never goes over 50 tags: its own stay first, the new ones fill the room, the rest is reported without naming a tag", async () => {
  await runToEnd("contacts_only");
  const ann = localContact("a@x.com");
  ann.tags = Array.from({ length: 49 }, (_, i) => `own-${i}`);
  Object.assign(ghl.contacts[0]!, { tags: ["own-0", "fresh-1", "fresh-2", "fresh-3"] });
  const { counts } = await runToEnd("contacts_only");

  expect(ann.tags).toHaveLength(50);
  expect(ann.tags.slice(0, 49)).toEqual(Array.from({ length: 49 }, (_, i) => `own-${i}`));
  expect(ann.tags[49]).toBe("fresh-1");
  expect(counts.contacts).toEqual(n({ updated: 1, skipped: 2 }));
  expect(messages().filter((m) => m.includes("not added"))).toEqual(["contact gc1: tags: 2 tags not added, a contact keeps at most 50"]);

  // a contact that already has more than 50 (stored before the cap) keeps them all and takes none
  ann.tags = Array.from({ length: 52 }, (_, i) => `own-${i}`);
  Object.assign(ghl.contacts[0]!, { tags: ["fresh-1"] });
  await runToEnd("contacts_only");
  expect(ann.tags).toHaveLength(52);
  expect(messages().filter((m) => m.includes("not added")).at(-1)).toBe("contact gc1: tags: 1 tag not added, a contact keeps at most 50");
});

test("a GoHighLevel contact merged into an existing local contact by email cannot push it over 50 tags either (import_contacts)", async () => {
  store.contacts.push(contact({ id: 90, first_name: "Existing", email: "e@x.com", tags: Array.from({ length: 48 }, (_, i) => `own-${i}`) }));
  ghl.contacts.push({ id: "gc9", firstName: "Ex", email: "E@x.com", tags: ["a", "b", "c", "own-1"] });
  await runToEnd("contacts_only");

  expect(localContact("e@x.com").tags).toEqual([...Array.from({ length: 48 }, (_, i) => `own-${i}`), "a", "b"]);
  expect(messages().filter((m) => m.startsWith("contact gc9"))).toEqual(["contact gc9: tags: 1 tag not added, a contact keeps at most 50"]);
});

// ---------------------------------------------------------------- required fields (ruling 25)

test("a new contact missing a required field is not created; a contact that already exists still updates", async () => {
  store.fieldDefs.push(fieldDef({ id: 1, key: "service", label: "Service", type: "text", required: true }));
  store.contacts.push(contact({ id: 10, email: "b@x.com", custom: { service: "Roof" } }));
  const { counts } = await runToEnd("contacts_only");

  expect(store.contacts.map((c) => c.email ?? c.phone)).toEqual(["b@x.com"]); // Ann and Cy were not created
  expect(store.contacts[0]).toMatchObject({ first_name: "Bob", custom: { service: "Roof" } });
  expect(store.map.get("contact:10")).toBe("gc2");
  expect(counts.contacts).toEqual(n({ updated: 1, skipped: 2 }));
  expect(messages().filter((m) => m.includes("New contact not created"))).toEqual([
    "contact gc1: New contact not created: missing required field service",
    "contact gc3: New contact not created: missing required field service",
  ]);
  expect(store.consents).toEqual([]); // Ann's do-not-disturb has no contact to belong to
});

// ---------------------------------------------------------------- mapped contacts

test("a mapped contact keeps what it has and gains what it lacks, even when GoHighLevel says otherwise", async () => {
  await runToEnd("contacts_only");
  const ann = localContact("a@x.com");
  ann.custom = { ...(ann.custom as object), local_note: "keep", plan: null }; // the plan was emptied here
  ann.last_name = "Smith";
  Object.assign(ghl.contacts[0]!, { lastName: "Lee-Jones", email: null, tags: ["vip", "new"], customFields: [{ id: "gf1", value: "Enterprise" }, { id: "gf2", value: 1 }] });
  const { counts } = await runToEnd("contacts_only");

  expect(store.contacts).toHaveLength(3);
  expect(ann).toMatchObject({ last_name: "Smith", email: "a@x.com", tags: ["vip", "hot", "new"] });
  expect(ann.custom).toEqual({ plan: "Enterprise", local_note: "keep", budget: 125050, interests: ["A", "B"] }); // the empty plan is filled, the budget stays
  expect(counts.contacts).toEqual(n({ updated: 1, skipped: 2 }));
});

test("a mapped contact that was deleted here is imported again", async () => {
  await runToEnd("contacts_only");
  const oldId = localContact("b@x.com").id;
  store.contacts = store.contacts.filter((c) => c.id !== oldId);
  const { counts } = await runToEnd("contacts_only");

  expect(store.contacts).toHaveLength(3);
  expect(store.map.has(`contact:${oldId}`)).toBe(false);
  expect(store.map.get(`contact:${localContact("b@x.com").id}`)).toBe("gc2");
  expect(counts.contacts).toEqual(n({ created: 1, skipped: 2 }));
});

test("a second GoHighLevel contact with the same email is an alias of the first one's local contact; a third is reported and not mapped", async () => {
  ghl.contacts.push({ id: "gc4", firstName: "Annie", lastName: "Other", email: "A@x.com", tags: ["extra"] }, { id: "gc5", firstName: "A.", email: "a@X.com" });
  const { counts } = await runToEnd("contacts_only");

  const ann = localContact("a@x.com");
  expect(store.contacts.filter((c) => c.email?.toLowerCase() === "a@x.com")).toHaveLength(1);
  expect(ann).toMatchObject({ first_name: "Ann", tags: ["vip", "hot", "extra"] }); // merged, nothing overwritten
  expect(store.map.get(`contact:${ann.id}`)).toBe("gc1");
  expect(store.map.get(`contact_alias:${ann.id}`)).toBe("gc4");
  expect([...store.map.keys()].filter((k) => k.startsWith("contact")).length).toBe(3 + 1);
  expect(counts.contacts).toEqual(n({ created: 3, updated: 2 }));
  expect(messages().filter((m) => m.includes("matches"))).toEqual(["contact gc5: Another GoHighLevel contact also matches this contact; its deals, tasks and notes are not imported"]);

  // the next run finds the alias by its map row instead of importing it again
  const second = await runToEnd("contacts_only");
  expect(second.counts.contacts).toEqual(n({ skipped: 4, updated: 1 })); // gc5 is merged again, and reported again
  expect(store.map.get(`contact_alias:${ann.id}`)).toBe("gc4");
});

// ---------------------------------------------------------------- do not disturb

test("dndSettings revoke the channels that are active, one at a time; WhatsApp, GMB and FB have no local channel", async () => {
  ghl.contacts[1]!.dndSettings = { SMS: { status: "active" }, Email: { status: "inactive" } };
  ghl.contacts[2]!.dndSettings = { Call: { status: "active" }, WhatsApp: { status: "active" }, FB: { status: "active" } };
  await runToEnd("contacts_only");

  const of = (email: string) => store.consents.filter((c) => c.contact_id === localContact(email).id).map((c) => c.channel);
  expect(of("b@x.com")).toEqual(["sms"]);
  expect(store.consents.filter((c) => c.contact_id === store.contacts.find((x) => x.phone === "+13125550142")!.id).map((c) => c.channel)).toEqual(["voice"]);
  expect(of("a@x.com")).toEqual(["sms", "email", "voice"]);
  // Task 28b: the same channels turn the contact's Do not disturb switches on, as the import's
  const dnd = (id: number) => store.dnd.filter((d) => d.contactId === id).map((d) => d.channel);
  expect(dnd(localContact("b@x.com").id)).toEqual(["sms"]);
  expect(dnd(store.contacts.find((x) => x.phone === "+13125550142")!.id)).toEqual(["voice"]);
  expect(dnd(localContact("a@x.com").id)).toEqual(["sms", "email", "voice"]);
});

test("GoHighLevel's permanent do-not-disturb counts like active (engine Task 70, verify row 15)", async () => {
  ghl.contacts[1]!.dndSettings = { SMS: { status: "permanent" } };
  await runToEnd("contacts_only");
  expect(store.dnd.filter((d) => d.contactId === localContact("b@x.com").id).map((d) => d.channel)).toEqual(["sms"]);
});

test("a member's Do not disturb off is not undone by the next import while GoHighLevel's stays the same (Task 28b M4, Task 70 carry 3)", async () => {
  ghl.contacts[1]!.dndSettings = { SMS: { status: "active" } };
  await runToEnd("contacts_only");
  const id = localContact("b@x.com").id;
  expect(store.dnd.filter((d) => d.contactId === id)).toHaveLength(1);
  store.dnd = store.dnd.filter((d) => d.contactId !== id); // a member turns it off
  await runToEnd("contacts_only");
  expect(store.dnd.filter((d) => d.contactId === id)).toEqual([]); // GoHighLevel's value did not change: the member's off stays
});

test("a revoked consent that is already the newest for its channel is not added again; a granted one is revoked", async () => {
  store.contacts.push(contact({ id: 10, email: "a@x.com" }));
  const row = (channel: "sms" | "email" | "voice", status: "granted" | "revoked", id: number) =>
    ({ id, client_id: 1, contact_id: 10, channel, purpose: "marketing", status, source: "form", captured_at: "2026-01-01T00:00:00+00:00", evidence: null, created_at: "", updated_at: "" }) as const;
  store.consents.push(row("sms", "revoked", 1), row("email", "granted", 2));
  await runToEnd("contacts_only");

  expect(consentsInForce(store.consents.filter((c) => c.contact_id === 10)).map((c) => [c.channel, c.status])).toEqual([["sms", "revoked"], ["email", "revoked"], ["voice", "revoked"]]);
  expect(store.consents.filter((c) => c.contact_id === 10)).toHaveLength(4); // sms was not repeated; email and voice were added
  await runToEnd("contacts_only");
  expect(store.consents).toHaveLength(4); // a second import adds none
});
