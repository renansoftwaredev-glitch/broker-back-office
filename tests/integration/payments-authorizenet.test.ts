// Authorize.net (engine Task 41, Ruling EN192), end to end against the local Supabase and the Authorize.net mock
// (tests/integration/mocks/authorizenet.ts; nothing reaches Authorize.net): Connect (the keys checked, kept in Vault only, our webhook made
// in the client's account, the default provider), a link per step key with nothing sent, the /pay/ page (a fresh hosted token at click
// time, no card field), the signed webhook (re-fetched, our reference only, once per notification, held payments wait), refunds and voids
// by the live status and at most once, a funding fee invoiced and paid, the invoice chaser, and Disconnect. Email goes to a fake sender.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ email: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => fakes.email }));

import { GET as payGet, POST as payPost } from "@/app/(public)/pay/[token]/route";
import { POST as hook } from "@/app/api/hooks/authorizenet/[hookKey]/route";
import { connectAuthorizeNet, disconnectProvider } from "@/lib/actions/connections";
import { invoiceFee, renewLink, saveInvoiceDraft, sendInvoice } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { authorizeNetCard, ANET_EVENTS } from "@/lib/connectors/authorizenet/spec";
import { loadAllPacks } from "@/lib/packs/load";
import { anetPoll, anetRef, authorizeNetProvider } from "@/lib/payments/providers/authorizenet";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { clearWebhookFailures, dropTestTriggers, feeConsentId, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger, webhookFailureProblems, webhookFailures } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type AnetMock, type MockAnetAccount, startAnetMock } from "./mocks/authorizenet";

const admin = localAdmin();
const APP = "https://app.example.test";
const ZONE = "America/Chicago";
const quiet = { error: () => {} };
const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
const chaser = hvac.workflows!.invoice_chaser!.definition as WorkflowDefinition;
let anet: AnetMock;
let fx: Fixture;
let owner: Member;
let logged: unknown[][] = [];

const today = () => localDate(new Date(), ZONE);
async function client(name: string, pack: string | null = null): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE, pack_key: pack }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100", address: "1 Main St, Chicago, IL 60601" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
const contact = async (clientId: number, email = "ana@example.test") =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", email }).select("id").single(), "make a contact").id;
const connect = (clientId: number, account: Pick<MockAnetAccount, "loginId" | "transactionKey" | "signatureKey">, member = owner) => {
  session.client = member.client;
  return connectAuthorizeNet({ client_id: clientId, api_login_id: account.loginId, transaction_key: account.transactionKey, signature_key: account.signatureKey });
};
const connectionOf = async (clientId: number) =>
  (await admin.from("connections").select("id, status, account_ref, last_error_code, vault_secret_name, hook_key").eq("client_id", clientId).eq("provider", "authorize_net").maybeSingle()).data;
async function shop(name: string, pack: string | null = null) {
  const c = await client(name, pack);
  const account = anet.addAccount();
  expect(await connect(c, account)).toEqual({ ok: true, data: { webhook: null, madeDefault: true } }); // review M1: the answer says it switched
  const connection = (await connectionOf(c))!;
  return { c, account, connectionId: connection.id, hookKey: connection.hook_key!, ctx: { clientId: c, db: scopedDb(admin, c) } };
}
// An open invoice on Authorize.net for our reference (as a link step or a send keeps it), its /pay/ token, and its row.
async function payable(s: Awaited<ReturnType<typeof shop>>, cents: number, key = `run:${randomUUID()}:n_link:1`, contactId: number | null = null, dealId: number | null = null) {
  const link = await authorizeNetProvider.createLink(s.ctx, { amountCents: cents, description: "Furnace repair", contact: { email: null, name: null } }, key);
  const inv = ok(
    await admin
      .from("invoices")
      .insert({ client_id: s.c, contact_id: contactId, opportunity_id: dealId, provider: "authorize_net", provider_invoice_id: link.providerInvoiceId, kind: "payment_link", status: "open", total_cents: cents, description: "Furnace repair", hosted_url: link.url })
      .select("id, number")
      .single(),
    "keep the link",
  );
  return { ...link, id: inv.id, number: inv.number, token: link.url.slice(`${APP}/pay/`.length) };
}
// A deal of the contact in the open stage of a plain pipeline (not funding), so a payment moves it to won.
async function plainDeal(clientId: number, contactId: number) {
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline").id;
  const [open] = ok(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: clientId, pipeline_id: pipeline, key: "new", name: "New", kind: "open", position: 1 },
        { client_id: clientId, pipeline_id: pipeline, key: "won", name: "Won", kind: "won", position: 2 },
      ])
      .select("id, position")
      .order("position"),
    "make the stages",
  );
  return ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: open!.id, contact_id: contactId, name: "Furnace job" }).select("id").single(), "make the deal").id;
}
const alertsOf = async (clientId: number) => ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).order("id"), "read the alerts");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title, contact_id").eq("client_id", clientId).order("id"), "read the tasks");
// Task 92 (C06): the address names the connection's random key, never its number
const deliver = (hookKey: string, n: { raw: string; headers: Record<string, string> }) =>
  hook(new Request(`${APP}/api/hooks/authorizenet/${hookKey}`, { method: "POST", headers: n.headers, body: n.raw }), { params: Promise.resolve({ hookKey }) });
// C597: the page counts visits per address (x-forwarded-for, which the host sets), so each visit here comes from an address of its own
// unless a test names one
let visits = 0;
const pageOf = async (token: string, method: "GET" | "POST" = "GET", query = "", address = `198.51.100.${(visits++ % 250) + 1}`) => {
  const request = new Request(`${APP}/pay/${token}${query}`, { method, headers: { "x-forwarded-for": address } });
  const response = await (method === "GET" ? payGet : payPost)(request, { params: Promise.resolve({ token }) });
  return { status: response.status, headers: response.headers, html: await response.text() };
};
const invoiceRow = async (id: number) => ok(await admin.from("invoices").select("status, amount_paid_cents").eq("id", id).single(), "read the invoice");
const paymentsOf = async (clientId: number) =>
  ok(await admin.from("payments").select("provider_payment_id, amount_cents, refunded_cents, status, failure_code").eq("client_id", clientId).order("id"), "read the payments");
