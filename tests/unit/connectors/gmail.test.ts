// Sending through the client's own Gmail (engine Task 21): the RFC 2822 message Gmail's users.messages.send takes in `raw`, the sender
// that reads the client's Google connection and sends as its account, and Gmail's errors as codes (task-21-verify.md rows 1-2, 30-35).
// No test reaches Google: fetch is replaced, and every address is checked before anything is answered.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { classify, PERMANENT_CODES, ProviderError } from "@/lib/automation/errors";
import { emailSenderFor, senderDetails } from "@/lib/connectors/email";
import { buildMime, GMAIL_MAX_RAW, gmailSender } from "@/lib/connectors/google/gmail";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const FROM = "owner@client.example.test";
const BASE = "http://google.mock.test";
const REFRESH = "1//unit-refresh-token-do-not-log";
const ACCESS = "ya29.unit-access-token-do-not-log";

// The message as Gmail would read it: base64url back to text, headers (unfolded) and the body decoded from base64.
function parse(raw: string) {
  expect(raw).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, no padding, no line breaks
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const [head = "", body = ""] = text.split("\r\n\r\n");
  expect(head).not.toMatch(/(?<!\r)\n/); // CRLF only
  const unfolded = head.replace(/\r\n[ \t]/g, " ");
  const headers = unfolded.split("\r\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()] as const);
  return { text, head, headers, body: Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), bodyLines: body.split("\r\n") };
}
const values = (headers: readonly (readonly [string, string])[], name: string) => headers.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, v]) => v);

// RFC 2047 "B" words back to text, as a mail reader does.
const decodeWords = (value: string) =>
  value.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=\s*/g, (_m, b64: string) => `\u0000${b64}\u0000`)
    .split("\u0000")
    .reduce<{ out: string; bytes: Buffer[] }>((acc, part, i) => (i % 2 === 1 ? { out: acc.out, bytes: [...acc.bytes, Buffer.from(part, "base64")] } : { out: acc.out + Buffer.concat(acc.bytes).toString("utf8") + part, bytes: [] }), { out: "", bytes: [] }).out;

test("buildMime encodes a non-ASCII subject and base64url-encodes the message", () => {
  const subject = "Olá Zoë — your visit on Tuesday is confirmed 🎉 see you soon, and thanks again for choosing Café Ñandú";
  const body = "Hi Zoë,\n\nSee you Tuesday. 🎉\n" + "Long line ".repeat(30);
  const parsed = parse(buildMime({ from: FROM, to: "zoe@example.test", subject, body }));
  expect(values(parsed.headers, "From")).toEqual([FROM]);
  expect(values(parsed.headers, "To")).toEqual(["zoe@example.test"]);
  expect(values(parsed.headers, "MIME-Version")).toEqual(["1.0"]);
  expect(values(parsed.headers, "Content-Type")).toEqual(['text/plain; charset="UTF-8"']);
  expect(values(parsed.headers, "Content-Transfer-Encoding")).toEqual(["base64"]);
  expect(values(parsed.headers, "Date")).toHaveLength(1);
  expect(Date.parse(values(parsed.headers, "Date")[0]!)).not.toBeNaN();
  expect(values(parsed.headers, "Message-ID")[0]).toMatch(/^<[A-Za-z0-9-]+@client\.example\.test>$/);
  // the subject: encoded words of at most 75 characters each, folded, never splitting a character, decoding back to the text
  const rawSubject = /\r\nSubject:((?:.|\r\n[ \t])*)/.exec(parsed.head)![1]!;
  for (const word of rawSubject.match(/=\?[^?]+\?B\?[^?]*\?=/g)!) expect(word.length).toBeLessThanOrEqual(75);
  for (const line of parsed.head.split("\r\n")) expect(line.length).toBeLessThanOrEqual(78);
  expect(decodeWords(values(parsed.headers, "Subject")[0]!)).toBe(subject);
  // the body: UTF-8 in base64, lines of at most 76 characters, back to the text exactly (CRLF line ends)
  expect(parsed.body).toBe(body.replace(/\n/g, "\r\n"));
  for (const line of parsed.bodyLines) expect(line.length).toBeLessThanOrEqual(76);
  // an ASCII subject stays as written
  expect(values(parse(buildMime({ from: FROM, to: "a@example.test", subject: "Your visit", body: "x" })).headers, "Subject")).toEqual(["Your visit"]);
});

