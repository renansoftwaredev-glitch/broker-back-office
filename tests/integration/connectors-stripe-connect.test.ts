// Stripe Connect for clients (engine Task 26), end to end against the local Supabase and the Stripe mock (tests/integration/mocks/stripe.ts;
// nothing reaches Stripe): Connect Stripe (the action makes a session-bound state and sends the owner to Stripe's OAuth page), the callback
// (the code exchanged once, only the account id kept), links, invoices and refunds made on the client's own account with no application fee,
// the connected-accounts webhook (signature, livemode, account lookup, re-fetch), the overdue sweep and the invoice chaser, deauthorization,
// and Disconnect for Stripe and Google. Signatures come from the SDK's own generateTestHeaderString. Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { POST } from "@/app/api/hooks/stripe/connect/[hookKey]/route";
import { loadHealth } from "@/lib/hq/health";
import { GET as callbackGet } from "@/app/api/oauth/stripe/callback/route";
import { markHealthProblemDone } from "@/lib/actions/alerts";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { disconnectProvider, startStripeConnect } from "@/lib/actions/connections";
import { recordPayment } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { stripeCard, STRIPE_API_VERSION } from "@/lib/connectors/stripe/spec";
import { googleCard } from "@/lib/connectors/google/spec";
import type { Json } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { stripeProvider } from "@/lib/payments/providers/stripe";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger, webhookFailureProblems, webhookFailures } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type GoogleMock, startGoogleMock } from "./mocks/google";
import { startStripeMock, type StripeMock } from "./mocks/stripe";

const admin = localAdmin();
const APP = "http://app.example.test";
const CONNECT_CLIENT = "ca_integration_test_client";
const SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const PATH_KEY = randomBytes(24).toString("base64url"); // Task 92 (C06): STRIPE_WEBHOOK_PATH_KEY
const ZONE = "America/Chicago";
const signer = new Stripe("sk_test_signer_only", { apiVersion: STRIPE_API_VERSION }); // signs test events; makes no request
const quiet = { error: () => {} };
const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
const chaser = hvac.workflows!.invoice_chaser!.definition as WorkflowDefinition;
let stripe: StripeMock;
let google: GoogleMock;
let fx: Fixture;
let owner: Member;
let logged: unknown[][] = [];

const sid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
const event = (type: string, object: Record<string, unknown>, account: string | null, over: Record<string, unknown> = {}) => ({
  id: sid("evt"), object: "event", api_version: STRIPE_API_VERSION, created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1, request: null, type,
  data: { object }, ...(account && { account }), ...over,
});
const deliver = (e: object) => {
  const payload = JSON.stringify(e);
  return POST(new Request(`${APP}/api/hooks/stripe/connect/${PATH_KEY}`, { method: "POST", body: payload, headers: { "content-type": "application/json", "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } }), { params: Promise.resolve({ hookKey: PATH_KEY }) });
};
const today = () => localDate(new Date(), ZONE);

// A client that sends email (the fake sender stands in for Gmail), with a phone for {{business.phone}}.
async function client(name: string, packKey: string | null = null): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, pack_key: packKey }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
const contact = async (clientId: number, email = "ana@example.test") =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", email }).select("id").single(), "make a contact").id;
async function invoice(clientId: number, contactId: number, values: Record<string, unknown> = {}) {
  return ok(
    await admin
      .from("invoices")
      .insert({ client_id: clientId, contact_id: contactId, provider: "manual", status: "open", total_cents: 50_000, description: "Furnace repair", due_on: addDays(today(), -1), ...values } as never)
      .select("id, number")
      .single(),
    "make an invoice",
  ) as { id: number; number: string };
}

// Connect Stripe as the member: the action answers only when it refuses; otherwise it sends the owner to Stripe's page. Stripe's page
// then sends the browser back to the callback with a code (the mock's, for `account`) and the state.
async function startConnect(member: Member, clientId: number) {
  session.client = member.client;
  session.redirectedTo = null;
  const refused = await startStripeConnect({ client_id: clientId }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  return { refused, url: session.redirectedTo as string | null }; // set by the redirect mock
}
async function callback(member: Member, query: string): Promise<string> {
  session.client = member.client;
  const response = await callbackGet(new NextRequest(`${APP}/api/oauth/stripe/callback?${query}`));
  expect(response.status).toBe(303);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const to = new URL(response.headers.get("location")!);
  return to.pathname + to.search;
}
async function connect(clientId: number, account = sid("acct")): Promise<string> {
  const { refused, url } = await startConnect(owner, clientId);
  if (refused) throw new Error(`Connect Stripe was refused: ${JSON.stringify(refused)}`);
  const state = new URL(url!).searchParams.get("state")!;
  const code = sid("ac");
  stripe.codes.set(code, account);
  expect(await callback(owner, `code=${code}&scope=read_write&state=${encodeURIComponent(state)}`)).toBe(`/clients/${clientId}/settings/connections?connected=stripe`);
  return account;
}
const connection = async (clientId: number) =>
  (await admin.from("connections").select("status, account_ref, last_error_code, vault_secret_name, scopes").eq("client_id", clientId).eq("provider", "stripe").maybeSingle()).data;
const setDefault = async (clientId: number, provider: string) =>
  ok(await admin.from("payment_settings").upsert({ client_id: clientId, default_provider: provider }, { onConflict: "client_id" }).select("client_id"), "set the default provider");
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, node_id, error_code, wait").eq("workflow_id", workflowId).order("id"), "read the runs");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks").map((t) => t.title);
// The run's time has come (the claim reads the database's clock): a duration wait's time is moved to now.
async function due(runId: number) {
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  const w = wait as Record<string, Json>;
  const past = new Date(Date.now() - 1_000).toISOString();
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: { ...w, ...("until" in w ? { until: past } : {}), ...("timeout_at" in w ? { timeout_at: past } : {}) } }).eq("id", runId).select("id"), "make the run due");
}
const sweep = () => (superuserQuery("select private.invoice_overdue_sweep() as n") as { n: number }[])[0]!.n;
const drain = async () => {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
};
const ticks = async (email: ReturnType<typeof fakeEmail>, n = 3) => {
  for (let i = 0; i < n; i++) await tick({ providers: { email: email.sender }, log: quiet });
};
// A paid Checkout Session of a payment link on `account`, and its event.
function paidSession(account: string, link: string, cents: number) {
  const cs = sid("cs_test");
  const pi = sid("pi");
  stripe.sessions.set(cs, { id: cs, object: "checkout.session", payment_status: "paid", status: "complete", amount_total: cents, metadata: {}, payment_link: link, payment_intent: pi, account });
  return { pi, event: event("checkout.session.completed", { id: cs, object: "checkout.session" }, account) };
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("STRIPE_CONNECT_CLIENT_ID", CONNECT_CLIENT);
  vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("STRIPE_WEBHOOK_PATH_KEY", PATH_KEY);
  vi.stubEnv("GOOGLE_CLIENT_ID", "integration-stripe-google");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "integration-stripe-google-secret");
  stripe = await startStripeMock();
  google = await startGoogleMock({ clientId: "integration-stripe-google", clientSecret: "integration-stripe-google-secret" });
  vi.stubEnv("GOOGLE_BASE_URL", google.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  await drain(); // events left by earlier runs or the demo seed
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(() => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  // logs carry codes and ids: never an OAuth code, a token or the webhook secret
  const text = JSON.stringify(logged);
  expect(text).not.toContain(SECRET);
  expect(text).not.toMatch(/sk_test_never_kept|rt_never_kept|ac_[0-9a-f]{16}/);
});
afterAll(async () => {
  await fx?.cleanup();
  await stripe?.close();
  await google?.close();
  vi.unstubAllEnvs();
});

