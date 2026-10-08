import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { GhlClient } from "@/lib/ghl/client";
import { GhlAuthError, GhlRateLimitError } from "@/lib/ghl/types";
import type { SyncCursor } from "@/lib/sync/cursor";
import { runExportBatch } from "@/lib/sync/export";
import type { ExportGhl } from "@/lib/sync/export-common";
import { FakeGhl } from "./fake-ghl";
import { FakeStore, company, contact, fieldDef, note, opportunity, pipeline, stage, task } from "./fake-store";

let ghl: FakeGhl;
let store: FakeStore;
let clock: number;

// Three contacts (ids 10 to 12, stored out of order), one pipeline with three stages, two deals, two tasks, one note,
// and seven custom fields (five on contacts, one on deals, one on companies).
function seed() {
  store.fieldDefs.push(
    fieldDef({ id: 1, key: "plan", label: "Plan", type: "text" }),
    fieldDef({ id: 2, key: "budget", label: "Budget", type: "money" }),
    fieldDef({ id: 3, key: "vip", label: "VIP", type: "boolean" }),
    fieldDef({ id: 4, key: "interests", label: "Interests", type: "multi-select", options: ["A", "B"] }),
    fieldDef({ id: 5, key: "since", label: "Customer since", type: "date" }),
    fieldDef({ id: 6, key: "priority", label: "Priority", type: "dropdown", object: "opportunity", options: ["High", "Low"] }),
    fieldDef({ id: 7, key: "industry", label: "Industry", type: "text", object: "company" }),
  );
  store.companies.push(company({ id: 100, name: "Acme" }));
  store.contacts.push(
    contact({ id: 12, first_name: "Cy", email: "c@x.com" }),
    contact({
      id: 10,
      first_name: "Ann",
      last_name: "Lee",
      email: "a@x.com",
      phone: "+15551230001",
      source: "web",
      company_id: 100,
      tags: ["vip", "hot"],
      custom: { plan: "Pro", budget: 125050, vip: true, interests: ["A", "B"], since: "2026-01-15", unmapped: "x" },
    }),
    contact({ id: 11, first_name: "Bob", email: "b@x.com" }),
  );
  store.pipelines.push(pipeline({ id: 20, name: "Sales" }));
  store.stages.push(
    stage({ id: 30, pipeline_id: 20, name: "Lead", position: 0 }),
    stage({ id: 31, pipeline_id: 20, name: "Won", position: 1, kind: "won" }),
    stage({ id: 32, pipeline_id: 20, name: "Lost", position: 2, kind: "lost" }),
  );
  store.opportunities.push(
    opportunity({ id: 40, pipeline_id: 20, stage_id: 30, name: "Roof job", contact_id: 10, value_cents: 150075, status: "open" }),
    opportunity({ id: 41, pipeline_id: 20, stage_id: 31, name: "Furnace", contact_id: 12, value_cents: 25000, status: "won" }),
  );
  store.tasks.push(
    task({ id: 50, title: "Call Ann", contact_id: 10, due_at: "2026-10-12T15:00:00+00:00" }),
    task({ id: 51, title: "Send quote", contact_id: 12, due_at: "2026-10-13T09:00:00+00:00", done_at: "2026-10-13T10:00:00+00:00" }),
  );
  store.notes.push(note({ id: 60, contact_id: 10, text: "Asked about pricing" }));
}

beforeEach(() => {
  ghl = new FakeGhl();
  store = new FakeStore();
  clock = 0;
  // The deadline is measured by Date.now(); the clock moves one step per GHL call, so a test says "stop after N calls".
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  ghl.onCall = () => void (clock += 1);
  seed();
});
afterEach(() => vi.restoreAllMocks());

const ctx = () => ({ ghl, store });
const runToEnd = (mode: "contacts_only" | "full" = "full", cursor: SyncCursor | null = null, counts?: unknown) =>
  runExportBatch(ctx(), { mode, cursor, counts }, Infinity);

const zero = { created: 0, updated: 0, mapped: 0, skipped: 0, failed: 0 };
const n = (c: Partial<typeof zero>) => ({ ...zero, ...c });

const ghlContactId = (email: string) => [...ghl.contacts.values()].find((c) => c.email === email)!.id;
const fieldId = (name: string) => ghl.fields.find((f) => f.name === name)!.id;
const upsertFor = (email: string) => ghl.argsOf("upsertContact").map((a) => a[0] as { email?: string }).find((i) => i.email === email);

// ---------------------------------------------------------------- the brief's tests

