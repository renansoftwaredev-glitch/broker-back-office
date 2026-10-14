import { expect, expectTypeOf, test } from "vitest";
import type { GhlClient } from "@/lib/ghl/client";
import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import type { SyncCursor } from "@/lib/sync/cursor";
import { interruptedProgress } from "@/lib/sync/export";
import { runImportBatch } from "@/lib/sync/import";
import type { ImportGhl } from "@/lib/sync/import-common";
import { ctx, ghl, localContact, n, runToEnd, setupImportFixture, store, tick } from "./import-fixture";
import { contact } from "./fake-store";

setupImportFixture();

const FULL_COUNTS = {
  fields: n({ created: 5 }),
  pipelines: n({ created: 1 }),
  contacts: n({ created: 3 }),
  opportunities: n({ created: 2 }),
  tasks_notes: n({ created: 4 }),
};

// ---------------------------------------------------------------- the brief's tests

test("a number field holding N/A is dropped and logged, and the contact still imports (Review Focus 3)", async () => {
  await runToEnd();

  const ann = localContact("a@x.com");
  expect(ann.custom).toEqual({ plan: "Pro", budget: 125050, interests: ["A", "B"] }); // seats is gone, money is cents
  expect(store.errors).toEqual([{ type: "contact", recordId: "gc1", message: "Field seats: Enter a number" }]);
  expect(store.map.get(`contact:${ann.id}`)).toBe("gc1");
});

test("dnd: true creates three revoked marketing consents (sms, email, voice) from ghl_import", async () => {
  await runToEnd();

  const ann = localContact("a@x.com");
  expect(store.consents.filter((c) => c.contact_id === ann.id).map((c) => [c.channel, c.purpose, c.status, c.source])).toEqual([
    ["sms", "marketing", "revoked", "ghl_import"],
    ["email", "marketing", "revoked", "ghl_import"],
    ["voice", "marketing", "revoked", "ghl_import"],
  ]);
  expect(store.consents).toHaveLength(3); // nobody else has dnd
});

test("running the same import twice creates no duplicates", async () => {
  const first = await runToEnd();
  const contactsAfterFirst = structuredClone(store.contacts);
  const rows = () => [store.fieldDefs, store.pipelines, store.stages, store.contacts, store.opportunities, store.tasks, store.notes, store.consents].map((t) => t.length);
  const afterFirst = rows();
  const second = await runToEnd();

  expect(rows()).toEqual(afterFirst);
  expect(store.contacts).toEqual(contactsAfterFirst); // and no contact value changed
  expect(afterFirst).toEqual([5, 1, 4, 3, 2, 3, 1, 3]);
  expect(first).toMatchObject({ done: true, cursor: { phase: "done", afterId: null } });
  expect(first.counts).toEqual(FULL_COUNTS);
  expect(second.counts).toEqual({
    fields: n({ skipped: 5 }),
    pipelines: n({ skipped: 1 }),
    contacts: n({ skipped: 3 }), // mapped contacts are looked up by their GHL id; GHL has nothing they lack
    opportunities: n({ skipped: 2 }),
    tasks_notes: n({ skipped: 4 }),
  });
});

test("what was corrected here after the first import survives the second: only blanks are filled", async () => {
  await runToEnd();
  const ann = localContact("a@x.com");
  Object.assign(ann, { first_name: "Annie", email: "annie@home.com", phone: "+13125550199", source: null, tags: ["mine"] });
  ann.custom = { plan: "Basic" }; // budget and interests are gone, plan was changed
  const { counts } = await runToEnd();

  expect(ann).toMatchObject({ first_name: "Annie", last_name: "Lee", email: "annie@home.com", phone: "+13125550199", source: "web", tags: ["mine", "vip", "hot"] });
  expect(ann.custom).toEqual({ plan: "Basic", budget: 125050, interests: ["A", "B"] }); // the plan stays, the empty keys are filled
  expect(counts.contacts).toEqual(n({ updated: 1, skipped: 2 }));
});

test("a GoHighLevel contact whose email matches an existing local contact updates it instead of inserting", async () => {
  store.contacts.push(contact({ id: 10, first_name: "Annie", email: "A@X.com", tags: ["old"], custom: { kept: "yes" } }));
  const { counts } = await runToEnd();

  expect(store.contacts.filter((c) => c.email?.toLowerCase() === "a@x.com")).toHaveLength(1);
  expect(store.contacts).toHaveLength(3); // Ann's, Bob and Cy
  expect(store.contacts[0]).toMatchObject({ id: 10, first_name: "Annie", last_name: "Lee", phone: "+12125551234", tags: ["old", "vip", "hot"] });
  expect(store.contacts[0]!.custom).toMatchObject({ kept: "yes", plan: "Pro" });
  expect(store.map.get("contact:10")).toBe("gc1");
  expect(counts.contacts).toEqual(n({ created: 2, updated: 1 }));
});

