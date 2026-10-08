// Shared by the import tests: a fake GHL account with a small client in it, an empty fake store, and the helpers the tests read them with.
// Call setupImportFixture() once at the top of a test file; `ghl` and `store` are new for every test.
import { afterEach, beforeEach, vi } from "vitest";
import type { SyncCursor, SyncMode } from "@/lib/sync/cursor";
import { runImportBatch } from "@/lib/sync/import";
import { FakeImportGhl } from "./fake-import-ghl";
import { FakeStore } from "./fake-store";

export let ghl: FakeImportGhl;
export let store: FakeStore;
let clock = 0;

/** One step of the test clock (Date.now() during a test). Every GHL call takes one step. */
export const tick = () => void (clock += 1);

// GHL holds: 4 contact fields and 1 deal field, one pipeline with 4 stages, 3 contacts (Ann has the data), 2 deals, 3 tasks, 1 note.
function seed() {
  ghl.fields.push(
    { id: "gf1", name: "Plan", dataType: "TEXT", model: "contact" },
    { id: "gf2", name: "Budget", dataType: "MONETORY", model: "contact" },
    { id: "gf3", name: "Seats", dataType: "NUMERICAL", model: "contact" },
    { id: "gf4", name: "Interests", dataType: "MULTIPLE_OPTIONS", model: "contact", picklistOptions: ["A", "B"] },
    { id: "gf5", name: "Priority", dataType: "SINGLE_OPTIONS", model: "opportunity", picklistOptions: ["High", "Low"] },
  );
  ghl.pipelines.push({
    id: "gp1",
    name: "Sales",
    stages: [
      { id: "gs1", name: "Lead", position: 0 },
      { id: "gs2", name: "Qualified", position: 1 },
      { id: "gs3", name: "Closed Won", position: 2 },
      { id: "gs4", name: "Closed Lost", position: 3 },
    ],
  });
  ghl.contacts.push(
    {
      id: "gc1",
      firstName: "Ann",
      lastName: "Lee",
      email: "a@x.com",
      phone: "(212) 555-1234",
      source: "web",
      tags: ["vip", "hot"],
      customFields: [
        { id: "gf1", value: "Pro" },
        { id: "gf2", value: 1250.5 },
        { id: "gf3", value: "N/A" },
        { id: "gf4", value: ["A", "B"] },
      ],
      dnd: true,
    },
    { id: "gc2", firstName: "Bob", email: "b@x.com", tags: [] },
    { id: "gc3", firstName: "Cy", phone: "+13125550142" },
  );
  ghl.opportunities.push(
    { id: "go1", name: "Roof job", contactId: "gc1", pipelineId: "gp1", pipelineStageId: "gs1", monetaryValue: 1500.75, status: "open" },
    { id: "go2", name: "Furnace", contactId: "gc2", pipelineId: "gp1", pipelineStageId: "gs3", monetaryValue: 250, status: "won", updatedAt: "2026-09-01T10:00:00.000Z" },
  );
  ghl.tasks.push(
    { id: "gt1", contactId: "gc1", title: "Call Ann", dueDate: "2026-10-12T15:00:00.000Z", completed: false },
    { id: "gt2", contactId: "gc1", title: "Send quote", completed: true },
    { id: "gt3", contactId: "gc2", title: "Follow up", dueDate: "2026-10-13T09:00:00.000Z", completed: false },
  );
  ghl.notes.push({ id: "gn1", contactId: "gc1", body: "Asked about pricing", dateAdded: "2026-09-30T12:00:00.000Z" });
}

export function setupImportFixture() {
  beforeEach(() => {
    ghl = new FakeImportGhl();
    store = new FakeStore();
    clock = 0;
    // The deadline is measured by Date.now(); the clock moves one step per GHL call, so a test says "stop after N calls".
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    ghl.onCall = tick;
    seed();
  });
  afterEach(() => vi.restoreAllMocks());
}

export const ctx = () => ({ ghl, store });
export const runToEnd = (mode: SyncMode = "full", cursor: SyncCursor | null = null, counts?: unknown) =>
  runImportBatch(ctx(), { mode, cursor, counts }, Infinity);

const zero = { created: 0, updated: 0, mapped: 0, skipped: 0, failed: 0 };
/** The counts of one phase, with the numbers a test names and zero for the rest. */
export const n = (c: Partial<typeof zero> = {}) => ({ ...zero, ...c });

export const localContact = (email: string) => store.contacts.find((c) => c.email === email)!;