test("running the same export twice creates no duplicates", async () => {
  const first = await runToEnd();
  const second = await runToEnd();

  expect(ghl.contacts.size).toBe(3);
  expect(ghl.calls.filter((c) => c === "createOpportunity")).toHaveLength(2);
  expect(ghl.fields).toHaveLength(6);
  expect(ghl.pipelines).toHaveLength(1);
  expect([ghl.tasks.size, ghl.notes.size]).toEqual([2, 1]);
  expect(store.errors).toEqual([]);

  expect(first).toMatchObject({ done: true, cursor: { phase: "done", afterId: null } });
  expect(first.counts).toEqual({
    fields: n({ created: 6, skipped: 1 }),
    pipelines: n({ created: 1 }),
    contacts: n({ created: 3 }),
    opportunities: n({ created: 2 }),
    tasks: n({ created: 2 }),
    notes: n({ created: 1 }),
  });
  // the second job updates what the first one made
  expect(second.counts).toEqual({
    fields: n({ skipped: 7 }),
    pipelines: n({ skipped: 1 }),
    contacts: n({ updated: 3 }),
    opportunities: n({ updated: 2 }),
    tasks: n({ skipped: 2 }),
    notes: n({ skipped: 1 }),
  });
});

test("existing GHL pipeline with same name is mapped, not created", async () => {
  ghl.pipelines.push({ id: "gp", name: "sales", stages: [{ id: "gs1", name: "lead" }, { id: "gs2", name: "Won" }, { id: "gs3", name: "Lost" }] });
  const { counts } = await runToEnd();

  expect(ghl.calls).not.toContain("createPipeline");
  expect(ghl.pipelines).toHaveLength(1);
  expect(counts.pipelines).toEqual(n({ mapped: 1 }));
  expect([store.map.get("pipeline:20"), store.map.get("stage:30"), store.map.get("stage:31"), store.map.get("stage:32")]).toEqual(["gp", "gs1", "gs2", "gs3"]);
  expect(ghl.argsOf("createOpportunity").map((a) => a[0])).toMatchObject([
    { pipelineId: "gp", pipelineStageId: "gs1" },
    { pipelineId: "gp", pipelineStageId: "gs2" },
  ]);
});

test("a stage the GHL pipeline does not have is reported; the pipeline is still mapped, never updated", async () => {
  ghl.pipelines.push({ id: "gp", name: "Sales", stages: [{ id: "gs1", name: "Lead" }, { id: "gs2", name: "Won" }] });
  await runToEnd();

  expect(store.map.get("pipeline:20")).toBe("gp");
  expect(store.map.has("stage:32")).toBe(false);
  expect(store.errors).toEqual([{ type: "stage", recordId: "32", message: expect.stringContaining("no stage with this name") }]);
  expect(ghl.pipelines[0]!.stages).toHaveLength(2);
});

test("a run that stops after making the pipeline but before mapping it finds the pipeline by name next time", async () => {
  const realSetMap = store.setMap.bind(store);
  store.setMap = async (type, localId, ghlId) => {
    if (type === "pipeline") throw new Error("stopped");
    return realSetMap(type, localId, ghlId);
  };
  await expect(runToEnd()).rejects.toThrow("stopped");
  expect(ghl.pipelines).toHaveLength(1);

  store.setMap = realSetMap;
  const { counts } = await runToEnd();
  expect(ghl.count("createPipeline")).toBe(1);
  expect(counts.pipelines).toEqual(n({ mapped: 1 }));
  expect([store.map.get("pipeline:20"), store.map.has("stage:30"), store.map.has("stage:31"), store.map.has("stage:32")]).toEqual([ghl.pipelines[0]!.id, true, true, true]);
});

test("never updates or deletes pipelines", async () => {
  await runToEnd();
  await runToEnd();
  expect(ghl.calls).not.toContain("updatePipeline");
  expect(ghl.calls).not.toContain("deletePipeline");
  expect(ghl.calls.filter((c) => c === "createPipeline")).toHaveLength(1);
});

test("contacts_only mode touches no pipelines or opportunities", async () => {
  const { counts, cursor } = await runToEnd("contacts_only");

  expect(ghl.calls.filter((c) => /ipeline|pportunit|Task|Note/.test(c))).toEqual([]);
  expect(ghl.argsOf("listCustomFields")).toEqual([["contact"]]);
  expect(ghl.contacts.size).toBe(3);
  expect(ghl.fields.map((f) => f.name)).toEqual(["Plan", "Budget", "VIP", "Interests", "Customer since"]);
  expect(counts).toEqual({ fields: n({ created: 5, skipped: 2 }), contacts: n({ created: 3 }) });
  expect(cursor).toEqual({ phase: "done", afterId: null });
});

test("one failing contact is logged and the rest export", async () => {
  ghl.failContact("b@x.com", 422);
  const { counts } = await runToEnd();

  expect(store.errors).toEqual([{ type: "contact", recordId: "11", message: "GHL request failed (HTTP 422): invalid contact" }]);
  expect(ghl.contacts.size).toBe(2);
  expect(counts.contacts).toEqual(n({ created: 2, failed: 1 }));
  expect(store.map.has("contact:11")).toBe(false);

  // a failed create is not retried inside the job; the next job tries it again
  ghl.clearFailures();
  await runToEnd();
  expect(ghl.contacts.size).toBe(3);
  expect(store.map.has("contact:11")).toBe(true);
});

