// Deposits, installments, repeating invoices and reminders (engine Task 35), end to end against the local Supabase and the Stripe mock: an
// owner splits an invoice into a 30% deposit and two payments (three Stripe invoices with their own amounts and due dates, one email with
// the invoice's page that lists them; the invoice is paid only when every payment is); Stripe's hosted invoice gets the invoice's lines,
// discount, coupon and taxes as its items; voiding a split invoice voids its payments; a funding client's plan goes by email only; a
// repeating invoice is made on its day by the hourly sweep and sent by the engine, and its reminder goes 3 days before it is due; a paid
// deposit puts the job on the Delivery board. Nothing leaves: a fake email sender, the Stripe mock and a fake link provider.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ email: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => fakes.email }));

import { type InvoiceDraftInput, markInvoiceSent, saveCoupon, saveInvoiceDraft, saveTaxRates, sendInvoice, voidInvoice } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { loadRecord } from "@/lib/automation/effects";
import { loadAllPacks } from "@/lib/packs/load";
import { type PaymentProvider, type PaymentRegistry, paymentRegistry } from "@/lib/payments/provider";
import { stripeProvider } from "@/lib/payments/providers/stripe";
import { issueDate, splitInstallments } from "@/lib/payments/schedule";
import { requestId } from "@/lib/payments/send";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { startStripeMock, type StripeMock } from "./mocks/stripe";

const admin = localAdmin();
const APP = "http://app.example.test";
const ZONE = "America/Chicago";
let stripe: StripeMock;
let fx: Fixture;
let owner: Member;

const today = () => localDate(new Date(), ZONE);
const sid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
async function client(name: string, pack: string | null = null): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, pack_key: pack }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100", address: "1 Main St, Chicago, IL 60601" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
async function stripeShop(name: string) {
  const c = await client(name);
  const account = sid("acct");
  stripe.connected.add(account);
  ok(await admin.from("connections").insert({ client_id: c, provider: "stripe", status: "connected", account_ref: account, scopes: ["read_write"] }).select("id"), "connect Stripe");
  ok(await admin.from("payment_settings").upsert({ client_id: c, default_provider: "stripe" }, { onConflict: "client_id" }).select("client_id"), "make Stripe the default");
  const onStripe = () => [...stripe.invoices.values()].filter((i) => i.account === account);
  return { c, account, onStripe };
}
const contact = async (clientId: number) =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", email: `ana.${randomUUID().slice(0, 6)}@example.test` }).select("id").single(), "make a contact").id;
const linkIn = (body: string) => /http:\/\/app\.example\.test\/i\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? null;
const draftOf = (c: number, ana: number, over: Partial<InvoiceDraftInput> = {}): InvoiceDraftInput => ({
  client_id: c,
  contact_id: ana,
  lines: [{ description: "Kitchen remodel, phase 1", quantity: "1", price: "3,000", taxable: false }],
  discount_kind: "none",
  discount_value: "",
  coupon_code: "",
  tax_labels: [],
  tax_inclusive: false,
  due_on: "",
  title: "Invoice",
  ...over,
});
async function drain() {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
}
const quiet = { error: () => {} };

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", randomBytes(32).toString("hex"));
  stripe = await startStripeMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  await drain();
});
afterEach(() => {
  fakes.email = null;
});
afterAll(async () => {
  await fx?.cleanup();
  await stripe?.close();
  vi.unstubAllEnvs();
});

