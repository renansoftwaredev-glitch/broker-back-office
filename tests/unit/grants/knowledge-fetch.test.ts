// Phase 3 Task 7 (spec §5.5): the official-document fetcher against a fake https.request and a fake lookup; nothing here opens a socket.
// The fake request does what Node does for a host name: it asks options.lookup for the addresses (all: true, as happy eyeballs does) and
// "connects" to what that hands back. The host gap is per process, so every test fetches from hosts of its own.
import { EventEmitter } from "node:events";
import type https from "node:https";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOfficial, FETCH_MAX_BYTES, HOST_GAP_MS, hostAllowed, isPublicAddress, officialUrl } from "@/lib/grants/knowledge/fetch";

type Address = { address: string; family: number };
type Reply = { status: number; headers?: Record<string, string>; body?: Readable | string };
type Call = { options: https.RequestOptions; connectedTo: Address[] };

// Each request is answered by `reply` (by the call's host and path); the call records its options and the addresses it connected to.
function fakeRequest(reply: (call: { host: string; path: string }) => Reply) {
  const calls: Call[] = [];
  const request = ((options: https.RequestOptions, onResponse: (res: Readable) => void) => {
    const req = Object.assign(new EventEmitter(), { destroy: () => req, end: () => req });
    const call: Call = { options, connectedTo: [] };
    calls.push(call);
    req.end = () => {
      options.lookup!(String(options.hostname), { all: true }, (error, addresses) => {
        if (error) return void req.emit("error", error);
        call.connectedTo = addresses as unknown as Address[];
        const r = reply({ host: String(options.hostname), path: String(options.path) });
        const res = typeof r.body === "object" ? r.body : Readable.from([Buffer.from(r.body ?? "")]);
        process.nextTick(() => onResponse(Object.assign(res, { statusCode: r.status, headers: r.headers ?? {} })));
      });
      return req;
    };
    return req;
  }) as unknown as typeof https.request;
  return { request, calls };
}

// A lookup that answers `answers` in turn (the last one again after that).
function fakeLookup(...answers: string[][]) {
  let calls = 0;
  return vi.fn(async (host: string) => {
    void host;
    return answers[Math.min(calls++, answers.length - 1)]!;
  });
}
const PUBLIC = () => fakeLookup(["93.184.216.34"]);

let n = 0;
const fresh = (domain = "nsf.gov") => `h${++n}-${Date.now()}.${domain}`; // a host no other test has used, so no host gap applies
const PDF = { status: 200, headers: { "content-type": "application/pdf", etag: '"v1"', "last-modified": "Mon, 02 Nov 2026 10:00:00 GMT" }, body: "%PDF-1.7 fake" };

