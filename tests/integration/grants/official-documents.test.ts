// Phase 3 Task 7 (spec §5.5, §6.1 S0 to S2; F4): the fetch_official_document job end to end against the local database and the official-docs
// mock (GRANT_DOCS_BASE_URL: every document's path and query go there, so no test reaches a real site). A grant's page, attachments and
// linked page become knowledge items, each read by its own job: the synthetic NOFO (tests/fixtures/grants/docs/nofo-sections.pdf, Section A
// to H) becomes a read version of 8 sections; an unchanged ETag, a changed body, a page that needs JavaScript, a 404, a state attachment
// (link only) and an address the tables refuse each end as the spec says. The official_documents source is approved for the run.
import { readFileSync } from "node:fs";
import { PDFDocument, StandardFonts } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "@/lib/database.types";
import { fetchOfficialDocument } from "@/lib/grants/jobs/fetch-official-document";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { localAdmin, ok, superuserExec, superuserQuery } from "../db";
import { type OfficialDocsMock, startOfficialDocsMock } from "../mocks/official-docs";

const admin = localAdmin();
const STAMP = `t7-${Date.now()}`;
const NOFO = new Uint8Array(readFileSync("tests/fixtures/grants/docs/nofo-sections.pdf"));
const PAGE_URL = `https://www.grants.gov/search-results-detail/${STAMP}`;
const NOFO_URL = `https://www.nsf.gov/${STAMP}/nofo.pdf`;
const STATE_URL = `https://www.energy.ca.gov/${STAMP}/notice.pdf`;
const INFO_URL = `https://www.nsf.gov/${STAMP}/info.html`;
const ODD_URL = `https://nsf.gov./${STAMP}/odd.pdf`; // a trailing dot: the URL parser keeps it, the knowledge tables refuse it
const MODIFIED = "Mon, 02 Nov 2026 10:00:00 GMT";
let docs: OfficialDocsMock;
let grantId = 0;
let approvedBefore: { approved_at: string | null; approved_by: string | null } = { approved_at: null, approved_by: null };
let nofoId = 0;

const work = () => runGrantWorker({ admin, handlers: { fetch_official_document: fetchOfficialDocument } });
const item = async (url: string) =>
  ok(await admin.from("grant_knowledge_items").select("id, licence_status, current_version_id, last_checked_at, last_check_code, data_origin, retrieved_from").eq("source_url", url).single(), "read the item");
const versions = async (itemId: number) =>
  ok(await admin.from("grant_knowledge_versions").select("id, text_status, text_stored, pages, page_starts, data_origin, retrieved_from, etag, last_modified, http_status, mime").eq("item_id", itemId).order("id"), "read the versions");
const sections = async (versionId: number) =>
  ok(await admin.from("grant_knowledge_sections").select("section_no, section_kind, section_hash, text, page_from").eq("version_id", versionId).order("section_no"), "read the sections");
const job = async (key: string) => ok(await admin.from("grant_jobs").select("status, last_error_code").eq("dedupe_key", key).order("id", { ascending: false }).limit(1).single(), "read the job");
const sql = (v: string | null) => (v === null ? "null" : `'${v}'`);
// as grant_source_approve leaves it (approved_by and approved_at are set together); the platform owner's own approval is Task 3's to test
const approve = () =>
  superuserExec("update public.grant_sources set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, gen_random_uuid()) where key = 'official_documents'");
const fetchAgain = async (itemId: number) => {
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: itemId }, dedupeKey: `fetch_doc:${itemId}` });
  await work();
};

beforeAll(async () => {
  docs = await startOfficialDocsMock();
  vi.stubEnv("GRANT_DOCS_BASE_URL", docs.url);
  approvedBefore = (superuserQuery("select approved_at, approved_by from public.grant_sources where key = 'official_documents'") as (typeof approvedBefore)[])[0]!;
  approve();
  docs.pages.set(`/search-results-detail/${STAMP}`, { type: "text/html; charset=utf-8", body: "<html><body><h1>Rural Water Pilot</h1><p>Applications close in March.</p></body></html>" });
  docs.pages.set(`/${STAMP}/nofo.pdf`, { body: NOFO, etag: '"n1"', lastModified: MODIFIED });
  docs.pages.set(`/${STAMP}/notice.pdf`, { body: NOFO, etag: '"s1"' });
  docs.pages.set(`/${STAMP}/info.html`, { type: "text/html", body: "<html><head><script>renderApp()</script></head><body></body></html>" });
  grantId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: STAMP, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: "Rural Water Pilot",
      official_url: PAGE_URL, additional_info_url: INFO_URL, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true,
      attachments: [
        { name: "Notice of funding opportunity", url: NOFO_URL, mime: "application/pdf", size: NOFO.length },
        { name: "State energy notice", url: STATE_URL, mime: "application/pdf", size: NOFO.length },
        { name: "Odd link", url: ODD_URL, mime: "application/pdf", size: 1 },
      ],
    } as Json,
  }), "write the grant")[0]!.id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await docs?.close();
  superuserExec(`delete from public.grant_jobs where kind = 'fetch_official_document' and (payload ->> 'opportunity_id' = '${grantId}'
                 or (payload ->> 'item_id')::bigint in (select id from public.grant_knowledge_items where opportunity_id = ${grantId}))`);
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${STAMP}'`); // its items, versions and sections go with it
  superuserExec(`update public.grant_sources set approved_at = ${sql(approvedBefore.approved_at)}, approved_by = ${sql(approvedBefore.approved_by)} where key = 'official_documents'`);
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("is the handler the worker runs for fetch_official_document", () => {
  expect(grantJobHandlers.fetch_official_document).toBe(fetchOfficialDocument);
});

