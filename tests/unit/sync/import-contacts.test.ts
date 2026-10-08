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

test("a mapped contact is updated: what GHL sends wins, what it does not send stays", async () => {
  await runToEnd("contacts_only");
  const ann = localContact("a@x.com");
  ann.custom = { ...(ann.custom as object), plan: "Basic", local_note: "keep" }; // edited here after the first import
  ann.last_name = "Smith";
  ann.tags = ["mine", "vip"];
  ghl.contacts[0]!.customFields = [{ id: "gf1", value: "Enterprise" }]; // only the plan is sent now
  ghl.contacts[0]!.lastName = "Lee-Jones";
  ghl.contacts[0]!.email = null;
  const { counts } = await runToEnd("contacts_only");

  expect(store.contacts).toHaveLength(3);
  expect(ann).toMatchObject({ last_name: "Lee-Jones", email: "a@x.com", tags: ["mine", "vip", "hot"] });
  expect(ann.custom).toEqual({ plan: "Enterprise", local_note: "keep", budget: 125050, interests: ["A", "B"] });
  expect(counts.contacts).toEqual(n({ updated: 3 }));
});

test("a mapped contact that was deleted here is imported again", async () => {
  await runToEnd("contacts_only");
  const oldId = localContact("b@x.com").id;
  store.contacts = store.contacts.filter((c) => c.id !== oldId);
  const { counts } = await runToEnd("contacts_only");

  expect(store.contacts).toHaveLength(3);
  expect(store.map.has(`contact:${oldId}`)).toBe(false);
  expect(store.map.get(`contact:${localContact("b@x.com").id}`)).toBe("gc2");
  expect(counts.contacts).toEqual(n({ created: 1, updated: 2 }));
});

test("two GHL contacts with one email become one local contact, mapped to the first; the second is merged and reported", async () => {
  ghl.contacts.push({ id: "gc4", firstName: "Annie", lastName: "Other", email: "A@x.com", tags: ["extra"] });
  const { counts } = await runToEnd("contacts_only");

  expect(store.contacts.filter((c) => c.email?.toLowerCase() === "a@x.com")).toHaveLength(1);
  expect(localContact("a@x.com")).toMatchObject({ first_name: "Ann", tags: ["vip", "hot", "extra"] });
  expect(store.map.get(`contact:${localContact("a@x.com").id}`)).toBe("gc1");
  expect(store.map.size).toBe(3 + 4); // 3 contacts, 4 fields
  expect(counts.contacts).toEqual(n({ created: 3, updated: 1 }));
  expect(messages()).toContain("contact gc4: Shares email or phone with another GHL contact; merged into contact #" + localContact("a@x.com").id);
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
