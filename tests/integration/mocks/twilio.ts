// A stand-in for the parts of Twilio's REST API the app uses (engine Task 27), so that no request goes to Twilio. The app reads
// TWILIO_BASE_URL at call time and puts Twilio's own paths after it (src/lib/connectors/twilio/client.ts), so this one server answers the
// three hosts: api.twilio.com (/2010-04-01/...), messaging.twilio.com (/v1/Services...) and pricing.twilio.com (/v1/PhoneNumbers/...).
// Paths, form bodies, answers and error bodies ({code, message, more_info, status}) are Twilio's, as task-27-verify.md records them:
//   GET  /2010-04-01/Accounts/{AC}.json                                   the account (status, type)
//   GET  /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers.json              the account's numbers
//   GET  /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers/{PN}.json         one number
//   POST /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers/{PN}.json         its voice settings (VoiceUrl, VoiceMethod, VoiceFallbackUrl,
//                                                                         VoiceFallbackMethod, StatusCallback, StatusCallbackMethod; Task 83)
//                                                                         and its own SMS settings and apps (SmsUrl, SmsMethod, SmsFallbackUrl,
//                                                                         SmsFallbackMethod, SmsApplicationSid, VoiceApplicationSid; F2-O)
//   GET  /2010-04-01/Accounts/{AC}/Recordings/{RE}.mp3                    a voicemail's audio, only once it is completed (else 404; Task 83)
//   POST /2010-04-01/Accounts/{AC}/IncomingPhoneNumbers.json              buy one (PhoneNumber)
//   GET  /2010-04-01/Accounts/{AC}/AvailablePhoneNumbers/US/Local.json    search by AreaCode, or InLocality and InRegion (Task R4b-4)
//   POST /2010-04-01/Accounts/{AC}/Messages.json                          send (MessagingServiceSid, To, Body, StatusCallback; From from the
//                                                                         service's sender pool, else 21606)
//   GET  /2010-04-01/Accounts/{AC}/Messages/{SM}.json                     a message's status
//   POST /2010-04-01/Accounts/{AC}/Calls.json                             a call out (To, From: one of the account's numbers, else 21210; Url,
//                                                                         Method, StatusCallback, StatusCallbackMethod, Timeout; Task R4b-1)
//   POST /2010-04-01/Accounts/{AC}/Keys.json                              an API key (FriendlyName): sid SK…, and its secret, only here
//   GET|DELETE /2010-04-01/Accounts/{AC}/Keys/{SK}.json                   one key (never its secret); delete: 204 with no body
//   POST /2010-04-01/Accounts/{AC}/Applications.json                      a TwiML App (FriendlyName, VoiceUrl, VoiceMethod, StatusCallback,
//                                                                         StatusCallbackMethod): sid AP…
//   GET|DELETE /2010-04-01/Accounts/{AC}/Applications/{AP}.json           one app; delete: 204 with no body (Task R4b-2; the pages are in
//                                                                         task-r4b-2-report.md)
//   POST /2010-04-01/Accounts/{AC}/Applications/{AP}.json                 an app's update (VoiceUrl, VoiceMethod, StatusCallback,
//                                                                         StatusCallbackMethod; the fields not sent are kept): 200 with the app
//   GET|POST /v1/Services, GET|POST /v1/Services/{MG}, GET|POST /v1/Services/{MG}/PhoneNumbers   Messaging Services
//   DELETE /v1/Services/{MG}/PhoneNumbers/{PN}                            a number off the service (F2-O, a move back): 204 with no body
//   GET  /v1/Services/{MG}/PhoneNumbers/{PN}                              one sender of the service, 404 when it is not on it (F2-O round 2)
//   GET  /v1/PhoneNumbers/Countries/US                                    the monthly price per number type
//   GET|POST /v2/Services, POST /v2/Services/{GA}                         Intelligence Services (intelligence.twilio.com; Task R4b-3): UniqueName
//                                                                         unique per account (else 409, 20001), WebhookUrl, AutoTranscribe …
//   POST /v2/Transcripts                                                  one Transcript per Recording (ServiceSid, Channel {media_properties:
//                                                                         {source_sid}}, CustomerKey): GT…, status queued; a second one is 409
//   GET  /v2/Transcripts/{GT}, GET /v2/Transcripts/{GT}/Sentences         its status; its sentences (Redacted, PageSize, Page; meta.next_page_url)
//   GET  /v1/CustomerProfiles/{BU}                                        a Trust Hub customer profile (trusthub.twilio.com; Task 29)
//   GET  /v1/a2p/BrandRegistrations/{BN}                                  an A2P brand: status, identity_status, errors[] (Task 29)
//   GET  /v1/Services/{MG}/Compliance/Usa2p/{QE}                          an A2P campaign: campaign_status, errors[] (Task 29)
//   GET  /v1/Services/{MG}/Compliance/Usa2p                               the service's campaigns, {compliance: [...]} (F2-O: a shared service)
// A record made in the Console that the API does not return is simply not added (404). Any POST to Trust Hub, BrandRegistrations or Usa2p
// is recorded and refused, so a test can show none was made (EN123: every step is guided). GET /__site?url=<address> (no auth) is the
// business's own website for the A2P review (A2P_SITE_BASE_URL points there in tests): mock.sites holds each page.
// Every request needs HTTP Basic auth with an account's SID and Auth Token (wrong: 401, code 20003); anything else is 404, so a wrong path
// fails a test. Integration tests: port 0, and TWILIO_BASE_URL points at the mock until it is closed. E2E: the spec passes
// TWILIO_MOCK_PORT, and the app was started with TWILIO_BASE_URL already set. Nothing here streams: every body is read whole and small.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type MockNumber = {
  sid: string;
  phone_number: string;
  friendly_name: string;
  sms_url: string;
  sms_method: string;
  sms_fallback_url: string;
  sms_fallback_method: string;
  sms_application_sid: string;
  // voice (Task 83; task-83-verify.md rows 50-52): what answers the number's calls; an app or a trunk takes precedence over voice_url
  voice_url: string;
  voice_method: string;
  voice_fallback_url: string;
  voice_fallback_method: string;
  status_callback: string;
  status_callback_method: string;
  voice_application_sid: string;
  trunk_sid: string;
};
export type MockService = { sid: string; friendly_name: string; inbound_request_url: string | null; use_inbound_webhook_on_number: boolean; numbers: string[] };
// from: the number the send asked for (Task R4a-2), null when the service picked
export type MockMessage = { sid: string; to: string; body: string; messaging_service_sid: string; status_callback: string; status: string; from: string | null };
// a call out the app asked for (Task R4b-1): the form as Twilio got it
export type MockCall = { sid: string; to: string; from: string; url: string; method: string; status_callback: string; status_callback_method: string; timeout: string };
// Task R4b-2: an API key and a TwiML App the app made in the account (calls in the browser)
export type MockKey = { sid: string; secret: string; friendly_name: string };
export type MockApp = { sid: string; friendly_name: string; voice_url: string; voice_method: string; status_callback: string; status_callback_method: string };
// Task R4b-3: an Intelligence Service and the Transcripts made in it (Conversation Intelligence); a test sets a transcript's sentences and status
export type MockIntelligence = { sid: string; unique_name: string; friendly_name: string; webhook_url: string; webhook_http_method: string; auto_transcribe: string; auto_redaction: string; language_code: string };
export type MockSentence = { sentence_index: number; media_channel: number; transcript: string };
export type MockTranscript = { sid: string; service_sid: string; source_sid: string; customer_key: string; status: string; sentences: MockSentence[]; redacted: boolean[] };
export type MockAccount = {
  sid: string;
  token: string;
  status: "active" | "suspended" | "closed";
  type: "Trial" | "Full";
  numbers: MockNumber[];
  services: MockService[];
  messages: MockMessage[];
  calls: MockCall[];
  keys: MockKey[];
  apps: MockApp[];
  intelligence: MockIntelligence[];
  transcripts: MockTranscript[];
  profiles: { sid: string; status: string }[];
  brands: MockBrand[];
  campaigns: MockCampaign[];
};
// `sold` (Task R4b-4 fix round 1, m1): a buy that Twilio completes although this answer says otherwise (a sale the app did not see)
export type MockAnswer = { status: number; body?: unknown; sold?: boolean };
export type MockA2pError = { error_code: number; description: string };
export type MockBrand = { sid: string; status: string; identity_status: string; brand_type: string; errors: MockA2pError[] };
export type MockCampaign = { service: string; sid: string; campaign_status: string; errors: MockA2pError[] };
// Twilio's one campaign SID per Messaging Service (task-29-verify.md row 10)
export const CAMPAIGN_SID = "QE2c6890da8086d771620e9b13fadeba0b";