const apiCalls = (account: MockAnetAccount, root?: string) => anet.requests.filter((r) => r.loginId === account.loginId && (!root || r.root === root));
const P = "net.authorize.payment.";
// Task 92-4 (C03): the client's daily check, due now, run by the engine's tick as the cron runs it; the connection after it
async function dailyCheck(clientId: number) {
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).eq("provider", "authorize_net").select("id"), "make the check due");
  await tick({ log: quiet });
  return ok(await admin.from("connections").select("status, last_error_code, poll_cursor, next_poll_at").eq("client_id", clientId).eq("provider", "authorize_net").single(), "read the connection");
}
// Fix round 1: the check run directly under a lease, as engine_claim_polls gives one (no other client's check shares the mock's queues)
async function runCheck(clientId: number, deadline = Date.now() + 20_000) {
  const lease = new Date(Date.now() + 120_000).toISOString();
  const row = ok(await admin.from("connections").update({ poll_locked_until: lease }).eq("client_id", clientId).eq("provider", "authorize_net").select("*").single(), "claim the check");
  try {
    return await anetPoll.run({ db: scopedDb(admin, clientId), connection: row, now: Date.now(), providers: {} as never, deadline, clientName: async () => "" });
  } finally {
    ok(await admin.from("connections").update({ poll_locked_until: null }).eq("id", row.id).select("id"), "end the claim");
  }
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", randomBytes(32).toString("hex"));
  anet = await startAnetMock();
  vi.stubEnv("AUTHORIZENET_BASE_URL", anet.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(() => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  fakes.email = null;
  // logs carry codes and ids: never a key, a form token, a pay token or a card number
  const text = JSON.stringify(logged);
  for (const account of anet.accounts.values()) for (const secret of [account.transactionKey, account.signatureKey]) expect(text).not.toContain(secret);
  for (const token of anet.tokens.keys()) expect(text).not.toContain(token);
  // C443: a record's id is no card's last four, so an id field that happens to hold 1111 (a client, invoice or message id: logs carry ids)
  // is set aside first; the digits anywhere else (a card field, a message, a masked number, a URL) still fail, so no card number passes
  expect(text.replace(/"(?:id|[A-Za-z]+Id)":"?\d+"?/g, '"<id>":0')).not.toMatch(/\/pay\/|XXXX1111|\b1111\b/);
});
afterAll(async () => {
  await fx?.cleanup();
  await anet?.close();
  vi.unstubAllEnvs();
});

test("connecting Authorize.net checks the keys, keeps them in Vault only, makes our webhook and becomes the default", async () => {
  const s = await shop("Anet shop", "funding");
  const connection = (await connectionOf(s.c))!;
  expect(connection).toMatchObject({ status: "connected", account_ref: s.account.loginId, last_error_code: null, vault_secret_name: `conn_authorize_net_${s.c}` });
  const { data: secret } = await admin.rpc("connection_secret_read", { p_client_id: s.c, p_name: `conn_authorize_net_${s.c}` });
  expect(JSON.parse(secret!)).toEqual({ transactionKey: s.account.transactionKey, signatureKey: s.account.signatureKey });
  expect(JSON.stringify(await admin.from("connections").select("*").eq("client_id", s.c))).not.toContain(s.account.transactionKey);
  expect(s.account.webhooks).toEqual([{ webhookId: expect.any(String), name: "Funding desk payments", url: `${APP}/api/hooks/authorizenet/${s.hookKey}`, eventTypes: [...ANET_EVENTS], status: "active" }]);
  expect(s.hookKey).toMatch(/^[A-Za-z0-9_-]{32}$/); // Task 92 (C06): 24 random bytes, not the connection's number
  expect(ok(await admin.from("payment_settings").select("default_provider").eq("client_id", s.c).single(), "read the settings").default_provider).toBe("authorize_net");
  expect(apiCalls(s.account).map((r) => r.root)).toEqual(["authenticateTestRequest", "getUnsettledTransactionListRequest"]);

  // connecting again: the same webhook switched back on, never a second one; a default set back to Manual becomes Authorize.net again
  s.account.webhooks[0]!.status = "inactive";
  ok(await admin.from("payment_settings").update({ default_provider: "manual" }).eq("client_id", s.c).select("client_id"), "choose Manual");
  expect(await connect(s.c, s.account)).toEqual({ ok: true, data: { webhook: null, madeDefault: true } });
  expect(s.account.webhooks.map((w) => w.status)).toEqual(["active"]);
  expect(ok(await admin.from("payment_settings").select("default_provider").eq("client_id", s.c).single(), "read the settings").default_provider).toBe("authorize_net");
  // already the default: nothing switched, and the answer says nothing about it
  expect(await connect(s.c, s.account)).toEqual({ ok: true, data: { webhook: null, madeDefault: false } });
  expect((await connectionOf(s.c))!.hook_key).toBe(s.hookKey); // the key is kept on every connect, so the address never changes

  // review C6: another account's keys: our webhook leaves the old account (with the old keys) before the new keys are kept
  const other = anet.addAccount();
  expect(await connect(s.c, other)).toEqual({ ok: true, data: { webhook: null, madeDefault: false } });
  expect(s.account.webhooks).toEqual([]);
  expect(other.webhooks.map((w) => w.url)).toEqual([`${APP}/api/hooks/authorizenet/${s.hookKey}`]);
  expect((await connectionOf(s.c))!.account_ref).toBe(other.loginId);
});

test("wrong keys, a Transaction Details switch that is off, a refused webhook and staff each get their own answer", async () => {
  const c = await client("Anet refusals");
  const account = anet.addAccount();
  expect(await connect(c, { ...account, transactionKey: "A".repeat(16) })).toEqual({ ok: false, error: expect.stringContaining("Authorize.net did not accept these keys.") });
  expect(await connect(c, { ...account, transactionKey: "short" })).toMatchObject({ ok: false, fieldErrors: { transaction_key: "Paste the Transaction Key: 16 letters and digits" } });
  const off = anet.addAccount({ details: false });
  expect(await connect(c, off)).toEqual({ ok: false, error: expect.stringContaining("Turn on the Transaction Details API") });
  expect(await connectionOf(c)).toBeNull(); // nothing stored for a refusal
  const staff = await fx.member("staff", [c]);
  expect(await connect(c, account, staff)).toMatchObject({ ok: false });
  expect(await connectionOf(c)).toBeNull();

  anet.failRest.push({ status: 500 });
  const made = await connect(c, account);
  const connection = (await connectionOf(c))!;
  expect(made).toEqual({ ok: true, data: { webhook: `${APP}/api/hooks/authorizenet/${connection.hook_key}`, madeDefault: true } }); // the address to add by hand
  expect(connection.status).toBe("connected");
});

test("a link is our /pay/ page, one per step key, and nothing is sent to Authorize.net until the customer clicks", async () => {
  const s = await shop("Anet links");
  const before = anet.requests.length;
  const input = { amountCents: 9_900, description: "Drain cleaning", contact: { email: "ana@example.test", name: "Ana" } };
  const first = await authorizeNetProvider.createLink(s.ctx, input, "run:1:n_link:1");
  expect(await authorizeNetProvider.createLink(s.ctx, input, "run:1:n_link:1")).toEqual(first);
  expect(first.providerInvoiceId).toBe(anetRef(s.c, "run:1:n_link:1"));
  expect(first.url).toMatch(new RegExp(`^${APP}/pay/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}$`));
  expect((await authorizeNetProvider.createLink(s.ctx, input, "run:1:n_link:2")).url).not.toBe(first.url);
  expect(await authorizeNetProvider.createInvoice!(s.ctx, { ...input, dueOn: null, triedAt: new Date().toISOString() }, "invoice:1:2")).toMatchObject({ number: "" });
  expect(anet.requests.length).toBe(before); // no card field, no amount, nothing sent
  const none = await client("Anet none");
  await expect(authorizeNetProvider.createLink({ clientId: none, db: scopedDb(admin, none) }, input, "k")).rejects.toMatchObject({ code: "CONNECTION_MISSING" });
});

test("the pay page makes a fresh hosted token at click time and contains no card input", async () => {
  const s = await shop("Anet pay page");
  ok(await admin.from("payment_settings").update({ business_name: "Lopez Heating & Air" }).eq("client_id", s.c).select("client_id"), "name the business");
  const ana = await contact(s.c);
  const link = await payable(s, 12_550, undefined, ana);
  const before = anet.requests.length;

  const shown = await pageOf(link.token);
  expect(shown.status).toBe(200);
  expect(shown.headers.get("cache-control")).toBe("no-store");
  expect(shown.headers.get("referrer-policy")).toBe("no-referrer");
  expect(shown.html).toContain("<h1>Pay Lopez Heating &#38; Air</h1>");
  expect(shown.html).toContain("$125.50");
  expect(shown.html).toMatch(/<form method="post"><button type="submit">Pay \$125\.50<\/button><\/form>/);
  expect(shown.html).not.toMatch(/<input/);
  expect(shown.html).not.toMatch(/Authorize|Trifecta|CRM/);
  expect(anet.requests.length).toBe(before); // opening the link asks for nothing

  const clicked = await pageOf(link.token, "POST");
  expect(clicked.status).toBe(200);
  const formToken = /name="token" value="([^"]+)"/.exec(clicked.html)?.[1];
  expect(formToken).toBeDefined();
  expect(clicked.html).toContain(`action="${anet.url}/payment/payment"`);
  expect(clicked.html.match(/<input[^>]*>/g)).toEqual([expect.stringMatching(/^<input type="hidden" name="token" /)]); // no card field
  const asked = anet.tokens.get(formToken!)!;
  expect(asked).toBeDefined();
  const request = asked.body as { refId: string; transactionRequest: Record<string, unknown>; hostedPaymentSettings: { setting: { settingName: string; settingValue: string }[] } };
  expect(request.refId).toBe(link.providerInvoiceId);
  // review M2: the description leads with our invoice number (the page shows our reference as Authorize.net's invoice number)
  expect(request.transactionRequest).toEqual({ transactionType: "authCaptureTransaction", amount: "125.50", order: { invoiceNumber: link.providerInvoiceId, description: `${link.number} · Furnace repair` }, customer: { email: "ana@example.test" } });
  const settings = Object.fromEntries(request.hostedPaymentSettings.setting.map((x) => [x.settingName, JSON.parse(x.settingValue) as Record<string, unknown>]));
  expect(settings.hostedPaymentPaymentOptions).toMatchObject({ showBankAccount: false });
  expect(settings.hostedPaymentOrderOptions).toEqual({ show: true, merchantName: "Lopez Heating & Air" });
  expect(settings.hostedPaymentReturnOptions).toMatchObject({ url: `${link.url}?done=1`, cancelUrl: link.url });
  // Task QF-4 (QA-2 SL1, SL6): its own policy, with a nonce of its own for the one-line script that sends the form, and forms only to
  // the app and to the payment page's host (Authorize.net's, here its mock: anetFormUrl); no other script, frame or plugin
  const policyOf = (headers: Headers) => headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(policyOf(clicked.headers))?.[1];
  expect(nonce).toBeDefined();
  expect(policyOf(clicked.headers)).toBe(
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'; form-action 'self' ${new URL(anet.url).origin}; base-uri 'none'; frame-ancestors 'none'`,
  );
  expect(clicked.html).toContain(`<script nonce="${nonce}">document.getElementById("pay").submit();</script>`);
  expect(clicked.html).toContain(`<style nonce="${nonce}">`);
  const again = await pageOf(link.token, "POST");
  expect(policyOf(again.headers)).not.toContain(`'nonce-${nonce}'`); // a fresh one for every answer
  expect(policyOf(shown.headers)).toMatch(/^default-src 'none'; script-src 'nonce-[A-Za-z0-9+/=]+'; style-src 'nonce-[A-Za-z0-9+/=]+'; img-src 'self'; form-action 'self' /);
  // every click asks for a new token (each lives 15 minutes); `again` was one
  expect(apiCalls(s.account, "getHostedPaymentPageRequest")).toHaveLength(2);
  await pageOf(link.token, "POST");
  expect(apiCalls(s.account, "getHostedPaymentPageRequest")).toHaveLength(3);

  // the return page thanks and never marks anything paid
  const back = await pageOf(link.token, "GET", "?done=1");
  expect(back.html).toContain("is being confirmed");
  expect(await invoiceRow(link.id)).toEqual({ status: "open", amount_paid_cents: 0 });
  // a changed token, a voided invoice: the same 404 words, nothing asked
  const calls = anet.requests.length;
  expect((await pageOf(`${link.token.slice(0, -1)}${link.token.endsWith("A") ? "B" : "A"}`, "POST")).status).toBe(404); // always a changed token
  ok(await admin.from("invoices").update({ status: "void" }).eq("id", link.id).select("id"), "void it");
  expect((await pageOf(link.token, "POST")).status).toBe(404);
  const voidedReturn = await pageOf(link.token, "GET", "?done=1"); // review M3: no thanks for a void invoice
  expect(voidedReturn.status).toBe(404);
  expect(voidedReturn.html).toContain("This payment link is no longer active.");
  expect(anet.requests.length).toBe(calls);
});

