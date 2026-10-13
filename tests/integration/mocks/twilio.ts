// A stand-in for the parts of Twilio's REST API the app uses (engine Task 27), so that no request goes to Twilio. The app reads
// TWILIO_BASE_URL at call time and puts Twilio's own paths after it (src/lib/connectors/twilio/client.ts), so this one server answers the
// three hosts: api.twilio.com (/2010-04-01/...), messaging.twilio.com (/v1/Services...) and pricing.twilio.com (/v1/PhoneNumbers/...).
// Paths, form bodies, answers and error bodies ({code, message, more_info, status}) are Twilio's, as task-27-verify.md records them:
//   GET  /2010-04-01/Accounts/{AC}.json                                   the account (status, type)
//   GET  /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers.json              the account's numbers
//   GET  /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers/{PN}.json         one number
//   POST /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers.json              buy one (PhoneNumber)
//   GET  /2010-04-01/Accounts/{AC}/AvailablePhoneNumbers/US/Local.json    search by AreaCode
//   POST /2010-04-01/Accounts/{AC}/Messages.json                          send (MessagingServiceSid, To, Body, StatusCallback)
//   GET  /2010-04-01/Accounts/{AC}/Messages/{SM}.json                     a message's status
//   GET|POST /v1/Services, GET|POST /v1/Services/{MG}, GET|POST /v1/Services/{MG}/PhoneNumbers   Messaging Services
//   GET  /v1/PhoneNumbers/Countries/US                                    the monthly price per number type
// Every request needs HTTP Basic auth with an account's SID and Auth Token (wrong: 401, code 20003); anything else is 404, so a wrong path
// fails a test. Integration tests: port 0, and TWILIO_BASE_URL points at the mock until it is closed. E2E: the spec passes
// TWILIO_MOCK_PORT, and the app was started with TWILIO_BASE_URL already set. Nothing here streams: every body is read whole and small.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type MockNumber = { sid: string; phone_number: string; friendly_name: string; sms_url: string; sms_application_sid: string };
export type MockService = { sid: string; friendly_name: string; inbound_request_url: string | null; use_inbound_webhook_on_number: boolean; numbers: string[] };
export type MockMessage = { sid: string; to: string; body: string; messaging_service_sid: string; status_callback: string; status: string };
export type MockAccount = {
  sid: string;
  token: string;
  status: "active" | "suspended" | "closed";
  type: "Trial" | "Full";
  numbers: MockNumber[];
  services: MockService[];
  messages: MockMessage[];
};
export type MockAnswer = { status: number; body?: unknown };

export type TwilioMock = {
  url: string;
  accounts: Map<string, MockAccount>;
  /** A new account with a fresh SID and Auth Token (32 hex characters each, Twilio's shape). */
  addAccount(options?: Partial<Pick<MockAccount, "status" | "type">>): MockAccount;
  /** A number already in the account (bought in Twilio's Console). */
  addNumber(account: MockAccount, e164: string, options?: Partial<Pick<MockNumber, "sms_url" | "sms_application_sid">>): MockNumber;
  /** What a local number search finds, in order. */
  available: { phone_number: string; friendly_name: string; address_requirements: string }[];
  /** The monthly price of a local number, as Twilio's Pricing API gives it. */
  localPrice: string;
  /** The Pricing API's answer status instead of 200 (401 or 403: it would not give the price to these credentials). */
  pricingStatus: number | null;
  /** The next answers for a send (Messages create) instead of accepting it, one per send, in order. */
  failSend: MockAnswer[];
  /** The next answers for a buy (IncomingPhoneNumbers create), one per buy, in order. */
  failBuy: MockAnswer[];
  /** The next answers for a Messaging Service create, one per create, in order. */
  failService: MockAnswer[];
  /** Every request: method, path, the account it was for and its form body. */
  requests: { method: string; path: string; account: string | null; form: Record<string, string> }[];
  close(): Promise<void>;
};

const hex = (bytes: number) => randomBytes(bytes).toString("hex");
const sid = (prefix: string) => `${prefix}${hex(16)}`;

async function readForm(request: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 65_536) break; // the app never sends more; a bound all the same
    chunks.push(chunk as Buffer);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}

