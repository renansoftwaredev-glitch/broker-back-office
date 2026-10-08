// Shared by the export tests: a fake GHL and a fake store filled with a small client, and the helpers the tests read them with.
// Call setupExportFixture() once at the top of a test file; `ghl` and `store` are new for every test.
import { afterEach, beforeEach, vi } from "vitest";
import type { SyncCursor } from "@/lib/sync/cursor";
import { runExportBatch } from "@/lib/sync/export";
import { FakeGhl } from "./fake-ghl";
import { FakeStore, company, contact, fieldDef, note, opportunity, pipeline, stage, task } from "./fake-store";

export let ghl: FakeGhl;
export let store: FakeStore;
let clock = 0;

/** One step of the test clock (Date.now() during a test). Every GHL call takes one step. */
export const tick = () => void (clock += 1);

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
    opportunity({ id: 40, pipeline_id: 20, stage_id: 30, name: "Roof job", contact_id: 10, value_cents: 150075, status: "open", custom: { priority: "High", other: "x" } }),
    opportunity({ id: 41, pipeline_id: 20, stage_id: 31, name: "Furnace", contact_id: 12, value_cents: 25000, status: "won" }),
  );
  store.tasks.push(
    task({ id: 50, title: "Call Ann", contact_id: 10, due_at: "2026-10-12T15:00:00+00:00" }),
    task({ id: 51, title: "Send quote", contact_id: 12, due_at: "2026-10-13T09:00:00+00:00", done_at: "2026-10-13T10:00:00+00:00" }),
  );
  store.notes.push(note({ id: 60, contact_id: 10, text: "Asked about pricing" }));
}

export function setupExportFixture() {
  beforeEach(() => {
    ghl = new FakeGhl();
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
export const runToEnd = (mode: "contacts_only" | "full" = "full", cursor: SyncCursor | null = null, counts?: unknown) =>
  runExportBatch(ctx(), { mode, cursor, counts }, Infinity);

const zero = { created: 0, updated: 0, mapped: 0, skipped: 0, failed: 0 };
/** The counts of one phase, with the numbers a test names and zero for the rest. */
export const n = (c: Partial<typeof zero> = {}) => ({ ...zero, ...c });

export const ghlContactId = (email: string) => [...ghl.contacts.values()].find((c) => c.email === email)!.id;
export const fieldId = (name: string) => ghl.fields.find((f) => f.name === name)!.id;
export const upsertFor = (email: string) => ghl.argsOf("upsertContact").map((a) => a[0] as { email?: string }).find((i) => i.email === email);
