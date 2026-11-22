// Invoices you can run (engine Task 34a), end to end against the local Supabase and the Stripe mock: a draft made, changed and sent with
// its /i/ link through the send gate (Task 38's one-off path); Stripe's hosted invoice made at the first send (Task 26 M1: an unclear answer
// keeps the draft and the next send finishes the same Stripe invoice; N1: a refusal Stripe will repeat says so and the draft is removed, and
// Stripe's due date comes from the first try); void at Stripe and here; the page's data and the first view; the funding fee line invoiced,
// sent and paid; copy; the prefix. Nothing leaves: a fake email sender and the Stripe mock.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ email: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => fakes.email }));

import { ADMIN_ONLY } from "@/lib/actions/common";
import { copyInvoice, createInvoice, editInvoice, invoiceFee, invoiceLink, markInvoiceSent, recordPayment, removeDraftInvoice, renewLink, saveCoupon, saveInvoiceDraft, saveInvoiceSettings, sendInvoice, voidInvoice } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { stripeProvider } from "@/lib/payments/providers/stripe";
import { hostInvoice, SEND_COLUMNS, type SendableInvoice } from "@/lib/payments/send";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { feeConsentId, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { startStripeMock, type StripeMock } from "./mocks/stripe";

const admin = localAdmin();
const APP = "http://app.example.test";
const ZONE = "America/Chicago";
const KEPT = "Stripe may have made this invoice, so it is kept as a draft. Send it again to finish it.";
let stripe: StripeMock;
let fx: Fixture;
let owner: Member;

const today = () => localDate(new Date(), ZONE);
const sid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;

// A client that emails (the fake sender stands in for Gmail), with a location for the business details.
async function client(name: string, pack: string | null = null): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, pack_key: pack }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100", address: "1 Main St, Chicago, IL 60601" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
// Stripe connected (the mock knows the account) and made the default.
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
const row = async (id: number) =>
  ok(await admin.from("invoices").select("number, status, provider, provider_invoice_id, provider_tried_at, hosted_url, sent_at, total_cents, viewed_at").eq("id", id).single(), "read the invoice");
const events = (clientId: number, kind: string) => fx.automationEventRows({ id: clientId }).filter((e) => e.kind === kind);
async function draft(clientId: number, contactId: number, over: Partial<Parameters<typeof createInvoice>[0]> = {}) {
  session.client = owner.client;
  const made = await createInvoice({ client_id: clientId, contact_id: contactId, description: "Furnace repair", amount: "1,250", due_on: addDays(today(), 14), ...over });
  if (!made.ok) throw new Error(made.error);
  return made.data.id;
}
const send = (id: number) => {
  session.client = owner.client;
  return sendInvoice({ invoice_id: id, channel: "email", request_id: randomUUID() });
};
const linkIn = (body: string) => /http:\/\/app\.example\.test\/i\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? null;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", randomBytes(32).toString("hex"));
  stripe = await startStripeMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
afterEach(() => {
  fakes.email = null;
});
afterAll(async () => {
  await fx?.cleanup();
  await stripe?.close();
  vi.unstubAllEnvs();
});

test("an owner makes a draft, changes it and sends it: Stripe makes its page, the email holds the /i/ link, and sending again sends the same link", async () => {
  const shop = await stripeShop("Invoice run");
  const ana = await contact(shop.c);
  const id = await draft(shop.c, ana);
  expect(await row(id)).toMatchObject({ status: "draft", provider: "stripe", provider_invoice_id: null, sent_at: null });
  expect(shop.onStripe()).toHaveLength(0); // nothing reaches Stripe before Send
  expect(await editInvoice({ invoice_id: id, description: "Furnace repair and filter", amount: "1,300", due_on: addDays(today(), 10), title: "Invoice", terms: "Net 10" })).toEqual({ ok: true, data: { id } });

  const email = fakeEmail();
  fakes.email = email.sender;
  const sent = await send(id);
  expect(sent).toMatchObject({ ok: true, data: { status: "sent" } });
  const after = await row(id);
  expect(after).toMatchObject({ status: "open", total_cents: 130_000, provider_invoice_id: shop.onStripe()[0]!.id, hosted_url: shop.onStripe()[0]!.hosted_invoice_url });
  expect(after.sent_at).not.toBeNull();
  expect(shop.onStripe()[0]!.amount_due).toBe(130_000);
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.subject).toMatch(/^Invoice INV-\d{4} from /);
  expect(email.sent[0]!.body).toContain("Furnace repair and filter: $1,300.00, due");
  expect(email.sent[0]!.body).toContain("View and pay it here: http://app.example.test/i/");
  const token = linkIn(email.sent[0]!.body)!;
  // the stored copy never holds the link (EN14)
  const stored = ok(await admin.from("messages").select("body").eq("client_id", shop.c), "read the messages");
  expect(stored.map((m) => m.body)).toEqual([expect.stringContaining("View and pay it here: [invoice link]")]);
  expect(JSON.stringify(stored)).not.toContain(token);
  expect(events(shop.c, "invoice.sent")).toHaveLength(1);

  // the page's data: the invoice, the business and its pay button
  const view = ok(await admin.rpc("invoice_view", { p_token: token, p_record: false }), "read the page") as Record<string, unknown>;
  expect(view).toMatchObject({ status: "open", total_cents: 130_000, pay_url: after.hosted_url, terms: "Net 10", business: { phone: "+13125550100", address: "1 Main St, Chicago, IL 60601" } });

  // a sent invoice is no longer changed; sending again sends the same link and makes nothing at Stripe
  expect(await editInvoice({ invoice_id: id, description: "x", amount: "1", due_on: "", title: "Invoice", terms: "" })).toEqual({
    ok: false,
    error: "Only a draft can be changed. Copy this invoice to make a new draft.",
  });
  const posts = stripe.requests.filter((r) => r.account === shop.account && r.method === "POST").length;
  expect(await send(id)).toMatchObject({ ok: true });
  expect(linkIn(email.sent[1]!.body)).toBe(token);
  expect(stripe.requests.filter((r) => r.account === shop.account && r.method === "POST")).toHaveLength(posts);
  expect(events(shop.c, "invoice.sent")).toHaveLength(1);

  // the first view is recorded once: invoice.viewed and a timeline line with no amount
  expect(ok(await admin.rpc("invoice_view", { p_token: token, p_record: true }), "view the page")).not.toBeNull();
  expect(ok(await admin.rpc("invoice_view", { p_token: token, p_record: true }), "view it again")).not.toBeNull();
  expect((await row(id)).viewed_at).not.toBeNull();
  expect(events(shop.c, "invoice.viewed")).toHaveLength(1);
  const lines = ok(await admin.from("activities").select("body").eq("contact_id", ana).eq("type", "system"), "read the timeline").map((a) => (a.body as { text: string }).text);
  expect(lines.filter((text) => text.startsWith("Invoice INV-") && text.endsWith(" opened"))).toHaveLength(1);
});

