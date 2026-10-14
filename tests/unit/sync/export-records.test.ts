// What the export sends for each kind of record, and how it treats records that exist already, are shared, or are gone.
import { expect, test } from "vitest";
import { fieldId, ghl, ghlContactId, n, runToEnd, store, upsertFor, setupExportFixture } from "./export-fixture";
import { contact, note, opportunity, task } from "./fake-store";

setupExportFixture();

// ---------------------------------------------------------------- what is sent

test("custom fields are created with the right GoHighLevel type, options and model; company fields are skipped", async () => {
  await runToEnd();
  expect(ghl.argsOf("createCustomField").map((a) => a[0])).toEqual([
    { name: "Plan", dataType: "TEXT", model: "contact" },
    { name: "Budget", dataType: "MONETORY", model: "contact" },
    { name: "VIP", dataType: "SINGLE_OPTIONS", model: "contact", options: ["Yes", "No"] },
    { name: "Interests", dataType: "MULTIPLE_OPTIONS", model: "contact", options: ["A", "B"] },
    { name: "Customer since", dataType: "DATE", model: "contact" },
    { name: "Priority", dataType: "SINGLE_OPTIONS", model: "opportunity", options: ["High", "Low"] },
  ]);
  expect(store.map.has("field:7")).toBe(false);
});

test("a GoHighLevel field with the same name is mapped, not created", async () => {
  ghl.fields.push({ id: "gf", name: "plan", dataType: "TEXT", model: "contact" });
  const { counts } = await runToEnd();
  expect(store.map.get("field:1")).toBe("gf");
  expect(ghl.fields.filter((f) => f.name.toLowerCase() === "plan")).toHaveLength(1);
  expect(counts.fields).toEqual(n({ created: 5, mapped: 1, skipped: 1 }));
});

test("a contact goes with name, E.164 phone, source, company name and only the mapped custom fields", async () => {
  await runToEnd();
  expect(upsertFor("a@x.com")).toEqual({
    firstName: "Ann",
    lastName: "Lee",
    email: "a@x.com",
    phone: "+15551230001",
    source: "web",
    companyName: "Acme",
    customFields: [
      { id: fieldId("Plan"), fieldValue: "Pro" },
      { id: fieldId("Budget"), fieldValue: 1250.5 }, // 125050 cents
      { id: fieldId("VIP"), fieldValue: "Yes" },
      { id: fieldId("Interests"), fieldValue: ["A", "B"] },
      { id: fieldId("Customer since"), fieldValue: "2026-01-15" },
    ],
  });
  expect(upsertFor("b@x.com")).toEqual({ firstName: "Bob", email: "b@x.com" }); // no nulls, no empty custom fields
});

test("custom values of a field that is not mapped are not sent", async () => {
  await runToEnd("contacts_only", { phase: "contacts", afterId: null });
  expect(upsertFor("a@x.com")).not.toHaveProperty("customFields");
});

test("tags are added through the tags call, never in the upsert", async () => {
  await runToEnd();
  expect(upsertFor("a@x.com")).not.toHaveProperty("tags");
  expect(ghl.argsOf("addContactTags")).toEqual([[ghlContactId("a@x.com"), ["vip", "hot"]]]); // the others have no tags
  expect(ghl.contacts.get(ghlContactId("a@x.com"))!.tags).toEqual(["vip", "hot"]);
});

test("a contact with neither email nor phone is reported, not sent (GoHighLevel could not match it again and would duplicate it)", async () => {
  store.contacts.push(contact({ id: 13, first_name: "Nobody" }));
  const { counts } = await runToEnd("contacts_only");
  expect(store.errors).toEqual([{ type: "contact", recordId: "13", message: "GoHighLevel needs an email or a phone number to match the contact" }]);
  expect(ghl.contacts.size).toBe(3);
  expect(counts.contacts).toEqual(n({ created: 3, failed: 1 }));
});

// Ruling 38: two local contacts with the same email or phone are one contact to GHL's upsert, and would overwrite each other in it
// on every run. A contact that is not exported yet waits, with a message, until they are merged here.
test("two contacts with the same email wait for a merge; neither is sent", async () => {
  store.contacts.push(contact({ id: 13, first_name: "Ann again", email: "A@x.com" }));
  const { counts } = await runToEnd("contacts_only");

  expect(ghl.count("upsertContact")).toBe(2); // only b and c
  expect(ghl.contacts.size).toBe(2);
  expect(store.errors).toEqual([
    { type: "contact", recordId: "10", message: "Shares email or phone with contact #13; merge them in Trifecta first" },
    { type: "contact", recordId: "13", message: "Shares email or phone with contact #10; merge them in Trifecta first" },
  ]);
  expect(counts.contacts).toEqual(n({ created: 2, skipped: 2 }));
  expect([store.map.has("contact:10"), store.map.has("contact:13")]).toEqual([false, false]);
});

