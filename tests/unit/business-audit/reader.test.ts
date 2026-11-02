// The audit's reader (spec §14) against a fake dns.lookup and fake http and https requests: nothing here opens a socket. As in
// net.test.ts, the fake request asks options.lookup for the addresses when there is a host name, and "connects" to what it hands back.
import { EventEmitter } from "node:events";
import type https from "node:https";
import { Readable } from "node:stream";
import { afterEach, expect, test, vi } from "vitest";
import { createReader, PARTIAL_CODES } from "@/lib/business-audit/reader";
import { READER_MAX_BYTES } from "@/lib/business-audit/thresholds";

type Address = { address: string; family: number };
// `reset`: the body breaks off after what `body` holds (the connection drops)
type Page = { status: number; body?: string; bytes?: number; reset?: true; headers?: Record<string, string> } | { error: string };
const PUBLIC: Address[] = [{ address: "93.184.216.34", family: 4 }];
const HTML = { "content-type": "text/html; charset=utf-8" };

const fakeDns = (addresses: Address[]) =>
  vi.fn((_host: string, _options: unknown, callback: (error: null, addresses: Address[]) => void) => void process.nextTick(() => callback(null, addresses)));

// One fake for http and https: `site` answers each "scheme://host/path" (a missing one is a 404); every call is recorded with the time.
function fakeSite(site: Record<string, Page>, clock: () => number) {
  const calls: { url: string; headers: Record<string, string>; at: number; connectedTo: Address[] }[] = [];
  const make = (scheme: "http" | "https") =>
    vi.fn((options: https.RequestOptions, onResponse: (res: Readable) => void) => {
      const req = Object.assign(new EventEmitter(), { destroy() {}, end() {} });
      const url = `${scheme}://${options.hostname}${options.path}`;
      const call = { url, headers: options.headers as Record<string, string>, at: clock(), connectedTo: [] as Address[] };
      calls.push(call);
      req.end = () =>
        process.nextTick(() => {
          req.emit("socket", new EventEmitter());
          const answer = () => {
            const page: Page = site[url] ?? { status: 404, body: "", headers: HTML };
            if ("error" in page) return void req.emit("error", Object.assign(new Error(page.error), { code: page.error }));
            let left = page.bytes ?? 0;
            const res = page.bytes
              ? new Readable({ read() { if (left <= 0) return void this.push(null); left -= 65_536; this.push(Buffer.alloc(65_536, 97)); } })
              : page.reset
                ? new Readable({ read() {} })
                : Readable.from([Buffer.from(page.body ?? "")]);
            if (page.reset) {
              res.push(Buffer.from(page.body ?? ""));
              setTimeout(() => res.destroy(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" })), 5);
            }
            onResponse(Object.assign(res, { statusCode: page.status, headers: page.headers ?? HTML }));
          };
          if (!options.lookup) return answer();
          options.lookup(String(options.hostname), { all: true }, (error, addresses) => {
            if (error) return void req.emit("error", error);
            call.connectedTo = addresses as Address[];
            answer();
          });
        });
      return req;
    });
  const httpsRequest = make("https");
  const httpRequest = make("http");
  return { calls, request: httpsRequest as unknown as typeof https.request, httpRequest: httpRequest as never, spies: [httpsRequest, httpRequest] };
}

// A reader on a fake clock: sleep moves the clock, so the gaps between requests can be read from the calls.
function setup(site: Record<string, Page>, addresses = PUBLIC, options: { maxCrawlDelayMs?: number } = {}) {
  let now = Date.parse("2026-10-22T15:00:00Z");
  const slept: number[] = [];
  const fake = fakeSite(site, () => now);
  const reader = createReader({
    lookup: fakeDns(addresses) as never,
    request: fake.request,
    httpRequest: fake.httpRequest,
    sleep: async (ms) => void (slept.push(ms), (now += ms)),
    now: () => new Date(now),
    ...options,
  });
  return { reader, calls: fake.calls, slept, spies: fake.spies };
}

afterEach(() => vi.unstubAllEnvs());

test.each(["http://127.0.0.1/", "https://[::ffff:10.0.0.1]/", "https://lumen.example:8080/", "ftp://lumen.example/"])("the reader refuses %s", async (url) => {
  const { reader, spies } = setup({});
  const result = await reader.page(url);
  expect(result).toMatchObject({ url, status: 0, html: null, sha256: null });
  expect(["READER_URL_REFUSED", "READER_ADDRESS_REFUSED"]).toContain(result.code);
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});

test("a host resolving to 169.254.169.254 is refused before connecting", async () => {
  const { reader, calls } = setup({ "https://lumen.example/": { status: 200, body: "<p>x</p>" } }, [{ address: "169.254.169.254", family: 4 }]);
  expect(await reader.page("https://lumen.example/")).toMatchObject({ code: "READER_ADDRESS_REFUSED", html: null });
  expect(calls.flatMap((c) => c.connectedTo)).toEqual([]);
});

test("a redirect to another site is refused", async () => {
  const { reader, calls } = setup({ "https://lumen.example/": { status: 302, headers: { location: "https://elsewhere.example/" } } });
  expect(await reader.page("https://lumen.example/")).toMatchObject({ code: "READER_REDIRECT_REFUSED", status: 302, html: null });
  expect(calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt", "https://lumen.example/"]);
});

test("a redirect from http to https on the same site is followed, and each origin's robots.txt is read", async () => {
  const { reader, calls } = setup({
    "http://lumen.example/": { status: 301, headers: { location: "https://www.lumen.example/" } },
    "https://www.lumen.example/": { status: 200, body: "<h1>Lumen</h1>", headers: { ...HTML, "strict-transport-security": "max-age=600" } },
  });
  const result = await reader.page("http://lumen.example/");
  expect(result).toMatchObject({ url: "http://lumen.example/", final_url: "https://www.lumen.example/", status: 200, html: "<h1>Lumen</h1>", code: null, hsts: true });
  expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(result.fetched_at).toBe("2026-10-22T15:00:03.000Z"); // after the 1 s gaps on lumen.example
  expect(calls.map((c) => c.url)).toEqual(["http://lumen.example/robots.txt", "http://lumen.example/", "https://www.lumen.example/robots.txt", "https://www.lumen.example/"]);
});

test("more than three redirects are refused, and a redirect from https to http is refused", async () => {
  const hops = Object.fromEntries([0, 1, 2, 3].map((i) => [`https://lumen.example/r${i}`, { status: 301, headers: { location: `/r${i + 1}` } }]));
  expect(await setup(hops).reader.page("https://lumen.example/r0")).toMatchObject({ code: "READER_REDIRECT_REFUSED" });
  const down = { "https://lumen.example/": { status: 301, headers: { location: "http://lumen.example/" } } };
  expect(await setup(down).reader.page("https://lumen.example/")).toMatchObject({ code: "READER_REDIRECT_REFUSED" });
});

test("a page over 2 MB is cut and marked too large", async () => {
  const { reader } = setup({ "https://lumen.example/": { status: 200, bytes: 3 * 1024 * 1024 } });
  const result = await reader.page("https://lumen.example/");
  expect(result.code).toBe("READER_TOO_LARGE");
  expect(result.html!.length).toBe(READER_MAX_BYTES);
  expect(READER_MAX_BYTES).toBe(2 * 1024 * 1024);
});

test("a robots-closed page is not requested", async () => {
  const { reader, calls } = setup({ "https://lumen.example/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /private\n", headers: { "content-type": "text/plain" } } });
  expect(await reader.page("https://lumen.example/private/x")).toMatchObject({ code: "ROBOTS_DISALLOWED", status: 0, html: null });
  expect(calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt"]);
});

// Fix round 1, M2: a robots.txt that could not be read closes the site as ROBOTS_UNREADABLE, never as the site asking (ROBOTS_DISALLOWED).
test("a robots.txt that answers 5xx closes the site; one that answers 404 opens it", async () => {
  const closed = setup({ "https://lumen.example/robots.txt": { status: 503, body: "" } });
  expect(await closed.reader.page("https://lumen.example/")).toMatchObject({ code: "ROBOTS_UNREADABLE", html: null });
  const open = setup({ "https://lumen.example/": { status: 200, body: "<p>hi</p>" } });
  expect(await open.reader.page("https://lumen.example/")).toMatchObject({ code: null, html: "<p>hi</p>" });
});

test("robots.txt follows up to five redirects, even to another host", async () => {
  const { reader } = setup({
    "https://lumen.example/robots.txt": { status: 301, headers: { location: "https://cdn.example/lumen/robots.txt" } },
    "https://cdn.example/lumen/robots.txt": { status: 200, body: "User-agent: TrifectaAuditBot\nDisallow: /\n", headers: { "content-type": "text/plain" } },
  });
  expect(await reader.page("https://lumen.example/")).toMatchObject({ code: "ROBOTS_DISALLOWED" });
});

test("two requests to one host are at least the crawl delay apart, and at least 1 s without one", async () => {
  const slow = setup({ "https://lumen.example/robots.txt": { status: 200, body: "User-agent: *\nCrawl-delay: 3\n", headers: { "content-type": "text/plain" } } });
  await slow.reader.page("https://lumen.example/a");
  await slow.reader.page("https://lumen.example/b");
  const at = slow.calls.map((c) => c.at);
  expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(1_000); // robots.txt itself, before its delay was known
  expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(3_000);
  const quick = setup({});
  await quick.reader.page("https://lumen.example/a");
  await quick.reader.page("https://lumen.example/b");
  const gaps = quick.calls.slice(1).map((c, i) => c.at - quick.calls[i]!.at);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1_000);
});

test("the agent string names TrifectaAuditBot and its info page, and no cookie or auth header is sent", async () => {
  vi.stubEnv("AUDIT_BOT_INFO_URL", "https://trifecta.example/bot");
  const { reader, calls } = setup({ "https://lumen.example/": { status: 200, body: "<p>x</p>" } });
  await reader.page("https://lumen.example/");
  for (const call of calls) {
    expect(call.headers["user-agent"]).toBe("TrifectaAuditBot/1.0 (+https://trifecta.example/bot)");
    expect(Object.keys(call.headers).map((h) => h.toLowerCase())).not.toEqual(expect.arrayContaining(["cookie"]));
    expect(Object.keys(call.headers).map((h) => h.toLowerCase())).not.toContain("authorization");
  }
  vi.stubEnv("AUDIT_BOT_INFO_URL", "");
  const bare = setup({});
  await bare.reader.page("https://lumen.example/");
  expect(bare.calls[0]!.headers["user-agent"]).toBe("TrifectaAuditBot/1.0");
});

test("a query string is never sent, and a page that is not HTML keeps no body", async () => {
  const { reader, calls } = setup({ "https://lumen.example/menu": { status: 200, body: "%PDF-1.7", headers: { "content-type": "application/pdf" } } });
  expect(await reader.page("https://lumen.example/menu?utm=x#top")).toMatchObject({ code: "READER_NOT_HTML", html: null, sha256: null, status: 200 });
  expect(calls.at(-1)!.url).toBe("https://lumen.example/menu");
});

test("a certificate the handshake refuses is READER_CERTIFICATE; a 404 is a status with no body and no code", async () => {
  const bad = setup({ "https://lumen.example/robots.txt": { error: "CERT_HAS_EXPIRED" }, "https://lumen.example/": { error: "CERT_HAS_EXPIRED" } });
  expect(await bad.reader.page("https://lumen.example/")).toMatchObject({ code: "READER_CERTIFICATE", html: null });
  expect(await setup({}).reader.page("https://lumen.example/gone")).toMatchObject({ code: null, status: 404, html: null });
});

// Review I1: a page whose connection drops after the headers is kept as what came, marked READER_PARTIAL, so no absence is drawn from it.
test("a page that breaks off after its headers is marked partial, with what came", async () => {
  const { reader } = setup({ "https://lumen.example/": { status: 200, body: "<html><body><h1>Lumen</h1>", reset: true } });
  const result = await reader.page("https://lumen.example/");
  expect(result).toMatchObject({ code: "READER_PARTIAL", status: 200, html: "<html><body><h1>Lumen</h1>" });
  expect(PARTIAL_CODES.has(result.code!)).toBe(true);
  expect(PARTIAL_CODES.has("READER_TOO_LARGE")).toBe(true);
});

// Review I2, spec §2 Out and §3 rule 4: never a third-party platform's pages, refused before any request (robots.txt included).
test.each([
  "https://www.facebook.com/lumenmedspa", "https://m.facebook.com/lumen", "https://fb.com/lumen", "https://www.instagram.com/lumen/",
  "https://www.tiktok.com/@lumen", "https://www.yelp.com/biz/lumen-austin", "https://yelp.ca/biz/lumen", "https://www.google.com/maps/place/lumen",
  "https://www.google.com/search", "https://maps.google.com/", "https://www.google.co.uk/maps", "https://maps.app.goo.gl/abc", "https://g.page/lumen", "https://g.co/kgs/abc",
  // Batch A re-review Minor A: the platforms' short and alternate domains, and every Google host but a business's own Google Site
  "https://instagr.am/lumenspa", "https://ig.me/m/lumenspa", "https://fb.watch/abc123/", "https://m.me/lumenspa", "https://www.messenger.com/t/lumenspa",
  "https://m.google.com/", "https://share.google/abc123", "https://business.google.com/", "https://www.google.com.au/maps",
  // Batch B fix round 1, M11: Google's own short domain, and YouTube (a Google platform) with its short domain
  "https://goo.gle/abc123", "https://www.youtube.com/@lumenspa", "https://m.youtube.com/watch", "https://youtu.be/abc123",
])("a platform page is refused before any request: %s", async (url) => {
  const { reader, spies } = setup({});
  expect(await reader.page(url)).toMatchObject({ code: "READER_PLATFORM_REFUSED", status: 0, html: null });
  expect((await reader.robots(new URL(url).origin)).code).toBe("READER_PLATFORM_REFUSED");
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});

test("a business's own site on a platform-like name is read, and a robots.txt that redirects to a platform closes the site unread", async () => {
  for (const url of ["https://sites.google.com/view/lumen", "https://notfacebook.com/", "https://lumen-yelp.example/", "https://notyoutube.com/", "https://goo.gle.example/"]) {
    expect((await setup({ [url]: { status: 200, body: "<p>ok</p>" } }).reader.page(url)).code, url).toBeNull();
  }
  const { reader, calls } = setup({ "https://lumen.example/robots.txt": { status: 301, headers: { location: "https://www.facebook.com/robots.txt" } } });
  expect(await reader.page("https://lumen.example/")).toMatchObject({ code: "READER_PLATFORM_REFUSED" });
  expect(calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt"]);
});

// Task R6a-5 fix round 2 (EN451): the one shared-host list (hosts.ts): directories, link pages and a site builder's own domain are refused
// like the platforms; a business's own site on a builder's subdomain is read.
test.each(["https://linktr.ee/lumenspa", "https://www.angi.com/companylist/us/tx/austin/lumen.htm", "https://www.yellowpages.com/austin-tx/mip/lumen",
  "https://www.bbb.org/us/tx/austin/profile/lumen", "https://nextdoor.com/pages/lumen/", "https://www.wix.com/", "https://wixsite.com/", "https://www.linkedin.com/company/lumen"])(
  "a directory, a link page or a builder's own domain is refused before any request: %s", async (url) => {
    const { reader, spies } = setup({});
    expect(await reader.page(url)).toMatchObject({ code: "READER_PLATFORM_REFUSED", status: 0, html: null });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

test("a business's own site on a site builder's subdomain is read", async () => {
  // carry C214: the builders a full audit meets most (Wix, GoDaddy, Square, Weebly) and Squarespace
  for (const url of ["https://lumen.wixsite.com/spa", "https://lumen.godaddysites.com/", "https://lumen.square.site/", "https://lumen.weebly.com/", "https://lumen.squarespace.com/"]) {
    expect((await setup({ [url]: { status: 200, body: "<p>ok</p>" } }).reader.page(url)).code, url).toBeNull();
  }
});

// Review M7: a robots.txt that does not answer in full closes the site, even when the page itself would answer.
test("a robots.txt whose connection fails, or breaks off after its headers, closes the site and the page is not asked", async () => {
  const failed = setup({ "https://lumen.example/robots.txt": { error: "ECONNRESET" }, "https://lumen.example/": { status: 200, body: "<p>open</p>" } });
  expect(await failed.reader.page("https://lumen.example/")).toMatchObject({ code: "READER_UNREACHABLE", html: null });
  expect(failed.calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt"]);
  const broken = setup({
    "https://lumen.example/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\n", reset: true, headers: { "content-type": "text/plain" } },
    "https://lumen.example/": { status: 200, body: "<p>open</p>" },
  });
  expect(await broken.reader.page("https://lumen.example/")).toMatchObject({ code: "ROBOTS_UNREADABLE", html: null });
  expect(broken.calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt"]);
});

// Task RXc-1 fix round 1 (EN537, review I2): a reader made with a cap waits at most that long for a site's Crawl-delay; without one, as long
// as the site asks (the audit's reader).
test("a cap on the Crawl-delay: the knowledge reader waits at most its cap, the audit's as long as the site asks", async () => {
  const robots = { "https://lumen.example/robots.txt": { status: 200, body: "User-agent: *\nCrawl-delay: 120\n", headers: { "content-type": "text/plain" } } };
  const capped = setup(robots, PUBLIC, { maxCrawlDelayMs: 30_000 });
  await capped.reader.page("https://lumen.example/");
  expect(capped.slept).toEqual([30_000]);
  const audit = setup(robots);
  await audit.reader.page("https://lumen.example/");
  expect(audit.slept).toEqual([120_000]);
});

// Review M1: a caller's deadline. A request whose turn (the gap or a long Crawl-delay) comes after it is not made: READER_DEFERRED, and
// the next call may try again.
test("a request whose turn comes after the caller's deadline is deferred, not waited for", async () => {
  const slow = setup({ "https://lumen.example/robots.txt": { status: 200, body: "User-agent: *\nCrawl-delay: 86400\n", headers: { "content-type": "text/plain" } } });
  const start = Date.parse("2026-10-22T15:00:00Z");
  expect(await slow.reader.page("https://lumen.example/", start + 60_000)).toMatchObject({ code: "READER_DEFERRED", status: 0, html: null });
  expect(slow.slept).toEqual([]);
  expect(slow.calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt"]);
  // with room, it waits and reads
  expect(await slow.reader.page("https://lumen.example/", start + 90_000_000)).toMatchObject({ code: null });
  expect(slow.slept).toEqual([86_400_000]);
  // a deferred robots.txt is not kept: the next call asks for it
  const first = setup({});
  expect(await first.reader.page("https://lumen.example/", start - 1)).toMatchObject({ code: "READER_DEFERRED" });
  expect(await first.reader.page("https://lumen.example/")).toMatchObject({ code: null, status: 404 });
});

// Review M2: calls made together each take their own turn.
test("pages asked at the same time go out at least a second apart", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.parse("2026-10-22T15:00:00Z") });
  try {
    const fake = fakeSite({}, () => Date.now());
    const reader = createReader({ lookup: fakeDns(PUBLIC) as never, request: fake.request, httpRequest: fake.httpRequest });
    const all = Promise.all(["/a", "/b", "/c", "/d"].map((p) => reader.page(`https://lumen.example${p}`)));
    await vi.advanceTimersByTimeAsync(10_000);
    await all;
    const at = fake.calls.map((c) => c.at).sort((a, b) => a - b);
    expect(at).toHaveLength(5); // robots.txt and four pages
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(1_000);
  } finally {
    vi.useRealTimers();
  }
});

// Review N4 (kills mutation M15): an address with a user name or password is refused by the reader itself, before any request.
test("an address with credentials is refused before any request", async () => {
  const { reader, spies } = setup({});
  expect(await reader.page("https://user:pass@lumen.example/")).toMatchObject({ code: "READER_URL_REFUSED" });
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});

// Review N5: a robots.txt answering 429 asks us to wait, so the site is closed this time (as Google reads it), not opened as a 4xx.
test("a robots.txt answering 429 closes the site", async () => {
  const { reader, calls } = setup({ "https://lumen.example/robots.txt": { status: 429, body: "" }, "https://lumen.example/": { status: 200, body: "<p>x</p>" } });
  expect(await reader.page("https://lumen.example/")).toMatchObject({ code: "ROBOTS_UNREADABLE" });
  expect(calls.map((c) => c.url)).toEqual(["https://lumen.example/robots.txt"]);
});
