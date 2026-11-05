// Subscriptions (engine Task 37), end to end against the local Supabase and the Stripe mock (tests/integration/mocks/stripe.ts; nothing
// reaches Stripe): the mirror from the connected account's subscription events, the renewal reminder 3 days ahead, "Cancel the
// subscription" once per subscription (and the plan change that ends the old plan), "Try the payment again" (Stripe pays the open invoice
// with the step's idempotency key; a provider without an off-session retry gets its pay link again, by email for a funding client), and
// the failed-payment template from the failure to the recovery. Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST } from "@/app/api/hooks/stripe/connect/[hookKey]/route";
import { cancelSubscription } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { STRIPE_API_VERSION } from "@/lib/connectors/stripe/spec";
import type { Json } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { cancelRequestKey } from "@/lib/payments/subscriptions";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";
import { startStripeMock, type StripeMock } from "./mocks/stripe";

const admin = localAdmin();
const APP = "https://app.example.test";
const SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const PATH_KEY = randomBytes(24).toString("base64url"); // Task 92 (C06): STRIPE_WEBHOOK_PATH_KEY
const ZONE = "America/Chicago";
const DAY = 86_400_000;
const signer = new Stripe("sk_test_signer_only", { apiVersion: STRIPE_API_VERSION }); // signs test events; makes no request
const quiet = { error: () => {} };
const membership = loadAllPacks().find((p) => p.key === "membership")!;
const template = (key: string) => membership.workflows![key]!.definition as WorkflowDefinition;
let stripe: StripeMock;
let fx: Fixture;
let owner: Member;

const sid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
const event = (type: string, object: Record<string, unknown>, account: string) => ({
  id: sid("evt"), object: "event", api_version: STRIPE_API_VERSION, created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1, request: null, type,
  data: { object }, account,
});
const deliver = async (e: object) => {
  const payload = JSON.stringify(e);
  const res = await POST(new Request(`${APP}/api/hooks/stripe/connect/${PATH_KEY}`, { method: "POST", body: payload, headers: { "content-type": "application/json", "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } }), { params: Promise.resolve({ hookKey: PATH_KEY }) });
  expect(res.status).toBe(200);
};
const today = () => localDate(new Date(), ZONE);
// A zone where the hour now is between 12:00 and 18:59 (a text goes now; templates-sms.test.ts's helper).
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const openZone = () => ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 18)!;

async function client(name: string, packKey: string | null = null): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, pack_key: packKey }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
const contact = async (clientId: number, email = "ana@example.test") =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", email }).select("id").single(), "make a contact").id;
// A connected Stripe account for the client (the connection row as Connect Stripe leaves it; the mock knows the account), Stripe the default.
async function stripeShop(name: string) {
  const c = await client(name);
  const account = sid("acct");
  stripe.connected.add(account);
  ok(await admin.from("connections").insert({ client_id: c, provider: "stripe", status: "connected", account_ref: account, scopes: ["read_write"] }).select("id"), "connect Stripe");
  ok(await admin.from("payment_settings").upsert({ client_id: c, default_provider: "stripe" }, { onConflict: "client_id" }).select("client_id"), "Stripe by default");
  return { c, account };
}
// A subscription on the account: its customer (by email), one item, the period ending `days` from now; delivered as `type`.
// `started`: when it started at Stripe, in seconds (default: now, a new plan; I-2).
function subscription(account: string, email: string, days: number, over: Partial<{ status: string; cents: number; started: number; product: string }> = {}) {
  const customer = sid("cus");
  stripe.customers.set(customer, { id: customer, object: "customer", email, name: "Ana Lopez", account });
  const s = {
    id: sid("sub"), object: "subscription" as const, customer, status: over.status ?? "active", account, cancel_at_period_end: false, canceled_at: null, trial_end: null,
    description: "Gold membership", start_date: over.started ?? Math.floor(Date.now() / 1000),
    items: [{ ...stripe.item({}, over.cents ?? 4_900), current_period_end: Math.floor((Date.now() + days * DAY) / 1000), quantity: 1 }],
  };
  if (over.product) s.items[0]!.price.product = over.product; // Task 101: the plan's product
  stripe.subscriptions.set(s.id, s);
  return s;
}
const mirror = async (subId: string) => (await admin.from("subscriptions").select("*").eq("provider_subscription_id", subId).maybeSingle()).data;
const runsOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, node_id, error_code, wait, visit_no").eq("workflow_id", workflowId).order("id"), "read the runs");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks").map((t) => t.title);
const tagsOf = async (contactId: number) => ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read the tags").tags ?? [];
async function due(runId: number) {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  const w = (wait ?? {}) as Record<string, Json>;
  const past = new Date(Date.now() - 1_000).toISOString();
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: { ...w, ...("until" in w ? { until: past } : {}) } }).eq("id", runId).select("id"), "make the run due");
}
const sweep = () => (superuserQuery("select private.subscription_sweep() as n") as { n: number }[])[0]!.n;
const drain = async () => {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
};
const ticks = async (email: ReturnType<typeof fakeEmail>, n = 3) => {
  for (let i = 0; i < n; i++) await tick({ providers: { email: email.sender }, log: quiet });
};
const cancels = (subId: string) => stripe.requests.filter((r) => r.path === `/v1/subscriptions/${subId}` && (r.method === "DELETE" || (r.method === "POST" && r.form.cancel_at_period_end === "true")));
// The wait the run is in, in whole days from now (rounded).
const waitDays = async (runId: number) => {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  return Math.round((Date.parse((wait as { until: string }).until) - Date.now()) / DAY);
};

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("STRIPE_WEBHOOK_PATH_KEY", PATH_KEY);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-subscriptions-link-secret-0123456789");
  stripe = await startStripeMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  await drain(); // events left by earlier runs or the demo seed
});
beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await fx?.cleanup();
  await stripe?.close();
  vi.unstubAllEnvs();
});