test("the same phone number counts as sharing too", async () => {
  store.contacts.push(contact({ id: 13, first_name: "Other", email: "other@x.com", phone: "+15551230001" })); // Ann's phone
  const { counts } = await runToEnd("contacts_only");
  expect(store.errors.map((e) => e.recordId)).toEqual(["10", "13"]);
  expect(ghl.contacts.size).toBe(2);
  expect(counts.contacts).toEqual(n({ created: 2, skipped: 2 }));
});

test("a contact added later with the same email never overwrites the one already in GoHighLevel", async () => {
  await runToEnd("contacts_only");
  const ann = ghlContactId("a@x.com");
  store.contacts.push(contact({ id: 13, first_name: "Imposter", email: "A@X.com", phone: "+15559990000" }));

  for (let run = 0; run < 3; run++) await runToEnd("contacts_only");

  expect(ghl.contacts.get(ann)).toMatchObject({ firstName: "Ann", lastName: "Lee", email: "a@x.com", phone: "+15551230001" });
  expect(ghl.contacts.size).toBe(3);
  expect(JSON.stringify([ghl.argsOf("upsertContact"), ghl.argsOf("updateContact")])).not.toContain("Imposter"); // never sent
  expect(store.map.has("contact:13")).toBe(false);
  expect(store.errors).toEqual(Array(3).fill({ type: "contact", recordId: "13", message: "Shares email or phone with contact #10; merge them in Trifecta first" }));
});

// Ruling 39: a contact that was exported is updated by its GHL id.
test("an exported contact is updated by its id: a changed email does not make a second GoHighLevel contact", async () => {
  await runToEnd("contacts_only");
  const ann = ghlContactId("a@x.com");
  store.contacts.find((c) => c.id === 10)!.email = "ann.new@x.com";

  const second = await runToEnd("contacts_only");

  expect(ghl.contacts.size).toBe(3);
  expect(store.map.get("contact:10")).toBe(ann); // the map did not move
  expect(ghl.contacts.get(ann)!.email).toBe("ann.new@x.com");
  expect(ghl.count("upsertContact")).toBe(3); // only the first run
  expect(second.counts.contacts).toEqual(n({ updated: 3 }));
  const [, sent] = ghl.argsOf("updateContact").find((args) => args[0] === ann)!;
  expect(sent).toMatchObject({ firstName: "Ann", email: "ann.new@x.com", phone: "+15551230001" });
  expect(sent).not.toHaveProperty("companyName"); // the update endpoint has no such property
  expect(sent).not.toHaveProperty("tags");
});

test("deals go with amount in dollars and a status from the stage kind", async () => {
  await runToEnd();
  expect(ghl.argsOf("createOpportunity").map((a) => a[0])).toEqual([
    {
      pipelineId: store.map.get("pipeline:20"),
      pipelineStageId: store.map.get("stage:30"),
      contactId: ghlContactId("a@x.com"),
      name: "Roof job",
      status: "open",
      monetaryValue: 1500.75,
      customFields: [{ id: fieldId("Priority"), fieldValue: "High" }], // "other" has no mapped field
    },
    {
      pipelineId: store.map.get("pipeline:20"),
      pipelineStageId: store.map.get("stage:31"),
      contactId: ghlContactId("c@x.com"),
      name: "Furnace",
      status: "won",
      monetaryValue: 250,
    },
  ]);
});

test("a mapped deal is updated with its new stage and status", async () => {
  await runToEnd();
  store.opportunities[1]!.stage_id = 32; // moved to Lost
  await runToEnd();
  expect(ghl.count("createOpportunity")).toBe(2);
  expect(ghl.argsOf("updateOpportunity").at(-1)).toEqual([
    store.map.get("opportunity:41"),
    { pipelineId: store.map.get("pipeline:20"), pipelineStageId: store.map.get("stage:32"), name: "Furnace", status: "lost", monetaryValue: 250 },
  ]);
});

