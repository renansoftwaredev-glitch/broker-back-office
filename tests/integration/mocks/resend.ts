// A stand-in for the parts of Resend's API the app uses (engine Task 58), so that no request goes to Resend. The app reads RESEND_BASE_URL
// at call time and puts Resend's own paths after it (src/lib/connectors/resend/client.ts). Paths, bodies and error bodies ({statusCode,
// name, message}) are Resend's, as task-58-verify.md records them:
//   GET  /domains                  the account's domains           POST /domains {name}          add one (its DNS records, not_started)
//   GET  /domains/{id}             one domain with its records     POST /domains/{id}/verify     start a check ({object, id} only, row 13)
//   GET  /webhooks                 the account's webhooks          POST /webhooks {endpoint, events}   add one (its signing_secret, row 25)
//   PATCH /webhooks/{id} {events}  change its events ({object, id})
//   POST /emails                   send (from, to, subject, text, headers, reply_to; the Idempotency-Key header, row 22)
//   GET  /emails/receiving/{id}    one received email (Task R6d-3: from, to, cc, subject, text, html, headers, message_id)
// Task R6d-3: POST /domains takes `capabilities` ({sending, receiving}); a domain for receiving only gets one MX record [mock: its name and
// value are the mock's own; the app shows whatever Resend gives]. `receive()` puts a received email in an account and returns the
// email.received event Resend would post (metadata only: no body, no headers); `failReceive` answers the next reads instead.
// Every request needs `Authorization: Bearer <key>` of an account's key: an unknown key 401, a key turned off 403 restricted_api_key ("API key
// is not active"), a sending-only key 401 restricted_api_key on anything but a send (rows 1, 3, 5). A verify moves a domain to verified once
// the test says the owner added the records (`domain.dnsAdded`), else to pending. A send from a domain that is not verified in that account is
// 403 validation_error (row 20). Integration tests: port 0, and RESEND_BASE_URL points at the mock until it is closed. E2E: the spec passes
// RESEND_MOCK_PORT, and the app was started with RESEND_BASE_URL already set. Nothing here streams: every body is read whole, at most 64 KB.
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type MockRecord = { record: string; name: string; type: string; value: string; ttl: string; status: string; priority?: number };
// EN478 R2: `verifyTo` is the status a verify leaves the domain in (Resend's verify starts a check and marks the domain pending meanwhile,
// task-58-verify.md row 13); unset, it is verified once the owner added the records, else pending.
export type MockDomain = { id: string; name: string; status: string; records: MockRecord[]; dnsAdded: boolean; verifyCalls: number; capabilities?: { sending: string; receiving?: string }; verifyTo?: string };
export type MockWebhook = { id: string; endpoint: string; events: string[]; signing_secret: string };
export type MockEmail = { id: string; from: string; to: string[]; subject: string; text: string; headers: Record<string, string>; reply_to?: string; key: string | null; body: string };
// Task R6d-3c (C239): `authentication` as the Receiving API gives it (spf, dkim and dmarc, each pass, fail, gray, processing_failed or
// unknown; null for emails received before the field came) [R: https://resend.com/docs/api-reference/emails/retrieve-received-email];
// all three pass unless the test says otherwise.
export type MockAuthentication = { spf: string; dkim: string; dmarc: string } | null;
export type MockReceived = { id: string; from: string; to: string[]; cc: string[]; subject: string; text: string | null; html: string | null; headers: Record<string, string>; message_id: string; created_at: string; authentication: MockAuthentication };
export type MockResendAccount = {
  key: string;
  permission: "full_access" | "sending_access";
  active: boolean;
  domains: MockDomain[];
  webhooks: MockWebhook[];
  emails: MockEmail[];
  received: MockReceived[];
};
export type MockAnswer = { status: number; body?: unknown };