test("an owner splits an invoice into a 30% deposit and two payments: each its own Stripe invoice, one email, and the invoice is paid when every payment is", async () => {
  const shop = await stripeShop("Split");
  const ana = await contact(shop.c);
  session.client = owner.client;
  const plan = { kind: "split" as const, deposit: "30", count: "2", first_due: today(), every_days: "30" };
  const saved = await saveInvoiceDraft(draftOf(shop.c, ana, { plan }));
  if (!saved.ok) throw new Error(saved.error);
  expect(ok(await admin.from("invoices").select("split_plan, due_on").eq("id", saved.data.id).single(), "read the draft")).toEqual({
    split_plan: { deposit_bp: 3000, count: 2, first_due: today(), every_days: 30 },
    due_on: null,
  });
  // a split that leaves a payment under a cent is refused in words
  expect(await saveInvoiceDraft(draftOf(shop.c, ana, { lines: [{ description: "Tiny", quantity: "1", price: "0.02", taxable: false }], plan: { ...plan, deposit: "", count: "3" } }))).toMatchObject({
    ok: false,
    fieldErrors: { plan: "Each payment must be at least $0.01. Use fewer payments." },
  });

  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true, data: { status: "sent" } });
  // the database split it as the editor showed it
  const expected = splitInstallments(300_000, { deposit: { percent_bp: 3000 }, count: 2, firstDue: today(), everyDays: 30 });
  const parts = ok(
    await admin.from("invoices").select("id, installment_seq, total_cents, due_on, status, sent_at, provider_invoice_id, hosted_url, description").eq("installment_of", saved.data.id).order("installment_seq"),
    "read the payments",
  );
  expect(parts.map((p) => [p.installment_seq, p.due_on, p.total_cents])).toEqual(expected.map((r) => [r.seq, r.due_on, r.amount_cents]));
  expect(parts.map((p) => p.description)).toEqual([`Deposit on ${saved.data.number}`, `Payment 2 of 3 on ${saved.data.number}`, `Payment 3 of 3 on ${saved.data.number}`]);
  for (const part of parts) expect(part).toMatchObject({ status: "open", sent_at: expect.any(String), hosted_url: expect.stringMatching(/^https:\/\//) });
  // each payment is its own Stripe invoice, for its own amount
  expect(shop.onStripe().map((i) => i.amount_due ?? 0).sort((a, b) => a - b)).toEqual([90_000, 105_000, 105_000]);
  expect(new Set(parts.map((p) => p.provider_invoice_id)).size).toBe(3);
  expect(ok(await admin.from("invoices").select("status, sent_at, due_on").eq("id", saved.data.id).single(), "read the parent")).toMatchObject({ status: "open", due_on: null });

  // one email: the plan in words and the invoice's own page, which lists the payments with their Pay buttons
  expect(email.sent).toHaveLength(1);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${today()}T00:00:00Z`));
  expect(email.sent[0]!.body).toContain(`$3,000.00 in 3 payments; the first, $900.00, is due ${day}.`);
  const view = ok(await admin.rpc("invoice_view", { p_token: linkIn(email.sent[0]!.body)!, p_record: false }), "read the page") as { installments: { amount_cents: number; pay_url: string | null }[] };
  expect(view.installments.map((p) => [p.amount_cents, p.pay_url?.startsWith("https://")])).toEqual([[90_000, true], [105_000, true], [105_000, true]]);
  // each payment is sent, so each has its own reminder (invoice.sent)
  expect(fx.automationEventRows({ id: shop.c }).filter((e) => e.kind === "invoice.sent")).toHaveLength(4);

  // paid one by one at Stripe: part paid until the last, then paid, once
  const db = scopedDb(admin, shop.c);
  const pay = (part: (typeof parts)[number]) =>
    db.rpc("payment_record", { p_event: { provider: "stripe", type: "succeeded", providerPaymentId: sid("pi"), providerInvoiceId: part.provider_invoice_id, amountCents: part.total_cents, method: "card", occurredAt: new Date().toISOString() } });
  expect((await pay(parts[0]!)).error).toBeNull();
  expect(ok(await admin.from("invoices").select("status, amount_paid_cents").eq("id", saved.data.id).single(), "read the parent")).toEqual({ status: "partially_paid", amount_paid_cents: 90_000 });
  expect((await pay(parts[1]!)).error).toBeNull();
  expect((await pay(parts[2]!)).error).toBeNull();
  expect(ok(await admin.from("invoices").select("status, amount_paid_cents").eq("id", saved.data.id).single(), "read the parent")).toEqual({ status: "paid", amount_paid_cents: 300_000 });
  expect(fx.automationEventRows({ id: shop.c }).filter((e) => e.kind === "invoice.paid")).toHaveLength(4); // each payment, then the invoice once
});

test("Stripe's hosted invoice shows the invoice's lines, discount, coupon and taxes as its items, adding up to the total", async () => {
  const shop = await stripeShop("Items");
  const ana = await contact(shop.c);
  session.client = owner.client;
  expect(await saveTaxRates({ client_id: shop.c, rates: [{ label: "State", rate: "8.875" }, { label: "City", rate: "1" }] })).toMatchObject({ ok: true });
  expect(await saveCoupon({ client_id: shop.c, code: "SAVE5", kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" })).toMatchObject({ ok: true });
  const saved = await saveInvoiceDraft(
    draftOf(shop.c, ana, {
      lines: [
        { description: "Furnace tune-up", quantity: "2", price: "150", taxable: true },
        { description: "Air filter", quantity: "1", price: "25.00", taxable: false },
      ],
      discount_kind: "percent",
      discount_value: "10",
      coupon_code: "SAVE5",
      tax_labels: ["State", "City"],
    }),
  );
  if (!saved.ok) throw new Error(saved.error);
  fakes.email = fakeEmail().sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const [hosted] = shop.onStripe();
  expect(hosted!.items).toEqual([
    { description: "Furnace tune-up", amount: 30_000, quantity: 2 },
    { description: "Air filter", amount: 2_500, quantity: 1 },
    { description: "Discount 10%", amount: -3_250, quantity: 1 },
    { description: "Coupon SAVE5", amount: -500, quantity: 1 },
    { description: "State 8.875%", amount: 2_355, quantity: 1 },
    { description: "City 1%", amount: 265, quantity: 1 },
  ]);
  expect(hosted!.amount_due).toBe(31_370);
});

test("voiding a split invoice voids each of its payments at Stripe and here; one payment alone is never voided", async () => {
  const shop = await stripeShop("Void split");
  const ana = await contact(shop.c);
  session.client = owner.client;
  const saved = await saveInvoiceDraft(draftOf(shop.c, ana, { plan: { kind: "split", deposit: "", count: "2", first_due: addDays(today(), 7), every_days: "14" } }));
  if (!saved.ok) throw new Error(saved.error);
  fakes.email = fakeEmail().sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const parts = ok(await admin.from("invoices").select("id").eq("installment_of", saved.data.id).order("installment_seq"), "read the payments");
  expect(parts).toHaveLength(2);
  expect(await voidInvoice({ invoice_id: parts[0]!.id })).toEqual({ ok: false, error: "This is one payment of an invoice paid in parts. Change, send or void that invoice instead." });
  expect(await voidInvoice({ invoice_id: saved.data.id })).toEqual({ ok: true, data: { id: saved.data.id } });
  expect(ok(await admin.from("invoices").select("status").or(`id.eq.${saved.data.id},installment_of.eq.${saved.data.id}`), "read them").map((r) => r.status)).toEqual(["void", "void", "void"]);
  expect(shop.onStripe().map((i) => i.status)).toEqual(["void", "void"]);
});

test("a funding client's payment plan is sent by email only, never by text", async () => {
  const c = await client("Funding plan", "funding");
  const ana = await contact(c);
  ok(await admin.from("contacts").update({ phone: "+13125550142" }).eq("id", ana).select("id"), "give Ana a phone");
  session.client = owner.client;
  const saved = await saveInvoiceDraft(draftOf(c, ana, { plan: { kind: "split", deposit: "30", count: "2", first_due: today(), every_days: "30" } }));
  if (!saved.ok) throw new Error(saved.error);
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "sms", request_id: randomUUID() })).toEqual({ ok: false, error: "A payment plan or a repeating invoice of this client is sent by email." });
  expect(ok(await admin.from("invoices").select("id").eq("installment_of", saved.data.id), "read the payments")).toEqual([]); // nothing was split
});

test("a recurring invoice issues on its day and its reminder goes 3 days before due", async () => {
  const c = await client("Repeat");
  const ana = await contact(c);
  session.client = owner.client;
  // the first one is due in 10 days and sent now; the next ones each month, sent 4 days before they are due
  const first = addDays(today(), 10);
  const plan = { kind: "repeat" as const, frequency: "monthly" as const, interval: "1", ends: "after" as const, max_count: "3", ends_on: "", send_days_before: "4" };
  const saved = await saveInvoiceDraft(draftOf(c, ana, { lines: [{ description: "Lawn care", quantity: "1", price: "80", taxable: false }], due_on: first, plan }));
  if (!saved.ok) throw new Error(saved.error);
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const rule = ok(await admin.from("recurring_invoices").select("id, active, issued_count, next_issue_on, anchor_on, max_count, send_days_before").eq("source_invoice_id", saved.data.id).single(), "read the rule");
  const second = issueDate({ frequency: "monthly", interval: 1, anchor: first }, 1);
  expect(rule).toMatchObject({ active: true, issued_count: 1, next_issue_on: second, anchor_on: first, max_count: 3, send_days_before: 4 });
  expect(superuserQuery("select private.recurring_invoice_sweep() as n")).toEqual([{ n: 0 }]); // not its day yet

  // its day comes: the next one is due in 4 days, so it is made today, on the client's local date, and the engine sends it by email
  ok(await admin.from("recurring_invoices").update({ next_issue_on: addDays(today(), 4) }).eq("id", rule.id).select("id"), "bring its day to today");
  expect(superuserQuery("select private.recurring_invoice_sweep() as n")).toEqual([{ n: 1 }]);
  expect(superuserQuery("select private.recurring_invoice_sweep() as n")).toEqual([{ n: 0 }]); // once per period
  const issued = ok(await admin.from("invoices").select("id, number, status, total_cents, due_on, recurring_seq").eq("recurring_invoice_id", rule.id).single(), "read the new invoice");
  expect(issued).toMatchObject({ status: "draft", total_cents: 8_000, due_on: addDays(today(), 4), recurring_seq: 2 });
  expect(fx.automationEvents({ id: c }, "invoice.created")).toBe(1);

  // the invoice reminders template, on
  const template = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.invoice_reminders!.definition as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, { id: c }, template);
  email.sent.length = 0;
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(ok(await admin.from("invoices").select("status, sent_at").eq("id", issued.id).single(), "read it")).toMatchObject({ status: "open", sent_at: expect.any(String) });
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.subject).toBe(`Invoice ${issued.number} from ${ok(await admin.from("clients").select("name").eq("id", c).single(), "the name").name}`);

  // invoice.sent starts its reminder, which waits until 3 days before it is due, at 9:00 on the client's clock
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  const run = ok(await admin.from("enrollments").select("id, status, next_run_at, subject_id").eq("workflow_id", workflowId).eq("subject_id", issued.id).single(), "read the reminder's run");
  // C238 (after C237): 9:00 on the client's clock three calendar days before the due day, whatever daylight-saving change lies between
  // (Oct 28 to Nov 1, 2026 in Chicago, say)
  const at = superuserQuery(`select to_char(next_run_at at time zone '${ZONE}', 'YYYY-MM-DD HH24:MI') as at from public.enrollments where id = ${run.id}`) as { at: string }[];
  expect(at[0]!.at).toBe(`${addDays(today(), 1)} 09:00`); // due in 4 days, less 3
  // then: the reminder goes, with the invoice's own page
  email.sent.length = 0;
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", run.id).select("id"), "make it due");
  const until = ((superuserQuery(`select (wait ->> 'until') as until from public.enrollments where id = ${run.id}`) as { until: string }[])[0]!.until);
  await tick({ providers: { email: email.sender }, log: quiet, now: () => Date.parse(until) + 60_000 });
  expect(email.sent.map((m) => m.subject)).toEqual([`Invoice ${issued.number} is due soon`]);
  expect(linkIn(email.sent[0]!.body)).not.toBeNull();
});

// A job-estimate client's Sales and Delivery pipelines, a deal in Sales, a fake link provider (each call recorded) and the fake email.
async function jobShop(name: string, value: number) {
  const c = await client(name, "hvac");
  const ana = await contact(c);
  const pipe = async (key: string, stages: [string, "open" | "won" | "lost"][]) => {
    const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key, name: key }).select("id").single(), "a pipeline").id;
    const made = ok(
      await admin.from("pipeline_stages").insert(stages.map(([k, kind], i) => ({ client_id: c, pipeline_id: pipeline, key: k, name: k, kind, position: i + 1 }))).select("id, key"),
      "its stages",
    );
    return { pipeline, stage: (k: string) => made.find((s) => s.key === k)!.id };
  };
  const sales = await pipe("sales", [["estimate_sent", "open"], ["won", "won"]]);
  const delivery = await pipe("delivery", [["scheduled", "open"], ["completed", "open"], ["invoiced", "open"], ["paid", "won"]]);
  const job = ok(await admin.from("opportunities").insert({ client_id: c, pipeline_id: sales.pipeline, stage_id: sales.stage("estimate_sent"), contact_id: ana, name: "Furnace", value_cents: value }).select("id").single(), "a deal").id;
  const links: { cents: number; key: string }[] = [];
  const provider: PaymentProvider = {
    key: "stripe",
    async createLink(_ctx, input, key) {
      links.push({ cents: input.amountCents, key });
      const id = `plink_${links.length}`;
      return { providerInvoiceId: id, url: `https://pay.example.test/${id}` };
    },
    async parseWebhook() {
      return null;
    },
  };
  const payments: PaymentRegistry = { forClient: async () => provider };
  const email = fakeEmail();
  const ticks = async (n = 2) => {
    await drain();
    for (let i = 0; i < n; i++) await tick({ providers: { email: email.sender, payments }, log: quiet });
  };
  const template = (key: "deposit_on_won" | "payment_link_on_complete") => loadAllPacks().find((p) => p.key === "hvac")!.workflows![key]!.definition as WorkflowDefinition;
  const pay = (providerInvoiceId: string, cents: number) =>
    scopedDb(admin, c).rpc("payment_record", { p_event: { provider: "stripe", type: "succeeded", providerPaymentId: sid("pi"), providerInvoiceId, amountCents: cents, method: "card", occurredAt: new Date().toISOString() } });
  return { c, ana, sales, delivery, job, links, email, ticks, template, pay };
}