test("connecting Stripe keeps only the account id, exchanges the code once, and makes invoices with their pay link on that account", async () => {
  const c = await client("Stripe shop");
  const { url } = await startConnect(owner, c);
  const asked = Object.fromEntries(new URL(url!).searchParams);
  expect(url!.startsWith("https://connect.stripe.com/oauth/authorize?")).toBe(true);
  expect(asked).toMatchObject({ response_type: "code", client_id: CONNECT_CLIENT, scope: "read_write", redirect_uri: `${APP}/api/oauth/stripe/callback` });
  const code = sid("ac");
  const account = sid("acct");
  stripe.codes.set(code, account);
  expect(await callback(owner, `code=${code}&state=${encodeURIComponent(asked.state!)}`)).toBe(`/clients/${c}/settings/connections?connected=stripe`);
  expect(await connection(c)).toEqual({ status: "connected", account_ref: account, last_error_code: null, vault_secret_name: null, scopes: ["read_write"] });
  // a reload of the callback: the state is used, so the code is never sent to Stripe again (verify row 11)
  expect(await callback(owner, `code=${code}&state=${encodeURIComponent(asked.state!)}`)).toBe(`/clients/${c}/settings/connections?error=stripe_state`);
  expect(stripe.requests.filter((r) => r.path === "/oauth/token")).toHaveLength(1);
  expect(stripe.connected.has(account)).toBe(true);

  // the hosted invoice made on this account at its first Send is in invoices-run.test.ts (Task 34a: a new invoice is a draft until Send)
});

test("a Stripe connection for a credit-repair client is refused, even from the callback", async () => {
  for (const pack of ["credit-repair", "funding"]) {
    const c = await client(`Stripe ${pack}`, pack);
    const { refused, url } = await startConnect(owner, c);
    expect(refused).toEqual({ ok: false, error: CODE_MESSAGES.PY001 });
    expect(url).toBeNull();
    // a valid state made some other way: the callback stores nothing and never uses the code
    session.client = owner.client;
    const { data: state, error } = await owner.client.rpc("oauth_state_create", { p_client_id: c, p_provider: "stripe", p_scopes: ["read_write"] });
    expect(error).toBeNull();
    const before = stripe.requests.length;
    const code = sid("ac");
    stripe.codes.set(code, sid("acct"));
    expect(await callback(owner, `code=${code}&state=${c}.${state}`)).toBe(`/clients/${c}/settings/connections?error=stripe_not_allowed`);
    expect(stripe.requests.length).toBe(before);
    expect(await connection(c)).toBeNull();
  }
});

test("a Stripe create retried after a timeout sends the same Idempotency-Key and makes one link", async () => {
  const c = await client("Stripe retry");
  const account = await connect(c);
  const ctx = { clientId: c, db: scopedDb(admin, c) };
  const input = { amountCents: 9_900, description: "Drain cleaning", contact: { email: null, name: null } };
  const fail = { status: 500, body: { error: { type: "api_error", message: "down" } } };
  stripe.failNext.push(fail, fail, fail, fail);
  await expect(stripeProvider.createLink(ctx, input, "run:1:n_link:1")).rejects.toMatchObject({ code: "STRIPE_HTTP_500" });
  stripe.failNext.length = 0;
  const first = await stripeProvider.createLink(ctx, input, "run:1:n_link:1");
  const again = await stripeProvider.createLink(ctx, input, "run:1:n_link:1");
  expect(again).toEqual(first);
  const sends = stripe.requests.filter((r) => r.path === "/v1/payment_links" && r.account === account);
  expect(sends.length).toBeGreaterThanOrEqual(3);
  expect(new Set(sends.map((r) => r.idempotencyKey))).toEqual(new Set(["run:1:n_link:1:link"]));
  expect([...stripe.links.values()].filter((l) => l.account === account)).toHaveLength(1);
});

