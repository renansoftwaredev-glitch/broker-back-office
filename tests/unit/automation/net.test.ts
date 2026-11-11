// The SSRF guard for outbound webhooks (Task 12, spec §11) against a fake https.request and a fake dns.lookup: nothing here opens a socket.
// The fake request does what Node does for a hostname: it asks options.lookup for the addresses (all of them, as happy eyeballs does)
// and "connects" to what that returns; for an IP literal Node asks nothing.
import { EventEmitter } from "node:events";
import type https from "node:https";
import { Readable } from "node:stream";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { createSafeGet, createSafePage, createSafePost, isBlockedAddress } from "@/lib/automation/net";

type Address = { address: string; family: number };
type FakeReq = EventEmitter & { end(body?: string): void; destroy(): void; destroyed: boolean };
type Answer = (ctx: { req: FakeReq; options: https.RequestOptions; respond: (res: Readable) => void; connect: (then: () => void) => void }) => void;

// A dns.lookup that answers `addresses` (or `error`) and records the hosts it was asked for.
function fakeDns(addresses: Address[], error?: NodeJS.ErrnoException) {
  return vi.fn((host: string, _options: unknown, callback: (error: NodeJS.ErrnoException | null, addresses: Address[]) => void) => {
    void host;
    process.nextTick(() => (error ? callback(error, []) : callback(null, addresses)));
  });
}

// An https.request that records each call and then does `answer`. Its socket is handed over at once ('socket'), as Node does. `connect`
// asks options.lookup as Node does for a hostname (all: true), keeps the addresses the socket would connect to, then finishes the TLS
// handshake ('secureConnect'); a lookup error becomes the request's error.
function fakeRequest(answer: Answer) {
  const calls: { options: https.RequestOptions; body: string; connectedTo: Address[] }[] = [];
  const request = vi.fn((options: https.RequestOptions, onResponse: (res: Readable) => void) => {
    const req = new EventEmitter() as FakeReq;
    const socket = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => void (req.destroyed = true);
    const call = { options, body: "", connectedTo: [] as Address[] };
    calls.push(call);
    req.end = (body = "") => {
      call.body += body;
      const connect = (then: () => void) => {
        const handshake = () => {
          socket.emit("secureConnect");
          then();
        };
        if (!options.lookup) return handshake(); // an IP literal: Node calls no lookup
        options.lookup(String(options.hostname), { all: true }, (error, addresses) => {
          if (error) return void req.emit("error", error);
          call.connectedTo = addresses as Address[];
          handshake();
        });
      };
      process.nextTick(() => {
        req.emit("socket", socket);
        answer({ req, options, respond: onResponse, connect });
      });
    };
    return req;
  });
  return { request: request as unknown as typeof https.request, calls, spy: request };
}

// A response of `bytes` zero bytes in 4 KB chunks, with a counter of the bytes handed to readers.
function response(statusCode: number, opts: { bytes?: number; headers?: Record<string, string> } = {}) {
  let left = opts.bytes ?? 0;
  const res = new Readable({
    read() {
      if (left <= 0) return void this.push(null);
      const size = Math.min(4_096, left);
      left -= size;
      this.push(Buffer.alloc(size));
    },
  });
  const seen = { bytes: 0 };
  res.on("data", (chunk: Buffer) => void (seen.bytes += chunk.length));
  Object.assign(res, { statusCode, headers: opts.headers ?? {} });
  return { res, seen };
}

const PUBLIC: Address[] = [{ address: "93.184.216.34", family: 4 }];
const HEADERS = { "content-type": "application/json", "webhook-id": "11:n_hook0001:1" };

afterEach(() => {
  vi.useRealTimers();
});

