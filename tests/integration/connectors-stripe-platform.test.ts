// Trifecta's own Stripe account (engine Task 25), end to end against the local Supabase and a Stripe mock (tests/integration/mocks/stripe.ts;
// nothing reaches Stripe): the platform webhook's signature, its event-id dedupe and its re-fetch of each object; the billing status and the
// AI add-on from the subscription; the agency's dunning in its alert client (the failed invoice's pay link by email, then a task on the
// second failure); and a proposal sent with "Pay the setup fee", whose payment moves the deal to won. Signatures come from the SDK's own
// generateTestHeaderString (verify row 27). Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger, webhookFailureProblems, webhookFailures } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type MockInvoice, startStripeMock, type StripeMock } from "./mocks/stripe";
import { draft, offer } from "../fixtures/proposal";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST } from "@/app/api/hooks/stripe/platform/[hookKey]/route";
import { saveProposalDraft, sendProposal } from "@/lib/actions/proposals";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { EXECUTORS } from "@/lib/automation/executors";
import type { ProposalContent } from "@/lib/proposals/build";
import { stripeClient } from "@/lib/connectors/stripe/client";
import { setupFeeLink } from "@/lib/connectors/stripe/platform";
import { STRIPE_API_VERSION } from "@/lib/connectors/stripe/spec";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";

const admin = localAdmin();
const quiet = { error: () => {} };
const SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const PATH_KEY = randomBytes(24).toString("base64url"); // Task 92 (C06): the address's own key, STRIPE_WEBHOOK_PATH_KEY
const signer = new Stripe("sk_test_signer_only", { apiVersion: STRIPE_API_VERSION }); // signs test events; makes no request
const email = fakeEmail();
let stripe: StripeMock;
let fx: Fixture;
let owner: Member;
let hq = 0; // the agency's own client for alerts
let pat = 0; // the person at client A who pays: a contact of hq
let clientA = 0;
let clientB = 0;

const sid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
const event = (type: string, object: Record<string, unknown>, id = sid("evt")) => ({
  id, object: "event", api_version: STRIPE_API_VERSION, created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1, request: null, type, data: { object },
});
const post = (body: string, headers: Record<string, string>, hookKey = PATH_KEY) =>
  POST(new Request(`http://localhost:3100/api/hooks/stripe/platform/${hookKey}`, { method: "POST", body, headers: { "content-type": "application/json", ...headers } }), { params: Promise.resolve({ hookKey }) });