// Task 35 review I-3: the Delivery job carries what is left to pay (the deal's value less what it collected), so the completion link bills
// the balance, never the deposit again.
test("a $3,000 job with a paid 30% deposit is Scheduled at $2,100, and its completion link is $2,100", async () => {
  const s = await jobShop("Deposit", 300_000);
  // Task 100b: the deposit is the client's setting (30% here), in a state with no deposit cap
  ok(await admin.from("payment_settings").upsert({ client_id: s.c, deposit_percent_bp: 3000, deposit_state: "TX" }, { onConflict: "client_id" }).select("client_id"), "set the deposit");
  const { workflowId } = await publishWorkflow(fx, { id: s.c }, s.template("deposit_on_won"));
  await publishWorkflow(fx, { id: s.c }, s.template("payment_link_on_complete"));

  ok(await admin.from("opportunities").update({ stage_id: s.sales.stage("won"), status: "won" }).eq("id", s.job).select("id"), "win the job");
  await s.ticks();
  expect(s.links.map((l) => l.cents)).toEqual([90_000]); // 30% of $3,000.00
  expect(s.email.sent.map((m) => m.body)).toEqual([expect.stringContaining("https://pay.example.test/plink_1")]);
  expect(ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).single(), "read the run").status).toBe("active"); // waiting for the payment

  // the deposit is paid: the run goes on and the job is on the Delivery board, at what is left to pay
  expect((await s.pay("plink_1", 90_000)).error).toBeNull();
  await s.ticks();
  const jobs = ok(await admin.from("opportunities").select("id, name, stage_id, contact_id, value_cents").eq("client_id", s.c).eq("pipeline_id", s.delivery.pipeline), "read the Delivery board");
  expect(jobs).toEqual([{ id: expect.any(Number), name: "Ana job", stage_id: s.delivery.stage("scheduled"), contact_id: s.ana, value_cents: 210_000 }]);
  expect(ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).single(), "read the run").status).toBe("completed");

  // the job is done: its link is the balance
  ok(await admin.from("opportunities").update({ stage_id: s.delivery.stage("completed") }).eq("id", jobs[0]!.id).select("id"), "complete the job");
  await s.ticks();
  expect(s.links.map((l) => l.cents)).toEqual([90_000, 210_000]);
});

