// The audit's reader (spec §14): public pages only, through the engine's SSRF guard (createSafePage: every address checked, the socket
// pinned to it, http on port 80 and https on 443 only). It obeys robots.txt (robots.ts) for each origin it reads, never sends a query
// string, a cookie or an auth header, keeps text/html only, cuts a page at 2 MB, waits at least a second (or the site's Crawl-delay)
// between requests to one site, and follows at most 3 redirects for a page, each within the site or from http to https.
// A caller's deadline (`notAfter`, epoch ms) keeps a long Crawl-delay from holding a run: a request whose turn comes after it is not made.
import "server-only";
import { createHash } from "node:crypto";
import type dns from "node:dns";
import type http from "node:http";
import type https from "node:https";
import { ProviderError } from "@/lib/automation/errors";
import { createSafePage, type SafePage } from "@/lib/automation/net";
import { defaultSleep } from "@/lib/ghl/throttle";
import { isSharedHost } from "./hosts";
import { siteHost } from "./parse";
import { crawlDelayMs, isAllowed, robotsFrom, type RobotsRules } from "./robots";
import { BOT_TOKEN, READER_MAX_BYTES, READER_MAX_REDIRECTS, READER_MIN_GAP_MS, READER_TIMEOUT_MS, ROBOTS_MAX_BYTES, ROBOTS_MAX_REDIRECTS } from "./thresholds";

export type ReaderCode =
  | "READER_URL_REFUSED"
  | "READER_ADDRESS_REFUSED"
  | "READER_TOO_LARGE"
  | "READER_PARTIAL"
  | "READER_TIMEOUT"
  | "READER_NOT_HTML"
  | "READER_REDIRECT_REFUSED"
  | "READER_CERTIFICATE"
  | "READER_UNREACHABLE"
  | "READER_PLATFORM_REFUSED"
  | "READER_DEFERRED"
  | "ROBOTS_DISALLOWED"
  | "ROBOTS_UNREADABLE";

// `html` only for a 2xx text/html answer; `hsts` is the final answer's Strict-Transport-Security. A page read only in part keeps what came,
// marked READER_TOO_LARGE (cut at 2 MB) or READER_PARTIAL (the timer, or the connection broke off after the headers): no absence is drawn
// from it (site-rules.ts, `partial`).
export type PageResult = {
  url: string;
  final_url: string;
  status: number;
  fetched_at: string;
  html: string | null;
  sha256: string | null;
  hsts: boolean;
  code: ReaderCode | null;
};
// `code` when robots.txt could not be asked at all (the address, the certificate, no answer): its rules then close the site. A robots.txt
// that breaks off after its headers is no answer either (closed): the rest of it may have closed a path. READER_DEFERRED: its turn came
// after the caller's deadline; nothing was asked, and the next call asks again.
export type RobotsResult = { rules: RobotsRules; status: number | null; code: ReaderCode | null };

export const PARTIAL_CODES: ReadonlySet<ReaderCode> = new Set<ReaderCode>(["READER_TOO_LARGE", "READER_PARTIAL"]);

export type Reader = { robots(origin: string, notAfter?: number): Promise<RobotsResult>; page(url: string, notAfter?: number): Promise<PageResult> };

type ReaderOptions = {
  lookup?: typeof dns.lookup;
  request?: typeof https.request;
  httpRequest?: typeof http.request;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  // Task RXc-1 fix round 1 (EN537, I2): the longest wait for a site's Crawl-delay; none for the audit (it waits as long as a site asks)
  maxCrawlDelayMs?: number;
};

const CODES: Record<string, ReaderCode> = {
  WEBHOOK_URL_REFUSED: "READER_URL_REFUSED",
  WEBHOOK_ADDRESS_REFUSED: "READER_ADDRESS_REFUSED",
  WEBHOOK_TIMEOUT: "READER_TIMEOUT",
  PAGE_CERTIFICATE: "READER_CERTIFICATE",
  READER_PLATFORM_REFUSED: "READER_PLATFORM_REFUSED",
  READER_DEFERRED: "READER_DEFERRED",
};
const codeOf = (error: unknown): ReaderCode => (error instanceof ProviderError ? CODES[error.code] : undefined) ?? "READER_UNREACHABLE";

// Spec §2 Out and §3 rule 4: the reader never reads a third-party platform's pages (their data comes from official APIs or a person).
// Whole labels: facebook.com and m.facebook.com, never notfacebook.com. The platforms' short and alternate domains too (Facebook's fb.com,
// fb.me, fb.watch, m.me and messenger.com; Instagram's instagr.am and ig.me; Google's goo.gl, goo.gle, g.page, g.co and any host under its
// own .google domain, such as share.google; YouTube, a Google platform, and its youtu.be). Yelp under any country domain. Every
// google.<country> host but sites.google.<country>, where a business's own site lives.
// Task R6a-5 fix round 2 (EN451): the hosts are the one shared-host list (hosts.ts), so directories, link pages and a site builder's own
// domain are refused too; a business's own site on a builder's subdomain (joes.wixsite.com) is read.
export const isPlatformHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return (isSharedHost(host) && !/^sites\.google\./.test(host))
    || /(?:^|\.)google$/.test(host)
    || /(?:^|\.)yelp\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host)
    || (/(?:^|\.)google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host) && !/^sites\.google\./.test(host));
};

// http or https on its own port, with no credentials; the query and fragment are dropped, never sent.
function clean(href: string, base?: string): URL | null {
  if (!URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.port !== "" || url.username || url.password) return null;
  url.search = "";
  url.hash = "";
  return url;
}