test("a Connect event for an account no client owns is ignored", async () => {
  const before = { requests: stripe.requests.length, payments: ok(await admin.from("payments").select("id"), "read the payments").length };
  const res = await deliver(event("charge.refunded", { id: sid("ch"), object: "charge" }, sid("acct")));
  expect(res.status).toBe(200);
  expect(stripe.requests.length).toBe(before.requests); // nothing re-fetched
  expect(ok(await admin.from("payments").select("id"), "read the payments")).toHaveLength(before.payments);
  // no account at all: ignored too
  expect((await deliver(event("charge.refunded", { id: sid("ch"), object: "charge" }, null))).status).toBe(200);
  expect(stripe.requests.length).toBe(before.requests);
});

// Fix round 1 (review M3): the checks between the signature and the write, each on a client that owns the account.
test("a Connect event is applied once, only when paid, and never across modes", async () => {
  const c = await client("Stripe events");
  const account = await connect(c);
  const ana = await contact(c);
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 30_000, description: "Repair", contact: { email: null, name: null } }, "run:6:n_link:1");
  const inv = await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, kind: "payment_link", total_cents: 30_000, hosted_url: link.url, due_on: null });
  const payments = async () => ok(await admin.from("payments").select("provider_payment_id, status").eq("client_id", c), "read the payments");
  const { pi, event: completed } = paidSession(account, link.providerInvoiceId, 30_000);
  const session = [...stripe.sessions.values()].find((x) => x.payment_intent === pi)!;
  // a test event at a live key's mode is dropped before anything is read
  const before = stripe.requests.length;
  expect((await deliver({ ...completed, id: sid("evt"), livemode: true })).status).toBe(200);
  expect(stripe.requests.length).toBe(before);
  // a delayed method completes unpaid: nothing is recorded (EN162)
  session.payment_status = "unpaid";
  expect((await deliver(completed)).status).toBe(200);
  expect(await payments()).toEqual([]);
  // its async success records it; the same event delivered again is applied once (no second re-fetch)
  session.payment_status = "paid";
  const succeeded = event("checkout.session.async_payment_succeeded", { id: session.id, object: "checkout.session" }, account);
  expect((await deliver(succeeded)).status).toBe(200);
  const fetched = stripe.requests.filter((x) => x.path.startsWith(`/v1/checkout/sessions/${session.id}`)).length;
  expect((await deliver(succeeded)).status).toBe(200);
  expect(stripe.requests.filter((x) => x.path.startsWith(`/v1/checkout/sessions/${session.id}`)).length).toBe(fetched);
  expect(await payments()).toEqual([{ provider_payment_id: pi, status: "succeeded" }]);
  expect(ok(await admin.from("invoices").select("status").eq("id", inv.id).single(), "read the invoice").status).toBe("paid");
});

// Review I1: only an account Stripe says is gone (403 account_invalid), an object Stripe cannot find (404), or a connection already
// stopped is "nothing to do"; any other refused re-fetch (the platform key missing a permission) answers 500, so Stripe sends it again.
test("a paid session whose re-fetch is refused for a permission answers 500 and is recorded when Stripe sends it again", async () => {
  const c = await client("Stripe permission");
  const account = await connect(c);
  const ana = await contact(c);
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 12_000, description: "Visit", contact: { email: null, name: null } }, "run:7:n_link:1");
  await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, kind: "payment_link", total_cents: 12_000, hosted_url: link.url, due_on: null });
  const paid = paidSession(account, link.providerInvoiceId, 12_000);
  stripe.failNext.push({ status: 403, body: { error: { type: "invalid_request_error", code: "permission_error", message: "The key lacks a permission" } } });
  expect((await deliver(paid.event)).status).toBe(500);
  const { data: seen } = await admin.rpc("stripe_event_seen", { p_event_id: paid.event.id });
  expect(seen).toBe(false);
  expect(ok(await admin.from("payments").select("id").eq("client_id", c), "read the payments")).toEqual([]);
  expect((await deliver(paid.event)).status).toBe(200); // Stripe's redelivery
  expect(ok(await admin.from("payments").select("provider_payment_id").eq("client_id", c), "read the payments")).toEqual([{ provider_payment_id: paid.pi }]);
  // a 401 (a wrong platform key) is retried too
  const again = paidSession(account, link.providerInvoiceId, 12_000);
  stripe.failNext.push({ status: 401, body: { error: { type: "invalid_request_error", message: "Invalid API Key" } } });
  expect((await deliver(again.event)).status).toBe(500);
});