test("the reminder goes 3 days before the renewal", async () => {
  const { c, account } = await stripeShop("Reminder gym");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("subscription_reminder"));
  const s = subscription(account, "ANA@example.test", 3.5);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const row = (await mirror(s.id))!;
  expect(row).toMatchObject({ client_id: c, contact_id: ana, status: "active", amount_cents: 4_900, interval: "month", description: "Gold membership" });
  // the renewal is 3 days ahead on the client's date (or 4, late in its day): the sweep emits once, the next hour nothing more
  const renews = row.next_charge_on as string;
  if (renews > addDays(today(), 3)) ok(await admin.from("subscriptions").update({ next_charge_on: addDays(today(), 3) }).eq("id", row.id).select("id"), "move the renewal");
  expect(sweep()).toBeGreaterThanOrEqual(1);
  expect(sweep()).toBe(0);
  await drain();
  const email = fakeEmail();
  await ticks(email);
  const day = new Date(`${addDays(today(), 3)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  expect(email.sent).toHaveLength(1); // the email is the record; the text after it is skipped (no texting here, and no email in its place)
  expect(email.sent[0]!.to).toBe("ana@example.test");
  expect(`${email.sent[0]!.subject} ${email.sent[0]!.body}`).toContain(day);
  // Task 100b: the amount, how often and how to cancel (California AB 2863)
  expect(email.sent[0]!.body).toContain("Amount: $49.00");
  expect(email.sent[0]!.body).toContain("How often: every month");
  expect(email.sent[0]!.body).toContain("To cancel or change your plan");
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed"]);
});

test("cancel at period end calls the provider once even when retried", async () => {
  const { c, account } = await stripeShop("Cancel gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 20);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_cancel01", kind: "subscription.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_cancel01", type: "action", kind: "payment.cancel_subscription", params: { at_period_end: true, which: "this" }, on_fail: { mode: "task" } }],
  };
  await drain(); // the created event above, before the workflow exists
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  // the first try's answer is lost after Stripe applied it: the retry carries the same Idempotency-Key, so Stripe applies it once
  stripe.failOn.push({ path: new RegExp(`^/v1/subscriptions/${s.id}$`), times: 1, lose: true });
  superuserQuery(`select private.engine_emit(${c}, 'subscription.created', 'contact', contact_id, contact_id, jsonb_build_object('match', jsonb_build_object('provider', 'stripe'), 'vars', jsonb_build_object('subscription_id', id::text))) from public.subscriptions where provider_subscription_id = '${s.id}'`);
  await drain();
  const email = fakeEmail();
  await ticks(email, 1);
  const [run] = await runsOf(workflowId);
  await due(run!.id);
  await ticks(email, 2);
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed"]);
  expect(cancels(s.id)).toHaveLength(2); // the lost try and its retry
  expect(new Set(cancels(s.id).map((r) => r.idempotencyKey)).size).toBe(1);
  expect(stripe.subscriptions.get(s.id)!.cancel_at_period_end).toBe(true);
  expect(await mirror(s.id)).toMatchObject({ status: "active", cancel_at_period_end: true });
  // another run for the same subscription (a person re-ran it, or a second event): Stripe is not called again
  const before = cancels(s.id).length;
  superuserQuery(`select private.engine_emit(${c}, 'subscription.created', 'contact', contact_id, contact_id, jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('subscription_id', id::text))) from public.subscriptions where provider_subscription_id = '${s.id}'`);
  await drain();
  await ticks(email, 2);
  expect(cancels(s.id)).toHaveLength(before);
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed", "completed"]);
  // audited as the system's
  expect(ok(await admin.from("audit_log").select("action, actor_user_id").eq("client_id", c).eq("action", "subscription.cancel"), "read the audit")).toEqual([
    { action: "subscription.cancel", actor_user_id: null },
  ]);
});

test("a new subscription for a contact with an active one of the same product cancels that one once, and no other plan", async () => {
  const { c, account } = await stripeShop("Upgrade gym");
  const ana = await contact(c);
  const old = subscription(account, "ana@example.test", 12, { cents: 2_900, started: Math.floor((Date.now() - 400 * DAY) / 1000), product: "prod_gold" });
  await deliver(event("customer.subscription.created", { id: old.id, object: "subscription" }, account));
  // Task 101: an older plan of another product (a towel service beside the membership) is not the plan an upgrade replaces
  const towels = subscription(account, "ana@example.test", 12, { cents: 900, started: Math.floor((Date.now() - 300 * DAY) / 1000), product: "prod_towels" });
  await deliver(event("customer.subscription.created", { id: towels.id, object: "subscription" }, account));
  // I-2: a plan mirrored before the upgrade but started at Stripe after it is not "older" (the order is Stripe's start, not ours)
  const later = subscription(account, "ana@example.test", 12, { cents: 1_900, started: Math.floor((Date.now() + 60_000) / 1000), product: "prod_gold" });
  await deliver(event("customer.subscription.created", { id: later.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("plan_change"));
  // an upgrade: the new plan starts incomplete (nothing yet), then active (subscription.created, once, however often Stripe says so)
  const upgrade = subscription(account, "ana@example.test", 30, { cents: 7_900, status: "incomplete", product: "prod_gold" });
  await deliver(event("customer.subscription.created", { id: upgrade.id, object: "subscription" }, account));
  await drain();
  expect(await runsOf(workflowId)).toEqual([]);
  upgrade.status = "active";
  for (let i = 0; i < 2; i++) await deliver(event("customer.subscription.updated", { id: upgrade.id, object: "subscription" }, account));
  await drain();
  const email = fakeEmail();
  await ticks(email);
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed"]);
  expect(cancels(old.id)).toHaveLength(1);
  expect(cancels(upgrade.id)).toHaveLength(0);
  expect(cancels(later.id)).toHaveLength(0);
  expect(cancels(towels.id)).toHaveLength(0);
  expect((await mirror(old.id))?.plan_ref).toBe("prod_gold");
  expect(await mirror(old.id)).toMatchObject({ contact_id: ana, cancel_at_period_end: true, status: "active" });
  expect(await mirror(upgrade.id)).toMatchObject({ contact_id: ana, cancel_at_period_end: false, status: "active" });
  // Stripe ends the old plan at its period's end: subscription.cancelled, the old plan canceled here; nothing is cancelled again
  stripe.subscriptions.get(old.id)!.status = "canceled";
  await deliver(event("customer.subscription.deleted", { id: old.id, object: "subscription" }, account));
  await drain();
  await ticks(email);
  expect(await mirror(old.id)).toMatchObject({ status: "canceled" });
  expect(cancels(old.id)).toHaveLength(1);
});

test("Stripe's retry pays the open invoice with the step's idempotency key once Stripe has stopped retrying", async () => {
  const { c, account } = await stripeShop("Retry gym");
  const ana = await contact(c);
  const s = subscription(account, "ana@example.test", 30);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("failed_payment"));
  // the renewal's charge fails at Stripe: the invoice is kept here (ours to chase), payment.failed starts the template
  const inv = sid("in");
  stripe.invoices.set(inv, {
    id: inv, object: "invoice", customer: s.customer, status: "open", attempt_count: 4, next_payment_attempt: null, amount_due: 4_900, amount_paid: 0, number: "GOLD-0007",
    hosted_invoice_url: `https://invoice.stripe.com/i/${account}/${inv}`, parent: { type: "subscription_details", subscription_details: { subscription: s.id } }, account,
  });
  await deliver(event("invoice.payment_failed", { id: inv, object: "invoice" }, account));
  const kept = ok(await admin.from("invoices").select("id, contact_id, provider_number, status, total_cents, subscription_id, hosted_url").eq("provider_invoice_id", inv).single(), "the kept invoice");
  expect(kept).toMatchObject({ contact_id: ana, provider_number: "GOLD-0007", status: "open", total_cents: 4_900, hosted_url: `https://invoice.stripe.com/i/${account}/${inv}` });
  await drain();
  const email = fakeEmail();
  await ticks(email, 2);
  const [run] = await runsOf(workflowId);
  expect(await tagsOf(ana)).toContain("past_due");
  await due(run!.id);
  await ticks(email, 2);
  const pays = stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`);
  expect(pays).toHaveLength(1);
  // the step's key: the run, the step and its visit (the same on every try of this step)
  const { visit_no } = ok(await admin.from("step_runs").select("visit_no").eq("enrollment_id", run!.id).eq("node_id", "n_fpretry1").single(), "read the step");
  expect(pays[0]!.idempotencyKey).toBe(`${run!.id}:n_fpretry1:${visit_no}:pay`);
  expect(pays[0]!.account).toBe(account);
  expect(fromRetry(email)).toEqual([]); // Stripe charges the saved card: no message
  expect(notices(email)).toHaveLength(1); // Task 100b: the customer was told at once that the payment did not go through
});

// Task 100b: the template tells the customer at once (its own email, "Hi Ana,"); the retry step's message is the one that starts "Hello,".
const notices = (email: ReturnType<typeof fakeEmail>) => email.sent.filter((m) => m.to === "ana@example.test" && m.body.startsWith("Hi Ana,"));
const fromRetry = (email: ReturnType<typeof fakeEmail>) => email.sent.filter((m) => m.to === "ana@example.test" && !m.body.startsWith("Hi Ana,"));
// C319: the invoice's $49 in any form a message could print it ("$49.00" as formatMoney writes it, $49, $ 49, 49.00, the cents 4900 or
// 4,900), looked for outside the links: a link's random token can hold "49", as can the client's random name suffix (one hex word, so
// \b49\b never matches inside it).
const AMOUNT_49 = /\$|\b49(?:\.00)?\b|\b4,?900\b/;
const outsideLinks = (text: string) => text.replace(/https?:\/\/\S+/g, " ");

// EN230 (fix round 1, I-1): a renewal Stripe will still retry itself (next_payment_attempt set) is never charged by the workflow too: the
// customer gets the hosted page through the send gate instead; one Stripe already says is paid is done, with no call.
async function failedRenewal(name: string, invoice: { next_payment_attempt: number | null; status?: string }) {
  const { c, account } = await stripeShop(name);
  await contact(c);
  const s = subscription(account, "ana@example.test", 30);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("failed_payment"));
  const inv = sid("in");
  stripe.invoices.set(inv, {
    id: inv, object: "invoice", customer: s.customer, status: "open", attempt_count: 1, next_payment_attempt: invoice.next_payment_attempt, amount_due: 4_900, amount_paid: 0,
    number: "GOLD-0009", hosted_invoice_url: `https://invoice.stripe.com/i/${account}/${inv}`, parent: { type: "subscription_details", subscription_details: { subscription: s.id } }, account,
  });
  await deliver(event("invoice.payment_failed", { id: inv, object: "invoice" }, account));
  if (invoice.status) stripe.invoices.get(inv)!.status = invoice.status; // paid at Stripe since; invoice.paid has not reached us yet
  await drain();
  const email = fakeEmail();
  await ticks(email, 2);
  const [run] = await runsOf(workflowId);
  await due(run!.id);
  await ticks(email, 2);
  const pays = stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`);
  const step = ok(await admin.from("step_runs").select("status, provider_ref, error_code, message_id").eq("enrollment_id", run!.id).eq("node_id", "n_fpretry1").maybeSingle(), "read the step");
  return { inv, account, pays, email, step, runId: run!.id };
}

test("EN230: while Stripe will retry the renewal itself, the workflow sends the hosted page instead of charging the card", async () => {
  const { inv, account, pays, email, step } = await failedRenewal("Stripe retrying gym", { next_payment_attempt: Math.floor((Date.now() + 2 * DAY) / 1000) });
  expect(pays).toEqual([]);
  const sent = fromRetry(email);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toContain(`https://invoice.stripe.com/i/${account}/${inv}`);
  expect(sent[0]!.body).not.toMatch(/\$|49\.00/);
  expect(step).toMatchObject({ status: "done" });
  expect(step!.message_id).not.toBeNull();
});