// Task 35 review I-1: a payment that wins the deal (payment_effects moves it to won) must not ask the customer for a deposit on top.
test("a deal won by its paid invoice gets no deposit link", async () => {
  const s = await jobShop("Paid first", 300_000);
  const { workflowId } = await publishWorkflow(fx, { id: s.c }, s.template("deposit_on_won"));
  ok(
    await admin.from("invoices").insert({ client_id: s.c, contact_id: s.ana, opportunity_id: s.job, provider: "stripe", provider_invoice_id: "in_paid_first", status: "open", total_cents: 300_000 }).select("id"),
    "an invoice on the deal",
  );
  expect((await s.pay("in_paid_first", 300_000)).error).toBeNull();
  expect(ok(await admin.from("opportunities").select("status").eq("id", s.job).single(), "read the deal").status).toBe("won"); // the payment won it
  await s.ticks();
  expect(s.links).toEqual([]);
  expect(s.email.sent).toEqual([]);
  const run = ok(await admin.from("enrollments").select("id, status").eq("workflow_id", workflowId).single(), "read the run");
  expect(run.status).toBe("completed");
  const lines = superuserQuery(`select reason_code from public.enrollment_events where enrollment_id = ${run.id} and reason_code is not null`) as { reason_code: string }[];
  expect(lines.map((l) => l.reason_code)).toEqual(["DEPOSIT_NOT_NEEDED"]); // said in words in the run's history
});