describe("isBlockedAddress", () => {
  test.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "240.0.0.1",
    "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip",
  ])("isBlockedAddress refuses %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  test.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111"])("isBlockedAddress allows %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));

  test.each([
    "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.9", "100::1", "::7f00:1", "0:0:0:0:0:ffff:7f00:1", "::FFFF:A9FE:A9FE", "fe80::1%eth0", "", "1.2.3",
    "64:ff9b:1::a00:1", "64:ff9b:1:ffff::1", "2002:7f00:1::1", "2002:c0a8:101::1", "2002::",
  ])("the other reserved ranges and forms are refused too: %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  // QF-3 SI4 (QA-2 findings-input.md): the transition ranges the guard missed: Teredo 2001::/32, IPv4-translated (SIIT) ::ffff:0:0:0/96,
  // the deprecated site-local fec0::/10 and the 6to4 relay anycast 192.88.99.0/24
  test.each(["2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::ffff:0:7f00:1", "::ffff:0:a9fe:a9fe", "fec0::1", "feff:ffff::1", "192.88.99.1", "192.88.99.255"])(
    "the transition ranges are refused too: %s",
    (ip) => expect(isBlockedAddress(ip)).toBe(true),
  );
  test.each(["2001:1::1", "2001:4860:4860::8888", "fe00::1", "192.88.98.1", "192.88.100.1"])("next to them the internet is open: %s", (ip) =>
    expect(isBlockedAddress(ip)).toBe(false),
  );

  test("a mapped public address is the public address; next to the blocked prefixes the internet is open", () => {
    expect(isBlockedAddress("::ffff:8.8.8.8")).toBe(false);
    expect(isBlockedAddress("::ffff:808:808")).toBe(false);
    expect(isBlockedAddress("64:ff9b:2::1")).toBe(false); // outside RFC 8215's /48
    expect(isBlockedAddress("2003::1")).toBe(false); // past 6to4's /16
    expect(isBlockedAddress("2001:4860:4860::8888")).toBe(false);
  });
});