export type ResendMock = {
  url: string;
  accounts: Map<string, MockResendAccount>;
  /** A new account with a fresh key (re_ and 32 characters, Resend's example shape). */
  addAccount(options?: Partial<Pick<MockResendAccount, "permission" | "active">>): MockResendAccount;
  /** The next answers for a send instead of accepting it, one per send, in order (a 5xx still sends when `sent` is true). */
  failSend: (MockAnswer & { sent?: boolean })[];
  /** Task R6d-3: an email that reached the account's receiving domain, and the email.received event Resend posts about it. */
  receive(
    account: MockResendAccount,
    mail: { from: string; name?: string; to: string[]; cc?: string[]; bcc?: string[]; subject?: string; text?: string | null; html?: string | null; headers?: Record<string, string>; authentication?: MockAuthentication },
  ): { email: MockReceived; event: { type: "email.received"; created_at: string; data: Record<string, unknown> } };
  /** The next answers for a read of a received email instead of the email, one per read, in order. */
  failReceive: MockAnswer[];
  /** EN477 M2: the answer for the next request whose method and path match, instead of handling it, once; "drop" closes the connection
   *  with no answer (a network failure). */
  failNext: { method: string; path: RegExp; when?: (body: Record<string, unknown>) => boolean; answer: MockAnswer | "drop" }[];
  /** Every request: method, path, the account's key (or null), the Idempotency-Key header and the JSON body. */
  requests: { method: string; path: string; key: string | null; idempotencyKey: string | null; body: unknown }[];
  /** Task R6d-3c (C255): GET /domains takes `limit` (1-100) and `after` (an id) and says `has_more`, and with no `limit` lists every domain
   *  [R: https://resend.com/docs/api-reference/pagination]; set, a list asked with no `limit` gets this many only (a Resend that pages
   *  every list, as its newer lists already do). */
  domainPage?: number;
  close(): Promise<void>;
};

const ERROR = (statusCode: number, name: string, message: string) => ({ status: statusCode, body: { statusCode, name, message } });

async function readJson(request: IncomingMessage): Promise<{ raw: string; body: unknown }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 65_536) break; // the app never sends more; a bound all the same
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    return { raw, body: raw ? (JSON.parse(raw) as unknown) : null };
  } catch {
    return { raw, body: null };
  }
}

// The records Resend's create-domain example shows (row 9): DKIM TXT, the return path's MX and SPF TXT on "send".
const recordsFor = (): MockRecord[] => [
  { record: "DKIM", name: "resend._domainkey", type: "TXT", value: `p=MIGfMA0GCSqGSIb3DQEB${randomBytes(6).toString("hex")}`, ttl: "Auto", status: "not_started" },
  { record: "SPF", name: "send", type: "MX", value: "feedback-smtp.us-east-1.amazonses.com", ttl: "Auto", status: "not_started", priority: 10 },
  { record: "SPF", name: "send", type: "TXT", value: "v=spf1 include:amazonses.com ~all", ttl: "Auto", status: "not_started" },
];