// Task 35 review M-2, M-3: a repeat is never sent a whole period (or more) ahead, which would make several invoices at once, and never
// starts in the past, which would bill the back periods.
test("a repeat is not sent a whole period ahead, nor started before today", async () => {
  const c = await client("Repeat rules");
  const ana = await contact(c);
  session.client = owner.client;
  const repeat = { kind: "repeat" as const, frequency: "weekly" as const, interval: "1", ends: "never" as const, max_count: "", ends_on: "", send_days_before: "7" };
  expect(await saveInvoiceDraft(draftOf(c, ana, { due_on: addDays(today(), 10), plan: repeat }))).toMatchObject({
    ok: false,
    fieldErrors: { "plan.send_days_before": "Send each one fewer than 7 days before it is due: it repeats every 7 days." },
  });
  expect(await saveInvoiceDraft(draftOf(c, ana, { due_on: addDays(today(), -1), plan: { ...repeat, send_days_before: "3" } }))).toMatchObject({
    ok: false,
    fieldErrors: { due_on: "Choose a first due date from today on." },
  });
  expect(await saveInvoiceDraft(draftOf(c, ana, { due_on: today(), plan: { ...repeat, send_days_before: "6" } }))).toMatchObject({ ok: true });
});

// Task 35 review M-5: a queued repeating invoice voided before Trifecta sends it leaves the queue quietly.
test("a repeating invoice voided before it is sent leaves the queue, and nobody is told to send it", async () => {
  const c = await client("Voided repeat");
  const ana = await contact(c);
  session.client = owner.client;
  const saved = await saveInvoiceDraft(
    draftOf(c, ana, { due_on: addDays(today(), 3), plan: { kind: "repeat", frequency: "monthly", interval: "1", ends: "never", max_count: "", ends_on: "", send_days_before: "3" } }),
  );
  if (!saved.ok) throw new Error(saved.error);
  fakes.email = fakeEmail().sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const rule = ok(await admin.from("recurring_invoices").select("id").eq("source_invoice_id", saved.data.id).single(), "read the rule");
  ok(await admin.from("recurring_invoices").update({ next_issue_on: addDays(today(), 3) }).eq("id", rule.id).select("id"), "bring its day to today");
  expect(superuserQuery("select private.recurring_invoice_sweep() as n")).toEqual([{ n: 1 }]);
  const issued = ok(await admin.from("invoices").select("id").eq("recurring_invoice_id", rule.id).single(), "read the new invoice");
  expect(await voidInvoice({ invoice_id: issued.id })).toEqual({ ok: true, data: { id: issued.id } });
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(superuserQuery(`select count(*)::int as n from private.invoice_send_queue where invoice_id = ${issued.id}`)).toEqual([{ n: 0 }]);
  expect(ok(await admin.from("notifications").select("text").eq("client_id", c), "read the alerts")).toEqual([]);
});