const deliver = (e: object, secret = SECRET) => {
  const payload = JSON.stringify(e);
  return post(payload, { "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret }) });
};
const billing = async (clientId: number) =>
  ok(await admin.from("client_billing").select("billing_status, ai_addon, stripe_subscription_id, updated_at").eq("client_id", clientId).single(), "read the billing row");
const gets = (path: string) => stripe.requests.filter((r) => r.method === "GET" && r.path.startsWith(path)).length;
const subscription = (customer: string, status: string, addons: string[] = []) => {
  const id = sid("sub");
  stripe.subscriptions.set(id, { id, object: "subscription", customer, status, items: [stripe.item({}, 99_700), ...addons.map((a) => stripe.item({ trifecta_addon: a }))] });
  return id;
};
const invoice = (customer: string, sub: string, attempt: number, over: Partial<MockInvoice> = {}): MockInvoice => {
  const id = sid("in");
  const row: MockInvoice = { id, object: "invoice", customer, status: "open", attempt_count: attempt, hosted_invoice_url: `https://invoice.stripe.com/i/acct_test/${id}`, parent: { type: "subscription_details", subscription_details: { subscription: sub } }, ...over };
  stripe.invoices.set(id, row);
  return row;
};
const drain = async () => {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
};
const ticks = async (n = 4) => {
  for (let i = 0; i < n; i++) await tick({ providers: { email: email.sender }, log: quiet });
};

beforeAll(async () => {
  stripe = await startStripeMock();
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.STRIPE_WEBHOOK_PATH_KEY = PATH_KEY;
  fx = await Fixture.create(admin);
  hq = (await fx.client(`Stripe HQ ${randomUUID().slice(0, 6)}`, { connect: false })).id;
  ok(await admin.from("agencies").update({ alert_client_id: hq }).eq("id", fx.agencyId).select("id"), "choose the alert client");
  ok(await admin.from("messaging_settings").upsert({ client_id: hq, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: hq, provider: "google", status: "connected", account_ref: "billing@agency.example" }).select("id"), "connect Gmail");
  pat = ok(await admin.from("contacts").insert({ client_id: hq, first_name: "Pat", last_name: "Payer", email: "pat@client-a.example" }).select("id").single(), "add the payer").id;
  clientA = (await fx.client("Stripe A", { connect: false })).id;
  clientB = (await fx.client("Stripe B", { connect: false })).id;
  owner = await fx.owner();
});

afterAll(async () => {
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_PATH_KEY;
  await fx?.cleanup();
  await stripe?.close();
});

afterEach(() => dropTestTriggers()); // fix round 3 (R1-m3): even after a test that timed out

test("a bad signature is refused with 400 and nothing written", async () => {
  ok(await admin.from("client_billing").insert({ client_id: clientB, stripe_customer_id: "cus_Bsig" }).select("client_id"), "link B's customer");
  const sub = subscription("cus_Bsig", "past_due");
  const before = stripe.requests.length;
  const streak = await webhookFailures("stripe", "platform");
  const e = event("customer.subscription.updated", { id: sub, object: "subscription", status: "past_due" });
  expect((await deliver(e, `whsec_${randomBytes(16).toString("hex")}`)).status).toBe(400); // another secret
  expect((await post(JSON.stringify(e), {})).status).toBe(400); // no signature
  const payload = JSON.stringify(e);
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  expect((await post(payload.replace("past_due", "active"), { "stripe-signature": header })).status).toBe(400); // a changed body
  // carry 3: over 1 MB is refused before it is read
  expect((await post(JSON.stringify({ ...e, pad: "x".repeat(1_048_577) }), { "stripe-signature": header })).status).toBe(413);
  expect(stripe.requests.length).toBe(before); // nothing re-fetched
  // Task 89 (review I2): the wrong secret and the changed body count toward the health check; the unsigned post and the large body do not
  expect(await webhookFailures("stripe", "platform", streak + 2)).toBe(streak + 2);
  expect(await billing(clientB)).toMatchObject({ billing_status: "active", stripe_subscription_id: null });
  const { data: seen } = await admin.rpc("stripe_event_seen", { p_event_id: e.id });
  expect(seen).toBe(false);
});

// Task 92 (C06, merge 89 review M2): the address carries a random key only Trifecta and Stripe know, so nobody else can post a
// signed-looking body and count refusals toward "Stripe webhooks failing". A wrong key is 404 before anything is read; no key set up is 503.
test("the address carries its own key: a wrong one is 404 and never counted; none set up is 503", async () => {
  const e = event("customer.subscription.updated", { id: sid("sub"), object: "subscription", status: "past_due" });
  const payload = JSON.stringify(e);
  const forged = { "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret: `whsec_${randomBytes(16).toString("hex")}` }) };
  const streak = await webhookFailures("stripe", "platform");
  const before = stripe.requests.length;
  for (const key of [randomBytes(24).toString("base64url"), PATH_KEY.slice(1), "", `${PATH_KEY}x`]) expect((await post(payload, forged, key)).status).toBe(404);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await webhookFailures("stripe", "platform")).toBe(streak);
  expect(stripe.requests.length).toBe(before);
  // the right key: the forged signature is counted as before
  expect((await post(payload, forged)).status).toBe(400);
  expect(await webhookFailures("stripe", "platform", streak + 1)).toBe(streak + 1);
  for (const unset of ["", "too-short"]) {
    process.env.STRIPE_WEBHOOK_PATH_KEY = unset;
    expect((await post(payload, forged, unset)).status).toBe(503);
  }
  process.env.STRIPE_WEBHOOK_PATH_KEY = PATH_KEY;
});

test("a subscription event re-fetches the object and writes the billing status it finds", async () => {
  ok(await admin.from("client_billing").upsert({ client_id: clientA, stripe_customer_id: "cus_Apay", billing_contact_id: pat }, { onConflict: "client_id" }).select("client_id"), "link A");
  const sub = subscription("cus_Apay", "past_due");
  // the event's own copy is older news (order is not guaranteed, verify row 5): the re-fetched past_due is written
  const res = await deliver(event("customer.subscription.updated", { id: sub, object: "subscription", status: "active", customer: "cus_Apay" }));
  expect(res.status).toBe(200);
  expect(gets(`/v1/subscriptions/${sub}`)).toBe(1);
  expect(await billing(clientA)).toMatchObject({ billing_status: "past_due", stripe_subscription_id: sub, ai_addon: null });
  stripe.subscriptions.get(sub)!.status = "trialing";
  expect((await deliver(event("customer.subscription.updated", { id: sub, object: "subscription" }))).status).toBe(200);
  expect(await billing(clientA)).toMatchObject({ billing_status: "active" });
  stripe.subscriptions.get(sub)!.status = "incomplete"; // EN163: no change
  expect((await deliver(event("customer.subscription.updated", { id: sub, object: "subscription" }))).status).toBe(200);
  expect(await billing(clientA)).toMatchObject({ billing_status: "active" });
  stripe.subscriptions.get(sub)!.status = "active";
});

// Task 92 (C81; review m5, M20): an event that fails the same way on every retry (SQLSTATE class 22 or 23) answers 200 with its code
// logged, so Stripe does not retry it for days, and still counts under "app"; contention still answers 500
test("an event that fails the same way on every retry answers 200 with a logged code; contention answers 500", async () => {
  ok(await admin.from("client_billing").upsert({ client_id: clientA, stripe_customer_id: "cus_Apay", billing_contact_id: pat }, { onConflict: "client_id" }).select("client_id"), "link A");
  const fn = `test_platform_fail_${clientA}`;
  trackTestTrigger(fn, "client_billing");
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before insert or update on public.client_billing for each row when (new.client_id = ${clientA}) execute function public.${fn}()`);
  superuserExec("delete from private.webhook_health where provider = 'stripe' and account = 'app'");
  clearWebhookFailures();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const sub = subscription("cus_Apay", "past_due");
    const e = event("customer.subscription.updated", { id: sub, object: "subscription" });
    expect((await deliver(e)).status).toBe(500); // contention: Stripe tries again
    fail("23514");
    expect((await deliver(e)).status).toBe(200);
    expect(JSON.stringify(errors.mock.calls)).toContain("DB_23514");
    expect(await webhookFailures("stripe", "app", 2)).toBe(2);
    // fix round 2 (EN240): one lasting Health problem, for Trifecta's own account (no client), in the words of its kind (fix round 3, R1-m4)
    const problems = await webhookFailureProblems(1);
    expect(problems.map((p) => p.words)).toEqual(["A subscription update from Stripe for Trifecta's own account could not be recorded (code 23514)."]);
    expect(problems[0]!.todo).toContain(`open ${e.id} and check the subscription or payment it names`);
  } finally {
    clearWebhookFailures();
    errors.mockRestore();
    superuserExec(`drop trigger if exists ${fn} on public.client_billing`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'stripe' and account = 'app'");
  }
});

test("a subscription with the AI add-on price sets ai_addon, and removing the item clears it", async () => {
  const sub = subscription("cus_Bsig", "active", ["ai_growth", "ai_unlimited"]);
  expect((await deliver(event("customer.subscription.created", { id: sub, object: "subscription" }))).status).toBe(200);
  expect(await billing(clientB)).toMatchObject({ billing_status: "active", ai_addon: "unlimited", stripe_subscription_id: sub });
  stripe.subscriptions.get(sub)!.items = stripe.subscriptions.get(sub)!.items.filter((item) => item.price.metadata.trifecta_addon !== "ai_unlimited");
  await deliver(event("customer.subscription.updated", { id: sub, object: "subscription" }));
  expect(await billing(clientB)).toMatchObject({ ai_addon: "growth" });
  stripe.subscriptions.get(sub)!.items = stripe.subscriptions.get(sub)!.items.filter((item) => !item.price.metadata.trifecta_addon);
  await deliver(event("customer.subscription.updated", { id: sub, object: "subscription" }));
  expect(await billing(clientB)).toMatchObject({ billing_status: "active", ai_addon: null });
  // a canceled subscription keeps no add-on
  stripe.subscriptions.get(sub)!.items.push(stripe.item({ trifecta_addon: "ai_growth" }));
  stripe.subscriptions.get(sub)!.status = "canceled";
  await deliver(event("customer.subscription.deleted", { id: sub, object: "subscription" }));
  expect(await billing(clientB)).toMatchObject({ billing_status: "canceled", ai_addon: null });
});

test("a duplicate event changes nothing twice", async () => {
  const sub = subscription("cus_Bsig", "active", ["ai_growth"]);
  const e = event("customer.subscription.updated", { id: sub, object: "subscription" });
  expect((await deliver(e)).status).toBe(200);
  const first = await billing(clientB);
  expect(first).toMatchObject({ billing_status: "active", ai_addon: "growth" });
  stripe.subscriptions.get(sub)!.status = "past_due"; // a duplicate is not applied again, even if Stripe's object moved on
  expect((await deliver(e)).status).toBe(200);
  expect(gets(`/v1/subscriptions/${sub}`)).toBe(1);
  expect(await billing(clientB)).toEqual(first);
});

const dunning: WorkflowDefinition = (JSON.parse(readFileSync("packs/overlays/ai-agency.json", "utf8")) as { workflows: Record<string, { definition: WorkflowDefinition }> }).workflows
  .agency_dunning!.definition;

test("a failed payment starts agency dunning: card-update email, then a task on the second failure", async () => {
  await drain();
  await publishWorkflow(fx, { id: hq }, dunning);
  const sub = subscription("cus_Apay", "past_due");
  const failed = invoice("cus_Apay", sub, 1);
  expect((await deliver(event("invoice.payment_failed", { id: failed.id, object: "invoice" }))).status).toBe(200);
  // two events for one failure (verify row 7) start one dunning run
  expect((await deliver(event("invoice.payment_failed", { id: failed.id, object: "invoice" }))).status).toBe(200);
  expect(await billing(clientA)).toMatchObject({ billing_status: "past_due", stripe_subscription_id: sub });
  await ticks();
  const sent = email.sent.filter((m) => m.to === "pat@client-a.example");
  expect(sent).toEqual([expect.objectContaining({ subject: "Your payment did not go through" })]);
  expect(sent[0]!.body).toContain(failed.hosted_invoice_url!);
  expect(sent[0]!.body).not.toMatch(/cus_|sub_|\$/); // nothing from client_billing, no amount (carry 7)
  const runs = ok(await admin.from("enrollments").select("id, status, vars").eq("client_id", hq).eq("contact_id", pat), "read the runs");
  expect(runs).toHaveLength(1);
  expect(JSON.stringify(runs[0]!.vars)).not.toMatch(/cus_|sub_|past_due|growth/);
  expect(ok(await admin.from("tasks").select("id").eq("client_id", hq), "read the tasks")).toEqual([]);

  // the second failure of the same invoice: the waiting run goes on to its task; no second email
  stripe.invoices.get(failed.id)!.attempt_count = 2;
  expect((await deliver(event("invoice.payment_failed", { id: failed.id, object: "invoice" }))).status).toBe(200);
  await ticks();
  expect(ok(await admin.from("tasks").select("title, contact_id").eq("client_id", hq), "read the tasks")).toEqual([{ title: "Second failed payment: call them", contact_id: pat }]);
  expect(email.sent.filter((m) => m.to === "pat@client-a.example")).toHaveLength(1);

  // a payment that went through after all: invoice.paid writes active and starts nothing
  stripe.subscriptions.get(sub)!.status = "active";
  stripe.invoices.get(failed.id)!.status = "paid";
  expect((await deliver(event("invoice.paid", { id: failed.id, object: "invoice" }))).status).toBe(200);
  expect(await billing(clientA)).toMatchObject({ billing_status: "active" });

  // the step gives no Trifecta invoice to anyone else: another customer's invoice, or the same one outside the alert client
  const [run] = ok(await admin.from("enrollments").select("*").eq("client_id", hq).eq("contact_id", pat), "read the run");
  const other = invoice("cus_Someone", sub, 1);
  const node = { id: "n_paylink01", type: "action" as const, kind: "stripe.invoice_pay_link", params: {} };
  const ctx = (clientId: number, invoiceId: string) => ({
    db: scopedDb(admin, clientId), run: { ...run!, client_id: clientId, vars: { stripe_invoice_id: invoiceId } }, def: dunning, now: Date.now(), random: Math.random,
    demo: false, statusOnly: false, providers: {}, post: async () => ({ status: 200 }), log: quiet, version: 1,
    client: { name: "HQ", timezone: "UTC", bookingUrl: null, reviewUrl: null, packKey: null, location: null, settings: null },
  });
  const step = { send: null, to: null, sent: false };
  await expect(EXECUTORS["stripe.invoice_pay_link"]!(ctx(hq, failed.id) as never, node as never, "k1", step)).resolves.toMatchObject({ vars: { pay_link: failed.hosted_invoice_url } });
  for (const [clientId, invoiceId] of [[hq, other.id], [clientA, failed.id]] as const) {
    await expect(EXECUTORS["stripe.invoice_pay_link"]!(ctx(clientId, invoiceId) as never, node as never, "k2", step)).rejects.toMatchObject({ code: "STRIPE_AGENCY_ONLY" });
  }
  await expect(EXECUTORS["stripe.invoice_pay_link"]!(ctx(hq, "not an invoice") as never, node as never, "k3", step)).rejects.toBeInstanceOf(ProviderError);
});

// Task 101 item 9: a client's renewal paid (re-fetched paid) is agency.payment_received in the alert client, once per invoice; the dunning
// ends on it, so no task is left for a payment that came in.
test("a client's payment that goes through ends the dunning; once per invoice", async () => {
  await drain();
  // the dunning the test before switched on (switched on here when this test runs alone)
  if (ok(await admin.from("workflows").select("id").eq("client_id", hq).contains("trigger_kinds", ["agency.payment_failed"]), "read the workflows").length === 0) await publishWorkflow(fx, { id: hq }, dunning);
  const calls = async () => ok(await admin.from("tasks").select("id").eq("client_id", hq).eq("title", "Second failed payment: call them"), "read the tasks").length;
  const before = await calls();
  const sub = subscription("cus_Apay", "past_due");
  const failed = invoice("cus_Apay", sub, 1);
  expect((await deliver(event("invoice.payment_failed", { id: failed.id, object: "invoice" }))).status).toBe(200);
  await ticks();
  const waiting = ok(await admin.from("enrollments").select("id, status, node_id").eq("client_id", hq).eq("contact_id", pat).eq("status", "active"), "read the runs");
  expect(waiting.map((r) => r.node_id)).toEqual(["n_dunwait01"]);
  stripe.subscriptions.get(sub)!.status = "active";
  stripe.invoices.get(failed.id)!.status = "paid";
  for (let i = 0; i < 2; i++) expect((await deliver(event("invoice.paid", { id: failed.id, object: "invoice" }))).status).toBe(200);
  const received = superuserQuery(
    `select subject_type, subject_id::text as subject, payload #>> '{vars,stripe_invoice_id}' as invoice from private.automation_events where kind = 'agency.payment_received' and external_id = 'paid:${failed.id}'`,
  );
  expect(received).toEqual([{ subject_type: "contact", subject: String(pat), invoice: failed.id }]);
  await drain();
  await ticks();
  expect(ok(await admin.from("enrollments").select("status").eq("id", waiting[0]!.id).single(), "read the run").status).toBe("exited"); // its goal: the payment
  expect(await calls()).toBe(before);
});

// A deal and its saved proposal draft in one client (a Sales pipeline with open, won and lost stages).
async function proposalDeal(clientId: number) {
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "sales", name: "Sales" }).select("id").single(), "add a pipeline").id;
  const stages = ok(
    await admin.from("pipeline_stages").insert([
      { client_id: clientId, pipeline_id: pipeline, key: "discovery_held", name: "Discovery held", kind: "open", position: 1 },
      { client_id: clientId, pipeline_id: pipeline, key: "won", name: "Won", kind: "won", position: 2 },
      { client_id: clientId, pipeline_id: pipeline, key: "lost", name: "Lost", kind: "lost", position: 3 },
    ]).select("id, key"),
    "add the stages",
  );
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Pat", last_name: "Hartley" }).select("id").single(), "add the prospect").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stages[0]!.id, contact_id: contact, name: "Hartley HVAC" }).select("id").single(), "add the deal").id;
  session.client = owner.client;
  const saved = await saveProposalDraft({ client_id: clientId, opportunity_id: deal, draft });
  if (!saved.ok) throw new Error(saved.error);
  return { deal, stages, proposalId: saved.data.id };
}

