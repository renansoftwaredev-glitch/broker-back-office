// Estimates with accept and decline (engine Task 36), end to end against the local Supabase and the Stripe mock: an owner sends an estimate
// by email; the customer opens its /e/ link (the address holds only the token) and accepts it with one POST, which makes one invoice through
// the client's default provider and wins the deal; a second accept changes nothing; a decline keeps the reason on the deal and ends the
// follow-up; the follow-up stops on a reply; a funding client's estimate never goes by text; a deal won by an estimate gets no deposit link
// on top. Nothing leaves: a fake email sender and the Stripe mock.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ email: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => fakes.email }));

import { POST } from "@/app/(public)/e/[token]/answer/route";
import { copyInvoice, extendEstimate, type InvoiceDraftInput, saveCoupon, saveInvoiceDraft, sendEstimate } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import type { Json } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import { openAcceptedInvoice } from "@/lib/payments/estimates";
import { type PaymentProvider, type PaymentRegistry, paymentRegistry } from "@/lib/payments/provider";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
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
const quiet = { error: () => {} };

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
  return { c, onStripe: () => [...stripe.invoices.values()].filter((i) => i.account === account) };
}
// Ana, who agreed to marketing email (the follow-up is marketing, lawyer packet default), with a deal in Sales
async function customer(c: number) {
  const ana = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Ana", last_name: "Lopez", email: `ana.${randomUUID().slice(0, 6)}@example.test` }).select("id").single(), "make a contact").id;
  ok(
    await admin.from("consents").insert({ client_id: c, contact_id: ana, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "Ana agrees to marketing email",
  );
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "make Sales").id;
  const stages = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: c, pipeline_id: pipeline, key: "estimate_sent", name: "Estimate sent", kind: "open", position: 1 },
        { client_id: c, pipeline_id: pipeline, key: "won", name: "Won", kind: "won", position: 2 },
      ])
      .select("id, key"),
    "make its stages",
  );
  const stage = (key: string) => stages.find((s) => s.key === key)!.id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline, stage_id: stage("estimate_sent"), contact_id: ana, name: "Kitchen", value_cents: 1 }).select("id").single(), "make the deal").id;
  return { ana, deal, won: stage("won") };
}
const estimateOf = (c: number, ana: number, deal: number | null, over: Partial<InvoiceDraftInput> = {}): InvoiceDraftInput => ({
  client_id: c,
  contact_id: ana,
  opportunity_id: deal,
  kind: "estimate",
  lines: [
    { description: "Kitchen remodel, phase 1", quantity: "1", price: "2,600", taxable: false },
    { description: "Permit and inspection", quantity: "1", price: "400", taxable: false },
  ],
  discount_kind: "none",
  discount_value: "",
  coupon_code: "",
  tax_labels: [],
  tax_inclusive: false,
  due_on: "",
  expires_on: "",
  title: "Estimate",
  ...over,
});
const tokenIn = (body: string) => /http:\/\/app\.example\.test\/e\/([A-Za-z0-9_-]{43})(?=\s|$)/.exec(body)?.[1] ?? null;
// The page's form post, as a browser sends it
async function answer(token: string, choice: "accept" | "decline", reason = "") {
  const body = new URLSearchParams({ choice, reason }).toString();
  const request = new Request(`${APP}/e/${token}/answer`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)) },
    body,
  });
  return POST(request, { params: Promise.resolve({ token }) });
}
async function sent(c: number, ana: number, deal: number | null, over: Partial<InvoiceDraftInput> = {}) {
  session.client = owner.client;
  const saved = await saveInvoiceDraft(estimateOf(c, ana, deal, over));
  if (!saved.ok) throw new Error(saved.error);
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendEstimate({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true, data: { status: "sent" } });
  const token = tokenIn(email.sent[0]!.body);
  if (!token) throw new Error("no estimate link in the email");
  return { id: saved.data.id, number: saved.data.number, token, email };
}
async function drain() {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
}
const followUp = () => loadAllPacks().find((p) => p.key === "hvac")!.workflows!.estimate_follow_up!.definition as WorkflowDefinition;
// The run's wait is over: its next time is now (the claim compares with the database's clock)
async function due(workflowId: number) {
  const run = ok(await admin.from("enrollments").select("id, wait").eq("workflow_id", workflowId).single(), "read the run");
  const past = new Date(Date.now() - 1_000).toISOString();
  const wait = run.wait as Record<string, Json> | null;
  ok(await admin.from("enrollments").update({ next_run_at: past, ...(wait && "until" in wait && { wait: { ...wait, until: past } }) }).eq("id", run.id).select("id"), "make the run due");
}
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, error_code").eq("workflow_id", workflowId).single(), "read the run");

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