// ---------------------------------------------------------------- scope and driver

test("contacts_only imports the contact fields and the contacts and nothing else", async () => {
  const { counts, done } = await runToEnd("contacts_only");

  expect(done).toBe(true);
  expect(counts).toEqual({ fields: n({ created: 4 }), contacts: n({ created: 3 }) });
  expect(ghl.argsOf("listCustomFields")).toEqual([["contact"]]);
  expect(ghl.calls).not.toContain("listPipelines");
  expect(ghl.calls).not.toContain("searchOpportunities");
  expect(ghl.calls).not.toContain("listTasks");
  expect([store.pipelines.length, store.opportunities.length, store.tasks.length, store.notes.length]).toEqual([0, 0, 0, 0]);
  expect(store.fieldDefs.some((f) => f.object === "opportunity")).toBe(false);
});

test("the import only reads GoHighLevel: the client type it takes has read calls only", async () => {
  await runToEnd();
  expect([...new Set(ghl.calls)].sort()).toEqual(["listCustomFields", "listNotes", "listPipelines", "listTasks", "searchContacts", "searchOpportunities"]);

  expectTypeOf<keyof ImportGhl>().toEqualTypeOf<"listCustomFields" | "listPipelines" | "searchContacts" | "searchOpportunities" | "listTasks" | "listNotes">();
  const real: ImportGhl = {} as GhlClient; // the real client fits
  expect(real).toBeDefined();
});

test("contacts are read a page of 100 at a time", async () => {
  ghl.contacts.length = 0;
  for (let i = 0; i < 230; i++) ghl.contacts.push({ id: `p${i}`, firstName: `C${i}`, email: `c${i}@x.com` });
  const { counts } = await runToEnd("contacts_only");

  expect(counts.contacts).toEqual(n({ created: 230 }));
  expect(ghl.argsOf("searchContacts")).toEqual([[{ startAfterId: null, limit: 100 }], [{ startAfterId: "100", limit: 100 }], [{ startAfterId: "200", limit: 100 }]]);
  expect(store.contacts).toHaveLength(230);
});

test("a batch stops at its deadline, mid-page, and the next one continues there without repeating a contact", async () => {
  const importContacts = store.importContacts.bind(store);
  store.importContacts = async (rows) => (tick(), importContacts(rows)); // a contact takes one step of the clock
  // 2 reads of fields, 1 of pipelines and 1 of contacts take the clock to 4; the first contact takes it to 5
  const first = await runImportBatch(ctx(), { mode: "full", cursor: null, counts: undefined }, 5);

  expect(first.done).toBe(false);
  expect(first.cursor).toEqual({ phase: "contacts", afterId: JSON.stringify(["gc1", null]) }); // gc1 is done on the first page
  expect(first.counts.contacts).toEqual(n({ created: 1 }));
  expect(store.contacts).toHaveLength(1);

  const second = await runImportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity);
  expect(second.done).toBe(true);
  expect(second.counts).toEqual(FULL_COUNTS);
  expect(store.contacts).toHaveLength(3);
  expect(ghl.argsOf("searchContacts")).toEqual([[{ startAfterId: null, limit: 100 }], [{ startAfterId: null, limit: 100 }]]); // the page is read again, its first contact is not
});

test("a batch continues after the last finished record, not at a position: a contact GoHighLevel added before it does not make it run again", async () => {
  const importContacts = store.importContacts.bind(store);
  store.importContacts = async (rows) => (tick(), importContacts(rows));
  const first = await runImportBatch(ctx(), { mode: "contacts_only", cursor: null, counts: undefined }, 3); // gc1 is done
  expect(first.cursor.afterId).toBe(JSON.stringify(["gc1", null]));

  ghl.contacts.unshift({ id: "gc0", firstName: "Zed", email: "z@x.com" }); // the page shifts by one
  const second = await runImportBatch(ctx(), { mode: "contacts_only", cursor: first.cursor, counts: first.counts }, Infinity);

  expect(second.counts.contacts).toEqual(n({ created: 3 })); // gc1 (first batch), gc2 and gc3; gc1 was not handled again
  expect(store.contacts.map((c) => c.first_name)).toEqual(["Ann", "Bob", "Cy"]);
  expect(store.errors.filter((e) => e.recordId === "gc1")).toHaveLength(1);
});