describe("createSafePost", () => {
  test("a literal private address is refused without a lookup", async () => {
    const lookup = vi.fn();
    const { request, spy } = fakeRequest(() => {});
    await expect(createSafePost({ lookup: lookup as never, request })("https://[::ffff:10.0.0.1]/hook", "{}", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED", status: 400, reached: false });
    expect(lookup).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    await expect(createSafePost({ lookup: lookup as never, request })("https://127.0.0.1/hook", "{}", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    await expect(createSafePost({ lookup: lookup as never, request })("https://0x7f.1/hook", "{}", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    expect(lookup).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  test.each(["http://hooks.example.com/x", "https://hooks.example.com:8443/x", "ftp://hooks.example.com/x", "not a url", "https://hooks.example.com:80/x"])("%s is refused", async (url) => {
    const lookup = fakeDns(PUBLIC);
    const { request, spy } = fakeRequest(() => {});
    const error = await createSafePost({ lookup: lookup as never, request })(url, "{}", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "WEBHOOK_URL_REFUSED", status: 400, reached: false });
    expect(lookup).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  test("a host that resolves to 169.254.169.254 is refused", async () => {
    const lookup = fakeDns([{ address: "169.254.169.254", family: 4 }]);
    const { request, calls } = fakeRequest(({ connect, respond }) => connect(() => respond(response(200).res)));
    await expect(createSafePost({ lookup: lookup as never, request })("https://metadata.example.com/latest", "{}", HEADERS)).rejects.toMatchObject({
      code: "WEBHOOK_ADDRESS_REFUSED",
      status: 400,
      reached: false,
    });
    expect(calls[0]?.connectedTo).toEqual([]); // never handed to the socket
  });

  test("a host with one private address among public ones is refused", async () => {
    const lookup = fakeDns([...PUBLIC, { address: "10.0.0.5", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }]);
    const { request, calls } = fakeRequest(({ connect, respond }) => connect(() => respond(response(200).res)));
    await expect(createSafePost({ lookup: lookup as never, request })("https://hooks.example.com/x", "{}", HEADERS)).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    expect(calls[0]?.connectedTo).toEqual([]);
    // an IPv4-mapped loopback in the answer counts too
    const mapped = fakeDns([{ address: "::ffff:127.0.0.1", family: 6 }]);
    await expect(createSafePost({ lookup: mapped as never, request })("https://hooks.example.com/x", "{}", HEADERS)).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
  });

  test("the socket connects to the address that was checked", async () => {
    const lookup = fakeDns(PUBLIC);
    const { request, calls, spy } = fakeRequest(({ connect, respond }) => connect(() => respond(response(204).res)));
    const body = JSON.stringify({ type: "trifecta.workflow.step" });
    await expect(createSafePost({ lookup: lookup as never, request })("https://hooks.example.com/catch/1?team=a", body, HEADERS)).resolves.toEqual({ status: 204, retryAfterMs: null });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]?.[0]).toBe("hooks.example.com");
    expect(lookup.mock.calls[0]?.[1]).toEqual({ all: true });
    expect(spy).toHaveBeenCalledTimes(1);
    const call = calls[0]!;
    expect(call.connectedTo).toEqual(PUBLIC);
    expect(call.options).toMatchObject({ hostname: "hooks.example.com", port: 443, method: "POST", path: "/catch/1?team=a", servername: "hooks.example.com", agent: false });
    expect(call.options.headers).toEqual({ ...HEADERS, "content-length": String(Buffer.byteLength(body)) });
    expect(call.body).toBe(body);

    // a lookup asked for one address gets the checked one, in Node's (error, address, family) form
    const single = await new Promise<unknown[]>((resolve) => call.options.lookup!("hooks.example.com", {}, (...args: unknown[]) => resolve(args)));
    expect(single).toEqual([null, "93.184.216.34", 4]);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  test("a literal public address connects directly, with no lookup and no SNI name", async () => {
    const lookup = vi.fn();
    const { request, calls } = fakeRequest(({ connect, respond }) => connect(() => respond(response(200).res)));
    await expect(createSafePost({ lookup: lookup as never, request })("https://93.184.216.34/x", "{}", {})).resolves.toMatchObject({ status: 200 });
    expect(lookup).not.toHaveBeenCalled();
    expect(calls[0]?.options).toMatchObject({ hostname: "93.184.216.34", port: 443 });
    expect(calls[0]?.options.lookup).toBeUndefined();
    expect(calls[0]?.options.servername).toBeUndefined();
  });

  test("a redirect is not followed", async () => {
    const lookup = fakeDns(PUBLIC);
    const { request, spy } = fakeRequest(({ connect, respond }) => connect(() => respond(response(302, { headers: { location: "https://169.254.169.254/latest/meta-data" } }).res)));
    await expect(createSafePost({ lookup: lookup as never, request })("https://hooks.example.com/x", "{}", HEADERS)).resolves.toEqual({ status: 302, retryAfterMs: null });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  test("the response is read up to 64 KB", async () => {
    const lookup = fakeDns(PUBLIC);
    let big: ReturnType<typeof response> | undefined; // made as the answer comes, so nothing reads it before the post does
    const { request } = fakeRequest(({ connect, respond }) => connect(() => respond((big = response(200, { bytes: 10 * 1024 * 1024 })).res)));
    await expect(createSafePost({ lookup: lookup as never, request })("https://hooks.example.com/x", "{}", HEADERS)).resolves.toEqual({ status: 200, retryAfterMs: null });
    expect(big!.seen.bytes).toBeGreaterThan(0);
    expect(big!.seen.bytes).toBeLessThanOrEqual(65_536);
    expect(big!.res.destroyed).toBe(true);
  });

  test("a short body is read to its end", async () => {
    const lookup = fakeDns(PUBLIC);
    let small: ReturnType<typeof response> | undefined;
    const { request } = fakeRequest(({ connect, respond }) => connect(() => respond((small = response(200, { bytes: 10 })).res)));
    await expect(createSafePost({ lookup: lookup as never, request })("https://hooks.example.com/x", "{}", HEADERS)).resolves.toMatchObject({ status: 200 });
    expect(small!.seen.bytes).toBe(10);
  });

  test("a request that hangs times out after 10 s", async () => {
    vi.useFakeTimers();
    const lookup = fakeDns(PUBLIC);
    let hung: FakeReq | undefined;
    const { request } = fakeRequest(({ req, connect }) => connect(() => void (hung = req))); // connected, never answers
    const outcome = createSafePost({ lookup: lookup as never, request })("https://hooks.example.com/x", "{}", HEADERS).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await vi.advanceTimersByTimeAsync(9_999);
    expect(hung).toBeDefined();
    expect(hung?.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const settled = await outcome;
    expect(settled).toEqual({ error: expect.objectContaining({ code: "WEBHOOK_TIMEOUT", status: null, reached: true }) });
    expect(hung?.destroyed).toBe(true);
  });

  test("a lookup that hangs times out too", async () => {
    vi.useFakeTimers();
    const lookup = vi.fn(); // never calls back
    const { request } = fakeRequest(({ connect }) => connect(() => {}));
    const outcome = createSafePost({ lookup: lookup as never, request, timeoutMs: 500 })("https://hooks.example.com/x", "{}", HEADERS).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(500);
    expect(await outcome).toMatchObject({ code: "WEBHOOK_TIMEOUT", reached: false }); // no connection, so nothing left
  });

  test("an answer beats the timer: a body that never ends keeps its status", async () => {
    vi.useFakeTimers();
    let endless: Readable | undefined;
    const { request } = fakeRequest(({ connect, respond }) =>
      connect(() => {
        endless = Object.assign(new Readable({ read() {} }), { statusCode: 200, headers: {} }); // headers sent, then nothing
        respond(endless);
      }),
    );
    const outcome = createSafePost({ lookup: fakeDns(PUBLIC) as never, request })("https://hooks.example.com/x", "{}", HEADERS).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await outcome).toEqual({ value: { status: 200, retryAfterMs: null } });
    expect(endless?.destroyed).toBe(true);
  });

  test("a request Node refuses to build is refused for good, with nothing sent", async () => {
    const request = vi.fn(() => {
      throw Object.assign(new TypeError('Invalid character in header content ["webhook-id"]'), { code: "ERR_INVALID_CHAR" });
    });
    const post = createSafePost({ lookup: fakeDns(PUBLIC) as never, request: request as never });
    const error = await post("https://hooks.example.com/x", "{}", { "webhook-id": "line\r\nX-Injected: 1" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "WEBHOOK_REQUEST_INVALID", status: 400, reached: false, message: "WEBHOOK_REQUEST_INVALID" });
  });

  test("a failure before the TLS handshake finished was never reached", async () => {
    const tls = fakeRequest(({ req }) => void req.emit("error", Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" })));
    await expect(createSafePost({ lookup: fakeDns(PUBLIC) as never, request: tls.request })("https://hooks.example.com/x", "{}", HEADERS)).rejects.toMatchObject({
      code: "WEBHOOK_NETWORK",
      reached: false,
    });
  });

  test("a host that does not resolve was never reached; a reset after connecting was", async () => {
    const missing = Object.assign(new Error("getaddrinfo ENOTFOUND hooks.example.com"), { code: "ENOTFOUND" });
    const { request } = fakeRequest(({ connect, respond }) => connect(() => respond(response(200).res)));
    await expect(createSafePost({ lookup: fakeDns([], missing) as never, request })("https://hooks.example.com/x", "{}", HEADERS)).rejects.toMatchObject({
      code: "WEBHOOK_UNREACHABLE",
      status: null,
      reached: false,
    });
    const refused = fakeRequest(({ req, connect }) => connect(() => void req.emit("error", Object.assign(new Error("connect ECONNREFUSED 93.184.216.34:443"), { code: "ECONNREFUSED" }))));
    await expect(createSafePost({ lookup: fakeDns(PUBLIC) as never, request: refused.request })("https://hooks.example.com/x", "{}", HEADERS)).rejects.toMatchObject({
      code: "WEBHOOK_UNREACHABLE",
      reached: false,
    });
    const reset = fakeRequest(({ req, connect }) =>
      connect(() => void req.emit("error", Object.assign(new Error("read ECONNRESET https://hooks.example.com/x?token=s3cret"), { code: "ECONNRESET" }))),
    );
    const error = await createSafePost({ lookup: fakeDns(PUBLIC) as never, request: reset.request })("https://hooks.example.com/x?token=s3cret", "{}", HEADERS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "WEBHOOK_NETWORK", status: null, reached: true, message: "WEBHOOK_NETWORK" });
    expect(Object.keys(error as object).sort()).toEqual(["code", "name", "reached", "retryAfterMs", "status"]); // no cause, URL or header
  });

  test("an error never carries the URL's query, a header or the body", async () => {
    const { request } = fakeRequest(() => {});
    const error = await createSafePost({ lookup: fakeDns(PUBLIC) as never, request })("http://hooks.example.com/x?token=s3cret", "{\"email\":\"ana@example.com\"}", {
      "webhook-signature": "v1,abc",
    }).catch((e: unknown) => e);
    expect(JSON.stringify(error)).not.toMatch(/s3cret|ana@example|v1,abc/);
    expect(String(error)).toBe("ProviderError: WEBHOOK_URL_REFUSED");
  });

  test("Retry-After comes back through Task 8's clamp", async () => {
    const answer = (headers: Record<string, string>) => fakeRequest(({ connect, respond }) => connect(() => respond(response(429, { headers }).res))).request;
    const post = (headers: Record<string, string>) => createSafePost({ lookup: fakeDns(PUBLIC) as never, request: answer(headers) })("https://hooks.example.com/x", "{}", HEADERS);
    await expect(post({ "retry-after": "120" })).resolves.toEqual({ status: 429, retryAfterMs: 120_000 });
    await expect(post({ "retry-after": "999999999999" })).resolves.toEqual({ status: 429, retryAfterMs: 72 * 3_600_000 });
    await expect(post({ "retry-after": "soon" })).resolves.toEqual({ status: 429, retryAfterMs: null });
  });
});

// Task 29: the A2P review reads the business's website and privacy policy through the same guard (Task 12's address checks), GET only,
// at most 64 KB of text, and never follows a redirect: the review then says "use the final address".
describe("createSafeGet", () => {
  const page = (statusCode: number, text: string, headers: Record<string, string> = {}) => Object.assign(Readable.from([Buffer.from(text)]), { statusCode, headers });

  test("a page at a checked address comes back as text, with nothing sent", async () => {
    const lookup = fakeDns(PUBLIC);
    const { request, calls } = fakeRequest(({ connect, respond }) => connect(() => respond(page(200, "<p>Privacy policy</p>"))));
    await expect(createSafeGet({ lookup: lookup as never, request })("https://acme.example/privacy")).resolves.toEqual({ status: 200, location: null, text: "<p>Privacy policy</p>" });
    expect(calls[0]!.options).toMatchObject({ method: "GET", hostname: "acme.example", port: 443, path: "/privacy", agent: false });
    expect(calls[0]!.body).toBe("");
    expect(calls[0]!.connectedTo).toEqual(PUBLIC);
  });

  test("the page is read up to 64 KB", async () => {
    const lookup = fakeDns(PUBLIC);
    let big: ReturnType<typeof response> | undefined;
    const { request } = fakeRequest(({ connect, respond }) => connect(() => respond((big = response(200, { bytes: 10 * 1024 * 1024 })).res)));
    const read = await createSafeGet({ lookup: lookup as never, request })("https://acme.example/");
    expect(read.status).toBe(200);
    expect(read.text.length).toBeLessThanOrEqual(65_536);
    expect(big!.seen.bytes).toBeLessThanOrEqual(65_536);
    expect(big!.res.destroyed).toBe(true);
  });

  test("a redirect is not followed: its status and the address it names come back", async () => {
    const lookup = fakeDns(PUBLIC);
    const { request, spy } = fakeRequest(({ connect, respond }) => connect(() => respond(page(301, "", { location: "https://www.acme.example/" }))));
    await expect(createSafeGet({ lookup: lookup as never, request })("https://acme.example/")).resolves.toEqual({ status: 301, location: "https://www.acme.example/", text: "" });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("an http address, another port or a private address is refused before anything is sent", async () => {
    const lookup = fakeDns([{ address: "10.0.0.5", family: 4 }]);
    const { request, calls, spy } = fakeRequest(({ connect, respond }) => connect(() => respond(page(200, "x"))));
    const get = createSafeGet({ lookup: lookup as never, request });
    await expect(get("http://acme.example/")).rejects.toMatchObject({ code: "WEBHOOK_URL_REFUSED", reached: false });
    await expect(get("https://acme.example:8443/")).rejects.toMatchObject({ code: "WEBHOOK_URL_REFUSED" });
    await expect(get("https://127.0.0.1/")).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    await expect(get("https://intranet.example/")).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(calls[0]!.connectedTo).toEqual([]);
  });
});

// Audit Task 4: the reader's GET is the same door. It may also read http on port 80 (a missing https is a finding), returns the content
// type and HSTS header, says when the body was cut at maxBytes, and names a certificate the handshake refused (PAGE_CERTIFICATE; a
// webhook's stays WEBHOOK_NETWORK, above).
describe("createSafePage", () => {
  const page = (statusCode: number, text: string, headers: Record<string, string> = {}) => Object.assign(Readable.from([Buffer.from(text)]), { statusCode, headers });
  const HTML = { "content-type": "text/html; charset=utf-8", "strict-transport-security": "max-age=31536000" };

  test("an https page comes back with its content type, its HSTS header and the headers sent", async () => {
    const { request, calls } = fakeRequest(({ connect, respond }) => connect(() => respond(page(200, "<h1>Hi</h1>", HTML))));
    const get = createSafePage({ lookup: fakeDns(PUBLIC) as never, request });
    await expect(get("https://lumen.example/a", { "user-agent": "Bot/1.0" })).resolves.toEqual({
      status: 200, location: null, text: "<h1>Hi</h1>", contentType: "text/html; charset=utf-8", hsts: true, cut: false, partial: false,
    });
    expect(calls[0]!.options).toMatchObject({ method: "GET", hostname: "lumen.example", port: 443, path: "/a", servername: "lumen.example", headers: { "user-agent": "Bot/1.0" } });
  });

  test("http on port 80 is read only when allowed, through the same address check and its own request", async () => {
    const https = fakeRequest(({ connect, respond }) => connect(() => respond(page(200, "x"))));
    const http = fakeRequest(({ connect, respond }) => connect(() => respond(page(200, "<p>plain</p>", { "content-type": "text/html" }))));
    const allowed = createSafePage({ lookup: fakeDns(PUBLIC) as never, request: https.request, httpRequest: http.request as never, allowHttp: true });
    await expect(allowed("http://lumen.example/", {})).resolves.toMatchObject({ status: 200, text: "<p>plain</p>", hsts: false });
    expect(http.calls[0]!.options).toMatchObject({ port: 80, path: "/" });
    expect(http.calls[0]!.options.servername).toBeUndefined();
    expect(http.calls[0]!.connectedTo).toEqual(PUBLIC);
    expect(https.spy).not.toHaveBeenCalled();
    await expect(allowed("http://lumen.example:8080/", {})).rejects.toMatchObject({ code: "WEBHOOK_URL_REFUSED" });
    await expect(allowed("http://127.0.0.1/", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    const blocked = createSafePage({ lookup: fakeDns([{ address: "169.254.169.254", family: 4 }]) as never, request: https.request, httpRequest: http.request as never, allowHttp: true });
    await expect(blocked("http://metadata.example/", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
    // not allowed: refused before anything is sent, as for webhooks and the A2P review
    await expect(createSafePage({ lookup: fakeDns(PUBLIC) as never, request: https.request, httpRequest: http.request as never })("http://lumen.example/", {})).rejects.toMatchObject({ code: "WEBHOOK_URL_REFUSED" });
    expect(http.spy).toHaveBeenCalledTimes(2); // the page, and the metadata host, which connected nowhere
    expect(http.calls[1]!.connectedTo).toEqual([]);
  });

  test("a body longer than maxBytes is cut there and says so", async () => {
    let big: ReturnType<typeof response> | undefined;
    const { request } = fakeRequest(({ connect, respond }) => connect(() => respond((big = response(200, { bytes: 3 * 1024 * 1024, headers: { "content-type": "text/html" } })).res)));
    const read = await createSafePage({ lookup: fakeDns(PUBLIC) as never, request, maxBytes: 2 * 1024 * 1024 })("https://lumen.example/", {});
    expect(read).toMatchObject({ status: 200, cut: true });
    expect(read.text.length).toBe(2 * 1024 * 1024);
    expect(big!.seen.bytes).toBeLessThan(3 * 1024 * 1024);
  });

  // Review I1: what came before the timer or a broken connection is only the page's start, and says so (webhooks keep their behaviour).
  test("a body still arriving when the timer fires comes back partial, with what came", async () => {
    const trickle = () => Object.assign(new Readable({ read() {} }), { statusCode: 200, headers: { "content-type": "text/html" } });
    const { request } = fakeRequest(({ connect, respond }) => connect(() => {
      const res = trickle();
      respond(res);
      res.push(Buffer.from("<html><body><h1>Lumen</h1>"));
    }));
    await expect(createSafePage({ lookup: fakeDns(PUBLIC) as never, request, timeoutMs: 50 })("https://lumen.example/", {})).resolves.toMatchObject({
      status: 200, text: "<html><body><h1>Lumen</h1>", cut: false, partial: true,
    });
  });

  test("a body that breaks off after the headers comes back partial; a whole one does not", async () => {
    const broken = fakeRequest(({ connect, respond }) => connect(() => {
      const res = Object.assign(new Readable({ read() {} }), { statusCode: 200, headers: { "content-type": "text/html" } });
      respond(res);
      res.push(Buffer.from("<html><body><h1>Lumen</h1>"));
      setTimeout(() => res.destroy(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" })), 5);
    }));
    await expect(createSafePage({ lookup: fakeDns(PUBLIC) as never, request: broken.request })("https://lumen.example/", {})).resolves.toMatchObject({
      text: "<html><body><h1>Lumen</h1>", partial: true,
    });
    const whole = fakeRequest(({ connect, respond }) => connect(() => respond(page(200, "<p>all of it</p>", HTML))));
    await expect(createSafePage({ lookup: fakeDns(PUBLIC) as never, request: whole.request })("https://lumen.example/", {})).resolves.toMatchObject({ partial: false });
  });

  test.each(["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"])("a handshake refused for %s is PAGE_CERTIFICATE for a page, with nothing sent", async (code) => {
    const { request } = fakeRequest(({ req }) => req.emit("error", Object.assign(new Error("certificate"), { code })));
    await expect(createSafePage({ lookup: fakeDns(PUBLIC) as never, request })("https://lumen.example/", {})).rejects.toMatchObject({ code: "PAGE_CERTIFICATE", reached: false });
    await expect(createSafePost({ lookup: fakeDns(PUBLIC) as never, request })("https://hooks.example.com/x", "{}", HEADERS)).rejects.toMatchObject({ code: "WEBHOOK_NETWORK", reached: false });
  });
});