// Task 92-2 (C04, T41 review C5): each click asks Authorize.net with the client's keys, so one link gets at most 5 clicks a minute; the 6th
// is answered with words and a Retry-After, and Authorize.net is not asked. Another link is not slowed by it, and a minute later it works.
test("a pay link takes at most 5 clicks a minute, and the 6th never reaches Authorize.net", async () => {
  const s = await shop("Anet pay limit");
  const link = await payable(s, 5_000);
  const other = await payable(s, 6_000);
  for (let i = 0; i < 5; i += 1) expect((await pageOf(link.token, "POST")).status, `click ${i + 1}`).toBe(200);
  const sixth = await pageOf(link.token, "POST");
  expect(sixth.status).toBe(429);
  expect(sixth.headers.get("retry-after")).toBe("60");
  expect(sixth.headers.get("cache-control")).toBe("no-store");
  expect(sixth.html).toContain("<h1>Too many tries.</h1>");
  expect(sixth.html).not.toContain("<form");
  expect(apiCalls(s.account, "getHostedPaymentPageRequest")).toHaveLength(5);
  expect((await pageOf(link.token)).status).toBe(200); // the page itself still shows (a GET asks Authorize.net nothing)
  expect((await pageOf(other.token, "POST")).status).toBe(200);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
  try {
    expect((await pageOf(link.token, "POST")).status).toBe(200);
  } finally {
    vi.useRealTimers();
  }
});

// Task 92-2 fix round 1 (m1): only a token whose signature reads is counted, so posts of made-up tokens never fill (and so never flush)
// the limiter: a made-up token's 6th post is the same 404, never a 429.
test("a made-up pay token is never counted", async () => {
  const junk = `ref-${randomUUID()}.${"A".repeat(43)}`;
  for (let i = 0; i < 6; i += 1) expect((await pageOf(junk, "POST")).status, `post ${i + 1}`).toBe(404);
});

// Task SEC-2 (C592): a /pay/ link was the HMAC of the client and our reference, and the reference is guessable (`invoice:<client>:<id>`,
// a booking's round), so a leaked LINK_TOKEN_SECRET opened any hosted pay page. Now it is the HMAC of them and the reference's own random
// key, which only the database holds (as invoice links, SEC-1). A link sent before keeps working until its invoice closed 30 days ago.
const secretOnly = (clientId: number, ref: string) => {
  const body = Buffer.from(`${clientId}.${ref}`).toString("base64url");
  return `${body}.${createHmac("sha256", process.env.LINK_TOKEN_SECRET!).update(`pay.${body}`).digest("base64url")}`;
};
const paidAgo = (id: number, days: number) =>
  superuserExec(`update public.invoices set status = 'paid', amount_paid_cents = total_cents, paid_at = now() - interval '${days} days' where id = ${id}`);

test("SEC-2: a pay link is its reference's own key's; one signed with the secret alone opens nothing and is never counted", async () => {
  const s = await shop("Anet keyed link");
  const link = await payable(s, 7_500);
  const forged = secretOnly(s.c, link.providerInvoiceId);
  expect(link.token).not.toBe(forged);
  expect((await pageOf(link.token)).status).toBe(200);
  const before = anet.requests.length;
  for (let i = 0; i < 6; i += 1) {
    const page = await pageOf(forged, "POST");
    expect(page.status, `post ${i + 1}`).toBe(404);
    expect(page.html).toContain("This payment link is no longer active.");
  }
  expect((await pageOf(forged)).status).toBe(404);
  expect(anet.requests.length).toBe(before);
  // closed 30 days after it was paid, as the invoice's own link
  paidAgo(link.id, 29);
  expect((await pageOf(link.token)).html).toContain("This is paid. Thank you.");
  paidAgo(link.id, 31);
  expect((await pageOf(link.token)).html).toContain("This payment link is no longer active.");
});

test("SEC-2: a pay link sent before SEC-2 keeps working, and is made again the same, until its invoice closed 30 days ago", async () => {
  const s = await shop("Anet old link");
  const key = `invoice:${s.c}:${randomUUID()}`;
  const ref = anetRef(s.c, key);
  const old = secretOnly(s.c, ref);
  // the old code's invoice: its reference and the link signed with the secret alone, and no key
  const id = ok(
    await admin
      .from("invoices")
      .insert({ client_id: s.c, provider: "authorize_net", provider_invoice_id: ref, kind: "invoice", status: "open", total_cents: 4_000, subtotal_cents: 4_000, description: "Furnace repair", hosted_url: `${APP}/pay/${old}`, sent_at: new Date().toISOString() })
      .select("id")
      .single(),
    "keep the old invoice",
  ).id;
  const shown = await pageOf(old);
  expect(shown.status).toBe(200);
  expect(shown.html).toContain("Amount due: <strong>$40.00</strong>");
  expect((await pageOf(old, "POST")).status).toBe(200);
  // made again (a retry of the same key), it is the link already sent, never a new one the customer does not have
  const again = await authorizeNetProvider.createLink(s.ctx, { amountCents: 4_000, description: "Furnace repair", contact: { email: null, name: null } }, key);
  expect(again).toEqual({ providerInvoiceId: ref, url: `${APP}/pay/${old}` });
  paidAgo(id, 29);
  expect((await pageOf(old)).html).toContain("This is paid. Thank you.");
  paidAgo(id, 31);
  const closed = await pageOf(old);
  expect(closed.status).toBe(404);
  expect(closed.html).toContain("This payment link is no longer active.");
  expect((await pageOf(old, "POST")).status).toBe(404);
});

// C597 (SEC-2 review m3): every well-shaped token costs a database read before its key checks it, so an address gets at most 60 pages
// and clicks a minute, whatever the tokens; past that the same "Too many tries" page, and the database is not asked
test("C597: one address gets at most 60 pay pages a minute, made-up tokens and real links alike", async () => {
  const s = await shop("Anet address limit");
  const link = await payable(s, 2_000);
  const junk = `ref-${randomUUID()}.${"B".repeat(43)}`;
  for (let i = 0; i < 59; i += 1) expect((await pageOf(junk, "GET", "", "203.0.113.77")).status, `visit ${i + 1}`).toBe(404);
  expect((await pageOf(link.token, "GET", "", "203.0.113.77")).status).toBe(200);
  for (const method of ["GET", "POST"] as const) {
    const page = await pageOf(link.token, method, "", "203.0.113.77");
    expect(page.status, method).toBe(429);
    expect(page.headers.get("retry-after")).toBe("60");
    expect(page.html).toContain("<h1>Too many tries.</h1>");
  }
  expect((await pageOf(link.token, "GET", "", "203.0.113.78")).status).toBe(200); // another address
});

// C597 (SEC-2 review m2): Make a new link also turns off an Authorize.net invoice's /pay/ link: a new key for its reference, and the
// invoice's Pay button (hosted_url) carries the new link. A link sent before SEC-2 (the secret alone) stops the same way.
test("C597: Make a new link re-keys the /pay/ link, the old one and one made before SEC-2 alike", async () => {
  const s = await shop("Anet renew");
  const anaId = await contact(s.c);
  const made = await authorizeNetProvider.createLink(s.ctx, { amountCents: 3_000, description: "Furnace repair", contact: { email: null, name: null } }, `invoice:${s.c}:${randomUUID()}`);
  const legacyRef = anetRef(s.c, `invoice:${s.c}:${randomUUID()}`);
  const sentInvoice = async (ref: string, url: string) =>
    ok(
      await admin
        .from("invoices")
        .insert({ client_id: s.c, contact_id: anaId, provider: "authorize_net", provider_invoice_id: ref, kind: "invoice", status: "open", total_cents: 3_000, subtotal_cents: 3_000, description: "Furnace repair", hosted_url: url, sent_at: new Date().toISOString() })
        .select("id")
        .single(),
      "keep the invoice",
    ).id;
  const keyed = await sentInvoice(made.providerInvoiceId, made.url);
  const legacy = await sentInvoice(legacyRef, `${APP}/pay/${secretOnly(s.c, legacyRef)}`);
  session.client = owner.client;
  for (const id of [keyed, legacy]) {
    const before = ok(await admin.from("invoices").select("hosted_url").eq("id", id).single(), "read the invoice").hosted_url!;
    expect((await pageOf(before.slice(`${APP}/pay/`.length))).status).toBe(200);
    expect(await renewLink({ invoice_id: id })).toMatchObject({ ok: true });
    const after = ok(await admin.from("invoices").select("hosted_url").eq("id", id).single(), "read the invoice").hosted_url!;
    expect(after).not.toBe(before);
    expect(after.startsWith(`${APP}/pay/`)).toBe(true);
    const old = await pageOf(before.slice(`${APP}/pay/`.length));
    expect(old.status).toBe(404);
    expect(old.html).toContain("This payment link is no longer active.");
    expect((await pageOf(after.slice(`${APP}/pay/`.length))).html).toContain("Amount due: <strong>$30.00</strong>");
  }
});

