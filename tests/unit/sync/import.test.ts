import { expect, expectTypeOf, test } from "vitest";
import type { GhlClient } from "@/lib/ghl/client";
import { GhlAuthError, GhlRateLimitError } from "@/lib/ghl/types";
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
  const rows = () => [store.fieldDefs, store.pipelines, store.stages, store.contacts, store.opportunities, store.tasks, store.notes, store.consents].map((t) => t.length);
  const afterFirst = rows();
  const second = await runToEnd();

  expect(rows()).toEqual(afterFirst);
  expect(afterFirst).toEqual([5, 1, 4, 3, 2, 3, 1, 3]);
  expect(first).toMatchObject({ done: true, cursor: { phase: "done", afterId: null } });
  expect(first.counts).toEqual(FULL_COUNTS);
  expect(second.counts).toEqual({
    fields: n({ skipped: 5 }),
    pipelines: n({ skipped: 1 }),
    contacts: n({ updated: 3 }), // mapped contacts are updated by their GHL id
    opportunities: n({ skipped: 2 }),
    tasks_notes: n({ skipped: 4 }),
  });
});

test("a GHL contact whose email matches an existing local contact updates it instead of inserting", async () => {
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

test("the import only reads GHL: the client type it takes has read calls only", async () => {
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
  expect(first.cursor).toEqual({ phase: "contacts", afterId: "1@" }); // one contact done on the first page
  expect(first.counts.contacts).toEqual(n({ created: 1 }));
  expect(store.contacts).toHaveLength(1);

  const second = await runImportBatch(ctx(), { mode: "full", cursor: first.cursor, counts: first.counts }, Infinity);
  expect(second.done).toBe(true);
  expect(second.counts).toEqual(FULL_COUNTS);
  expect(store.contacts).toHaveLength(3);
  expect(ghl.argsOf("searchContacts")).toEqual([[{ startAfterId: null, limit: 100 }], [{ startAfterId: null, limit: 100 }]]); // the page is read again, its first contact is not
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
});
