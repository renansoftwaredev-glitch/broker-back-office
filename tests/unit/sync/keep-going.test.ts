import { expect, test, vi } from "vitest";
import { CHECK_EVERY } from "@/lib/sync/export-common";
import { runExportBatch } from "@/lib/sync/export";
import { runImportBatch } from "@/lib/sync/import";
import { FakeGhl } from "./fake-ghl";
import { FakeImportGhl } from "./fake-import-ghl";
import { FakeStore, contact } from "./fake-store";

// The batch asks the worker every CHECK_EVERY records whether the job is still its own (not cancelled, lock not taken over) and
// stops, with the cursor after the last finished record, when it is not.

const farAway = () => Date.now() + 60_000;

function exportSetup(records: number) {
  const store = new FakeStore();
  const ghl = new FakeGhl();
  for (let id = 1; id <= records; id++) store.contacts.push(contact({ id, first_name: `P${id}`, email: `p${id}@x.com` }));
  return { store, ghl };
}

test("the export stops at the first check that says no, after CHECK_EVERY records, and keeps the cursor after the last one", async () => {
  expect(CHECK_EVERY).toBe(25);
  const { store, ghl } = exportSetup(60);
  const keepGoing = vi.fn(async () => false);
  const result = await runExportBatch({ ghl, store, keepGoing }, { mode: "contacts_only", cursor: null }, farAway());

  expect(keepGoing).toHaveBeenCalledTimes(1);
  expect(ghl.count("upsertContact")).toBe(25); // no 26th record was sent
  expect(result).toMatchObject({ done: false, cursor: { phase: "contacts", afterId: 25 }, counts: { contacts: { created: 25 } } });
});

test("the export checks again every CHECK_EVERY records while the answer is yes, and finishes", async () => {
  const { store, ghl } = exportSetup(60);
  const keepGoing = vi.fn(async () => true);
  const result = await runExportBatch({ ghl, store, keepGoing }, { mode: "contacts_only", cursor: null }, farAway());

  expect(keepGoing).toHaveBeenCalledTimes(2); // before records 26 and 51, not before the first or after the last
  expect(result).toMatchObject({ done: true, counts: { contacts: { created: 60 } } });
});

test("a check every CHECK_EVERY records is not made for a batch that is shorter", async () => {
  const { store, ghl } = exportSetup(25);
  const keepGoing = vi.fn(async () => false);
  const result = await runExportBatch({ ghl, store, keepGoing }, { mode: "contacts_only", cursor: null }, farAway());
  expect(keepGoing).not.toHaveBeenCalled();
  expect(result.done).toBe(true);
});

test("without keepGoing nothing is asked", async () => {
  const { store, ghl } = exportSetup(60);
  expect((await runExportBatch({ ghl, store }, { mode: "contacts_only", cursor: null }, farAway())).done).toBe(true);
});

test("the import stops at the first check that says no, and its cursor continues after the last finished record", async () => {
  const store = new FakeStore();
  const ghl = new FakeImportGhl();
  for (let i = 1; i <= 60; i++) ghl.contacts.push({ id: `g${i}`, firstName: `P${i}`, email: `p${i}@x.com` });
  const keepGoing = vi.fn(async () => false);
  const stopped = await runImportBatch({ ghl, store, keepGoing }, { mode: "contacts_only", cursor: null }, farAway());

  expect(keepGoing).toHaveBeenCalledTimes(1);
  expect(stopped).toMatchObject({ done: false, counts: { contacts: { created: 25 } } });
  expect(store.contacts).toHaveLength(25);

  const rest = await runImportBatch({ ghl, store }, { mode: "contacts_only", cursor: stopped.cursor, counts: stopped.counts }, farAway());
  expect(rest).toMatchObject({ done: true, counts: { contacts: { created: 60 } } });
  expect(store.contacts).toHaveLength(60);
});