// Re-review N-2: a repeat draft saved earlier and sent after its first due date passed would bill the periods gone by; it is refused
// before anything is made.
test("a repeat whose first due date has passed is not sent until it is changed", async () => {
  const c = await client("Old repeat");
  const ana = await contact(c);
  session.client = owner.client;
  const saved = await saveInvoiceDraft(
    draftOf(c, ana, { due_on: today(), plan: { kind: "repeat", frequency: "monthly", interval: "1", ends: "never", max_count: "", ends_on: "", send_days_before: "3" } }),
  );
  if (!saved.ok) throw new Error(saved.error);
  ok(await admin.from("invoices").update({ due_on: addDays(today(), -40) }).eq("id", saved.data.id).select("id"), "the draft grows old");
  fakes.email = fakeEmail().sender;
  const refused = { ok: false, error: "The first due date has passed. Change it, then send." };
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toEqual(refused);
  expect(await markInvoiceSent({ invoice_id: saved.data.id })).toEqual(refused);
  expect(ok(await admin.from("recurring_invoices").select("id").eq("source_invoice_id", saved.data.id), "read the rules")).toEqual([]);
  expect(ok(await admin.from("invoices").select("status").eq("id", saved.data.id).single(), "read it").status).toBe("draft");
});

// Re-review N-3: a paid late fee is not part of the job's price, so it does not lower the balance a new deal carries.
test("the deal's balance leaves out late fees", async () => {
  const c = await client("Balance");
  const ana = await contact(c);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline, key: "won", name: "Won", kind: "won", position: 1 }).select("id").single(), "a stage").id;
  const job = ok(await admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline, stage_id: stage, contact_id: ana, name: "Job", value_cents: 300_000 }).select("id").single(), "a deal").id;
  const deposit = ok(await admin.from("invoices").insert({ client_id: c, contact_id: ana, opportunity_id: job, provider: "manual", status: "paid", total_cents: 90_000, amount_paid_cents: 90_000 }).select("id").single(), "a paid deposit").id;
  ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, opportunity_id: job, provider: "manual", status: "paid", total_cents: 2_500, amount_paid_cents: 2_500, parent_invoice_id: deposit, late_fee_seq: 1 }).select("id"),
    "a paid late fee on it",
  );
  const loaded = await loadRecord(scopedDb(admin, c), { subject_type: "opportunity", subject_id: job, contact_id: ana, workflow_id: 0 }, "create_deal", { value: "deal_balance" }, { timezone: ZONE, packKey: "hvac" });
  expect(loaded).toEqual({ ok: true, record: { timezone: ZONE, balance: 210_000 } });
});