// Task 92 (C81; review m5): a paid event that fails the same way on every retry (SQLSTATE class 22 or 23) answers 200 with its code
// logged and still counts under "app"; contention still answers 500. Fix round 2 (Ruling EN240): as Stripe never sends it again, it
// opens exactly one Health problem in plain words, which Agency HQ shows; the same failure again does not open another; the health check
// leaves it open, and an owner closes it with Mark done.
test("a paid event that fails the same way on every retry answers 200 with a logged code, and leaves one lasting Health problem", async () => {
  const c = await client("Stripe settled failure");
  const account = await connect(c);
  const ana = await contact(c);
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 9_000, description: "Tune-up", contact: { email: null, name: null } }, "run:8:n_link:1");
  await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, kind: "payment_link", total_cents: 9_000, hosted_url: link.url, due_on: null });
  const fn = `test_connect_fail_${c}`;
  trackTestTrigger(fn, "payments");
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before insert on public.payments for each row when (new.client_id = ${c}) execute function public.${fn}()`);
  superuserExec("delete from private.webhook_health where provider = 'stripe' and account = 'app'");
  clearWebhookFailures();
  const name = ok(await admin.from("clients").select("name").eq("id", c).single(), "read the client").name;
  // Task R6f-3 (P1): Health is the platform's own agency's, so this test's agency is made it, and put back after
  const ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  try {
    const paid = paidSession(account, link.providerInvoiceId, 9_000);
    expect((await deliver(paid.event)).status).toBe(500);
    expect(await webhookFailureProblems()).toEqual([]); // contention: Stripe sends it again, nothing lasting
    fail("23514");
    expect((await deliver(paid.event)).status).toBe(200);
    expect(JSON.stringify(logged)).toContain("DB_23514");
    expect(await webhookFailures("stripe", "app", 2)).toBe(2);
    expect(ok(await admin.from("payments").select("id").eq("client_id", c), "read the payments")).toEqual([]);

    // one lasting problem, in plain words, with what to do
    const [problem, ...more] = await webhookFailureProblems(1);
    expect(more).toEqual([]);
    expect(problem!.key).toMatch(/^payment_unrecorded:stripe\.[0-9a-f]{32}$/);
    expect(problem!.words).toBe(`A payment notification from Stripe for ${name} could not be recorded (code 23514).`);
    expect(problem!.todo).toBe(`Open ${name}, Payments, and check the payment by hand against Stripe (notification ${paid.event.id}): record it if it is missing. Then press Mark done here.`);
    expect(JSON.stringify(problem)).not.toMatch(/cs_|pi_/); // the event's id only: no session or payment id
    // Agency HQ's System health shows it to an owner
    session.client = owner.client;
    expect((await loadHealth())!.problems).toContainEqual(expect.objectContaining({ id: problem!.id, words: problem!.words, todo: problem!.todo }));
    // the same failure again (a resend from Stripe's dashboard) does not open a second one
    expect((await deliver(paid.event)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await webhookFailureProblems()).map((p) => p.id)).toEqual([problem!.id]);
    // the health check closes only what it found itself
    superuserQuery("select private.health_check()");
    expect((await webhookFailureProblems()).map((p) => p.id)).toEqual([problem!.id]);
    // an owner marks it done
    expect(await markHealthProblemDone({ id: problem!.id })).toEqual({ ok: true, data: { done: true } });
    expect(await webhookFailureProblems()).toEqual([]);
    expect(await markHealthProblemDone({ id: problem!.id })).toEqual({ ok: true, data: { done: false } });
  } finally {
    expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
    superuserExec(`drop trigger if exists ${fn} on public.payments`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'stripe' and account = 'app'");
    clearWebhookFailures();
  }
});

// Fix round 3 (re-review R1-m4): the lasting problem says what kind of notice could not be recorded: here Stripe's disconnect notice,
// with what to check (the Stripe card), not "check the payment"
test("a deauthorization that fails the same way every time leaves a Stripe disconnect notice problem", async () => {
  const c = await client("Stripe deauth failure");
  const account = await connect(c);
  const name = ok(await admin.from("clients").select("name").eq("id", c).single(), "read the client").name;
  const fn = `test_deauth_fail_${c}`;
  trackTestTrigger(fn, "connections");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '23514'; end $f$`);
  superuserExec(`create trigger ${fn} before update on public.connections for each row when (new.client_id = ${c} and new.last_error_code = 'STRIPE_DEAUTHORIZED') execute function public.${fn}()`);
  clearWebhookFailures();
  try {
    stripe.connected.delete(account);
    expect((await deliver(event("account.application.deauthorized", { id: "ca_x", object: "application" }, account))).status).toBe(200);
    const problems = await webhookFailureProblems(1);
    expect(problems.map((p) => p.words)).toEqual([`A Stripe disconnect notice for ${name} could not be recorded (code 23514).`]);
    expect(problems[0]!.todo).toMatch(new RegExp(`^Open ${name}, Settings, Connections: if the Stripe card still says Connected`));
  } finally {
    superuserExec(`drop trigger if exists ${fn} on public.connections`);
    superuserExec(`drop function if exists public.${fn}()`);
    clearWebhookFailures();
  }
});

test("a refund event updates the payment and emits payment.refunded", async () => {
  const c = await client("Stripe refund");
  const account = await connect(c);
  await setDefault(c, "stripe");
  const ana = await contact(c);
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 40_000, description: "Tune-up", contact: { email: null, name: null } }, "run:2:n_link:1");
  const inv = await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, kind: "payment_link", total_cents: 40_000, hosted_url: link.url, due_on: null });
  const paid = paidSession(account, link.providerInvoiceId, 40_000);
  expect((await deliver(paid.event)).status).toBe(200);
  expect(ok(await admin.from("invoices").select("status").eq("id", inv.id).single(), "read the invoice").status).toBe("paid");
  const ch = sid("ch");
  stripe.charges.set(ch, { id: ch, object: "charge", amount: 40_000, amount_refunded: 15_000, payment_intent: paid.pi, account });
  expect((await deliver(event("charge.refunded", { id: ch, object: "charge", amount_refunded: 1 }, account))).status).toBe(200);
  expect(ok(await admin.from("payments").select("provider_payment_id, amount_cents, refunded_cents, status").eq("client_id", c), "read the payment")).toEqual([
    { provider_payment_id: paid.pi, amount_cents: 40_000, refunded_cents: 15_000, status: "partially_refunded" }, // the re-fetched charge, not the event's copy
  ]);
  expect(fx.automationEventRows({ id: c }).map((e) => e.kind)).toContain("payment.refunded");
  // a refund of a charge Trifecta never recorded (the client's own other sales) writes nothing
  const other = sid("ch");
  stripe.charges.set(other, { id: other, object: "charge", amount: 9_000, amount_refunded: 9_000, payment_intent: sid("pi"), account });
  expect((await deliver(event("charge.refunded", { id: other, object: "charge" }, account))).status).toBe(200);
  expect(ok(await admin.from("payments").select("id").eq("client_id", c), "read the payments")).toHaveLength(1);
});