// C597 fix round 1 (correctness M1): an invoice paid in parts has a /pay/ link per part; Make a new link re-keys each sent part's link too
test("C597 fix 1: Make a new link re-keys every part of an invoice paid in two parts", async () => {
  const s = await shop("Anet renew parts");
  const ana = await contact(s.c, `ana.${randomUUID().slice(0, 6)}@example.test`);
  session.client = owner.client;
  const saved = await saveInvoiceDraft({
    client_id: s.c,
    contact_id: ana,
    lines: [{ description: "Furnace replacement", quantity: "1", price: "2,000", taxable: false }],
    discount_kind: "none",
    discount_value: "",
    coupon_code: "",
    tax_labels: [],
    tax_inclusive: false,
    due_on: "",
    title: "Invoice",
    plan: { kind: "split", deposit: "", count: "2", first_due: today(), every_days: "30" },
  });
  if (!saved.ok) throw new Error(saved.error);
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  const partsOf = async () =>
    ok(await admin.from("invoices").select("id, hosted_url").eq("installment_of", saved.data.id).order("installment_seq"), "read the parts").map((p) => p.hosted_url!);
  const before = await partsOf();
  expect(before).toHaveLength(2);
  for (const url of before) expect((await pageOf(url.slice(`${APP}/pay/`.length))).status, url).toBe(200);
  expect(await renewLink({ invoice_id: saved.data.id })).toMatchObject({ ok: true });
  const after = await partsOf();
  for (const [i, url] of after.entries()) {
    expect(url, `part ${i + 1}`).not.toBe(before[i]);
    expect((await pageOf(before[i]!.slice(`${APP}/pay/`.length))).html, `part ${i + 1}'s old link`).toContain("This payment link is no longer active.");
    expect((await pageOf(url.slice(`${APP}/pay/`.length))).html, `part ${i + 1}'s new link`).toContain("Amount due: <strong>$1,000.00</strong>");
  }
});

test("a signed payment is re-fetched, recorded once on our own reference, and pays the invoice and wins the deal", async () => {
  const s = await shop("Anet paid");
  const ana = await contact(s.c);
  const deal = await plainDeal(s.c, ana);
  const link = await payable(s, 40_000, undefined, ana, deal);
  const tx = anet.pay(s.account, link.providerInvoiceId, 40_000);
  const note = anet.notify(s.account, `${P}authcapture.created`, tx.transId);
  // a wrong signature is refused; an unknown address gets the one answer (Task 92: 200) and nothing is written
  expect((await deliver(s.hookKey, { ...note, headers: { ...note.headers, "x-anet-signature": `sha512=${"0".repeat(128)}` } })).status).toBe(401);
  expect((await deliver("999999999", note)).status).toBe(200);
  expect((await deliver(String(s.connectionId), note)).status).toBe(200); // Task 92 (C06): the old numbered address reaches nothing
  expect(await paymentsOf(s.c)).toEqual([]);

  expect((await deliver(s.hookKey, note)).status).toBe(200);
  expect(await paymentsOf(s.c)).toEqual([{ provider_payment_id: tx.transId, amount_cents: 40_000, refunded_cents: 0, status: "succeeded", failure_code: null }]);
  expect(await invoiceRow(link.id)).toEqual({ status: "paid", amount_paid_cents: 40_000 });
  expect(fx.automationEventRows({ id: s.c }).map((e) => e.kind)).toEqual(expect.arrayContaining(["payment.received", "invoice.paid"]));
  // review M4: the deal is won, with the stage change and the payment on its timeline
  expect(ok(await admin.from("opportunities").select("status, value_cents, pipeline_stages(kind)").eq("id", deal).single(), "read the deal")).toMatchObject({ status: "won", value_cents: 40_000, pipeline_stages: { kind: "won" } });
  const lines = ok(await admin.from("activities").select("type, body").eq("opportunity_id", deal).order("id"), "read the timeline");
  expect(lines.map((line) => line.type)).toEqual(["stage_change", "system"]);
  expect(lines[1]!.body).toMatchObject({ text: "Payment received: $400.00 (Authorize.net)" });
  // the same notification again: applied once, no second re-fetch
  const fetched = apiCalls(s.account, "getTransactionDetailsRequest").length;
  expect((await deliver(s.hookKey, note)).status).toBe(200);
  expect(apiCalls(s.account, "getTransactionDetailsRequest").length).toBe(fetched);
  // the paid page says so
  expect((await pageOf(link.token)).html).toContain("This is paid.");

  // the client's other sales (another reference) and events we do not act on: 200, nothing written
  const other = anet.pay(s.account, "TOTHERSALE0000000000", 9_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, other.transId))).status).toBe(200);
  expect((await deliver(s.hookKey, anet.notify(s.account, "net.authorize.customer.created", "123"))).status).toBe(200);
  expect(await paymentsOf(s.c)).toHaveLength(1);
  // a re-fetch that fails answers 500, so Authorize.net sends it again, and it is recorded then
  const later = await payable(s, 5_000);
  const retried = anet.pay(s.account, later.providerInvoiceId, 5_000);
  const retriedNote = anet.notify(s.account, `${P}authcapture.created`, retried.transId);
  anet.failNext.push({ status: 503 });
  expect((await deliver(s.hookKey, retriedNote)).status).toBe(500);
  expect((await deliver(s.hookKey, retriedNote)).status).toBe(200);
  expect(await invoiceRow(later.id)).toEqual({ status: "paid", amount_paid_cents: 5_000 });
});

// Review M5, M6 (Ruling EN193): a signature header of the wrong shape is refused before the key is read from Vault; a correctly signed body
// that cannot be read is answered 200 (a non-200 burns Authorize.net's retries), with a code in the log.
test("a missing or misshapen signature is refused before any Vault read; a signed body we cannot read is answered 200", async () => {
  const c = await client("Anet no keys");
  superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
  // a connection whose keys are not in Vault: a 401 for a misshapen header proves nothing was read; the right shape reads them and,
  // finding none, gets the one answer of an unknown address (Task 92, C05: 200 with nothing written, never a 500 counted under "app")
  const keyless = randomBytes(24).toString("base64url");
  ok(await admin.from("connections").insert({ client_id: c, provider: "authorize_net", status: "connected", account_ref: "gone", vault_secret_name: `conn_authorize_net_${c}`, hook_key: keyless }).select("id"), "add the connection");
  const raw = JSON.stringify({ notificationId: randomUUID(), eventType: `${P}authcapture.created`, payload: { id: "1" } });
  const post = (headers: Record<string, string>, key = keyless) => deliver(key, { raw, headers: { "content-type": "application/json", ...headers } });
  const shaped = { "x-anet-signature": `sha512=${"0".repeat(128)}` };
  expect((await post({})).status).toBe(401);
  expect((await post({ "x-anet-signature": "sha512=abc" })).status).toBe(401);
  expect((await post({ "x-anet-signature": "0".repeat(128) })).status).toBe(401);
  expect((await post(shaped)).status).toBe(200); // the right shape: only then is the key read
  expect(await webhookFailures("authorize_net", "app")).toBe(0);
  expect(await webhookFailures("authorize_net", String(c))).toBe(0);

  const s = await shop("Anet unreadable");
  const signed = (body: string) => ({ raw: body, headers: { "content-type": "application/json", "x-anet-signature": `sha512=${createHmac("sha512", s.account.signatureKey).update(body).digest("hex")}` } });
  expect((await deliver(s.hookKey, signed("not json at all"))).status).toBe(200);
  expect((await deliver(s.hookKey, signed(JSON.stringify({ notificationId: "not an id!", eventType: `${P}authcapture.created` })))).status).toBe(200);
  expect(JSON.stringify(logged)).toContain("ANET_EVENT_UNREADABLE");
  expect(await paymentsOf(s.c)).toEqual([]);
});