// A repeating invoice sent by the owner, and its next one made today by the hourly sweep for the engine to send: that one's id.
async function nextRepeat(c: number, ana: number, over: Partial<InvoiceDraftInput> = {}): Promise<number> {
  session.client = owner.client;
  const plan = { kind: "repeat" as const, frequency: "monthly" as const, interval: "1", ends: "never" as const, max_count: "", ends_on: "", send_days_before: "4" };
  const saved = await saveInvoiceDraft(draftOf(c, ana, { due_on: addDays(today(), 10), plan, ...over }));
  if (!saved.ok) throw new Error(saved.error);
  fakes.email = fakeEmail().sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const rule = ok(await admin.from("recurring_invoices").select("id").eq("source_invoice_id", saved.data.id).single(), "read the rule");
  ok(await admin.from("recurring_invoices").update({ next_issue_on: addDays(today(), 4) }).eq("id", rule.id).select("id"), "bring its day to today");
  expect(superuserQuery("select private.recurring_invoice_sweep() as n")).toEqual([{ n: 1 }]);
  return ok(await admin.from("invoices").select("id").eq("recurring_invoice_id", rule.id).single(), "read the new invoice").id;
}
// Another tab's save has just recorded this coupon's use on the invoice (it is about to put the coupon on): the coupon's id.
async function recordUse(c: number, ana: number, invoiceId: number, code: string, max = ""): Promise<number> {
  session.client = owner.client;
  const coupon = await saveCoupon({ client_id: c, code, kind: "fixed", value: "5", max_redemptions: max, limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!coupon.ok) throw new Error(coupon.error);
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${coupon.data.id}, ${ana}, ${invoiceId}) returning id`);
  return coupon.data.id;
}
const usesOn = async (invoiceId: number) => ok(await admin.from("coupon_redemptions").select("coupon_id").eq("invoice_id", invoiceId), "read the uses");

// Task C134 (re-review R-2, concern 1): the engine's send of a repeating invoice's next one claims the draft and sends the row it claimed. A
// member's save that lands between the engine's read and its claim (the default provider is looked up in between) is what Stripe, the email
// and the row say; on Manual too. A refused Manual send lets the claim go, so the draft can still be changed.
test("the engine's repeating send works from the row it claimed: Stripe, the email and the row carry a save made meanwhile", async () => {
  for (const onStripe of [true, false]) {
    const shop = onStripe ? await stripeShop("Repeat saved meanwhile") : { c: await client("Manual repeat saved meanwhile"), onStripe: () => [] };
    const ana = await contact(shop.c);
    const issued = await nextRepeat(shop.c, ana, { lines: [{ description: "Lawn care", quantity: "1", price: "80", taxable: false }] });
    await recordUse(shop.c, ana, issued, "STRAY5"); // a member's save used it and lost the race for the row: the send keeps no use of it
    let done = false;
    const payments: PaymentRegistry = {
      forClient: async (db, pack) => {
        if (!done) {
          done = true;
          superuserQuery(
            `update public.invoices set lines = '[{"description":"Lawn care and edging","quantity":1,"unit_cents":9500,"taxable":false}]'::jsonb, subtotal_cents = 9500, total_cents = 9500, description = 'Lawn care and edging' where id = ${issued} returning id`,
          );
        }
        return paymentRegistry.forClient(db, pack);
      },
    };
    const email = fakeEmail();
    await tick({ providers: { email: email.sender, payments }, log: quiet });
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.body).toContain("for Lawn care and edging: $95.00");
    if (onStripe) expect(shop.onStripe().map((i) => i.amount_due)).toEqual([8_000, 9_500]);
    expect(ok(await admin.from("invoices").select("status, total_cents").eq("id", issued).single(), "read it")).toEqual({ status: "open", total_cents: 9_500 });
    expect(await usesOn(issued)).toEqual([]);
  }

  // refused (the contact has no email address): the owners are told, the claim is let go, and another tab's just-recorded use is left
  // alone (fix round 1, M-1)
  const c = await client("Manual repeat refused");
  const ana = await contact(c);
  const issued = await nextRepeat(c, ana);
  const kept = await recordUse(c, ana, issued, "KEEP5");
  ok(await admin.from("contacts").update({ email: null }).eq("id", ana).select("id"), "the contact's email is taken off");
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", issued).single(), "read it")).toEqual({ status: "draft", provider_tried_at: null });
  expect(await usesOn(issued)).toEqual([{ coupon_id: kept }]);
});

// C134 fix round 1 (M-2): the engine's Stripe send frees stray uses only once hostInvoice returned. A provider call that finds no
// connection lets the draft go (nothing reached Stripe): another tab's save then puts its coupon on, still with the coupon's one use.
test("the engine's Stripe send that finds no connection lets the draft go with another tab's coupon use kept", async () => {
  const shop = await stripeShop("Repeat with no connection at the call");
  const ana = await contact(shop.c);
  const issued = await nextRepeat(shop.c, ana);
  const once = await recordUse(shop.c, ana, issued, "ONCE5", "1");
  const payments: PaymentRegistry = {
    forClient: async () => ({
      ...stripeProvider,
      createInvoice: async () => {
        throw new ProviderError("CONNECTION_MISSING", 400, false, null); // the connection was removed after the engine looked
      },
    }),
  };
  const email = fakeEmail();
  await tick({ providers: { email: email.sender, payments }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", issued).single(), "read it")).toEqual({ status: "draft", provider_tried_at: null });
  expect(
    superuserQuery(
      `update public.invoices set coupon_id = ${once}, coupon_code = 'ONCE5', coupon_cents = 500, total_cents = total_cents - 500 where id = ${issued} and status = 'draft' and provider_tried_at is null returning id`,
    ),
  ).toHaveLength(1);
  expect(ok(await admin.from("coupon_redemptions").select("invoice_id").eq("coupon_id", once), "read the coupon's uses")).toEqual([{ invoice_id: issued }]);
});

// Task C164 (C147): the engine's Manual send that stops before its message (the link cannot be made) lets its claim go, so after its last
// try the owners can still change the draft; nothing went.
test("the engine's Manual send that stops before its message lets the draft go", async () => {
  const c = await client("Repeat with no link");
  const ana = await contact(c);
  const issued = await nextRepeat(c, ana);
  const secret = process.env.LINK_TOKEN_SECRET!;
  vi.stubEnv("LINK_TOKEN_SECRET", "");
  const email = fakeEmail();
  try {
    await tick({ providers: { email: email.sender }, log: quiet });
  } finally {
    vi.stubEnv("LINK_TOKEN_SECRET", secret);
  }
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", issued).single(), "read it")).toEqual({ status: "draft", provider_tried_at: null });
});

// Task C164 (C144, C134 review N-3): a draft the engine started on Stripe is never finished on another provider after the default changed
// (Send refuses it the same way): nothing is sent, and the owners are told.
test("the engine never finishes a draft started on another provider than the default", async () => {
  const shop = await stripeShop("Repeat after a switch");
  const ana = await contact(shop.c);
  const issued = await nextRepeat(shop.c, ana);
  superuserQuery(`update public.invoices set provider = 'stripe', provider_tried_at = now() where id = ${issued} returning id`); // cut off at Stripe
  ok(await admin.from("payment_settings").update({ default_provider: "manual" }).eq("client_id", shop.c).select("client_id"), "make Manual the default");
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("invoices").select("status, provider, sent_at").eq("id", issued).single(), "read it")).toEqual({ status: "draft", provider: "stripe", sent_at: null });
  expect(superuserQuery(`select count(*)::int as n from private.invoice_send_queue where invoice_id = ${issued}`)).toEqual([{ n: 0 }]);
});

// Task C166 (Ruling EN343, option A): a member's Send of the engine's draft in flight holds a lease. The engine sends nothing and waits
// until the lease ends (not counted as a try); once it lapsed (the member's send stopped after its email), the engine finishes the draft
// under the member's request id, so the customer is not emailed again.
test("the engine waits for a member's send in flight, then finishes it under that send's request id with no second email", async () => {
  const c = await client("Repeat sent by a member meanwhile");
  const ana = await contact(c);
  const issued = await nextRepeat(c, ana);
  const request = randomUUID();
  superuserQuery(`update public.invoices set provider_tried_at = now(), claim_until = now() + interval '15 minutes', claim_request_id = '${request}' where id = ${issued} returning id`);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(superuserQuery(`select q.tries, q.lease_until = i.claim_until as waits from private.invoice_send_queue q join public.invoices i on i.id = q.invoice_id where q.invoice_id = ${issued}`)).toEqual([{ tries: 0, waits: true }]);

  // the member's email went, then its process stopped: the lease lapses
  superuserQuery(`insert into public.messages (client_id, contact_id, channel, direction, purpose, status, body, request_id) values (${c}, ${ana}, 'email', 'out', 'transactional', 'sent', 'Invoice', '${request}') returning id`);
  superuserQuery(`update public.invoices set claim_until = now() - interval '1 second' where id = ${issued} returning id`);
  superuserQuery(`update private.invoice_send_queue set lease_until = now() - interval '1 second' where invoice_id = ${issued} returning invoice_id`);
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("invoices").select("status, sent_at").eq("id", issued).single(), "read it")).toEqual({ status: "open", sent_at: expect.any(String) });
  expect(superuserQuery(`select count(*)::int as n from private.invoice_send_queue where invoice_id = ${issued}`)).toEqual([{ n: 0 }]);
});

// Task C166 re-review I-1: the engine's own lease, left by a try the route stopped, is waited for until it ends, and that wait is no try:
// the owners are not told while it lives, and once it lapsed the engine finishes the draft under its own request id (a message that went
// is not sent again).
test("the engine waits for its own lease left by a stopped try, never gives up during it, then finishes with no second email", async () => {
  const c = await client("Repeat stopped by the route");
  const ana = await contact(c);
  const issued = await nextRepeat(c, ana);
  superuserQuery(`update public.invoices set provider_tried_at = now(), claim_until = now() + interval '15 minutes', claim_request_id = '${requestId(issued)}' where id = ${issued} returning id`);
  // the stopped try's email went
  superuserQuery(`insert into public.messages (client_id, contact_id, channel, direction, purpose, status, body, request_id) values (${c}, ${ana}, 'email', 'out', 'transactional', 'sent', 'Invoice', '${requestId(issued)}') returning id`);
  const email = fakeEmail();
  for (let i = 0; i < 3; i++) {
    superuserQuery(`update private.invoice_send_queue set lease_until = now() - interval '1 second' where invoice_id = ${issued} returning invoice_id`);
    await tick({ providers: { email: email.sender }, log: quiet });
  }
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("notifications").select("text").eq("client_id", c), "read the alerts")).toEqual([]);
  expect(superuserQuery(`select q.lease_until = i.claim_until as waits from private.invoice_send_queue q join public.invoices i on i.id = q.invoice_id where q.invoice_id = ${issued}`)).toEqual([{ waits: true }]);

  // the lease lapsed: the engine finishes it under its own request id
  superuserQuery(`update public.invoices set claim_until = now() - interval '1 second' where id = ${issued} returning id`);
  superuserQuery(`update private.invoice_send_queue set lease_until = now() - interval '1 second' where invoice_id = ${issued} returning invoice_id`);
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(ok(await admin.from("invoices").select("status, sent_at").eq("id", issued).single(), "read it")).toEqual({ status: "open", sent_at: expect.any(String) });
  expect(superuserQuery(`select count(*)::int as n from private.invoice_send_queue where invoice_id = ${issued}`)).toEqual([{ n: 0 }]);
  expect(ok(await admin.from("notifications").select("text").eq("client_id", c), "read the alerts")).toEqual([]);
});
