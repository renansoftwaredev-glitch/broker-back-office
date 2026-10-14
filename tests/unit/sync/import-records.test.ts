import { expect, test, vi } from "vitest";
import { SENSITIVE_REMOVED } from "@/lib/funding/sensitive";
import { RecordError } from "@/lib/sync/export-common";
import { contact } from "./fake-store";
import { ghl, localContact, n, runToEnd, setupImportFixture, store } from "./import-fixture";

setupImportFixture();

const messages = () => store.errors.map((e) => `${e.type} ${e.recordId}: ${e.message}`);
const stageNamed = (name: string) => store.stages.find((s) => s.name === name)!;

// ---------------------------------------------------------------- opportunities

test("a deal lands in the local pipeline and stage that its GoHighLevel ones were mapped to, with its contact, value in cents and status", async () => {
  await runToEnd();

  const roof = store.opportunities.find((o) => o.name === "Roof job")!;
  expect(roof).toMatchObject({
    pipeline_id: store.pipelines[0]!.id,
    stage_id: stageNamed("Lead").id,
    contact_id: localContact("a@x.com").id,
    value_cents: 150075, // 1500.75 dollars
    status: "open",
    closed_at: null,
  });
  const furnace = store.opportunities.find((o) => o.name === "Furnace")!;
  expect(furnace).toMatchObject({ stage_id: stageNamed("Closed Won").id, contact_id: localContact("b@x.com").id, value_cents: 25000, status: "won", closed_at: "2026-09-01T10:00:00.000Z" });
  expect(store.map.get(`opportunity:${roof.id}`)).toBe("go1");
});

test("a deal in a stage that was not imported is logged and skipped, and so is one whose contact was not imported", async () => {
  ghl.opportunities.push(
    { id: "go3", name: "Lost cause", contactId: "gc1", pipelineId: "gp1", pipelineStageId: "gs-unknown", monetaryValue: 10, status: "open" },
    { id: "go4", name: "Ghost", contactId: "gc-unknown", pipelineId: "gp1", pipelineStageId: "gs1", monetaryValue: 10, status: "open" },
    { id: "go5", name: "No contact", pipelineId: "gp1", pipelineStageId: "gs2", monetaryValue: null, status: "abandoned" },
  );
  const { counts } = await runToEnd();

  expect(counts.opportunities).toEqual(n({ created: 3, skipped: 2 }));
  expect(messages()).toContain("opportunity go3: The deal's pipeline stage has not been imported");
  expect(messages()).toContain("opportunity go4: The deal's contact has not been imported");
  expect(store.map.has("opportunity:3")).toBe(true); // go5
  expect(store.opportunities.find((o) => o.name === "No contact")).toMatchObject({ contact_id: null, value_cents: 0, status: "lost" }); // abandoned is lost here
});

test("a deal that is imported again later, once its stage exists, is picked up; one that was imported is left alone", async () => {
  ghl.opportunities.push({ id: "go3", name: "Later", contactId: "gc1", pipelineId: "gp1", pipelineStageId: "gs5", monetaryValue: 5, status: "open" });
  await runToEnd();
  expect(store.opportunities).toHaveLength(2);

  store.opportunities[0]!.name = "Roof job (edited here)";
  ghl.pipelines[0]!.stages.push({ id: "gs5", name: "Proposal", position: 4 });
  const second = await runToEnd();

  expect(second.counts.opportunities).toEqual(n({ created: 1, skipped: 2 }));
  expect(store.opportunities.map((o) => o.name)).toEqual(["Roof job (edited here)", "Furnace", "Later"]);
});

test("deals, tasks and notes of a GoHighLevel contact that was merged into another land on that contact", async () => {
  ghl.contacts.push({ id: "gc4", firstName: "Annie", email: "A@x.com" });
  ghl.opportunities.push({ id: "go3", name: "Alias deal", contactId: "gc4", pipelineId: "gp1", pipelineStageId: "gs2", monetaryValue: 1, status: "open" });
  ghl.tasks.push({ id: "gt4", contactId: "gc4", title: "From the alias", completed: false });
  ghl.notes.push({ id: "gn2", contactId: "gc4", body: "Alias note" });
  const { counts } = await runToEnd();

  const ann = localContact("a@x.com").id;
  expect(store.opportunities.find((o) => o.name === "Alias deal")!.contact_id).toBe(ann);
  expect(store.tasks.find((t) => t.title === "From the alias")!.contact_id).toBe(ann);
  expect(store.notes.find((x) => (x.body as { text: string }).text === "Alias note")!.contact_id).toBe(ann);
  expect(counts.opportunities).toEqual(n({ created: 3 }));
  expect(counts.tasks_notes).toEqual(n({ created: 6 }));
  expect(ghl.argsOf("listTasks").map((a) => a[0])).toEqual(["gc1", "gc4", "gc2", "gc3"]); // by local contact, the alias right after the contact it joined
  expect(messages().filter((m) => m.startsWith("opportunity"))).toEqual([]);
});