test("the composer's CC and BCC (Task R4a-2): one line each, every address checked", () => {
  const parsed = parse(buildMime({ from: FROM, to: "a@example.test", subject: "S", body: "x", cc: ["b@example.test", "c@example.test"], bcc: ["d@example.test"] }));
  expect(values(parsed.headers, "Cc")).toEqual(["b@example.test, c@example.test"]);
  expect(values(parsed.headers, "Bcc")).toEqual(["d@example.test"]);
  expect(values(parse(buildMime({ from: FROM, to: "a@example.test", subject: "S", body: "x" })).headers, "Cc")).toEqual([]);
  const injected = ["b@example.test", "Bcc: e@x.test"].join(String.fromCharCode(13, 10));
  expect(() => buildMime({ from: FROM, to: "a@example.test", subject: "S", body: "x", cc: [injected] })).toThrow();
  expect(() => buildMime({ from: FROM, to: "a@example.test", subject: "S", body: "x", bcc: ["no"] })).toThrow();
});

test("marketing mail carries List-Unsubscribe and List-Unsubscribe-Post", () => {
  const url = "https://app.example.test/u/eyJjIjo3LCJrIjo0Mn0.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const headers = { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  const parsed = parse(buildMime({ from: FROM, to: "zoe@example.test", subject: "Spring offer", body: `Hello\n\nUnsubscribe: ${url}`, headers }));
  expect(values(parsed.headers, "List-Unsubscribe")).toEqual([`<${url}>`]);
  expect(values(parsed.headers, "List-Unsubscribe-Post")).toEqual(["List-Unsubscribe=One-Click"]);
  // transactional mail has neither
  const plain = parse(buildMime({ from: FROM, to: "zoe@example.test", subject: "Receipt", body: "Thanks" }));
  expect(values(plain.headers, "List-Unsubscribe")).toEqual([]);
  expect(values(plain.headers, "List-Unsubscribe-Post")).toEqual([]);
});

test("buildMime refuses header injection and a second From, To or Subject", () => {
  const base = { from: FROM, to: "zoe@example.test", subject: "Hi", body: "x" };
  expect(() => buildMime({ ...base, to: "zoe@example.test\r\nBcc: all@example.test" })).toThrow();
  expect(() => buildMime({ ...base, from: "a@example.test, b@example.test" })).toThrow();
  expect(() => buildMime({ ...base, subject: "Hi\r\nBcc: all@example.test" })).toThrow();
  expect(() => buildMime({ ...base, headers: { "List-Unsubscribe": "<https://x.test>\r\nBcc: all@example.test" } })).toThrow();
  expect(() => buildMime({ ...base, headers: { "Bad Name": "x" } })).toThrow();
  for (const name of ["From", "to", "SUBJECT", "Bcc", "Cc", "Date", "Message-ID", "Content-Type", "MIME-Version"]) expect(() => buildMime({ ...base, headers: { [name]: "x" } }), name).toThrow();
});

// ---------------------------------------------------------------- the sender

type Connection = Pick<Tables<"connections">, "status" | "scopes" | "account_ref" | "vault_secret_name">;
const connected: Connection = { status: "connected", scopes: [GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.calendar], account_ref: FROM, vault_secret_name: "conn_google_7" };

// A client's database as the engine hands it to a step: its Google connection row and the refresh token Vault keeps for it.
function clientDb(connection: Connection | null) {
  const db = {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: connection, error: null }) }) }),
    rpc: async () => ({ data: REFRESH, error: null }),
  };
  return db as unknown as ScopedDb;
}

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
// Google: the token endpoint answers an access token, Gmail's send answers `gmail` (a status and a body).
function google(gmail: { status: number; body: unknown } = { status: 200, body: { id: "18c0ffee", threadId: "18c0ffee", labelIds: ["SENT"] } }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url) === `${BASE}/token`) return Response.json({ access_token: ACCESS, expires_in: 3599, token_type: "Bearer" });
      if (String(url) === `${BASE}/gmail/v1/users/me/messages/send`) return new Response(JSON.stringify(gmail.body), { status: gmail.status, headers: { "content-type": "application/json" } });
      return new Response("not found", { status: 404 });
    }),
  );
}
const sends = () => calls.filter((c) => c.url.endsWith("/messages/send"));
let clientNo = 100;
const input = (over: Partial<Parameters<ReturnType<typeof gmailSender>["send"]>[0]> = {}) => ({ clientId: clientNo, to: "zoe@example.test", subject: "Your visit", body: "See you.", ...over });