export type TwilioMock = {
  url: string;
  accounts: Map<string, MockAccount>;
  /** A new account with a fresh SID and Auth Token (32 hex characters each, Twilio's shape). */
  addAccount(options?: Partial<Pick<MockAccount, "status" | "type">>): MockAccount;
  /** A number already in the account (bought in Twilio's Console). */
  addNumber(account: MockAccount, e164: string, options?: Partial<Omit<MockNumber, "sid" | "phone_number">>): MockNumber;
  /** What a local number search finds, in order. */
  available: { phone_number: string; friendly_name: string; address_requirements: string; locality?: string; region?: string }[];
  /** The monthly price of a local number, as Twilio's Pricing API gives it. */
  localPrice: string;
  /** The Pricing API's answer status instead of 200 (401 or 403: it would not give the price to these credentials). */
  pricingStatus: number | null;
  /** The next answers for a send (Messages create) instead of accepting it, one per send, in order. */
  failSend: MockAnswer[];
  /** The next answers for a call out (Calls create) instead of placing it, one per call, in order (Task R4b-1). */
  failCall: MockAnswer[];
  /** The next answers for a buy (IncomingPhoneNumbers create), one per buy, in order. */
  failBuy: MockAnswer[];
  /** The next answers for a Messaging Service create, one per create, in order. */
  failService: MockAnswer[];
  /** The next answers for a TwiML App create, one per create, in order (Task R4b-2). */
  failApp: MockAnswer[];
  /** The next answers for a Transcript create, one per create, in order (Task R4b-3). */
  failTranscript: MockAnswer[];
  /** Sentences per page of a transcript's Sentences (Task R4b-3; Twilio's PageSize when the app's is larger). */
  sentencePage: number;
  /** A2P records the API returns (made in the Console), Task 29. */
  addProfile(account: MockAccount): string;
  addBrand(account: MockAccount, options?: Partial<Omit<MockBrand, "sid">>): MockBrand;
  addCampaign(account: MockAccount, service: string, options?: Partial<Omit<MockCampaign, "sid" | "service">>): MockCampaign;
  /** The business's website pages by address: their status, body and redirect (Task 29's review). An address not here does not answer. */
  sites: Map<string, { status: number; body?: string; location?: string }>;
  /** Voicemail recordings by RE id: the account that holds each, its status and its audio (Task 83). */
  recordings: Map<string, { account: string; status: string; body: Buffer }>;
  /** When set, adding a number to a Messaging Service changes its voice_url to this (to show the app reads it back, EN143). */
  voiceOnAttach: string | null;
  /** F2-O fix round 1: the next answers for a number's update (IncomingPhoneNumbers/{PN} POST) instead of applying it, in order; null
   *  applies that one as usual (fix round 2: a later update fails, an earlier one goes). */
  failNumberUpdate: (MockAnswer | null)[];
  /** F2-O fix round 1 (review m7b): an empty SmsApplicationSid or VoiceApplicationSid leaves the app in place, as if Twilio ignored it. */
  keepAppOnEmpty: boolean;
  /** F2-O fix round 1 (review m3): at most this many numbers in one page of a service's PhoneNumbers (Twilio pages; the app reads one). */
  servicePage: number;
  /** Every request: method, path, the account it was for and its form body. */
  requests: { method: string; path: string; account: string | null; form: Record<string, string>; query?: URLSearchParams }[];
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
      const account: MockAccount = { sid: `AC${hex(16)}`, token: hex(16), status, type, numbers: [], services: [], messages: [], calls: [], keys: [], apps: [], intelligence: [], transcripts: [], profiles: [], brands: [], campaigns: [] };
      mock.accounts.set(account.sid, account);
      return account;
    },
    addNumber(account, e164, options = {}) {
      const number: MockNumber = {
        sid: sid("PN"),
        phone_number: e164,
        friendly_name: e164,
        sms_url: "",
        sms_method: "POST",
        sms_fallback_url: "",
        sms_fallback_method: "POST",
        sms_application_sid: "",
        voice_url: "",
        voice_method: "POST",
        voice_fallback_url: "",
        voice_fallback_method: "POST",
        status_callback: "",
        status_callback_method: "POST",
        voice_application_sid: "",
        trunk_sid: "",
        ...options,
      };
      account.numbers.push(number);
      return number;
    },
    addProfile(account) {
      const profile = { sid: sid("BU"), status: "in-review" };
      account.profiles.push(profile);
      return profile.sid;
    },
    addBrand(account, options = {}) {
      const brand: MockBrand = { sid: sid("BN"), status: "IN_REVIEW", identity_status: "UNVERIFIED", brand_type: "STANDARD", errors: [], ...options };
      account.brands.push(brand);
      return brand;
    },
    addCampaign(account, service, options = {}) {
      const campaign: MockCampaign = { service, sid: CAMPAIGN_SID, campaign_status: "IN_PROGRESS", errors: [], ...options };
      account.campaigns.push(campaign);
      return campaign;
    },
    sites: new Map(),
    available: [{ phone_number: "+13125550142", friendly_name: "(312) 555-0142", address_requirements: "none" }],
    localPrice: "1.15",
    pricingStatus: null,
    failSend: [],
    failCall: [],
    failBuy: [],
    failService: [],
    failApp: [],
    failTranscript: [],
    sentencePage: 5000,
    recordings: new Map(),
    voiceOnAttach: null,
    failNumberUpdate: [],
    keepAppOnEmpty: false,
    servicePage: 1000,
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
    // the business's own website (Task 29), no auth: an address with no page does not answer (599)
    if (path === "/__site" && method === "GET") {
      const page = mock.sites.get(url.searchParams.get("url") ?? "");
      if (!page) return void (response.writeHead(599), response.end());
      response.writeHead(page.status, { "content-type": "text/html", ...(page.location && { location: page.location }) });
      return void response.end(page.body ?? "");
    }
    const account = authOf(request);
    mock.requests.push({ method, path, account: account?.sid ?? null, form, query: url.searchParams });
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
      const only = url.searchParams.get("PhoneNumber"); // Task R4b-4: one number of the account, by its E.164
      const listed = account.numbers.filter((n) => !only || n.phone_number === only);
      return json(response, 200, { incoming_phone_numbers: listed.map((n) => numberJson(account, n)), next_page_uri: null, page_size: 1000 });
    }
    if (rest && (m = /^\/IncomingPhoneNumbers\/(PN[0-9a-f]{32})\.json$/.exec(rest)) && method === "GET") {
      const n = account.numbers.find((x) => x.sid === m![1]);
      return n ? json(response, 200, numberJson(account, n)) : error(response, 404, 20404, "The requested resource was not found");
    }
    if (rest && (m = /^\/IncomingPhoneNumbers\/(PN[0-9a-f]{32})\.json$/.exec(rest)) && method === "POST") {
      const n = account.numbers.find((x) => x.sid === m![1]);
      if (!n) return error(response, 404, 20404, "The requested resource was not found");
      const fail = mock.failNumberUpdate.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      if (mock.keepAppOnEmpty) for (const app of ["SmsApplicationSid", "VoiceApplicationSid"]) if (form[app] === "") delete form[app];
      const fields = {
        VoiceUrl: "voice_url",
        VoiceMethod: "voice_method",
        VoiceFallbackUrl: "voice_fallback_url",
        VoiceFallbackMethod: "voice_fallback_method",
        StatusCallback: "status_callback",
        StatusCallbackMethod: "status_callback_method",
        SmsUrl: "sms_url",
        SmsMethod: "sms_method",
        SmsFallbackUrl: "sms_fallback_url",
        SmsFallbackMethod: "sms_fallback_method",
        SmsApplicationSid: "sms_application_sid",
        VoiceApplicationSid: "voice_application_sid",
      } as const;
      for (const [param, key] of Object.entries(fields)) if (form[param] !== undefined) n[key] = form[param]!;
      return json(response, 200, numberJson(account, n));
    }
    if (rest && (m = /^\/Recordings\/(RE[0-9a-f]{32})\.mp3$/.exec(rest)) && method === "GET") {
      const recording = mock.recordings.get(m[1]!);
      // media only for a completed recording of this account (task-83-verify.md rows 29, 60)
      if (!recording || recording.account !== account.sid || recording.status !== "completed") return error(response, 404, 20404, "The requested resource was not found");
      response.writeHead(200, { "content-type": "audio/mpeg", "content-length": String(recording.body.length) });
      return void response.end(recording.body);
    }
    if (rest === "/IncomingPhoneNumbers.json" && method === "POST") {
      const fail = mock.failBuy.shift();
      const found = mock.available.find((a) => a.phone_number === form.PhoneNumber);
      if (fail) {
        // a lost answer still buys the number at Twilio (the app cannot tell)
        if ((fail.status >= 500 || fail.sold) && found) mock.addNumber(account, found.phone_number);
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
      const locality = url.searchParams.get("InLocality");
      const region = url.searchParams.get("InRegion");
      const list = mock.available.filter(
        (a) =>
          a.phone_number.startsWith(`+1${area}`) &&
          (!noAddress || a.address_requirements !== "any") &&
          (!locality || a.locality?.toLowerCase() === locality.toLowerCase()) &&
          (!region || a.region === region),
      );
      const size = Number(url.searchParams.get("PageSize") ?? 50);
      return json(response, 200, { available_phone_numbers: list.slice(0, size).map((a) => ({ ...a, iso_country: "US", capabilities: { SMS: true, MMS: true, voice: true } })) });
    }
    if (rest === "/Messages.json" && method === "POST") {
      const fail = mock.failSend.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      const service = account.services.find((s) => s.sid === form.MessagingServiceSid);
      if (!service) return error(response, 400, 21701, "The Messaging Service does not exist");
      if (service.numbers.length === 0) return error(response, 400, 21704, "The Messaging Service contains no phone numbers");
      const pool = account.numbers.filter((n) => service.numbers.includes(n.sid)).map((n) => n.phone_number);
      if (form.From && !pool.includes(form.From)) return error(response, 400, 21606, "The From phone number is not a valid, SMS-capable inbound phone number or short code for your account.");
      const message: MockMessage = { sid: sid("SM"), to: form.To ?? "", body: form.Body ?? "", messaging_service_sid: service.sid, status_callback: form.StatusCallback ?? "", status: "accepted", from: form.From ?? null };
      account.messages.push(message);
      return json(response, 201, { ...message, account_sid: account.sid });
    }
    if (rest === "/Calls.json" && method === "POST") {
      const fail = mock.failCall.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      if (!form.To) return error(response, 400, 21201, "No 'To' number is specified");
      if (!account.numbers.some((n) => n.phone_number === form.From)) return error(response, 400, 21210, "'From' phone number not verified");
      if (!/^https?:\/\//.test(form.Url ?? "")) return error(response, 400, 21205, "Url is not a valid URL");
      const call: MockCall = {
        sid: sid("CA"),
        to: form.To,
        from: form.From!,
        url: form.Url!,
        method: form.Method ?? "POST",
        status_callback: form.StatusCallback ?? "",
        status_callback_method: form.StatusCallbackMethod ?? "POST",
        timeout: form.Timeout ?? "60",
      };
      account.calls.push(call);
      return json(response, 201, { sid: call.sid, to: call.to, from: call.from, status: "queued", direction: "outbound-api", account_sid: account.sid });
    }
    if (rest === "/Keys.json" && method === "POST") {
      const key: MockKey = { sid: sid("SK"), secret: hex(16), friendly_name: form.FriendlyName ?? "" };
      account.keys.push(key);
      return json(response, 201, { ...key, date_created: new Date().toUTCString(), date_updated: new Date().toUTCString() });
    }
    if (rest === "/Applications.json" && method === "POST") {
      const fail = mock.failApp.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      const app: MockApp = {
        sid: sid("AP"),
        friendly_name: form.FriendlyName ?? "",
        voice_url: form.VoiceUrl ?? "",
        voice_method: form.VoiceMethod ?? "POST",
        status_callback: form.StatusCallback ?? "",
        status_callback_method: form.StatusCallbackMethod ?? "POST",
      };
      account.apps.push(app);
      return json(response, 201, { ...app, account_sid: account.sid });
    }
    if (rest && (m = /^\/Applications\/(AP[0-9a-f]{32})\.json$/.exec(rest)) && method === "POST") {
      const app = account.apps.find((x) => x.sid === m![1]);
      if (!app) return error(response, 404, 20404, "The requested resource was not found");
      if (form.VoiceUrl !== undefined) app.voice_url = form.VoiceUrl;
      if (form.VoiceMethod !== undefined) app.voice_method = form.VoiceMethod;
      if (form.StatusCallback !== undefined) app.status_callback = form.StatusCallback;
      if (form.StatusCallbackMethod !== undefined) app.status_callback_method = form.StatusCallbackMethod;
      return json(response, 200, { ...app, account_sid: account.sid });
    }
    if (rest && (m = /^\/(Keys|Applications)\/((?:SK|AP)[0-9a-f]{32})\.json$/.exec(rest)) && (method === "GET" || method === "DELETE")) {
      const list: { sid: string }[] = m[1] === "Keys" ? account.keys : account.apps;
      const found = list.find((x) => x.sid === m![2]);
      if (!found) return error(response, 404, 20404, "The requested resource was not found");
      if (method === "DELETE") {
        list.splice(list.indexOf(found), 1);
        return void (response.writeHead(204), response.end());
      }
      return json(response, 200, { ...found, secret: undefined, account_sid: account.sid }); // a key's secret is never shown again
    }
    if (rest && (m = /^\/Messages\/(SM[0-9a-f]{32})\.json$/.exec(rest)) && method === "GET") {
      const message = account.messages.find((x) => x.sid === m![1]);
      return message ? json(response, 200, { ...message, account_sid: account.sid, error_code: null }) : error(response, 404, 20404, "The requested resource was not found");
    }

    // Intelligence (intelligence.twilio.com, Task R4b-3): Services, Transcripts and their Sentences
    if (path === "/v2/Services" && method === "GET") {
      return json(response, 200, { services: account.intelligence.map((x) => ({ ...x, account_sid: account.sid })), meta: { next_page_url: null, key: "services" } });
    }
    if (path === "/v2/Services" && method === "POST") {
      if (!form.UniqueName) return error(response, 400, 20001, "Missing required parameter UniqueName");
      if (account.intelligence.some((x) => x.unique_name === form.UniqueName)) return error(response, 409, 20001, "UniqueName already exists");
      const service: MockIntelligence = {
        sid: sid("GA"),
        unique_name: form.UniqueName,
        friendly_name: form.FriendlyName ?? "",
        webhook_url: form.WebhookUrl ?? "",
        webhook_http_method: form.WebhookHttpMethod ?? "",
        auto_transcribe: form.AutoTranscribe ?? "",
        auto_redaction: form.AutoRedaction ?? "",
        language_code: form.LanguageCode ?? "en-US",
      };
      account.intelligence.push(service);
      return json(response, 201, { ...service, account_sid: account.sid });
    }
    if ((m = /^\/v2\/Services\/(GA[0-9a-f]{32})$/.exec(path)) && method === "POST") {
      const service = account.intelligence.find((x) => x.sid === m![1]);
      if (!service) return error(response, 404, 20404, "The requested resource was not found");
      if (form.WebhookUrl !== undefined) service.webhook_url = form.WebhookUrl;
      if (form.WebhookHttpMethod !== undefined) service.webhook_http_method = form.WebhookHttpMethod;
      if (form.AutoTranscribe !== undefined) service.auto_transcribe = form.AutoTranscribe;
      if (form.AutoRedaction !== undefined) service.auto_redaction = form.AutoRedaction;
      return json(response, 200, { ...service, account_sid: account.sid });
    }
    if (path === "/v2/Transcripts" && method === "POST") {
      const fail = mock.failTranscript.shift();
      if (fail) return json(response, fail.status, fail.body ?? {});
      if (!account.intelligence.some((x) => x.sid === form.ServiceSid)) return error(response, 404, 20404, "The requested resource was not found");
      let channel: { media_properties?: { source_sid?: string } } = {};
      try {
        channel = JSON.parse(form.Channel ?? "") as typeof channel;
      } catch {
        return error(response, 400, 20001, "Invalid parameter Channel");
      }
      const source = channel.media_properties?.source_sid ?? "";
      if (!/^RE[0-9a-f]{32}$/.test(source)) return error(response, 400, 20001, "Invalid source_sid");
      if (account.transcripts.some((x) => x.source_sid === source)) return error(response, 409, 20001, "A Transcript already exists for this Recording");
      const transcript: MockTranscript = { sid: sid("GT"), service_sid: form.ServiceSid!, source_sid: source, customer_key: form.CustomerKey ?? "", status: "queued", sentences: [], redacted: [] };
      account.transcripts.push(transcript);
      return json(response, 201, { sid: transcript.sid, service_sid: transcript.service_sid, status: transcript.status, customer_key: transcript.customer_key, account_sid: account.sid });
    }
    if ((m = /^\/v2\/Transcripts\/(GT[0-9a-f]{32})(\/Sentences)?$/.exec(path)) && method === "GET") {
      const transcript = account.transcripts.find((x) => x.sid === m![1]);
      if (!transcript) return error(response, 404, 20404, "The requested resource was not found");
      if (!m[2]) return json(response, 200, { sid: transcript.sid, service_sid: transcript.service_sid, status: transcript.status, customer_key: transcript.customer_key, account_sid: account.sid });
      const size = Math.min(Number(url.searchParams.get("PageSize") ?? 50), mock.sentencePage);
      const page = Number(url.searchParams.get("Page") ?? 0);
      transcript.redacted.push(url.searchParams.get("Redacted") !== "false");
      const sentences = transcript.sentences.slice(page * size, (page + 1) * size);
      const more = (page + 1) * size < transcript.sentences.length;
      const next = more ? `https://intelligence.twilio.com/v2/Transcripts/${transcript.sid}/Sentences?PageSize=${size}&Page=${page + 1}&Redacted=true` : null;
      return json(response, 200, { sentences, meta: { next_page_url: next, key: "sentences", page, page_size: size } });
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
    if ((m = /^\/v1\/Services\/(MG[0-9a-f]{32})\/PhoneNumbers\/(PN[0-9a-f]{32})$/.exec(path)) && method === "GET") {
      const service = account.services.find((s) => s.sid === m![1]);
      const n = account.numbers.find((x) => x.sid === m![2]);
      if (!service || !n || !service.numbers.includes(n.sid)) return error(response, 404, 20404, "The requested resource was not found");
      return json(response, 200, { sid: n.sid, phone_number: n.phone_number, service_sid: service.sid, account_sid: account.sid });
    }
    if ((m = /^\/v1\/Services\/(MG[0-9a-f]{32})\/PhoneNumbers\/(PN[0-9a-f]{32})$/.exec(path)) && method === "DELETE") {
      const service = account.services.find((s) => s.sid === m![1]);
      if (!service || !service.numbers.includes(m[2]!)) return error(response, 404, 20404, "The requested resource was not found");
      service.numbers = service.numbers.filter((n) => n !== m![2]);
      return void (response.writeHead(204), response.end());
    }
    if ((m = /^\/v1\/Services\/(MG[0-9a-f]{32})\/Compliance\/Usa2p$/.exec(path)) && method === "GET") {
      if (!account.services.some((s) => s.sid === m![1])) return error(response, 404, 20404, "The requested resource was not found");
      const compliance = account.campaigns.filter((c) => c.service === m![1]).map((c) => ({ sid: c.sid, messaging_service_sid: c.service, campaign_status: c.campaign_status, errors: c.errors, account_sid: account.sid }));
      return json(response, 200, { compliance, meta: { next_page_url: null, key: "compliance" } });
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
      if (method === "GET") {
        const page = account.numbers.filter((n) => service.numbers.includes(n.sid)).map(asSender);
        return json(response, 200, { phone_numbers: page.slice(0, mock.servicePage), meta: { next_page_url: page.length > mock.servicePage ? "next" : null } });
      }
      const n = account.numbers.find((x) => x.sid === form.PhoneNumberSid);
      if (!n) return error(response, 404, 20404, "The requested resource was not found"); // not one of the account's numbers
      if (service.numbers.includes(n.sid)) return error(response, 409, 21710, "Phone Number is already in the Messaging Service");
      if (account.services.some((s) => s.numbers.includes(n.sid))) return error(response, 409, 21712, "A sender can belong to only one Messaging Service at a time");
      service.numbers.push(n.sid);
      if (mock.voiceOnAttach !== null) n.voice_url = mock.voiceOnAttach;
      return json(response, 201, asSender(n));
    }

    // A2P (Task 29): status reads only; a create is recorded and refused (EN123: no step is filed by API)
    if (/^\/v1\/(CustomerProfiles|a2p\/BrandRegistrations)|\/Compliance\/Usa2p/.test(path) && method !== "GET") return error(response, 400, 20001, "Not filed by API in this mock");
    if ((m = /^\/v1\/CustomerProfiles\/(BU[0-9a-f]{32})$/.exec(path))) {
      const profile = account.profiles.find((p) => p.sid === m![1]);
      return profile ? json(response, 200, { ...profile, account_sid: account.sid }) : error(response, 404, 20404, "The requested resource was not found");
    }
    if ((m = /^\/v1\/a2p\/BrandRegistrations\/(BN[0-9a-f]{32})$/.exec(path))) {
      const brand = account.brands.find((b) => b.sid === m![1]);
      return brand ? json(response, 200, { ...brand, account_sid: account.sid }) : error(response, 404, 20404, "The requested resource was not found");
    }
    if ((m = /^\/v1\/Services\/(MG[0-9a-f]{32})\/Compliance\/Usa2p\/(QE[0-9a-f]{32})$/.exec(path))) {
      const campaign = account.campaigns.find((c) => c.service === m![1] && c.sid === m![2]);
      return campaign
        ? json(response, 200, { sid: campaign.sid, messaging_service_sid: campaign.service, campaign_status: campaign.campaign_status, errors: campaign.errors, account_sid: account.sid })
        : error(response, 404, 20404, "The requested resource was not found");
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