it("registers the grant's documents, one job each, skips an address the tables refuse, and reads the NOFO into 8 sections", async () => {
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: grantId } });
  await work();
  const items = ok(await admin.from("grant_knowledge_items").select("id, source_url, title").eq("opportunity_id", grantId).order("id"), "read the items");
  expect(items.map((i) => [i.source_url, i.title])).toEqual([
    [PAGE_URL, "The grant's official page"], [NOFO_URL, "Notice of funding opportunity"], [STATE_URL, "State energy notice"], [INFO_URL, "The linked eligibility page"],
  ]);
  for (const i of items) expect([i.source_url, await job(`fetch_doc:${i.id}`)]).toEqual([i.source_url, { status: "done", last_error_code: null }]);

  const nofo = await item(NOFO_URL);
  nofoId = nofo.id;
  expect(nofo).toMatchObject({ licence_status: "public_domain_us_gov", last_check_code: "ok", data_origin: "simulated", retrieved_from: docs.url });
  const [version, ...more] = await versions(nofo.id);
  expect(more).toEqual([]);
  expect(version).toMatchObject({ id: nofo.current_version_id, text_status: "read", text_stored: true, pages: 4, data_origin: "simulated", retrieved_from: docs.url,
                                  etag: '"n1"', last_modified: MODIFIED, http_status: 200, mime: "application/pdf" });
  expect(version!.page_starts).toHaveLength(4);
  expect(version!.page_starts[0]).toBe(0);
  const parts = await sections(version!.id);
  expect(parts.map((s) => s.section_kind)).toEqual(["program_description", "award_information", "eligibility", "application_contents", "review_criteria", "reporting", "other", "other"]);
  expect(parts.every((s) => s.text !== null && /^[0-9a-f]{64}$/.test(s.section_hash))).toBe(true);
  expect(parts[2]!.text).toContain("Counties, cities and tribes may apply.");
});

it("a page that needs JavaScript to show its text ends no_text", async () => {
  const info = await item(INFO_URL);
  const [version] = await versions(info.id);
  expect(version).toMatchObject({ id: info.current_version_id, text_status: "no_text", mime: "text/html" });
  expect(await sections(version!.id)).toEqual([]);
});

it("an attachment on a host outside FEDERAL_DOMAINS is link only: its sections keep hashes and no text", async () => {
  const state = await item(STATE_URL);
  expect(state.licence_status).toBe("link_only");
  const [version] = await versions(state.id);
  expect(version).toMatchObject({ text_status: "read", text_stored: false });
  const parts = await sections(version!.id);
  expect(parts).toHaveLength(8);
  expect(parts.every((s) => s.text === null && /^[0-9a-f]{64}$/.test(s.section_hash))).toBe(true);
});

it("a second run with an unchanged ETag writes no new version and records not_modified", async () => {
  await fetchAgain(nofoId);
  expect(docs.requests.at(-1)).toEqual({ path: `/${STAMP}/nofo.pdf`, ifNoneMatch: '"n1"', ifModifiedSince: MODIFIED });
  expect(await versions(nofoId)).toHaveLength(1);
  expect((await item(NOFO_URL)).last_check_code).toBe("not_modified");
});

it("a changed body writes a new version whose unchanged sections keep their section_hash", async () => {
  const before = await sections((await versions(nofoId))[0]!.id);
  const changed = await PDFDocument.load(NOFO);
  const font = await changed.embedFont(StandardFonts.Helvetica);
  changed.addPage([612, 792]).drawText("The program office moved to a new address.", { x: 50, y: 740, size: 11, font }); // Section H grows
  docs.pages.set(`/${STAMP}/nofo.pdf`, { body: await changed.save(), etag: '"n2"', lastModified: MODIFIED });
  await fetchAgain(nofoId);
  const [, latest, ...more] = await versions(nofoId);
  expect(more).toEqual([]);
  expect(latest).toMatchObject({ id: (await item(NOFO_URL)).current_version_id, text_status: "read", pages: 5, etag: '"n2"' });
  const after = await sections(latest!.id);
  expect(after.slice(0, 7).map((s) => s.section_hash)).toEqual(before.slice(0, 7).map((s) => s.section_hash));
  expect(after[7]!.section_hash).not.toBe(before[7]!.section_hash);
});

it("a 404 writes no version, keeps the current one, and records http_404 with the time", async () => {
  const before = await item(NOFO_URL);
  docs.pages.set(`/${STAMP}/nofo.pdf`, { status: 404 });
  await fetchAgain(nofoId);
  const after = await item(NOFO_URL);
  expect(await versions(nofoId)).toHaveLength(2);
  expect(after).toMatchObject({ current_version_id: before.current_version_id, last_check_code: "http_404" });
  expect(Date.parse(after.last_checked_at!)).toBeGreaterThan(Date.parse(before.last_checked_at!));
  expect(await job(`fetch_doc:${nofoId}`)).toEqual({ status: "failed", last_error_code: "http_404" }); // a 404 is not retried
});

it("before the platform owner approves the source, nothing is fetched and the check records source_not_approved", async () => {
  superuserExec("update public.grant_sources set approved_at = null, approved_by = null where key = 'official_documents'");
  try {
    const sent = docs.requests.length;
    await fetchAgain(nofoId);
    expect(docs.requests).toHaveLength(sent);
    expect((await item(NOFO_URL)).last_check_code).toBe("source_not_approved");
    expect(await job(`fetch_doc:${nofoId}`)).toEqual({ status: "failed", last_error_code: "source_not_approved" });
  } finally {
    approve();
  }
});
