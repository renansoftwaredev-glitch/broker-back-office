// Task 101 (template engine gaps) end to end against the local Supabase, as the packs install the templates: the invoice reminders for
// invoices already open when they are switched on (C101), a deposit that asks for no review, the estimate's first open and the call it
// gives the team, a late cancellation's alert, and a low-star review's alert. Email goes to a fake sender; time is moved by making a run due
// in the database, never by sleeping.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { recordEstimateView } from "@/app/(public)/e/[token]/actions";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import type { Json, TablesInsert } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { issueEstimateLink } from "@/lib/payments/estimates";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { Fixture, localAdmin, ok, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const APP = "https://app.example.test";
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const quiet = { error: () => {} };
const packs = loadAllPacks();
const template = (pack: string, key: string) => packs.find((p) => p.key === pack)!.workflows![key]!.definition as WorkflowDefinition;
let fx: Fixture;

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, ...values }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
const contact = async (clientId: number) => ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test" }).select("id").single(), "make a contact").id;
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, node_id, subject_id").eq("workflow_id", workflowId).order("id"), "read the runs");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks").map((t) => t.title);
const drain = async () => {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
};
async function due(runId: number) {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  const w = (wait ?? {}) as Record<string, Json>;
  const past = new Date(Date.now() - 1_000).toISOString();
  // a record wait keeps its own time (the step reads the invoice's due date again); a duration wait's time is moved to now
  const moved = "invoice" in w ? w : { ...w, ...("until" in w ? { until: past } : {}) };
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: moved }).eq("id", runId).select("id"), "make the run due");
}
const ticks = async (email: ReturnType<typeof fakeEmail>, n = 2) => {
  for (let i = 0; i < n; i++) await tick({ providers: { email: email.sender }, log: quiet });
};

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-templates-101-link-secret-0123456789");
  fx = await Fixture.create(admin);
  await fx.owner();
  await drain(); // events left by earlier runs or the demo seed
});
beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(async () => {
  vi.restoreAllMocks();
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  vi.unstubAllEnvs();
});

// C101 (EN248): switched on after the invoices went out, the reminders still cover the ones open, once each, and no other invoice workflow
// starts again
test("C101: invoice reminders switched on later cover the invoices already open, once", async () => {
  const c = await client("Reminders later");
  const ana = await contact(c);
  const today = localDate(new Date(), ZONE);
  const sent = new Date(Date.now() - 2 * 24 * HOUR).toISOString();
  const open = ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", status: "open", total_cents: 5_000, description: "Repair", sent_at: sent, due_on: addDays(today, 10) }).select("id").single(),
    "an invoice sent 2 days ago",
  ).id;
  await drain(); // its invoice.sent, from before any workflow
  const other = await publishWorkflow(fx, { id: c }, template("hvac", "payment_receipt")); // a payment workflow: never started by a catch-up
  const plain: WorkflowDefinition = { ...template("hvac", "invoice_reminders"), triggers: [{ id: "t_isent002", kind: "invoice.sent", params: {} }] };
  const without = await publishWorkflow(fx, { id: c }, plain);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("hvac", "invoice_reminders"));
  const n = (superuserQuery(`select private.invoice_catch_up_sweep() as n`) as { n: number }[])[0]!.n;
  expect(n).toBeGreaterThanOrEqual(1);
  await drain();
  const email = fakeEmail();
  await ticks(email, 1);
  expect((await runsOf(workflowId)).map((r) => [r.status, r.node_id, r.subject_id])).toEqual([["active", "n_rwait001", open]]);
  expect(await runsOf(without.workflowId)).toEqual([]);
  expect(await runsOf(other.workflowId)).toEqual([]);
  // the hourly sweep again: nothing more for that invoice
  expect((superuserQuery(`select count(*)::int as n from private.automation_events where kind = 'invoice.catch_up' and subject_id = ${open}`) as { n: number }[])[0]!.n).toBe(1);
  superuserQuery(`select private.invoice_catch_up_sweep()`);
  await drain();
  expect(await runsOf(workflowId)).toHaveLength(1);
  // 3 days before it is due, the reminder goes, through the send gate, as for an invoice sent while it was on (a record wait keeps its own
  // time, so the engine's clock is moved to it)
  const [run] = await runsOf(workflowId);
  const at = Date.parse(ok(await admin.from("enrollments").select("next_run_at").eq("id", run!.id).single(), "read the wait").next_run_at!);
  await due(run!.id);
  for (let i = 0; i < 2; i++) await tick({ now: () => at, providers: { email: email.sender }, log: quiet });
  expect(email.sent.map((m) => [m.to, m.subject])).toEqual([["ana@example.test", expect.stringContaining("is due soon")]]);
});