test("when the last finished record is gone from its page, the page starts again and nothing is made twice", async () => {
  const importContacts = store.importContacts.bind(store);
  store.importContacts = async (rows) => (tick(), importContacts(rows));
  const first = await runImportBatch(ctx(), { mode: "contacts_only", cursor: null, counts: undefined }, 4); // gc1 and gc2 are done
  expect(first.cursor.afterId).toBe(JSON.stringify(["gc2", null]));
  ghl.contacts = ghl.contacts.filter((c) => c.id !== "gc2"); // deleted in GoHighLevel after it was imported
  const second = await runImportBatch(ctx(), { mode: "contacts_only", cursor: first.cursor, counts: first.counts }, Infinity);

  expect(second.done).toBe(true);
  expect(store.contacts).toHaveLength(3);
  expect(second.counts.contacts).toEqual(n({ created: 3, skipped: 1 })); // gc1 is looked at again and has nothing to add
});

// Ruling 46 / review minor m1: a call the client cuts off after the batch's deadline (status 0) is not the record's fault. It is not counted failed,
// the cursor does not move past it, and the next batch does that record again (what was made before the cut is in sync_map and is not made twice).
test("a call the deadline cuts off is not a failed record: the batch stops before it and the next one repeats it", async () => {
  const DEADLINE = 7; // the calls are: 2 field reads, pipelines, contacts, deals, then the tasks of Ann (6) and her notes (7)
  ghl.onCall = () => {
    tick();
    if (Date.now() >= DEADLINE) throw new GhlRequestError(0, "not sent: the run's time is up", undefined, true); // what the client throws after its deadline
  };
  const first = await runImportBatch(ctx(), { mode: "full", cursor: null, counts: undefined }, DEADLINE);

  expect(first.done).toBe(false);
  expect(first.cursor).toEqual({ phase: "tasks_notes", afterId: null, stalls: 1 }); // before Ann, whose notes were cut off; one cut-off here so far
  expect(first.counts.tasks_notes).toEqual(n()); // no record of the phase was finished, none failed
  expect(store.errors.map((e) => e.type)).toEqual(["contact"]); // only the contact's own "Field seats" note from an earlier phase
  expect(store.tasks).toHaveLength(2); // Ann's tasks were made before her notes were cut off

  ghl.onCall = tick; // a new batch has a new deadline
  const second = await runImportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity);
  expect(second.done).toBe(true);
  expect([store.tasks.length, store.notes.length]).toEqual([3, 1]); // nothing twice, nothing missing
  expect(store.errors.filter((e) => e.type === "task" || e.type === "note" || e.message.includes("GoHighLevel"))).toEqual([]);
  expect(second.counts.tasks_notes?.failed).toBe(0);
});

// Ruling 51: a record whose call never answers must not hold the job for ever. The cut-offs at one place are counted in the cursor.
test("a record whose call always hangs: the third batch in a row fails it, with a message that holds no contact data, and the import goes on", async () => {
  let deadline = 0;
  const listNotes = ghl.listNotes.bind(ghl);
  ghl.listNotes = async (contactId) => {
    if (contactId !== "gc1") return listNotes(contactId);
    while (Date.now() < deadline) tick(); // never answers
    throw new GhlRequestError(0, "could not reach GoHighLevel", undefined, true); // a read gives the same result when repeated
  };
  const batch = (previous?: { cursor: SyncCursor; counts: unknown }) => {
    deadline = Date.now() + 50;
    return runImportBatch(ctx(), { mode: "full", cursor: previous?.cursor ?? null, counts: previous?.counts }, deadline);
  };

  const one = await batch();
  expect(one.cursor).toEqual({ phase: "tasks_notes", afterId: null, stalls: 1 });
  const two = await batch(one);
  expect(two.cursor).toEqual({ phase: "tasks_notes", afterId: null, stalls: 2 });
  expect(store.errors.filter((e) => e.type === "contact" && e.recordId === "gc1").map((e) => e.message)).toEqual(["Field seats: Enter a number"]); // only the field note: no failure yet

  const three = await batch(two);
  expect(three.done).toBe(false);
  expect(three.cursor).toEqual({ phase: "tasks_notes", afterId: JSON.stringify(["gc1", null]) }); // past Ann, and the counter is gone
  expect(three.counts.tasks_notes).toEqual(n({ failed: 1 }));
  expect(store.errors.filter((e) => e.message === "GoHighLevel did not answer in time")).toEqual([{ type: "contact", recordId: "gc1", message: "GoHighLevel did not answer in time" }]);

  const four = await runImportBatch(ctx(), { mode: "full", cursor: three.cursor, counts: three.counts }, Infinity);
  expect(four.done).toBe(true); // the job went on to the other contacts
  expect(four.counts.tasks_notes).toEqual(n({ created: 1, failed: 1 })); // Bob's task; Ann's tasks were made on the first try and are not made again
  expect([store.tasks.length, store.notes.length]).toEqual([3, 0]);
});