// Task 41 carry 10, review C8 (Ruling EN194): the webhook reports to the health check (Task 89). A refusal counts for the client only after
// the connection is found and its own Signature Key check failed; unsigned or misshapen posts and unknown connections never count; a
// well-signed delivery clears the streak; a delivery that fails inside the app counts under "app" and the next 2xx clears that.
test("health: only a failed check with the client's own Signature Key counts as refused, and a good delivery clears it", async () => {
  const s = await shop("Anet health");
  const account = String(s.c);
  superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
  const note = anet.notify(s.account, "net.authorize.customer.created", "123");
  const forged = { ...note, headers: { ...note.headers, "x-anet-signature": `sha512=${"0".repeat(128)}` } };
  // never counted: no signature, a misshapen one, an unknown connection
  expect((await deliver(s.hookKey, { ...note, headers: { "content-type": "application/json" } })).status).toBe(401);
  expect((await deliver(s.hookKey, { ...note, headers: { ...note.headers, "x-anet-signature": "sha512=abc" } })).status).toBe(401);
  expect((await deliver("A".repeat(32), forged)).status).toBe(200);
  expect((await deliver(String(s.connectionId), forged)).status).toBe(200); // Task 92 (C06): the number alone reaches nothing
  expect(await webhookFailures("authorize_net", account)).toBe(0);
  // a well-shaped signature that fails the client's own key: counted for that client
  for (let i = 0; i < 3; i++) expect((await deliver(s.hookKey, forged)).status).toBe(401);
  expect(await webhookFailures("authorize_net", account, 3)).toBe(3);
  // a correctly signed delivery clears it
  expect((await deliver(s.hookKey, note)).status).toBe(200);
  expect(await webhookFailures("authorize_net", account, 0)).toBe(0);

  // inside the app: a re-fetch that fails answers 500 and counts under "app"; the redelivery's 200 clears it
  const later = await payable(s, 5_000);
  const retried = anet.pay(s.account, later.providerInvoiceId, 5_000);
  const retriedNote = anet.notify(s.account, `${P}authcapture.created`, retried.transId);
  anet.failNext.push({ status: 503 });
  expect((await deliver(s.hookKey, retriedNote)).status).toBe(500);
  expect(await webhookFailures("authorize_net", "app", 1)).toBe(1);
  expect(await webhookFailures("authorize_net", account)).toBe(0); // the client's signature was good
  expect((await deliver(s.hookKey, retriedNote)).status).toBe(200);
  expect(await webhookFailures("authorize_net", "app", 0)).toBe(0);

  // Task 92 (C07, R2-1): an anonymous 200 (a client in Deleted answers before any signature) never clears the "app" streak
  const third = await payable(s, 1_000);
  const thirdNote = anet.notify(s.account, `${P}authcapture.created`, anet.pay(s.account, third.providerInvoiceId, 1_000).transId);
  anet.failNext.push({ status: 503 });
  expect((await deliver(s.hookKey, thirdNote)).status).toBe(500);
  expect(await webhookFailures("authorize_net", "app", 1)).toBe(1);
  const gone = await shop("Anet health deleted");
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.c).select("id"), "move the client to Deleted");
  expect((await deliver(gone.hookKey, { raw: "{}", headers: { "content-type": "application/json" } })).status).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await webhookFailures("authorize_net", "app")).toBe(1);
  expect((await deliver(s.hookKey, thirdNote)).status).toBe(200); // the client's own signed delivery clears it
  expect(await webhookFailures("authorize_net", "app", 0)).toBe(0);
  superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
});

// Task 92 (no oracle; C05): every address that reaches no live connection gets one answer, whatever the post holds: 200 (what a client in
// Deleted must get, EN100), no body, nothing read, written or counted, and the "app" streak neither raised nor cleared. That is a key of
// the wrong shape (an old numbered address too), an unknown key, a connect still in progress (pending), a connection with no keys, and a
// client in Deleted.
test("one answer for an unknown, pending, keyless or deleted connection's address", async () => {
  superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
  superuserExec("insert into private.webhook_health (provider, account, failures_in_row) values ('authorize_net', 'app', 1)");
  const live = await shop("Anet one answer");
  const pending = await client("Anet one answer pending");
  const pendingKey = randomBytes(24).toString("base64url");
  // review m5 (M2): with its Login ID and secret name, so only the route's own pending check gives the one answer (else 401 unsigned)
  ok(
    await admin
      .from("connections")
      .insert({ client_id: pending, provider: "authorize_net", status: "pending", account_ref: "pending-login", vault_secret_name: `conn_authorize_net_${pending}`, hook_key: pendingKey })
      .select("id"),
    "add the pending connection",
  );
  const keyless = await client("Anet one answer keyless");
  const keylessKey = randomBytes(24).toString("base64url");
  ok(await admin.from("connections").insert({ client_id: keyless, provider: "authorize_net", status: "connected", account_ref: "gone", hook_key: keylessKey }).select("id"), "add the keyless connection");
  const gone = await shop("Anet one answer deleted");
  const inv = await payable(gone, 2_000);
  const signed = anet.notify(gone.account, `${P}authcapture.created`, anet.pay(gone.account, inv.providerInvoiceId, 2_000).transId);
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.c).select("id"), "move the client to Deleted");
  const forged = { ...signed, headers: { ...signed.headers, "x-anet-signature": `sha512=${"0".repeat(128)}` } };
  const unsigned = { ...signed, headers: { "content-type": "application/json" } };
  const asked = anet.requests.length;
  for (const key of ["abc", String(live.connectionId), randomBytes(24).toString("base64url"), pendingKey, keylessKey, gone.hookKey]) {
    for (const note of [signed, forged, unsigned]) {
      const answer = await deliver(key, note);
      expect([answer.status, await answer.text(), answer.headers.get("cache-control")], key).toEqual([200, "", "no-store"]);
    }
  }
  expect(anet.requests.length).toBe(asked); // nothing re-fetched
  expect(await paymentsOf(gone.c)).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await webhookFailures("authorize_net", "app")).toBe(1);
  for (const c of [pending, keyless, gone.c]) expect(await webhookFailures("authorize_net", String(c))).toBe(0);
  superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
});

// Task 92 (C06): a connection made before Task 92 has no key, and its webhook is at the numbered address. Connecting again gives it a key,
// makes the webhook at the new address and removes the numbered one; Disconnect of such a connection removes the numbered one.
test("connecting again moves a connection made before Task 92 from its numbered address to a random key", async () => {
  const s = await shop("Anet numbered");
  ok(await admin.from("connections").update({ hook_key: null }).eq("id", s.connectionId).select("id"), "drop the key");
  s.account.webhooks[0]!.url = `${APP}/api/hooks/authorizenet/${s.connectionId}`;
  expect(await connect(s.c, s.account)).toEqual({ ok: true, data: { webhook: null, madeDefault: false } });
  const key = (await connectionOf(s.c))!.hook_key!;
  expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(s.account.webhooks.map((w) => w.url)).toEqual([`${APP}/api/hooks/authorizenet/${key}`]);

  const old = await shop("Anet numbered disconnect");
  ok(await admin.from("connections").update({ hook_key: null }).eq("id", old.connectionId).select("id"), "drop the key");
  old.account.webhooks[0]!.url = `${APP}/api/hooks/authorizenet/${old.connectionId}`;
  session.client = owner.client;
  expect(await disconnectProvider({ client_id: old.c, provider: "authorize_net" })).toEqual({ ok: true, data: { message: authorizeNetCard.afterDisconnect } });
  expect(old.account.webhooks).toEqual([]);
});

// Task 92 (C81, Task 48 review M4): a failure every retry repeats (SQLSTATE class 22 or 23) answers 200, so Authorize.net does not burn
// its retries and switch the webhook off; it is logged by its code and counts under "app". Contention still answers 500.
test("a delivery that fails the same way on every retry answers 200 with a logged code, and still counts as failed inside", async () => {
  const s = await shop("Anet settled failure");
  superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
  clearWebhookFailures();
  const fn = `test_anet_fail_${s.c}`;
  trackTestTrigger(fn, "payments");
  // one statement per call (superuserExec); the trigger fails this client's payment writes with `state`
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before insert on public.payments for each row when (new.client_id = ${s.c}) execute function public.${fn}()`);
  try {
    const inv = await payable(s, 4_000);
    const note = anet.notify(s.account, `${P}authcapture.created`, anet.pay(s.account, inv.providerInvoiceId, 4_000).transId);
    expect((await deliver(s.hookKey, note)).status).toBe(500); // contention: Authorize.net tries again
    expect(await webhookFailures("authorize_net", "app", 1)).toBe(1);
    fail("23514");
    expect((await deliver(s.hookKey, note)).status).toBe(200);
    expect(await webhookFailures("authorize_net", "app", 2)).toBe(2);
    expect(JSON.stringify(logged)).toContain("DB_23514");
    expect(await paymentsOf(s.c)).toEqual([]);
    // fix round 2 (EN240): one lasting Health problem naming the client and the notification
    const problems = await webhookFailureProblems(1);
    expect(problems[0]!.words).toMatch(/^A payment notification from Authorize\.net for Anet settled failure .{6} could not be recorded \(code 23514\)\.$/);
    expect(problems[0]!.todo).toContain(`(notification ${(JSON.parse(note.raw) as { notificationId: string }).notificationId})`);
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.payments`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec("delete from private.webhook_health where provider = 'authorize_net'");
  }
});