// Task SEC-1 (M1): the link is the server's HMAC of the invoice's ids and the invoice's own key, which only the database holds, so the
// secret alone no longer makes it. Copy link gives the link that was sent; "Make a new link" (owners and admins) turns it off and gives a
// new one, which every later Send carries.
test("SEC-1: an invoice's link is its own key's; Copy link gives the sent link; a new link turns the old one off (owners and admins only)", async () => {
  const c = await client("Keyed link");
  const ana = await contact(c);
  const id = await draft(c, ana);
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await send(id)).toMatchObject({ ok: true });
  const token = linkIn(email.sent[0]!.body)!;
  expect(token).not.toBe(createHmac("sha256", process.env.LINK_TOKEN_SECRET!).update(`i.${c}.${id}`).digest("base64url"));
  session.client = owner.client;
  expect(await invoiceLink({ invoice_id: id })).toEqual({ ok: true, data: { link: `${APP}/i/${token}` } });

  const staff = await fx.member("staff", [c]);
  session.client = staff.client;
  expect(await renewLink({ invoice_id: id })).toEqual({ ok: false, error: ADMIN_ONLY });
  session.client = owner.client;
  const renewed = await renewLink({ invoice_id: id });
  if (!renewed.ok) throw new Error(renewed.error);
  const fresh = /\/i\/([A-Za-z0-9_-]{43})$/.exec(renewed.data.link)?.[1];
  expect(fresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(fresh).not.toBe(token);
  expect(await admin.rpc("invoice_view", { p_token: token, p_record: false })).toMatchObject({ data: null, error: null });
  expect(ok(await admin.rpc("invoice_view", { p_token: fresh!, p_record: false }), "read the new link")).toMatchObject({ status: "open" });
  expect(await send(id)).toMatchObject({ ok: true });
  expect(linkIn(email.sent[1]!.body)).toBe(fresh);

  // fix round 1 (I1): paid more than 30 days ago (and its key older), the link is closed; Copy link, by staff or an owner, never opens it
  // again; only an owner's new link does, for 30 days from then
  expect(await recordPayment({ invoice_id: id, amount: "1,250", method: "check" })).toMatchObject({ ok: true });
  superuserExec(`update public.invoices set paid_at = now() - interval '31 days' where id = ${id}`);
  superuserExec(`update private.invoice_link_keys set created_at = now() - interval '40 days' where invoice_id = ${id}`);
  expect(await admin.rpc("invoice_view", { p_token: fresh!, p_record: false })).toMatchObject({ data: null, error: null });
  const expired = { ok: false, error: "This link has expired. An owner or admin can make a new link." };
  session.client = staff.client;
  expect(await invoiceLink({ invoice_id: id })).toEqual(expired);
  session.client = owner.client;
  expect(await invoiceLink({ invoice_id: id })).toEqual(expired);
  expect(await admin.rpc("invoice_view", { p_token: fresh!, p_record: false })).toMatchObject({ data: null, error: null });
  const reopened = await renewLink({ invoice_id: id });
  if (!reopened.ok) throw new Error(reopened.error);
  expect(ok(await admin.rpc("invoice_view", { p_token: reopened.data.link.split("/i/")[1]!, p_record: false }), "read the reopened link")).toMatchObject({ status: "paid" });
});

// Task 26 review M1, now at Send: an unclear answer keeps the draft (and stops changes to it, since Stripe may hold it); the next Send
// reuses its keys, so Stripe answers the same objects and one invoice exists.
test("an invoice whose finalize answer is lost stays a draft, cannot be changed, and the next Send finishes the same Stripe invoice", async () => {
  const shop = await stripeShop("Lost finalize");
  const id = await draft(shop.c, await contact(shop.c));
  fakes.email = fakeEmail().sender;
  stripe.failOn.push({ path: /\/finalize$/, times: 2, lose: true }); // Stripe finalized it; the answer (and the SDK's one retry) never came back
  expect(await send(id)).toEqual({ ok: false, error: KEPT });
  expect(await row(id)).toMatchObject({ status: "draft", hosted_url: null, provider_tried_at: expect.any(String) });
  expect(await editInvoice({ invoice_id: id, description: "x", amount: "2", due_on: "", title: "Invoice", terms: "" })).toMatchObject({ ok: false, error: expect.stringContaining("Stripe may already have this invoice") });
  expect(await send(id)).toMatchObject({ ok: true });
  expect(await row(id)).toMatchObject({ status: "open", provider_invoice_id: shop.onStripe()[0]!.id });
  expect(shop.onStripe()).toHaveLength(1);
  expect(shop.onStripe()[0]!.form).toMatchObject({ auto_advance: "false", collection_method: "send_invoice" });
});

test("a database error after Stripe finished keeps the draft, and the next Send opens it with the one Stripe invoice", async () => {
  const shop = await stripeShop("Db after Stripe");
  const id = await draft(shop.c, await contact(shop.c));
  fakes.email = fakeEmail().sender;
  const refuse = `refuse_host_${shop.c}`;
  superuserExec(`create function public.${refuse}() returns trigger language plpgsql as $f$ begin raise exception 'test refusal'; end $f$`);
  superuserExec(`create trigger ${refuse} before update on public.invoices for each row when (new.client_id = ${shop.c} and new.provider_invoice_id is not null) execute function public.${refuse}()`);
  try {
    expect(await send(id)).toEqual({ ok: false, error: KEPT });
  } finally {
    superuserExec(`drop trigger ${refuse} on public.invoices`);
    superuserExec(`drop function public.${refuse}()`);
  }
  expect((await row(id)).status).toBe("draft");
  expect(shop.onStripe().map((i) => i.status)).toEqual(["open"]);
  expect(await send(id)).toMatchObject({ ok: true });
  expect((await row(id)).status).toBe("open");
  expect(shop.onStripe()).toHaveLength(1);
});

// Task 26 N1: a refusal Stripe will give again is said as one, and an owner removes the draft (N2).
test("a Stripe refusal it will repeat says so, and the owner removes the draft", async () => {
  const shop = await stripeShop("Stripe refuses");
  const id = await draft(shop.c, await contact(shop.c));
  fakes.email = fakeEmail().sender;
  stripe.failOn.push({ path: /^\/v1\/invoices$/, times: 1, answer: { status: 400, body: { error: { type: "invalid_request_error", code: "parameter_invalid_integer", message: "x" } } } });
  expect(await send(id)).toEqual({ ok: false, error: "Stripe refused this invoice. An owner or admin can remove the draft and make a new one." });
  expect(await removeDraftInvoice({ invoice_id: id })).toEqual({ ok: true, data: { id } });
  expect((await admin.from("invoices").select("id").eq("id", id)).data).toEqual([]);
  expect(superuserQuery(`select count(*)::int as n from public.audit_log where action = 'invoice.remove' and object_id = '${id}'`)).toEqual([{ n: 1 }]);
});