test("the invoice chaser sends days 1, 7 and 14, one chase per day, a day-30 task, and stops on payment", async () => {
  const c = await client("Chaser");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, chaser);
  const inv = await invoice(c, ana, { hosted_url: "https://invoice.stripe.com/i/acct_x/in_chase" });
  await invoice(c, ana, { status: "paid", amount_paid_cents: 50_000, total_cents: 50_000 }); // never swept
  await invoice(c, ana, { due_on: today() }); // due today: not yet
  const email = fakeEmail();
  expect(sweep()).toBeGreaterThanOrEqual(1);
  expect(fx.automationEventRows({ id: c }).filter((e) => e.kind === "invoice.overdue").map((e) => e.external_id)).toEqual([`overdue:${inv.id}:${today()}`]);
  await drain();
  await ticks(email);
  const mine = () => email.sent.filter((m) => m.to === "ana@example.test");
  // day 1: the text goes by email until A2P is approved (EN141's fallback)
  expect(mine().map((m) => m.subject)).toEqual([`Invoice ${inv.number} is past due`]);
  // Task 35 (the 34b carry): the chase links the invoice's own page, whose Pay button is Stripe's hosted invoice
  const page = /\/i\/([A-Za-z0-9_-]{43})/.exec(mine()[0]!.body)?.[1];
  expect(page).toBeDefined();
  expect(ok(await admin.rpc("invoice_view", { p_token: page!, p_record: false }), "read the page")).toMatchObject({ pay_url: "https://invoice.stripe.com/i/acct_x/in_chase" });
  // the sweep the next hour emits nothing for the same local day, and a later day's event starts no second run (re-entry never)
  expect(sweep()).toBe(0);
  ok(await admin.rpc("engine_event_add", { p_client_id: c, p_kind: "invoice.overdue", p_source: "sweep", p_external_id: `overdue:${inv.id}:${addDays(today(), 1)}`, p_subject_type: "invoice", p_subject_id: inv.id, p_contact_id: ana, p_payload: { match: {} } }), "add the next day's event");
  await drain();
  await ticks(email);
  let [run] = await runOf(workflowId);
  expect(await runOf(workflowId)).toHaveLength(1);
  expect(mine()).toHaveLength(1);
  // day 7, day 14
  for (const subject of [`Invoice ${inv.number} is still open`, `Invoice ${inv.number} is still unpaid`]) { // Task 100c: firmer words
    await due(run!.id);
    await ticks(email);
    expect(mine().at(-1)!.subject).toBe(subject);
  }
  expect(mine()).toHaveLength(3);
  // day 30: a call task, and the run ends
  await due(run!.id);
  await ticks(email);
  expect(await tasksOf(c)).toEqual([`Call about invoice ${inv.number}`]);
  [run] = await runOf(workflowId);
  expect(run!.status).toBe("completed");

  // a second invoice, paid by Stripe after the first chase: the run exits on its goal and sends nothing more
  const account = await connect(c);
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 50_000, description: "Job", contact: { email: null, name: null } }, "run:3:n_link:1");
  const second = await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, hosted_url: link.url });
  sweep();
  await drain();
  await ticks(email);
  expect(mine()).toHaveLength(4);
  expect((await deliver(paidSession(account, link.providerInvoiceId, 50_000).event)).status).toBe(200);
  await drain();
  await ticks(email);
  const runs = await runOf(workflowId);
  expect(runs.at(-1)!.status).toBe("exited");
  await due(runs.at(-1)!.id).catch(() => {});
  await ticks(email);
  expect(mine()).toHaveLength(4);
  expect(ok(await admin.from("invoices").select("status").eq("id", second.id).single(), "read the invoice").status).toBe("paid");
});

test("a recorded check stops the chaser too", async () => {
  const c = await client("Chaser check");
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, chaser);
  // a Stripe invoice (its pay link is in the chase) that the customer pays by check
  const inv = await invoice(c, ana, { hosted_url: "https://invoice.stripe.com/i/acct_y/in_check" });
  const email = fakeEmail();
  sweep();
  await drain();
  await ticks(email);
  expect(email.sent.filter((m) => m.to === "ana@example.test")).toHaveLength(1);
  session.client = owner.client;
  const paid = await recordPayment({ invoice_id: inv.id, amount: "500", method: "check" });
  if (!paid.ok) throw new Error(paid.error);
  await drain();
  await ticks(email);
  const [run] = await runOf(workflowId);
  expect(run!.status).toBe("exited");
  expect(email.sent.filter((m) => m.to === "ana@example.test")).toHaveLength(1);
});