// Review C1, C2 (Ruling EN193): money that lands where nobody expects it gives the owners and admins one alert each and one task.
test("a payment above the amount due, or on a void invoice, gives the owners one alert and one task per invoice", async () => {
  const s = await shop("Anet odd payments");
  const ana = await contact(s.c);
  const over = await payable(s, 10_000, undefined, ana);
  const first = anet.pay(s.account, over.providerInvoiceId, 10_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, first.transId))).status).toBe(200);
  expect(await tasksOf(s.c)).toEqual([]); // paid exactly: nothing to say
  const second = anet.pay(s.account, over.providerInvoiceId, 10_000); // paid again from another tab
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, second.transId))).status).toBe(200);
  const third = anet.pay(s.account, over.providerInvoiceId, 10_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, third.transId))).status).toBe(200);
  expect(await invoiceRow(over.id)).toEqual({ status: "paid", amount_paid_cents: 30_000 });
  expect(await tasksOf(s.c)).toEqual([{ title: `Payment above the amount due on ${over.number}`, contact_id: ana }]);
  const ownerAlerts = (await alertsOf(s.c)).filter((a) => a.user_id === owner.id);
  expect(ownerAlerts).toEqual([{ user_id: owner.id, text: `Payment above the amount due on ${over.number}`, link: `/clients/${s.c}/contacts/${ana}` }]);

  const voided = await payable(s, 8_000, undefined, ana);
  ok(await admin.from("invoices").update({ status: "void" }).eq("id", voided.id).select("id"), "void it");
  const late = anet.pay(s.account, voided.providerInvoiceId, 8_000); // a hosted page opened before the void
  const note = anet.notify(s.account, `${P}authcapture.created`, late.transId);
  expect((await deliver(s.hookKey, note)).status).toBe(200);
  expect((await paymentsOf(s.c)).find((p) => p.provider_payment_id === late.transId)).toMatchObject({ status: "succeeded", amount_cents: 8_000 });
  expect(await invoiceRow(voided.id)).toMatchObject({ status: "void" });
  expect((await tasksOf(s.c)).map((t) => t.title)).toEqual([`Payment above the amount due on ${over.number}`, `Payment received on void invoice ${voided.number}`]);
  expect((await alertsOf(s.c)).filter((a) => a.user_id === owner.id).map((a) => a.text)).toEqual([`Payment above the amount due on ${over.number}`, `Payment received on void invoice ${voided.number}`]);
  expect(JSON.stringify(await alertsOf(s.c))).not.toMatch(/\$/); // no amount in any alert (EN10)
});

test("a held payment waits for review: its approval pays it; a declined review or card leaves the invoice open", async () => {
  const s = await shop("Anet held");
  const link = await payable(s, 20_000);
  const tx = anet.pay(s.account, link.providerInvoiceId, 20_000, { responseCode: 4, transactionStatus: "FDSPendingReview" });
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, tx.transId))).status).toBe(200);
  expect(await paymentsOf(s.c)).toEqual([]);
  expect(await invoiceRow(link.id)).toEqual({ status: "open", amount_paid_cents: 0 });
  tx.transactionStatus = "capturedPendingSettlement";
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}fraud.approved`, tx.transId))).status).toBe(200);
  expect(await invoiceRow(link.id)).toEqual({ status: "paid", amount_paid_cents: 20_000 });

  const second = await payable(s, 7_000);
  const declinedReview = anet.pay(s.account, second.providerInvoiceId, 7_000, { responseCode: 4, transactionStatus: "declined" });
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}fraud.declined`, declinedReview.transId))).status).toBe(200);
  const card = anet.pay(s.account, second.providerInvoiceId, 7_000, { responseCode: 2, transactionStatus: "declined" });
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, card.transId))).status).toBe(200);
  expect((await paymentsOf(s.c)).filter((p) => p.status === "failed")).toEqual([
    { provider_payment_id: declinedReview.transId, amount_cents: 7_000, refunded_cents: 0, status: "failed", failure_code: "ANET_DECLINED" },
    { provider_payment_id: card.transId, amount_cents: 7_000, refunded_cents: 0, status: "failed", failure_code: "ANET_DECLINED" },
  ]);
  expect(await invoiceRow(second.id)).toEqual({ status: "open", amount_paid_cents: 0 });
});

test("a refund is a void before settlement (whole amount only) and a refund after it, each sent once, and the webhook counts it once", async () => {
  const s = await shop("Anet refunds");
  // before settlement: a void of the whole amount; a part of it is refused and nothing is sent
  const a = await payable(s, 30_000);
  const txA = anet.pay(s.account, a.providerInvoiceId, 30_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, txA.transId))).status).toBe(200);
  await expect(authorizeNetProvider.refund!(s.ctx, txA.transId, 10_000, "run:1:n_refund:1")).rejects.toMatchObject({ code: "ANET_PARTIAL_BEFORE_SETTLEMENT", status: 400 });
  expect(apiCalls(s.account, "createTransactionRequest")).toHaveLength(0);
  await authorizeNetProvider.refund!(s.ctx, txA.transId, 30_000, "run:1:n_refund:2");
  await authorizeNetProvider.refund!(s.ctx, txA.transId, 30_000, "run:1:n_refund:2"); // a retry of the same step: done already
  expect(apiCalls(s.account, "createTransactionRequest").map((r) => (r.body as { createTransactionRequest: { transactionRequest: unknown } }).createTransactionRequest.transactionRequest)).toEqual([
    { transactionType: "voidTransaction", refTransId: txA.transId },
  ]);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}void.created`, txA.transId))).status).toBe(200);
  expect((await paymentsOf(s.c))[0]).toMatchObject({ refunded_cents: 30_000, status: "refunded" });

  // after settlement: a refund with the last four digits and XXXX, partial allowed
  const b = await payable(s, 50_000);
  const txB = anet.pay(s.account, b.providerInvoiceId, 50_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, txB.transId))).status).toBe(200);
  txB.transactionStatus = "settledSuccessfully";
  await authorizeNetProvider.refund!(s.ctx, txB.transId, 20_000, "run:2:n_refund:1");
  const sent = apiCalls(s.account, "createTransactionRequest").at(-1)!.body as { createTransactionRequest: Record<string, unknown> };
  expect(Object.keys(sent.createTransactionRequest)).toEqual(["merchantAuthentication", "refId", "transactionRequest"]);
  expect(sent.createTransactionRequest.transactionRequest).toEqual({ transactionType: "refundTransaction", amount: "200.00", payment: { creditCard: { cardNumber: "1111", expirationDate: "XXXX" } }, refTransId: txB.transId });
  const refundTx = [...s.account.transactions.values()].find((t) => t.refTransId === txB.transId)!;
  const refundNote = anet.notify(s.account, `${P}refund.created`, refundTx.transId);
  expect((await deliver(s.hookKey, refundNote)).status).toBe(200);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}refund.created`, refundTx.transId))).status).toBe(200); // another notification of the same refund
  expect((await paymentsOf(s.c)).find((p) => p.provider_payment_id === txB.transId)).toMatchObject({ refunded_cents: 20_000, status: "partially_refunded" });
  expect(fx.automationEventRows({ id: s.c }).filter((e) => e.kind === "payment.refunded").length).toBeGreaterThanOrEqual(2);

  // a lost answer: unknown, and never sent again by itself
  anet.failNext.push("pass", "lose"); // the read before it goes through; the refund is made and its answer lost
  const sends = apiCalls(s.account, "createTransactionRequest").length;
  await expect(authorizeNetProvider.refund!(s.ctx, txB.transId, 10_000, "run:3:n_refund:1")).rejects.toMatchObject({ code: "ANET_OUTCOME_UNKNOWN" });
  await expect(authorizeNetProvider.refund!(s.ctx, txB.transId, 10_000, "run:3:n_refund:1")).rejects.toMatchObject({ code: "ANET_OUTCOME_UNKNOWN" });
  expect(apiCalls(s.account, "createTransactionRequest").length).toBe(sends + 1);
});

