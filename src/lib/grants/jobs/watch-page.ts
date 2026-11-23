import "server-only";
// Phase 3 Task 50 (spec §5.7, §15.8; task-50-carries.md carries 1 to 4, 9, 11 to 13): the watch_page job, one check of one watched official
// page (payload { watched_page_id }), queued by grants-watch-hourly (private.grant_watch_due, at most one page per host per run). While the
// monitor's identity (GRANT_MONITOR_AGENT_NAME and GRANT_MONITOR_CONTACT_URL) is unset it makes no request at all, and it asks nothing of a page
// whose source is no longer approved with automation allowed. Every request goes through fetchOfficial (https only, the source's hosts, public
// addresses) with the identified agent, at least 10 s after the last one to its host, or the site's Crawl-delay when longer.
//  * robots.txt first, kept 24 hours per host. A 4xx means no rules. A 5xx, a 429 or no answer means complete disallow (robots_unreachable):
//    nothing more is asked of that host for 24 hours, or for its Retry-After as given up to 30 days, a hold stored on the page for
//    grant_watch_due (fix round 1, ruling T50-c). A refusal that never reached the network (a host the source does not list, or one a manual_only
//    source lists: blocked_terms) keeps its own code and holds nothing (M-3). A disallowed path, or rules that throw when read for the address
//    (carry 13), is never requested: the page becomes a manual check (robots_disallow). So is a Crawl-delay longer than a worker run can wait
//    (crawl_delay_too_long, ruling T50-d).
//  * The page's redirect is never followed (ruling T50-b): a 3xx is a check with the redirect flag and where it points, and nothing more is asked.
//    robots.txt's own redirects are followed inside its site, as RFC 9309 §2.3.1.2 asks.
//  * A page read keeps only its main text's hash and fingerprint, never the text (carry 4). Its flags (changeFlags) compare it with the last read,
//    whose final address is that of the latest check that read the page (carry 9). grant_source_check_save writes the check and, for a program's
//    page, flags the program (down only: never a status, a date or an amount) and tells people, in one transaction (carries 2 and 5).
// What is fetched is never executed or written anywhere; failures are codes.
import type { Json } from "@/lib/database.types";
import { robotsVerdict } from "../discovery/robots";
import { changeFlags, mainText, mainTextHash, monitorAgent, type WatchFlag, watchFingerprint } from "../discovery/watch";
import { OFFICIAL_LIMITS } from "../extract/text";
import { fetchOfficial } from "../knowledge/fetch";
import { decoder } from "./fetch-official-document";
import { type GrantJobHandler, JobError } from "./queue";

export const WATCH_GAP_MS = 10_000; // spec §5.7 rule 3: one request per host every 10 seconds, or the Crawl-delay when longer
const ROBOTS_KEEP_MS = 24 * 3_600_000; // RFC 9309 §2.4: a robots.txt is kept at most 24 hours
// ruling T50-d: a longer Crawl-delay is a manual check, because the in-process wait would outlive the worker run (route maxDuration 300 s)
const MAX_DELAY_MS = 120_000;
const ROBOTS_MAX_BYTES = 512_000; // what robotsVerdict reads (RFC 9309 §2.5)

type Robots = { status: number; body: string; code: string | null; until: number };
// fetchOfficial's refusals before any request: nothing answered, nothing was asked, so no robots status and no hold (M-3)
const REFUSED = new Set(["bad_url", "not_https", "port_not_allowed", "host_not_allowed", "blocked_terms", "private_address"]);
// shortcut: the robots cache and the host turns live in this process, as fetchOfficial's host gap does. A new process reads robots.txt again;
// grant_watch_due holds a host whose robots file did not answer for 24 hours, so only a longer Retry-After is held here alone. Move both to the
// database when more than one worker runs.
const robotsByHost = new Map<string, Robots>();
const lastRequest = new Map<string, number>();

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const withWww = (host: string) => [host, host.startsWith("www.") ? host.slice(4) : `www.${host}`];