test("accepting makes one invoice through the default provider and moves the deal", async () => {
  const shop = await stripeShop("Accept");
  const { ana, deal, won } = await customer(shop.c);
  const est = await sent(shop.c, ana, deal);
  // the message holds the link and nothing else of it; the stored copy masks it (EN14)
  expect(est.email.sent[0]!.subject).toBe(`Estimate ${est.number} from ${ok(await admin.from("clients").select("name").eq("id", shop.c).single(), "the name").name}`);
  expect(est.number).toMatch(/^EST-\d{4}$/);
  const stored = ok(await admin.from("messages").select("body").eq("contact_id", ana).single(), "read the stored copy");
  expect(stored.body).toContain("[estimate link]");
  expect(stored.body).not.toContain(est.token);
  expect(ok(await admin.from("invoices").select("status, sent_at, expires_on").eq("id", est.id).single(), "read the estimate")).toMatchObject({
    status: "open",
    sent_at: expect.any(String),
    expires_on: addDays(today(), 30),
  });
  expect(fx.automationEventRows({ id: shop.c }).map((e) => e.kind).filter((k) => k.endsWith(".sent"))).toEqual(["estimate.sent"]);

  const res = await answer(est.token, "accept");
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${APP}/e/${est.token}`); // back to the page, which says what happened; only the token in it
  const invoice = ok(await admin.from("invoices").select("id, kind, status, total_cents, provider, provider_invoice_id, hosted_url, opportunity_id, sent_at, link_token_hash").eq("estimate_id", est.id).single(), "read the invoice");
  expect(invoice).toMatchObject({ kind: "invoice", status: "open", total_cents: 300_000, provider: "stripe", opportunity_id: deal, hosted_url: expect.stringMatching(/^https:\/\//), sent_at: expect.any(String) });
  expect(invoice.link_token_hash).not.toBeNull(); // its /i/ page opens
  expect(shop.onStripe().map((i) => i.amount_due)).toEqual([300_000]);
  expect(ok(await admin.from("opportunities").select("stage_id, status, value_cents").eq("id", deal).single(), "read the deal")).toEqual({ stage_id: won, status: "won", value_cents: 300_000 });
  const view = ok(await admin.rpc("estimate_view", { p_token: est.token }), "read the page") as { status: string; invoice: { number: string; open: boolean } };
  expect(view).toMatchObject({ status: "accepted", invoice: { open: true } });
});

test("a second accept changes nothing", async () => {
  const shop = await stripeShop("Twice");
  const { ana, deal } = await customer(shop.c);
  const est = await sent(shop.c, ana, deal);
  const [first, second] = await Promise.all([answer(est.token, "accept"), answer(est.token, "accept")]);
  expect([first.status, second.status]).toEqual([303, 303]);
  expect((await answer(est.token, "accept")).status).toBe(303);
  expect((await answer(est.token, "decline", "Changed my mind")).status).toBe(303);
  expect(ok(await admin.from("invoices").select("id").eq("estimate_id", est.id), "read the invoices")).toHaveLength(1);
  expect(shop.onStripe()).toHaveLength(1);
  expect(fx.automationEventRows({ id: shop.c }).filter((e) => e.kind === "estimate.accepted" || e.kind === "estimate.declined")).toHaveLength(1);
  expect(ok(await admin.from("invoices").select("status").eq("id", est.id).single(), "read it").status).toBe("accepted");
});

// Task 92-2 fix round 1 (m1): only a token that opens an estimate is counted (10 answers a minute), so posts of made-up tokens never
// fill, and so never flush, the limiter: a made-up token's 11th post is answered like its first, never with a 429.
test("an estimate link takes at most 10 answers a minute, and a made-up token is never counted", async () => {
  const shop = await stripeShop("Limit");
  const { ana, deal } = await customer(shop.c);
  const est = await sent(shop.c, ana, deal);
  for (let i = 0; i < 10; i += 1) expect((await answer(est.token, "decline")).status, `answer ${i + 1}`).toBe(303);
  const eleventh = await answer(est.token, "decline");
  expect(eleventh.status).toBe(429);
  expect(eleventh.headers.get("retry-after")).toBe("60");
  const junk = randomBytes(32).toString("base64url");
  for (let i = 0; i < 11; i += 1) expect((await answer(junk, "decline")).status, `made-up ${i + 1}`).toBe(303);
});

test("declining records the reason on the deal and ends the follow-up", async () => {
  const c = await client("Decline");
  const { ana, deal } = await customer(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, followUp());
  const est = await sent(c, ana, deal);
  const email = fakeEmail();
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect((await runOf(workflowId)).status).toBe("active"); // waiting a day for the first follow-up

  expect((await answer(est.token, "decline", "We went with a smaller job for now.")).status).toBe(303);
  expect(ok(await admin.from("invoices").select("status, decline_reason").eq("id", est.id).single(), "read it")).toEqual({ status: "declined", decline_reason: "We went with a smaller job for now." });
  const note = ok(await admin.from("activities").select("type, body").eq("opportunity_id", deal).eq("type", "note").single(), "read the deal's note");
  expect(note.body).toEqual({ text: `Estimate ${est.number} declined. Their reason: We went with a smaller job for now.` });
  expect(ok(await admin.from("invoices").select("id").eq("estimate_id", est.id), "read the invoices")).toEqual([]);

  await drain();
  await due(workflowId); // its first follow-up's day comes: the run has already ended
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(await runOf(workflowId)).toMatchObject({ status: "exited", error_code: "GOAL" });
  expect(email.sent).toEqual([]);
});

test("the follow-up cadence stops on a reply", async () => {
  const c = await client("Reply");
  const { ana, deal } = await customer(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, followUp());
  const est = await sent(c, ana, deal);
  const email = fakeEmail();
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  // a day later: the first follow-up, with the estimate's own link
  await due(workflowId);
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toHaveLength(1);
  expect(tokenIn(email.sent[0]!.body)).toBe(est.token);
  expect(email.sent[0]!.body).toContain(est.number);
  expect(email.sent[0]!.body).toContain("Unsubscribe:"); // a marketing email (the lawyer packet's default for follow-ups)

  // the customer replies: the run ends, and nothing more goes (Task 100b: by stop on reply, which frees the goals' fifth place)
  superuserQuery(`select private.engine_emit(${c}, 'message.replied', 'contact', ${ana}, ${ana}, '{"match": {"channel": "email"}}'::jsonb)`);
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(await runOf(workflowId)).toMatchObject({ status: "exited", error_code: "REPLIED" });
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toHaveLength(1);
});

test("a funding client's estimate goes by email only, never by text", async () => {
  const c = await client("Funding estimate", "funding");
  const { ana, deal } = await customer(c);
  ok(await admin.from("contacts").update({ phone: "+13125550142" }).eq("id", ana).select("id"), "give Ana a phone");
  session.client = owner.client;
  const saved = await saveInvoiceDraft(estimateOf(c, ana, deal));
  if (!saved.ok) throw new Error(saved.error);
  expect(await sendEstimate({ invoice_id: saved.data.id, channel: "sms", request_id: randomUUID() })).toEqual({ ok: false, error: "An estimate of this client is sent by email." });
  expect(ok(await admin.from("invoices").select("status").eq("id", saved.data.id).single(), "read it").status).toBe("draft");
});

test("an estimate that names a deposit becomes an invoice split from the day it is accepted", async () => {
  const shop = await stripeShop("Deposit");
  const { ana, deal } = await customer(shop.c);
  const est = await sent(shop.c, ana, deal, { plan: { kind: "split", deposit: "30", count: "2", first_due: today(), every_days: "30" } });
  expect((await answer(est.token, "accept")).status).toBe(303);
  const parent = ok(await admin.from("invoices").select("id, status").eq("estimate_id", est.id).single(), "read the invoice");
  const parts = ok(await admin.from("invoices").select("due_on, total_cents, status, hosted_url").eq("installment_of", parent.id).order("installment_seq"), "read its payments");
  expect(parts.map((p) => [p.due_on, p.total_cents, p.status])).toEqual([
    [today(), 90_000, "open"],
    [addDays(today(), 30), 105_000, "open"],
    [addDays(today(), 60), 105_000, "open"],
  ]);
  expect(parts.every((p) => p.hosted_url?.startsWith("https://"))).toBe(true);
  expect(parent.status).toBe("open");
});

test("a job won by its accepted estimate gets no deposit link on top", async () => {
  const c = await client("No double deposit");
  const { ana, deal } = await customer(c);
  const deposit = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.deposit_on_won!.definition as WorkflowDefinition;
  // the template's trigger names the Sales pipeline's won stage by kind
  const { workflowId } = await publishWorkflow(fx, { id: c }, deposit);
  const links: number[] = [];
  const provider = {
    key: "stripe",
    async createLink(_ctx: unknown, input: { amountCents: number }) {
      links.push(input.amountCents);
      return { providerInvoiceId: sid("plink"), url: "https://pay.example.test/x" };
    },
  } as unknown as PaymentProvider;
  const payments: PaymentRegistry = { forClient: async () => provider };
  const est = await sent(c, ana, deal);
  expect((await answer(est.token, "accept")).status).toBe(303);
  await drain();
  await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  expect(links).toEqual([]);
  expect(await runOf(workflowId)).toMatchObject({ status: "completed" });
});

// Task 100b: the deposit a won job asks for is the client's deposit setting (Payments settings), held under the state's cap: California
// the lesser of $1,000 or 10%; a state with no cap here (Texas) takes the client's percent (deposit-caps.ts).
test("a won job's deposit link is the client's deposit percent, held under its state's cap", async () => {
  const links: number[] = [];
  const provider = {
    key: "stripe",
    async createLink(_ctx: unknown, input: { amountCents: number }) {
      links.push(input.amountCents);
      return { providerInvoiceId: sid("plink"), url: "https://pay.example.test/deposit" };
    },
  } as unknown as PaymentProvider;
  const payments: PaymentRegistry = { forClient: async () => provider };
  const deposit = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.deposit_on_won!.definition as WorkflowDefinition;
  for (const state of ["CA", "TX"]) {
    const c = await client(`Deposit ${state}`);
    ok(await admin.from("payment_settings").upsert({ client_id: c, deposit_percent_bp: 3000, deposit_state: state }, { onConflict: "client_id" }).select("client_id"), "set the deposit");
    const { deal, won } = await customer(c);
    await publishWorkflow(fx, { id: c }, deposit);
    ok(await admin.from("opportunities").update({ value_cents: 2_000_000, stage_id: won }).eq("id", deal).select("id"), "win the $20,000 job");
    await drain();
    await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  }
  expect(links).toEqual([100_000, 600_000]); // California: $1,000 (10% would be $2,000); Texas: 30%
});

// ---------------------------------------------------------------- fix round 1 (task-36-review.md)

const stepReasons = (workflowId: number) =>
  (superuserQuery(`select reason_code from public.enrollment_events e join public.enrollments r on r.id = e.enrollment_id where r.workflow_id = ${workflowId} and reason_code is not null`) as { reason_code: string }[]).map((r) => r.reason_code);

// C-1: "Create a payment link" for the run's invoice total, on a workflow that starts from an estimate, links the invoice the estimate made;
// the estimate itself never holds a provider link (so its payment is always recorded on the invoice)
test("a payment link for an accepted estimate's total links the invoice it made, never the estimate", async () => {
  const c = await client("Estimate link");
  const { ana } = await customer(c);
  const links: { cents: number }[] = [];
  const provider = {
    key: "stripe",
    async createLink(_ctx: unknown, input: { amountCents: number }) {
      links.push({ cents: input.amountCents });
      return { providerInvoiceId: sid("plink"), url: "https://pay.example.test/estimate" };
    },
  } as unknown as PaymentProvider;
  const payments: PaymentRegistry = { forClient: async () => provider };
  const def = {
    schema: 1,
    triggers: [{ id: "t_eacc0001", kind: "estimate.accepted", params: {} }],
    settings: { subject: "invoice", reentry: "never", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_plink001", type: "action", kind: "payment.create_link", params: { amount: "invoice_total", description: "Your job" }, on_fail: { mode: "task" } }],
  } as unknown as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  const est = await sent(c, ana, null);
  expect((await answer(est.token, "accept")).status).toBe(303);
  await drain();
  await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  expect(links).toEqual([{ cents: 300_000 }]);
  expect(ok(await admin.from("invoices").select("provider_invoice_id, hosted_url").eq("id", est.id).single(), "read the estimate")).toEqual({ provider_invoice_id: null, hosted_url: null });
  expect(ok(await admin.from("invoices").select("hosted_url").eq("estimate_id", est.id).single(), "read its invoice").hosted_url).toBe("https://pay.example.test/estimate");
  expect(await runOf(workflowId)).toMatchObject({ status: "completed" });

  // a declined one has no invoice to link: the step fails before any provider call
  const declined = await sent(c, ana, null);
  const second = await publishWorkflow(fx, { id: c }, { ...def, triggers: [{ id: "t_edec0001", kind: "estimate.declined", params: {} }] } as WorkflowDefinition);
  expect((await answer(declined.token, "decline")).status).toBe(303);
  await drain();
  await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  expect(links).toHaveLength(1);
  expect(stepReasons(second.workflowId)).toContain("NO_INVOICE");
});

// I-1: the deal already has a payment request (here a deposit link made when it was won): the acceptance makes the invoice but holds it as a
// draft, starts nothing, and tells the owners why
test("an estimate accepted on a deal that already has a payment request leaves its invoice a draft for the owners to check", async () => {
  const shop = await stripeShop("Held");
  const { ana, deal } = await customer(shop.c);
  ok(
    await admin
      .from("invoices")
      .insert({ client_id: shop.c, contact_id: ana, opportunity_id: deal, provider: "stripe", provider_invoice_id: sid("plink"), kind: "payment_link", status: "open", total_cents: 90_000, description: "Deposit" })
      .select("id"),
    "a deposit link already on the deal",
  );
  const est = await sent(shop.c, ana, deal);
  expect((await answer(est.token, "accept")).status).toBe(303);
  const made = ok(await admin.from("invoices").select("id, number, status, sent_at, provider_invoice_id").eq("estimate_id", est.id).single(), "read the invoice");
  expect(made).toMatchObject({ status: "draft", sent_at: null, provider_invoice_id: null });
  expect(shop.onStripe()).toEqual([]); // nothing reached Stripe
  expect(fx.automationEventRows({ id: shop.c }).filter((e) => e.kind === "invoice.sent")).toEqual([]);
  const alerts = ok(await admin.from("notifications").select("text").eq("client_id", shop.c), "read the alerts").map((a) => a.text);
  expect(alerts).toContain(`Invoice ${made.number} from accepted estimate ${est.number} is a draft: this deal already has a payment request. Check it before sending.`);
  const view = ok(await admin.rpc("estimate_view", { p_token: est.token }), "read the page") as { status: string; invoice: { open: boolean } };
  expect(view).toMatchObject({ status: "accepted", invoice: { open: false } }); // the page says the business will send it
});

// M-3: "Send an estimate" in a workflow: the contact's draft estimate goes by email, opened once; a run with no estimate fails NO_ESTIMATE;
// a funding client's by text fails before any send
test("the Send an estimate step sends the contact's draft once, needs an estimate, and refuses a funding client's text", async () => {
  const step = (channel: "email" | "sms") =>
    ({
      schema: 1,
      triggers: [{ id: "t_quote001", kind: "contact.tag_added", params: { tag: "quote" } }],
      settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [{ id: "n_est00001", type: "action", kind: "estimate.send", purpose: "transactional", params: { channel }, on_fail: { mode: "task" } }],
    }) as unknown as WorkflowDefinition;

  const c = await client("Estimate step");
  const { ana } = await customer(c);
  session.client = owner.client;
  const draft = await saveInvoiceDraft(estimateOf(c, ana, null));
  if (!draft.ok) throw new Error(draft.error);
  const { workflowId } = await publishWorkflow(fx, { id: c }, step("email"));
  ok(await admin.from("contacts").update({ tags: ["quote"] }).eq("id", ana).select("id"), "tag Ana");
  const email = fakeEmail();
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.subject).toBe(`Estimate ${draft.data.number} from ${ok(await admin.from("clients").select("name").eq("id", c).single(), "the name").name}`);
  const token = tokenIn(email.sent[0]!.body)!;
  expect(ok(await admin.from("invoices").select("status, sent_at").eq("id", draft.data.id).single(), "read it")).toMatchObject({ status: "open", sent_at: expect.any(String) });
  expect((ok(await admin.rpc("estimate_view", { p_token: token }), "read the page") as { status: string }).status).toBe("open"); // its link opens
  expect(fx.automationEventRows({ id: c }).filter((e) => e.kind === "estimate.sent")).toHaveLength(1);
  expect(await runOf(workflowId)).toMatchObject({ status: "completed" });

  // no estimate: the step fails in words, nothing goes
  const bare = await client("Estimate step none");
  const nobody = await customer(bare);
  const none = await publishWorkflow(fx, { id: bare }, step("email"));
  ok(await admin.from("contacts").update({ tags: ["quote"] }).eq("id", nobody.ana).select("id"), "tag the contact");
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toHaveLength(1);
  expect(stepReasons(none.workflowId)).toContain("NO_ESTIMATE");

  // a funding client's estimate by text: refused before any send
  const fund = await client("Estimate step funding", "funding");
  const fana = await customer(fund);
  ok(await admin.from("contacts").update({ phone: "+13125550142" }).eq("id", fana.ana).select("id"), "give the contact a phone");
  const fdraft = await saveInvoiceDraft(estimateOf(fund, fana.ana, null));
  if (!fdraft.ok) throw new Error(fdraft.error);
  const text = await publishWorkflow(fx, { id: fund }, step("sms"));
  ok(await admin.from("contacts").update({ tags: ["quote"] }).eq("id", fana.ana).select("id"), "tag the contact");
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(stepReasons(text.workflowId)).toContain("ESTIMATE_BY_EMAIL");
  expect(ok(await admin.from("invoices").select("status").eq("id", fdraft.data.id).single(), "read it").status).toBe("draft");
});

// M-1, M-6: a long reason in another script is never a dead link; invisible direction marks are taken out (a joiner in an emoji stays)
test("a long reason in another script is accepted up to 500 characters, and direction marks are removed", async () => {
  const c = await client("Reason");
  const { ana, deal } = await customer(c);
  const est = await sent(c, ana, deal);
  expect((await answer(est.token, "decline", "あ".repeat(501))).status).toBe(400); // too long: said as such, never "link not active"
  expect((await answer(est.token, "decline", `${"é".repeat(480)}‮abc 👩‍🔧`)).status).toBe(303);
  const reason = ok(await admin.from("invoices").select("decline_reason").eq("id", est.id).single(), "read it").decline_reason!;
  expect(reason).toBe(`${"é".repeat(480)}abc 👩‍🔧`);
});

// ---------------------------------------------------------------- fix round 2 (task-36-re-review-1.md N-1)

// A provider that records each link it is asked for
function linkProvider() {
  const links: number[] = [];
  const provider = {
    key: "stripe",
    async createLink(_ctx: unknown, input: { amountCents: number }) {
      links.push(input.amountCents);
      return { providerInvoiceId: sid("plink"), url: "https://pay.example.test/whole" };
    },
  } as unknown as PaymentProvider;
  const payments: PaymentRegistry = { forClient: async () => provider };
  return { links, payments };
}
const linkOnAccept = {
  schema: 1,
  triggers: [{ id: "t_eacc0002", kind: "estimate.accepted", params: {} }],
  settings: { subject: "invoice", reentry: "never", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [{ id: "n_plink002", type: "action", kind: "payment.create_link", params: { amount: "invoice_total", description: "Your job" }, on_fail: { mode: "task" } }],
} as unknown as WorkflowDefinition;

// N-1 A: an invoice paid in parts takes no link for its whole total (each part has its own Pay button), whether the estimate named the split
// or the invoice was split when sent
test("a payment link for an invoice paid in parts is refused before the provider is asked", async () => {
  const c = await client("Parts link");
  const { ana } = await customer(c);
  const { links, payments } = linkProvider();
  const { workflowId } = await publishWorkflow(fx, { id: c }, linkOnAccept);
  const est = await sent(c, ana, null, { plan: { kind: "split", deposit: "30", count: "2", first_due: today(), every_days: "30" } });
  expect((await answer(est.token, "accept")).status).toBe(303);
  await drain();
  await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  expect(links).toEqual([]);
  expect(stepReasons(workflowId)).toContain("INVOICE_IN_PARTS");
  const made = ok(await admin.from("invoices").select("provider_invoice_id, hosted_url").eq("estimate_id", est.id).single(), "read its invoice");
  expect(made).toEqual({ provider_invoice_id: null, hosted_url: null });
});

// N-1 B: the invoice held for review (the deal already had a payment request) is a draft: the step waits for it to be sent, and asks the
// provider for nothing meanwhile
test("a payment link for an accepted estimate's invoice held as a draft waits and asks the provider for nothing", async () => {
  const c = await client("Held link");
  const { ana, deal } = await customer(c);
  ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, opportunity_id: deal, provider: "manual", kind: "invoice", status: "open", total_cents: 90_000, description: "Deposit" }).select("id"),
    "an invoice already on the deal",
  );
  const { links, payments } = linkProvider();
  const { workflowId } = await publishWorkflow(fx, { id: c }, linkOnAccept);
  const est = await sent(c, ana, deal);
  expect((await answer(est.token, "accept")).status).toBe(303);
  expect(ok(await admin.from("invoices").select("status").eq("estimate_id", est.id).single(), "read its invoice").status).toBe("draft");
  await drain();
  await tick({ providers: { email: fakeEmail().sender, payments }, log: quiet });
  expect(links).toEqual([]);
  expect(await runOf(workflowId)).toMatchObject({ status: "active", error_code: "TRANSIENT" }); // waiting on the retry ladder
  expect(ok(await admin.from("invoices").select("provider_invoice_id, hosted_url").eq("estimate_id", est.id).single(), "read its invoice")).toEqual({ provider_invoice_id: null, hosted_url: null });
});

// Task SEC-2 (C595 m3): an estimate whose last valid day passed more than 30 days ago has a closed link (SEC-1), and Extend would open
// it again when the hourly sweep missed it (cron down, or the client back from Deleted): refused, with words, and nothing changes.
// C597 (SEC-2 review m4): the words claim nothing about the link, which Make a new link opens again for 30 days.
test("SEC-2: an estimate whose day passed more than 30 days ago is not extended", async () => {
  const shop = await stripeShop("Extend closed");
  const { ana, deal } = await customer(shop.c);
  const est = await sent(shop.c, ana, deal, { expires_on: addDays(today(), 2) });
  ok(await admin.from("invoices").update({ expires_on: addDays(today(), -31) }).eq("id", est.id).select("id"), "its day passed 31 days ago");
  superuserQuery(`update private.invoice_link_keys set created_at = now() - interval '40 days' where invoice_id = ${est.id} returning invoice_id`); // sent long ago
  expect(await extendEstimate({ invoice_id: est.id })).toEqual({
    ok: false,
    error: "This estimate's last valid day was more than 30 days ago. Make a copy of it instead.",
  });
  expect(ok(await admin.from("invoices").select("status, expires_on").eq("id", est.id).single(), "read the estimate")).toEqual({ status: "open", expires_on: addDays(today(), -31) });
  expect(await admin.rpc("estimate_view", { p_token: est.token })).toMatchObject({ data: null, error: null });
  ok(await admin.from("invoices").update({ expires_on: addDays(today(), -30) }).eq("id", est.id).select("id"), "its day passed 30 days ago");
  expect(await extendEstimate({ invoice_id: est.id })).toMatchObject({ ok: true });
});

// Task 92-5 (C97, Task 36 review): an open estimate is extended by the client's default days (from its day, or from today once it passed);
// an answered one is no longer extended but copied into a new draft estimate (its lines and money; valid from today), never an invoice.
test("an open estimate is extended; a declined one is copied into a new draft estimate", async () => {
  const shop = await stripeShop("Extend");
  const { ana, deal } = await customer(shop.c);
  ok(await admin.from("payment_settings").update({ estimate_expiry_days: 21 }).eq("client_id", shop.c).select("client_id"), "valid for 21 days");
  const est = await sent(shop.c, ana, deal, { expires_on: addDays(today(), 2) });
  expect(await extendEstimate({ invoice_id: est.id })).toEqual({ ok: true, data: { expires_on: addDays(today(), 23) } });
  // its day passed before the hourly sweep: counted from today, and the customer's page is open again
  ok(await admin.from("invoices").update({ expires_on: addDays(today(), -5) }).eq("id", est.id).select("id"), "its day passed");
  expect(await extendEstimate({ invoice_id: est.id })).toEqual({ ok: true, data: { expires_on: addDays(today(), 21) } });
  expect(ok(await admin.rpc("estimate_view", { p_token: est.token }), "read the page")).toMatchObject({ status: "open", expires_on: addDays(today(), 21) });

  expect((await answer(est.token, "decline", "Too much for now")).status).toBe(303);
  expect(await extendEstimate({ invoice_id: est.id })).toEqual({ ok: false, error: "Only an open estimate can be extended. Make a copy of it instead." });
  const copy = await copyInvoice({ invoice_id: est.id });
  if (!copy.ok) throw new Error(copy.error);
  expect(copy.data.number).toMatch(/^EST-\d{4}$/);
  expect(ok(await admin.from("invoices").select("kind, status, contact_id, opportunity_id, total_cents, lines, due_on, expires_on, sent_at").eq("id", copy.data.id).single(), "read the copy")).toMatchObject({
    kind: "estimate",
    status: "draft",
    contact_id: ana,
    opportunity_id: deal,
    total_cents: 300_000,
    lines: [{ description: "Kitchen remodel, phase 1" }, { description: "Permit and inspection" }],
    due_on: null,
    expires_on: addDays(today(), 21),
    sent_at: null,
  });
});

// Task 92-5 fix round 1 (review M-1): the hourly sweep expires the estimate (or the customer answers it) between the extend's read and its
// write: the extend changes nothing and says so
test("an estimate swept to expired while it is being extended keeps its day, and the member is told it changed", async () => {
  const shop = await stripeShop("Extend raced");
  const { ana, deal } = await customer(shop.c);
  const est = await sent(shop.c, ana, deal, { expires_on: addDays(today(), 2) });
  const real = owner.client as unknown as { from: (table: string) => unknown };
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "from") return Reflect.get(target, key, receiver);
      return (table: string) => {
        // the extend reads the client's default days after the estimate: the sweep lands in between
        if (table === "payment_settings") superuserQuery(`update public.invoices set status = 'expired' where id = ${est.id} returning id`);
        return real.from(table);
      };
    },
  });
  expect(await extendEstimate({ invoice_id: est.id })).toEqual({ ok: false, error: "This estimate changed meanwhile. Reload the page and try again." });
  expect(ok(await admin.from("invoices").select("status, expires_on").eq("id", est.id).single(), "read the estimate")).toEqual({ status: "expired", expires_on: addDays(today(), 2) });
});

// Task C134: an estimate's Send claims the draft (as an invoice's Send does, Ruling EN250) and sends the row it claimed: a save that lands
// between the send's first read and its claim is what the email says (amount, what it is for, valid-until day). A refused send lets the
// claim go; a claimed draft says it is being sent; only the coupon the estimate carries keeps a use (the accepted invoice takes its uses).
test("a save between an estimate send's read and its claim is what the email says; a refused send lets it go", async () => {
  const c = (await stripeShop("Estimate saved meanwhile")).c; // on Stripe: a claimed estimate is still "being sent", never at Stripe
  const { ana, deal } = await customer(c);
  session.client = owner.client;
  const coupon = await saveCoupon({ client_id: c, code: "STRAY5", kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!coupon.ok) throw new Error(coupon.error);
  const saved = await saveInvoiceDraft(estimateOf(c, ana, deal));
  if (!saved.ok) throw new Error(saved.error);
  // another tab's save used STRAY5 and lost the race for the row
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${coupon.data.id}, ${ana}, ${saved.data.id}) returning id`);
  const later = addDays(today(), 45);
  const real = owner.client as unknown as { from: (table: string) => unknown };
  let done = false;
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "from") return Reflect.get(target, key, receiver);
      return (table: string) => {
        // the send reads the client right after the estimate: the other tab's save lands in between
        if (table === "clients" && !done) {
          done = true;
          superuserQuery(
            `update public.invoices set lines = '[{"description":"Kitchen remodel, all phases","quantity":1,"unit_cents":450000,"taxable":false}]'::jsonb, subtotal_cents = 450000, total_cents = 450000, description = 'Kitchen remodel, all phases', expires_on = '${later}' where id = ${saved.data.id} returning id`,
          );
        }
        return real.from(table);
      };
    },
  });
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendEstimate({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const valid = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${later}T00:00:00Z`));
  expect(email.sent[0]!.body).toContain(`for Kitchen remodel, all phases: $4,500.00, valid until ${valid}.`);
  expect(ok(await admin.from("invoices").select("status, total_cents, expires_on").eq("id", saved.data.id).single(), "read the estimate")).toEqual({ status: "open", total_cents: 450_000, expires_on: later });
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("invoice_id", saved.data.id), "read the uses")).toEqual([]);

  // refused (no email address): the claim is let go, so the draft can be changed again
  session.client = owner.client;
  const nobody = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Bo" }).select("id").single(), "a contact with no email").id;
  const second = await saveInvoiceDraft(estimateOf(c, nobody, null));
  if (!second.ok) throw new Error(second.error);
  // another tab's save has just recorded STRAY5's use on it: a refused send leaves that use alone (fix round 1, M-1)
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${coupon.data.id}, ${nobody}, ${second.data.id}) returning id`);
  expect(await sendEstimate({ invoice_id: second.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: false });
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", second.data.id).single(), "read it")).toEqual({ status: "draft", provider_tried_at: null });
  expect(ok(await admin.from("coupon_redemptions").select("coupon_id").eq("invoice_id", second.data.id), "read the uses")).toEqual([{ coupon_id: coupon.data.id }]);
  expect(await saveInvoiceDraft({ ...estimateOf(c, nobody, null), invoice_id: second.data.id })).toMatchObject({ ok: true });
  // refused before the message is made (no email sender): let go too
  fakes.email = null;
  expect(await sendEstimate({ invoice_id: second.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: false });
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", second.data.id).single(), "read it")).toEqual({ status: "draft", provider_tried_at: null });
  // claimed by a send (one cut off, or another tab's): it is being sent, whatever its provider
  superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${second.data.id} returning id`);
  expect(await saveInvoiceDraft({ ...estimateOf(c, nobody, null), invoice_id: second.data.id })).toEqual({ ok: false, error: "This estimate is being sent, so it cannot be changed. Send it again to finish it." });

  // another send claims a draft between this send's read and its claim: changed meanwhile, in an estimate's words (fix round 1, N-1)
  session.client = owner.client;
  const third = await saveInvoiceDraft(estimateOf(c, ana, deal));
  if (!third.ok) throw new Error(third.error);
  let raced = false;
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "from") return Reflect.get(target, key, receiver);
      return (table: string) => {
        if (table === "clients" && !raced) {
          raced = true;
          superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${third.data.id} returning id`);
        }
        return real.from(table);
      };
    },
  });
  fakes.email = fakeEmail().sender;
  expect(await sendEstimate({ invoice_id: third.data.id, channel: "email", request_id: randomUUID() })).toEqual({ ok: false, error: "This estimate changed meanwhile. Reload the page and try again." });
});