// Task 92-4 (C03, T41 review C3): notifications sent while the keys were refused, or while Authorize.net had the webhook off, are lost
// after its retries. Connecting asks for the daily check at once, and the check applies what the webhook missed, the webhook's way.
test("the daily check applies what the webhook missed (a payment, a void, a refund) once, and connecting runs it at once", async () => {
  const s = await shop("Anet missed");
  const asked = ok(await admin.from("connections").select("next_poll_at, poll_cursor").eq("id", s.connectionId).single(), "read the connection");
  expect(Date.parse(asked.next_poll_at!)).toBeLessThanOrEqual(Date.now()); // due now, reading 30 days back
  expect(asked.poll_cursor).toBeNull();
  // 1. paid on the hosted page, never notified
  const missed = await payable(s, 10_000);
  const txMissed = anet.pay(s.account, missed.providerInvoiceId, 10_000);
  // 2. paid and notified, then voided in Authorize.net, never notified
  const voided = await payable(s, 20_000);
  const txVoided = anet.pay(s.account, voided.providerInvoiceId, 20_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, txVoided.transId))).status).toBe(200);
  txVoided.transactionStatus = "voided";
  // 3. paid and notified, settled, then $50.00 refunded in Authorize.net, never notified (refunds carry no invoice number)
  const refunded = await payable(s, 30_000);
  const txRefunded = anet.pay(s.account, refunded.providerInvoiceId, 30_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, txRefunded.transId))).status).toBe(200);
  anet.settle(s.account, new Date(Date.now() - 3_600_000)); // the missed and the refunded payment settle; the void stays void
  const txRefund = anet.pay(s.account, "", 5_000, { invoiceNumber: undefined, refTransId: txRefunded.transId, transactionType: "refundTransaction", transactionStatus: "refundPendingSettlement" });
  // 4. not ours: another tool's sale, a reference like ours with no invoice here, and a declined card on our invoice
  anet.pay(s.account, "GHL-0001", 9_900);
  anet.pay(s.account, anetRef(s.c, "nobody"), 9_900);
  anet.pay(s.account, missed.providerInvoiceId, 10_000, { responseCode: 2, transactionStatus: "declined" });

  const checked = await dailyCheck(s.c);
  expect(checked).toMatchObject({ status: "connected", last_error_code: null });
  expect(Date.parse(checked.poll_cursor!)).toBeGreaterThan(Date.now() - 120_000); // the next check reads from about now
  expect(Date.parse(checked.next_poll_at!)).toBeGreaterThan(Date.now() + 23 * 3_600_000); // once a day
  const after = [
    { provider_payment_id: txVoided.transId, amount_cents: 20_000, refunded_cents: 20_000, status: "refunded", failure_code: null },
    { provider_payment_id: txRefunded.transId, amount_cents: 30_000, refunded_cents: 5_000, status: "partially_refunded", failure_code: null },
    { provider_payment_id: txMissed.transId, amount_cents: 10_000, refunded_cents: 0, status: "succeeded", failure_code: null },
  ];
  expect(await paymentsOf(s.c)).toEqual(after);
  expect(await invoiceRow(missed.id)).toEqual({ status: "paid", amount_paid_cents: 10_000 });
  expect(await invoiceRow(voided.id)).toMatchObject({ amount_paid_cents: 0 });
  expect(apiCalls(s.account, "getSettledBatchListRequest")).toHaveLength(1);

  // nothing twice: a second check changes nothing; it asks again only for the one transaction that looks like ours and is not
  const details = apiCalls(s.account, "getTransactionDetailsRequest").length;
  await dailyCheck(s.c);
  expect(await paymentsOf(s.c)).toEqual(after);
  expect(apiCalls(s.account, "getTransactionDetailsRequest").length).toBe(details + 1);
  // and a late notification of the same refund counts nothing more
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}refund.created`, txRefund.transId))).status).toBe(200);
  expect((await paymentsOf(s.c))[1]).toMatchObject({ refunded_cents: 5_000 });
});

test("a missed payment the check cannot record is tried again, or, when every try fails the same way, kept for Health while the check goes on", async () => {
  const s = await shop("Anet check failure");
  clearWebhookFailures();
  const fn = `test_anet_check_${s.c}`;
  trackTestTrigger(fn, "payments");
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before insert on public.payments for each row when (new.client_id = ${s.c}) execute function public.${fn}()`);
  try {
    const inv = await payable(s, 4_000);
    const tx = anet.pay(s.account, inv.providerInvoiceId, 4_000);
    // contention: the check fails and the next one reads the same days again (no cursor yet)
    expect(await dailyCheck(s.c)).toMatchObject({ status: "connected", last_error_code: "DB_40001", poll_cursor: null });
    expect(await webhookFailureProblems()).toEqual([]);
    // the same failure on every try: one lasting Health problem naming the client and the transaction (EN240); the check completes
    fail("23514");
    const done = await dailyCheck(s.c);
    expect(done).toMatchObject({ status: "connected", last_error_code: null });
    expect(done.poll_cursor).not.toBeNull();
    expect(await paymentsOf(s.c)).toEqual([]);
    const problems = await webhookFailureProblems(1);
    expect(problems[0]!.words).toMatch(/^A payment notification from Authorize\.net for Anet check failure .{6} could not be recorded \(code 23514\)\.$/);
    expect(problems[0]!.todo).toContain(`(notification transaction:${tx.transId})`);
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.payments`);
    superuserExec(`drop function if exists public.${fn}()`);
  }
});

test("the daily check switches our webhook back on; one it cannot put right says Webhook inactive, and payments still come in", async () => {
  const s = await shop("Anet webhook off");
  const url = `${APP}/api/hooks/authorizenet/${s.hookKey}`;
  s.account.webhooks[0]!.status = "inactive"; // Authorize.net switched it off after failed deliveries
  const first = await dailyCheck(s.c);
  expect(first).toMatchObject({ status: "connected", last_error_code: null });
  expect(s.account.webhooks.map((w) => [w.url, w.status])).toEqual([[url, "active"]]);
  expect(JSON.stringify(logged)).toContain(`"what":"switched_on","clientId":${s.c}`); // fix round 1 (m2): a change is logged
  // gone, and Authorize.net does not answer about webhooks; a payment comes in meanwhile
  s.account.webhooks.length = 0;
  const inv = await payable(s, 6_000);
  anet.pay(s.account, inv.providerInvoiceId, 6_000);
  anet.failRest.push({ status: 500 });
  const off = await dailyCheck(s.c);
  expect(off).toMatchObject({ status: "connected", last_error_code: "ANET_WEBHOOK_INACTIVE" }); // the card says it; payment links still work
  expect(await invoiceRow(inv.id)).toEqual({ status: "paid", amount_paid_cents: 6_000 }); // the check recorded it all the same
  expect(Date.parse(off.poll_cursor!)).toBeGreaterThan(Date.parse(first.poll_cursor!)); // fix round 1 (m4): a complete check keeps its cursor
  await expect(authorizeNetProvider.createLink(s.ctx, { amountCents: 1_000, description: "Tune-up", contact: { email: null, name: null } }, "run:9:n_link:1")).resolves.toMatchObject({ providerInvoiceId: expect.any(String) });
  // the next check makes it again, and the card is back to Connected
  expect(await dailyCheck(s.c)).toMatchObject({ status: "connected", last_error_code: null });
  expect(s.account.webhooks.map((w) => [w.url, w.status])).toEqual([[url, "active"]]);
  expect(JSON.stringify(logged)).toContain(`"what":"made","clientId":${s.c}`);
  // fix round 1 (m4): a check whose reading fails still puts the webhook right
  s.account.webhooks[0]!.status = "inactive";
  anet.failNext.push({ status: 503 }); // the settled batch list
  await expect(runCheck(s.c)).rejects.toMatchObject({ code: "ANET_HTTP_503" });
  expect(s.account.webhooks.map((w) => w.status)).toEqual(["active"]);
});

// Fix round 1 (I1): a payment held for review that the merchant voids at review was recorded as failed; a void must never turn it into a
// refunded payment that was "received", by the webhook or by the daily check.
test("the webhook's void of a held payment that failed at review changes nothing", async () => {
  const s = await shop("Anet void held hook");
  const link = await payable(s, 4_000);
  const tx = anet.pay(s.account, link.providerInvoiceId, 4_000, { responseCode: 4, transactionStatus: "FDSPendingReview" });
  tx.transactionStatus = "voided"; // voided at review
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}fraud.declined`, tx.transId))).status).toBe(200);
  const failed = [{ provider_payment_id: tx.transId, amount_cents: 4_000, refunded_cents: 0, status: "failed", failure_code: "ANET_DECLINED" }];
  expect(await paymentsOf(s.c)).toEqual(failed);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}void.created`, tx.transId))).status).toBe(200);
  expect(await paymentsOf(s.c)).toEqual(failed);
  expect(await invoiceRow(link.id)).toEqual({ status: "open", amount_paid_cents: 0 });
  expect(fx.automationEventRows({ id: s.c }).map((e) => e.kind)).not.toContain("payment.received");
  expect(fx.automationEventRows({ id: s.c }).map((e) => e.kind)).not.toContain("payment.refunded");
});

test("the daily check's void of a held payment that failed at review changes nothing", async () => {
  const s = await shop("Anet void held check");
  const link = await payable(s, 4_000);
  const tx = anet.pay(s.account, link.providerInvoiceId, 4_000, { responseCode: 4, transactionStatus: "FDSPendingReview" });
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}fraud.declined`, tx.transId))).status).toBe(200);
  tx.transactionStatus = "voided"; // the list reads voided; no void notification came
  const failed = [{ provider_payment_id: tx.transId, amount_cents: 4_000, refunded_cents: 0, status: "failed", failure_code: "ANET_DECLINED" }];
  expect(await dailyCheck(s.c)).toMatchObject({ status: "connected", last_error_code: null });
  expect(await paymentsOf(s.c)).toEqual(failed);
  expect(await invoiceRow(link.id)).toEqual({ status: "open", amount_paid_cents: 0 });
  expect(fx.automationEventRows({ id: s.c }).map((e) => e.kind)).not.toContain("payment.received");
  expect(fx.automationEventRows({ id: s.c }).map((e) => e.kind)).not.toContain("payment.refunded");
});