test("EN230: once Stripe has stopped retrying, the workflow charges the card once under the step's key", async () => {
  const { pays, email, step, runId } = await failedRenewal("Stripe stopped gym", { next_payment_attempt: null });
  expect(pays).toHaveLength(1);
  const { visit_no } = ok(await admin.from("step_runs").select("visit_no").eq("enrollment_id", runId).eq("node_id", "n_fpretry1").single(), "read the step");
  expect(pays[0]!.idempotencyKey).toBe(`${runId}:n_fpretry1:${visit_no}:pay`);
  expect(fromRetry(email)).toEqual([]);
  expect(step).toMatchObject({ status: "done", message_id: null });
});

test("EN230: a renewal Stripe says is paid already is done with no charge and no message", async () => {
  const { pays, email, step } = await failedRenewal("Stripe paid gym", { next_payment_attempt: null, status: "paid" });
  expect(pays).toEqual([]);
  expect(fromRetry(email)).toEqual([]);
  expect(step).toMatchObject({ status: "done", error_code: "ALREADY_PAID" });
});

// Task 37 re-review N-3: a step keeps the way it began on (the step row's provider), whatever Stripe says when it is resumed. A crash after
// the step's call: the step run still 'started' (its message 'sending'), the run back at the step with its lease gone.
function crashAfterRetry(runId: number) {
  const step = superuserQuery(`select id, visit_no, message_id from public.step_runs where enrollment_id = ${runId} and node_id = 'n_fpretry1'`)[0] as { id: number; visit_no: number; message_id: number | null };
  superuserQuery(`update public.step_runs set status = 'started', provider_ref = null, error_code = null where id = ${step.id} returning 1 as n`);
  if (step.message_id) superuserQuery(`update public.messages set status = 'sending', provider_id = null, sent_at = null where id = ${step.message_id} returning 1 as n`);
  superuserQuery(`update public.enrollments set node_id = 'n_fpretry1', visit_no = ${step.visit_no}, wait = '{}', next_run_at = now() - interval '1 second', locked_until = now() - interval '1 second' where id = ${runId} returning 1 as n`);
}
const retryStep = async (runId: number) =>
  ok(await admin.from("step_runs").select("status, error_code, message_id").eq("enrollment_id", runId).eq("node_id", "n_fpretry1").single(), "read the step");