// Task C134 (re-review R-2): the accepted estimate's invoice is made at the provider from the row hostInvoice claimed, never from its
// caller's earlier read. The default provider is looked up between that read and the claim: a save lands there.
test("the accepted estimate's invoice: a save between its read and the claim is what Stripe gets", async () => {
  const shop = await stripeShop("Accepted saved meanwhile");
  const { ana } = await customer(shop.c);
  const id = ok(
    await admin.from("invoices").insert({ client_id: shop.c, contact_id: ana, provider: "stripe", status: "draft", kind: "invoice", total_cents: 300_000, description: "Kitchen remodel" }).select("id").single(),
    "the accepted estimate's invoice",
  ).id;
  let done = false;
  const payments: PaymentRegistry = {
    forClient: async (db, pack) => {
      if (!done) {
        done = true;
        superuserQuery(`update public.invoices set total_cents = 310000, description = 'Kitchen remodel and permit' where id = ${id} returning id`);
      }
      return paymentRegistry.forClient(db, pack);
    },
  };
  await openAcceptedInvoice(scopedDb(admin, shop.c), id, null, { payments });
  expect(shop.onStripe().map((i) => [i.amount_due, i.items?.[0]?.description])).toEqual([[310_000, "Kitchen remodel and permit"]]);
  expect(ok(await admin.from("invoices").select("status, total_cents").eq("id", id).single(), "read the invoice")).toEqual({ status: "open", total_cents: 310_000 });
});