test("a deal without a contact is logged and the rest export", async () => {
  store.opportunities.push(opportunity({ id: 42, pipeline_id: 20, stage_id: 30, name: "Orphan" }));
  const { counts } = await runToEnd();
  expect(store.errors).toEqual([{ type: "opportunity", recordId: "42", message: "GoHighLevel requires a contact" }]);
  expect(counts.opportunities).toEqual(n({ created: 2, failed: 1 }));
});

test("a deal whose contact failed to export is logged", async () => {
  ghl.failContact("a@x.com", 422);
  const { counts } = await runToEnd();
  expect(store.errors.map((e) => [e.type, e.recordId])).toEqual([["contact", "10"], ["opportunity", "40"], ["task", "50"], ["note", "60"]]);
  expect(counts.opportunities).toEqual(n({ created: 1, failed: 1 }));
});

test("a deal in a stage that is not in GoHighLevel is logged", async () => {
  ghl.pipelines.push({ id: "gp", name: "Sales", stages: [{ id: "gs1", name: "Lead" }, { id: "gs3", name: "Lost" }] });
  await runToEnd();
  expect(store.errors.map((e) => [e.type, e.recordId])).toEqual([["stage", "31"], ["opportunity", "41"]]);
  expect(ghl.count("createOpportunity")).toBe(1);
});

test("tasks and notes are created with their text and done state", async () => {
  await runToEnd();
  const a = ghlContactId("a@x.com");
  expect(ghl.argsOf("createTask")).toEqual([
    [a, { title: "Call Ann", dueDate: "2026-10-12T15:00:00+00:00", completed: false }],
    [ghlContactId("c@x.com"), { title: "Send quote", dueDate: "2026-10-13T09:00:00+00:00", completed: true }],
  ]);
  expect(ghl.argsOf("createNote")).toEqual([[a, "Asked about pricing"]]);
  await runToEnd();
  expect([ghl.count("createTask"), ghl.count("createNote")]).toEqual([2, 1]); // not created again
});

test("a task GoHighLevel cannot hold (no contact, no due date) and an empty note are not sent", async () => {
  store.tasks.push(task({ id: 52, title: "Floating" }), task({ id: 53, title: "Someday", contact_id: 10 }));
  store.notes.push(note({ id: 61, contact_id: 10, text: "  " }));
  const { counts } = await runToEnd();
  expect(store.errors).toEqual([
    { type: "task", recordId: "52", message: "GoHighLevel requires a contact" },
    { type: "task", recordId: "53", message: "GoHighLevel requires a due date" },
  ]);
  expect(counts.tasks).toEqual(n({ created: 2, failed: 2 }));
  expect(counts.notes).toEqual(n({ created: 1, skipped: 1 }));
});

test("deal custom values go out on create and on update, for mapped fields only", async () => {
  await runToEnd();
  store.opportunities[0]!.custom = { priority: "Low" };
  await runToEnd();
  expect(ghl.argsOf("createOpportunity")[0]![0]).toMatchObject({ customFields: [{ id: fieldId("Priority"), fieldValue: "High" }] });
  expect(ghl.argsOf("createOpportunity")[1]![0]).not.toHaveProperty("customFields"); // deal 41 has no values
  expect(ghl.opportunities.get(store.map.get("opportunity:40")!)).toMatchObject({ customFields: [{ id: fieldId("Priority"), fieldValue: "Low" }] });
});

test("a task and a note that were exported are updated, not created again", async () => {
  await runToEnd();
  Object.assign(store.tasks[0]!, { title: "Call Ann back", due_at: "2026-10-14T15:00:00+00:00", done_at: "2026-10-12T16:00:00+00:00" });
  store.notes[0]!.body = { text: "Asked about pricing and timing" };

  const second = await runToEnd();

  expect(second.counts.tasks).toEqual(n({ updated: 2 }));
  expect(second.counts.notes).toEqual(n({ updated: 1 }));
  expect([ghl.count("createTask"), ghl.count("createNote")]).toEqual([2, 1]);
  const taskId = store.map.get("task:50")!;
  expect(ghl.tasks.get(taskId)).toMatchObject({ title: "Call Ann back", dueDate: "2026-10-14T15:00:00+00:00", completed: true });
  expect(ghl.argsOf("updateTask")[0]).toEqual([ghlContactId("a@x.com"), taskId, { title: "Call Ann back", completed: true, dueDate: "2026-10-14T15:00:00+00:00" }]);
  expect(ghl.notes.get(store.map.get("note:60")!)!.body).toBe("Asked about pricing and timing");
});