test("N-3: a charge step cut off and resumed after Stripe turned to retrying stays the charge, and ends with no second charge", async () => {
  const { inv, email, runId } = await failedRenewal("Resumed charge gym", { next_payment_attempt: null });
  const paid = () => stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`);
  expect(paid()).toHaveLength(1);
  crashAfterRetry(runId);
  // the charge did not go through after all, and Stripe has set its own next attempt: a fresh step would send the hosted page now
  Object.assign(stripe.invoices.get(inv)!, { status: "open", amount_paid: 0, next_payment_attempt: Math.floor((Date.now() + 2 * DAY) / 1000) });
  await ticks(email, 1);
  expect(paid()).toHaveLength(1);
  expect(fromRetry(email)).toEqual([]);
  expect(await retryStep(runId)).toMatchObject({ status: "done", error_code: "PROVIDER_RETRYING", message_id: null });
});

test("N-3: a message step cut off and resumed after Stripe stopped retrying stays a message, and is not sent twice", async () => {
  const { inv, email, runId } = await failedRenewal("Resumed message gym", { next_payment_attempt: Math.floor((Date.now() + 2 * DAY) / 1000) });
  expect(fromRetry(email)).toHaveLength(1);
  crashAfterRetry(runId);
  stripe.invoices.get(inv)!.next_payment_attempt = null; // a fresh step would charge the card now
  await ticks(email, 1);
  expect(stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`)).toEqual([]);
  expect(fromRetry(email)).toHaveLength(1); // a message is sent at most once
  expect(await retryStep(runId)).toMatchObject({ status: "unknown", error_code: "INTERRUPTED" });
});