test("a status 0 that is not repeatable is the record's failure even after the deadline", async () => {
  const DEADLINE = 7;
  ghl.onCall = () => {
    tick();
    if (Date.now() >= DEADLINE) throw new GhlRequestError(0, "could not reach GoHighLevel"); // sent and lost, and not safe to repeat
  };
  const result = await runImportBatch(ctx(), { mode: "full", cursor: null, counts: undefined }, DEADLINE);

  expect(result.counts.tasks_notes).toEqual(n({ failed: 1 }));
  expect(result.cursor).toEqual({ phase: "tasks_notes", afterId: JSON.stringify(["gc1", null]) });
});

test("a call that fails with status 0 before the deadline is still that record's failure", async () => {
  ghl.answerWith("listNotes", 0);
  const { counts } = await runToEnd();

  expect(counts.tasks_notes?.failed).toBe(3); // all three contacts, whose notes could not be read; the deadline is Infinity
  expect(store.errors.filter((e) => e.type === "contact" && e.message.startsWith("GoHighLevel request failed")).map((e) => e.recordId)).toEqual(["gc1", "gc2", "gc3"]);
});

test("a rate limit hands the worker the progress, and continuing from it repeats nothing", async () => {
  ghl.rateLimitAfter(4); // fails on the read of the deals, after the fields, the pipelines and the contacts
  const error = await runToEnd().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlRateLimitError);
  expect(store.errors.map((e) => e.message)).toEqual(["Field seats: Enter a number"]); // the rate limit is not a record's error
  const progress = interruptedProgress(error)!;
  expect(progress.cursor).toEqual({ phase: "opportunities", afterId: null });
  expect(progress.counts).toEqual({ fields: n({ created: 5 }), pipelines: n({ created: 1 }), contacts: n({ created: 3 }), opportunities: n() });

  ghl.clearFailures();
  const done = await runImportBatch(ctx(), { mode: "full", cursor: progress.cursor, counts: progress.counts }, Infinity);
  expect(done.done).toBe(true);
  expect(done.counts).toEqual(FULL_COUNTS);
  expect(ghl.count("searchContacts")).toBe(1); // the contacts were not read again
  expect([store.contacts.length, store.opportunities.length, store.tasks.length]).toEqual([3, 2, 3]);
});

test("a revoked token stops the batch with the progress; with a new token it finishes and nothing is made twice", async () => {
  ghl.revokeAfter(6); // the tasks of the first contact are read, its notes are not
  const error = await runToEnd().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhlAuthError);
  const progress = interruptedProgress(error)!;
  expect(progress.cursor).toEqual({ phase: "tasks_notes", afterId: null });
  expect(store.tasks).toHaveLength(2); // made before the notes failed

  ghl.restoreToken();
  const done = await runImportBatch(ctx(), { mode: "full", cursor: progress.cursor, counts: progress.counts }, Infinity);
  expect(done.done).toBe(true);
  expect([store.tasks.length, store.notes.length]).toEqual([3, 1]);
  expect(store.errors.filter((e) => e.type === "task" || e.type === "note")).toEqual([]);
});

test("a database failure is not swallowed and carries no progress", async () => {
  store.insertTask = async () => {
    throw new Error("database is down");
  };
  const error = await runToEnd().catch((e: unknown) => e);
  expect(error).toMatchObject({ message: "database is down" });
  expect(interruptedProgress(error)).toBeUndefined();
});

test("a finished cursor does nothing; an unknown phase or a bad cursor is refused", async () => {
  const done = await runToEnd("full", { phase: "done", afterId: null });
  expect(done).toMatchObject({ done: true, cursor: { phase: "done", afterId: null } });
  expect(ghl.calls).toEqual([]);

  await expect(runToEnd("contacts_only", { phase: "opportunities", afterId: null })).rejects.toThrow(/phase/);
  await expect(runToEnd("full", { phase: "contacts", afterId: 7 })).rejects.toThrow(/cursor/);
  await expect(runToEnd("full", { phase: "contacts", afterId: "abc" })).rejects.toThrow(/cursor/);
  await expect(runToEnd("full", { phase: "contacts", afterId: '["gc1"]' })).rejects.toThrow(/cursor/);
  await expect(runToEnd("full", { phase: "contacts", afterId: "[7,null]" })).rejects.toThrow(/cursor/);
});
