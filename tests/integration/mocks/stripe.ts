// A stand-in for the parts of Stripe's API that Trifecta's own account uses (engine Task 25), so that no request goes to Stripe. The app's
// client (src/lib/connectors/stripe/client.ts) reads STRIPE_BASE_URL when it is made and sends Stripe's own paths and form bodies there:
//   GET  /v1/subscriptions/{id}           a subscription with its items (each item's price and its metadata)
//   GET  /v1/subscription_items?subscription=…   the rest of a subscription's items when it has more (verify row 39)
//   GET  /v1/invoices/{id}                an invoice (customer, attempt_count, status, hosted_invoice_url, parent.subscription_details)
//   GET  /v1/checkout/sessions/{id}       a Checkout Session (payment_status, amount_total, metadata, payment_link)
//   POST /v1/payment_links                a payment link (line_items with price or price_data, restrictions, metadata)
//   POST /v1/prices                       a price (recorded; Trifecta creates none today)
// and, for a client's own connected account (Task 26; the Stripe-Account header names it, and an object made on one account is not found
// from another or from the platform; an account not connected answers 403 account_invalid):
//   GET/POST /v1/customers                list by email (case-sensitive, as Stripe), create
//   POST /v1/invoices, /v1/invoiceitems, /v1/invoices/{id}/finalize    a hosted invoice: draft, its item on it, then open with its page
//   POST /v1/invoices/{id}/void           an open invoice voided (Task 34a)
//   POST /v1/payment_links/{id}           active=false (a superseded link)
//   POST /v1/refunds; GET /v1/charges/{id}, /v1/disputes/{id}, /v1/invoice_payments (by PaymentIntent, Task 92-4)
//   GET /v1/customers/{id}; POST /v1/subscriptions/{id} (cancel_at_period_end), DELETE /v1/subscriptions/{id} (cancelled now);
//   POST /v1/invoices/{id}/pay (an open invoice paid off session; failOn answers a decline) (Task 37)
//   GET /v1/payment_intents/{id}          a failed payment's last error (decline_code, advice_code) (Task 101)
//   POST /oauth/token                     a code from `codes`, once: a second use answers invalid_grant and revokes the account (row 11)
//   POST /oauth/deauthorize               a connected account answers its id; any other invalid_client (row 13)
// Every request needs `Authorization: Bearer <the mock's key>` (else 401). An Idempotency-Key used again with the same body gets the first
// answer; with another body 400 idempotency_error (verify row 36). `failNext` answers the next requests instead (409
// idempotency_key_in_use, 423, 5xx). Every price the app creates, on its own or inline in a payment link's line item, is in `prices` as
// its flattened form fields, so a test can check that none is metered (FR66). Integration tests: port 0, and STRIPE_BASE_URL points at the
// mock until it is closed. Nothing streams: every body is read whole, at most 64 KB.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type MockItem = {
  id: string;
  price: { id: string; object: "price"; metadata: Record<string, string>; unit_amount: number; recurring: { interval: string; interval_count?: number } | null; product?: string };
  current_period_end?: number; // Task 37: a connected account's subscription (seconds)
  quantity?: number;
};
export type MockSubscription = {
  id: string;
  object: "subscription";
  customer: string;
  status: string;
  items: MockItem[];
  // Task 37: a client's own subscription, on its connected account
  account?: string;
  cancel_at_period_end?: boolean;
  canceled_at?: number | null;
  trial_end?: number | null;
  description?: string | null;
  start_date?: number; // Task 37 fix round 1 (I-2): when it started at Stripe
};
export type MockInvoice = {
  id: string;
  object: "invoice";
  customer: string;
  status: string;
  attempt_count: number;
  next_payment_attempt?: number | null; // Task 37 fix round 1 (EN230): Stripe will retry it itself at this time
  hosted_invoice_url: string | null;
  parent: { type: "subscription_details"; subscription_details: { subscription: string } } | null;
  account?: string; // a connected account's (Task 26)
  number?: string | null;
  amount_due?: number;
  amount_paid?: number;
  payments?: { object: "list"; data: { status: string; created?: number; payment: { type: string; payment_intent: string } }[]; has_more: false };
  form?: Record<string, string>;
  items?: { description: string | null; amount: number; quantity: number }[]; // Task 35: each invoice item, as sent
};
export type MockSession = {
  id: string;
  object: "checkout.session";
  payment_status: string;
  status: string;
  amount_total: number;
  metadata: Record<string, string>;
  payment_link: string | null;
  payment_intent?: string | null;
  account?: string;
};
export type MockLink = { id: string; object: "payment_link"; url: string; active: boolean; metadata: Record<string, string>; form: Record<string, string>; account?: string };
export type MockCharge = { id: string; object: "charge"; amount: number; amount_refunded: number; payment_intent: string | null; account?: string };
export type MockDispute = { id: string; object: "dispute"; amount: number; charge: string; payment_intent: string | null; status: string; account?: string };
export type MockCustomer = { id: string; object: "customer"; email: string | null; name: string | null; account?: string };
// Task 101: a PaymentIntent's last error, for a failed invoice's decline
export type MockPaymentIntent = { id: string; object: "payment_intent"; status: string; last_payment_error: { type: string; code?: string; decline_code?: string; advice_code?: string } | null; account?: string };
export type MockAnswer = { status: number; body: unknown };

