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
// FR-2 (security review L-1, L-3): each request's turn is the database's (hostTurn: grant_host_turn), so the gap holds across worker
// instances; the robots read and verdict (robotsOf, robotsGap) moved to knowledge/fetch.ts, shared with a scheduled official-document fetch;
// a manual_only source blocks its home page's host and its www. twin too (manualOnlyHosts). Fix round 1 (fr2-review.md Minor 2): a turn is
// waited only while the request can still end inside the route's run; a later one is a transient retry (host_busy).
import type { Json } from "@/lib/database.types";
import { changeFlags, mainText, mainTextHash, monitorAgent, type WatchFlag, watchFingerprint } from "../discovery/watch";
import { OFFICIAL_LIMITS } from "../extract/text";
import { FETCH_TIMEOUT_MS, fetchOfficial, hostTurn, manualOnlyHosts, REFUSED, robotsAnswered, robotsGap, robotsOf, withWww } from "../knowledge/fetch";
import { CALL_ROOM_MS } from "./extract-document";
import { decoder } from "./fetch-official-document";
import { type GrantJobHandler, JobError } from "./queue";

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

// An HTML page's text as the official-document reader decodes it, or the code of why it cannot be read
function html(bytes: Uint8Array, mime: string, charset: string | null): string | { code: string } {
  if (mime !== "text/html" && mime !== "application/xhtml+xml") return { code: "not_html" };
  if (bytes.length > 4 * OFFICIAL_LIMITS.maxChars) return { code: "too_large" }; // no character takes more than 4 bytes
  const text = decoder(charset).decode(bytes);
  return text.length > OFFICIAL_LIMITS.maxChars ? { code: "too_large" } : text;
}

export const watchPage: GrantJobHandler = async (job, { admin, deadline }) => {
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
  const turnUntil = deadline + CALL_ROOM_MS - FETCH_TIMEOUT_MS; // fix round 1 (Minor 2): the latest a request may start
  const opts = {
    admin,
    turnUntil,
    // the source's own site (its home page's host and its allowed hosts, "www." aside, as grant_watched_page_add checks); any host of a
    // manual_only source is refused, a .gov one too (FR-2 L-3: its home page's host and its twin as well)
    allowedHosts: [...(source.home_url && URL.canParse(source.home_url) ? [new URL(source.home_url).hostname] : []), ...(source.allowed_hosts ?? [])].flatMap(withWww),
    blockedHosts: manualOnlyHosts(sources),
    userAgent: agent,
  };

  const url = new URL(page.url);
  const robots = await robotsOf(url.hostname, opts);
  if (REFUSED.has(robots.code ?? "")) return save({ error_code: robots.code }); // M-3: nothing was asked of the site
  const hold = { robots_status: "unreachable", robots_hold_until: new Date(robots.until).toISOString() }; // T50-c: for every process
  if (robots.code === "unreachable") return save({ flags: ["dns_failure"], error_code: "unreachable", ...hold }); // the host has no address
  if (!robotsAnswered(robots.status)) return save({ error_code: "robots_unreachable", ...hold });
  const gap = robotsGap(robots, url.pathname + url.search, agent); // carry 13: rules that throw are a disallow
  if (typeof gap === "string") return save({ flags: ["robots_disallow"], error_code: gap, robots_status: "disallowed" });

  await hostTurn(admin, url.hostname, gap, turnUntil); // spec §5.7 rule 3: 10 s after the host's last request, or the Crawl-delay when longer
  const result = await fetchOfficial(page.url, { ...opts, noFollow: true, turnTaken: true }); // T50-b: a redirect's target is never asked for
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
