import "server-only";
// Phase 3 Task 7 (spec §5.5): an official document's bytes. https on port 443 only; the host ends in .gov or .mil on a label boundary, is a
// federal body's host (federalHost of licence.ts, .fed.us too: Task 13b), or is exactly a host of an approved source's allowed_hosts (ruling
// T7-a). Being fetched is not being public domain: the licence comes from
// autoLicence and grant_knowledge_item_auto. Each hop waits its host's turn, resolves the host once, refuses unless every address is
// public, and connects only to the checked addresses (Host header and TLS server name the original host); at most 3 redirects, each
// checked as the first request and kept on the address's own site (registrableDomain, Gate 3A M-7); a host a manual_only source lists
// is blocked_terms on any hop, under the .gov and .mil rule too; one 30 s deadline covers the lookups and every hop. The body streams up
// to 25 MB and is only ever returned as bytes: never executed, never written to disk. Failures are codes, never a URL.
// Phase 3 Task 50: the page monitor sends its own identified agent (userAgent), and an error status also gives the status, the address the
// redirects ended at and a 429's or 503's Retry-After, so the monitor can tell a moved page and back off (task-50-carries.md carries 9, 11).
// Fix round 1 (ruling T50-b): with noFollow a redirect is never followed but reported, as its status and where it points; every other guard
// (https, port, host, addresses, deadline) stays. A Retry-After is kept up to 30 days (ruling T50-c).
// FR-2 (security review L-1 to L-3): each hop's turn is the database's (grant_host_turn through the worker's client), so the 10 s gap holds
// across worker instances; a caller that took the first request's turn itself (a Crawl-delay) says so with turnTaken. The robots read and
// the robots verdict of the page monitor live here, shared with a scheduled official-document fetch, and so do the hosts a manual_only
// source blocks (manualOnlyHosts: its listed hosts and its home page's host with its www. twin).
// FR-2 fix round 1 (fr2-review.md Minors 1 to 3): a caller's hop check runs before each request, after the address's own refusals, and gives
// that request's gap (a scheduled document fetch reads robots.txt there, for each redirect too); a turn is waited only until turnUntil (or
// 120 s), and one past it is neither booked nor waited (a transient JobError); a host fetchOfficial refuses takes no turn for its robots.txt.
import dns from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { CERTIFICATE, isBlockedAddress } from "@/lib/automation/net";
import { retryAfterMs } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import { type RobotsVerdict, robotsVerdict } from "../discovery/robots";
import { type Admin, JobError } from "../jobs/queue";
import { federalHost } from "./licence";

export const FETCH_MAX_BYTES = 25 * 1024 * 1024; // [A] spec §5.5
export const FETCH_TIMEOUT_MS = 30_000; // the whole fetch, from its first lookup to its last byte
export const FETCH_MAX_REDIRECTS = 3;
export const HOST_GAP_MS = 10_000;
const RETRY_AFTER_MAX_MS = 30 * 24 * 3_600_000; // ruling T50-c: a robots hold is honoured as given, up to 30 days
export const USER_AGENT = "TrifectaCRM-grants/1.0"; // the generic agent every grants connector sends (spec §5)

type Origin = { data_origin: "live" | "simulated"; retrieved_from: string };
// charset: the Content-Type's, lower case, or null (fix round 1, ruling T7-b: HTML is decoded with it)
export type FetchResult =
  | { status: "ok"; bytes: Uint8Array; mime: string; charset: string | null; finalUrl: string; httpStatus: number; etag: string | null; lastModified: string | null; origin: Origin }
  | { status: "not_modified" }
  | { status: "too_large" | "failed" | "blocked_terms"; code: string; httpStatus?: number; finalUrl?: string; retryAfterMs?: number | null };
type FetchOptions = {
  admin: Admin; // FR-2 L-1: every request takes its host's turn through grant_host_turn, shared by every worker
  turnTaken?: boolean; // FR-2 L-1: the caller took the first request's turn itself (hostTurn, with its own gap); a redirect's hop takes its own
  turnUntil?: number; // fix round 1 (Minor 2): the latest a request may start (epoch ms), from the handler's deadline; else 120 s from its turn
  // fix round 1 (Minor 1): asked before each request, its redirects' too, once the address passed its own refusals: the gap the request keeps
  // from the host's last one, or the code of why it is never asked for (a scheduled document fetch's robots.txt)
  hop?: (url: URL) => Promise<number | string>;
  allowedHosts: readonly string[];
  blockedHosts?: readonly string[]; // fix round 2: the hosts of a source marked manual_only, refused even under the .gov and .mil rule
  etag?: string | null;
  lastModified?: string | null;
  request?: typeof https.request;
  lookup?: (host: string) => Promise<string[]>;
  userAgent?: string; // Task 50: the page monitor's identified agent instead of the generic one
  noFollow?: boolean; // Task 50 fix round 1 (T50-b): a redirect ends the fetch as failed http_3xx, with where it points as finalUrl
};