// "TrifectaAuditBot/1.0 (+info page)", the info page from AUDIT_BOT_INFO_URL when it is set (spec §14, "For Renan" item 3).
const agent = () => {
  const info = process.env.AUDIT_BOT_INFO_URL?.trim();
  return info ? `${BOT_TOKEN}/1.0 (+${info})` : `${BOT_TOKEN}/1.0`;
};

const isRedirect = (status: number, location: string | null) => status >= 300 && status < 400 && location !== null;

export function createReader(opts: ReaderOptions = {}): Reader {
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? (() => new Date());
  const net = { lookup: opts.lookup, request: opts.request, httpRequest: opts.httpRequest, allowHttp: true, timeoutMs: READER_TIMEOUT_MS };
  const getPage = createSafePage({ ...net, maxBytes: READER_MAX_BYTES });
  const getRobots = createSafePage({ ...net, maxBytes: ROBOTS_MAX_BYTES });
  const last = new Map<string, number>(); // site -> when it was last asked
  const delay = new Map<string, number>(); // site -> the longest Crawl-delay its robots.txt files ask for
  const robotsByOrigin = new Map<string, Promise<RobotsResult>>(); // for this reader's life, one audit run: far under RFC 9309's 24 h

  // Every request goes through here: a platform host is refused before anything else; then the request takes the site's next turn (the
  // gap after the last turn given, so calls made together each wait their own), or is deferred when that turn is after `notAfter`.
  const ask = async (get: SafePage, url: string, accept: string, notAfter: number | undefined) => {
    if (isPlatformHost(new URL(url).hostname)) throw new ProviderError("READER_PLATFORM_REFUSED", null, false, null);
    const site = siteHost(url);
    const at = now().getTime();
    const before = last.get(site);
    const turn = before === undefined ? at : Math.max(at, before + Math.max(READER_MIN_GAP_MS, delay.get(site) ?? 0));
    if (notAfter !== undefined && turn > notAfter) throw new ProviderError("READER_DEFERRED", null, false, null);
    last.set(site, turn);
    if (turn > at) await sleep(turn - at);
    return get(url, { "user-agent": agent(), accept });
  };

  const fetchRobots = async (origin: string, notAfter: number | undefined): Promise<RobotsResult> => {
    let url = `${origin}/robots.txt`;
    for (let hop = 0; hop <= ROBOTS_MAX_REDIRECTS; hop++) {
      let answer;
      try {
        answer = await ask(getRobots, url, "text/plain", notAfter);
      } catch (error) {
        return { rules: robotsFrom(null, null), status: null, code: codeOf(error) };
      }
      // RFC 9309 §2.3.1.2: at least five redirects, even to another host; each is checked by the guard again
      const next = isRedirect(answer.status, answer.location) ? clean(answer.location!, url) : null;
      if (next) {
        url = next.href;
        continue;
      }
      const rules = robotsFrom(answer.partial ? null : answer.status, isRedirect(answer.status, answer.location) || answer.partial ? null : answer.text);
      const site = siteHost(origin);
      delay.set(site, Math.max(delay.get(site) ?? 0, Math.min(crawlDelayMs(rules), opts.maxCrawlDelayMs ?? Infinity)));
      return { rules, status: answer.status, code: null };
    }
    return { rules: robotsFrom(null, null), status: null, code: null }; // more redirects than that: no answer, so closed
  };

  const robots = (origin: string, notAfter?: number) => {
    let result = robotsByOrigin.get(origin);
    if (!result) {
      robotsByOrigin.set(origin, (result = fetchRobots(origin, notAfter)));
      void result.then((r) => r.code === "READER_DEFERRED" && robotsByOrigin.delete(origin)); // never asked: ask next time
    }
    return result;
  };

  const page = async (input: string, notAfter?: number): Promise<PageResult> => {
    const done = (over: Partial<PageResult>): PageResult => ({
      url: input, final_url: input, status: 0, fetched_at: now().toISOString(), html: null, sha256: null, hsts: false, code: null, ...over,
    });
    let url = clean(input);
    if (!url) return done({ code: "READER_URL_REFUSED" });
    for (let hop = 0; ; hop++) {
      const allowed = await robots(url.origin, notAfter);
      if (allowed.code) return done({ final_url: url.href, code: allowed.code });
      // closed because robots.txt could not be read (5xx, 429, broken off, too many redirects: robotsFrom's "disallow"), not because the
      // site asks it (fix round 1, M2): its own reason
      if (allowed.rules.all === "disallow") return done({ final_url: url.href, code: "ROBOTS_UNREADABLE" });
      if (!isAllowed(allowed.rules, url.pathname)) return done({ final_url: url.href, code: "ROBOTS_DISALLOWED" });
      let answer;
      try {
        answer = await ask(getPage, url.href, "text/html", notAfter);
      } catch (error) {
        return done({ final_url: url.href, code: codeOf(error) });
      }
      const at = { final_url: url.href, status: answer.status, hsts: answer.hsts };
      if (isRedirect(answer.status, answer.location)) {
        const next = clean(answer.location!, url.href);
        const within = next !== null && siteHost(next.href) === siteHost(url.href) && !(url.protocol === "https:" && next.protocol === "http:");
        if (!within || hop >= READER_MAX_REDIRECTS) return done({ ...at, code: "READER_REDIRECT_REFUSED" });
        url = next;
        continue;
      }
      if (answer.status < 200 || answer.status >= 300) return done(at);
      if (!/^text\/html(?:\s*;|$)/i.test(answer.contentType?.trim() ?? "")) return done({ ...at, code: "READER_NOT_HTML" });
      const sha256 = createHash("sha256").update(answer.text).digest("hex");
      return done({ ...at, html: answer.text, sha256, code: answer.cut ? "READER_TOO_LARGE" : answer.partial ? "READER_PARTIAL" : null });
    }
  };

  return { robots, page };
}