// Waits until `gapMs` after the last request to the host; the turn is taken before waiting, so calls that overlap queue a gap apart.
async function turn(host: string, gapMs: number): Promise<void> {
  const at = Math.max(Date.now(), (lastRequest.get(host) ?? -Infinity) + gapMs);
  lastRequest.set(host, at);
  if (at > Date.now()) await new Promise((resolve) => setTimeout(resolve, at - Date.now()));
}

// RFC 9309 §2.3.1.3: a 4xx (but a 429) is no rules; anything else that is not a 2xx is complete disallow (§2.3.1.4, ruling T49-c)
const answered = (status: number) => (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 429);

// The host's robots.txt answer: its HTTP status (0 when nothing answered), its body and the fetch's failure code, kept until `until`. An answer
// is kept 24 hours; no answer holds the host for its Retry-After as given (up to 30 days, T50-c), else 24 hours. A refusal is not kept.
async function robotsOf(host: string, opts: Parameters<typeof fetchOfficial>[1]): Promise<Robots> {
  const kept = robotsByHost.get(host);
  if (kept && Date.now() < kept.until) return kept;
  await turn(host, WATCH_GAP_MS);
  const r = await fetchOfficial(`https://${host}/robots.txt`, opts);
  const failed = r.status === "failed" || r.status === "too_large" || r.status === "blocked_terms" ? r : null;
  const status = r.status === "ok" ? r.httpStatus : (failed?.httpStatus ?? 0);
  const robots: Robots = {
    status, body: r.status === "ok" ? new TextDecoder().decode(r.bytes.subarray(0, ROBOTS_MAX_BYTES)) : "", code: failed?.code ?? null,
    until: Date.now() + (answered(status) ? ROBOTS_KEEP_MS : (failed?.retryAfterMs || ROBOTS_KEEP_MS)), // carry 11: never read again before its Retry-After; 0 or none holds 24 hours
  };
  if (!REFUSED.has(robots.code ?? "")) robotsByHost.set(host, robots);
  return robots;
}

// An HTML page's text as the official-document reader decodes it, or the code of why it cannot be read
function html(bytes: Uint8Array, mime: string, charset: string | null): string | { code: string } {
  if (mime !== "text/html" && mime !== "application/xhtml+xml") return { code: "not_html" };
  if (bytes.length > 4 * OFFICIAL_LIMITS.maxChars) return { code: "too_large" }; // no character takes more than 4 bytes
  const text = decoder(charset).decode(bytes);
  return text.length > OFFICIAL_LIMITS.maxChars ? { code: "too_large" } : text;
}

