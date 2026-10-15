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
import { type InvoiceDraftInput, saveInvoiceDraft, sendEstimate } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import type { Json } from "@/lib/database.types";
import { loadAllPacks } from "@/lib/packs/load";
import type { PaymentProvider, PaymentRegistry } from "@/lib/payments/provider";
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

  // the customer replies: the run ends, and nothing more goes
  superuserQuery(`select private.engine_emit(${c}, 'message.replied', 'contact', ${ana}, ${ana}, '{"match": {"channel": "email"}}'::jsonb)`);
  await drain();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(await runOf(workflowId)).toMatchObject({ status: "exited", error_code: "GOAL" });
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