// A record that GHL says is gone (404): its mapping is removed and it is reported; the next run makes it again.
test.each([
  ["opportunity", "opportunities", 40],
  ["task", "tasks", 50],
  ["note", "notes", 60],
] as const)("a %s that was deleted in GoHighLevel is forgotten, reported, and made again on the next run", async (type, phase, localId) => {
  await runToEnd();
  const key = `${type}:${localId}`;
  const gone = store.map.get(key)!;
  const inGhl = { opportunity: ghl.opportunities, task: ghl.tasks, note: ghl.notes }[type];
  const size = inGhl.size;
  inGhl.delete(gone);

  const second = await runToEnd();
  expect(ghl.count({ opportunity: "getOpportunity", task: "getTask", note: "getNote" }[type])).toBe(1); // the 404 was checked by reading the record
  expect(store.errors).toEqual([{ type, recordId: String(localId), message: "Deleted in GoHighLevel; it will be recreated on the next run" }]);
  expect(store.map.has(key)).toBe(false);
  expect(second.counts[phase]!.failed).toBe(1);

  store.errors.length = 0;
  await runToEnd();
  expect(store.map.get(key)).toBeDefined();
  expect(store.map.get(key)).not.toBe(gone);
  expect(inGhl.size).toBe(size);
  expect(store.errors).toEqual([]);
});

test("a contact that was deleted in GoHighLevel is forgotten, reported, and made again on the next run", async () => {
  await runToEnd("contacts_only");
  const gone = ghlContactId("a@x.com");
  ghl.contacts.delete(gone);

  const second = await runToEnd("contacts_only");
  expect(ghl.count("getContact")).toBe(1);
  expect(store.errors).toEqual([{ type: "contact", recordId: "10", message: "Deleted in GoHighLevel; it will be recreated on the next run" }]);
  expect(store.map.has("contact:10")).toBe(false);
  expect(second.counts.contacts).toEqual(n({ updated: 2, failed: 1 }));

  store.errors.length = 0;
  await runToEnd("contacts_only");
  expect(ghl.contacts.size).toBe(3);
  expect(store.map.get("contact:10")).toBe(ghlContactId("a@x.com"));
  expect(store.map.get("contact:10")).not.toBe(gone);
  expect(store.errors).toEqual([]);
});

// ---------------------------------------------------------------- the search for an existing deal pages through GHL's answer

test.each([
  ["a deal on the third page is found", 250, 1],
  ["a deal after the third page is not looked for (the stop), so the deal is made", 350, 0],
] as const)("%s", async (_name, position, mapped) => {
  const ann = ghl.seedContact({ email: "a@x.com" });
  for (let i = 0; i < position; i++) ghl.seedOpportunity({ name: `Other ${i}`, contactId: ann });
  ghl.seedOpportunity({ name: "Roof job", contactId: ann });

  const { counts } = await runToEnd();

  const searches = ghl.argsOf("searchOpportunities").map((a) => a[0] as { contactId: string; startAfterId: string | null });
  expect(searches.filter((s) => s.contactId === ann).map((s) => s.startAfterId)).toEqual([null, "100", "200"]); // three pages, no more
  expect(counts.opportunities).toEqual(n({ mapped, created: 2 - mapped }));
});

// Ruling 41: a 404 on an update is believed only when reading the record also says 404.
const STILL_THERE = "GoHighLevel answered 404 to an update but the record still exists; check the integration";

test.each([
  ["opportunity", "updateOpportunity", "getOpportunity", "opportunities", 2],
  ["task", "updateTask", "getTask", "tasks", 2],
  ["note", "updateNote", "getNote", "notes", 1],
] as const)("a 404 on the update of a %s that GoHighLevel still has keeps the mapping and reports it", async (type, update, read, phase, total) => {
  await runToEnd();
  const mappings = new Map(store.map);
  const inGhl = { opportunity: ghl.opportunities, task: ghl.tasks, note: ghl.notes }[type];
  ghl.answerWith(update, 404);

  const second = await runToEnd();
  expect(store.errors).toHaveLength(total);
  expect(store.errors.every((e) => e.type === type && e.message === STILL_THERE)).toBe(true);
  expect(second.counts[phase]).toEqual(n({ failed: total }));
  expect(ghl.count(read)).toBe(total); // each record was read once
  expect(store.map).toEqual(mappings); // nothing was forgotten

  ghl.clearFailures();
  store.errors.length = 0;
  const third = await runToEnd();
  expect(third.counts[phase]).toEqual(n({ updated: total }));
  expect(store.errors).toEqual([]);
  expect(inGhl.size).toBe(total); // and nothing was made twice
});