export const watchPage: GrantJobHandler = async (job, { admin }) => {
  if (!isId(job.payload.watched_page_id)) throw new JobError("bad_payload", false);
  const agent = monitorAgent({ GRANT_MONITOR_AGENT_NAME: process.env.GRANT_MONITOR_AGENT_NAME, GRANT_MONITOR_CONTACT_URL: process.env.GRANT_MONITOR_CONTACT_URL });
  if (!agent) return; // carry 1: no identity, no request
  const [{ data: page, error }, { data: sources, error: sourcesError }, { data: lastRead, error: readError }] = await Promise.all([
    admin.from("grant_watched_pages").select("id, url, source_key, active, last_hash, last_dates_hash, last_amounts_hash, last_status_words")
      .eq("id", job.payload.watched_page_id).maybeSingle(),
    admin.from("grant_sources").select("key, home_url, allowed_hosts, automation, approved_at"),
    // carry 9: before's final address is the last read's (a 404 at /404 since then is not where the page lives)
    admin.from("grant_source_checks").select("final_url").eq("watched_page_id", job.payload.watched_page_id).not("content_hash", "is", null)
      .order("fetched_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (error) throw dbError("read a watched page", error);
  if (sourcesError) throw dbError("read the sources", sourcesError);
  if (readError) throw dbError("read the page's last check", readError);
  if (!page?.active) return;
  const source = sources.find((s) => s.key === page.source_key);
  if (!source?.approved_at || source.automation !== "allowed") return; // its terms allow no automated reads (any more): checked by hand
  const save = async (check: Record<string, unknown>) => {
    const { error: saveError } = await admin.rpc("grant_source_check_save", { p: { watched_page_id: page.id, ...check } as Json });
    if (saveError) throw dbError("save a page check", saveError);
  };
  const opts = {
    // the source's own site (its home page's host and its allowed hosts, "www." aside, as grant_watched_page_add checks); any host a
    // manual_only source lists is refused, a .gov one too
    allowedHosts: [...(source.home_url && URL.canParse(source.home_url) ? [new URL(source.home_url).hostname] : []), ...(source.allowed_hosts ?? [])].flatMap(withWww),
    blockedHosts: sources.filter((s) => s.automation === "manual_only").flatMap((s) => s.allowed_hosts ?? []),
    userAgent: agent,
  };

  const url = new URL(page.url);
  const robots = await robotsOf(url.hostname, opts);
  if (REFUSED.has(robots.code ?? "")) return save({ error_code: robots.code }); // M-3: nothing was asked of the site
  const hold = { robots_status: "unreachable", robots_hold_until: new Date(robots.until).toISOString() }; // T50-c: for every process
  if (robots.code === "unreachable") return save({ flags: ["dns_failure"], error_code: "unreachable", ...hold }); // the host has no address
  if (!answered(robots.status)) return save({ error_code: "robots_unreachable", ...hold });
  let verdict: ReturnType<typeof robotsVerdict> | null;
  try {
    verdict = robotsVerdict(robots.status, robots.body, url.pathname + url.search, agent);
  } catch {
    verdict = null; // carry 13: fail closed, never fetch after an error
  }
  const delayMs = (verdict?.crawlDelaySec ?? 0) * 1_000;
  if (!verdict?.allowed || delayMs > MAX_DELAY_MS) {
    return save({ flags: ["robots_disallow"], error_code: verdict?.allowed ? "crawl_delay_too_long" : "robots_disallow", robots_status: "disallowed" });
  }

  await turn(url.hostname, Math.max(WATCH_GAP_MS, delayMs));
  const result = await fetchOfficial(page.url, { ...opts, noFollow: true }); // T50-b: a redirect's target is never asked for
  const before = page.last_hash === null ? null : {
    datesHash: page.last_dates_hash!, amountsHash: page.last_amounts_hash!, statusWords: page.last_status_words ?? [], finalUrl: lastRead?.final_url ?? page.url,
  };
  if (result.status === "not_modified") return; // never: no conditional request is sent
  if (result.status === "ok") {
    const read = html(result.bytes, result.mime, result.charset);
    if (typeof read !== "string") return save({ http_status: result.httpStatus, final_url: result.finalUrl, error_code: read.code, robots_status: "allowed" });
    const text = mainText(read);
    const fingerprint = watchFingerprint(text);
    return save({
      http_status: result.httpStatus, final_url: result.finalUrl, content_hash: mainTextHash(read), dates_hash: fingerprint.datesHash,
      amounts_hash: fingerprint.amountsHash, status_words: fingerprint.statusWords, robots_status: "allowed",
      flags: changeFlags(before, { text, finalUrl: result.finalUrl, httpStatus: result.httpStatus }),
    });
  }
  // a redirect (T50-b: recorded with where it points, never followed; the fingerprint stays the last read's); an error status: not_found for a
  // 404 or a 410; no answer from a host with no address: dns_failure
  const status = result.status === "failed" ? result.httpStatus : undefined;
  const flags: WatchFlag[] = status !== undefined && status >= 300 && status < 400 ? ["redirect"]
    : status !== undefined ? changeFlags(before, { text: "", finalUrl: page.url, httpStatus: status })
    : result.code === "unreachable" ? ["dns_failure"] : [];
  return save({
    http_status: result.status === "failed" ? (result.httpStatus ?? null) : null, final_url: result.status === "failed" ? (result.finalUrl ?? null) : null,
    flags, error_code: result.code, robots_status: "allowed",
  });
};