export async function startResendMock({ port = 0 }: { port?: number } = {}): Promise<ResendMock> {
  const holder: { server?: Server } = {};
  const mock: ResendMock = {
    url: "",
    accounts: new Map(),
    addAccount({ permission = "full_access", active = true } = {}) {
      const account: MockResendAccount = { key: `re_${randomBytes(16).toString("hex")}`, permission, active, domains: [], webhooks: [], emails: [], received: [] };
      mock.accounts.set(account.key, account);
      return account;
    },
    failSend: [],
    receive(account, mail) {
      const created = new Date().toISOString();
      const email: MockReceived = {
        id: randomUUID(),
        from: mail.from,
        to: mail.to,
        cc: mail.cc ?? [],
        subject: mail.subject ?? "Re: Your visit",
        text: mail.text === undefined ? "Yes, please call me." : mail.text,
        html: mail.html ?? null,
        headers: { from: mail.name ? `${mail.name} <${mail.from}>` : mail.from, "mime-version": "1.0", ...mail.headers },
        message_id: `<${randomUUID()}@mail.example.test>`,
        created_at: created,
        authentication: mail.authentication === undefined ? { spf: "pass", dkim: "pass", dmarc: "pass" } : mail.authentication,
      };
      account.received.push(email);
      const data = { email_id: email.id, created_at: created, from: email.from, to: email.to, cc: email.cc, bcc: mail.bcc ?? [], received_for: [], message_id: email.message_id, subject: email.subject, attachments: [] };
      return { email, event: { type: "email.received", created_at: created, data } };
    },
    failReceive: [],
    failNext: [],
    requests: [],
    close: () => new Promise((resolve, reject) => holder.server!.close((error) => (error ? reject(error) : resolve()))),
  };
  const send = (response: ServerResponse, answer: MockAnswer) => {
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer.body ?? {}));
  };
  const ok = (response: ServerResponse, body: unknown, status = 200) => send(response, { status, body });
  const domainJson = (d: MockDomain) => ({
    object: "domain",
    id: d.id,
    name: d.name,
    status: d.status,
    region: "us-east-1",
    created_at: "2026-10-13 12:00:00.000000+00",
    records: d.records,
    ...(d.capabilities && { capabilities: d.capabilities }),
  });
  const domainOwner = (name: string) => [...mock.accounts.values()].find((a) => a.domains.some((d) => d.name === name));

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", "http://mock");
    const path = url.pathname;
    const method = request.method ?? "GET";
    const { body } = method === "POST" || method === "PATCH" ? await readJson(request) : { body: null };
    const key = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? null;
    const idempotencyKey = typeof request.headers["idempotency-key"] === "string" ? request.headers["idempotency-key"] : null;
    mock.requests.push({ method, path, key, idempotencyKey, body });
    const account = key ? mock.accounts.get(key) : undefined;
    if (!key) return send(response, ERROR(401, "missing_api_key", "Missing API key in the authorization header"));
    if (!account) return send(response, ERROR(401, "validation_error", "API key is invalid"));
    if (!account.active) return send(response, ERROR(403, "restricted_api_key", "API key is not active"));
    const isSend = path === "/emails" && method === "POST";
    if (!isSend && account.permission !== "full_access") return send(response, ERROR(401, "restricted_api_key", "This API key is restricted to only send emails"));
    const input = (body ?? {}) as Record<string, unknown>;
    const planned = mock.failNext.findIndex((f) => f.method === method && f.path.test(path) && (!f.when || f.when(input)));
    if (planned >= 0) {
      const { answer } = mock.failNext.splice(planned, 1)[0]!;
      if (answer === "drop") return void request.socket.destroy();
      return send(response, answer);
    }
    let m: RegExpExecArray | null;

    if (path === "/domains" && method === "GET") {
      const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : (mock.domainPage ?? Infinity);
      if (limit !== Infinity && !(Number.isInteger(limit) && limit >= 1 && limit <= 100)) return send(response, ERROR(422, "validation_error", "The `limit` must be between 1 and 100."));
      const after = url.searchParams.get("after");
      const start = after === null ? 0 : account.domains.findIndex((d) => d.id === after) + 1;
      const page = account.domains.slice(start, start + limit);
      const data = page.map((d) => ({ id: d.id, name: d.name, status: d.status, region: "us-east-1" }));
      return ok(response, { object: "list", has_more: start + page.length < account.domains.length, data });
    }
    if (path === "/domains" && method === "POST") {
      const name = typeof input.name === "string" ? input.name : "";
      if (!name) return send(response, ERROR(422, "missing_required_field", "Missing `name` field."));
      if (domainOwner(name)) return send(response, ERROR(403, "validation_error", `The ${name} domain has been registered already.`));
      const asked = (input.capabilities ?? {}) as { sending?: unknown; receiving?: unknown };
      const sending = asked.sending === "disabled" ? "disabled" : "enabled";
      const receiving = asked.receiving === "enabled" ? "enabled" : "disabled";
      if (sending === "disabled" && receiving === "disabled") return send(response, ERROR(422, "validation_error", "At least one capability must be enabled."));
      const records = [
        ...(sending === "enabled" ? recordsFor() : []),
        ...(receiving === "enabled" ? [{ record: "Receiving", name, type: "MX", value: "inbound-smtp.us-east-1.amazonaws.com", ttl: "Auto", status: "not_started", priority: 10 }] : []),
      ];
      const domain: MockDomain = { id: randomUUID(), name, status: "not_started", records, dnsAdded: false, verifyCalls: 0, ...(input.capabilities !== undefined && { capabilities: { sending, receiving } }) };
      account.domains.push(domain);
      return ok(response, domainJson(domain), 201);
    }
    if ((m = /^\/domains\/([0-9a-f-]{36})(\/verify)?$/.exec(path))) {
      const domain = account.domains.find((d) => d.id === m![1]);
      if (!domain) return send(response, ERROR(404, "not_found", "Domain not found"));
      if (m[2] && method === "POST") {
        domain.verifyCalls++;
        domain.status = domain.verifyTo ?? (domain.dnsAdded ? "verified" : "pending");
        for (const r of domain.records) r.status = domain.dnsAdded ? "verified" : "pending";
        return ok(response, { object: "domain", id: domain.id });
      }
      if (!m[2] && method === "GET") return ok(response, domainJson(domain));
    }
    if (path === "/webhooks" && method === "GET") return ok(response, { object: "list", has_more: false, data: account.webhooks.map((w) => ({ object: "webhook", ...w, status: "enabled" })) });
    if (path === "/webhooks" && method === "POST") {
      if (typeof input.endpoint !== "string" || !Array.isArray(input.events)) return send(response, ERROR(422, "validation_error", "Invalid webhook."));
      const webhook: MockWebhook = { id: randomUUID(), endpoint: input.endpoint, events: input.events as string[], signing_secret: `whsec_${randomBytes(24).toString("base64")}` };
      account.webhooks.push(webhook);
      return ok(response, { object: "webhook", id: webhook.id, signing_secret: webhook.signing_secret }, 201);
    }
    if ((m = /^\/webhooks\/([0-9a-f-]{36})$/.exec(path)) && method === "PATCH") {
      const webhook = account.webhooks.find((w) => w.id === m![1]);
      if (!webhook) return send(response, ERROR(404, "not_found", "Webhook not found"));
      if (input.events !== undefined && !Array.isArray(input.events)) return send(response, ERROR(422, "validation_error", "Invalid webhook."));
      if (Array.isArray(input.events)) webhook.events = input.events as string[];
      return ok(response, { object: "webhook", id: webhook.id });
    }
    if ((m = /^\/emails\/receiving\/([^/]+)$/.exec(path)) && method === "GET") {
      const fail = mock.failReceive.shift();
      if (fail) return send(response, fail);
      const email = account.received.find((e) => e.id === decodeURIComponent(m![1]!));
      if (!email) return send(response, ERROR(404, "not_found", "Email not found"));
      return ok(response, { object: "email", ...email, bcc: [], reply_to: [], received_for: [], attachments: [] });
    }
    if (isSend) {
      const from = typeof input.from === "string" ? input.from : "";
      const address = /<([^>]+)>$/.exec(from)?.[1] ?? from;
      const domain = address.slice(address.lastIndexOf("@") + 1);
      // the same key and body answers what the first answered; the same key with another body is refused (row 22)
      const raw = JSON.stringify(input);
      const earlier = idempotencyKey ? account.emails.find((e) => e.key === idempotencyKey) : undefined;
      if (earlier) return earlier.body === raw ? ok(response, { id: earlier.id }) : send(response, ERROR(409, "invalid_idempotent_request", "Same idempotency key used with a different request payload."));
      const fail = mock.failSend.shift();
      const record = () => {
        const email: MockEmail = {
          id: randomUUID(),
          from,
          to: Array.isArray(input.to) ? (input.to as string[]) : [String(input.to)],
          subject: String(input.subject ?? ""),
          text: String(input.text ?? ""),
          headers: (input.headers ?? {}) as Record<string, string>,
          ...(typeof input.reply_to === "string" && { reply_to: input.reply_to }),
          key: idempotencyKey,
          body: raw,
        };
        account.emails.push(email);
        return email;
      };
      if (fail) {
        if (fail.sent) record();
        return send(response, fail);
      }
      if (!account.domains.some((d) => d.name === domain && d.status === "verified")) {
        return send(response, ERROR(403, "validation_error", `The ${domain} domain is not verified. Please, add and verify your domain.`));
      }
      return ok(response, { id: record().id });
    }
    return send(response, ERROR(404, "not_found", "The requested endpoint does not exist."));
  }

  const server = (holder.server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  }));
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // an integration test's mock (port 0) points the app's Resend calls at itself until it is closed
  if (port === 0) {
    const before = process.env.RESEND_BASE_URL;
    process.env.RESEND_BASE_URL = mock.url;
    const close = mock.close;
    mock.close = async () => {
      if (before === undefined) delete process.env.RESEND_BASE_URL;
      else process.env.RESEND_BASE_URL = before;
      await close();
    };
  }
  return mock;
}