test("a dispute ends the chaser on its goal, and an invoice voided in Stripe ends it too", async () => {
  const c = await client("Chaser dispute");
  const account = await connect(c);
  const ana = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, chaser);
  const email = fakeEmail();
  // a deposit was paid by Stripe before the due date; the rest is overdue
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 10_000, description: "Deposit", contact: { email: null, name: null } }, "run:4:n_link:1");
  const inv = await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, hosted_url: link.url, total_cents: 50_000, due_on: addDays(today(), 3) });
  const paid = paidSession(account, link.providerInvoiceId, 10_000);
  expect((await deliver(paid.event)).status).toBe(200);
  await drain();
  ok(await admin.from("invoices").update({ due_on: addDays(today(), -1) }).eq("id", inv.id).select("id"), "the rest is now overdue");
  sweep();
  await drain();
  await ticks(email);
  expect(email.sent.filter((m) => m.to === "ana@example.test")).toHaveLength(1);
  const dp = sid("dp");
  stripe.disputes.set(dp, { id: dp, object: "dispute", amount: 10_000, charge: sid("ch"), payment_intent: paid.pi, status: "warning_needs_response", account });
  expect((await deliver(event("charge.dispute.created", { id: dp, object: "dispute" }, account))).status).toBe(200);
  await drain();
  await ticks(email);
  expect((await runOf(workflowId)).at(-1)!.status).toBe("exited");
  expect(fx.automationEventRows({ id: c }).map((e) => e.kind)).toContain("payment.disputed");

  // another overdue invoice, voided in the client's own Stripe dashboard: closed here, and its chaser ends
  const made = await stripeProvider.createInvoice!({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 20_000, description: "Repair", dueOn: null, triedAt: new Date().toISOString(), contact: { email: "ana@example.test", name: "Ana" } }, "invoice:test:void");
  const voided = await invoice(c, ana, { provider: "stripe", provider_invoice_id: made.providerInvoiceId, hosted_url: made.url });
  sweep();
  await drain();
  await ticks(email);
  stripe.invoices.get(made.providerInvoiceId)!.status = "void";
  expect((await deliver(event("invoice.voided", { id: made.providerInvoiceId, object: "invoice" }, account))).status).toBe(200);
  expect(ok(await admin.from("invoices").select("status").eq("id", voided.id).single(), "read the invoice").status).toBe("void");
  await drain();
  await ticks(email);
  expect((await runOf(workflowId)).at(-1)!.status).toBe("exited");
});

// Task 34a (Task 26 re-review carry): money taken just before a disconnect is never lost. The event's own payload (Snapshot) records it,
// only for an invoice or link Trifecta made.
test("a paid event after a disconnect, or on a stopped connection, is recorded from its payload when the invoice or link was Trifecta's", async () => {
  const c = await client("Paid after disconnect");
  const account = await connect(c);
  const ana = await contact(c);
  const made = await stripeProvider.createInvoice!({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 20_000, description: "Repair", dueOn: null, triedAt: new Date().toISOString(), contact: { email: "ana@example.test", name: "Ana" } }, `invoice:test:${randomUUID()}`);
  const inv = await invoice(c, ana, { provider: "stripe", provider_invoice_id: made.providerInvoiceId, hosted_url: made.url, total_cents: 20_000 });
  ok(await admin.from("connections").delete().eq("client_id", c).eq("provider", "stripe").select("id"), "disconnect");
  stripe.connected.delete(account);
  const paidAt = Math.floor(Date.now() / 1000);
  const before = stripe.requests.length;
  expect((await deliver(event("invoice.paid", { id: made.providerInvoiceId, object: "invoice", status: "paid", amount_paid: 20_000, status_transitions: { paid_at: paidAt } }, account))).status).toBe(200);
  expect(stripe.requests.length).toBe(before); // nothing re-fetched: the access is gone
  expect(ok(await admin.from("invoices").select("status, amount_paid_cents").eq("id", inv.id).single(), "read the invoice")).toEqual({ status: "paid", amount_paid_cents: 20_000 });
  // an invoice Trifecta never made records nothing
  expect((await deliver(event("invoice.paid", { id: sid("in"), object: "invoice", status: "paid", amount_paid: 5_000 }, account))).status).toBe(200);
  expect(ok(await admin.from("payments").select("amount_cents").eq("client_id", c), "read the payments")).toEqual([{ amount_cents: 20_000 }]);

  // a stopped connection (Stripe took the access away): a paid session of our link, from the payload
  const d = await client("Paid while stopped");
  const other = await connect(d);
  const k = await contact(d);
  const link = sid("plink");
  await invoice(d, k, { provider: "stripe", provider_invoice_id: link, kind: "payment_link", total_cents: 7_500 });
  ok(await admin.from("connections").update({ status: "invalid", last_error_code: "STRIPE_DEAUTHORIZED" }).eq("client_id", d).eq("provider", "stripe").select("id"), "stop the connection");
  stripe.connected.delete(other);
  const session = { id: sid("cs_test"), object: "checkout.session", payment_status: "paid", amount_total: 7_500, payment_link: link, payment_intent: sid("pi"), created: paidAt };
  expect((await deliver(event("checkout.session.completed", session, other))).status).toBe(200);
  expect(ok(await admin.from("payments").select("amount_cents, provider_payment_id").eq("client_id", d), "read the payments")).toEqual([{ amount_cents: 7_500, provider_payment_id: session.payment_intent }]);
});