test("a 404 on the update of a contact that GoHighLevel still has keeps the mapping and reports it", async () => {
  await runToEnd("contacts_only");
  const mappings = new Map(store.map);
  ghl.answerWith("updateContact", 404);

  const second = await runToEnd("contacts_only");
  expect(store.errors.map((e) => [e.type, e.message])).toEqual(Array(3).fill(["contact", STILL_THERE]));
  expect(second.counts.contacts).toEqual(n({ failed: 3 }));
  expect(store.map).toEqual(mappings);
  expect(ghl.count("upsertContact")).toBe(3); // no second copy was made

  ghl.clearFailures();
  expect((await runToEnd("contacts_only")).counts.contacts).toEqual(n({ updated: 3 }));
});

test("when reading the record after a 404 fails some other way, the mapping stays and that error is the record's", async () => {
  await runToEnd("contacts_only");
  const mappings = new Map(store.map);
  ghl.answerWith("updateContact", 404);
  ghl.answerWith("getContact", 500);

  await runToEnd("contacts_only");
  expect(store.errors.map((e) => e.message)).toEqual(Array(3).fill("GoHighLevel request failed (HTTP 500): failed"));
  expect(store.map).toEqual(mappings);
});

test("an exported contact that lost its email and phone is still updated by its id", async () => {
  await runToEnd("contacts_only");
  Object.assign(store.contacts.find((c) => c.id === 11)!, { email: null, phone: null, first_name: "Bobby" });

  const second = await runToEnd("contacts_only");
  expect(store.errors).toEqual([]);
  expect(second.counts.contacts).toEqual(n({ updated: 3 }));
  expect(ghl.contacts.get(ghlContactId("b@x.com"))).toMatchObject({ firstName: "Bobby" });
});

// ---------------------------------------------------------------- ruling 37: no duplicate deal after an ambiguous failure

test("a deal that GoHighLevel made but did not confirm is found and mapped on the next run, not created again", async () => {
  ghl.failAfterCreating("createOpportunity");
  await runToEnd();
  expect(store.errors).toEqual([{ type: "opportunity", recordId: "40", message: expect.stringContaining("HTTP 503") }]);
  expect(store.map.has("opportunity:40")).toBe(false);
  expect(ghl.opportunities.size).toBe(2); // GHL has it

  const second = await runToEnd();
  expect(ghl.count("createOpportunity")).toBe(2); // 40 (failed) and 41; no third
  expect(ghl.opportunities.size).toBe(2);
  expect(store.map.has("opportunity:40")).toBe(true);
  expect(second.counts.opportunities).toEqual(n({ mapped: 1, updated: 1 }));
  expect(ghl.count("updateOpportunity")).toBe(2); // the deal found in GoHighLevel is brought up to date right after it is mapped, and deal 41
});

test("the same deal name on another contact does not match, and a GoHighLevel deal is never mapped to two local deals", async () => {
  const ann = ghl.seedContact({ email: "a@x.com" });
  const other = ghl.seedContact({ email: "other@x.com" });
  ghl.seedOpportunity({ name: "Roof job", contactId: other }); // same name, someone else's
  ghl.seedOpportunity({ name: "roof job", contactId: ann }); // the match for deal 40
  store.opportunities.push(opportunity({ id: 43, pipeline_id: 20, stage_id: 30, name: "Roof job", contact_id: 10 })); // same contact and name again

  const { counts } = await runToEnd();
  expect(counts.opportunities).toEqual(n({ mapped: 1, created: 2 })); // 40 mapped, 41 and 43 created
  expect(new Set([store.map.get("opportunity:40"), store.map.get("opportunity:43")]).size).toBe(2);
  expect(ghl.argsOf("searchOpportunities")[0]).toEqual([{ contactId: ann, limit: 100, startAfterId: null }]);
});

test("a deal of another contact is not taken, even when GoHighLevel ignores the contact filter", async () => {
  ghl.ignoreContactFilter = true;
  ghl.seedOpportunity({ name: "Roof job", contactId: ghl.seedContact({ email: "other@x.com" }) });
  const { counts } = await runToEnd();
  expect(counts.opportunities).toEqual(n({ created: 2 }));
});
