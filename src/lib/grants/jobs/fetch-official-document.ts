import "server-only";
// Phase 3 Task 7 (spec §5.5, §6.1 S0 to S2; F4): an official document read into a knowledge version. Two payloads:
//  * { opportunity_id }: the grant's own page, attachments and linked page become knowledge items (grant_knowledge_item_auto: a federal
//    body's host is public domain, any other link only), each fetched by its own job (dedupe key fetch_doc:<item_id>). An address the
//    knowledge tables would refuse is skipped with a logged code, so one odd attachment never fails the rest.
//  * { item_id }: the item's address fetched (fetchOfficial, conditional on the current version's ETag and Last-Modified), read (PDF and
//    DOCX through the parse worker with the official limits, HTML through sourceText), normalized and split, and saved as a version with its
//    sections (grant_knowledge_version_save stores text only when the licence allows it; the same text again adds nothing). Every attempt
//    is recorded on the item (grant_knowledge_item_checked: ok, not_modified or the failure code). A failed fetch saves no version, so the
//    last one stays; it retries when a retry can help, and its final failure tells owners and admins (grant_job_failed).
// Fetched bytes are never executed or written to disk. Logs hold codes and ids only.
import { createHash } from "node:crypto";
import type { Json } from "@/lib/database.types";
import { documentPages, OFFICIAL_LIMITS, type PageTextResult } from "../extract/text";
import { docsOrigin, fetchOfficial, officialUrl } from "../knowledge/fetch";
import { normalizeText, sha256Hex, split } from "../research/split";
import { MAX_HTML, sourceText } from "../search";
import { reviewSources } from "../sentences";
import { type Admin, enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";

const RETRYABLE = /^(http_5\d\d|http_429|network|timeout|unreachable)$/;
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const fits = (value: string | null, max: number) => (value !== null && value.length <= max ? value : null);

export const fetchOfficialDocument: GrantJobHandler = async (job, { admin }) => {
  if (isId(job.payload.opportunity_id)) return registerDocuments(admin, job.payload.opportunity_id, job.client_id);
  if (!isId(job.payload.item_id)) throw new JobError("bad_payload", false);
  const { data: item, error } = await admin
    .from("grant_knowledge_items")
    .select("id, source_url, version:grant_knowledge_versions!grant_knowledge_items_current_version_fkey(etag, last_modified)")
    .eq("id", job.payload.item_id)
    .maybeSingle();
  if (error) throw dbError("read a knowledge item", error);
  if (!item?.source_url) return; // gone, or a playbook: nothing to fetch

  const checked = async (code: string) => {
    const { error: e } = await admin.rpc("grant_knowledge_item_checked", { p_item_id: item.id, p_code: code });
    if (e) throw dbError("record a document check", e);
  };
  // the version writer refuses until the platform owner approves the source (GR029): no request is made before then
  const { data: usable, error: usableError } = await admin.rpc("grant_source_usable", { p_key: "official_documents" });
  if (usableError) throw dbError("read the official documents source", usableError);
  if (!usable) {
    await checked("source_not_approved");
    throw new JobError("source_not_approved", false);
  }
  const { data: sources, error: sourcesError } = await admin.from("grant_sources").select("allowed_hosts").not("approved_at", "is", null);
  if (sourcesError) throw dbError("read the approved sources", sourcesError);

  const result = await fetchOfficial(item.source_url, {
    allowedHosts: sources.flatMap((s) => s.allowed_hosts ?? []),
    etag: item.version?.etag,
    lastModified: item.version?.last_modified,
  });
  if (result.status === "not_modified") return checked("not_modified");
  if (result.status !== "ok") {
    await checked(result.code);
    throw new JobError(result.code, RETRYABLE.test(result.code));
  }

  const read = await pagesOf(result.bytes, result.mime);
  const { text, pageStarts } = read.status === "read" ? normalizeText(read.pages.map((p) => p.text)) : { text: "", pageStarts: [] };
  const sections = text ? split(text, pageStarts).map((s) => ({ ...s, text: text.slice(s.char_start, s.char_end) })) : [];
  const { error: saveError } = await admin.rpc("grant_knowledge_version_save", {
    p: {
      item_id: item.id, url_fetched: item.source_url, final_url: result.finalUrl, http_status: result.httpStatus, etag: fits(result.etag, 500),
      last_modified: fits(result.lastModified, 200), mime: result.mime.slice(0, 200), bytes: result.bytes.length,
      raw_sha256: createHash("sha256").update(result.bytes).digest("hex"), text_hash: sha256Hex(text), text_status: read.status,
      pages: read.status === "read" ? read.pages.length : null, page_starts: pageStarts, ...result.origin, sections,
    } as Json,
  });
  if (saveError) throw dbError("save a document version", saveError);
  await checked("ok");
};

// HTML is read by sourceText, which stops at MAX_HTML: a longer page is too_large rather than saved cut short as if whole.
async function pagesOf(bytes: Uint8Array, mime: string): Promise<PageTextResult> {
  if (mime !== "text/html") return documentPages(bytes, mime, OFFICIAL_LIMITS);
  const html = new TextDecoder().decode(bytes);
  if (html.length > MAX_HTML) return { status: "too_large", code: "too_many_chars" };
  const text = sourceText(html).join("\n");
  return text ? { status: "read", pages: [{ page: 1, text }] } : { status: "no_text", code: "no_text" }; // a page that needs JavaScript shows nothing
}

async function registerDocuments(admin: Admin, opportunityId: number, clientId: number | null): Promise<void> {
  const { data: grant, error } = await admin.from("grant_opportunities").select("official_url, additional_info_url, attachments").eq("id", opportunityId).maybeSingle();
  if (error) throw dbError("read a grant record", error);
  if (!grant) return;
  for (const source of reviewSources(grant)) {
    const url = source.url === null ? null : officialUrl(source.url);
    if (!url) {
      console.warn("grants fetch: an address was skipped", { opportunityId, code: "bad_url" });
      continue;
    }
    const { data: itemId, error: autoError } = await admin.rpc("grant_knowledge_item_auto", {
      p: { opportunity_id: opportunityId, source_url: url, title: source.name.slice(0, 1000), ...docsOrigin(url) } as Json,
    });
    if (autoError) throw dbError("register a grant document", autoError);
    await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: itemId }, clientId, dedupeKey: `fetch_doc:${itemId}` });
  }
}
