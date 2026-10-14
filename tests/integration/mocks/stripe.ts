// A stand-in for the parts of Stripe's API that Trifecta's own account uses (engine Task 25), so that no request goes to Stripe. The app's
// client (src/lib/connectors/stripe/client.ts) reads STRIPE_BASE_URL when it is made and sends Stripe's own paths and form bodies there:
//   GET  /v1/subscriptions/{id}           a subscription with its items (each item's price and its metadata)
//   GET  /v1/subscription_items?subscription=…   the rest of a subscription's items when it has more (verify row 39)
//   GET  /v1/invoices/{id}                an invoice (customer, attempt_count, status, hosted_invoice_url, parent.subscription_details)
//   GET  /v1/checkout/sessions/{id}       a Checkout Session (payment_status, amount_total, metadata, payment_link)
//   POST /v1/payment_links                a payment link (line_items with price or price_data, restrictions, metadata)
//   POST /v1/prices                       a price (recorded; Trifecta creates none today)
// Every request needs `Authorization: Bearer <the mock's key>` (else 401). An Idempotency-Key used again with the same body gets the first
// answer; with another body 400 idempotency_error (verify row 36). `failNext` answers the next requests instead (409
// idempotency_key_in_use, 423, 5xx). Every price the app creates, on its own or inline in a payment link's line item, is in `prices` as
// its flattened form fields, so a test can check that none is metered (FR66). Integration tests: port 0, and STRIPE_BASE_URL points at the
// mock until it is closed. Nothing streams: every body is read whole, at most 64 KB.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type MockItem = { id: string; price: { id: string; object: "price"; metadata: Record<string, string>; unit_amount: number; recurring: { interval: string } | null } };
export type MockSubscription = { id: string; object: "subscription"; customer: string; status: string; items: MockItem[] };
export type MockInvoice = {
  id: string;
  object: "invoice";
  customer: string;
  status: string;
  attempt_count: number;
  hosted_invoice_url: string | null;
  parent: { type: "subscription_details"; subscription_details: { subscription: string } } | null;
};
export type MockSession = { id: string; object: "checkout.session"; payment_status: string; status: string; amount_total: number; metadata: Record<string, string>; payment_link: string | null };
export type MockLink = { id: string; object: "payment_link"; url: string; active: boolean; metadata: Record<string, string>; form: Record<string, string> };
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
  /** Every request: method, path (with its query), the Idempotency-Key header and the form body. */
  requests: { method: string; path: string; idempotencyKey: string | null; form: Record<string, string> }[];
  /** The next answers instead of the real ones, one per request, in order. */
  failNext: MockAnswer[];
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

export async function startStripeMock(): Promise<StripeMock> {
  const key = `rk_test_${randomBytes(16).toString("hex")}`;
  const idempotent = new Map<string, { raw: string; answer: MockAnswer }>();
  const mock: StripeMock = {
    url: "",
    key,
    subscriptions: new Map(),
    invoices: new Map(),
    sessions: new Map(),
    links: new Map(),
    prices: [],
    requests: [],
    failNext: [],
    item: (metadata = {}, unitAmount = 9_700) => ({ id: id("si"), price: { id: id("price"), object: "price", metadata, unit_amount: unitAmount, recurring: { interval: "month" } } }),
    close: async () => {},
  };
  const subscriptionBody = (s: MockSubscription) => ({ ...s, items: { ...list(s.items, `/v1/subscription_items?subscription=${s.id}`) } });

  function answer(method: string, path: string, form: Record<string, string>): MockAnswer {
    const [pathname = "", query = ""] = path.split("?");
    const params = new URLSearchParams(query);
    let match: RegExpExecArray | null;
    if (method === "GET" && (match = /^\/v1\/subscriptions\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const s = mock.subscriptions.get(match[1]!);
      return s ? { status: 200, body: subscriptionBody(s) } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "GET" && pathname === "/v1/subscription_items") {
      const s = mock.subscriptions.get(params.get("subscription") ?? "");
      return s ? { status: 200, body: list(s.items, "/v1/subscription_items") } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "GET" && (match = /^\/v1\/invoices\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const i = mock.invoices.get(match[1]!);
      return i ? { status: 200, body: i } : ERROR(404, "invalid_request_error", "resource_missing");
    }
    if (method === "GET" && (match = /^\/v1\/checkout\/sessions\/([A-Za-z0-9_]+)$/.exec(pathname))) {
      const s = mock.sessions.get(match[1]!);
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
      const link: MockLink = { id: id("plink"), object: "payment_link", url: `https://buy.stripe.com/test_${randomBytes(8).toString("hex")}`, active: true, metadata: under(form, "metadata"), form };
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
      mock.requests.push({ method, path, idempotencyKey, form });
      let result: MockAnswer;
      if (request.headers.authorization !== `Bearer ${key}`) result = ERROR(401, "invalid_request_error");
      else if (mock.failNext.length > 0) result = mock.failNext.shift()!;
      else if (idempotencyKey && idempotent.has(idempotencyKey)) {
        const first = idempotent.get(idempotencyKey)!;
        result = first.raw === raw ? first.answer : ERROR(400, "idempotency_error");
      } else {
        result = answer(method, path, form);
        if (idempotencyKey && method === "POST" && result.status < 500) idempotent.set(idempotencyKey, { raw, answer: result });
      }
      response.writeHead(result.status, { "content-type": "application/json", "request-id": id("req") });
      response.end(JSON.stringify(result.body));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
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
