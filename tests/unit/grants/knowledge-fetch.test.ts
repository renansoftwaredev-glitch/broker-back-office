// Phase 3 Task 7 (spec §5.5): the official-document fetcher against a fake https.request and a fake lookup; nothing here opens a socket.
// The fake request does what Node does for a host name: it asks options.lookup for the addresses (all: true, as happy eyeballs does) and
// "connects" to what that hands back. Every request takes its host's turn from `admin`, a stand-in for grant_host_turn (FR-2 L-1), so every
// test fetches from hosts of its own.
import { EventEmitter } from "node:events";
import type https from "node:https";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Admin, JobError } from "@/lib/grants/jobs/queue";
import {
  FETCH_MAX_BYTES, FETCH_TIMEOUT_MS, fetchOfficial, HOST_GAP_MS, hostAllowed, isPublicAddress, manualOnlyHosts, officialUrl, registrableDomain,
} from "@/lib/grants/knowledge/fetch";
import { autoLicence, FEDERAL_DOMAINS } from "@/lib/grants/knowledge/licence";

type Address = { address: string; family: number };
// `hang`: no answer until the request's signal aborts it; `error`: the request fails with that error (a TLS refusal, say)
type Reply = { status: number; headers?: Record<string, string>; body?: Readable | string | Buffer; hang?: boolean; error?: NodeJS.ErrnoException };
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
        if (r.error) return void process.nextTick(() => req.emit("error", r.error));
        if (r.hang) return void options.signal!.addEventListener("abort", () => req.emit("error", new Error("aborted")));
        const res = r.body instanceof Readable ? r.body : Readable.from([Buffer.from(r.body ?? "")]);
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

// grant_host_turn as the database keeps it, one table for every worker: the wait until p_gap_ms after the turn booked last, which it books
// when the wait is at most p_max_ms (FR-2 fix round 1)
const turns = new Map<string, number>();
const turnsOf = (answer: (host: string, gapMs: number, maxMs: number) => { data: number | null; error: { code: string } | null }) =>
  ({ rpc: vi.fn(async (_name: string, args: { p_host: string; p_gap_ms: number; p_max_ms: number }) => answer(args.p_host, args.p_gap_ms, args.p_max_ms)) }) as unknown as
    Admin & { rpc: ReturnType<typeof vi.fn> };
const admin = turnsOf((host, gapMs, maxMs) => {
  const at = Math.max(Date.now(), (turns.get(host) ?? -Infinity) + gapMs);
  if (at - Date.now() <= maxMs) turns.set(host, at);
  return { data: at - Date.now(), error: null };
});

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

  it("takes every host the licence treats as federal, .fed.us too (Task 13b: one federal-host rule)", () => {
    for (const host of ["www.fs.fed.us", "WWW.FS.FED.US", "www.army.mil", ...FEDERAL_DOMAINS, ...FEDERAL_DOMAINS.map((d) => `www.${d}`)]) {
      expect(autoLicence(host).licence_status, host).toBe("public_domain_us_gov");
      expect(hostAllowed(host, []), host).toBe(true);
    }
    for (const host of ["fed.us", "evilfed.us", "fed.us.evil.com", "www.fs.fed.us.evil.com"]) expect(hostAllowed(host, []), host).toBe(false);
  });
});