test("the error text kept for a failed record is GHL's message and code, nothing else", async () => {
  ghl.failContact("b@x.com", 422, "Unprocessable Entity");
  await runToEnd("contacts_only");
  expect(store.errors).toEqual([{ type: "contact", recordId: "11", message: "GHL request failed (HTTP 422): invalid contact (Unprocessable Entity)" }]);
});

test("deadline stops mid-phase and the cursor resumes", async () => {
  store.fieldDefs = [];
  store.contacts = [1, 2, 3, 4, 5].map((i) => contact({ id: i * 10, first_name: `U${i}`, email: `u${i}@x.com` }));

  const first = await runExportBatch(ctx(), { mode: "contacts_only", cursor: null }, 3); // three upserts fit
  expect(first.done).toBe(false);
  expect(first.cursor).toEqual({ phase: "contacts", afterId: 30 }); // after the last finished contact, in the middle of one page
  expect(ghl.contacts.size).toBe(3);

  const second = await runExportBatch(ctx(), { mode: "contacts_only", cursor: first.cursor, counts: first.counts }, Infinity);
  expect(second.done).toBe(true);
  expect(ghl.contacts.size).toBe(5);
  expect(ghl.count("upsertContact")).toBe(5); // nothing was done twice
  expect(second.counts.contacts).toEqual(n({ created: 5 })); // counts carry over from the earlier batch
});

test("a deadline that has already passed does no work and keeps the cursor", async () => {
  const result = await runExportBatch(ctx(), { mode: "full", cursor: { phase: "contacts", afterId: 10 } }, 0);
  expect(result).toMatchObject({ done: false, cursor: { phase: "contacts", afterId: 10 } });
  expect(ghl.calls).toEqual([]);
});

test("revoked token mid-export propagates GhlAuthError and resume after new token adds no duplicates", async () => {
  // batch 1 ends at its deadline and its cursor is saved
  const first = await runExportBatch(ctx(), { mode: "full", cursor: null }, 13);
  expect(first.done).toBe(false);

  // batch 2 starts from that cursor; the token is revoked right after the first deal has been created
  let revoked = false;
  ghl.onCall = () => {
    clock += 1;
    if (ghl.count("createOpportunity") === 1 && !revoked) {
      revoked = true;
      ghl.revokeAfter(0); // the create in progress succeeds, the next call is answered 401
    }
  };
  await expect(runExportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity)).rejects.toBeInstanceOf(GhlAuthError);
  expect(ghl.count("createOpportunity")).toBe(1);
  expect(store.errors).toEqual([]); // the auth failure goes to the worker, it is not a record error

  // a new token: the next run starts from the cursor saved before the failure
  ghl.restoreToken();
  const done = await runExportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity);

  expect(done.done).toBe(true);
  expect(ghl.contacts.size).toBe(3);
  expect(ghl.count("createCustomField")).toBe(6);
  expect(ghl.count("createPipeline")).toBe(1);
  expect(ghl.count("createOpportunity")).toBe(2);
  expect(ghl.count("createTask")).toBe(2);
  expect(ghl.count("createNote")).toBe(1);
  expect([ghl.fields.length, ghl.pipelines.length, ghl.opportunities.size, ghl.tasks.size, ghl.notes.size]).toEqual([6, 1, 2, 2, 1]);
  expect(store.errors).toEqual([]);
});

// ---------------------------------------------------------------- what is sent