// Task 92-4 (C87, Task 34a review M6): a payment recorded from a snapshot is keyed <invoice>:paid (the payload has no PaymentIntent). A
// refund made later in Stripe names only the PaymentIntent; the invoice it paid is re-fetched, so the refund lands on that payment (now
// keyed on the PaymentIntent) instead of being skipped or doubled.
test("a refund in Stripe of an invoice payment recorded from its snapshot lands on that payment", async () => {
  const c = await client("Snapshot refund");
  const account = await connect(c);
  const ana = await contact(c);
  const made = await stripeProvider.createInvoice!({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 20_000, description: "Repair", dueOn: null, triedAt: new Date().toISOString(), contact: { email: "ana@example.test", name: "Ana" } }, `invoice:test:${randomUUID()}`);
  const inv = await invoice(c, ana, { provider: "stripe", provider_invoice_id: made.providerInvoiceId, hosted_url: made.url, total_cents: 20_000 });
  const payments = async () => ok(await admin.from("payments").select("provider_payment_id, amount_cents, refunded_cents, status").eq("client_id", c), "read the payments");
  // paid while Stripe had stopped the access: recorded from the payload
  ok(await admin.from("connections").update({ status: "invalid", last_error_code: "STRIPE_DEAUTHORIZED" }).eq("client_id", c).eq("provider", "stripe").select("id"), "stop the connection");
  stripe.connected.delete(account);
  expect((await deliver(event("invoice.paid", { id: made.providerInvoiceId, object: "invoice", status: "paid", amount_paid: 20_000 }, account))).status).toBe(200);
  expect(await payments()).toEqual([{ provider_payment_id: `${made.providerInvoiceId}:paid`, amount_cents: 20_000, refunded_cents: 0, status: "succeeded" }]);
  // the access is back; the customer is refunded in Stripe
  stripe.connected.add(account);
  ok(await admin.from("connections").update({ status: "connected", last_error_code: null }).eq("client_id", c).eq("provider", "stripe").select("id"), "connect again");
  const pi = sid("pi");
  Object.assign(stripe.invoices.get(made.providerInvoiceId)!, { status: "paid", amount_paid: 20_000, payments: { object: "list", data: [{ status: "paid", payment: { type: "payment_intent", payment_intent: pi } }], has_more: false } });
  const ch = sid("ch");
  stripe.charges.set(ch, { id: ch, object: "charge", amount: 20_000, amount_refunded: 20_000, payment_intent: pi, account });
  expect((await deliver(event("charge.refunded", { id: ch, object: "charge" }, account))).status).toBe(200);
  expect(await payments()).toEqual([{ provider_payment_id: pi, amount_cents: 20_000, refunded_cents: 20_000, status: "refunded" }]);
  expect(ok(await admin.from("invoices").select("amount_paid_cents").eq("id", inv.id).single(), "read the invoice").amount_paid_cents).toBe(0);
  expect(fx.automationEventRows({ id: c }).map((e) => e.kind)).toContain("payment.refunded");
});

// Fix round 1 (m6): a refund whose PaymentIntent also paid an invoice Trifecta does not keep (Stripe's own invoice after a link's payment)
// is still ours when that PaymentIntent's payment was recorded here
test("a refund naming an invoice Trifecta does not keep still lands on the payment it recorded", async () => {
  const c = await client("Stripe refund other invoice");
  const account = await connect(c);
  const ana = await contact(c);
  const link = await stripeProvider.createLink({ clientId: c, db: scopedDb(admin, c) }, { amountCents: 40_000, description: "Tune-up", contact: { email: null, name: null } }, `run:${randomUUID()}:n_link:1`);
  await invoice(c, ana, { provider: "stripe", provider_invoice_id: link.providerInvoiceId, kind: "payment_link", total_cents: 40_000, hosted_url: link.url, due_on: null });
  const paid = paidSession(account, link.providerInvoiceId, 40_000);
  expect((await deliver(paid.event)).status).toBe(200);
  const theirs = sid("in");
  stripe.invoices.set(theirs, { id: theirs, object: "invoice", customer: sid("cus"), status: "paid", attempt_count: 0, hosted_invoice_url: null, parent: null, account, payments: { object: "list", data: [{ status: "paid", payment: { type: "payment_intent", payment_intent: paid.pi } }], has_more: false } });
  const ch = sid("ch");
  stripe.charges.set(ch, { id: ch, object: "charge", amount: 40_000, amount_refunded: 40_000, payment_intent: paid.pi, account });
  expect((await deliver(event("charge.refunded", { id: ch, object: "charge" }, account))).status).toBe(200);
  expect(ok(await admin.from("payments").select("provider_payment_id, refunded_cents, status").eq("client_id", c), "read the payments")).toEqual([
    { provider_payment_id: paid.pi, refunded_cents: 40_000, status: "refunded" },
  ]);
});

test("a deauthorized event marks the Stripe connection invalid and holds payment steps", async () => {
  const c = await client("Stripe deauth");
  const account = await connect(c);
  await setDefault(c, "stripe");
  const ana = await contact(c);
  // the Stripe owner removes Trifecta in their dashboard: the event is not re-fetched (access is gone, verify row 16)
  const before = stripe.requests.length;
  stripe.connected.delete(account);
  expect((await deliver(event("account.application.deauthorized", { id: "ca_x", object: "application" }, account))).status).toBe(200);
  expect(stripe.requests.length).toBe(before);
  expect(await connection(c)).toMatchObject({ status: "invalid", last_error_code: "STRIPE_DEAUTHORIZED" });
  // a payment step now holds for a reconnect (Task 9) instead of failing
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_tag00001", kind: "contact.tag_added", params: { tag: "bill_me" } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_link0001", type: "action", kind: "payment.create_link", params: { amount: { cents: 7_500 }, description: "Service call" }, on_fail: { mode: "task" } }],
  } as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  ok(await admin.from("contacts").update({ tags: ["bill_me"] }).eq("id", ana).select("id"), "tag the contact");
  const email = fakeEmail();
  await drain();
  await ticks(email);
  const [run] = await runOf(workflowId);
  expect(run).toMatchObject({ status: "active", error_code: "CONNECTION_INVALID" });
  expect((run!.wait as { provider?: string }).provider).toBe("stripe");
  // connecting again resumes it (engine_connection_restored): the link is made on the account
  await connect(c, account);
  await ticks(email);
  expect((await runOf(workflowId))[0]!.status).toBe("completed");
  expect([...stripe.links.values()].filter((l) => l.account === account)).toHaveLength(1);
});