describe("isPublicAddress", () => {
  it("refuses private, loopback, link-local, CGNAT, unique-local, unspecified and IPv4-mapped private addresses", () => {
    for (const ip of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "100.64.0.1", "100.127.255.254", "0.0.0.0", "192.168.1.1", "172.16.0.1", "::1", "::",
      "::ffff:10.0.0.5", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%eth0", "not an address",
      "64:ff9b::a00:5", "2002:a00:5::", "224.0.0.1", "ff02::1", "192.0.2.1", "198.51.100.1", "203.0.113.1", "2001:db8::1"]) { // NAT64, 6to4, multicast, documentation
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
    expect(await fetchOfficial(`http://${fresh()}/x`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "not_https" });
    expect(await fetchOfficial("https://example.com/x", { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "host_not_allowed" });
    expect(await fetchOfficial(`https://${fresh()}./x`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "bad_url" });
    expect(await fetchOfficial("https://user@www.nsf.gov/x", { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "bad_url" });
    expect(await fetchOfficial(`https://${fresh()}:8443/x`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "port_not_allowed" });
    expect(await fetchOfficial(`https://${fresh()}:0/x`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "port_not_allowed" });
    expect([lookup.mock.calls.length, calls.length]).toEqual([0, 0]);
  });

  it("takes port 443 written out, as the default", async () => {
    const host = fresh();
    const { request, calls } = fakeRequest(() => PDF);
    expect(await fetchOfficial(`https://${host}:443/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toMatchObject({ status: "ok", finalUrl: `https://${host}/x` });
    expect(calls[0]!.options.port).toBeUndefined();
  });

  it("refuses a redirect to another port (redirect_not_allowed)", async () => {
    const { request } = fakeRequest(() => ({ status: 302, headers: { location: `https://${fresh()}:8443/x.pdf` } }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "redirect_not_allowed" });
  });

  it("refuses a .gov host a manual_only source lists (blocked_terms), before any lookup", async () => {
    const lookup = PUBLIC();
    const { request, calls } = fakeRequest(() => PDF);
    expect(await fetchOfficial("https://WWW.ECFR.GOV/current/title-2", { admin, allowedHosts: [], blockedHosts: ["www.ecfr.gov"], request, lookup }))
      .toEqual({ status: "blocked_terms", code: "blocked_terms" });
    expect([lookup.mock.calls.length, calls.length]).toEqual([0, 0]);
    // a listed host is blocked even when another source lists it too
    expect(await fetchOfficial("https://www.law.cornell.edu/cfr", { admin, allowedHosts: ["www.law.cornell.edu"], blockedHosts: ["www.law.cornell.edu"], request, lookup }))
      .toEqual({ status: "blocked_terms", code: "blocked_terms" });
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], blockedHosts: ["www.ecfr.gov"], request, lookup: PUBLIC() })).toMatchObject({ status: "ok" });
  });

  it("refuses a redirect to a manual_only host the same way (blocked_terms)", async () => {
    const { request, calls } = fakeRequest(() => ({ status: 302, headers: { location: "https://www.ecfr.gov/current/title-2" } }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], blockedHosts: ["www.ecfr.gov"], request, lookup: PUBLIC() }))
      .toEqual({ status: "blocked_terms", code: "blocked_terms" });
    expect(calls.map((c) => c.options.hostname)).not.toContain("www.ecfr.gov");
  });

  it("refuses a host that resolves to a private, loopback, metadata or IPv6 loopback address (private_address), and sends nothing", async () => {
    for (const ip of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "::1"]) {
      const { request, calls } = fakeRequest(() => PDF);
      expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request, lookup: fakeLookup([ip]) })).toEqual({ status: "failed", code: "private_address" });
      expect(calls).toHaveLength(0);
    }
  });

  it("refuses one answer that mixes a public and a private address", async () => {
    const { request, calls } = fakeRequest(() => PDF);
    const lookup = fakeLookup(["93.184.216.34", "10.0.0.5"]);
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "private_address" });
    expect(calls).toHaveLength(0);
  });

  it("refuses a redirect from nsf.gov to example.org (redirect_not_allowed)", async () => {
    const from = fresh();
    const { request, calls } = fakeRequest(() => ({ status: 302, headers: { location: "https://example.org/x.pdf" } }));
    expect(await fetchOfficial(`https://${from}/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "redirect_not_allowed" });
    expect(calls).toHaveLength(1);
  });

  it("refuses a redirect to http (redirect_not_allowed)", async () => {
    const { request } = fakeRequest(() => ({ status: 301, headers: { location: `http://${fresh()}/x.pdf` } }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "redirect_not_allowed" });
  });

  it("follows 3 redirects inside the allowlist and refuses a fourth (too_many_redirects)", async () => {
    const hosts = [fresh(), fresh(), fresh(), fresh(), fresh()];
    const { request, calls } = fakeRequest(({ host }) => ({ status: 302, headers: { location: `https://${hosts[hosts.indexOf(host) + 1]}/next` } }));
    expect(await fetchOfficial(`https://${hosts[0]}/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "too_many_redirects" });
    expect(calls.map((c) => c.options.hostname)).toEqual(hosts.slice(0, 4));

    const ok = [fresh(), fresh(), fresh(), fresh()];
    const three = fakeRequest(({ host }) => (host === ok[3] ? PDF : { status: 307, headers: { location: `https://${ok[ok.indexOf(host) + 1]}/next` } }));
    expect(await fetchOfficial(`https://${ok[0]}/x`, { admin, allowedHosts: [], request: three.request, lookup: PUBLIC() })).toMatchObject({ status: "ok", finalUrl: `https://${ok[3]}/next` });
  });

  it("refuses a redirect to a host that resolves privately, checking the address again on that hop", async () => {
    const [first, second] = [fresh(), fresh()];
    const lookup = vi.fn(async (host: string) => (host === first ? ["93.184.216.34"] : ["10.0.0.5"]));
    const { request, calls } = fakeRequest(() => ({ status: 302, headers: { location: `https://${second}/x` } }));
    expect(await fetchOfficial(`https://${first}/x`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "private_address" });
    expect([lookup.mock.calls.map(([h]) => h), calls.length]).toEqual([[first, second], 1]);
  });
});

// Gate 3A M-7: a redirect to another site (LIVE CHECK 18: ecfr.gov's docs page sent us to unblock.federalregister.gov, a bot check) is never
// saved as the document
describe("fetchOfficial follows a redirect only on the item's own site", () => {
  it("names the site as the registrable domain: the last two labels, three under fed.us", () => {
    expect(registrableDomain("grants.nih.gov")).toBe("nih.gov");
    expect(registrableDomain("WWW.NIH.GOV")).toBe("nih.gov");
    expect(registrableDomain("unblock.federalregister.gov")).toBe("federalregister.gov");
    expect(registrableDomain("www.ecfr.gov")).toBe("ecfr.gov");
    expect(registrableDomain("www.army.mil")).toBe("army.mil");
    expect(registrableDomain("www.fs.fed.us")).toBe("fs.fed.us");
    expect(registrableDomain("www.law.cornell.edu")).toBe("cornell.edu");
  });

  it("follows grants.nih.gov to www.nih.gov, the same site", async () => {
    const { request, calls } = fakeRequest(({ host }) => (host === "grants.nih.gov" ? { status: 301, headers: { location: "https://www.nih.gov/g3a/policy.pdf" } } : PDF));
    expect(await fetchOfficial("https://grants.nih.gov/g3a/policy", { admin, allowedHosts: [], request, lookup: PUBLIC() }))
      .toMatchObject({ status: "ok", finalUrl: "https://www.nih.gov/g3a/policy.pdf" });
    expect(calls.map((c) => c.options.hostname)).toEqual(["grants.nih.gov", "www.nih.gov"]);
  });

  it("refuses www.ecfr.gov to unblock.federalregister.gov, another .gov site, with nothing asked of it (redirect_not_allowed)", async () => {
    const lookup = PUBLIC();
    const { request, calls } = fakeRequest(() => ({ status: 302, headers: { location: "https://unblock.federalregister.gov/?reason=automated" } }));
    expect(await fetchOfficial("https://www.ecfr.gov/g3a/docs", { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "redirect_not_allowed" });
    expect([calls.map((c) => c.options.hostname), lookup.mock.calls.map(([h]) => h)]).toEqual([["www.ecfr.gov"], ["www.ecfr.gov"]]);
  });
});

describe("fetchOfficial pinning", () => {
  it("resolves once and connects to the checked address, with the Host header, server name and generic agent of the original host", async () => {
    const lookup = fakeLookup(["93.184.216.34"], ["10.0.0.5"]); // a second answer would rebind to a private address
    const host = fresh();
    const { request, calls } = fakeRequest(() => PDF);
    const result = await fetchOfficial(`https://${host}/doc.pdf?v=2#part`, { admin, allowedHosts: [], request, lookup });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.connectedTo).toEqual([{ address: "93.184.216.34", family: 4 }]);
    expect(calls[0]!.options).toMatchObject({ hostname: host, servername: host, path: "/doc.pdf?v=2", method: "GET", agent: false,
                                              headers: { host, "user-agent": "TrifectaCRM-grants/1.0" } });
    // the single-address form of Node's lookup gets the same address
    calls[0]!.options.lookup!(host, {}, (_e, address, family) => expect([address, family]).toEqual(["93.184.216.34", 4]));
    expect(result).toEqual({
      status: "ok", bytes: Buffer.from("%PDF-1.7 fake"), mime: "application/pdf", finalUrl: `https://${host}/doc.pdf?v=2#part`, httpStatus: 200,
      etag: '"v1"', lastModified: "Mon, 02 Nov 2026 10:00:00 GMT", charset: null, origin: { data_origin: "live", retrieved_from: `https://${host}` },
    });
  });

  it("hands Node every checked address (all public), so it can fall back from one to the next", async () => {
    const { request, calls } = fakeRequest(() => PDF);
    const host = fresh();
    expect((await fetchOfficial(`https://${host}/x`, { admin, allowedHosts: [], request, lookup: fakeLookup(["2606:2800:220:1::1", "93.184.216.34"]) })).status).toBe("ok");
    expect(calls[0]!.connectedTo).toEqual([{ address: "2606:2800:220:1::1", family: 6 }, { address: "93.184.216.34", family: 4 }]);
    calls[0]!.options.lookup!(host, {}, (_e, address, family) => expect([address, family]).toEqual(["2606:2800:220:1::1", 6]));
  });

  it("fetches a host on an approved source's list (Cornell, the unofficial mirror)", async () => {
    const { request } = fakeRequest(() => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: "<p>x</p>" }));
    expect(await fetchOfficial("https://www.law.cornell.edu/cfr/text/2/200.1", { admin, allowedHosts: ["www.law.cornell.edu"], request, lookup: PUBLIC() }))
      .toMatchObject({ status: "ok", mime: "text/html", charset: "utf-8", origin: { data_origin: "live", retrieved_from: "https://www.law.cornell.edu" } });
  });

  it("reads a PDF sent as application/octet-stream or with no type as a PDF only when its first bytes are %PDF-", async () => {
    const mimeOf = async (headers: Record<string, string>, body: string) =>
      ((await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request: fakeRequest(() => ({ status: 200, headers, body })).request, lookup: PUBLIC() })) as { mime: string }).mime;
    expect(await mimeOf({ "content-type": "application/octet-stream" }, "%PDF-1.7 x")).toBe("application/pdf");
    expect(await mimeOf({}, "%PDF-1.7 x")).toBe("application/pdf");
    expect(await mimeOf({ "content-type": "application/octet-stream" }, "PK zip")).toBe("application/octet-stream");
    expect(await mimeOf({ "content-type": "application/octet-stream" }, " %PDF-1.7")).toBe("application/octet-stream"); // byte 0 only
    expect(await mimeOf({ "content-type": "text/html; charset=windows-1252" }, "%PDF-1.7 x")).toBe("text/html"); // a stated type is kept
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
    expect(await fetchOfficial(`https://${fresh()}/big.pdf`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "too_large", code: "too_large" });
    expect(pulled).toBeGreaterThan(FETCH_MAX_BYTES / chunk.length);
    expect(pulled).toBeLessThan(50);
  });

  it("sends the stored ETag and Last-Modified, and a 304 is not_modified", async () => {
    const { request, calls } = fakeRequest(() => ({ status: 304 }));
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { admin, allowedHosts: [], etag: '"v1"', lastModified: "Mon, 02 Nov 2026 10:00:00 GMT", request, lookup: PUBLIC() }))
      .toEqual({ status: "not_modified" });
    expect(calls[0]!.options.headers).toMatchObject({ "if-none-match": '"v1"', "if-modified-since": "Mon, 02 Nov 2026 10:00:00 GMT" });
  });

  it("gives a certificate refusal its own code (tls_error) and any other socket failure network", async () => {
    const cert = fakeRequest(() => ({ status: 0, error: Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }) }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request: cert.request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "tls_error" });
    const name = fakeRequest(() => ({ status: 0, error: Object.assign(new Error("altname"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }) }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request: name.request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "tls_error" });
    const reset = fakeRequest(() => ({ status: 0, error: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) }));
    expect(await fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request: reset.request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "network" });
  });

  it("ends timeout when one 30 s deadline runs out, in the request or in the lookup", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { request } = fakeRequest(() => ({ status: 0, hang: true }));
    const hung = fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() });
    const slowDns = fetchOfficial(`https://${fresh()}/x`, { admin, allowedHosts: [], request, lookup: () => new Promise<string[]>(() => {}) });
    let settled = false;
    void Promise.race([hung, slowDns]).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect([await hung, await slowDns]).toEqual([{ status: "failed", code: "timeout" }, { status: "failed", code: "timeout" }]);
  });

  it("the deadline covers every hop together, not each one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const [first, second] = [fresh(), fresh()];
    // the first hop answers a redirect after 20 s; the second never answers, so the fetch ends 10 s later, 30 s after it began
    const { request } = fakeRequest(({ host }) => (host === first ? { status: 302, headers: { location: `https://${second}/x` } } : { status: 0, hang: true }));
    const slow = ((options: https.RequestOptions, cb: (res: Readable) => void) =>
      request(options, (res) => void setTimeout(() => cb(res), options.hostname === first ? 20_000 : 0))) as unknown as typeof request;
    let settled = false;
    const result = fetchOfficial(`https://${first}/x`, { admin, allowedHosts: [], request: slow, lookup: PUBLIC() });
    void result.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ status: "failed", code: "timeout" });
  });

  it("gives an error status as its code, and a failed lookup as unreachable", async () => {
    const { request } = fakeRequest(() => ({ status: 404, body: "gone" }));
    const gone = `https://${fresh()}/x.pdf`;
    expect(await fetchOfficial(gone, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({ status: "failed", code: "http_404", httpStatus: 404, finalUrl: gone, retryAfterMs: null });
    const lookup = vi.fn(async () => Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })));
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { admin, allowedHosts: [], request, lookup })).toEqual({ status: "failed", code: "unreachable" });
    expect(await fetchOfficial(`https://${fresh()}/x.pdf`, { admin, allowedHosts: [], request, lookup: fakeLookup([]) })).toEqual({ status: "failed", code: "unreachable" });
  });

  it("Task 50: an error status comes with the address the redirects ended at and a 429's Retry-After", async () => {
    const [first, second] = [fresh(), fresh()]; // one site (nsf.gov), two hosts: no host gap between the hops
    const { request } = fakeRequest(({ host }): Reply =>
      host === first ? { status: 302, headers: { location: `https://${second}/busy` } } : { status: 429, headers: { "retry-after": "120" }, body: "slow down" });
    expect(await fetchOfficial(`https://${first}/x`, { admin, allowedHosts: [], request, lookup: PUBLIC() })).toEqual({
      status: "failed", code: "http_429", httpStatus: 429, finalUrl: `https://${second}/busy`, retryAfterMs: 120_000,
    });
  });

  it("Task 50 fix round 1 (T50-b): with noFollow a redirect is reported, never followed: its status and where it points, one request", async () => {
    const [first, second] = [fresh(), fresh()];
    const { request, calls } = fakeRequest(({ host }): Reply => (host === first ? { status: 302, headers: { location: "/apply/login?x=1" } } : PDF));
    expect(await fetchOfficial(`https://${first}/grants/x`, { admin, allowedHosts: [], request, lookup: PUBLIC(), noFollow: true })).toEqual({
      status: "failed", code: "http_302", httpStatus: 302, finalUrl: `https://${first}/apply/login?x=1`, retryAfterMs: null,
    });
    const away = fakeRequest((): Reply => ({ status: 301, headers: { location: `https://${second}/elsewhere` } }));
    expect(await fetchOfficial(`https://${fresh()}/p`, { admin, allowedHosts: [], request: away.request, lookup: PUBLIC(), noFollow: true }))
      .toMatchObject({ status: "failed", code: "http_301", httpStatus: 301, finalUrl: `https://${second}/elsewhere` });
    const odd = fakeRequest((): Reply => ({ status: 302, headers: { location: "mailto:someone@example.gov" } })); // not an address a check stores
    expect(await fetchOfficial(`https://${fresh()}/p`, { admin, allowedHosts: [], request: odd.request, lookup: PUBLIC(), noFollow: true }))
      .toEqual({ status: "failed", code: "http_302", httpStatus: 302, finalUrl: undefined, retryAfterMs: null });
    expect([calls.length, away.calls.length, odd.calls.length]).toEqual([1, 1, 1]);
  });

  it("Task 50 fix round 1 (T50-c): a Retry-After is kept as given up to 30 days", async () => {
    const reply = (seconds: number) => fakeRequest((): Reply => ({ status: 429, headers: { "retry-after": String(seconds) } })).request;
    const day = 86_400;
    expect(await fetchOfficial(`https://${fresh()}/robots.txt`, { admin, allowedHosts: [], request: reply(10 * day), lookup: PUBLIC() })).toMatchObject({ retryAfterMs: 10 * day * 1000 });
    expect(await fetchOfficial(`https://${fresh()}/robots.txt`, { admin, allowedHosts: [], request: reply(60 * day), lookup: PUBLIC() })).toMatchObject({ retryAfterMs: 30 * day * 1000 });
  });

  it("Task 50: sends the user agent it is given (the page monitor's identified one), else the generic one", async () => {
    const { request, calls } = fakeRequest(() => PDF);
    await fetchOfficial(`https://${fresh()}/a.pdf`, { admin, allowedHosts: [], request, lookup: PUBLIC(), userAgent: "TestGrantMonitor (+https://agency.example.com/monitor)" });
    await fetchOfficial(`https://${fresh()}/b.pdf`, { admin, allowedHosts: [], request, lookup: PUBLIC() });
    expect(calls.map((c) => (c.options.headers as Record<string, string>)["user-agent"])).toEqual([
      "TestGrantMonitor (+https://agency.example.com/monitor)", "TrifectaCRM-grants/1.0",
    ]);
  });

  it("waits 10 s before a second request to the same host", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const host = fresh();
    const { request, calls } = fakeRequest(() => PDF);
    await fetchOfficial(`https://${host}/a.pdf`, { admin, allowedHosts: [], request, lookup: PUBLIC() });
    const second = fetchOfficial(`https://${host}/b.pdf`, { admin, allowedHosts: [], request, lookup: PUBLIC() });
    const other = fetchOfficial(`https://${fresh()}/c.pdf`, { admin, allowedHosts: [], request, lookup: PUBLIC() }); // another host does not wait
    await vi.advanceTimersByTimeAsync(HOST_GAP_MS - 1);
    expect(calls.map((c) => c.options.path)).toEqual(["/a.pdf", "/c.pdf"]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await second).status).toBe("ok");
    expect((await other).status).toBe("ok");
    expect(calls.map((c) => c.options.path)).toEqual(["/a.pdf", "/c.pdf", "/b.pdf"]);
  });

  it("FR-2 L-1: each request asks the database for its host's turn, so a turn another worker booked holds it off", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const host = fresh();
    const elsewhere = turnsOf(() => ({ data: 4_000, error: null })); // another worker's request to the host went 6 s ago
    const { request, calls } = fakeRequest(() => PDF);
    const fetched = fetchOfficial(`https://${host}/a.pdf`, { admin: elsewhere, allowedHosts: [], request, lookup: PUBLIC() });
    await vi.advanceTimersByTimeAsync(3_999);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect((await fetched).status).toBe("ok");
    expect(elsewhere.rpc.mock.calls).toEqual([["grant_host_turn", { p_host: host, p_gap_ms: HOST_GAP_MS, p_max_ms: 120_000 }]]);
  });

  it("FR-2 L-1: with turnTaken the caller took the first request's turn; a redirect's next hop takes its own", async () => {
    const [first, second] = [fresh(), fresh()];
    const own = turnsOf(() => ({ data: 0, error: null }));
    const { request } = fakeRequest(({ host }) => (host === first ? { status: 302, headers: { location: `https://${second}/b.pdf` } } : PDF));
    expect(await fetchOfficial(`https://${first}/a`, { admin: own, allowedHosts: [], request, lookup: PUBLIC(), turnTaken: true })).toMatchObject({ status: "ok" });
    expect(own.rpc.mock.calls.map(([, args]) => args.p_host)).toEqual([second]);
  });

  it("FR-2 L-1: a turn the database cannot book ends the fetch with that error and sends nothing, so the job is tried again", async () => {
    const broken = turnsOf(() => ({ data: null, error: { code: "57014" } }));
    const { request, calls } = fakeRequest(() => PDF);
    await expect(fetchOfficial(`https://${fresh()}/a.pdf`, { admin: broken, allowedHosts: [], request, lookup: PUBLIC() })).rejects.toThrow("database error 57014");
    expect(calls).toHaveLength(0);
  });
});