// Review M5 (EN167): the money goes to Trifecta's own Stripe account, so only a proposal made in the agency's own client for alerts gets a
// Trifecta Stripe link; any other client's proposal is refused before Stripe is called, and nothing is sent.
test("a proposal of any client but the agency's own gets no Trifecta payment link", async () => {
  ok(await admin.from("agency_offer").upsert({ agency_id: fx.agencyId, ...offer } as never, { onConflict: "agency_id" }).select("agency_id"), "save the plans and prices");
  const other = (await fx.client("Stripe Sold Agency", { connect: false })).id;
  const { proposalId } = await proposalDeal(other);
  const before = stripe.requests.length;
  expect(await sendProposal({ proposal_id: proposalId, valid_until: addDays(localDate(new Date(), "UTC"), 10), take_payment: true })).toEqual({
    ok: false,
    error: "Card payments go to the agency's own account, so they are offered only on proposals made in the agency's own client. Untick the payment button to send without it.",
  });
  expect(stripe.requests.length).toBe(before);
  expect(ok(await admin.from("proposal_versions").select("id").eq("proposal_id", proposalId), "read the versions")).toEqual([]);
});

test("a proposal sent with take payment carries a pay action, and paying moves the deal to won", async () => {
  const agency = hq; // the agency's own client for alerts (review M5)
  ok(await admin.from("agency_offer").upsert({ agency_id: fx.agencyId, ...offer } as never, { onConflict: "agency_id" }).select("agency_id"), "save the plans and prices");
  const { deal, stages, proposalId } = await proposalDeal(agency);
  const validUntil = addDays(localDate(new Date(), "UTC"), 10);

  // review M3 (EN167): an earlier send at another fee made its link and then failed; the fee was edited since. The key carries the amount,
  // so this send makes a new link instead of meeting Stripe's refusal of the same key with other parameters (verify row 36).
  const orphan = (await setupFeeLink(stripeClient(), proposalId, 1, 199_900)).url;

  // carry 4: Stripe still holding the key (409 idempotency_key_in_use) is "try again", and nothing is sent
  const busy = { status: 409, body: { error: { type: "idempotency_error", code: "idempotency_key_in_use", message: "in use" } } };
  stripe.failNext.push(busy, busy, busy);
  expect(await sendProposal({ proposal_id: proposalId, valid_until: validUntil, take_payment: true })).toEqual({
    ok: false,
    error: "Stripe is still making the payment link, so nothing was sent. Press Send proposal again in a moment.",
  });
  stripe.failNext.length = 0;
  expect(ok(await admin.from("proposal_versions").select("id").eq("proposal_id", proposalId), "read the versions")).toEqual([]);

  const sent = await sendProposal({ proposal_id: proposalId, valid_until: validUntil, take_payment: true });
  if (!sent.ok) throw new Error(sent.error);
  const links = [...stripe.links.values()].filter((l) => l.metadata.proposal_id === String(proposalId));
  expect(links.map((l) => l.form["line_items[0][price_data][unit_amount]"])).toEqual(["199900", "250000"]);
  const link = links[1];
  expect(link!.url).not.toBe(orphan);
  expect(link).toBeDefined();
  expect(link!.form).toMatchObject({
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": "250000", // Option A (Growth) setup fee, $2,500
    "line_items[0][quantity]": "1",
    "restrictions[completed_sessions][limit]": "1",
    "metadata[proposal_id]": String(proposalId),
  });
  expect(stripe.requests.filter((r) => r.path === "/v1/payment_links" && r.idempotencyKey === `proposal:${proposalId}:v1:250000:link`).length).toBeGreaterThan(0);
  const [version] = ok(await admin.from("proposal_versions").select("version, content").eq("proposal_id", proposalId), "read the version");
  const content = version!.content as unknown as ProposalContent;
  expect(content.next_steps.actions[0]).toEqual({ kind: "pay", label: "Pay the setup fee", url: link!.url, link_id: link!.id });

  // a delayed method completes unpaid (EN162): nothing is recorded until it succeeds
  const cs = sid("cs_test");
  stripe.sessions.set(cs, { id: cs, object: "checkout.session", payment_status: "unpaid", status: "complete", amount_total: 250_000, metadata: { proposal_id: String(proposalId) }, payment_link: link!.id });
  expect((await deliver(event("checkout.session.completed", { id: cs, object: "checkout.session" }))).status).toBe(200);
  expect(ok(await admin.from("payments").select("id").eq("client_id", agency), "read the payments")).toEqual([]);
  stripe.sessions.get(cs)!.payment_status = "paid";
  expect((await deliver(event("checkout.session.async_payment_succeeded", { id: cs, object: "checkout.session" }))).status).toBe(200);
  // another event for the same payment records nothing more (keyed on the session id)
  expect((await deliver(event("checkout.session.completed", { id: cs, object: "checkout.session" }))).status).toBe(200);
  expect(ok(await admin.from("payments").select("provider, provider_payment_id, amount_cents, status, opportunity_id").eq("client_id", agency), "read the payments")).toEqual([
    { provider: "stripe", provider_payment_id: cs, amount_cents: 250_000, status: "succeeded", opportunity_id: deal },
  ]);
  expect(ok(await admin.from("invoices").select("provider_invoice_id, status, number, total_cents").eq("client_id", agency), "read the invoices")).toEqual([
    { provider_invoice_id: link!.id, status: "paid", number: "INV-0001", total_cents: 250_000 },
  ]);
  const won = ok(await admin.from("opportunities").select("status, stage_id").eq("id", deal).single(), "read the deal");
  expect(won).toEqual({ status: "won", stage_id: stages.find((s) => s.key === "won")!.id });
});

