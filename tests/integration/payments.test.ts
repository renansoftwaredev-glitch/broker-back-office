// The payment seam (engine Task 24) end to end against the local Supabase: a provider's payment event (payment_record, as the webhook
// routes will call it) marks the invoice and the deal paid and starts "Payment received" workflows; "Create a payment link" makes one link
// per step key through a fake provider registered here; credit repair never reaches a provider (EN7); a funding deal is left alone (EF5);
// and a branch reads the run's invoice.
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import type { PaymentProvider, PaymentRegistry } from "@/lib/payments/provider";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;

const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
const flow = (triggers: WorkflowDefinition["triggers"], nodes: WorkflowNode[], subject: WorkflowDefinition["settings"]["subject"] = "contact"): WorkflowDefinition => ({
  schema: 1,
  triggers,
  settings: { subject, reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});

async function client(name: string, pack_key: string | null = null) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, pack_key }).select("id").single(), "make a client");
}
async function contact(clientId: number, first_name = "Ana"): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name, email: `${first_name.toLowerCase()}@example.test` }).select("id").single(), "make a contact").id;
}
// A pipeline with an open stage and a won stage, and a deal of the contact in the open one
async function deal(clientId: number, contactId: number, key = "sales") {
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key, name: "Pipeline" }).select("id").single(), "make a pipeline");
  const [open] = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: clientId, pipeline_id: pipeline.id, key: "new", name: "New", kind: "open", position: 1 },
        { client_id: clientId, pipeline_id: pipeline.id, key: "won", name: "Won", kind: "won", position: 2 },
      ])
      .select("id, position")
      .order("position"),
    "make the stages",
  );
  return ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: open!.id, contact_id: contactId, name: "Job", value_cents: 1000 }).select("id, stage_id, value_cents").single(), "make a deal");
}
async function invoice(clientId: number, values: { contact_id: number; opportunity_id?: number; provider_invoice_id?: string; status?: string; sent_at?: string }) {
  return ok(await admin.from("invoices").insert({ client_id: clientId, provider: "stripe", status: "open", total_cents: 50000, ...values }).select("id").single(), "make an invoice").id;
}
const event = (providerInvoiceId: string, providerPaymentId: string) => ({
  provider: "stripe",
  type: "succeeded",
  providerPaymentId,
  providerInvoiceId,
  amountCents: 50000,
  method: "card",
  occurredAt: new Date().toISOString(),
});
const tagsOf = async (contactId: number) => ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read a contact").tags;
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, error_code").eq("workflow_id", workflowId).single(), "read the run");

