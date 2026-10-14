import { expect, test, vi } from "vitest";
import type { GhlClient } from "@/lib/ghl/client";
import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import type { SyncCursor } from "@/lib/sync/cursor";
import { interruptedProgress, runExportBatch } from "@/lib/sync/export";
import type { ExportGhl } from "@/lib/sync/export-common";
import { ctx, fieldId, ghl, n, runToEnd, store, tick, setupExportFixture } from "./export-fixture";
import { contact, fieldDef, opportunity, stage } from "./fake-store";

setupExportFixture();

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
  expect([ghl.count("upsertContact"), ghl.count("updateContact")]).toEqual([3, 3]); // the second job updates by id, it does not match again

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
    tasks: n({ updated: 2 }),
    notes: n({ updated: 1 }),
  });
});

test("existing GoHighLevel pipeline with same name is mapped, not created", async () => {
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

test("a stage the GoHighLevel pipeline does not have is reported; the pipeline is still mapped, never updated", async () => {
  ghl.pipelines.push({ id: "gp", name: "Sales", stages: [{ id: "gs1", name: "Lead" }, { id: "gs2", name: "Won" }] });
  const { counts } = await runToEnd();

  expect(counts.pipelines).toEqual(n({ mapped: 1, failed: 1 })); // the stage that GHL lacks counts as a failed record
  expect(store.map.get("pipeline:20")).toBe("gp");
  expect(store.map.has("stage:32")).toBe(false);
  expect(store.errors).toEqual([{ type: "stage", recordId: "32", message: expect.stringContaining("no stage with this name") }]);
  expect(ghl.pipelines[0]!.stages).toHaveLength(2);
});

test("a stage added after the pipeline was exported is mapped by name once GoHighLevel has it, without updating the pipeline", async () => {
  await runToEnd();
  store.stages.push(stage({ id: 33, pipeline_id: 20, name: "Review", position: 3 }));

  // GHL has no such stage yet: reported on this run and on every run after it
  const second = await runToEnd();
  expect(second.counts.pipelines).toEqual(n({ skipped: 1, failed: 1 }));
  expect(store.errors).toEqual([{ type: "stage", recordId: "33", message: "The GoHighLevel pipeline has no stage with this name" }]);

  // the agency adds the stage in GHL (not through the export): the next run maps it
  ghl.pipelines[0]!.stages.push({ id: "gs-review", name: "review" });
  store.errors.length = 0;
  const third = await runToEnd();
  expect(store.map.get("stage:33")).toBe("gs-review");
  expect(third.counts.pipelines).toEqual(n({ skipped: 1 }));
  expect(store.errors).toEqual([]);

  // a deal in the new stage now goes out, and a pipeline with every stage mapped costs no call to GHL
  store.opportunities.push(opportunity({ id: 44, pipeline_id: 20, stage_id: 33, name: "Late", contact_id: 11 }));
  const listed = ghl.count("listPipelines");
  await runToEnd();
  expect(ghl.argsOf("createOpportunity").at(-1)![0]).toMatchObject({ name: "Late", pipelineStageId: "gs-review" });
  expect(ghl.count("listPipelines")).toBe(listed);
  expect([ghl.count("createPipeline"), ghl.count("updatePipeline")]).toEqual([1, 0]);
});

test("stages of a matched pipeline are mapped by name; stages with one name take different GoHighLevel stages", async () => {
  ghl.pipelines.push({
    id: "gp",
    name: "Sales",
    stages: [{ id: "gs1", name: "Lead" }, { id: "gs2", name: "Won" }, { id: "gs3", name: "Lost" }, { id: "gs4", name: "Done" }, { id: "gs5", name: "done" }],
  });
  store.stages.push(
    stage({ id: 33, pipeline_id: 20, name: "Done", position: 3 }),
    stage({ id: 34, pipeline_id: 20, name: "done", position: 4 }),
    stage({ id: 35, pipeline_id: 20, name: "DONE", position: 5 }), // a third one: GoHighLevel has only two
  );

  const { counts } = await runToEnd();

  expect([33, 34].map((id) => store.map.get(`stage:${id}`))).toEqual(["gs4", "gs5"]); // each one its own GoHighLevel stage
  expect(store.map.has("stage:35")).toBe(false);
  expect(store.errors).toEqual([{ type: "stage", recordId: "35", message: "The GoHighLevel stages with this name are already used by other stages" }]);
  expect(counts.pipelines).toEqual(n({ mapped: 1, failed: 1 }));
});

test("stages of a pipeline made by the export are mapped by position, even with repeated names and an answer in another order", async () => {
  store.stages.push(stage({ id: 33, pipeline_id: 20, name: "lead", position: 3 })); // the name of stage 30, ignoring case
  ghl.reverseNewStages = true;
  await runToEnd();

  const inGhl = ghl.pipelines[0]!.stages; // Lead, Won, Lost, lead: the order they were sent in
  expect(inGhl.map((s) => s.name)).toEqual(["Lead", "Won", "Lost", "lead"]);
  expect([30, 31, 32, 33].map((id) => store.map.get(`stage:${id}`))).toEqual(inGhl.map((s) => s.id));
});

test("a pipeline that was deleted in GoHighLevel is forgotten, reported, and made again on the next run", async () => {
  await runToEnd();
  store.stages.push(stage({ id: 33, pipeline_id: 20, name: "Review", position: 3 })); // makes the export look at GoHighLevel's pipelines again
  ghl.pipelines.length = 0;

  const second = await runToEnd();
  expect(store.errors[0]).toEqual({ type: "pipeline", recordId: "20", message: "Deleted in GoHighLevel; it will be recreated on the next run" });
  expect(store.map.has("pipeline:20")).toBe(false);
  expect(second.counts.pipelines).toEqual(n({ failed: 1 }));

  store.errors.length = 0;
  await runToEnd();
  const made = ghl.pipelines[0]!;
  expect(ghl.pipelines).toHaveLength(1);
  expect(store.map.get("pipeline:20")).toBe(made.id);
  expect([30, 31, 32, 33].map((id) => store.map.get(`stage:${id}`))).toEqual(made.stages.map((s) => s.id));
  expect(store.errors).toEqual([]);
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

  expect(store.errors).toEqual([{ type: "contact", recordId: "11", message: "GoHighLevel request failed (HTTP 422): invalid contact" }]);
  expect(ghl.contacts.size).toBe(2);
  expect(counts.contacts).toEqual(n({ created: 2, failed: 1 }));
  expect(store.map.has("contact:11")).toBe(false);

  // a failed create is not retried inside the job; the next job tries it again
  ghl.clearFailures();
  await runToEnd();
  expect(ghl.contacts.size).toBe(3);
  expect(store.map.has("contact:11")).toBe(true);
});

test("the error text kept for a failed record is GoHighLevel's message and code, nothing else", async () => {
  ghl.failContact("b@x.com", 422, "Unprocessable Entity");
  await runToEnd("contacts_only");
  expect(store.errors).toEqual([{ type: "contact", recordId: "11", message: "GoHighLevel request failed (HTTP 422): invalid contact (Unprocessable Entity)" }]);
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

// Ruling 46 / review minor m1 / ruling 51: the GHL client cuts a call off once the batch's deadline has passed (status 0, "not sent" or "could not
// reach"). If the call is repeatable (never sent, or it gives the same result when repeated) that is not the record's fault: it is not counted
// failed, the cursor does not move past it, and the next batch does it again; the third batch in a row at the same place fails the record.
const NOT_SENT = () => new GhlRequestError(0, "not sent: the run's time is up", undefined, true); // what the client throws after its deadline
const LOST_REPEATABLE = () => new GhlRequestError(0, "could not reach GoHighLevel", undefined, true); // a read or an upsert that was sent and then lost
const LOST_CREATE = () => new GhlRequestError(0, "could not reach GoHighLevel"); // a create that was sent and then lost

// Runs on until the batch's deadline (the fake clock), as a call that never answers does.
const hangUntil = (deadline: () => number) => {
  while (Date.now() < deadline()) tick();
};

test("a call the deadline cuts off is not a failed record: the batch stops before it and the next one repeats it", async () => {
  store.fieldDefs = [];
  store.contacts = [1, 2, 3, 4, 5].map((i) => contact({ id: i * 10, first_name: `U${i}`, email: `u${i}@x.com` }));
  const DEADLINE = 3;
  ghl.onCall = () => {
    tick();
    if (Date.now() >= DEADLINE) throw NOT_SENT();
  };

  const first = await runExportBatch(ctx(), { mode: "contacts_only", cursor: null }, DEADLINE); // the third upsert is the one that is cut off
  expect(first.done).toBe(false);
  expect(first.cursor).toEqual({ phase: "contacts", afterId: 20, stalls: 1 }); // after the second contact, not the third; one cut-off here so far
  expect(first.counts.contacts).toEqual(n({ created: 2 })); // and the third is not counted failed
  expect(store.errors).toEqual([]);
  expect(ghl.contacts.size).toBe(2);

  ghl.onCall = tick; // a new batch has a new deadline
  const second = await runExportBatch(ctx(), { mode: "contacts_only", cursor: first.cursor, counts: first.counts }, Infinity);
  expect(second.done).toBe(true);
  expect(second.counts.contacts).toEqual(n({ created: 5 }));
  expect(store.errors).toEqual([]);
  expect(ghl.contacts.size).toBe(5);
  expect(ghl.argsOf("upsertContact").map((a) => (a[0] as { email: string }).email)).toEqual(["u1@x.com", "u2@x.com", "u3@x.com", "u3@x.com", "u4@x.com", "u5@x.com"]);
});

test("a call that fails with status 0 before the deadline is still that record's failure", async () => {
  ghl.failContact("b@x.com", 0);
  const { counts } = await runToEnd("contacts_only"); // the deadline is Infinity: nothing is ever cut off

  expect(counts.contacts).toEqual(n({ created: 2, failed: 1 }));
  expect(store.errors).toEqual([{ type: "contact", recordId: "11", message: "GoHighLevel request failed (no response): invalid contact" }]);
});

// Ruling 51: a record whose call never answers must not hold the job for ever. The cut-offs at one place are counted in the cursor.
function hangingContacts() {
  store.fieldDefs = [];
  store.contacts = [1, 2, 3, 4, 5].map((i) => contact({ id: i * 10, first_name: `U${i}`, email: `u${i}@x.com` }));
  const state = { deadline: 0, hang: "u3@x.com" };
  const upsert = ghl.upsertContact.bind(ghl);
  ghl.upsertContact = async (input) => {
    if (input.email !== state.hang) return upsert(input);
    hangUntil(() => state.deadline);
    throw LOST_REPEATABLE();
  };
  // A batch with its own deadline, 50 steps of the clock away.
  const batch = (previous?: { cursor: SyncCursor; counts: unknown }) => {
    state.deadline = Date.now() + 50;
    return runExportBatch(ctx(), { mode: "contacts_only", cursor: previous?.cursor ?? null, counts: previous?.counts }, state.deadline);
  };
  return { state, batch };
}

test("a record whose call always hangs: the third batch in a row fails it, with a message that holds no contact data, and the export goes on", async () => {
  const { batch } = hangingContacts();

  const one = await batch();
  expect(one.cursor).toEqual({ phase: "contacts", afterId: 20, stalls: 1 });
  const two = await batch(one);
  expect(two.cursor).toEqual({ phase: "contacts", afterId: 20, stalls: 2 });
  expect(store.errors).toEqual([]); // two cut-offs are still not a failure
  expect(two.counts.contacts).toEqual(n({ created: 2 }));

  const three = await batch(two);
  expect(three.done).toBe(false);
  expect(three.cursor).toEqual({ phase: "contacts", afterId: 30 }); // past the record, and the counter is gone
  expect(three.counts.contacts).toEqual(n({ created: 2, failed: 1 }));
  expect(store.errors).toEqual([{ type: "contact", recordId: "30", message: "GoHighLevel did not answer in time" }]);

  const four = await runExportBatch(ctx(), { mode: "contacts_only", cursor: three.cursor, counts: three.counts }, Infinity);
  expect(four.done).toBe(true); // the job went on
  expect(four.counts.contacts).toEqual(n({ created: 4, failed: 1 }));
  expect(ghl.contacts.size).toBe(4);
});

test("the cut-off count starts again when the cursor moves", async () => {
  const { state, batch } = hangingContacts();
  const one = await batch();
  expect(one.cursor).toEqual({ phase: "contacts", afterId: 20, stalls: 1 });

  state.hang = "u4@x.com"; // the third contact answers now, the fourth does not
  const two = await batch(one);
  expect(two.cursor).toEqual({ phase: "contacts", afterId: 30, stalls: 1 }); // a different place: one cut-off, not two
  expect(two.counts.contacts).toEqual(n({ created: 3 }));
  expect(store.errors).toEqual([]);
});

test("a create that was sent and then lost is that record's failure at once: it is not repeated, because GoHighLevel may have made it", async () => {
  let deadline = 0;
  let creates = 0;
  ghl.createCustomField = async () => {
    creates++;
    hangUntil(() => deadline);
    throw LOST_CREATE();
  };
  deadline = Date.now() + 50;
  const result = await runExportBatch(ctx(), { mode: "contacts_only", cursor: null }, deadline);

  expect(result.cursor).toEqual({ phase: "fields", afterId: 1 }); // past the field, no stalls
  expect(result.counts.fields).toEqual(n({ failed: 1 }));
  expect(store.errors).toEqual([{ type: "field", recordId: "1", message: "GoHighLevel request failed (no response): could not reach GoHighLevel" }]);
  expect(creates).toBe(1);
});

test("a create that was never sent is repeated by the next batch", async () => {
  let deadline = 0;
  ghl.createCustomField = async () => {
    hangUntil(() => deadline);
    throw NOT_SENT();
  };
  deadline = Date.now() + 50;
  const result = await runExportBatch(ctx(), { mode: "contacts_only", cursor: null }, deadline);

  expect(result.cursor).toEqual({ phase: "fields", afterId: null, stalls: 1 }); // before the field
  expect(result.counts.fields).toEqual(n());
  expect(store.errors).toEqual([]);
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
    tick();
    if (ghl.count("createOpportunity") === 1 && !revoked) {
      revoked = true;
      ghl.revokeAfter(0); // the create in progress succeeds, the next call is answered 401
    }
  };
  const failure = await runExportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(GhlAuthError);
  expect(interruptedProgress(failure)).toMatchObject({ cursor: { phase: "opportunities" }, counts: { contacts: n({ created: 3 }) } }); // the worker can save this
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

// ---------------------------------------------------------------- more than one page

test("more than 100 rows: every table is walked to the end, in more than one batch", async () => {
  store.fieldDefs = Array.from({ length: 105 }, (_, i) => fieldDef({ id: i + 1, key: `k${i + 1}`, label: `Field ${i + 1}`, type: "text" }));
  store.contacts = Array.from({ length: 230 }, (_, i) =>
    contact({ id: i + 1, first_name: `U${i + 1}`, email: `u${i + 1}@x.com`, custom: i === 229 ? { k105: "last" } : {} }),
  );

  // the first batch ends on the second page of contacts
  const first = await runExportBatch(ctx(), { mode: "full", cursor: null }, 106 + 2 + 150); // 105 fields and the list of them, the pipeline, 150 contacts
  expect(first.done).toBe(false);
  expect(first.cursor.phase).toBe("contacts");
  expect(first.cursor.afterId).toBe(ghl.contacts.size);
  expect(ghl.contacts.size).toBeGreaterThan(100);

  const second = await runExportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity);
  expect(second.done).toBe(true);
  expect(ghl.fields).toHaveLength(105);
  expect(ghl.contacts.size).toBe(230);
  expect(ghl.count("upsertContact")).toBe(230); // none twice
  expect(second.counts.fields).toEqual(n({ created: 105 }));
  expect(second.counts.contacts).toEqual(n({ created: 230 }));
  // field 105 is on the second page of field definitions: its value is only sent if every page of them was read
  const last = ghl.argsOf("upsertContact").map((a) => a[0] as { email?: string; customFields?: unknown }).find((c) => c.email === "u230@x.com")!;
  expect(last.customFields).toEqual([{ id: fieldId("Field 105"), fieldValue: "last" }]);
  expect(store.errors).toEqual([]);
});

test("contact_alias rows (made by the import) are never read, written or cleared by the export", async () => {
  store.map.set("contact_alias:10", "ghl-alias-1");
  store.map.set("contact_alias:11", "ghl-alias-2");
  const reads = [vi.spyOn(store, "getGhlId"), vi.spyOn(store, "getLocalId"), vi.spyOn(store, "setMap"), vi.spyOn(store, "clearMap")];
  const { counts } = await runToEnd();

  expect(reads.flatMap((spy) => spy.mock.calls.map((call) => call[0]))).not.toContain("contact_alias");
  expect(counts.contacts).toEqual(n({ created: 3 })); // an alias row does not make a contact look exported
  expect([store.map.get("contact_alias:10"), store.map.get("contact_alias:11")]).toEqual(["ghl-alias-1", "ghl-alias-2"]);
});

test("the real GoHighLevel client fits the export (a compile-time check)", () => {
  const real: ExportGhl = {} as GhlClient;
  expect(real).toBeDefined();
});

// ---------------------------------------------------------------- errors and input

test("a rate limit propagates to the worker and is not logged as a record error", async () => {
  ghl.rateLimitAfter(3);
  await expect(runToEnd()).rejects.toBeInstanceOf(GhlRateLimitError);
  expect(store.errors).toEqual([]);
});

test("an error that is not from GoHighLevel (a database failure) is not swallowed", async () => {
  store.setMap = async () => {
    throw new Error("database is down");
  };
  const error = await runToEnd().catch((e: unknown) => e);
  expect(error).toMatchObject({ message: "database is down" });
  expect(interruptedProgress(error)).toBeUndefined(); // only GHL's auth and rate-limit errors carry progress
});

test("a rate limit mid-batch hands the worker the progress, and continuing from it repeats nothing", async () => {
  ghl.rateLimitAfter(15); // fails on the create of the first deal, after the fields, the pipeline and the contacts
  const error = await runToEnd().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlRateLimitError);
  const progress = interruptedProgress(error)!;
  expect(progress.cursor).toEqual({ phase: "opportunities", afterId: null }); // after the last finished record, not after the one that failed
  expect(progress.counts).toEqual({ fields: n({ created: 6, skipped: 1 }), pipelines: n({ created: 1 }), contacts: n({ created: 3 }), opportunities: n() });

  ghl.clearFailures();
  const done = await runExportBatch(ctx(), { mode: "full", cursor: progress.cursor, counts: progress.counts }, Infinity);
  expect(done.done).toBe(true);
  expect(done.counts).toEqual({
    fields: n({ created: 6, skipped: 1 }),
    pipelines: n({ created: 1 }),
    contacts: n({ created: 3 }),
    opportunities: n({ created: 2 }),
    tasks: n({ created: 2 }),
    notes: n({ created: 1 }),
  });
  expect([ghl.fields.length, ghl.pipelines.length, ghl.contacts.size, ghl.opportunities.size]).toEqual([6, 1, 3, 2]);
  expect(ghl.count("upsertContact")).toBe(3); // the contacts were not done again
});

test("a finished cursor does nothing; an unknown phase is refused", async () => {
  const done = await runToEnd("full", { phase: "done", afterId: null });
  expect(done).toMatchObject({ done: true, cursor: { phase: "done", afterId: null } });
  expect(ghl.calls).toEqual([]);

  await expect(runToEnd("contacts_only", { phase: "opportunities", afterId: null })).rejects.toThrow(/phase/);
  await expect(runToEnd("full", { phase: "contacts", afterId: "abc" })).rejects.toThrow(/cursor/);
});