// FR66, PR6: Trifecta bills flat prices only. Every price this code made in the tests above (the mock records each price create and each
// payment link's inline price) is a one-time amount; nothing is metered and no usage is reported.
test("no price Trifecta creates is metered", () => {
  expect(stripe.prices.length).toBeGreaterThan(0);
  for (const price of stripe.prices) {
    expect(Number(price.unit_amount), JSON.stringify(price)).toBeGreaterThan(0);
    expect(price["recurring.usage_type"]).not.toBe("metered");
    expect(Object.keys(price).some((k) => k.startsWith("recurring"))).toBe(false);
  }
  expect(stripe.requests.filter((r) => /meter|usage_record/.test(r.path))).toEqual([]);
});

// Task 26, carry 20 (EN174): money Stripe took is never dropped. The payment goes to the proposal's own client whenever one of its versions
// offered that link, even after the agency chose another client for alerts; a paid session for a link no version offered answers 500 (Stripe
// tries again) and logs codes and ids only.
// The agency's own client for alerts, made for one test (its own Sales pipeline), and put back to hq after it.
async function alertClient(name: string): Promise<number> {
  const id = (await fx.client(`${name} ${randomUUID().slice(0, 6)}`, { connect: false })).id;
  ok(await admin.from("agencies").update({ alert_client_id: id }).eq("id", fx.agencyId).select("id"), "choose the alert client");
  return id;
}

