import "server-only";
// Phase 3 Task 7 (spec §5.5, §6.1 S0 to S2; F4): an official document read into a knowledge version. Two payloads:
//  * { opportunity_id }: the grant's own page, attachments and linked page become knowledge items (grant_knowledge_item_auto: a federal
//    body's host is public domain, any other link only), each fetched by its own job (dedupe key fetch_doc:<item_id>). An address the
//    knowledge tables would refuse has no item to record on: every other address is registered and queued first, then the registration
//    fails once with bad_url (its job's code, and grant_job_failed tells owners and admins), never retried. Task 24 fix round 1 (T24-c):
//    the grant's funder chain's reviewed documents are read for its research too, batch 0 each, paid by the client that asked; Task 28a: and
//    so is each document of the grant's own that its record does not name (added on the Knowledge page).
//  * { item_id }: the item's address fetched (fetchOfficial, conditional on the current version's ETag and Last-Modified only when that
//    version was read and its stored text matches the licence: Task 8 fix round 1, I-1), read (PDF and DOCX through the parse worker with
//    the official limits, HTML through sourceText), normalized and split, and saved as a version with its sections
//    (grant_knowledge_version_save stores text only when the licence allows it; the same text again reuses its version). Every attempt is
//    recorded on the item (grant_knowledge_item_checked): ok for a read version, the parse result's code for any other, not_modified, or
//    the fetch's failure code. A failed fetch saves no version, so the last one stays.
//    Only a transient failure (5xx, 408, 429, network, timeout, DNS) or a failed save throws, to be retried; its final failure tells owners
//    and admins (grant_job_failed). A refusal or any other failure no retry can change ends the job done with its code on the item.
//    A link-only or excluded item is never fetched (Task 8 ruling T8-a, spec §7.2, §7.3), nor is a sample application, whatever its licence
//    (Task 9 ruling T9-e): its job ends done with no request and no check.
//    Task 23 (spec §6.1 S2): a version starts its research at batch 0 (queueExtractBatch), paid by the job's client account, when the fetch
//    saved a new version, or when a person asked (requested_by, from "Research this funder", carried by registerDocuments) even for an
//    unchanged one or a 304. A scheduled refresh of an unchanged document reads nothing again (fix round 1, I-2: spec §6.7, no automatic
//    re-billing). A fetch with no client (a shared document) has no account to pay, so its batch waits until a grant's research asks.
//    FR-2 (security review L-2, L-3): a scheduled fetch (no requested_by) reads the host's robots.txt first (robotsOf and robotsGap, the
//    page monitor's own read), with the monitor's identity when it is set, and never asks for a path the file refuses: the item records
//    blocked_robots. A robots file that did not answer is as a document that did not answer: its code, retried when transient. A person's
//    one-off Check again reads no robots.txt and sends the generic agent, as before. A manual_only source blocks its home page's host and its
//    www. twin as well as its listed hosts (manualOnlyHosts).
//    FR-2 fix round 1 (fr2-review.md Minors 1 to 3): the robots read runs for each request through fetchOfficial's hop check, so a redirect
//    to a path or host the robots file refuses is never asked for either (blocked_robots), and it runs only after the address passed the
//    fetcher's own refusals (a port, a refused host: nothing is asked, no turn is booked). Each turn is waited only while the request can still
//    end inside the route's run (the handler's deadline, the route's room after it, less one fetch); a later one is a transient retry.
// Fetched bytes are never executed or written to disk. Logs hold codes and ids only.
import { createHash } from "node:crypto";
import type { Json } from "@/lib/database.types";
import { monitorAgent } from "../discovery/watch";
import { documentPages, OFFICIAL_LIMITS, type PageTextResult } from "../extract/text";
import {
  docsOrigin, FETCH_TIMEOUT_MS, fetchOfficial, manualOnlyHosts, officialUrl, robotsAnswered, robotsGap, robotsOf, USER_AGENT,
} from "../knowledge/fetch";
import { licenceAllows, neverFetched } from "../knowledge/licence";
import { normalizeText, sha256Hex, split } from "../research/split";
import { sourceText } from "../search";
import { reviewSources } from "../sentences";
import { CALL_ROOM_MS } from "./extract-document";
import { queueExtractBatch } from "./extract-section";
import { researchDocuments } from "./infer-profile";
import { type Admin, enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";

const TRANSIENT = /^(http_5\d\d|http_408|http_429|network|timeout|unreachable)$/;
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const fits = (value: string | null, max: number) => (value !== null && value.length <= max ? value : null);

export const fetchOfficialDocument: GrantJobHandler = async (job, { admin, deadline }) => {
  const requestedBy = typeof job.payload.requested_by === "string" ? job.payload.requested_by : null; // a person's request, not the schedule's
  if (isId(job.payload.opportunity_id)) return registerDocuments(admin, job.payload.opportunity_id, job.client_id, requestedBy);
  if (!isId(job.payload.item_id)) throw new JobError("bad_payload", false);
  const { data: item, error } = await admin
    .from("grant_knowledge_items")
    .select("id, opportunity_id, current_version_id, source_url, doc_type, licence_status, licence_scope, licence_expires_on, revoked_at, version:grant_knowledge_versions!grant_knowledge_items_current_version_fkey(etag, last_modified, text_status, text_stored)")
    .eq("id", job.payload.item_id)
    .maybeSingle();
  if (error) throw dbError("read a knowledge item", error);
  if (!item?.source_url) return; // gone, or a playbook: nothing to fetch
  // link only, excluded, an open licence that allows nothing, or a sample: its title, link and note only (T8-a, T9-e, Gate 3A M-2)
  if (neverFetched(item.licence_status, item.doc_type, item.licence_scope)) return;

  const checked = async (code: string) => {
    const { error: e } = await admin.rpc("grant_knowledge_item_checked", { p_item_id: item.id, p_code: code });
    if (e) throw dbError("record a document check", e);
  };
  // the version writer refuses until the platform owner approves the source (GR029): no request is made before then, and owners and
  // admins are told (the job fails, not retried)
  const { data: usable, error: usableError } = await admin.rpc("grant_source_usable", { p_key: "official_documents" });
  if (usableError) throw dbError("read the official documents source", usableError);
  if (!usable) {
    await checked("source_not_approved");
    throw new JobError("source_not_approved", false);
  }
  // an approved source lends the fetcher its hosts; a source whose terms allow no automated reads (manual_only, approved or not) blocks
  // its hosts and its home page's (FR-2 L-3), a .gov or .mil one too (fix round 2: blocked_terms)
  const { data: sources, error: sourcesError } = await admin.from("grant_sources").select("home_url, allowed_hosts, automation, approved_at");
  if (sourcesError) throw dbError("read the sources", sourcesError);
  const unread = async (code: string) => {
    await checked(code);
    if (TRANSIENT.test(code)) throw new JobError(code, true);
  };
  // FR-2 L-2: the schedule's fetch names the monitor's operator when it is set (monitorAgent); a person's sends the generic agent
  const agent = requestedBy === null
    ? monitorAgent({ GRANT_MONITOR_AGENT_NAME: process.env.GRANT_MONITOR_AGENT_NAME, GRANT_MONITOR_CONTACT_URL: process.env.GRANT_MONITOR_CONTACT_URL })
    : null;
  const opts = {
    admin,
    turnUntil: deadline + CALL_ROOM_MS - FETCH_TIMEOUT_MS, // fix round 1 (Minor 2): a request starts in time to end inside the route's run
    allowedHosts: sources.filter((s) => s.approved_at !== null && s.automation !== "manual_only").flatMap((s) => s.allowed_hosts ?? []),
    blockedHosts: manualOnlyHosts(sources),
    ...(agent ? { userAgent: agent } : {}),
  };
  // FR-2 L-2 and fix round 1 (Minor 1): before each request of a scheduled fetch, its redirects' too, robots.txt as the page monitor reads it:
  // the request's gap (10 s, or the Crawl-delay), or blocked_robots for a refused path or a Crawl-delay past a worker run; a robots file
  // that did not answer gives its own code, as a document that did not answer (retried when transient)
  const hop = async (url: URL): Promise<number | string> => {
    const robots = await robotsOf(url.hostname, opts);
    if (!robotsAnswered(robots.status)) return robots.code ?? "network";
    const gap = robotsGap(robots, url.pathname + url.search, agent ?? USER_AGENT);
    return typeof gap === "string" ? "blocked_robots" : gap;
  };

  // a 304 keeps what is stored, so it is asked for only when that is all the licence wants: a version that was not read, or whose text a
  // narrower licence kept out and the licence now lets us store (I-1), is fetched in full again
  const today = new Date().toISOString().slice(0, 10);
  const read = item.version?.text_status === "read" && (item.version.text_stored || !licenceAllows(item, "store", today));
  const result = await fetchOfficial(item.source_url, {
    ...opts, ...(requestedBy === null ? { hop } : {}), etag: read ? item.version?.etag : null, lastModified: read ? item.version?.last_modified : null,
  });
  const research = async (versionId: number | null) => {
    if (versionId !== null && job.client_id !== null && item.opportunity_id !== null) {
      await queueExtractBatch(admin, { versionId, opportunityId: item.opportunity_id, batch: 0, clientId: job.client_id, requestedBy });
    }
  };
  if (result.status === "not_modified") {
    await checked("not_modified");
    if (requestedBy !== null) await research(item.current_version_id);
    return;
  }
  if (result.status !== "ok") return await unread(result.code);

  const pages = await pagesOf(result.bytes, result.mime, result.charset).catch((): PageTextResult => ({ status: "failed", code: "parse_crashed" }));
  const { text, pageStarts } = pages.status === "read" ? normalizeText(pages.pages.map((p) => p.text)) : { text: "", pageStarts: [] };
  const sections = text ? split(text, pageStarts).map((s) => ({ ...s, text: text.slice(s.char_start, s.char_end) })) : [];
  const raw = createHash("sha256").update(result.bytes).digest("hex");
  const { data: versionId, error: saveError } = await admin.rpc("grant_knowledge_version_save", {
    p: {
      item_id: item.id, url_fetched: item.source_url, final_url: result.finalUrl, http_status: result.httpStatus, etag: fits(result.etag, 500),
      last_modified: fits(result.lastModified, 200), mime: result.mime.slice(0, 200), bytes: result.bytes.length, raw_sha256: raw,
      // ruling T7-e: a version with no text is told apart by its status and bytes, so a later empty read of other bytes is a version of its own
      text_hash: text ? sha256Hex(text) : sha256Hex(`${pages.status}:${raw}`), text_status: pages.status,
      pages: pages.status === "read" ? pages.pages.length : null, page_starts: pageStarts, ...result.origin, sections,
    } as Json,
  });
  if (saveError) {
    await checked("save_failed");
    throw dbError("save a document version", saveError);
  }
  await checked(pages.status === "read" ? "ok" : pages.code);
  // the same text reuses its version (grant_knowledge_version_save), so an unchanged id is a document that did not change
  if (pages.status === "read" && (requestedBy !== null || versionId !== item.current_version_id)) await research(versionId);
};

// HTML is decoded with its charset and read by sourceText up to the official character limit; a longer page is too_large, never cut short.
async function pagesOf(bytes: Uint8Array, mime: string, charset: string | null): Promise<PageTextResult> {
  if (mime !== "text/html") return documentPages(bytes, mime, OFFICIAL_LIMITS);
  const tooLong: PageTextResult = { status: "too_large", code: "too_many_chars" };
  if (bytes.length > 4 * OFFICIAL_LIMITS.maxChars) return tooLong; // no character takes more than 4 bytes, so this is over before decoding
  const html = decoder(charset).decode(bytes);
  if (html.length > OFFICIAL_LIMITS.maxChars) return tooLong;
  const text = sourceText(html, OFFICIAL_LIMITS.maxChars).join("\n");
  return text ? { status: "read", pages: [{ page: 1, text }] } : { status: "no_text", code: "no_text" }; // a page that needs JavaScript shows nothing
}

// the HTML reader of this job and of watch_page (Task 50)
export const decoder = (charset: string | null): TextDecoder => {
  try {
    return new TextDecoder(charset ?? "utf-8");
  } catch {
    return new TextDecoder("utf-8"); // a label the decoder does not know
  }
};

async function registerDocuments(admin: Admin, opportunityId: number, clientId: number | null, requestedBy: string | null): Promise<void> {
  const { data: grant, error } = await admin.from("grant_opportunities").select("official_url, additional_info_url, attachments, owner_agency_id").eq("id", opportunityId).maybeSingle();
  if (error) throw dbError("read a grant record", error);
  if (!grant) return;
  let skipped = 0;
  const registered = new Set<number>(); // fetched by their own jobs, which start their batches
  for (const source of reviewSources(grant)) {
    const url = source.url === null ? null : officialUrl(source.url);
    if (!url) {
      skipped++;
      continue;
    }
    const { data: itemId, error: autoError } = await admin.rpc("grant_knowledge_item_auto", {
      p: { opportunity_id: opportunityId, source_url: url, title: source.name.slice(0, 1000), ...docsOrigin(url) } as Json,
    });
    if (autoError) throw dbError("register a grant document", autoError);
    registered.add(itemId);
    const payload = requestedBy === null ? { item_id: itemId } : { item_id: itemId, requested_by: requestedBy };
    await enqueueGrantJob(admin, { kind: "fetch_official_document", payload, clientId, dedupeKey: `fetch_doc:${itemId}` });
  }
  // T24-c: the funder chain's reviewed documents are read for this grant too (each one's own fetch is the schedule's, with no client to pay);
  // Task 28a (T26 concern 2): so is every document of the grant's own that is not in its record (a program-scope one a member added), whose
  // current version nothing else queues. A version the model may not read queues nothing (queueExtractBatch). Task 28b fix round 4: nor does
  // a replaced document research skips (researchDocuments), whose answers no profile would read.
  // shortcut: a replaced document named in the grant's own record is still queued by its own fetch job above; skip it there if a record ever names one
  if (clientId !== null) {
    for (const { itemId, versionId, funderLevel, skipped } of await researchDocuments(admin, { id: opportunityId, owner_agency_id: grant.owner_agency_id })) {
      if (!skipped && (funderLevel || !registered.has(itemId))) await queueExtractBatch(admin, { versionId, opportunityId, batch: 0, clientId, requestedBy });
    }
  }
  if (skipped > 0) {
    console.warn("grants fetch: addresses were skipped", { opportunityId, skipped, code: "bad_url" });
    throw new JobError("bad_url", false);
  }
}
