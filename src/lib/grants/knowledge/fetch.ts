import "server-only";
// Phase 3 Task 7 (spec §5.5): an official document's bytes. https only; the host ends in .gov or .mil on a label boundary, or is exactly a
// host of an approved source's allowed_hosts (ruling T7-a). Being fetched is not being public domain: the licence comes from autoLicence and
// grant_knowledge_item_auto. Each hop waits its host's turn, resolves the host once, refuses unless every address is public, and connects
// to the checked address (Host header and TLS server name the original host); at most 3 redirects, each checked as the first request.
// The body streams up to 25 MB and is only ever returned as bytes: never executed, never written to disk. Failures are codes, never a URL.
import dns from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isBlockedAddress } from "@/lib/automation/net";
import { testBase } from "@/lib/connectors/test-override";

export const FETCH_MAX_BYTES = 25 * 1024 * 1024; // [A] spec §5.5
export const FETCH_TIMEOUT_MS = 30_000; // each request; 4 hops and their host gaps stay inside the route's time after the worker's budget
export const FETCH_MAX_REDIRECTS = 3;
export const HOST_GAP_MS = 10_000;

type Origin = { data_origin: "live" | "simulated"; retrieved_from: string };
export type FetchResult =
  | { status: "ok"; bytes: Uint8Array; mime: string; finalUrl: string; httpStatus: number; etag: string | null; lastModified: string | null; origin: Origin }
  | { status: "not_modified" }
  | { status: "too_large" | "failed" | "blocked_terms"; code: string };
type FetchOptions = {
  allowedHosts: readonly string[];
  etag?: string | null;
  lastModified?: string | null;
  request?: typeof https.request;
  lookup?: (host: string) => Promise<string[]>;
};

/** False for private, loopback, link-local, CGNAT, unique-local, unspecified and IPv4-mapped private addresses (the webhook guard's list). */
export const isPublicAddress = (ip: string): boolean => !isBlockedAddress(ip);

export const hostAllowed = (host: string, allowedHosts: readonly string[]): boolean =>
  /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(gov|mil)$/.test(host.toLowerCase()) || allowedHosts.some((h) => h.toLowerCase() === host.toLowerCase());

// private.grant_knowledge_url_ok (migration 20261115000520): an ASCII host name with no empty label or trailing dot, no user info, then
// printable ASCII. The URL parser keeps a trailing dot and user info, so its href is checked too.
const URL_OK = /^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$/;

/** The address as the URL parser writes it when the knowledge tables (and autoLicence) accept it; else null. */
export function officialUrl(raw: string): string | null {
  if (!URL.canParse(raw)) return null;
  const href = new URL(raw).href;
  return href.length <= 2000 && !href.includes("\\") && URL_OK.test(href) ? href : null;
}

/** The origin a document of `url` is recorded with (F4): the mock's while GRANT_DOCS_BASE_URL is set, else the document's own. */
export function docsOrigin(url: string): Origin {
  const base = testBase("GRANT_DOCS_BASE_URL");
  return base ? { data_origin: "simulated", retrieved_from: new URL(base).origin } : { data_origin: "live", retrieved_from: new URL(url).origin };
}

class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
const failed = (code: string): FetchResult => ({ status: "failed", code });

// Why an address may not be requested, or null when it may.
function refusal(url: URL | null, allowedHosts: readonly string[]): string | null {
  if (url && url.protocol !== "https:") return "not_https";
  if (!url || officialUrl(url.href) === null) return "bad_url";
  return hostAllowed(url.hostname, allowedHosts) ? null : "host_not_allowed";
}

export async function fetchOfficial(url: string, opts: FetchOptions): Promise<FetchResult> {
  const base = testBase("GRANT_DOCS_BASE_URL");
  let target = URL.canParse(url) ? new URL(url) : null;
  let signal: AbortSignal | null = null;
  try {
    for (let redirects = 0; ; redirects++) {
      const refused = refusal(target, opts.allowedHosts);
      if (refused) return failed(redirects === 0 ? refused : "redirect_not_allowed");
      if (!base) await hostTurn(target!.hostname); // the mock is no host to spare
      signal = AbortSignal.timeout(FETCH_TIMEOUT_MS); // after the wait, so the request gets its whole 30 s
      const res = await send(target!, base, opts, signal);
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (status !== 304 && status >= 300 && status < 400 && location) {
        res.destroy();
        if (redirects === FETCH_MAX_REDIRECTS) return failed("too_many_redirects");
        target = URL.canParse(location, target!) ? new URL(location, target!) : null;
        continue;
      }
      if (status < 200 || status > 299) {
        res.destroy();
        return status === 304 ? { status: "not_modified" } : failed(`http_${status}`);
      }
      const bytes = await body(res);
      if (!bytes) return { status: "too_large", code: "too_large" };
      const header = (name: string) => (typeof res.headers[name] === "string" ? (res.headers[name] as string) : null);
      return {
        status: "ok", bytes, mime: header("content-type")?.split(";")[0]!.trim().toLowerCase() || "application/octet-stream", finalUrl: target!.href,
        httpStatus: status, etag: header("etag"), lastModified: header("last-modified"), origin: docsOrigin(target!.href),
      };
    }
  } catch (error) {
    return failed(error instanceof Refused ? error.code : signal?.aborted ? "timeout" : "network");
  }
}

// shortcut: per-process host gap, move to the database when more than one worker runs
const nextTurn = new Map<string, number>();
async function hostTurn(host: string): Promise<void> {
  const at = Math.max(Date.now(), nextTurn.get(host) ?? 0);
  nextTurn.set(host, at + HOST_GAP_MS); // taken before waiting, so calls that overlap queue one gap apart
  if (at > Date.now()) await new Promise((resolve) => setTimeout(resolve, at - Date.now()));
}

const resolveHost = async (host: string): Promise<string[]> => (await dns.promises.lookup(host, { all: true })).map((a) => a.address);

async function send(target: URL, base: string | null, opts: FetchOptions, signal: AbortSignal): Promise<IncomingMessage> {
  const headers: Record<string, string> = {};
  if (opts.etag) headers["if-none-match"] = opts.etag;
  if (opts.lastModified) headers["if-modified-since"] = opts.lastModified;
  if (base) {
    // tests and the e2e run only (testBase refuses it in production): the path and query go to the mock, whose address is not checked
    const mock = new URL(base + target.pathname + target.search);
    return call(mock.protocol === "https:" ? https.request : http.request, mock, { headers, signal });
  }
  const addresses = await (opts.lookup ?? resolveHost)(target.hostname).catch(() => {
    throw new Refused("unreachable");
  });
  if (addresses.length === 0) throw new Refused("unreachable");
  if (!addresses.every(isPublicAddress)) throw new Refused("private_address");
  const address = addresses[0]!;
  const family = isIP(address);
  // Node asks this for the host's address and connects only to the one checked above: a second DNS answer is never asked for
  const pinned: LookupFunction = (_host, options, callback) => (options.all ? callback(null, [{ address, family }]) : callback(null, address, family));
  return call(opts.request ?? https.request, target, { headers: { ...headers, host: target.host }, servername: target.hostname, lookup: pinned, agent: false, signal });
}

function call(request: typeof https.request, url: URL, options: https.RequestOptions): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = request({ ...options, hostname: url.hostname, port: url.port || undefined, path: url.pathname + url.search, method: "GET" }, resolve);
    req.on("error", reject);
    req.end();
  });
}

// The body, or null past FETCH_MAX_BYTES: leaving the loop destroys the stream, so the rest is never read.
async function body(res: IncomingMessage): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > FETCH_MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