export async function startTwilioMock({ port = 0 }: { port?: number } = {}): Promise<TwilioMock> {
  const holder: { server?: Server } = {};
  const mock: TwilioMock = {
    url: "",
    accounts: new Map(),
    addAccount({ status = "active", type = "Full" } = {}) {
      const account: MockAccount = { sid: `AC${hex(16)}`, token: hex(16), status, type, numbers: [], services: [], messages: [] };
      mock.accounts.set(account.sid, account);
      return account;
    },
    addNumber(account, e164, options = {}) {
      const number: MockNumber = { sid: sid("PN"), phone_number: e164, friendly_name: e164, sms_url: "", sms_application_sid: "", ...options };
      account.numbers.push(number);
      return number;
    },
    available: [{ phone_number: "+13125550142", friendly_name: "(312) 555-0142", address_requirements: "none" }],
    localPrice: "1.15",
    pricingStatus: null,
    failSend: [],
    failBuy: [],
    failService: [],
    requests: [],
    close: () => new Promise((resolve, reject) => holder.server!.close((error) => (error ? reject(error) : resolve()))),
  };

  const json = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const error = (response: ServerResponse, status: number, code: number, message: string) =>
    json(response, status, { code, message, more_info: `https://www.twilio.com/docs/errors/${code}`, status });
  const numberJson = (account: MockAccount, n: MockNumber) => ({ ...n, account_sid: account.sid, capabilities: { sms: true, mms: true, voice: true } });
  const serviceJson = (account: MockAccount, s: MockService) => ({
    sid: s.sid,
    friendly_name: s.friendly_name,
    inbound_request_url: s.inbound_request_url,
    use_inbound_webhook_on_number: s.use_inbound_webhook_on_number,
    account_sid: account.sid,
  });

  // The account named by Basic auth; null when the SID and token do not match one.
  const authOf = (request: IncomingMessage): MockAccount | null => {
    const encoded = /^Basic (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (!encoded) return null;
    const [user, token] = Buffer.from(encoded, "base64").toString("utf8").split(":");
    const account = mock.accounts.get(user ?? "");
    return account && account.token === token ? account : null;
  };

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", "http://mock");
    const path = url.pathname;
    const method = request.method ?? "GET";
    const form = method === "POST" ? await readForm(request) : {};
    const account = authOf(request);
    mock.requests.push({ method, path, account: account?.sid ?? null, form });
    if (!account) return error(response, 401, 20003, "Authenticate");
    const own = (p: string) => p.startsWith(`/2010-04-01/Accounts/${account.sid}`);
    const apiPath = /^\/2010-04-01\/Accounts\/(AC[0-9a-f]{32})(\.json|\/.*)$/.exec(path);
    if (apiPath && !own(path)) return error(response, 401, 20003, "Authenticate");
    const rest = apiPath?.[2] ?? null;
    let m: RegExpExecArray | null;

    if (rest === ".json" && method === "GET") {
      return json(response, 200, { sid: account.sid, friendly_name: "My first Twilio account", status: account.status, type: account.type });
    }
    // a suspended or closed account cannot do anything else (task-27-verify.md rows 20, 54: 20005 "Account not active")
    if (account.status !== "active") return error(response, 401, 20005, "Account not active");
    if (rest === "/IncomingPhoneNumbers.json" && method === "GET") {
      return json(response, 200, { incoming_phone_numbers: account.numbers.map((n) => numberJson(account, n)), next_page_uri: null, page_size: 1000 });
    }
    if (rest && (m = /^\/IncomingPhoneNumbers\/(PN[0-9a-f]{32})\.json$/.exec(rest)) && method === "GET") {
      const n = account.numbers.find((x) => x.sid === m![1]);
      return n ? json(response, 200, numberJson(account, n)) : error(response, 404, 20404, "The requested resource was not found");
    }
    if (rest === "/IncomingPhoneNumbers.json" && method === "POST") {
      const fail = mock.failBuy.shift();
      const found = mock.available.find((a) => a.phone_number === form.PhoneNumber);
      if (fail) {
        // a lost answer still buys the number at Twilio (the app cannot tell)
        if (fail.status >= 500 && found) mock.addNumber(account, found.phone_number);
        return json(response, fail.status, fail.body ?? {});
      }
      if (account.type === "Trial") return error(response, 400, 21404, "Trial accounts are allowed only one Twilio number");
      if (!found) return error(response, 400, 21422, "PhoneNumber is not available");
      mock.available = mock.available.filter((a) => a !== found);
      return json(response, 201, numberJson(account, mock.addNumber(account, found.phone_number)));
    }
    if (rest === "/AvailablePhoneNumbers/US/Local.json" && method === "GET") {
      const area = url.searchParams.get("AreaCode") ?? "";
      const noAddress = url.searchParams.get("ExcludeAllAddressRequired") === "true";
      const list = mock.available.filter((a) => a.phone_number.startsWith(`+1${area}`) && (!noAddress || a.address_requirements !== "any"));
      const size = Number(url.searchParams.get("PageSize") ?? 50);
      return json(response, 200, { available_phone_numbers: list.slice(0, size).map((a) => ({ ...a, iso_country: "US", capabilities: { SMS: true, MMS: true, voice: true } })) });
    }
    if (rest === "/Messages.json" && method === "POST") {
      const fail = mock.failSend.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      const service = account.services.find((s) => s.sid === form.MessagingServiceSid);
      if (!service) return error(response, 400, 21701, "The Messaging Service does not exist");
      if (service.numbers.length === 0) return error(response, 400, 21704, "The Messaging Service contains no phone numbers");
      const message: MockMessage = { sid: sid("SM"), to: form.To ?? "", body: form.Body ?? "", messaging_service_sid: service.sid, status_callback: form.StatusCallback ?? "", status: "accepted" };
      account.messages.push(message);
      return json(response, 201, { ...message, account_sid: account.sid });
    }
    if (rest && (m = /^\/Messages\/(SM[0-9a-f]{32})\.json$/.exec(rest)) && method === "GET") {
      const message = account.messages.find((x) => x.sid === m![1]);
      return message ? json(response, 200, { ...message, account_sid: account.sid, error_code: null }) : error(response, 404, 20404, "The requested resource was not found");
    }

    // Messaging Services (messaging.twilio.com)
    if (path === "/v1/Services" && method === "GET") {
      return json(response, 200, { services: account.services.map((s) => serviceJson(account, s)), meta: { next_page_url: null, page_size: 1000 } });
    }
    if (path === "/v1/Services" && method === "POST") {
      const fail = mock.failService.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      if (!form.FriendlyName) return error(response, 400, 20001, "Missing required parameter FriendlyName");
      const service: MockService = {
        sid: sid("MG"),
        friendly_name: form.FriendlyName,
        inbound_request_url: form.InboundRequestUrl ?? null,
        use_inbound_webhook_on_number: form.UseInboundWebhookOnNumber !== "false", // the docs' sample shows true when unset (row 24)
        numbers: [],
      };
      account.services.push(service);
      return json(response, 201, serviceJson(account, service));
    }
    if ((m = /^\/v1\/Services\/(MG[0-9a-f]{32})(\/PhoneNumbers)?$/.exec(path))) {
      const service = account.services.find((s) => s.sid === m![1]);
      if (!service) return error(response, 404, 20404, "The requested resource was not found");
      if (!m[2] && method === "GET") return json(response, 200, serviceJson(account, service));
      if (!m[2] && method === "POST") {
        if (form.InboundRequestUrl !== undefined) service.inbound_request_url = form.InboundRequestUrl;
        if (form.UseInboundWebhookOnNumber !== undefined) service.use_inbound_webhook_on_number = form.UseInboundWebhookOnNumber === "true";
        return json(response, 200, serviceJson(account, service));
      }
      const asSender = (n: MockNumber) => ({ sid: n.sid, phone_number: n.phone_number, service_sid: service.sid, account_sid: account.sid });
      if (method === "GET") return json(response, 200, { phone_numbers: account.numbers.filter((n) => service.numbers.includes(n.sid)).map(asSender), meta: { next_page_url: null } });
      const n = account.numbers.find((x) => x.sid === form.PhoneNumberSid);
      if (!n) return error(response, 404, 20404, "The requested resource was not found"); // not one of the account's numbers
      if (service.numbers.includes(n.sid)) return error(response, 409, 21710, "Phone Number is already in the Messaging Service");
      if (account.services.some((s) => s.numbers.includes(n.sid))) return error(response, 409, 21712, "A sender can belong to only one Messaging Service at a time");
      service.numbers.push(n.sid);
      return json(response, 201, asSender(n));
    }

    // Pricing (pricing.twilio.com)
    if (path === "/v1/PhoneNumbers/Countries/US" && method === "GET") {
      if (mock.pricingStatus) return error(response, mock.pricingStatus, 20003, "Authenticate");
      return json(response, 200, {
        country: "United States",
        iso_country: "US",
        price_unit: "USD",
        phone_number_prices: [
          { number_type: "local", base_price: mock.localPrice, current_price: mock.localPrice },
          { number_type: "toll free", base_price: "2.15", current_price: "2.15" },
        ],
      });
    }
    return error(response, 404, 20404, "The requested resource was not found");
  }

  const server = (holder.server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  }));
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // an integration test's mock (port 0) points the app's Twilio calls at itself until it is closed
  if (port === 0) {
    const before = process.env.TWILIO_BASE_URL;
    process.env.TWILIO_BASE_URL = mock.url;
    const close = mock.close;
    mock.close = async () => {
      if (before === undefined) delete process.env.TWILIO_BASE_URL;
      else process.env.TWILIO_BASE_URL = before;
      await close();
    };
  }
  return mock;
}