test("a paid setup fee is recorded on the proposal's own client even after the alert client changed; an unknown link stays retryable", async () => {
  ok(await admin.from("agency_offer").upsert({ agency_id: fx.agencyId, ...offer } as never, { onConflict: "agency_id" }).select("agency_id"), "save the plans and prices");
  const own = await alertClient("Stripe HQ carry 20");
  const { proposalId } = await proposalDeal(own);
  const sent = await sendProposal({ proposal_id: proposalId, valid_until: addDays(localDate(new Date(), "UTC"), 10), take_payment: true });
  if (!sent.ok) throw new Error(sent.error);
  const link = [...stripe.links.values()].find((l) => l.metadata.proposal_id === String(proposalId))!;
  ok(await admin.from("agencies").update({ alert_client_id: hq }).eq("id", fx.agencyId).select("id"), "choose another alert client");
  try {
    const cs = sid("cs_test");
    stripe.sessions.set(cs, { id: cs, object: "checkout.session", payment_status: "paid", status: "complete", amount_total: 250_000, metadata: { proposal_id: String(proposalId) }, payment_link: link.id });
    expect((await deliver(event("checkout.session.completed", { id: cs, object: "checkout.session" }))).status).toBe(200);
    expect(ok(await admin.from("payments").select("provider_payment_id").eq("client_id", own).eq("provider_payment_id", cs), "read the payment")).toHaveLength(1);

    const logged: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
    const stray = sid("cs_test");
    stripe.sessions.set(stray, { id: stray, object: "checkout.session", payment_status: "paid", status: "complete", amount_total: 250_000, metadata: { proposal_id: String(proposalId) }, payment_link: sid("plink") });
    const strayEvent = event("checkout.session.completed", { id: stray, object: "checkout.session" });
    expect((await deliver(strayEvent)).status).toBe(500);
    spy.mockRestore();
    expect(ok(await admin.from("payments").select("id").eq("provider_payment_id", stray), "read the payments")).toEqual([]);
    expect(JSON.stringify(logged)).toContain("STRIPE_LINK_UNKNOWN");
    const { data: seen } = await admin.rpc("stripe_event_seen", { p_event_id: strayEvent.id });
    expect(seen).toBe(false); // not marked done: Stripe sends it again
  } finally {
    ok(await admin.from("agencies").update({ alert_client_id: hq }).eq("id", fx.agencyId).select("id"), "put the alert client back");
  }
});