// item 2: a deposit taken as its own invoice is paid: the visit pack's review request (on a paid invoice) asks nothing and tags nobody
test("a paid deposit asks for no review", async () => {
  const c = await client("Deposit shop", { review_url: "https://g.page/r/deposit-shop" });
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("visit", "review_request"));
  ok(await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "stripe", provider_invoice_id: "in_deposit101", status: "open", total_cents: 3_000, description: "Deposit", deposit: true }).select("id"), "a deposit invoice");
  const paid = await scopedDb(admin, c).rpc("payment_record", {
    p_event: { provider: "stripe", type: "succeeded", providerPaymentId: "pi_deposit101", providerInvoiceId: "in_deposit101", amountCents: 3_000, method: "card" },
  });
  expect(paid.error).toBeNull();
  await drain();
  const email = fakeEmail();
  await ticks(email, 3);
  expect((await runsOf(workflowId)).map((r) => [r.status, r.node_id])).toEqual([["exited", "n_partpay1x"]]);
  expect(ok(await admin.from("contacts").select("tags").eq("id", ana).single(), "read the tags").tags ?? []).toEqual([]);
  expect(email.sent).toEqual([]);
});

// item 3: the estimate's first open in a browser (its page's action, a POST) starts the nudge once; a day later the team calls
test("an estimate opened gives the team a call task a day later", async () => {
  const c = await client("Estimate shop");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("hvac", "estimate_viewed_nudge"));
  const est = ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", kind: "estimate", status: "open", total_cents: 9_000, description: "New furnace", expires_on: addDays(localDate(new Date(), ZONE), 20) }).select("id, number").single(),
    "an open estimate",
  );
  const token = (await issueEstimateLink(scopedDb(admin, c), c, est.id)).split("/e/")[1]!; // SEC-1: the estimate's own key's link
  await recordEstimateView(token);
  await recordEstimateView(token); // a second open records nothing more
  await drain();
  const email = fakeEmail();
  await ticks(email, 1);
  const runs = await runsOf(workflowId);
  expect(runs.map((r) => [r.status, r.node_id, r.subject_id])).toEqual([["active", "n_evwait01", est.id]]);
  await due(runs[0]!.id);
  await ticks(email);
  expect(await tasksOf(c)).toEqual([`Call Ana: they opened estimate ${est.number} yesterday and have not answered it`]);
  expect(email.sent).toEqual([]); // the team's task only; the customer gets nothing from it
});

// item 4: a visit cancelled less than 2 days ahead alerts the team (task, email, in the app); one cancelled further ahead starts nothing
test("a late cancellation alerts the team; an early one does not", async () => {
  const c = await client("Spa");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("appointment", "late_cancel_refill"));
  const book = async (ahead: number) =>
    ok(await admin.from("appointments").insert({ client_id: c, contact_id: ana, title: "Facial", starts_at: new Date(Date.now() + ahead).toISOString(), ends_at: new Date(Date.now() + ahead + HOUR).toISOString() }).select("id").single(), "book").id;
  const soon = await book(20 * HOUR);
  const later = await book(6 * 24 * HOUR);
  await drain();
  ok(await admin.from("appointments").update({ status: "cancelled" }).in("id", [soon, later]).select("id"), "cancel both");
  await drain();
  await ticks(fakeEmail());
  expect((await runsOf(workflowId)).map((r) => [r.status, r.subject_id])).toEqual([["completed", soon]]);
  expect(await tasksOf(c)).toEqual([expect.stringContaining("was cancelled less than 2 days ahead")]);
});

// item 5: a review of 3 stars or fewer alerts the team; a 5-star one does not; nothing is posted either way
test("a low-star review alerts the team; a 5-star one does not", async () => {
  const c = await client("Review shop");
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("hvac", "low_star_review_alert"));
  const loc = `accounts/1/locations/${c}`;
  ok(await admin.from("review_locations").insert({ client_id: c, location_ref: loc, title: "Main St" }).select("client_id"), "a review location");
  for (const [rating, ref] of [[2, "low101"], [5, "high101"]] as const) {
    const review = ok(await admin.from("reviews").insert({ client_id: c, location_ref: loc, review_ref: `${loc}/reviews/${ref}`, rating, comment: "Text" }).select("id").single(), "a review").id;
    superuserQuery(`select private.engine_emit(${c}, 'review.received', 'review', ${review}, null, '{"match": {}}'::jsonb)`);
  }
  await drain();
  await ticks(fakeEmail());
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed", "completed"]);
  expect(await tasksOf(c)).toEqual([expect.stringContaining("3 stars or fewer")]);
});