// Fix round 1 (m1): a check cut off by its deadline, or by a list longer than it reads, keeps the days it did not finish for the next one
test("a check cut off by its deadline keeps its cursor, says so, and the next check applies what it did not reach", async () => {
  const s = await shop("Anet cut off");
  const before = new Date(Date.now() - 2 * 86_400_000).toISOString();
  ok(await admin.from("connections").update({ poll_cursor: before }).eq("id", s.connectionId).select("id"), "set the cursor");
  const inv = await payable(s, 3_000);
  anet.pay(s.account, inv.providerInvoiceId, 3_000);
  expect(await runCheck(s.c, Date.now() - 1)).toEqual({ cursor: before });
  expect(await paymentsOf(s.c)).toEqual([]);
  expect(JSON.stringify(logged)).toContain("ANET_CHECK_CUT_OFF");
  // fix round 2 (re-review r1): cut off after one settled batch, the check keeps that batch's settlement time as its point
  const batch = anet.settle(s.account, new Date(Date.now() - 3_600_000)); // the first payment settles
  const later = await payable(s, 4_000);
  anet.pay(s.account, later.providerInvoiceId, 4_000); // unsettled
  anet.delays.push({ root: "getTransactionDetailsRequest", ms: 1_500 }); // the deadline passes while the batch is applied
  expect(await runCheck(s.c, Date.now() + 1_000)).toEqual({ cursor: batch.settlementTimeUTC });
  expect(await invoiceRow(inv.id)).toEqual({ status: "paid", amount_paid_cents: 3_000 });
  expect(await invoiceRow(later.id)).toEqual({ status: "open", amount_paid_cents: 0 });
  const done = await dailyCheck(s.c);
  expect(Date.parse(done.poll_cursor!)).toBeGreaterThan(Date.parse(batch.settlementTimeUTC));
  expect(await invoiceRow(later.id)).toEqual({ status: "paid", amount_paid_cents: 4_000 });
});

test("a list longer than the check reads is not taken as read: the cursor stays and the check says so", async () => {
  const s = await shop("Anet too many");
  for (let i = 0; i < 20_000; i++) anet.pay(s.account, "GHL-0001", 100, { submitTimeUTC: new Date(Date.now() - 3_600_000).toISOString() }); // another tool's sales
  const inv = await payable(s, 3_000);
  anet.pay(s.account, inv.providerInvoiceId, 3_000); // the newest: past the 20th page
  expect(await runCheck(s.c)).toEqual({ cursor: null });
  expect(await paymentsOf(s.c)).toEqual([]);
  expect(JSON.stringify(logged)).toContain("ANET_CHECK_TOO_MANY");
  s.account.transactions.clear();
}, 60_000);

// Fix round 1 (m3): a connect (which clears the lease) or a Disconnect during a check wins: the check never puts our webhook back in an
// account the client left
test("a check whose lease was taken meanwhile leaves the webhook alone", async () => {
  const s = await shop("Anet lease");
  s.account.webhooks.length = 0; // the client connected another account, or disconnected, while the check ran
  const row = ok(await admin.from("connections").select("*").eq("id", s.connectionId).single(), "read the connection");
  const stale = { ...row, poll_locked_until: new Date(Date.now() + 60_000).toISOString() }; // the lease this check was claimed with
  await anetPoll.run({ db: scopedDb(admin, s.c), connection: stale, now: Date.now(), providers: {} as never, deadline: Date.now() + 20_000, clientName: async () => "" });
  expect(s.account.webhooks).toEqual([]);
});

// Fix round 1 (m7): a refund of our own payment that was never recorded here (older than the check's days) is not dropped without a word
test("a refund of our own payment that was never recorded opens the Health problem", async () => {
  const s = await shop("Anet refund unmatched");
  clearWebhookFailures();
  try {
    const inv = await payable(s, 8_000);
    const original = anet.pay(s.account, inv.providerInvoiceId, 8_000, { submitTimeUTC: new Date(Date.now() - 41 * 86_400_000).toISOString() });
    anet.settle(s.account, new Date(Date.now() - 40 * 86_400_000)); // outside the 30 days the first check reads
    const refund = anet.pay(s.account, "", 2_000, { invoiceNumber: undefined, refTransId: original.transId, transactionType: "refundTransaction", transactionStatus: "refundPendingSettlement" });
    expect(await dailyCheck(s.c)).toMatchObject({ status: "connected", last_error_code: null });
    expect(await paymentsOf(s.c)).toEqual([]);
    const problems = await webhookFailureProblems(1);
    expect(problems[0]!.words).toMatch(/^A payment notification from Authorize\.net for Anet refund unmatched .{6} could not be recorded \(code ANET_REFUND_UNMATCHED\)\.$/);
    expect(problems[0]!.todo).toContain(`(notification transaction:${refund.transId})`);
  } finally {
    clearWebhookFailures();
  }
});

test("a funding fee invoiced on Authorize.net is sent with its /i/ link, paid through the pay page's reference, and marks the fee paid", async () => {
  const s = await shop("Anet fee", "funding");
  const ana = await contact(s.c, `ana.${randomUUID().slice(0, 6)}@example.test`);
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: s.c, key: "business_funding", name: "Business funding" }).select("id").single(), "make the pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: s.c, pipeline_id: pipeline, key: "closing", name: "Closing", kind: "open", position: 1 }).select("id").single(), "make the stage").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: s.c, pipeline_id: pipeline, stage_id: stage, contact_id: ana, name: "Funding deal" }).select("id").single(), "make the deal").id;
  const fee = ok(
    await admin.from("deal_fees").insert({ client_id: s.c, opportunity_id: deal, base_cents: 1_000_000, rate_bp: 1000, authorization_id: await feeConsentId(admin, s.c, deal) }).select("id").single(),
    "make the fee line",
  ).id;
  session.client = owner.client;
  const made = await invoiceFee({ fee_id: fee });
  if (!made.ok) throw new Error(made.error);
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendInvoice({ invoice_id: made.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  expect(email.sent[0]!.body).toContain("View and pay it here: https://app.example.test/i/");
  const inv = ok(await admin.from("invoices").select("provider, provider_invoice_id, hosted_url, status").eq("id", made.data.id).single(), "read the invoice");
  expect(inv).toMatchObject({ provider: "authorize_net", provider_invoice_id: anetRef(s.c, `invoice:${s.c}:${made.data.id}`), status: "open" });
  expect(inv.hosted_url).toMatch(new RegExp(`^${APP}/pay/`));
  const tx = anet.pay(s.account, inv.provider_invoice_id!, 100_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, tx.transId))).status).toBe(200);
  expect(ok(await admin.from("deal_fees").select("status, paid_cents").eq("id", fee).single(), "read the fee")).toEqual({ status: "paid", paid_cents: 100_000 });
});

test("the invoice chaser runs end to end with Authorize.net as the default: the chase's invoice page carries the /pay/ link and payment ends it", async () => {
  const s = await shop("Anet chaser");
  const ana = await contact(s.c);
  const { workflowId } = await publishWorkflow(fx, { id: s.c }, chaser);
  const link = await authorizeNetProvider.createInvoice!(s.ctx, { amountCents: 50_000, description: "Job", dueOn: null, triedAt: new Date().toISOString(), contact: { email: null, name: null } }, `invoice:${s.c}:chase`);
  const inv = ok(
    await admin
      .from("invoices")
      .insert({ client_id: s.c, contact_id: ana, provider: "authorize_net", provider_invoice_id: link.providerInvoiceId, status: "open", total_cents: 50_000, description: "Job", due_on: addDays(today(), -1), hosted_url: link.url })
      .select("id, number")
      .single(),
    "make the invoice",
  );
  const email = fakeEmail();
  superuserQuery("select private.invoice_overdue_sweep() as n");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) ok(await admin.rpc("engine_match_events", { p_limit: 50 }), "match the events");
  for (let i = 0; i < 3; i++) await tick({ providers: { email: email.sender }, log: quiet });
  const mine = () => email.sent.filter((m) => m.to === "ana@example.test");
  expect(mine().map((m) => m.subject)).toEqual([`Invoice ${inv.number} is past due`]);
  // Task 35 (the 34b carry): the chase links the invoice's own page, whose Pay button is the /pay/ link
  const page = /\/i\/([A-Za-z0-9_-]{43})/.exec(mine()[0]!.body)?.[1];
  expect(page).toBeDefined();
  expect(ok(await admin.rpc("invoice_view", { p_token: page!, p_record: false }), "read the page")).toMatchObject({ pay_url: link.url });

  const tx = anet.pay(s.account, link.providerInvoiceId, 50_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, tx.transId))).status).toBe(200);
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) ok(await admin.rpc("engine_match_events", { p_limit: 50 }), "match the events");
  for (let i = 0; i < 3; i++) await tick({ providers: { email: email.sender }, log: quiet });
  const [run] = ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId), "read the run");
  expect(run!.status).toBe("exited");
  expect(mine()).toHaveLength(1);
});

test("Disconnect deletes the keys and removes our webhook; a payment step then has no provider", async () => {
  const s = await shop("Anet disconnect");
  session.client = owner.client;
  expect(await disconnectProvider({ client_id: s.c, provider: "authorize_net" })).toEqual({ ok: true, data: { message: authorizeNetCard.afterDisconnect } });
  expect(await connectionOf(s.c)).toBeNull();
  const { data: secret } = await admin.rpc("connection_secret_read", { p_client_id: s.c, p_name: `conn_authorize_net_${s.c}` });
  expect(secret).toBeNull();
  expect(s.account.webhooks).toEqual([]);
  // a notification to the old address: no connection there any more, so the one answer of an unknown address (Task 92: 200)
  const tx = anet.pay(s.account, "T0000000000000000000", 1_000);
  expect((await deliver(s.hookKey, anet.notify(s.account, `${P}authcapture.created`, tx.transId))).status).toBe(200);
});