beforeEach(() => {
  calls = [];
  clientNo += 1; // each test its own mailbox (the per-mailbox minute count)
  vi.stubEnv("GOOGLE_BASE_URL", BASE);
  vi.stubEnv("GOOGLE_CLIENT_ID", "unit-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "unit-secret");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("a send posts the raw message to users.messages.send as the connected account, with the access token", async () => {
  google();
  const out = await gmailSender(clientDb(connected)).send(input({ headers: { "List-Unsubscribe": "<https://app.example.test/u/x.y>" } }));
  expect(out).toEqual({ providerId: "18c0ffee" });
  const [send] = sends();
  expect(send!.init.method).toBe("POST");
  expect(new Headers(send!.init.headers).get("authorization")).toBe(`Bearer ${ACCESS}`);
  expect(new Headers(send!.init.headers).get("content-type")).toMatch(/^application\/json/);
  const raw = (JSON.parse(String(send!.init.body)) as { raw: string }).raw;
  const parsed = parse(raw);
  expect(values(parsed.headers, "From")).toEqual([FROM]); // EN96: the account saved at connect time, never anything else
  expect(values(parsed.headers, "List-Unsubscribe")).toEqual(["<https://app.example.test/u/x.y>"]);
});

test("without the Gmail permission or a saved account address, nothing is sent and the connection waits for the owner", async () => {
  google();
  const cases: [Connection | null, string][] = [
    [{ ...connected, scopes: [GOOGLE_SCOPES.calendar] }, "GMAIL_SCOPE_MISSING"],
    [{ ...connected, account_ref: null }, "GOOGLE_EMAIL_MISSING"],
    [{ ...connected, status: "invalid" }, "GOOGLE_NOT_CONNECTED"],
    [null, "GOOGLE_NOT_CONNECTED"],
  ];
  for (const [connection, code] of cases) {
    const error = await gmailSender(clientDb(connection)).send(input()).catch((e: unknown) => e);
    expect(error, code).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code, reached: false });
    expect(classify(error, "at_most_once")).toBe("auth");
  }
  expect(calls).toEqual([]);
});

test("Gmail's errors become codes by their reason, never Google's words", async () => {
  const reasons = (status: number, reason: string, message = "x") => ({ status, body: { error: { code: status, message, errors: [{ domain: "usageLimits", reason, message }], status: "X" } } });
  const cases: [{ status: number; body: unknown }, string, ReturnType<typeof classify>][] = [
    [{ status: 401, body: { error: { code: 401, message: "Invalid Credentials", errors: [{ reason: "authError" }] } } }, "GMAIL_HTTP_401", "auth"],
    [{ status: 429, body: { error: { code: 429, message: "User-rate limit exceeded (Mail sending)" } } }, "GMAIL_RATE_LIMIT", "rate_limit"],
    [reasons(403, "rateLimitExceeded"), "GMAIL_RATE_LIMIT", "rate_limit"],
    [reasons(403, "userRateLimitExceeded"), "GMAIL_RATE_LIMIT", "rate_limit"],
    [reasons(403, "dailyLimitExceeded"), "GMAIL_DAILY_LIMIT", "rate_limit"],
    [reasons(403, "domainPolicy", "The domain administrators have disabled Gmail apps."), "GMAIL_DOMAIN_POLICY", "permanent"],
    [reasons(403, "insufficientPermissions"), "GMAIL_HTTP_403", "permanent"],
    [reasons(400, "invalidArgument", "Invalid To header"), "GMAIL_BAD_RECIPIENT", "permanent"],
    [reasons(400, "badRequest", "Precondition check failed."), "GMAIL_HTTP_400", "permanent"],
    [{ status: 500, body: { error: { code: 500, message: "Backend Error", errors: [{ reason: "backendError" }] } } }, "GMAIL_HTTP_500", "unknown"],
  ];
  for (const [answer, code, kind] of cases) {
    google(answer);
    const error = await gmailSender(clientDb(connected)).send(input({ to: "zoe@example.test" })).catch((e: unknown) => e);
    expect(error, code).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code, code).toBe(code);
    expect(classify(error, "at_most_once"), code).toBe(kind); // a 5xx may have been sent: never sent again (spec 4.3)
    expect(JSON.stringify(error) + String(error), code).not.toMatch(/zoe@|Invalid|Backend|disabled|limit exceeded/i);
  }
  for (const code of ["GMAIL_DOMAIN_POLICY", "GMAIL_HTTP_403", "GMAIL_BAD_RECIPIENT", "MESSAGE_TOO_LARGE"]) expect(PERMANENT_CODES.has(code), code).toBe(true);
});

test("a message over our own 1 MB cap fails as MESSAGE_TOO_LARGE before anything is sent (EN97)", async () => {
  google();
  expect(GMAIL_MAX_RAW).toBe(1_000_000);
  const error = await gmailSender(clientDb(connected)).send(input({ body: "x".repeat(800_000) })).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "MESSAGE_TOO_LARGE", reached: false });
  expect(classify(error, "at_most_once")).toBe("permanent");
  expect(sends()).toEqual([]);
});