// Task 26 N1: Stripe's due date is figured from the first try, never the clock, so a retry under the same keys sends the same values.
test("Stripe's due date comes from the first try, not from the time of the retry", async () => {
  const shop = await stripeShop("Due from first try");
  const due = addDays(today(), 3);
  const ctx = { clientId: shop.c, db: scopedDb(admin, shop.c) };
  const contactInfo = { email: "ana@example.test", name: "Ana" };
  // tried before the due date: due_date; "tried" after it (an old draft): one day, whatever the clock says now
  await stripeProvider.createInvoice!(ctx, { amountCents: 100, description: "A", dueOn: due, triedAt: new Date().toISOString(), contact: contactInfo }, `t:${randomUUID()}`);
  await stripeProvider.createInvoice!(ctx, { amountCents: 100, description: "B", dueOn: due, triedAt: new Date(Date.parse(`${addDays(due, 2)}T00:00:00Z`)).toISOString(), contact: contactInfo }, `t:${randomUUID()}`);
  const [a, b] = shop.onStripe();
  expect(a!.form).toMatchObject({ due_date: String(Math.floor(Date.parse(`${due}T23:59:59Z`) / 1000)) });
  expect(b!.form).toMatchObject({ days_until_due: "1" });
});

test("void: an open Stripe invoice is voided at Stripe and here, ends the chaser's wait (invoice.voided) and the sweep skips it", async () => {
  const shop = await stripeShop("Void it");
  const id = await draft(shop.c, await contact(shop.c), { due_on: addDays(today(), 1) });
  fakes.email = fakeEmail().sender;
  expect(await send(id)).toMatchObject({ ok: true });
  expect(await voidInvoice({ invoice_id: id })).toEqual({ ok: true, data: { id } });
  expect(shop.onStripe()[0]!.status).toBe("void");
  expect((await row(id)).status).toBe("void");
  expect(events(shop.c, "invoice.voided")).toHaveLength(1);
  ok(await admin.from("invoices").update({ due_on: addDays(today(), -2) }).eq("id", id).select("id"), "make it past due");
  superuserQuery("select private.invoice_overdue_sweep() as n");
  expect(events(shop.c, "invoice.overdue")).toHaveLength(0);
  // a void invoice is not sent again
  expect(await send(id)).toEqual({ ok: false, error: "This invoice is paid or closed." });
});

test("a funding fee line becomes a draft invoice, is sent with no amount in the stored copy, and its payment marks the fee paid", async () => {
  const c = await client("Fee shop", "funding");
  const ana = await contact(c);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "business_funding", name: "Business funding" }).select("id").single(), "make the pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline, key: "closing", name: "Closing", kind: "open", position: 1 }).select("id").single(), "make the stage").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline, stage_id: stage, contact_id: ana, name: "Funding deal" }).select("id").single(), "make the deal").id;
  const fee = ok(
    await admin.from("deal_fees").insert({ client_id: c, opportunity_id: deal, base_cents: 1_000_000, rate_bp: 1000, authorization_id: await feeConsentId(admin, c, deal) }).select("id").single(),
    "make the fee line",
  ).id;

  session.client = owner.client;
  const made = await invoiceFee({ fee_id: fee });
  if (!made.ok) throw new Error(made.error);
  expect(await row(made.data.id)).toMatchObject({ status: "draft", provider: "manual", total_cents: 100_000 });
  expect(ok(await admin.from("deal_fees").select("status, invoice_ref").eq("id", fee).single(), "read the fee")).toEqual({ status: "invoiced", invoice_ref: (await row(made.data.id)).number });
  expect(await invoiceFee({ fee_id: fee })).toEqual({ ok: false, error: "This fee is already invoiced." });

  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await send(made.data.id)).toMatchObject({ ok: true });
  expect(email.sent[0]!.body).toContain("Client fee: $1,000.00");
  expect(email.sent[0]!.body).toContain("View it here: http://app.example.test/i/"); // Manual: no pay button, so "View it"
  const stored = ok(await admin.from("messages").select("body").eq("client_id", c), "read the messages").map((m) => m.body);
  expect(stored).toEqual([expect.stringContaining("Client fee: [amount]")]); // EN10: staff without the money power read messages
  expect(stored[0]).toContain("[invoice link]");

  expect(await recordPayment({ invoice_id: made.data.id, amount: "1,000", method: "check" })).toMatchObject({ ok: true });
  expect(ok(await admin.from("deal_fees").select("status, paid_cents").eq("id", fee).single(), "read the fee")).toEqual({ status: "paid", paid_cents: 100_000 });

  // staff without the money power reach none of it (EN10)
  const staff = await fx.member("staff", [c]);
  session.client = staff.client;
  expect(await sendInvoice({ invoice_id: made.data.id, channel: "email", request_id: randomUUID() })).toEqual({ ok: false, error: "Invoice not found." });
  expect(await invoiceFee({ fee_id: fee })).toEqual({ ok: false, error: "Fee line not found." });
});

test("a copy is a new draft; a new prefix numbers only the invoices after it", async () => {
  const c = await client("Copy and prefix");
  const ana = await contact(c);
  const first = await draft(c, ana);
  const firstNumber = (await row(first)).number;
  expect(firstNumber).toMatch(/^INV-\d{4}$/);
  session.client = owner.client;
  expect(
    await saveInvoiceSettings({ client_id: c, invoice_prefix: "acme-", invoice_due_days: "7", invoice_title: "Invoice", invoice_terms: "", business_name: "", business_address: "", business_phone: "", logo_url: "", estimate_prefix: "EST-", estimate_expiry_days: "30", deposit_percent_bp: "10", deposit_state: "" }),
  ).toEqual({ ok: true, data: { id: c } });
  const copied = await copyInvoice({ invoice_id: first });
  if (!copied.ok) throw new Error(copied.error);
  expect(copied.data.number).toMatch(/^ACME-\d{4}$/);
  expect(await row(copied.data.id)).toMatchObject({ status: "draft", total_cents: 125_000 });
  expect((await row(first)).number).toBe(firstNumber);
});