beforeEach(() => {
  vi.stubEnv("GRANT_DOCS_BASE_URL", ""); // the live path: the test config points the override at a closed port
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("hostAllowed (ruling T7-a)", () => {
  it("takes .gov and .mil only on a label boundary, and list entries exactly after lower-casing", () => {
    expect(hostAllowed("www.nsf.gov", [])).toBe(true);
    expect(hostAllowed("NSF.GOV", [])).toBe(true);
    expect(hostAllowed("army.mil", [])).toBe(true);
    expect(hostAllowed("evilgov", [])).toBe(false);
    expect(hostAllowed("nsf.gov.evil.com", [])).toBe(false);
    expect(hostAllowed("gov", [])).toBe(false);
    expect(hostAllowed("nsf.gov.", [])).toBe(false);
    const list = ["www.ecfr.gov", "www.govinfo.gov", "www.law.cornell.edu"];
    expect(hostAllowed("WWW.LAW.CORNELL.EDU", list)).toBe(true);
    expect(hostAllowed("law.cornell.edu", list)).toBe(false);
    expect(hostAllowed("evil.www.law.cornell.edu", list)).toBe(false);
    expect(hostAllowed("www.law.cornell.edu.evil.com", list)).toBe(false);
    expect(hostAllowed("example.com", [])).toBe(false);
  });
});

describe("isPublicAddress", () => {
  it("refuses private, loopback, link-local, CGNAT, unique-local, unspecified and IPv4-mapped private addresses", () => {
    for (const ip of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "100.64.0.1", "100.127.255.254", "0.0.0.0", "192.168.1.1", "172.16.0.1", "::1", "::",
      "::ffff:10.0.0.5", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%eth0", "not an address"]) {
      expect([ip, isPublicAddress(ip)]).toEqual([ip, false]);
    }
    for (const ip of ["93.184.216.34", "100.128.0.1", "2606:2800:220:1::1"]) expect([ip, isPublicAddress(ip)]).toEqual([ip, true]);
  });
});

describe("officialUrl", () => {
  it("writes the address as the URL parser does and refuses what the knowledge tables refuse", () => {
    expect(officialUrl("https://www.NSF.gov/a b.pdf")).toBe("https://www.nsf.gov/a%20b.pdf");
    expect(officialUrl("https://nsf.gov./x")).toBeNull(); // the parser keeps a trailing dot
    expect(officialUrl("https://user@nsf.gov/x")).toBeNull();
    expect(officialUrl("https://[::1]/x")).toBeNull();
    expect(officialUrl("http://www.nsf.gov/x")).toBeNull();
    expect(officialUrl("not a url")).toBeNull();
    expect(officialUrl(`https://www.nsf.gov/${"x".repeat(2_000)}`)).toBeNull();
  });
});

describe("fetchOfficial refusals", () => {
  it("refuses http (not_https), and a host off the allowlist (host_not_allowed), before any lookup", async () => {
    const lookup = PUBLIC();
    const { request, calls } = fakeRequest(() => PDF);
    expect(await fetchOfficial(`http://${fresh()}/x`, { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "not_https" });
    expect(await fetchOfficial("https://example.com/x", { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "host_not_allowed" });
    expect(await fetchOfficial(`https://${fresh()}./x`, { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "bad_url" });
    expect(await fetchOfficial("https://user@www.nsf.gov/x", { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "bad_url" });
    expect([lookup.mock.calls.length, calls.length]).toEqual([0, 0]);
  });

  it("refuses a host that resolves to a private, loopback, metadata or IPv6 loopback address (private_address), and sends nothing", async () => {
    for (const ip of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "::1"]) {
      const { request, calls } = fakeRequest(() => PDF);
      expect(await fetchOfficial(`https://${fresh()}/x`, { allowedHosts: [], request, lookup: fakeLookup([ip]) })).toEqual({ status: "failed", code: "private_address" });
      expect(calls).toHaveLength(0);
    }
  });

  it("refuses one answer that mixes a public and a private address", async () => {
    const { request, calls } = fakeRequest(() => PDF);
    const lookup = fakeLookup(["93.184.216.34", "10.0.0.5"]);
    expect(await fetchOfficial(`https://${fresh()}/x`, { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "private_address" });
    expect(calls).toHaveLength(0);
  });

  it("refuses a redirect from nsf.gov to example.org (redirect_not_allowed)", async () => {
    const from = fresh();
    const { request, calls } = fakeRequest(() => ({ status: 302, headers: { location: "https://example.org/x.pdf" } }));
    expect(await fetchOfficial(`https://${from}/x`, { allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "redirect_not_allowed" });
    expect(calls).toHaveLength(1);
  });

  it("refuses a redirect to http (redirect_not_allowed)", async () => {
    const { request } = fakeRequest(() => ({ status: 301, headers: { location: `http://${fresh()}/x.pdf` } }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "redirect_not_allowed" });
  });

  it("follows 3 redirects inside the allowlist and refuses a fourth (too_many_redirects)", async () => {
    const hosts = [fresh(), fresh(), fresh(), fresh(), fresh()];
    const { request, calls } = fakeRequest(({ host }) => ({ status: 302, headers: { location: `https://${hosts[hosts.indexOf(host) + 1]}/next` } }));
    expect(await fetchOfficial(`https://${hosts[0]}/x`, { allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "too_many_redirects" });
    expect(calls.map((c) => c.options.hostname)).toEqual(hosts.slice(0, 4));

    const ok = [fresh(), fresh(), fresh(), fresh()];
    const three = fakeRequest(({ host }) => (host === ok[3] ? PDF : { status: 307, headers: { location: `https://${ok[ok.indexOf(host) + 1]}/next` } }));
    expect(await fetchOfficial(`https://${ok[0]}/x`, { allowedHosts: [], request: three.request, lookup: PUBLIC() })).toMatchObject({ status: "ok", finalUrl: `https://${ok[3]}/next` });
  });

  it("refuses a redirect to a host that resolves privately, checking the address again on that hop", async () => {
    const [first, second] = [fresh(), fresh()];
    const lookup = vi.fn(async (host: string) => (host === first ? ["93.184.216.34"] : ["10.0.0.5"]));
    const { request, calls } = fakeRequest(() => ({ status: 302, headers: { location: `https://${second}/x` } }));
    expect(await fetchOfficial(`https://${first}/x`, { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "private_address" });
    expect([lookup.mock.calls.map(([h]) => h), calls.length]).toEqual([[first, second], 1]);
  });
});

describe("fetchOfficial pinning", () => {
  it("resolves once and connects to the checked address, with the Host header and server name of the original host", async () => {
    const lookup = fakeLookup(["93.184.216.34"], ["10.0.0.5"]); // a second answer would rebind to a private address
    const host = fresh();
    const { request, calls } = fakeRequest(() => PDF);
    const result = await fetchOfficial(`https://${host}/doc.pdf?v=2#part`, { allowedHosts: [], request, lookup });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.connectedTo).toEqual([{ address: "93.184.216.34", family: 4 }]);
    expect(calls[0]!.options).toMatchObject({ hostname: host, servername: host, path: "/doc.pdf?v=2", method: "GET", agent: false, headers: { host } });
    // the single-address form of Node's lookup gets the same address
    calls[0]!.options.lookup!(host, {}, (_e, address, family) => expect([address, family]).toEqual(["93.184.216.34", 4]));
    expect(result).toEqual({
      status: "ok", bytes: Buffer.from("%PDF-1.7 fake"), mime: "application/pdf", finalUrl: `https://${host}/doc.pdf?v=2#part`, httpStatus: 200,
      etag: '"v1"', lastModified: "Mon, 02 Nov 2026 10:00:00 GMT", origin: { data_origin: "live", retrieved_from: `https://${host}` },
    });
  });

  it("fetches a host on an approved source's list (Cornell, the unofficial mirror)", async () => {
    const { request } = fakeRequest(() => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: "<p>x</p>" }));
    expect(await fetchOfficial("https://www.law.cornell.edu/cfr/text/2/200.1", { allowedHosts: ["www.law.cornell.edu"], request, lookup: PUBLIC() }))
      .toMatchObject({ status: "ok", mime: "text/html", origin: { data_origin: "live", retrieved_from: "https://www.law.cornell.edu" } });
  });
});

describe("fetchOfficial limits", () => {
  it("ends a body over 25 MB too_large without reading it all", async () => {
    let pulled = 0;
    const chunk = Buffer.alloc(1024 * 1024);
    const body = Readable.from((function* () {
      for (let i = 0; i < 100; i++) {
        pulled++;
        yield chunk;
      }
    })());
    const { request } = fakeRequest(() => ({ status: 200, headers: { "content-type": "application/pdf" }, body }));
    expect(await fetchOfficial(`https://${fresh()}/big.pdf`, { allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "too_large", code: "too_large" });
    expect(pulled).toBeGreaterThan(FETCH_MAX_BYTES / chunk.length);
    expect(pulled).toBeLessThan(50);
  });

  it("sends the stored ETag and Last-Modified, and a 304 is not_modified", async () => {
    const { request, calls } = fakeRequest(() => ({ status: 304 }));
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { allowedHosts: [], etag: '"v1"', lastModified: "Mon, 02 Nov 2026 10:00:00 GMT", request, lookup: PUBLIC() }))
      .toEqual({ status: "not_modified" });
    expect(calls[0]!.options.headers).toMatchObject({ "if-none-match": '"v1"', "if-modified-since": "Mon, 02 Nov 2026 10:00:00 GMT" });
  });

  it("gives an error status as its code, and a failed lookup as unreachable", async () => {
    const { request } = fakeRequest(() => ({ status: 404, body: "gone" }));
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "http_404" });
    const lookup = vi.fn(async () => Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })));
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "unreachable" });
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { allowedHosts: [], request, lookup: fakeLookup([]) })).toEqual({ status: "failed", code: "unreachable" });
  });

  it("waits 10 s before a second request to the same host", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const host = fresh();
    const { request, calls } = fakeRequest(() => PDF);
    await fetchOfficial(`https://${host}/a.pdf`, { allowedHosts: [], request, lookup: PUBLIC() });
    const second = fetchOfficial(`https://${host}/b.pdf`, { allowedHosts: [], request, lookup: PUBLIC() });
    const other = fetchOfficial(`https://${fresh()}/c.pdf`, { allowedHosts: [], request, lookup: PUBLIC() }); // another host does not wait
    await vi.advanceTimersByTimeAsync(HOST_GAP_MS - 1);
    expect(calls.map((c) => c.options.path)).toEqual(["/a.pdf", "/c.pdf"]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await second).status).toBe("ok");
    expect((await other).status).toBe("ok");
    expect(calls.map((c) => c.options.path)).toEqual(["/a.pdf", "/c.pdf", "/b.pdf"]);
  });
});