/** False for private, loopback, link-local, CGNAT, unique-local, unspecified and IPv4-mapped private addresses (the webhook guard's list). */
export const isPublicAddress = (ip: string): boolean => !isBlockedAddress(ip);

// Task 13b: every host the licence treats as federal (federalHost: .fed.us too) is allowed, so the two never disagree.
export const hostAllowed = (host: string, allowedHosts: readonly string[]): boolean =>
  /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(gov|mil)$/.test(host.toLowerCase()) || federalHost(host) || allowedHosts.some((h) => h.toLowerCase() === host.toLowerCase());

/**
 * The site a host belongs to (its registrable domain), the one a redirect may stay within (Gate 3A M-7): grants.nih.gov and www.nih.gov are
 * nih.gov, unblock.federalregister.gov is federalregister.gov. shortcut: the last two labels (three under fed.us), the rule for .gov, .mil
 * and .fed.us; no public suffix list, so a host under a two-part suffix such as co.uk reads as that suffix. Add the list before a source on
 * such a host is ever allowed.
 */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().split(".");
  return labels.slice(host.toLowerCase().endsWith(".fed.us") ? -3 : -2).join(".");
}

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

// Where a redirect points, when a check can store it (grant_source_checks.final_url: http or https, printable ASCII, at most 2000), else undefined
const CHECKED_URL = /^https?:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$/;
const pointsTo = (location: string, from: URL): string | undefined => {
  const href = URL.canParse(location, from) ? new URL(location, from).href : "";
  return href.length <= 2000 && CHECKED_URL.test(href) ? href : undefined;
};

// Why an address may not be requested, or null when it may.
function refusal(url: URL | null, opts: FetchOptions): string | null {
  if (url && url.protocol !== "https:") return "not_https";
  if (!url || officialUrl(url.href) === null) return "bad_url";
  if (url.port !== "") return "port_not_allowed"; // the parser drops a written-out :443, so any port left is another one
  if (opts.blockedHosts?.some((h) => h.toLowerCase() === url.hostname)) return "blocked_terms"; // hostname is lower case already
  return hostAllowed(url.hostname, opts.allowedHosts) ? null : "host_not_allowed";
}

export async function fetchOfficial(url: string, opts: FetchOptions): Promise<FetchResult> {
  const base = testBase("GRANT_DOCS_BASE_URL");
  let target = URL.canParse(url) ? new URL(url) : null;
  const site = target ? registrableDomain(target.hostname) : "";
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    for (let redirects = 0; ; redirects++) {
      // Gate 3A M-7: a redirect to another site (a bot check, say) is never saved as the document
      const refused = refusal(target, opts) ?? (registrableDomain(target!.hostname) === site ? null : "redirect_not_allowed");
      // a source's terms refuse automated reads on any hop; any other refusal of a redirect is redirect_not_allowed
      if (refused === "blocked_terms") return { status: "blocked_terms", code: "blocked_terms" };
      if (refused) return failed(redirects === 0 ? refused : "redirect_not_allowed");
      const gap = opts.hop ? await opts.hop(target!) : HOST_GAP_MS;
      if (typeof gap === "string") return failed(gap);
      if (!base && !(redirects === 0 && opts.turnTaken)) await hostTurn(opts.admin, target!.hostname, gap, opts.turnUntil); // the mock is no host to spare
      // started after the first host's turn; a later hop's turn counts against it
      timer ??= setTimeout(() => deadline.abort(), FETCH_TIMEOUT_MS);
      deadline.signal.throwIfAborted();
      const res = await send(target!, base, opts, deadline.signal);
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (status !== 304 && status >= 300 && status < 400 && location) {
        res.destroy();
        if (opts.noFollow) return { status: "failed", code: `http_${status}`, httpStatus: status, finalUrl: pointsTo(location, target!), retryAfterMs: null };
        if (redirects === FETCH_MAX_REDIRECTS) return failed("too_many_redirects");
        target = URL.canParse(location, target!) ? new URL(location, target!) : null;
        continue;
      }
      if (status < 200 || status > 299) {
        res.destroy();
        if (status === 304) return { status: "not_modified" };
        const retry = typeof res.headers["retry-after"] === "string" ? res.headers["retry-after"] : null;
        return status >= 100 && status <= 599
          ? { status: "failed", code: `http_${status}`, httpStatus: status, finalUrl: target!.href, retryAfterMs: retryAfterMs(retry, RETRY_AFTER_MAX_MS) }
          : failed(`http_${status}`);
      }
      const bytes = await body(res);
      if (!bytes) return { status: "too_large", code: "too_large" };
      const header = (name: string) => (typeof res.headers[name] === "string" ? (res.headers[name] as string) : null);
      const type = header("content-type");
      const declared = type?.split(";")[0]!.trim().toLowerCase() || "application/octet-stream"; // no type reads as the generic one
      // a PDF sent with a generic type is read as one only when its first bytes say so (ruling T7-d)
      const mime = declared === "application/octet-stream" && bytes.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : declared;
      return {
        status: "ok", bytes, mime, charset: /;\s*charset="?([^";\s]+)/i.exec(type ?? "")?.[1]!.toLowerCase() ?? null, finalUrl: target!.href,
        httpStatus: status, etag: header("etag"), lastModified: header("last-modified"), origin: docsOrigin(target!.href),
      };
    }
  } catch (error) {
    if (error instanceof TurnFailed || error instanceof JobError) throw error; // the database's error or a turn too late, never the site's: tried again
    if (error instanceof Refused) return failed(error.code);
    if (deadline.signal.aborted) return failed("timeout");
    // a refused certificate (expired, self-signed, another host's) fails the same way on every try
    return failed(CERTIFICATE.test(String((error as { code?: unknown }).code ?? "")) ? "tls_error" : "network");
  } finally {
    clearTimeout(timer);
  }
}