test("custom fields are created with the right GHL type, options and model; company fields are skipped", async () => {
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

test("a GHL field with the same name is mapped, not created", async () => {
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
      { id: fieldId("Plan"), field_value: "Pro" },
      { id: fieldId("Budget"), field_value: 1250.5 }, // 125050 cents
      { id: fieldId("VIP"), field_value: "Yes" },
      { id: fieldId("Interests"), field_value: ["A", "B"] },
      { id: fieldId("Customer since"), field_value: "2026-01-15" },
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

test("a contact with neither email nor phone is reported, not sent (GHL could not match it again and would duplicate it)", async () => {
  store.contacts.push(contact({ id: 13, first_name: "Nobody" }));
  const { counts } = await runToEnd("contacts_only");
  expect(store.errors).toEqual([{ type: "contact", recordId: "13", message: "GHL needs an email or a phone number to match the contact" }]);
  expect(ghl.contacts.size).toBe(3);
  expect(counts.contacts).toEqual(n({ created: 3, failed: 1 }));
});

test("two contacts that GHL treats as one are reported; the second is not mapped", async () => {
  store.contacts.push(contact({ id: 13, first_name: "Ann again", email: "A@x.com" }));
  const { counts } = await runToEnd("contacts_only");
  expect(store.errors).toEqual([{ type: "contact", recordId: "13", message: expect.stringContaining("already in GHL") }]);
  expect(store.map.has("contact:13")).toBe(false);
  expect(counts.contacts).toEqual(n({ created: 3, updated: 0, failed: 1 }));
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
  expect(store.errors).toEqual([{ type: "opportunity", recordId: "42", message: "GHL requires a contact" }]);
  expect(counts.opportunities).toEqual(n({ created: 2, failed: 1 }));
});

test("a deal whose contact failed to export is logged", async () => {
  ghl.failContact("a@x.com", 422);
  const { counts } = await runToEnd();
  expect(store.errors.map((e) => [e.type, e.recordId])).toEqual([["contact", "10"], ["opportunity", "40"], ["task", "50"], ["note", "60"]]);
  expect(counts.opportunities).toEqual(n({ created: 1, failed: 1 }));
});

test("a deal in a stage that is not in GHL is logged", async () => {
  ghl.pipelines.push({ id: "gp", name: "Sales", stages: [{ id: "gs1", name: "Lead" }, { id: "gs3", name: "Lost" }] });
  await runToEnd();
  expect(store.errors.map((e) => [e.type, e.recordId])).toEqual([["stage", "31"], ["opportunity", "41"]]);
  expect(ghl.count("createOpportunity")).toBe(1);
});

test("tasks and notes are created once, with their text and done state", async () => {
  await runToEnd();
  const a = ghlContactId("a@x.com");
  expect(ghl.argsOf("createTask")).toEqual([
    [a, { title: "Call Ann", dueDate: "2026-10-12T15:00:00+00:00", completed: false }],
    [ghlContactId("c@x.com"), { title: "Send quote", dueDate: "2026-10-13T09:00:00+00:00", completed: true }],
  ]);
  expect(ghl.argsOf("createNote")).toEqual([[a, "Asked about pricing"]]);
  await runToEnd();
  expect([ghl.count("createTask"), ghl.count("createNote")]).toEqual([2, 1]);
});

test("a task GHL cannot hold (no contact, no due date) and an empty note are not sent", async () => {
  store.tasks.push(task({ id: 52, title: "Floating" }), task({ id: 53, title: "Someday", contact_id: 10 }));
  store.notes.push(note({ id: 61, contact_id: 10, text: "  " }));
  const { counts } = await runToEnd();
  expect(store.errors).toEqual([
    { type: "task", recordId: "52", message: "GHL requires a contact" },
    { type: "task", recordId: "53", message: "GHL requires a due date" },
  ]);
  expect(counts.tasks).toEqual(n({ created: 2, failed: 2 }));
  expect(counts.notes).toEqual(n({ created: 1, skipped: 1 }));
});

// ---------------------------------------------------------------- ruling 37: no duplicate deal after an ambiguous failure

test("a deal that GHL made but did not confirm is found and mapped on the next run, not created again", async () => {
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
});

test("the same deal name on another contact does not match, and a GHL deal is never mapped to two local deals", async () => {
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

test("a deal of another contact is not taken, even when GHL ignores the contact filter", async () => {
  ghl.ignoreContactFilter = true;
  ghl.seedOpportunity({ name: "Roof job", contactId: ghl.seedContact({ email: "other@x.com" }) });
  const { counts } = await runToEnd();
  expect(counts.opportunities).toEqual(n({ created: 2 }));
});

test("the real GHL client fits the export (a compile-time check)", () => {
  const real: ExportGhl = {} as GhlClient;
  expect(real).toBeDefined();
});

// ---------------------------------------------------------------- errors and input

test("a rate limit propagates to the worker and is not logged as a record error", async () => {
  ghl.rateLimitAfter(3);
  await expect(runToEnd()).rejects.toBeInstanceOf(GhlRateLimitError);
  expect(store.errors).toEqual([]);
});

test("an error that is not from GHL (a database failure) is not swallowed", async () => {
  store.setMap = async () => {
    throw new Error("database is down");
  };
  await expect(runToEnd()).rejects.toThrow("database is down");
});

test("a finished cursor does nothing; an unknown phase is refused", async () => {
  const done = await runToEnd("full", { phase: "done", afterId: null });
  expect(done).toMatchObject({ done: true, cursor: { phase: "done", afterId: null } });
  expect(ghl.calls).toEqual([]);

  await expect(runToEnd("contacts_only", { phase: "opportunities", afterId: null })).rejects.toThrow(/phase/);
  await expect(runToEnd("full", { phase: "contacts", afterId: "abc" })).rejects.toThrow(/cursor/);
});