// Review M4: a client connected again with another Stripe account no longer reaches the one it replaced.
test("connecting a different Stripe account deauthorizes the one it replaces", async () => {
  const c = await client("Stripe swap");
  const first = await connect(c);
  const second = await connect(c);
  expect(second).not.toBe(first);
  expect(stripe.requests.find((x) => x.path === "/oauth/deauthorize" && x.form.stripe_user_id === first)?.form).toMatchObject({ client_id: CONNECT_CLIENT });
  expect(stripe.connected.has(first)).toBe(false);
  expect(stripe.connected.has(second)).toBe(true);
  expect(await connection(c)).toMatchObject({ status: "connected", account_ref: second });
  // the same account again is not deauthorized
  const before = stripe.requests.filter((x) => x.path === "/oauth/deauthorize").length;
  await connect(c, second);
  expect(stripe.requests.filter((x) => x.path === "/oauth/deauthorize").length).toBe(before);
});

// Review M5: a deauthorized event Stripe delivers late, after the owner connected the same account again, changes nothing.
test("a deauthorized event older than the connection's last save is skipped", async () => {
  const c = await client("Stripe late deauth");
  const account = await connect(c);
  const late = event("account.application.deauthorized", { id: "ca_x", object: "application" }, account, { created: Math.floor(Date.now() / 1000) - 120 });
  expect((await deliver(late)).status).toBe(200);
  expect(await connection(c)).toMatchObject({ status: "connected", last_error_code: null });
});

test("disconnecting Stripe deauthorizes it at Stripe and deletes the connection", async () => {
  const c = await client("Stripe disconnect");
  const account = await connect(c);
  session.client = owner.client;
  expect(await disconnectProvider({ client_id: c, provider: "stripe" })).toEqual({ ok: true, data: { message: stripeCard.afterDisconnect } });
  const call = stripe.requests.find((r) => r.path === "/oauth/deauthorize" && r.form.stripe_user_id === account)!;
  expect(call.form).toMatchObject({ client_id: CONNECT_CLIENT, stripe_user_id: account });
  expect(stripe.connected.has(account)).toBe(false);
  expect(await connection(c)).toBeNull();
  expect(ok(await admin.from("audit_log").select("action, after").eq("client_id", c).eq("action", "connection.disconnected"), "read the audit")).toEqual([
    { action: "connection.disconnected", after: { provider: "stripe" } },
  ]);
  // Stripe not answering is logged as a code and the local delete still happens
  const second = await connect(c);
  stripe.failNext.push({ status: 500, body: { error: "server_error" } });
  expect(await disconnectProvider({ client_id: c, provider: "stripe" })).toMatchObject({ ok: true });
  expect(await connection(c)).toBeNull();
  expect(JSON.stringify(logged)).toContain("stripe: not deauthorized");
  expect(JSON.stringify(logged)).not.toContain(second);
  // a member calling the database directly cannot skip Stripe (Task 27 review M9)
  await connect(c);
  const { error } = await owner.client.rpc("connection_disconnect", { p_client_id: c, p_provider: "stripe" });
  expect(error?.code).toBe("PY003");
});

test("disconnecting Google revokes its saved access at Google and deletes it", async () => {
  const c = await client("Google disconnect");
  const token = `1//refresh-${randomUUID()}`;
  ok(await admin.from("connections").insert({ client_id: c, provider: "google", status: "connected", vault_secret_name: `conn_google_${c}` }).select("id"), "connect Google");
  ok(await admin.rpc("connection_secret_store", { p_client_id: c, p_name: `conn_google_${c}`, p_secret: token }), "save the token");
  session.client = owner.client;
  expect(await disconnectProvider({ client_id: c, provider: "google" })).toEqual({ ok: true, data: { message: googleCard.afterDisconnect } });
  expect(google.revocations).toContain(token);
  expect((await admin.from("connections").select("id").eq("client_id", c)).data).toEqual([]);
  expect(JSON.stringify(logged)).not.toContain(token);
});

// FR66, PR5: Trifecta takes nothing from a client's payments. Every create this file made (links, customers, invoices, items, finalize,
// refunds) went to a connected account and none set an application fee.
test("no Stripe create call carries an application fee", async () => {
  const c = await client("Stripe refund call");
  const account = await connect(c);
  await stripeProvider.refund!({ clientId: c, db: scopedDb(admin, c) }, sid("pi"), 1_000, "run:5:n_refund:1");
  const creates = stripe.requests.filter((r) => r.method === "POST" && r.path.startsWith("/v1/"));
  expect(creates.length).toBeGreaterThan(8);
  for (const r of creates) {
    expect(r.account, r.path).toMatch(/^acct_/);
    expect(Object.keys(r.form).filter((k) => k.includes("application_fee")), r.path).toEqual([]);
  }
  expect(stripe.requests.filter((r) => r.path === "/v1/refunds" && r.account === account)).toHaveLength(1);
});