test("a negative or missing value is stored as zero", async () => {
  ghl.opportunities[0]!.monetaryValue = -5;
  ghl.opportunities[1]!.monetaryValue = undefined;
  await runToEnd();

  expect(store.opportunities.map((o) => o.value_cents)).toEqual([0, 0]);
});

// ---------------------------------------------------------------- tasks and notes

test("tasks and notes of each imported contact are inserted, in order of the local contact ids; a task without a due date has none", async () => {
  const { counts } = await runToEnd();

  expect(counts.tasks_notes).toEqual(n({ created: 4 }));
  const ann = localContact("a@x.com").id;
  expect(store.tasks.map((t) => [t.contact_id, t.title, t.due_at, t.done_at !== null])).toEqual([
    [ann, "Call Ann", "2026-10-12T15:00:00.000Z", false],
    [ann, "Send quote", null, true],
    [localContact("b@x.com").id, "Follow up", "2026-10-13T09:00:00.000Z", false],
  ]);
  expect(store.notes.map((x) => [x.contact_id, x.body, x.created_at])).toEqual([[ann, { text: "Asked about pricing" }, "2026-09-30T12:00:00.000Z"]]);
  expect(ghl.argsOf("listTasks")).toEqual([["gc1"], ["gc2"], ["gc3"]]);
  expect(ghl.argsOf("listNotes")).toEqual([["gc1"], ["gc2"], ["gc3"]]);
  expect(store.map.get(`task:${store.tasks[1]!.id}`)).toBe("gt2");
  expect(store.map.get(`note:${store.notes[0]!.id}`)).toBe("gn1");
});

test("only tasks and notes that are not mapped yet are inserted", async () => {
  await runToEnd();
  ghl.tasks.push({ id: "gt4", contactId: "gc3", title: "New one", completed: false });
  ghl.notes.push({ id: "gn2", contactId: "gc3", body: "Second" }, { id: "gn3", contactId: "gc3", body: "   " });
  const { counts } = await runToEnd();

  expect(counts.tasks_notes).toEqual(n({ created: 2, skipped: 5 })); // gn3 has no text: not imported, counted skipped
  expect([store.tasks.length, store.notes.length]).toEqual([4, 2]);
  expect(store.notes[1]).toMatchObject({ contact_id: store.contacts.find((c) => c.phone === "+13125550142")!.id, body: { text: "Second" } });
});

// Funding Task 2: the database refuses a Social Security or card number in a note or task title (CR020). The import takes the number
// out, keeps the rest, and logs that it did, without the number; the record is imported, not failed.
test("the GoHighLevel import removes an SSN from a note and logs it without the value", async () => {
  ghl.notes[0]!.body = "call 123-45-6789";
  const { counts } = await runToEnd();

  expect(store.notes[0]!.body).toEqual({ text: "call [removed]" });
  expect(store.errors).toContainEqual({ type: "note", recordId: "gn1", message: SENSITIVE_REMOVED });
  expect(JSON.stringify(store.errors)).not.toContain("6789");
  expect(counts.tasks_notes).toEqual(n({ created: 4 }));
});

test("a card number in a task title is removed the same way; a clean task logs nothing", async () => {
  ghl.tasks[0]!.title = "Charge 4111 1111 1111 1111 today";
  await runToEnd();

  expect(store.tasks.map((t) => t.title)).toEqual(["Charge [removed] today", "Send quote", "Follow up"]);
  expect(store.errors.filter((e) => e.message === SENSITIVE_REMOVED)).toEqual([{ type: "task", recordId: "gt1", message: SENSITIVE_REMOVED }]);
});

test("a note the database still refuses (CR020) fails its contact's record, and the phase goes on to the next contact", async () => {
  vi.spyOn(store, "insertNote").mockRejectedValue(new RecordError("Could not save a note (database error CR020)"));
  const { counts } = await runToEnd();

  expect(counts.tasks_notes).toEqual(n({ created: 1, failed: 1 })); // gc1 (its note) failed; gc2's task is created
  expect(messages()).toContain("contact gc1: Could not save a note (database error CR020)");
  expect(store.tasks.map((t) => t.title)).toContain("Follow up");
});

test("contacts that were not mapped from GoHighLevel are left out of the tasks and notes", async () => {
  await runToEnd("contacts_only");
  store.contacts.push(contact({ id: 99, email: "local-only@x.com" })); // made here, never in GoHighLevel
  await runToEnd();

  expect(ghl.argsOf("listTasks").map((a) => a[0])).toEqual(["gc1", "gc2", "gc3"]);
});

test("a contact that GoHighLevel no longer has is a failed record; the others go on", async () => {
  await runToEnd("contacts_only");
  ghl.contacts = ghl.contacts.filter((c) => c.id !== "gc2"); // deleted in GoHighLevel after it was imported
  const { counts } = await runToEnd();

  expect(counts.tasks_notes).toEqual(n({ created: 3, failed: 1 }));
  expect(messages()).toContain("contact gc2: GoHighLevel request failed (HTTP 404): contact not found");
});