// Task 26, carry 12 (Task 25 review M4): a proposal sent again turns off the earlier version's payment link, so only the newest version can
// be paid; a version sent without payment turns off the one before it too.
test("a new version of a proposal turns off the earlier version's payment link", async () => {
  ok(await admin.from("agency_offer").upsert({ agency_id: fx.agencyId, ...offer } as never, { onConflict: "agency_id" }).select("agency_id"), "save the plans and prices");
  const own = await alertClient("Stripe HQ carry 12");
  const { proposalId } = await proposalDeal(own);
  const validUntil = addDays(localDate(new Date(), "UTC"), 10);
  const links = () => [...stripe.links.values()].filter((l) => l.metadata.proposal_id === String(proposalId));
  const send = async (take_payment: boolean) => {
    const sent = await sendProposal({ proposal_id: proposalId, valid_until: validUntil, take_payment });
    if (!sent.ok) throw new Error(sent.error);
    return links().map((l) => l.active);
  };
  expect(await send(true)).toEqual([true]);
  expect(await send(true)).toEqual([false, true]); // version 2 is the only one that can be paid
  expect(await send(false)).toEqual([false, false]); // version 3 offers no payment, and version 2 can no longer be paid
  ok(await admin.from("agencies").update({ alert_client_id: hq }).eq("id", fx.agencyId).select("id"), "put the alert client back");
});