test("one mailbox sends at most 60 a minute, one at a time (6,000 units / 100 per send)", async () => {
  google();
  let open = 0;
  let most = 0;
  const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;
  const inner = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    if (!String(url).endsWith("/messages/send")) return inner(url, init);
    open += 1;
    most = Math.max(most, open);
    await new Promise((resolve) => setTimeout(resolve, 1));
    open -= 1;
    return inner(url, init);
  });
  const sender = gmailSender(clientDb(connected));
  const results = await Promise.allSettled(Array.from({ length: 61 }, () => sender.send(input())));
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(60);
  const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  expect(refused.reason).toMatchObject({ code: "GMAIL_RATE_LIMIT", reached: false });
  expect(classify(refused.reason, "at_most_once")).toBe("rate_limit");
  expect(sends()).toHaveLength(60);
  expect(most).toBe(1);
});

// Task 81 (EN96, carries 1-2): the from-name only names the sender and reply-to only adds Reply-To; the From address stays the account
test("the workflow's from-name and reply-to go into the message; a step's own values win", async () => {
  // the workflow's, unless the step has its own (each value on its own)
  const workflow = { from_name: "Ana at Northside", reply_to: "office@northside.example" };
  expect(senderDetails(workflow, {})).toEqual({ fromName: "Ana at Northside", replyTo: "office@northside.example" });
  expect(senderDetails(workflow, { from_name: "Bea" })).toEqual({ fromName: "Bea", replyTo: "office@northside.example" });
  expect(senderDetails(workflow, { reply_to: "bea@northside.example" })).toEqual({ fromName: "Ana at Northside", replyTo: "bea@northside.example" });
  expect(senderDetails(undefined, {})).toEqual({});

  google();
  await gmailSender(clientDb(connected)).send(input(senderDetails(workflow, {})));
  const parsed = parse((JSON.parse(String(sends()[0]!.init.body)) as { raw: string }).raw);
  expect(values(parsed.headers, "From")).toEqual([`"Ana at Northside" <${FROM}>`]);
  expect(values(parsed.headers, "Reply-To")).toEqual(["office@northside.example"]);

  // a non-ASCII name is RFC 2047 words; quotes and backslashes in an ASCII name are escaped; the address is always the account's
  const accented = parse(buildMime({ from: FROM, fromName: "Zoë at Café Ñandú", to: "a@example.test", subject: "Hi", body: "x" }));
  const from = values(accented.headers, "From")[0]!;
  expect(from.endsWith(` <${FROM}>`)).toBe(true);
  expect(decodeWords(from.slice(0, from.lastIndexOf(" <")))).toBe("Zoë at Café Ñandú");
  for (const line of accented.head.split("\r\n")) expect(line.length).toBeLessThanOrEqual(78);
  expect(values(parse(buildMime({ from: FROM, fromName: 'Ana "the boss" \\ co', to: "a@example.test", subject: "Hi", body: "x" })).headers, "From")).toEqual([
    `"Ana \\"the boss\\" \\\\ co" <${FROM}>`,
  ]);
  // no name, no Reply-To: as before
  const plain = parse(buildMime({ from: FROM, to: "a@example.test", subject: "Hi", body: "x" }));
  expect(values(plain.headers, "From")).toEqual([FROM]);
  expect(values(plain.headers, "Reply-To")).toEqual([]);

  // the guards: a line break in the name, a second address in Reply-To, and Reply-To as an extra header are refused
  const base = { from: FROM, to: "a@example.test", subject: "Hi", body: "x" };
  expect(() => buildMime({ ...base, fromName: "Ana\r\nBcc: all@example.test" })).toThrow();
  expect(() => buildMime({ ...base, fromName: "x".repeat(61) })).toThrow();
  expect(() => buildMime({ ...base, replyTo: "a@example.test, b@example.test" })).toThrow();
  expect(() => buildMime({ ...base, replyTo: "a@example.test\r\nBcc: b@example.test" })).toThrow();
  expect(() => buildMime({ ...base, headers: { "Reply-To": "x@example.test" } })).toThrow();
});

test("emailSenderFor gives the Gmail sender for gmail, Resend's for resend (Task 58), and nothing for a sender not built yet", () => {
  const settings = (email_provider: string | null) => ({ email_provider }) as Tables<"messaging_settings">;
  expect(emailSenderFor(clientDb(connected), settings("gmail"))).not.toBeNull();
  expect(emailSenderFor(clientDb(connected), settings("microsoft"))).toBeNull();
  expect(emailSenderFor(clientDb(connected), settings("resend"))).not.toBeNull();
  expect(emailSenderFor(clientDb(connected), settings(null))).toBeNull();
});