export type StripeMock = {
  url: string;
  key: string;
  subscriptions: Map<string, MockSubscription>;
  invoices: Map<string, MockInvoice>;
  sessions: Map<string, MockSession>;
  links: Map<string, MockLink>;
  /** Every price created: POST /v1/prices bodies and each payment link line item's price_data, as flattened form fields. */
  prices: Record<string, string>[];
  charges: Map<string, MockCharge>;
  disputes: Map<string, MockDispute>;
  customers: Map<string, MockCustomer>;
  paymentIntents: Map<string, MockPaymentIntent>; // Task 101
  /** OAuth codes Stripe would give the owner, each for one account; `connected`: the accounts connected to the platform (Task 26). */
  codes: Map<string, string>;
  connected: Set<string>;
  /** Every request: method, path (with its query), the Idempotency-Key and Stripe-Account headers and the form body. */
  requests: { method: string; path: string; idempotencyKey: string | null; account: string | null; form: Record<string, string> }[];
  /** The next answers instead of the real ones, one per request, in order. */
  failNext: MockAnswer[];
  /** Requests to one path (`times` of them): `answer` instead of doing it, or `lose`: done as usual (kept under its idempotency key),
   *  then answered 500, as when Stripe finished but the answer never arrived (fix round 1, M1). */
  failOn: { path: RegExp; times: number; answer?: MockAnswer; lose?: boolean }[];
  /** Work run once while the first request to a path waits for its answer (Task C166: a second send while the first is at Stripe). */
  during: { path: RegExp; run: () => Promise<unknown> }[];
  /** A subscription item for a price, with its metadata (the AI add-on prices carry trifecta_addon). */
  item(metadata?: Record<string, string>, unitAmount?: number): MockItem;
  close(): Promise<void>;
};

const id = (prefix: string) => `${prefix}_${randomBytes(12).toString("hex")}`;
const ERROR = (status: number, type: string, code?: string) => ({ status, body: { error: { type, ...(code && { code }), message: `${type}${code ? ` ${code}` : ""}` } } });
const list = <T>(data: T[], url: string) => ({ object: "list", data, has_more: false, url });

async function readForm(request: IncomingMessage): Promise<{ raw: string; form: Record<string, string> }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 65_536) break; // the app never sends more; a bound all the same
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return { raw, form: Object.fromEntries(new URLSearchParams(raw)) };
}

// The fields under one prefix ("line_items[0][price_data]"), without it: "[unit_amount]" → "unit_amount".
const under = (form: Record<string, string>, prefix: string) =>
  Object.fromEntries(Object.entries(form).filter(([k]) => k.startsWith(`${prefix}[`)).map(([k, v]) => [k.slice(prefix.length).replace(/^\[|\]$/g, "").replace(/\]\[/g, "."), v]));