// C142 (i), Task C134 review N-4: a save of a draft estimate that another tab sends between its read and its write says "estimate"
test("a draft estimate sent from another tab while it is being saved says the estimate changed", async () => {
  const c = (await stripeShop("Estimate draft raced")).c;
  const { ana, deal } = await customer(c);
  session.client = owner.client;
  const saved = await saveInvoiceDraft(estimateOf(c, ana, deal));
  if (!saved.ok) throw new Error(saved.error);
  const real = owner.client as unknown as { from: (table: string) => unknown };
  let raced = false;
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "from") return Reflect.get(target, key, receiver);
      return (table: string) => {
        // the save reads the client's settings after the estimate: the other tab's send claims it in between
        if (table === "payment_settings" && !raced) {
          raced = true;
          superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${saved.data.id} returning id`);
        }
        return real.from(table);
      };
    },
  });
  expect(await saveInvoiceDraft({ ...estimateOf(c, ana, deal), invoice_id: saved.data.id })).toEqual({ ok: false, error: "This estimate changed meanwhile. Reload the page and try again." });
  expect(raced).toBe(true);
});

// Task C164 (C145, Ruling EN287): the Send an estimate step claims the draft through the one claim every send uses, so once it may have gone
// only the coupon the estimate carries keeps a use (another tab's save that lost the race for the row recorded a second one).
test("the Send an estimate step claims the draft and keeps only the use of the coupon it carries", async () => {
  const c = await client("Estimate step coupon");
  const { ana } = await customer(c);
  session.client = owner.client;
  const stray = await saveCoupon({ client_id: c, code: "STRAY5", kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!stray.ok) throw new Error(stray.error);
  const draft = await saveInvoiceDraft(estimateOf(c, ana, null));
  if (!draft.ok) throw new Error(draft.error);
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${stray.data.id}, ${ana}, ${draft.data.id}) returning id`);
  const definition = {
    schema: 1,
    triggers: [{ id: "t_quote001", kind: "contact.tag_added", params: { tag: "quote" } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_est00001", type: "action", kind: "estimate.send", purpose: "transactional", params: { channel: "email" }, on_fail: { mode: "task" } }],
  } as unknown as WorkflowDefinition;
  await publishWorkflow(fx, { id: c }, definition);
  ok(await admin.from("contacts").update({ tags: ["quote"] }).eq("id", ana).select("id"), "tag Ana");
  const email = fakeEmail();
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toHaveLength(1);
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", draft.data.id).single(), "read it")).toEqual({ status: "open", provider_tried_at: expect.any(String) });
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("invoice_id", draft.data.id), "read the uses")).toEqual([]);
});