class TurnFailed extends Error {}

const TURN_WAIT_MAX_MS = 120_000; // fix round 1 (Minor 2): with no deadline a turn is waited at most this long (ruling T50-d's bound)

/**
 * Waits for the host's turn, `gapMs` after the turn booked last by any worker (FR-2 L-1: grant_host_turn books it and says how long to wait,
 * in one statement, so workers that overlap queue a gap apart). Fix round 1 (Minor 2): only until `until`; a turn past it is not booked, and
 * the job ends with a transient JobError (host_busy) that runs it again once that turn would have come, never sleeping past its run. Throws
 * when the database cannot book it.
 */
export async function hostTurn(admin: Admin, host: string, gapMs = HOST_GAP_MS, until = Date.now() + TURN_WAIT_MAX_MS): Promise<void> {
  const maxMs = Math.min(Math.max(0, Math.floor(until - Date.now())), 86_400_000);
  const { data: waitMs, error } = await admin.rpc("grant_host_turn", { p_host: host, p_gap_ms: gapMs, p_max_ms: maxMs });
  if (error) throw new TurnFailed(`Could not take a host's turn (database error ${error.code ?? "unknown"})`);
  if (waitMs > maxMs) throw new JobError("host_busy", true, waitMs);
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

// ---------------------------------------------------------------- robots.txt and a source's blocked hosts (Task 50; FR-2 L-2, L-3)

const ROBOTS_KEEP_MS = 24 * 3_600_000; // RFC 9309 §2.4: a robots.txt is kept at most 24 hours
const ROBOTS_MAX_BYTES = 512_000; // what robotsVerdict reads (RFC 9309 §2.5)
// ruling T50-d: a longer Crawl-delay is a manual check, because the wait would outlive the worker run (route maxDuration 300 s)
const MAX_DELAY_MS = 120_000;

/** A host's robots.txt answer: its HTTP status (0 when nothing answered), its body and the fetch's failure code, kept until `until`. */
export type Robots = { status: number; body: string; code: string | null; until: number };
/** fetchOfficial's refusals before any request: nothing answered, nothing was asked, so no robots status and no hold (Task 50 M-3) */
export const REFUSED: ReadonlySet<string> = new Set(["bad_url", "not_https", "port_not_allowed", "host_not_allowed", "blocked_terms", "private_address"]);
/** RFC 9309 §2.3.1.3: a 4xx (but a 429) is no rules; anything else that is not a 2xx is complete disallow (§2.3.1.4, ruling T49-c) */
export const robotsAnswered = (status: number): boolean => (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 429);

// shortcut: the robots cache lives in this process; a new process reads robots.txt again (each read takes its host's turn in the database),
// and the monitor stores a hold longer than this run on the page (grant_watch_due). Move it to the database if the extra reads ever matter.
const robotsByHost = new Map<string, Robots>();

/**
 * The host's robots.txt answer, read with `opts` (its turn taken first, 10 s after the host's last request) and kept 24 hours; no answer holds
 * the host for its Retry-After as given (up to 30 days, T50-c), else 24 hours. A refusal is not kept, and (fix round 1, Minor 3) takes no
 * turn: nothing is asked. Its own redirects are followed inside its site, as RFC 9309 §2.3.1.2 asks, with no hop check.
 */
export async function robotsOf(host: string, opts: FetchOptions): Promise<Robots> {
  const kept = robotsByHost.get(host);
  if (kept && Date.now() < kept.until) return kept;
  const url = `https://${host}/robots.txt`;
  const refused = refusal(new URL(url), opts);
  if (refused) return { status: 0, body: "", code: refused, until: Date.now() };
  await hostTurn(opts.admin, host, HOST_GAP_MS, opts.turnUntil);
  const r = await fetchOfficial(url, { ...opts, hop: undefined, turnTaken: true });
  const failure = r.status === "failed" || r.status === "too_large" || r.status === "blocked_terms" ? r : null;
  const status = r.status === "ok" ? r.httpStatus : (failure?.httpStatus ?? 0);
  const robots: Robots = {
    status, body: r.status === "ok" ? new TextDecoder().decode(r.bytes.subarray(0, ROBOTS_MAX_BYTES)) : "", code: failure?.code ?? null,
    until: Date.now() + (robotsAnswered(status) ? ROBOTS_KEEP_MS : (failure?.retryAfterMs || ROBOTS_KEEP_MS)), // carry 11: never read again before its Retry-After; 0 or none holds 24 hours
  };
  if (!REFUSED.has(robots.code ?? "")) robotsByHost.set(host, robots);
  return robots;
}

/**
 * For a robots file that answered (robotsAnswered): the gap a request for `path` keeps from the host's last one (10 s, or its Crawl-delay
 * when longer), or why it is never asked for: robots_disallow (a rule, or rules that throw when read for the address: carry 13, fail
 * closed) or crawl_delay_too_long (a Crawl-delay past what a worker run can wait, T50-d).
 */
export function robotsGap(robots: Robots, path: string, agent: string): number | "robots_disallow" | "crawl_delay_too_long" {
  let verdict: RobotsVerdict;
  try {
    verdict = robotsVerdict(robots.status, robots.body, path, agent);
  } catch {
    return "robots_disallow"; // carry 13: never fetch after an error
  }
  if (!verdict.allowed) return "robots_disallow";
  const delayMs = (verdict.crawlDelaySec ?? 0) * 1_000;
  return delayMs > MAX_DELAY_MS ? "crawl_delay_too_long" : Math.max(HOST_GAP_MS, delayMs);
}

/** A host and its "www." twin (as grant_watched_page_add reads a source's site). */
export const withWww = (host: string): string[] => [host, host.startsWith("www.") ? host.slice(4) : `www.${host}`];

/** The hosts a manual_only source blocks, even under the .gov and .mil rule (fix round 2; FR-2 L-3): its listed hosts, and its home page's host with its www. twin. */
export const manualOnlyHosts = (sources: readonly { automation: string | null; home_url: string | null; allowed_hosts: string[] | null }[]): string[] =>
  sources.filter((s) => s.automation === "manual_only").flatMap((s) => [
    ...(s.allowed_hosts ?? []), ...(s.home_url && URL.canParse(s.home_url) ? withWww(new URL(s.home_url).hostname) : []),
  ]);

const resolveHost = async (host: string): Promise<string[]> => (await dns.promises.lookup(host, { all: true })).map((a) => a.address);
// node:dns takes no signal: the lookup races the deadline instead
const abortedBy = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

async function send(target: URL, base: string | null, opts: FetchOptions, signal: AbortSignal): Promise<IncomingMessage> {
  const headers: Record<string, string> = { "user-agent": opts.userAgent ?? USER_AGENT };
  if (opts.etag) headers["if-none-match"] = opts.etag;
  if (opts.lastModified) headers["if-modified-since"] = opts.lastModified;
  if (base) {
    // tests and the e2e run only (testBase refuses it in production): the path and query go to the mock, whose address is not checked
    const mock = new URL(base + target.pathname + target.search);
    return call(mock.protocol === "https:" ? https.request : http.request, mock, { headers, signal });
  }
  const addresses = await Promise.race([(opts.lookup ?? resolveHost)(target.hostname), abortedBy(signal)]).catch((error: unknown) => {
    throw signal.aborted ? error : new Refused("unreachable");
  });
  if (addresses.length === 0) throw new Refused("unreachable");
  if (!addresses.every(isPublicAddress)) throw new Refused("private_address");
  // Node asks this for the host's addresses and connects only to those checked above: a second DNS answer is never asked for
  const all = addresses.map((address) => ({ address, family: isIP(address) }));
  const pinned: LookupFunction = (_host, options, callback) => (options.all ? callback(null, all) : callback(null, all[0]!.address, all[0]!.family));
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
async function body(res: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > FETCH_MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