// M-2: Stripe sends events in any order; a failed renewal of a subscription not mirrored yet mirrors it first, so the failure is kept
test("a failed renewal that arrives before its subscription is mirrored is kept all the same", async () => {
  const { c, account } = await stripeShop("Out of order gym");
  const ana = await contact(c);
  const s = subscription(account, "ana@example.test", 30, { started: Math.floor((Date.now() - 200 * DAY) / 1000) });
  const inv = sid("in");
  stripe.invoices.set(inv, {
    id: inv, object: "invoice", customer: s.customer, status: "open", attempt_count: 1, next_payment_attempt: null, amount_due: 4_900, amount_paid: 0, number: "GOLD-0010",
    hosted_invoice_url: `https://invoice.stripe.com/i/${account}/${inv}`, parent: { type: "subscription_details", subscription_details: { subscription: s.id } }, account,
  });
  await deliver(event("invoice.payment_failed", { id: inv, object: "invoice" }, account));
  expect(await mirror(s.id)).toMatchObject({ contact_id: ana, status: "active" });
  const kept = ok(await admin.from("invoices").select("id, status").eq("provider_invoice_id", inv).single(), "the kept invoice");
  expect(ok(await admin.from("payments").select("status").eq("invoice_id", kept.id), "the failure")).toEqual([{ status: "failed" }]);
});