// Task C166 (C164 review m4): the Send an estimate step whose draft cannot be made ready (its open refused, or another send holds its
// lease) sent nothing: the step fails with a code and its on_fail acts (a task), never "cut off before its outcome was known".
test("the Send an estimate step that cannot open its draft, or finds it being sent, fails with a code and sends nothing", async () => {
  const definition = {
    schema: 1,
    triggers: [{ id: "t_quote001", kind: "contact.tag_added", params: { tag: "quote" } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_est00001", type: "action", kind: "estimate.send", purpose: "transactional", params: { channel: "email" }, on_fail: { mode: "task" } }],
  } as unknown as WorkflowDefinition;
  const email = fakeEmail();
  const tasks = async (clientId: number) => ok(await admin.from("tasks").select("id").eq("client_id", clientId), "read the tasks");

  // the open refused
  const c = await client("Estimate step open refused");
  const { ana } = await customer(c);
  session.client = owner.client;
  const draft = await saveInvoiceDraft(estimateOf(c, ana, null));
  if (!draft.ok) throw new Error(draft.error);
  const { workflowId } = await publishWorkflow(fx, { id: c }, definition);
  ok(await admin.from("contacts").update({ tags: ["quote"] }).eq("id", ana).select("id"), "tag Ana");
  const refuse = `refuse_estimate_open_${c}`;
  superuserExec(`create function public.${refuse}() returns trigger language plpgsql as $f$ begin raise exception 'test refusal'; end $f$`);
  superuserExec(`create trigger ${refuse} before update on public.invoices for each row when (new.client_id = ${c} and new.status = 'open') execute function public.${refuse}()`);
  try {
    await drain();
    await tick({ providers: { email: email.sender }, log: quiet });
  } finally {
    superuserExec(`drop trigger ${refuse} on public.invoices`);
    superuserExec(`drop function public.${refuse}()`);
  }
  expect(email.sent).toEqual([]);
  expect(stepReasons(workflowId)).toContain("ESTIMATE_NOT_OPENED");
  expect(stepReasons(workflowId)).not.toContain("INTERRUPTED");
  expect(await tasks(c)).toHaveLength(1);
  expect(ok(await admin.from("invoices").select("status, provider_tried_at").eq("id", draft.data.id).single(), "read it")).toEqual({ status: "draft", provider_tried_at: null });
  expect(superuserQuery(`select status from public.messages where client_id = ${c}`)).toEqual([{ status: "failed" }]);

  // another send holds the draft's lease
  const busy = await client("Estimate step busy");
  const bo = await customer(busy);
  session.client = owner.client;
  const held = await saveInvoiceDraft(estimateOf(busy, bo.ana, null));
  if (!held.ok) throw new Error(held.error);
  superuserQuery(`update public.invoices set provider_tried_at = now(), claim_until = now() + interval '15 minutes' where id = ${held.data.id} returning id`);
  const second = await publishWorkflow(fx, { id: busy }, definition);
  ok(await admin.from("contacts").update({ tags: ["quote"] }).eq("id", bo.ana).select("id"), "tag the contact");
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent).toEqual([]);
  expect(stepReasons(second.workflowId)).toContain("ESTIMATE_BEING_SENT");
  expect(await tasks(busy)).toHaveLength(1);
  expect(ok(await admin.from("invoices").select("status").eq("id", held.data.id).single(), "read it").status).toBe("draft");
});