// Task 24 review M3 (EN10): a workflow's message to a funding client's customer carries the payment link, and its stored copy says
// [payment link] (staff without the money power read messages); Task 26 review M8: with no link, the sentence is left out and it still goes.
test("a funding client's reminder sends the pay link and stores [payment link]; with no link the sentence goes and the reminder still goes", async () => {
  const c = await client("Masked link", "funding");
  const ana = await contact(c);
  const linked = ok(
    await admin
      .from("invoices")
      .insert({ client_id: c, contact_id: ana, provider: "authorize_net", status: "open", total_cents: 9_000, description: "Fee", hosted_url: "https://pay.example.test/anet-12345", due_on: addDays(today(), -1) })
      .select("id")
      .single(),
    "make an invoice with a link",
  ).id;
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_overdue1", kind: "invoice.overdue", params: {} }],
    settings: { subject: "invoice", reentry: "never", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_mail01", type: "action", kind: "send_email", params: { subject: "Invoice {{invoice.number}}", body: "Your invoice is past due. You can pay it here: {{invoice.pay_link}}\n\nReply with any question." }, purpose: "transactional" }],
  };
  await publishWorkflow(fx, { id: c }, def);
  superuserQuery("select private.invoice_overdue_sweep() as n");
  const email = fakeEmail();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) await admin.rpc("engine_match_events", { p_limit: 50 });
  for (let i = 0; i < 3; i++) await tick({ providers: { email: email.sender }, log: { error: () => {} } });
  expect(email.sent.map((m) => m.body)).toEqual(["Your invoice is past due. You can pay it here: https://pay.example.test/anet-12345\n\nReply with any question."]);
  expect(ok(await admin.from("messages").select("body").eq("client_id", c), "read the messages").map((m) => m.body)).toEqual([
    "Your invoice is past due. You can pay it here: [payment link]\n\nReply with any question.",
  ]);

  // Manual: no link, so no sentence about one
  ok(await admin.from("invoices").update({ status: "paid", amount_paid_cents: 9_000 }).eq("id", linked).select("id"), "pay it");
  ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", status: "open", total_cents: 4_000, description: "Fee", due_on: addDays(today(), -1) }).select("id"),
    "make a Manual invoice",
  );
  superuserQuery("select private.invoice_overdue_sweep() as n");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) await admin.rpc("engine_match_events", { p_limit: 50 });
  for (let i = 0; i < 3; i++) await tick({ providers: { email: email.sender }, log: { error: () => {} } });
  expect(email.sent.at(-1)!.body).toBe("Your invoice is past due.\n\nReply with any question.");
});

// Fix round 1 (EN191, review I1): a fee whose invoice is voided is billed again, by "Invoice this fee" or by "Make a copy" of the void one,
// and its payment marks the fee paid; never two live invoices for one fee; a fee's draft is not removed; a fee billed in another tool is not
// billed here.
test("a voided fee invoice is billed again and its payment marks the fee paid; double billing is refused", async () => {
  const c = await client("Fee again", "funding");
  const ana = await contact(c);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "business_funding", name: "Business funding" }).select("id").single(), "make the pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline, key: "closing", name: "Closing", kind: "open", position: 1 }).select("id").single(), "make the stage").id;
  const deal = (name: string) => admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline, stage_id: stage, contact_id: ana, name }).select("id").single();
  const d1 = ok(await deal("One"), "make a deal").id;
  const d2 = ok(await deal("Two"), "make a deal").id;
  const fee = ok(
    await admin.from("deal_fees").insert({ client_id: c, opportunity_id: d1, base_cents: 500_000, rate_bp: 1000, authorization_id: await feeConsentId(admin, c, d1) }).select("id").single(),
    "make the fee line",
  ).id;
  const typed = ok(await admin.from("deal_fees").insert({ client_id: c, opportunity_id: d2, base_cents: 500_000, rate_bp: 1000, status: "invoiced", invoice_ref: "QB-12", invoiced_on: today() }).select("id").single(), "a fee billed in another tool").id;
  session.client = owner.client;

  const first = await invoiceFee({ fee_id: fee });
  if (!first.ok) throw new Error(first.error);
  expect(await removeDraftInvoice({ invoice_id: first.data.id })).toEqual({ ok: false, error: "This draft bills a fee. Void it instead; the fee can then be invoiced again." });
  expect(await copyInvoice({ invoice_id: first.data.id })).toEqual({ ok: false, error: "This fee is already invoiced." }); // the first is still live
  expect(await invoiceFee({ fee_id: typed })).toEqual({ ok: false, error: "This fee was invoiced in another tool." }); // Task 34b: the line is invoiced, so no "Clear it"

  expect(await voidInvoice({ invoice_id: first.data.id })).toEqual({ ok: true, data: { id: first.data.id } });
  const again = await copyInvoice({ invoice_id: first.data.id }); // "Make a copy" of the void one bills the same fee
  if (!again.ok) throw new Error(again.error);
  expect(ok(await admin.from("deal_fees").select("status, invoice_id, invoice_ref").eq("id", fee).single(), "read the fee")).toEqual({ status: "invoiced", invoice_id: again.data.id, invoice_ref: again.data.number });
  expect(await invoiceFee({ fee_id: fee })).toEqual({ ok: false, error: "This fee is already invoiced." });

  expect(await markInvoiceSent({ invoice_id: again.data.id })).toEqual({ ok: true, data: { id: again.data.id } }); // review M5: no message
  expect(await row(again.data.id)).toMatchObject({ status: "open", sent_at: expect.any(String) });
  expect(ok(await admin.from("messages").select("id").eq("client_id", c), "read the messages")).toEqual([]);
  expect(await recordPayment({ invoice_id: again.data.id, amount: "500", method: "check" })).toMatchObject({ ok: true });
  expect(ok(await admin.from("deal_fees").select("status, paid_cents").eq("id", fee).single(), "read the fee")).toEqual({ status: "paid", paid_cents: 50_000 });
  expect(ok(await admin.from("invoices").select("status").eq("deal_fee_id", fee).order("id"), "read the fee's invoices").map((i) => i.status)).toEqual(["void", "paid"]);
});

// Task 92-5 fix round 1 (review M-5, Ruling EN250): a send claims the draft (still a draft, no provider try yet) and works from the row it
// claimed. A save that lands between the send's first read and its claim is what goes out: Stripe's amount, the email and the row agree.
// The owner's session runs `between` once, right after the send's first read of the invoice (its next read is the client's).
function savedMeanwhile(between: () => void) {
  const real = owner.client as unknown as { from: (table: string) => unknown };
  let done = false;
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "from") return Reflect.get(target, key, receiver);
      return (table: string) => {
        if (table === "clients" && !done) {
          done = true;
          between();
        }
        return real.from(table);
      };
    },
  });
}
const changeTotal = (id: number) => () => void superuserQuery(`update public.invoices set total_cents = 99900, description = 'Furnace repair and parts' where id = ${id} returning id`);