describe("FR-2 fix round 1: the turn's limit and the caller's check of each hop", () => {
  it("a turn past its limit (120 s, or turnUntil) is neither booked nor waited: a transient JobError with when to try again, and nothing sent", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const late = turnsOf(() => ({ data: 150_000, error: null })); // other workers' turns queue 150 s ahead
    const { request, calls } = fakeRequest(() => PDF);
    const error = await fetchOfficial(`https://${fresh()}/a.pdf`, { admin: late, allowedHosts: [], request, lookup: PUBLIC() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobError);
    expect([(error as JobError).code, (error as JobError).retryable, (error as JobError).retryAfterMs]).toEqual(["host_busy", true, 150_000]);
    await fetchOfficial(`https://${fresh()}/b.pdf`, { admin: late, allowedHosts: [], request, lookup: PUBLIC(), turnUntil: Date.now() + 5_000 }).catch(() => undefined);
    expect([calls, late.rpc.mock.calls.map(([, args]) => args.p_max_ms)]).toEqual([[], [120_000, 5_000]]);
  });

  it("hop is asked before each request, after the address's own refusals, and gives the gap of its turn or why it is never asked for", async () => {
    const [first, second] = [fresh(), fresh()];
    const own = turnsOf(() => ({ data: 0, error: null }));
    const { request, calls } = fakeRequest(({ host }) => (host === first ? { status: 302, headers: { location: `https://${second}/private/b.pdf` } } : PDF));
    const hop = vi.fn(async (url: URL) => (url.pathname.startsWith("/private/") ? "blocked_robots" : 30_000));
    expect(await fetchOfficial(`https://${first}/a`, { admin: own, allowedHosts: [], request, lookup: PUBLIC(), hop })).toEqual({ status: "failed", code: "blocked_robots" });
    expect([hop.mock.calls.map(([url]) => url.href), calls.map((c) => c.options.hostname), own.rpc.mock.calls.map(([, args]) => args.p_gap_ms)])
      .toEqual([[`https://${first}/a`, `https://${second}/private/b.pdf`], [first], [30_000]]);
    // an address the fetcher refuses (a port, review Minor 3) is never handed to hop, and takes no turn
    expect(await fetchOfficial(`https://${fresh()}:8443/x`, { admin: own, allowedHosts: [], request, lookup: PUBLIC(), hop })).toEqual({ status: "failed", code: "port_not_allowed" });
    expect([hop.mock.calls.length, own.rpc.mock.calls.length]).toEqual([2, 1]);
  });
});

describe("manualOnlyHosts (FR-2 L-3)", () => {
  it("blocks a manual_only source's listed hosts, and its home page's host with its www. twin", () => {
    expect(manualOnlyHosts([
      { automation: "manual_only", home_url: "https://www.rd.usda.gov/programs", allowed_hosts: null },
      { automation: "manual_only", home_url: "https://ecfr.gov/", allowed_hosts: ["www.ecfr.gov"] },
      { automation: "allowed", home_url: "https://www.nsf.gov/", allowed_hosts: ["www.nsf.gov"] },
      { automation: "manual_only", home_url: null, allowed_hosts: ["www.law.cornell.edu"] },
      { automation: "manual_only", home_url: "not a url", allowed_hosts: null },
    ])).toEqual(["www.rd.usda.gov", "rd.usda.gov", "www.ecfr.gov", "ecfr.gov", "www.ecfr.gov", "www.law.cornell.edu"]);
  });
});