test("a provider without off-session retry gets the pay link again", async () => {
  // Authorize.net (hosted page only, no saved card: CAPABILITIES offSessionRetry false). Both clients text through Twilio and Ana agreed to
  // texts: the plain shop's step texts her; the funding client's goes by email whatever the step says (the funding offer policy; M-5)
  for (const pack of [null, "funding"]) {
    const c = await client(`Link again ${pack ?? "shop"}`, pack);
    ok(await admin.from("messaging_settings").update({ sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", c).select("client_id"), "text through Twilio");
    const ana = await contact(c);
    ok(await admin.from("contacts").update({ phone: "+13125550142", timezone: openZone() }).eq("id", ana).select("id"), "give Ana a phone");
    ok(
      await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
      "Ana agreed to texts",
    );
    const pay = `${APP}/pay/${randomBytes(12).toString("hex")}`;
    const ref = `T${randomBytes(9).toString("hex")}`;
    const inv = ok(
      await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "authorize_net", provider_invoice_id: ref, status: "open", total_cents: 12_000, hosted_url: pay, description: "Membership" }).select("id, number").single(),
      "make an invoice",
    );
    const def: WorkflowDefinition = {
      schema: 1,
      triggers: [{ id: "t_failed01", kind: "payment.failed", params: {} }],
      settings: { subject: "invoice", reentry: "never", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [{ id: "n_retry001", type: "action", kind: "payment.retry", purpose: "transactional", params: { channel: "sms" }, on_fail: { mode: "task" } }],
    };
    const { workflowId } = await publishWorkflow(fx, { id: c }, def);
    const recorded = await scopedDb(admin, c).rpc("payment_record", {
      p_event: { provider: "authorize_net", type: "failed", providerPaymentId: sid("tx"), providerInvoiceId: ref, amountCents: 12_000, method: "card", failureCode: "ANET_TX_2", occurredAt: new Date().toISOString() },
    });
    expect(recorded.error).toBeNull();
    await drain();
    const email = fakeEmail();
    const sms = fakeSms();
    for (let i = 0; i < 3; i++) await tick({ providers: { email: email.sender, sms: sms.sender }, log: quiet });
    const runs = await runsOf(workflowId);
    expect(runs.map((r) => r.status), `${pack}`).toEqual(["completed"]);
    const texts = sms.sent.map((m) => m.body);
    const emails = email.sent.filter((m) => m.to === "ana@example.test");
    if (pack === "funding") expect([texts.length, emails.length], "funding: email only").toEqual([0, 1]);
    else expect([texts.length, emails.length], "plain: a text").toEqual([1, 0]);
    const sent = pack === "funding" ? emails : sms.sent;
    expect(sent[0]!.body).toContain(pay);
    expect(sent[0]!.body).toContain(inv.number);
    expect(sent[0]!.body).not.toMatch(/\$120|12,000/);
  }
});

// Task 100b (research 4.14): the customer hears at once; retries on days 1 and 7 (Stripe's Smart Retries do the rest); a text on day 3, a
// call task on day 4, a last email on day 10, then the team decides. A payment ends it (the goal) and the recovery removes the tag.
test("failed payment: tag, the customer told at once, retries on days 1 and 7, a text on day 3, a call task on day 4, and recovery removes the tag", async () => {
  const { c, account } = await stripeShop("Dunning gym");
  const ana = await contact(c);
  const s = subscription(account, "ana@example.test", 30);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  await drain();
  const failed = await publishWorkflow(fx, { id: c }, template("failed_payment"));
  const recovered = await publishWorkflow(fx, { id: c }, template("payment_recovered"));
  const inv = sid("in");
  stripe.invoices.set(inv, {
    id: inv, object: "invoice", customer: s.customer, status: "open", attempt_count: 1, amount_due: 4_900, amount_paid: 0, number: "GOLD-0008",
    hosted_invoice_url: `https://invoice.stripe.com/i/${account}/${inv}`, parent: { type: "subscription_details", subscription_details: { subscription: s.id } }, account,
  });
  await deliver(event("invoice.payment_failed", { id: inv, object: "invoice" }, account));
  await drain();
  const email = fakeEmail();
  await ticks(email, 2);
  const [run] = await runsOf(failed.workflowId);
  expect(await tagsOf(ana)).toContain("past_due");
  // the team is told at once, in the app, with no amount; the customer by email, with the invoice's page and no amount
  const alerts = ok(await admin.from("notifications").select("text").eq("client_id", c), "read the alerts").map((n) => n.text);
  expect(alerts.some((t) => /payment failed/i.test(t))).toBe(true);
  expect(alerts.join(" ")).not.toMatch(/\$|49/);
  expect(notices(email).map((m) => m.subject)).toEqual([expect.stringMatching(/did not go through$/)]);
  expect(outsideLinks(notices(email)[0]!.body)).not.toMatch(AMOUNT_49);
  // day 1: the first retry, declined
  expect(await waitDays(run!.id)).toBe(1);
  const declined = { status: 402, body: { error: { type: "card_error", code: "card_declined", message: "declined" } } };
  stripe.failOn.push({ path: new RegExp(`^/v1/invoices/${inv}/pay$`), times: 1, answer: declined });
  await due(run!.id);
  await ticks(email, 2);
  expect(await waitDays(run!.id)).toBe(2);
  // day 3: the reminder (no texting here, so its email goes in its place)
  await due(run!.id);
  await ticks(email, 2);
  expect(notices(email).map((m) => m.subject)).toEqual([expect.stringMatching(/did not go through$/), expect.stringMatching(/^Invoice \S+ is still unpaid$/)]);
  expect(await waitDays(run!.id)).toBe(1);
  // day 4: a person calls
  await due(run!.id);
  await ticks(email, 2);
  expect(await tasksOf(c)).toContainEqual(expect.stringMatching(/^Call Ana about the failed payment on invoice \S+$/));
  expect(await waitDays(run!.id)).toBe(3);
  // day 7: the second retry is paid
  await due(run!.id);
  await ticks(email, 2);
  expect(stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`)).toHaveLength(2);
  expect(stripe.invoices.get(inv)!.status).toBe("paid");
  // Stripe says it is paid: the payment is recorded on the kept invoice, the goal ends the dunning before its last notice, the tag goes
  await deliver(event("invoice.paid", { id: inv, object: "invoice" }, account));
  await drain();
  await ticks(email, 2);
  expect(ok(await admin.from("invoices").select("status").eq("provider_invoice_id", inv).single(), "the invoice").status).toBe("paid");
  expect((await runsOf(failed.workflowId)).map((r) => [r.status, r.error_code])).toEqual([["exited", "GOAL"]]);
  expect((await runsOf(recovered.workflowId)).map((r) => r.status)).toEqual(["completed"]);
  expect(await tagsOf(ana)).not.toContain("past_due");
  expect(notices(email)).toHaveLength(2); // no last notice after the payment
});

// I-3: one cancel per renewal and state of the plan, never a silent "cancelled", and the crash rule (re-read Stripe, done when it shows it)
test("after the customer keeps the plan at Stripe, a second cancel is sent again", async () => {
  const { c, account } = await stripeShop("Uncancel gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 20);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const row = (await mirror(s.id))!;
  session.client = owner.client;
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: true, data: { id: row.id } });
  // Ana keeps her plan from Stripe's customer portal: the flag goes back to false, and Stripe says so
  stripe.subscriptions.get(s.id)!.cancel_at_period_end = false;
  await deliver(event("customer.subscription.updated", { id: s.id, object: "subscription" }, account));
  expect(await mirror(s.id)).toMatchObject({ cancel_at_period_end: false });
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: true, data: { id: row.id } });
  expect(cancels(s.id)).toHaveLength(2);
  expect(stripe.subscriptions.get(s.id)!.cancel_at_period_end).toBe(true);
});

test("a cancel left half done is finished from what Stripe shows, without a second call", async () => {
  const { c, account } = await stripeShop("Crash gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 20);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const row = (await mirror(s.id))!;
  // a run sent the cancel and crashed before recording it: Stripe has the flag, our request still says "sending"
  stripe.subscriptions.get(s.id)!.cancel_at_period_end = true;
  superuserQuery(`insert into private.provider_requests (client_id, provider, request_key) values (${c}, 'stripe', '${cancelRequestKey(row, true)}') returning 1 as n`);
  session.client = owner.client;
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: true, data: { id: row.id } });
  expect(cancels(s.id)).toHaveLength(0);
  expect(await mirror(s.id)).toMatchObject({ cancel_at_period_end: true });
  // and when there is nothing left to change, it says so in words
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: false, error: "This subscription already ends at the end of its period." });
});

test("a cancel now whose answer is lost ends done, not \"did not cancel\"", async () => {
  const { c, account } = await stripeShop("Lost delete gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 20);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const row = (await mirror(s.id))!;
  stripe.failOn.push({ path: new RegExp(`^/v1/subscriptions/${s.id}`), times: 1, lose: true }); // Stripe cancels it, the answer is lost
  session.client = owner.client;
  expect(await cancelSubscription({ subscription_id: row.id, when: "now" })).toEqual({ ok: true, data: { id: row.id } });
  expect(stripe.subscriptions.get(s.id)!.status).toBe("canceled");
  expect(await mirror(s.id)).toMatchObject({ status: "canceled" });
  // the client library tried the DELETE again and Stripe refused it (already canceled); the read after it settled the cancel as done
  const calls = stripe.requests.filter((r) => r.path.startsWith(`/v1/subscriptions/${s.id}`)).map((r) => r.method);
  expect(calls.at(-1)).toBe("GET");
  expect(calls.filter((m) => m === "DELETE").length).toBeGreaterThanOrEqual(1);
});

// Task 37 re-review N-1: a cancel already answered on this copy, while Stripe shows the plan kept and its webhook never came (the
// customer.subscription.* events missing from the Connect endpoint): the member is asked to refresh, and the refresh is enough, because
// Stripe's copy was written into the mirror first, so the next click has a new key and is sent
test("a cancel answered on an out-of-date copy writes Stripe's copy first, so the next click is sent", async () => {
  const { c, account } = await stripeShop("Stale copy gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 20);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const row = (await mirror(s.id))!;
  superuserQuery(`insert into private.provider_requests (client_id, provider, request_key, status) values (${c}, 'stripe', '${cancelRequestKey(row, true)}', 'done') returning 1 as n`);
  session.client = owner.client;
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({
    ok: false, error: "Stripe has changed this subscription since this page was loaded. Refresh the page, then try again.",
  });
  expect(cancels(s.id)).toHaveLength(0);
  expect(Date.parse((await mirror(s.id))!.synced_at!)).toBeGreaterThan(Date.parse(row.synced_at!));
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: true, data: { id: row.id } });
  expect(cancels(s.id)).toHaveLength(1);
  expect(await mirror(s.id)).toMatchObject({ cancel_at_period_end: true });
});

test("an owner cancels a subscription from its contact page, in words; staff cannot", async () => {
  const { c, account } = await stripeShop("Owner cancel gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 20);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  const row = (await mirror(s.id))!;
  const staff = await fx.member("staff", [c]);
  session.client = staff.client;
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toMatchObject({ ok: false });
  expect(cancels(s.id)).toHaveLength(0);
  session.client = owner.client;
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: true, data: { id: row.id } });
  expect(await cancelSubscription({ subscription_id: row.id, when: "period_end" })).toEqual({ ok: false, error: "This subscription already ends at the end of its period." });
  expect(cancels(s.id)).toHaveLength(1);
  expect(await mirror(s.id)).toMatchObject({ cancel_at_period_end: true });
  expect(await cancelSubscription({ subscription_id: row.id, when: "now" })).toEqual({ ok: true, data: { id: row.id } });
  expect(stripe.subscriptions.get(s.id)!.status).toBe("canceled");
  expect(await mirror(s.id)).toMatchObject({ status: "canceled" });
  expect(ok(await admin.from("audit_log").select("action, actor_user_id").eq("client_id", c).like("action", "subscription.%").order("id"), "read the audit")).toEqual([
    { action: "subscription.cancel_requested", actor_user_id: owner.id },
    { action: "subscription.cancel", actor_user_id: owner.id },
    { action: "subscription.cancel_requested", actor_user_id: owner.id },
    { action: "subscription.cancel", actor_user_id: owner.id },
  ]);
});

// Task 101 item 10: two older plans of the same product: none is ended on a guess; a task asks a person which one.
test("a plan change with two older plans of the same product ends neither and makes a task", async () => {
  const { c, account } = await stripeShop("Two plans gym");
  await contact(c);
  const first = subscription(account, "ana@example.test", 12, { started: Math.floor((Date.now() - 400 * DAY) / 1000), product: "prod_gold" });
  const second = subscription(account, "ana@example.test", 12, { started: Math.floor((Date.now() - 200 * DAY) / 1000), product: "prod_gold" });
  for (const s of [first, second]) await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("plan_change"));
  const upgrade = subscription(account, "ana@example.test", 30, { product: "prod_gold" });
  await deliver(event("customer.subscription.created", { id: upgrade.id, object: "subscription" }, account));
  await drain();
  await ticks(fakeEmail());
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed"]);
  expect([cancels(first.id), cancels(second.id)]).toEqual([[], []]);
  expect(await tasksOf(c)).toEqual([expect.stringContaining("not clear which older plan this one replaces")]);
});

// Task 101 fix round 1 (I-2): Stripe's tiers are products of their own, so Basic to Premium (a new subscription) changes the product: no
// plan of the same product is older, so none is ended on a guess and a person is asked; both plans are left as they are.
test("a plan change from Basic to Premium cancels nothing and makes a task", async () => {
  const { c, account } = await stripeShop("Tier gym");
  await contact(c);
  const basic = subscription(account, "ana@example.test", 12, { started: Math.floor((Date.now() - 100 * DAY) / 1000), product: "prod_basic" });
  await deliver(event("customer.subscription.created", { id: basic.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("plan_change"));
  const premium = subscription(account, "ana@example.test", 30, { product: "prod_premium" });
  await deliver(event("customer.subscription.created", { id: premium.id, object: "subscription" }, account));
  await drain();
  await ticks(fakeEmail());
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed"]);
  expect([cancels(basic.id), cancels(premium.id)]).toEqual([[], []]);
  expect(await tasksOf(c)).toEqual([expect.stringContaining("not clear which older plan this one replaces")]);
  expect(await mirror(basic.id)).toMatchObject({ status: "active", cancel_at_period_end: false });
});

// Task 101 item 7 (EN245 b): a renewal's charge refused for good (Stripe's hard decline: here a stolen card) is never charged again; the
// customer is asked for another card and the team gets a task. A soft one (insufficient funds) keeps the ladder.
async function declined(name: string, error: { decline_code?: string; advice_code?: string }) {
  const { c, account } = await stripeShop(name);
  const ana = await contact(c);
  const s = subscription(account, "ana@example.test", 30);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("failed_payment"));
  const inv = sid("in");
  const intent = sid("pi");
  stripe.paymentIntents.set(intent, { id: intent, object: "payment_intent", status: "requires_payment_method", last_payment_error: { type: "card_error", code: "card_declined", ...error }, account });
  stripe.invoices.set(inv, {
    id: inv, object: "invoice", customer: s.customer, status: "open", attempt_count: 1, next_payment_attempt: null, amount_due: 4_900, amount_paid: 0, number: "GOLD-0011",
    hosted_invoice_url: `https://invoice.stripe.com/i/${account}/${inv}`, parent: { type: "subscription_details", subscription_details: { subscription: s.id } }, account,
    payments: { object: "list", data: [{ status: "open", payment: { type: "payment_intent", payment_intent: intent } }], has_more: false },
  });
  await deliver(event("invoice.payment_failed", { id: inv, object: "invoice" }, account));
  const kept = ok(await admin.from("invoices").select("id, card_unusable_at").eq("provider_invoice_id", inv).single(), "the kept invoice");
  await drain();
  const email = fakeEmail();
  await ticks(email, 2);
  return { c, ana, inv, kept, email, workflowId };
}

test("EN245 b: a hard decline is recorded as such, and the run asks for another card instead of retrying", async () => {
  const { c, ana, inv, kept, email, workflowId } = await declined("Stolen card gym", { decline_code: "stolen_card" });
  expect(ok(await admin.from("payments").select("status, failure_code").eq("invoice_id", kept.id), "the failure")).toEqual([{ status: "failed", failure_code: "STRIPE_CARD_UNUSABLE" }]);
  expect(kept.card_unusable_at).not.toBeNull();
  expect((await runsOf(workflowId)).map((r) => [r.status, r.node_id])).toEqual([["exited", "n_fpcard00x"]]);
  expect(notices(email).map((m) => m.subject)).toEqual([expect.stringContaining("Your card could not be used")]);
  expect(notices(email)[0]!.body).toContain("with another card");
  expect(notices(email)[0]!.body).not.toMatch(/try again tomorrow/);
  expect(await tasksOf(c)).toEqual([expect.stringContaining("can't be used")]);
  expect(await tagsOf(ana)).toContain("past_due");
  expect(stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`)).toEqual([]);
});

test("EN245 b: the issuer's do-not-try-again is a hard decline too; a soft decline keeps the ladder", async () => {
  const hard = await declined("Advice gym", { decline_code: "generic_decline", advice_code: "do_not_try_again" });
  expect(hard.kept.card_unusable_at).not.toBeNull();
  const soft = await declined("Soft gym", { decline_code: "insufficient_funds", advice_code: "try_again_later" });
  expect(ok(await admin.from("payments").select("failure_code").eq("invoice_id", soft.kept.id), "the failure")).toEqual([{ failure_code: "STRIPE_PAYMENT_FAILED" }]);
  expect(soft.kept.card_unusable_at).toBeNull();
  const [run] = await runsOf(soft.workflowId);
  expect([run!.status, run!.node_id]).toEqual(["active", "n_fpwait01"]);
  expect(notices(soft.email).map((m) => m.subject)).toEqual([expect.stringContaining("did not go through")]);
});

test("EN245 b: the workflow's own charge refused for good marks the card, and the next retry is not tried", async () => {
  const { c, account } = await stripeShop("Lost card gym");
  await contact(c);
  const s = subscription(account, "ana@example.test", 30);
  await deliver(event("customer.subscription.created", { id: s.id, object: "subscription" }, account));
  await drain();
  const { workflowId } = await publishWorkflow(fx, { id: c }, template("failed_payment"));
  const inv = sid("in");
  stripe.invoices.set(inv, {
    id: inv, object: "invoice", customer: s.customer, status: "open", attempt_count: 1, next_payment_attempt: null, amount_due: 4_900, amount_paid: 0, number: "GOLD-0012",
    hosted_invoice_url: `https://invoice.stripe.com/i/${account}/${inv}`, parent: { type: "subscription_details", subscription_details: { subscription: s.id } }, account,
  });
  await deliver(event("invoice.payment_failed", { id: inv, object: "invoice" }, account));
  await drain();
  const email = fakeEmail();
  await ticks(email, 2);
  const [run] = await runsOf(workflowId);
  // Stripe refuses the retry's charge: the card was reported lost
  stripe.failOn.push({
    path: new RegExp(`^/v1/invoices/${inv}/pay$`),
    times: 1,
    answer: { status: 402, body: { error: { type: "card_error", code: "card_declined", decline_code: "lost_card", message: "Your card was declined." } } },
  });
  await due(run!.id);
  await ticks(email, 2);
  const kept = ok(await admin.from("invoices").select("card_unusable_at").eq("provider_invoice_id", inv).single(), "the kept invoice");
  expect(kept.card_unusable_at).not.toBeNull();
  expect(ok(await admin.from("step_runs").select("status, error_code").eq("enrollment_id", run!.id).eq("node_id", "n_fpretry1").single(), "the retry")).toEqual({ status: "failed", error_code: "CARD_UNUSABLE" });
  // the next stop before a retry takes the card's path: no second charge
  const pays = () => stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/invoices/${inv}/pay`);
  expect(pays()).toHaveLength(1);
  for (let i = 0; i < 4 && (await runsOf(workflowId))[0]!.status === "active"; i++) {
    await due(run!.id);
    await ticks(email, 2);
  }
  expect((await runsOf(workflowId)).map((r) => [r.status, r.node_id])).toEqual([["exited", "n_fpcard02x"]]);
  expect(pays()).toHaveLength(1);
  expect(email.sent.filter((m) => m.subject.includes("Your card could not be used"))).toHaveLength(1);
});