// E2E (Task 26): a fixed port and key, the ones the app was started with (playwright.config.ts).
export async function startStripeMock({ port = 0, key: fixedKey }: { port?: number; key?: string } = {}): Promise<StripeMock> {
  const key = fixedKey ?? `rk_test_${randomBytes(16).toString("hex")}`;
  const idempotent = new Map<string, { raw: string; answer: MockAnswer }>();
  const mock: StripeMock = {
    url: "",
    key,
    subscriptions: new Map(),
    invoices: new Map(),
    sessions: new Map(),
    links: new Map(),
    charges: new Map(),
    disputes: new Map(),
    customers: new Map(),
    paymentIntents: new Map(),
    codes: new Map(),
    connected: new Set(),
    prices: [],
    requests: [],
    failNext: [],
    failOn: [],
    during: [],
    item: (metadata = {}, unitAmount = 9_700) => ({ id: id("si"), price: { id: id("price"), object: "price", metadata, unit_amount: unitAmount, recurring: { interval: "month" } } }),
    close: async () => {},
  };
  const subscriptionBody = (s: MockSubscription) => ({ ...s, items: { ...list(s.items, `/v1/subscription_items?subscription=${s.id}`) } });

  // an object on another account (or the platform's, asked for on an account) is not there
  const mine = <T extends { account?: string }>(found: T | undefined, account: string | null): T | undefined => ((found?.account ?? null) === account ? found : undefined);
  const missing = ERROR(404, "invalid_request_error", "resource_missing");
  const oauthError = (status: number, error: string) => ({ status, body: { error, error_description: error } });

  function answer(method: string, path: string, form: Record<string, string>, account: string | null): MockAnswer {
    const [pathname = "", query = ""] = path.split("?");
    const params = new URLSearchParams(query);
    let match: RegExpExecArray | null;
    if (method === "POST" && pathname === "/oauth/token") {
      const owner = mock.codes.get(form.code ?? "");
      const reused = mock.codes.get(`used:${form.code}`);
      if (reused) mock.connected.delete(reused); // a code used twice revokes the connection (verify row 11)
      if (!owner || form.grant_type !== "authorization_code") return oauthError(400, "invalid_grant");
      mock.codes.delete(form.code!);
      mock.codes.set(`used:${form.code}`, owner);
      mock.connected.add(owner);
      return { status: 200, body: { stripe_user_id: owner, livemode: false, scope: "read_write", token_type: "bearer", access_token: "sk_test_never_kept", refresh_token: "rt_never_kept", stripe_publishable_key: "pk_test_never_kept" } };
    }
    if (method === "POST" && pathname === "/oauth/deauthorize") {
      const owner = form.stripe_user_id ?? "";
      if (!form.client_id || !mock.connected.has(owner)) return oauthError(401, "invalid_client");
      mock.connected.delete(owner);
      return { status: 200, body: { stripe_user_id: owner } };
    }
    if (account && !mock.connected.has(account)) return ERROR(403, "invalid_request_error", "account_invalid");
    if (method === "GET" && pathname === "/v1/customers") {
      const data = [...mock.customers.values()].filter((c) => (c.account ?? null) === account && c.email === params.get("email"));
      return { status: 200, body: list(data.slice(0, Number(params.get("limit") ?? 10)), "/v1/customers") };
    }
    if (method === "GET" && (match = /^\/v1\/customers\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const customer = mine(mock.customers.get(match[1]!), account);
      return customer ? { status: 200, body: customer } : missing;
    }
    if (method === "POST" && pathname === "/v1/customers") {
      const customer: MockCustomer = { id: id("cus"), object: "customer", email: form.email ?? null, name: form.name ?? null, ...(account && { account }) };
      mock.customers.set(customer.id, customer);
      return { status: 200, body: customer };
    }
    if (method === "POST" && pathname === "/v1/invoices") {
      if (!mine(mock.customers.get(form.customer ?? ""), account)) return ERROR(400, "invalid_request_error", "resource_missing");
      const invoice: MockInvoice = {
        id: id("in"), object: "invoice", customer: form.customer!, status: "draft", attempt_count: 0, hosted_invoice_url: null, parent: null, number: null, amount_due: 0, amount_paid: 0, form,
        ...(account && { account }),
      };
      mock.invoices.set(invoice.id, invoice);
      return { status: 200, body: invoice };
    }
    if (method === "POST" && pathname === "/v1/invoiceitems") {
      const invoice = mine(mock.invoices.get(form.invoice ?? ""), account);
      if (!invoice || invoice.status !== "draft") return ERROR(400, "invalid_request_error", "resource_missing");
      // Task 35: an amount, or a quantity times a unit amount (unit_amount_decimal); a negative amount takes money off
      const quantity = Number(form.quantity ?? 1);
      const amount = form.amount !== undefined ? Number(form.amount) : Math.round(quantity * Number(form.unit_amount_decimal ?? 0));
      invoice.amount_due = (invoice.amount_due ?? 0) + amount;
      (invoice.items ??= []).push({ description: form.description ?? null, amount, quantity });
      return { status: 200, body: { id: id("ii"), object: "invoiceitem", invoice: invoice.id, amount } };
    }
    if (method === "POST" && (match = /^\/v1\/invoices\/([A-Za-z0-9_]+)\/finalize$/.exec(pathname))) {
      const invoice = mine(mock.invoices.get(match[1]!), account);
      if (!invoice) return missing;
      if (invoice.status === "draft") {
        invoice.status = "open";
        invoice.number = `MOCK-${String(mock.invoices.size).padStart(4, "0")}`;
        invoice.hosted_invoice_url = `https://invoice.stripe.com/i/${account ?? "platform"}/${invoice.id}`;
      }
      return { status: 200, body: invoice };
    }
    if (method === "POST" && (match = /^\/v1\/invoices\/([A-Za-z0-9_]+)\/void$/.exec(pathname))) {
      // Task 34a: only an open invoice is voided (Stripe voids finalized invoices only)
      const invoice = mine(mock.invoices.get(match[1]!), account);
      if (!invoice) return missing;
      if (invoice.status !== "open") return ERROR(400, "invalid_request_error", "invoice_not_open");
      invoice.status = "void";
      return { status: 200, body: invoice };
    }
    if (method === "GET" && (match = /^\/v1\/payment_links\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const link = mine(mock.links.get(match[1]!), account);
      return link ? { status: 200, body: { id: link.id, object: link.object, url: link.url, active: link.active, metadata: link.metadata } } : missing;
    }
    if (method === "POST" && (match = /^\/v1\/payment_links\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const link = mine(mock.links.get(match[1]!), account);
      if (!link) return missing;
      if (form.active !== undefined) link.active = form.active === "true";
      return { status: 200, body: { id: link.id, object: link.object, url: link.url, active: link.active, metadata: link.metadata } };
    }
    if (method === "POST" && pathname === "/v1/refunds") {
      return { status: 200, body: { id: id("re"), object: "refund", payment_intent: form.payment_intent ?? null, amount: Number(form.amount ?? 0), status: "succeeded" } };
    }
    if (method === "GET" && (match = /^\/v1\/charges\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const charge = mine(mock.charges.get(match[1]!), account);
      return charge ? { status: 200, body: charge } : missing;
    }
    if (method === "GET" && pathname === "/v1/invoice_payments") {
      // Task 92-4 (C87): the payments of the account's invoices that a PaymentIntent made (payment[type]=payment_intent&payment[payment_intent]=…)
      const pi = params.get("payment[payment_intent]");
      const data = [...mock.invoices.values()]
        .filter((i) => (i.account ?? null) === account)
        .flatMap((i) => (i.payments?.data ?? []).filter((p) => pi && p.payment.payment_intent === pi).map((p) => ({ id: id("inpay"), object: "invoice_payment", invoice: i.id, status: p.status, payment: p.payment })));
      return { status: 200, body: list(data.slice(0, Number(params.get("limit") ?? 10)), "/v1/invoice_payments") };
    }
    if (method === "GET" && (match = /^\/v1\/disputes\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const dispute = mine(mock.disputes.get(match[1]!), account);
      return dispute ? { status: 200, body: dispute } : missing;
    }
    if (method === "GET" && (match = /^\/v1\/subscriptions\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const s = mine(mock.subscriptions.get(match[1]!), account);
      return s ? { status: 200, body: subscriptionBody(s) } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if ((method === "POST" || method === "DELETE") && (match = /^\/v1\/subscriptions\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      // Task 37: a canceled subscription takes no change (Stripe: it cannot be reactivated)
      const s = mine(mock.subscriptions.get(match[1]!), account);
      if (!s) return missing;
      if (s.status === "canceled") return ERROR(400, "invalid_request_error", "resource_missing");
      if (method === "DELETE") Object.assign(s, { status: "canceled", canceled_at: Math.floor(Date.now() / 1000) });
      else if (form.cancel_at_period_end !== undefined) Object.assign(s, { cancel_at_period_end: form.cancel_at_period_end === "true", canceled_at: Math.floor(Date.now() / 1000) });
      return { status: 200, body: subscriptionBody(s) };
    }
    if (method === "POST" && (match = /^\/v1\/invoices\/([A-Za-z0-9_]+)\/pay$/.exec(pathname))) {
      const invoice = mine(mock.invoices.get(match[1]!), account);
      if (!invoice) return missing;
      if (invoice.status !== "open") return ERROR(400, "invalid_request_error", "invoice_not_open");
      Object.assign(invoice, { status: "paid", amount_paid: invoice.amount_due ?? 0 });
      return { status: 200, body: invoice };
    }
    if (method === "GET" && pathname === "/v1/subscription_items") {
      const s = mock.subscriptions.get(params.get("subscription") ?? "");
      return s ? { status: 200, body: list(s.items, "/v1/subscription_items") } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "GET" && (match = /^\/v1\/invoices\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const i = mine(mock.invoices.get(match[1]!), account);
      return i ? { status: 200, body: i } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "GET" && (match = /^\/v1\/payment_intents\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const intent = mine(mock.paymentIntents.get(match[1]!), account);
      return intent ? { status: 200, body: intent } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "GET" && (match = /^\/v1\/checkout\/sessions\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const s = mine(mock.sessions.get(match[1]!), account);
      return s ? { status: 200, body: s } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "POST" && pathname === "/v1/prices") {
      mock.prices.push(form);
      return { status: 200, body: { id: id("price"), object: "price", unit_amount: Number(form.unit_amount ?? 0), metadata: under(form, "metadata") } };
    }
    if (method === "POST" && pathname === "/v1/payment_links") {
      for (let i = 0; i < 20 && Object.keys(form).some((k) => k.startsWith(`line_items[${i}]`)); i++) {
        const inline = under(form, `line_items[${i}][price_data]`);
        if (Object.keys(inline).length > 0) mock.prices.push(inline);
      }
      if (!Object.keys(form).some((k) => /^line_items\[0\]\[(price|price_data)/.test(k))) return ERROR(400, "invalid_request_error", "parameter_missing");
      const link: MockLink = { id: id("plink"), object: "payment_link", url: `https://buy.stripe.com/test_${randomBytes(8).toString("hex")}`, active: true, metadata: under(form, "metadata"), form, ...(account && { account }) };
      mock.links.set(link.id, link);
      return { status: 200, body: { id: link.id, object: link.object, url: link.url, active: link.active, metadata: link.metadata } };
    }
    return ERROR(404, "invalid_request_error", "resource_missing");
  }

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const { raw, form } = await readForm(request);
      const method = request.method ?? "GET";
      const path = request.url ?? "/";
      const idempotencyKey = (request.headers["idempotency-key"] as string | undefined) ?? null;
      const account = (request.headers["stripe-account"] as string | undefined) ?? null;
      mock.requests.push({ method, path, idempotencyKey, account, form });
      const hook = mock.during.findIndex((d) => d.path.test(path));
      if (hook >= 0) await mock.during.splice(hook, 1)[0]!.run();
      let result: MockAnswer;
      const rule = mock.failOn.find((f) => f.times > 0 && f.path.test(path));
      if (rule) rule.times--;
      if (request.headers.authorization !== `Bearer ${key}`) result = ERROR(401, "invalid_request_error");
      else if (rule?.answer) result = rule.answer;
      else if (mock.failNext.length > 0) result = mock.failNext.shift()!;
      else if (idempotencyKey && idempotent.has(idempotencyKey)) {
        const first = idempotent.get(idempotencyKey)!;
        result = first.raw === raw ? first.answer : ERROR(400, "idempotency_error");
      } else {
        result = answer(method, path, form, account);
        if (idempotencyKey && method === "POST" && result.status < 500) idempotent.set(idempotencyKey, { raw, answer: result });
      }
      if (rule?.lose) result = ERROR(500, "api_error");
      response.writeHead(result.status, { "content-type": "application/json", "request-id": id("req") });
      response.end(JSON.stringify(result.body));
    })();
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const before = { base: process.env.STRIPE_BASE_URL, key: process.env.STRIPE_SECRET_KEY };
  process.env.STRIPE_BASE_URL = mock.url;
  process.env.STRIPE_SECRET_KEY = key;
  mock.close = async () => {
    for (const [name, value] of [["STRIPE_BASE_URL", before.base], ["STRIPE_SECRET_KEY", before.key]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  };
  return mock;
}