test("a save between a Stripe send's read and its claim: Stripe's invoice, the email and the row carry the saved amount", async () => {
  const shop = await stripeShop("Saved meanwhile");
  const id = await draft(shop.c, await contact(shop.c));
  const email = fakeEmail();
  fakes.email = email.sender;
  savedMeanwhile(changeTotal(id));
  expect(await sendInvoice({ invoice_id: id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  expect(shop.onStripe().map((i) => i.amount_due)).toEqual([99_900]);
  expect(email.sent[0]!.body).toContain("Furnace repair and parts: $999.00");
  expect(await row(id)).toMatchObject({ status: "open", total_cents: 99_900 });
});

test("a Manual send claims the draft too: a save between its read and its claim is what the email says; a refused send lets it go", async () => {
  const c = await client("Manual saved meanwhile");
  const id = await draft(c, await contact(c));
  const email = fakeEmail();
  fakes.email = email.sender;
  savedMeanwhile(changeTotal(id));
  expect(await sendInvoice({ invoice_id: id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  expect(email.sent[0]!.body).toContain("Furnace repair and parts: $999.00");
  expect(await row(id)).toMatchObject({ status: "open", provider: "manual", total_cents: 99_900 });

  // refused (no email address): nothing reached a provider, so the claim is let go and the draft can still be changed
  const nobody = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Bo" }).select("id").single(), "a contact with no email").id;
  const second = await draft(c, nobody);
  expect(await send(second)).toMatchObject({ ok: false });
  expect(await row(second)).toMatchObject({ status: "draft", provider_tried_at: null });
  expect(await editInvoice({ invoice_id: second, description: "Furnace repair", amount: "1,300", due_on: "", title: "Invoice", terms: "" })).toMatchObject({ ok: true });
});

// Task C134: on Manual (freed before it is marked sent) and on Stripe (freed before Stripe is called)
test("two coupons saved on one draft at once: the send keeps only the use of the coupon that goes out", async () => {
  for (const c of [await client("Two coupons"), (await stripeShop("Two coupons on Stripe")).c]) {
    const ana = await contact(c);
    session.client = owner.client;
    const coupon = async (code: string) => {
      const made = await saveCoupon({ client_id: c, code, kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" });
      if (!made.ok) throw new Error(made.error);
      return made.data.id;
    };
    const [one, two] = [await coupon("ONE5"), await coupon("TWO5")];
    const saved = await saveInvoiceDraft({ client_id: c, contact_id: ana, lines: [{ description: "Furnace repair", quantity: "1", price: "300", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "ONE5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
    if (!saved.ok) throw new Error(saved.error);
    // the other tab's save used TWO5 at the same time and lost the race for the row: both uses are recorded, ONE5 is on the invoice
    superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${two}, ${ana}, ${saved.data.id}) returning id`);
    fakes.email = fakeEmail().sender;
    expect(await send(saved.data.id)).toMatchObject({ ok: true });
    expect(ok(await admin.from("coupon_redemptions").select("coupon_id").eq("invoice_id", saved.data.id), "read the uses")).toEqual([{ coupon_id: one }]);
  }
});

// Task 92-5 fix round 2 (re-review R-1): the claim is one send at a time. Another tab's send claims the draft (or marks it as sent) between
// this send's read and its claim: this send changes nothing, sends nothing and says so.
test("two sends of one draft at once: the second finds it claimed (or marked as sent) and sends nothing", async () => {
  const c = await client("Two sends");
  const ana = await contact(c);
  const email = fakeEmail();
  fakes.email = email.sender;
  const changed = { ok: false, error: "This invoice changed meanwhile. Reload the page and try again." };

  const claimed = await draft(c, ana);
  savedMeanwhile(() => void superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${claimed} returning id`));
  expect(await sendInvoice({ invoice_id: claimed, channel: "email", request_id: randomUUID() })).toEqual(changed);
  expect(await row(claimed)).toMatchObject({ status: "draft", sent_at: null, provider_tried_at: expect.any(String) }); // the other send's

  const marked = await draft(c, ana);
  savedMeanwhile(() => void superuserQuery(`update public.invoices set status = 'open', sent_at = now() where id = ${marked} returning id`));
  expect(await sendInvoice({ invoice_id: marked, channel: "email", request_id: randomUUID() })).toEqual(changed);
  expect(await row(marked)).toMatchObject({ status: "open", provider_tried_at: null });

  expect(email.sent).toEqual([]);
});

// Task C134: Mark as sent claims the draft as Send does and marks the row it claimed (the repeating rule is kept from it). Re-review R-5: a
// draft another send claimed is "being sent", not "not Manual".
test("Mark as sent claims the draft: a save between its read and its claim is what the rule keeps; one another send claimed is being sent", async () => {
  const c = await client("Marked meanwhile");
  const ana = await contact(c);
  session.client = owner.client;
  const repeat = { kind: "repeat" as const, frequency: "monthly" as const, interval: "1", ends: "never" as const, max_count: "", ends_on: "", send_days_before: "3" };
  const saved = await saveInvoiceDraft({ client_id: c, contact_id: ana, lines: [{ description: "Lawn care", quantity: "1", price: "80", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "", tax_labels: [], tax_inclusive: false, due_on: addDays(today(), 10), title: "Invoice", plan: repeat });
  if (!saved.ok) throw new Error(saved.error);
  // another tab's save used STRAY5 and lost the race for the row: Mark as sent keeps no use of it
  const stray = await saveCoupon({ client_id: c, code: "STRAY5", kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!stray.ok) throw new Error(stray.error);
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${stray.data.id}, ${ana}, ${saved.data.id}) returning id`);
  savedMeanwhile(
    () =>
      void superuserQuery(
        `update public.invoices set lines = '[{"description":"Lawn care and edging","quantity":1,"unit_cents":9500,"taxable":false}]'::jsonb, subtotal_cents = 9500, total_cents = 9500, description = 'Lawn care and edging' where id = ${saved.data.id} returning id`,
      ),
  );
  expect(await markInvoiceSent({ invoice_id: saved.data.id })).toEqual({ ok: true, data: { id: saved.data.id } });
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("invoice_id", saved.data.id), "read the uses")).toEqual([]);
  expect(ok(await admin.from("recurring_invoices").select("active, description, money").eq("source_invoice_id", saved.data.id).single(), "read the rule")).toMatchObject({
    active: true,
    description: "Lawn care and edging",
    money: { total_cents: 9500 },
  });
  expect(await row(saved.data.id)).toMatchObject({ status: "open", total_cents: 9500, sent_at: expect.any(String) });

  // refused before it is opened (its link cannot be made): the claim is let go, so the draft can still be changed, and the use another
  // tab's save has just recorded is left alone (fix round 1, M-1)
  const unlinked = await draft(c, ana);
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${stray.data.id}, ${ana}, ${unlinked}) returning id`);
  const secret = process.env.LINK_TOKEN_SECRET!;
  vi.stubEnv("LINK_TOKEN_SECRET", "");
  expect(await markInvoiceSent({ invoice_id: unlinked })).toEqual({ ok: false, error: "The invoice link could not be made. Please try again." });
  vi.stubEnv("LINK_TOKEN_SECRET", secret);
  expect(await row(unlinked)).toMatchObject({ status: "draft", provider_tried_at: null });
  expect(ok(await admin.from("coupon_redemptions").select("coupon_id").eq("invoice_id", unlinked), "read the uses")).toEqual([{ coupon_id: stray.data.id }]);

  // split, then refused (its link cannot be made): its payments are made, so the claim is kept (the draft's total must stay theirs), and
  // the next Mark as sent finishes it with the same payments
  session.client = owner.client;
  const split = await saveInvoiceDraft({ client_id: c, contact_id: ana, lines: [{ description: "Kitchen remodel", quantity: "1", price: "3,000", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice", plan: { kind: "split", deposit: "30", count: "2", first_due: today(), every_days: "30" } });
  if (!split.ok) throw new Error(split.error);
  vi.stubEnv("LINK_TOKEN_SECRET", "");
  expect(await markInvoiceSent({ invoice_id: split.data.id })).toEqual({ ok: false, error: "The invoice link could not be made. Please try again." });
  vi.stubEnv("LINK_TOKEN_SECRET", secret);
  const parts = ok(await admin.from("invoices").select("id").eq("installment_of", split.data.id).order("id"), "read the payments");
  expect(parts).toHaveLength(3);
  expect(await row(split.data.id)).toMatchObject({ status: "draft", provider_tried_at: expect.any(String) });
  expect(await markInvoiceSent({ invoice_id: split.data.id })).toEqual({ ok: true, data: { id: split.data.id } });
  expect(ok(await admin.from("invoices").select("id, status").eq("installment_of", split.data.id).order("id"), "read them again")).toEqual(parts.map(({ id }) => ({ id, status: "open" })));

  // claimed by another send before the list was loaded again: being sent, so Send finishes it
  const claimed = await draft(c, ana);
  superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${claimed} returning id`);
  expect(await markInvoiceSent({ invoice_id: claimed })).toEqual({ ok: false, error: "This invoice is being sent, so it cannot be changed. Send it again to finish it." });
  // claimed between Mark as sent's read and its claim: the other send's claim stands, and nothing is marked
  const racing = await draft(c, ana);
  savedMeanwhile(() => void superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${racing} returning id`));
  expect(await markInvoiceSent({ invoice_id: racing })).toEqual({ ok: false, error: "This invoice changed meanwhile. Reload the page and try again." });
  expect(await row(racing)).toMatchObject({ status: "draft", sent_at: null, provider_tried_at: expect.any(String) });
});

// Task C134 (re-review R-3): the uses of a coupon the claimed row does not carry are freed only once the send cannot be let go any more. A
// send refused before then leaves alone the use another tab's save has just recorded (and is about to put on the draft).
test("a refused send leaves another tab's just-recorded coupon use alone", async () => {
  const c = await client("Refused keeps the use");
  const nobody = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Bo" }).select("id").single(), "a contact with no email").id;
  session.client = owner.client;
  const coupon = await saveCoupon({ client_id: c, code: "KEEP5", kind: "fixed", value: "5", max_redemptions: "1", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!coupon.ok) throw new Error(coupon.error);
  const saved = await saveInvoiceDraft({ client_id: c, contact_id: nobody, lines: [{ description: "Furnace repair", quantity: "1", price: "300", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  if (!saved.ok) throw new Error(saved.error);
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${c}, ${coupon.data.id}, ${nobody}, ${saved.data.id}) returning id`);
  fakes.email = fakeEmail().sender;
  expect(await send(saved.data.id)).toMatchObject({ ok: false }); // no email address: refused, and the claim is let go
  expect(await row(saved.data.id)).toMatchObject({ status: "draft", provider_tried_at: null });
  expect(ok(await admin.from("coupon_redemptions").select("coupon_id").eq("invoice_id", saved.data.id), "read the uses")).toEqual([{ coupon_id: coupon.data.id }]);
  // fix round 1 (N-2): tab A's save finishes. KEEP5 goes on with the use it holds, and its limit of one holds for another customer
  session.client = owner.client;
  const finished = await saveInvoiceDraft({ invoice_id: saved.data.id, client_id: c, contact_id: nobody, lines: [{ description: "Furnace repair", quantity: "1", price: "300", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "KEEP5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  expect(finished).toMatchObject({ ok: true, data: { total_cents: 29_500, couponDropped: false } });
  expect(ok(await admin.from("coupon_redemptions").select("invoice_id").eq("coupon_id", coupon.data.id), "read the coupon's uses")).toEqual([{ invoice_id: saved.data.id }]);
  const other = await saveInvoiceDraft({ client_id: c, contact_id: await contact(c), lines: [{ description: "Tune-up", quantity: "1", price: "100", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "KEEP5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  expect(other).toMatchObject({ ok: false, fieldErrors: { coupon_code: expect.any(String) } });
});

// C134 fix round 1 (M-2): on a provider, the stray uses are freed only once hostInvoice returned. A provider call that finds no connection
// (removed after the send looked) lets the draft go, as nothing reached the provider; another tab's save then puts its coupon on and still
// finds the coupon's one use, so the coupon never goes past its limit.
test("a Stripe send that finds no connection lets the draft go with another tab's coupon use kept, so the coupon keeps its limit", async () => {
  const shop = await stripeShop("No connection at the call");
  const ana = await contact(shop.c);
  session.client = owner.client;
  const coupon = await saveCoupon({ client_id: shop.c, code: "ONCE5", kind: "fixed", value: "5", max_redemptions: "1", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!coupon.ok) throw new Error(coupon.error);
  const saved = await saveInvoiceDraft({ client_id: shop.c, contact_id: ana, lines: [{ description: "Furnace repair", quantity: "1", price: "300", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  if (!saved.ok) throw new Error(saved.error);
  // tab A's save has recorded ONCE5's use and is about to put it on
  superuserQuery(`insert into public.coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) values (${shop.c}, ${coupon.data.id}, ${ana}, ${saved.data.id}) returning id`);
  const call = vi.spyOn(stripeProvider, "createInvoice").mockRejectedValueOnce(new ProviderError("CONNECTION_MISSING", 400, false, null));
  fakes.email = fakeEmail().sender;
  expect(await send(saved.data.id)).toEqual({ ok: false, error: "The default payment provider is not connected. An owner or admin can choose one in Settings → Payments." });
  call.mockRestore();
  expect(shop.onStripe()).toEqual([]);
  expect(await row(saved.data.id)).toMatchObject({ status: "draft", provider_tried_at: null });
  // tab A's coupon update (it needs a draft not tried at a provider) now goes through: ONCE5 is on, still with its one use
  expect(
    superuserQuery(
      `update public.invoices set coupon_id = ${coupon.data.id}, coupon_code = 'ONCE5', coupon_cents = 500, total_cents = 29500 where id = ${saved.data.id} and status = 'draft' and provider_tried_at is null returning id`,
    ),
  ).toHaveLength(1);
  expect(ok(await admin.from("coupon_redemptions").select("invoice_id").eq("coupon_id", coupon.data.id), "read the coupon's uses")).toEqual([{ invoice_id: saved.data.id }]);
  session.client = owner.client;
  const other = await saveInvoiceDraft({ client_id: shop.c, contact_id: await contact(shop.c), lines: [{ description: "Tune-up", quantity: "1", price: "100", taxable: false }], discount_kind: "none", discount_value: "", coupon_code: "ONCE5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  expect(other).toMatchObject({ ok: false, fieldErrors: { coupon_code: expect.any(String) } });
});

// C134 fix round 1 (M-4, Ruling EN290): a draft read while another send held its claim is used only while that same claim holds. Here the
// other send is refused and lets go, and a save lands, between this send's read and its claim: this send answers "changed meanwhile", and
// Stripe never bills the old amount.
test("a send that read the draft under another send's claim stops when that claim was let go and the draft saved meanwhile", async () => {
  const shop = await stripeShop("Claim let go meanwhile");
  const id = await draft(shop.c, await contact(shop.c));
  superuserQuery(`update public.invoices set provider_tried_at = now() - interval '1 second' where id = ${id} returning id`); // the other send's claim
  fakes.email = fakeEmail().sender;
  savedMeanwhile(() => {
    superuserQuery(`update public.invoices set provider_tried_at = null where id = ${id} returning id`); // refused, it lets go
    changeTotal(id)(); // and a save lands
  });
  expect(await sendInvoice({ invoice_id: id, channel: "email", request_id: randomUUID() })).toEqual({ ok: false, error: "This invoice changed meanwhile. Reload the page and try again." });
  expect(shop.onStripe()).toEqual([]);
  expect(await row(id)).toMatchObject({ status: "draft", total_cents: 99_900, provider_tried_at: null, provider_invoice_id: null });
});

// Task C164 (C147, C134 review M-5): the email went but recording it failed. The send says it is not known whether it went, as for a lost
// answer, and keeps the claim (the invoice opens), so the draft is never changed and sent again with another amount.
test("a Manual send whose email went but could not be recorded opens the invoice and never lets the draft be changed", async () => {
  const c = await client("Sent, not recorded");
  const id = await draft(c, await contact(c));
  const email = fakeEmail();
  fakes.email = email.sender;
  const refuse = `refuse_record_${c}`;
  superuserExec(`create function public.${refuse}() returns trigger language plpgsql as $f$ begin raise exception 'test refusal'; end $f$`);
  superuserExec(`create trigger ${refuse} before update on public.messages for each row when (new.client_id = ${c} and new.status = 'sent') execute function public.${refuse}()`);
  try {
    expect(await send(id)).toEqual({ ok: false, error: "It is not known whether the email was sent. Ask the contact before you send it again." });
  } finally {
    superuserExec(`drop trigger ${refuse} on public.messages`);
    superuserExec(`drop function public.${refuse}()`);
  }
  expect(email.sent).toHaveLength(1);
  expect(await row(id)).toMatchObject({ status: "open", sent_at: expect.any(String) });
  expect(await editInvoice({ invoice_id: id, description: "Furnace repair", amount: "2", due_on: "", title: "Invoice", terms: "" })).toMatchObject({ ok: false });
});

// Task C164 (C144, C134 review N-3): Stripe keeps an idempotency key for 24 hours. A draft whose Stripe call was cut off more than 23 hours
// ago [A] is not made at Stripe again (the same keys could make a second invoice); the owner removes it and makes a new one.
test("a Stripe draft cut off more than a day ago is not made at Stripe again, and the owner can remove it", async () => {
  const shop = await stripeShop("Old cut-off");
  const id = await draft(shop.c, await contact(shop.c));
  fakes.email = fakeEmail().sender;
  stripe.failOn.push({ path: /\/finalize$/, times: 2, lose: true });
  expect(await send(id)).toEqual({ ok: false, error: KEPT });
  superuserQuery(`update public.invoices set provider_tried_at = provider_tried_at - interval '23 hours 1 minute' where id = ${id} returning id`);
  const posts = stripe.requests.filter((r) => r.account === shop.account && r.method === "POST").length;
  expect(await send(id)).toEqual({ ok: false, error: "Stripe may have made this invoice about a day ago, so it is not made again. An owner or admin can remove the draft and make a new one." });
  expect(stripe.requests.filter((r) => r.account === shop.account && r.method === "POST")).toHaveLength(posts);
  expect(await row(id)).toMatchObject({ status: "draft", provider_invoice_id: null, sent_at: null });
  session.client = owner.client;
  expect(await removeDraftInvoice({ invoice_id: id })).toEqual({ ok: true, data: { id } });
});

// ---------------------------------------------------------------- Task C166 (Ruling EN343, option A): a lease on the send's claim

const BEING_SENT = { ok: false, error: "This is being sent right now. Try again in a minute." };
const lease = (id: number, until: string) => superuserQuery(`update public.invoices set claim_until = ${until} where id = ${id} returning id`);
// The invoice's open refused once, as a process stopped after its email went would leave it (the claim kept, the draft not opened).
async function openRefused<T>(clientId: number, run: () => Promise<T>): Promise<T> {
  const refuse = `refuse_open_${clientId}`;
  superuserExec(`create function public.${refuse}() returns trigger language plpgsql as $f$ begin raise exception 'test refusal'; end $f$`);
  superuserExec(`create trigger ${refuse} before update on public.invoices for each row when (new.client_id = ${clientId} and new.status = 'open') execute function public.${refuse}()`);
  try {
    return await run();
  } finally {
    superuserExec(`drop trigger ${refuse} on public.invoices`);
    superuserExec(`drop function public.${refuse}()`);
  }
}

test("two Sends of one Stripe draft at once: the second, while the first is at Stripe, sends nothing; one email, one Stripe invoice", async () => {
  const shop = await stripeShop("Two Sends at Stripe");
  const id = await draft(shop.c, await contact(shop.c));
  const email = fakeEmail();
  fakes.email = email.sender;
  let second: unknown = null;
  stripe.during.push({ path: /\/finalize$/, run: async () => (second = await send(id)) });
  expect(await send(id)).toMatchObject({ ok: true });
  expect(second).toEqual(BEING_SENT);
  expect(email.sent).toHaveLength(1);
  expect(shop.onStripe()).toHaveLength(1);
  expect(await row(id)).toMatchObject({ status: "open", provider_invoice_id: shop.onStripe()[0]!.id });
});

test("two Sends of one Stripe draft at once: the second, while the first is emailing its made invoice, sends nothing", async () => {
  const shop = await stripeShop("Two Sends emailing");
  const id = await draft(shop.c, await contact(shop.c));
  const sent: string[] = [];
  let second: unknown = null;
  fakes.email = {
    async send({ body }: { body: string }) {
      sent.push(body);
      if (sent.length === 1) second = await send(id); // the draft is made at Stripe and not yet opened
      return { providerId: `fake-${randomUUID()}` };
    },
  };
  expect(await send(id)).toMatchObject({ ok: true });
  expect(second).toEqual(BEING_SENT);
  expect(sent).toHaveLength(1);
  expect(shop.onStripe()).toHaveLength(1);
});

test("a send stopped after its email: its lease keeps the next Send out, and once it lapses the next Send finishes it with no second email", async () => {
  const shop = await stripeShop("Stopped send");
  const id = await draft(shop.c, await contact(shop.c));
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await openRefused(shop.c, () => send(id))).toMatchObject({ ok: false });
  expect(email.sent).toHaveLength(1);
  expect(await row(id)).toMatchObject({ status: "draft", provider_invoice_id: expect.any(String) });
  lease(id, "now() + interval '15 minutes'"); // the process stopped before it could end its lease
  expect(await send(id)).toEqual(BEING_SENT);
  expect(email.sent).toHaveLength(1);
  lease(id, "now() - interval '1 second'"); // it lapsed
  expect(await send(id)).toMatchObject({ ok: true });
  expect(email.sent).toHaveLength(1); // the first send's message, answered again under its request id
  expect(shop.onStripe()).toHaveLength(1);
  expect(await row(id)).toMatchObject({ status: "open", sent_at: expect.any(String) });
});

test("a lapsed Manual claim with no message is let go: a refused Send leaves the draft changeable", async () => {
  const c = await client("Lapsed Manual, no message");
  const nobody = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Bo" }).select("id").single(), "a contact with no email").id;
  const id = await draft(c, nobody);
  // a send stopped after its claim and before its message
  superuserQuery(`update public.invoices set provider_tried_at = now() - interval '1 hour', claim_until = now() - interval '1 second', claim_request_id = '${randomUUID()}' where id = ${id} returning id`);
  fakes.email = fakeEmail().sender;
  expect(await send(id)).toMatchObject({ ok: false });
  expect(await row(id)).toMatchObject({ status: "draft", provider_tried_at: null });
  expect(await editInvoice({ invoice_id: id, description: "Furnace repair", amount: "1,300", due_on: "", title: "Invoice", terms: "" })).toMatchObject({ ok: true });
});

test("a lapsed Manual claim whose message went is kept: the next Send finishes it with no second email", async () => {
  const c = await client("Lapsed Manual, message");
  const id = await draft(c, await contact(c));
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await openRefused(c, () => send(id))).toMatchObject({ ok: false });
  expect(email.sent).toHaveLength(1);
  lease(id, "now() - interval '1 second'");
  expect(await row(id)).toMatchObject({ status: "draft", provider_tried_at: expect.any(String) });
  expect(await send(id)).toMatchObject({ ok: true }); // a new form (a new request id)
  expect(email.sent).toHaveLength(1);
  expect(await row(id)).toMatchObject({ status: "open", sent_at: expect.any(String) });
});

// Task C166 review m4: a draft a send holds (it may be at Stripe right now) is neither removed nor voided under it; once the lease lapsed,
// it is.
test("Remove and Void refuse a draft under a live lease, and work once it lapsed", async () => {
  const c = await client("Removed while sending");
  const id = await draft(c, await contact(c));
  superuserQuery(`update public.invoices set provider_tried_at = now(), claim_until = now() + interval '15 minutes' where id = ${id} returning id`);
  session.client = owner.client;
  expect(await removeDraftInvoice({ invoice_id: id })).toEqual(BEING_SENT);
  expect(await voidInvoice({ invoice_id: id })).toEqual(BEING_SENT);
  expect(await row(id)).toMatchObject({ status: "draft" });
  lease(id, "now() - interval '1 second'");
  expect(await removeDraftInvoice({ invoice_id: id })).toEqual({ ok: true, data: { id } });
});

// Task C174 (C170, the C166 re-review's m-1): Remove and Void take the draft's lease before Stripe is asked and end it after, so a Send
// pressed while Stripe voids the draft is "being sent" and emails no link to the voided page; a refused void ends the lease at once.
test("Void and Remove hold the lease while Stripe voids a draft made there: a Send meanwhile sends nothing", async () => {
  const shop = await stripeShop("Void holds the lease");
  const made = async () => {
    const id = await draft(shop.c, await contact(shop.c));
    const read = ok(await admin.from("invoices").select(SEND_COLUMNS).eq("id", id).single(), "read the draft") as unknown as SendableInvoice;
    await hostInvoice(scopedDb(admin, shop.c), read, stripeProvider, { first_name: "Ana", last_name: null, email: "ana@example.test" }); // made at Stripe, never sent
    return id;
  };
  const leaseOf = (id: number) => superuserQuery(`select claim_until from public.invoices where id = ${id}`);
  const email = fakeEmail();
  fakes.email = email.sender;
  const voided = await made();
  let second: unknown = null;
  stripe.during.push({ path: /\/void$/, run: async () => (second = await send(voided)) });
  session.client = owner.client;
  expect(await voidInvoice({ invoice_id: voided })).toEqual({ ok: true, data: { id: voided } });
  expect(second).toEqual(BEING_SENT);
  expect(email.sent).toHaveLength(0);
  expect(await row(voided)).toMatchObject({ status: "void", sent_at: null });
  expect(leaseOf(voided)).toEqual([{ claim_until: null }]);

  const removed = await made();
  second = null;
  stripe.during.push({ path: /\/void$/, run: async () => (second = await send(removed)) });
  session.client = owner.client;
  expect(await removeDraftInvoice({ invoice_id: removed })).toEqual({ ok: true, data: { id: removed } });
  expect(second).toEqual(BEING_SENT);
  expect(email.sent).toHaveLength(0);
  expect((await admin.from("invoices").select("id").eq("id", removed)).data).toEqual([]);

  // Stripe refuses the void: the draft stays, its lease ended (not left for 15 minutes), so a Send right after finishes it
  const kept = await made();
  stripe.failOn.push({ path: /\/void$/, times: 1, answer: { status: 400, body: { error: { type: "invalid_request_error", code: "invoice_not_open", message: "x" } } } });
  session.client = owner.client;
  expect(await voidInvoice({ invoice_id: kept })).toEqual({ ok: false, error: "Stripe did not void this. Please try again, or void it in Stripe." });
  expect(leaseOf(kept)).toEqual([{ claim_until: null }]);
  expect(await send(kept)).toMatchObject({ ok: true });
  expect(email.sent).toHaveLength(1);

  // fix round 1 (review m-1): a Remove Stripe refuses ends its lease too; the draft stays, and a Send right after finishes it
  const notRemoved = await made();
  stripe.failOn.push({ path: /\/void$/, times: 1, answer: { status: 400, body: { error: { type: "invalid_request_error", code: "invoice_not_open", message: "x" } } } });
  session.client = owner.client;
  expect(await removeDraftInvoice({ invoice_id: notRemoved })).toEqual({ ok: false, error: "Stripe did not void this. Please try again, or void it in Stripe." });
  expect(leaseOf(notRemoved)).toEqual([{ claim_until: null }]);
  expect(await row(notRemoved)).toMatchObject({ status: "draft", provider_invoice_id: expect.any(String) });
  expect(await send(notRemoved)).toMatchObject({ ok: true });
  expect(email.sent).toHaveLength(2);
});