// A provider that records each call's idempotency key and answers the same link for the same key. `loseFirst`: the first call makes the
// link and then the answer is lost (a timeout after the provider acted), so the engine tries again with the same key.
function fakePayments(loseFirst = false) {
  const calls: string[] = [];
  const links = new Map<string, string>();
  let lost = !loseFirst;
  const provider: PaymentProvider = {
    key: "stripe",
    async createLink(_ctx, _input, key) {
      calls.push(key);
      const id = links.get(key) ?? `plink_${links.size + 1}`;
      links.set(key, id);
      if (!lost) {
        lost = true;
        throw new ProviderError("STRIPE_TIMEOUT", null, true, null);
      }
      return { providerInvoiceId: id, url: `https://pay.example.test/${id}` };
    },
    async parseWebhook() {
      return null;
    },
  };
  const registry: PaymentRegistry = { forClient: async () => provider };
  return { calls, registry };
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterEach(async () => {
  await fx.resetClients();
});

afterAll(async () => {
  await fx?.cleanup();
});

test("a payment event marks the deal paid, updates its value, writes the timeline and starts payment.received workflows", async () => {
  const c = await client("Paid jobs");
  const ana = await contact(c.id);
  const job = await deal(c.id, ana);
  const inv = await invoice(c.id, { contact_id: ana, opportunity_id: job.id, provider_invoice_id: "in_1" });
  const { workflowId } = await publishWorkflow(fx, c, flow([{ id: "t_paid0001", kind: "payment.received", params: {} }], [tag("n_tag00001", "paid")], "invoice"));

  const db = scopedDb(admin, c.id);
  const { data: paymentId, error } = await db.rpc("payment_record", { p_event: event("in_1", "pi_1") });
  expect(error).toBeNull();
  // the same event again (a provider's retry) records nothing more
  expect((await db.rpc("payment_record", { p_event: event("in_1", "pi_1") })).data).toBe(paymentId);

  expect(ok(await admin.from("invoices").select("status, amount_paid_cents").eq("id", inv).single(), "read the invoice")).toEqual({ status: "paid", amount_paid_cents: 50000 });
  const after = ok(await admin.from("opportunities").select("status, value_cents, pipeline_stages(kind)").eq("id", job.id).single(), "read the deal");
  expect(after).toMatchObject({ status: "won", value_cents: 50000, pipeline_stages: { kind: "won" } });
  const lines = ok(await admin.from("activities").select("type, body").eq("opportunity_id", job.id).order("id"), "read the timeline");
  expect(lines.map((line) => line.type)).toEqual(["stage_change", "system"]);
  expect(lines[1]!.body).toEqual({ text: "Payment received: $500.00 (Stripe)", payment_id: paymentId });

  await tick();
  expect(await tagsOf(ana)).toEqual(["paid"]);
  expect(await runOf(workflowId)).toMatchObject({ status: "completed" });
  expect(fx.automationEvents(c, "payment.received")).toBe(1);
  expect(fx.automationEvents(c, "invoice.paid")).toBe(1);
});

test("payment.create_link creates one link per step key, even when retried", async () => {
  const c = await client("Pay links");
  const ana = await contact(c.id);
  const link: WorkflowNode = { id: "n_link0001", type: "action", kind: "payment.create_link", params: { amount: { cents: 12_550 }, description: "Furnace tune-up" } };
  const note: WorkflowNode = { id: "n_note0001", type: "action", kind: "add_note", params: { text: "Pay here: {{invoice.pay_link}}" } };
  const { workflowId } = await publishWorkflow(fx, c, flow([{ id: "t_bill0001", kind: "contact.tag_added", params: { tag: "bill" } }], [link, note]));
  const payments = fakePayments(true);
  ok(await admin.from("contacts").update({ tags: ["bill"] }).eq("id", ana).select("id"), "tag the contact");

  await tick({ providers: { payments: payments.registry }, random: () => 0 });
  const run = await runOf(workflowId);
  expect(run).toMatchObject({ status: "active", error_code: "TRANSIENT" }); // the answer was lost: it tries again, with the same key
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", run.id).select("id"), "make the run due");
  await tick({ providers: { payments: payments.registry }, random: () => 0 });

  expect(await runOf(workflowId)).toMatchObject({ status: "completed" });
  expect(payments.calls).toHaveLength(2);
  expect(new Set(payments.calls).size).toBe(1); // one step key: the provider makes one link
  const links = ok(await admin.from("invoices").select("provider, provider_invoice_id, kind, status, total_cents, hosted_url, contact_id").eq("client_id", c.id), "read the links");
  expect(links).toEqual([{ provider: "stripe", provider_invoice_id: "plink_1", kind: "payment_link", status: "open", total_cents: 12_550, hosted_url: "https://pay.example.test/plink_1", contact_id: ana }]);
  const notes = ok(await admin.from("activities").select("body").eq("contact_id", ana).eq("type", "note"), "read the note");
  expect(notes.map((n) => (n.body as { text: string }).text)).toEqual(["Pay here: https://pay.example.test/plink_1"]);
});

test("a credit-repair workflow's payment link step fails into its on_fail and calls no provider", async () => {
  const c = await client("Credit repair", "credit-repair");
  const ana = await contact(c.id);
  const link: WorkflowNode = {
    id: "n_link0001",
    type: "action",
    kind: "payment.create_link",
    params: { amount: { cents: 9_900 }, description: "Monthly service" },
    on_fail: { mode: "path", nodes: [tag("n_fail0001", "no_link")] },
  };
  const { workflowId } = await publishWorkflow(fx, c, flow([{ id: "t_bill0001", kind: "contact.tag_added", params: { tag: "bill" } }], [link]));
  const payments = fakePayments();
  ok(await admin.from("contacts").update({ tags: ["bill"] }).eq("id", ana).select("id"), "tag the contact");
  await tick({ providers: { payments: payments.registry } });

  expect(payments.calls).toEqual([]);
  expect(await tagsOf(ana)).toEqual(["bill", "no_link"]);
  const run = await runOf(workflowId);
  const steps = ok(await admin.from("step_runs").select("node_id, status, error_code").eq("enrollment_id", run.id).eq("node_id", "n_link0001"), "read the step");
  expect(steps).toEqual([{ node_id: "n_link0001", status: "failed", error_code: "CREDIT_REPAIR_CHARGE_ONLY" }]);
  expect(ok(await admin.from("invoices").select("id").eq("client_id", c.id), "read the invoices")).toEqual([]);
});

test("a provider payment on a funding deal records the payment and leaves the deal alone", async () => {
  const c = await client("Funding", "funding");
  const ana = await contact(c.id);
  const job = await deal(c.id, ana, "business_funding");
  const inv = await invoice(c.id, { contact_id: ana, opportunity_id: job.id, provider_invoice_id: "in_f" });
  const { error } = await scopedDb(admin, c.id).rpc("payment_record", { p_event: event("in_f", "pi_f") });
  expect(error).toBeNull(); // never CR024: the payment is never rolled back (EF5)
  expect(ok(await admin.from("payments").select("status, amount_cents").eq("client_id", c.id), "read the payment")).toEqual([{ status: "succeeded", amount_cents: 50000 }]);
  expect(ok(await admin.from("invoices").select("status").eq("id", inv).single(), "read the invoice").status).toBe("paid");
  expect(ok(await admin.from("opportunities").select("stage_id, value_cents, status").eq("id", job.id).single(), "read the deal")).toEqual({ stage_id: job.stage_id, value_cents: job.value_cents, status: "open" });
});

test("a branch on invoice status is paid skips the reminder for a paid invoice", async () => {
  const c = await client("Reminders");
  const [paidContact, openContact] = [await contact(c.id, "Paid"), await contact(c.id, "Open")];
  const paidBranch: WorkflowNode = {
    id: "n_if000001",
    type: "if_else",
    branches: [{ label: "Paid", when: { any: [{ all: [{ field: "invoice.status", op: "eq", value: "paid" }] }] }, nodes: [tag("n_skip0001", "skipped")] }],
    else: [tag("n_remind01", "reminded")],
  };
  await publishWorkflow(fx, c, flow([{ id: "t_sent0001", kind: "invoice.sent", params: {} }], [paidBranch], "invoice"));
  const sent_at = new Date().toISOString();
  await invoice(c.id, { contact_id: paidContact, status: "paid", sent_at });
  await invoice(c.id, { contact_id: openContact, sent_at });
  await tick();
  expect(await tagsOf(paidContact)).toEqual(["skipped"]);
  expect(await tagsOf(openContact)).toEqual(["reminded"]);
});
