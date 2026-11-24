// Phase 3 Task 7 (spec §5.5, §6.1 S0 to S2; F4): the fetch_official_document job end to end against the local database and the official-docs
// mock (GRANT_DOCS_BASE_URL: every document's path and query go there, so no test reaches a real site). A grant's page, attachments and
// linked page become knowledge items, each read by its own job: the synthetic NOFO (tests/fixtures/grants/docs/nofo-sections.pdf, Section A
// to H) becomes a read version of 8 sections; an unchanged ETag, a changed body, a page that needs JavaScript, a 404, a state attachment
// (link only) and an address the tables refuse each end as the spec says. Fix round 1: a refused address and any other fetch failure no
// retry can change are recorded on the item and end the job done; only a transient failure (5xx, 408, 429, network, timeout) is retried;
// the item's code names the parse result; a version that was not read is fetched in full again. Fix round 2: a host a source marked
// manual_only lists is blocked_terms, a .gov one too. The official_documents source is approved for the run. Task 8 fix round 1 (ruling
// T8-a, spec §7.2, §7.3): a link-only document (a state page, the Cornell mirror) is never requested and gets no version; a version whose
// text was kept out by its licence is fetched in full once the licence lets us store it (I-2's twin, review I-1), so the search then quotes it.
// Task 9 fix round 1 (ruling T9-e, spec §7.3): a sample application is never requested, whatever licence its row holds. Task 13b: a .fed.us
// attachment is fetched (the licence and the fetcher read one federal-host rule), so host_not_allowed is shown on an agency's licensed page.
// FR-2 (security review L-2, L-3): a scheduled fetch reads robots.txt first, with the monitor's identity (set for the whole file), and never
// asks for a path it disallows (blocked_robots); a person's Check again does not, and sends the generic agent; a manual_only source with
// only its home page blocks that host and its www. twin. Fix round 1 (fr2-review.md Minors 1 and 3): robots.txt is read for each redirect
// too, so a redirect to a disallowed path is never asked for; an address the fetcher refuses asks nothing of the site and books no turn.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDFDocument, StandardFonts } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "@/lib/database.types";
import { fetchOfficialDocument } from "@/lib/grants/jobs/fetch-official-document";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { localAdmin, ok, removeUser, signedInMember, superuserExec, superuserQuery } from "../db";
import { type OfficialDocsMock, startOfficialDocsMock } from "../mocks/official-docs";

const admin = localAdmin();
const STAMP = `t7-${Date.now()}`;
const NOFO = new Uint8Array(readFileSync("tests/fixtures/grants/docs/nofo-sections.pdf"));
const PAGE_URL = `https://www.grants.gov/search-results-detail/${STAMP}`;
const NOFO_URL = `https://www.nsf.gov/${STAMP}/nofo.pdf`;
const STATE_URL = `https://www.energy.ca.gov/${STAMP}/notice.pdf`;
const ORG_URL = `https://www.fs.fed.us/${STAMP}/plan.pdf`; // a .fed.us host: federal, so public domain and fetched (Task 13b: one federal-host rule)
const CORNELL_URL = `https://www.law.cornell.edu/${STAMP}/cfr.html`; // on official_documents' list (the unofficial mirror)
const ECFR_URL = `https://www.ecfr.gov/${STAMP}/part-200.html`; // a .gov host official_documents also lists
const WORD_URL = `https://www.nsf.gov/${STAMP}/form.doc`;
const HUGE_URL = `https://www.nsf.gov/${STAMP}/huge.html`;
const INFO_URL = `https://www.nsf.gov/${STAMP}/info.html`;
const ODD_URL = `https://nsf.gov./${STAMP}/odd.pdf`; // a trailing dot: the URL parser keeps it, the knowledge tables refuse it
const MODIFIED = "Mon, 02 Nov 2026 10:00:00 GMT";
const AGENT = "TestGrantMonitor (+https://agency.example.com/monitor)"; // the monitor's identity, monitorAgent's form
let docs: OfficialDocsMock;
let grantId = 0;
let registrationJob = 0;
let before: { approved_at: string | null; approved_by: string | null; automation: string | null } = { approved_at: null, approved_by: null, automation: null };
let nofoId = 0;
const LICENSED_URL = `https://www.nsf.gov/${STAMP}/licensed.html`;
const MEMBER = `t7-${STAMP}@example.com`;
let agencyId = 0;

const sha = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
const work = async () => {
  await runGrantWorker({ admin, handlers: { fetch_official_document: fetchOfficialDocument } });
  await runGrantWorker({ admin, handlers: { fetch_official_document: fetchOfficialDocument } }); // any left when the budget ran out under load
};
const item = async (url: string) =>
  ok(await admin.from("grant_knowledge_items").select("id, licence_status, current_version_id, last_checked_at, last_check_code, data_origin, retrieved_from").eq("source_url", url).single(), "read the item");
const versions = async (itemId: number) =>
  ok(await admin.from("grant_knowledge_versions").select("id, text_status, text_stored, text_hash, raw_sha256, pages, page_starts, data_origin, retrieved_from, retrieved_at, etag, last_modified, http_status, mime").eq("item_id", itemId).order("id"), "read the versions");
const sections = async (versionId: number) =>
  ok(await admin.from("grant_knowledge_sections").select("section_no, section_kind, section_hash, text, page_from").eq("version_id", versionId).order("section_no"), "read the sections");
const job = async (key: string) => ok(await admin.from("grant_jobs").select("status, last_error_code").eq("dedupe_key", key).order("id", { ascending: false }).limit(1).single(), "read the job");
const requested = (path: string) => docs.requests.filter((r) => r.path === path);
const agentOf = (path: string) => docs.agents[docs.requests.findLastIndex((r) => r.path === path)];
// an item registered as registerDocuments registers one (a federal host: public domain), not yet fetched
const itemOn = async (url: string, title: string): Promise<number> =>
  ok(await admin.rpc("grant_knowledge_item_auto", { p: { opportunity_id: grantId, source_url: url, title, data_origin: "simulated", retrieved_from: new URL(docs.url).origin } }),
    "register an item");
const sql = (v: string | null) => (v === null ? "null" : `'${v}'`);
// as grant_source_approve leaves it (approved_by and approved_at are set together); the platform owner's own approval is Task 3's to test
const approve = () =>
  superuserExec("update public.grant_sources set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, gen_random_uuid()) where key = 'official_documents'");
const fetchAgain = async (itemId: number) => {
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: itemId }, dedupeKey: `fetch_doc:${itemId}` });
  await work();
};
const page = (path: string, html: string, type = "text/html; charset=utf-8") => docs.pages.set(path, { type, body: html });

beforeAll(async () => {
  docs = await startOfficialDocsMock();
  vi.stubEnv("GRANT_DOCS_BASE_URL", docs.url);
  vi.stubEnv("GRANT_MONITOR_AGENT_NAME", "TestGrantMonitor");
  vi.stubEnv("GRANT_MONITOR_CONTACT_URL", "https://agency.example.com/monitor");
  before = (superuserQuery("select approved_at, approved_by, automation from public.grant_sources where key = 'official_documents'") as (typeof before)[])[0]!;
  approve();
  superuserExec("update public.grant_sources set automation = 'allowed' where key = 'official_documents'");
  // windows-1252: the page's é is one byte, which a utf-8 read would turn into a replacement character
  docs.pages.set(`/search-results-detail/${STAMP}`, { type: "text/html; charset=windows-1252", body: Buffer.from("<html><body><h1>Rural Water Pilot</h1><p>Café owners may apply.</p></body></html>", "latin1") });
  docs.pages.set(`/${STAMP}/nofo.pdf`, { body: NOFO, etag: '"n1"', lastModified: MODIFIED });
  docs.pages.set(`/${STAMP}/notice.pdf`, { body: NOFO, etag: '"s1"' });
  docs.pages.set(`/${STAMP}/form.doc`, { type: "application/msword", body: NOFO, etag: '"w1"' }); // a type the reader does not take
  page(`/${STAMP}/cfr.html`, "<html><body><p>2 CFR 200.1 Definitions.</p></body></html>");
  page(`/${STAMP}/part-200.html`, "<html><body><p>Part 200 Uniform Administrative Requirements.</p></body></html>");
  page(`/${STAMP}/huge.html`, `<html><body><p>${"x".repeat(1_500_001)}</p></body></html>`); // markup over OFFICIAL_LIMITS.maxChars
  page(`/${STAMP}/info.html`, "<html><head><script>renderApp()</script></head><body></body></html>");
  docs.pages.set(`/${STAMP}/plan.pdf`, { body: NOFO });
  grantId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: STAMP, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: "Rural Water Pilot",
      official_url: PAGE_URL, additional_info_url: INFO_URL, instruments: ["grant"], source_status: "posted", close_time_basis: "unknown", detail: true,
      attachments: [
        { name: "Notice of funding opportunity", url: NOFO_URL, mime: "application/pdf", size: NOFO.length },
        { name: "State energy notice", url: STATE_URL, mime: "application/pdf", size: NOFO.length },
        { name: "Partner plan", url: ORG_URL, mime: "application/pdf", size: 1 },
        { name: "Uniform guidance", url: CORNELL_URL, mime: "text/html", size: 1 },
        { name: "Uniform guidance on eCFR", url: ECFR_URL, mime: "text/html", size: 1 },
        { name: "Application form", url: WORD_URL, mime: "application/msword", size: 1 },
        { name: "Full program text", url: HUGE_URL, mime: "text/html", size: 1 },
        { name: "Odd link", url: ODD_URL, mime: "application/pdf", size: 1 },
      ],
    } as Json,
  }), "write the grant")[0]!.id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await docs?.close();
  superuserExec(`delete from public.grant_jobs where kind = 'fetch_official_document' and (payload ->> 'opportunity_id' = '${grantId}' or payload ->> 'note' = '${STAMP}'
                 or (payload ->> 'item_id')::bigint in (select id from public.grant_knowledge_items where opportunity_id = ${grantId}))`);
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${STAMP}'`); // its items, versions and sections go with it
  if (agencyId) {
    superuserExec(`delete from public.grant_jobs where kind = 'fetch_official_document'
                   and (payload ->> 'item_id')::bigint in (select id from public.grant_knowledge_items where owner_agency_id = ${agencyId})`);
    superuserExec(`delete from public.agencies where id = ${agencyId}`); // its licensed item, versions and sections go with it
  }
  await removeUser(admin, MEMBER);
  superuserExec(`update public.grant_sources set approved_at = ${sql(before.approved_at)}, approved_by = ${sql(before.approved_by)}, automation = ${sql(before.automation)}
                 where key = 'official_documents'`);
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("is the handler the worker runs for fetch_official_document", () => {
  expect(grantJobHandlers.fetch_official_document).toBe(fetchOfficialDocument);
});

it("registers the grant's documents, one job each, and reads the NOFO into 8 sections; an address the tables refuse fails the registration once its code", async () => {
  registrationJob = await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { opportunity_id: grantId } });
  await work();
  const items = ok(await admin.from("grant_knowledge_items").select("id, source_url, title").eq("opportunity_id", grantId).order("id"), "read the items");
  expect(items.map((i) => [i.source_url, i.title])).toEqual([
    [PAGE_URL, "The grant's official page"], [NOFO_URL, "Notice of funding opportunity"], [STATE_URL, "State energy notice"], [ORG_URL, "Partner plan"],
    [CORNELL_URL, "Uniform guidance"], [ECFR_URL, "Uniform guidance on eCFR"], [WORD_URL, "Application form"], [HUGE_URL, "Full program text"], [INFO_URL, "The linked eligibility page"],
  ]);
  for (const i of items) expect([i.source_url, await job(`fetch_doc:${i.id}`)]).toEqual([i.source_url, { status: "done", last_error_code: null }]);
  // every other address was registered and queued first; the skipped one is the registration's own code (M5), never a retry
  expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("id", registrationJob).single(), "read the registration")).toEqual({ status: "failed", last_error_code: "bad_url" });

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

it("a page that needs JavaScript ends no_text, named so on the item, and its text_hash is of its status and bytes (T7-e)", async () => {
  const info = await item(INFO_URL);
  expect(info.last_check_code).toBe("no_text");
  const [version] = await versions(info.id);
  expect(version).toMatchObject({ id: info.current_version_id, text_status: "no_text", mime: "text/html" });
  expect(version!.text_hash).toBe(sha(`no_text:${version!.raw_sha256}`));
  expect(await sections(version!.id)).toEqual([]);
});

it("an attachment on a host outside FEDERAL_DOMAINS is link only: never requested, no version, its job done (ruling T8-a)", async () => {
  const state = await item(STATE_URL);
  expect(state).toMatchObject({ licence_status: "link_only", current_version_id: null, last_check_code: null });
  expect(await versions(state.id)).toEqual([]);
  expect(requested(`/${STAMP}/notice.pdf`)).toEqual([]);
  expect(await job(`fetch_doc:${state.id}`)).toEqual({ status: "done", last_error_code: null });
});

it("a .fed.us attachment is public domain and fetched: the license and the fetcher read one federal-host rule (Task 13b)", async () => {
  const org = await item(ORG_URL);
  expect(org).toMatchObject({ licence_status: "public_domain_us_gov", last_check_code: "ok" });
  expect(org.current_version_id).not.toBeNull();
  expect(requested(`/${STAMP}/plan.pdf`)).toHaveLength(1);
});

it("a document on a host on no allowlist records host_not_allowed and its job ends done, with nothing requested (I1)", async () => {
  if (!agencyId) agencyId = ok(await admin.from("agencies").insert({ name: `T7 ${STAMP}` }).select("id").single(), "add an agency").id;
  const url = `https://www.example.org/${STAMP}/terms.html`;
  page(`/${STAMP}/terms.html`, "<html><body><p>never read</p></body></html>");
  // an agency's licensed document (not a government site, so neither .gov nor a federal host, and on no source's list)
  superuserExec(`insert into public.grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                   licence_scope, licence_expires_on, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
                 values (${agencyId}, 'global', 'policy_guide', 'Licensed terms ${STAMP}', '${url}', 'licensed', 'Agreement 8', 'Contract 8',
                   '{store,quote,summarize,model_processing}', '2099-01-01', 'verified', gen_random_uuid(), now(), 'live', 'https://www.example.org')`);
  const terms = await item(url);
  await fetchAgain(terms.id);
  expect(await item(url)).toMatchObject({ last_check_code: "host_not_allowed", current_version_id: null });
  expect(await job(`fetch_doc:${terms.id}`)).toEqual({ status: "done", last_error_code: null });
  expect(requested(`/${STAMP}/terms.html`)).toEqual([]);
});

it("HTML is decoded with its Content-Type charset", async () => {
  const official = await item(PAGE_URL);
  const [version] = await versions(official.id);
  expect((await sections(version!.id)).map((s) => s.text).join(" ")).toContain("Café owners may apply.");
});

it("markup over the official character limit is too_large, never read cut short (T7-b)", async () => {
  const huge = await item(HUGE_URL);
  expect(huge.last_check_code).toBe("too_many_chars");
  const [version] = await versions(huge.id);
  expect(version).toMatchObject({ text_status: "too_large", text_hash: sha(`too_large:${version!.raw_sha256}`) });
  expect(await sections(version!.id)).toEqual([]);
});

it("a version that was not read is fetched in full again, and a PDF sent as application/octet-stream is read (T7-c, T7-d)", async () => {
  const word = await item(WORD_URL);
  expect(word.last_check_code).toBe("unsupported_type");
  const [failed] = await versions(word.id);
  expect(failed).toMatchObject({ text_status: "failed", etag: '"w1"', text_hash: sha(`failed:${failed!.raw_sha256}`) });
  docs.pages.set(`/${STAMP}/form.doc`, { type: "application/octet-stream", body: NOFO, etag: '"w1"' }); // the same ETag: a conditional GET would get a 304
  await fetchAgain(word.id);
  expect(requested(`/${STAMP}/form.doc`).at(-1)).toEqual({ path: `/${STAMP}/form.doc`, ifNoneMatch: null, ifModifiedSince: null });
  const [, read] = await versions(word.id);
  expect(read).toMatchObject({ id: (await item(WORD_URL)).current_version_id, text_status: "read", mime: "application/pdf" });
  expect((await item(WORD_URL)).last_check_code).toBe("ok");
});

it("a second run with an unchanged ETag writes no new version and records not_modified", async () => {
  await fetchAgain(nofoId);
  expect(docs.requests.at(-1)).toEqual({ path: `/${STAMP}/nofo.pdf`, ifNoneMatch: '"n1"', ifModifiedSince: MODIFIED });
  expect(await versions(nofoId)).toHaveLength(1);
  expect((await item(NOFO_URL)).last_check_code).toBe("not_modified");
});

let changedPdf = new Uint8Array();
it("a changed body writes a new version whose unchanged sections keep their section_hash", async () => {
  const first = await sections((await versions(nofoId))[0]!.id);
  const changed = await PDFDocument.load(NOFO);
  const font = await changed.embedFont(StandardFonts.Helvetica);
  changed.addPage([612, 792]).drawText("The program office moved to a new address.", { x: 50, y: 740, size: 11, font }); // Section H grows
  changedPdf = await changed.save();
  docs.pages.set(`/${STAMP}/nofo.pdf`, { body: changedPdf, etag: '"n2"', lastModified: MODIFIED });
  await fetchAgain(nofoId);
  const [, latest, ...more] = await versions(nofoId);
  expect(more).toEqual([]);
  expect(latest).toMatchObject({ id: (await item(NOFO_URL)).current_version_id, text_status: "read", pages: 5, etag: '"n2"' });
  const after = await sections(latest!.id);
  expect(after.slice(0, 7).map((s) => s.section_hash)).toEqual(first.slice(0, 7).map((s) => s.section_hash));
  expect(after[7]!.section_hash).not.toBe(first[7]!.section_hash);
});

it("the same text under a new ETag reuses its version and takes the new ETag, so the next check gets a 304", async () => {
  const [, latest] = await versions(nofoId);
  docs.pages.set(`/${STAMP}/nofo.pdf`, { body: changedPdf, etag: '"n3"', lastModified: "Tue, 03 Nov 2026 10:00:00 GMT" });
  await fetchAgain(nofoId);
  const [, reused, ...more] = await versions(nofoId);
  expect(more).toEqual([]);
  expect(reused).toMatchObject({ id: latest!.id, etag: '"n3"', last_modified: "Tue, 03 Nov 2026 10:00:00 GMT" });
  expect(Date.parse(reused!.retrieved_at)).toBeGreaterThan(Date.parse(latest!.retrieved_at));
  await fetchAgain(nofoId);
  expect(docs.requests.at(-1)).toMatchObject({ path: `/${STAMP}/nofo.pdf`, ifNoneMatch: '"n3"' });
  expect((await item(NOFO_URL)).last_check_code).toBe("not_modified");
});

it("a 404 writes no version, keeps the current one, records http_404 with the time and ends the job done (no retry can change it)", async () => {
  const current = await item(NOFO_URL);
  docs.pages.set(`/${STAMP}/nofo.pdf`, { status: 404 });
  await fetchAgain(nofoId);
  const after = await item(NOFO_URL);
  expect(await versions(nofoId)).toHaveLength(2);
  expect(after).toMatchObject({ current_version_id: current.current_version_id, last_check_code: "http_404" });
  expect(Date.parse(after.last_checked_at!)).toBeGreaterThan(Date.parse(current.last_checked_at!));
  expect(await job(`fetch_doc:${nofoId}`)).toEqual({ status: "done", last_error_code: null });
});

it("a 503 is recorded and retried (a transient failure)", async () => {
  docs.pages.set(`/${STAMP}/nofo.pdf`, { status: 503 });
  await fetchAgain(nofoId);
  expect((await item(NOFO_URL)).last_check_code).toBe("http_503");
  expect(await job(`fetch_doc:${nofoId}`)).toEqual({ status: "queued", last_error_code: "http_503" });
});

it("a version that cannot be saved is recorded as save_failed and retried (M5)", async () => {
  docs.pages.set(`/${STAMP}/nofo.pdf`, { body: NOFO, etag: '"n4"' });
  superuserExec("revoke execute on function public.grant_knowledge_version_save(jsonb) from service_role");
  try {
    await fetchAgain(nofoId);
  } finally {
    superuserExec("grant execute on function public.grant_knowledge_version_save(jsonb) to service_role");
  }
  expect((await item(NOFO_URL)).last_check_code).toBe("save_failed");
  expect(await job(`fetch_doc:${nofoId}`)).toMatchObject({ status: "queued" });
  expect(await versions(nofoId)).toHaveLength(2);
});

it("a host a manual_only source lists is blocked_terms, a .gov one too: recorded, the job done, nothing requested (fix round 2)", async () => {
  const cornell = await item(CORNELL_URL);
  const ecfr = await item(ECFR_URL);
  // the Cornell mirror is not a federal host, so its item is link only and never requested (ruling T8-a)
  expect([cornell.licence_status, cornell.last_check_code, requested(`/${STAMP}/cfr.html`).length]).toEqual(["link_only", null, 0]);
  expect(ecfr.last_check_code).toBe("ok"); // read while official_documents allowed automation
  const sent = requested(`/${STAMP}/part-200.html`).length;
  superuserExec("update public.grant_sources set automation = 'manual_only' where key = 'official_documents'");
  try {
    await fetchAgain(ecfr.id);
  } finally {
    superuserExec("update public.grant_sources set automation = 'allowed' where key = 'official_documents'");
  }
  expect(await job(`fetch_doc:${ecfr.id}`)).toEqual({ status: "done", last_error_code: null });
  expect((await item(ECFR_URL)).last_check_code).toBe("blocked_terms");
  expect(requested(`/${STAMP}/part-200.html`)).toHaveLength(sent);
});

it("FR-2 L-2: a scheduled fetch reads robots.txt first, with the monitor's identity, and never asks for a path it disallows (blocked_robots)", async () => {
  const host = `robots-${STAMP}.nsf.gov`; // a host nothing read before, so its robots.txt is read here
  const [closedUrl, openUrl] = [`https://${host}/${STAMP}/closed/rules.pdf`, `https://${host}/${STAMP}/open/rules.pdf`];
  docs.pages.set("/robots.txt", { type: "text/plain", body: `User-agent: *
Disallow: /${STAMP}/closed/
` });
  docs.pages.set(`/${STAMP}/closed/rules.pdf`, { body: NOFO });
  docs.pages.set(`/${STAMP}/open/rules.pdf`, { body: NOFO });
  try {
    const [closed, open] = [await itemOn(closedUrl, "Closed rules"), await itemOn(openUrl, "Open rules")];
    const robots = requested("/robots.txt").length;
    await fetchAgain(closed);
    await fetchAgain(open);
    expect(requested(`/${STAMP}/closed/rules.pdf`)).toEqual([]);
    expect([(await item(closedUrl)).last_check_code, (await job(`fetch_doc:${closed}`)).status, (await item(closedUrl)).current_version_id])
      .toEqual(["blocked_robots", "done", null]);
    expect((await item(openUrl)).last_check_code).toBe("ok");
    expect(requested("/robots.txt")).toHaveLength(robots + 1); // read once, then kept for the host
    expect([agentOf("/robots.txt"), agentOf(`/${STAMP}/open/rules.pdf`)]).toEqual([AGENT, AGENT]);
  } finally {
    docs.pages.delete("/robots.txt"); // a 404 again: no rules, for the other tests' hosts
  }
});

it("FR-2 L-2: a person's Check again reads no robots.txt and sends the generic agent, as before", async () => {
  const url = `https://asked-${STAMP}.nsf.gov/${STAMP}/asked/rules.pdf`; // a host nothing read before
  docs.pages.set(`/${STAMP}/asked/rules.pdf`, { body: NOFO });
  const id = await itemOn(url, "Asked rules");
  const robots = requested("/robots.txt").length;
  await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { item_id: id, requested_by: randomUUID() }, dedupeKey: `fetch_doc:${id}` });
  await work();
  expect([requested("/robots.txt").length, agentOf(`/${STAMP}/asked/rules.pdf`), (await item(url)).last_check_code]).toEqual([robots, "TrifectaCRM-grants/1.0", "ok"]);
});

it("FR-2 L-3: a manual_only source with only its home page blocks that page's host and its www. twin, a .gov one too, with nothing asked", async () => {
  const home = `rd-${STAMP}.usda.gov`;
  const sent = docs.requests.length;
  superuserExec(`insert into public.grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status)
                 values ('fr_home_only_test', 'Home page only', 'local', 'CA', 'watched_page', 'https://www.${home}/programs', 'manual_only', 'available')`);
  try {
    for (const url of [`https://www.${home}/${STAMP}/a.pdf`, `https://${home}/${STAMP}/b.pdf`]) {
      await fetchAgain(await itemOn(url, "Home page rules"));
      expect((await item(url)).last_check_code, url).toBe("blocked_terms");
    }
  } finally {
    superuserExec("delete from public.grant_sources where key = 'fr_home_only_test'");
  }
  expect(docs.requests).toHaveLength(sent);
});

it("FR-2 fix round 1: a scheduled fetch reads robots.txt for each redirect, so a 302 to a disallowed path is never asked for (blocked_robots)", async () => {
  const url = `https://hop-${STAMP}.nsf.gov/${STAMP}/hop/start.pdf`; // a host nothing read before
  docs.pages.set("/robots.txt", { type: "text/plain", body: `User-agent: *\nDisallow: /${STAMP}/closed/\n` });
  docs.pages.set(`/${STAMP}/hop/start.pdf`, { status: 302, location: `/${STAMP}/closed/moved.pdf` });
  docs.pages.set(`/${STAMP}/closed/moved.pdf`, { body: NOFO });
  try {
    await fetchAgain(await itemOn(url, "Moved rules"));
    expect([requested(`/${STAMP}/hop/start.pdf`).length, requested(`/${STAMP}/closed/moved.pdf`).length, (await item(url)).last_check_code])
      .toEqual([1, 0, "blocked_robots"]);
  } finally {
    docs.pages.delete("/robots.txt");
  }
});

it("FR-2 fix round 1: an address the fetcher refuses asks nothing of the site, robots.txt included, and books no turn (port_not_allowed)", async () => {
  const host = `port-${STAMP}.nsf.gov`;
  const url = `https://${host}:8443/${STAMP}/port.pdf`; // the knowledge tables take a port; the fetcher does not
  const sent = docs.requests.length;
  await fetchAgain(await itemOn(url, "Port rules"));
  expect([(await item(url)).last_check_code, docs.requests.length]).toEqual(["port_not_allowed", sent]);
  expect(superuserQuery(`select host from private.grant_host_turns where host = '${host}'`)).toEqual([]);
});

it("a version whose text the license kept out is fetched in full once the license allows store, and the search then quotes it (Task 8 I-1)", async () => {
  if (!agencyId) agencyId = ok(await admin.from("agencies").insert({ name: `T7 ${STAMP}` }).select("id").single(), "add an agency").id;
  page(`/${STAMP}/licensed.html`, "<html><body><p>Rural water partners share the costs of the pilot.</p></body></html>");
  docs.pages.set(`/${STAMP}/licensed.html`, { ...docs.pages.get(`/${STAMP}/licensed.html`)!, etag: '"l1"' });
  // an agency's licensed document whose agreement lets us summarize it but not store its text
  superuserExec(`insert into public.grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                   licence_scope, licence_expires_on, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
                 values (${agencyId}, 'global', 'policy_guide', 'Licensed pilot guide ${STAMP}', '${LICENSED_URL}', 'licensed', 'Agreement 9', 'Contract 9',
                   '{summarize}', '2099-01-01', 'verified', gen_random_uuid(), now(), 'live', 'https://www.nsf.gov')`);
  const licensed = await item(LICENSED_URL);
  await fetchAgain(licensed.id);
  const [kept] = await versions(licensed.id);
  expect(kept).toMatchObject({ text_status: "read", text_stored: false, etag: '"l1"' });
  expect((await sections(kept!.id)).every((s) => s.text === null)).toBe(true);

  superuserExec(`update public.grant_knowledge_items set licence_scope = '{store,quote,summarize,model_processing}' where id = ${licensed.id}`);
  await fetchAgain(licensed.id);
  // the stored state did not match the licence, so no conditional header: a 304 would have kept the text out
  expect(requested(`/${STAMP}/licensed.html`).at(-1)).toEqual({ path: `/${STAMP}/licensed.html`, ifNoneMatch: null, ifModifiedSince: null });
  const [stored, ...more] = await versions(licensed.id);
  expect(more).toEqual([]);
  expect(stored).toMatchObject({ id: kept!.id, text_stored: true });
  expect((await sections(stored!.id)).map((s) => s.text).join(" ")).toContain("Rural water partners share the costs");

  const member = await signedInMember(admin, agencyId, MEMBER, "staff");
  const hits = ok(await member.client.rpc("grant_knowledge_search", { p_query: "rural water partners", p_filters: { agency_id: agencyId } }), "search");
  expect(hits.map((h) => [h.title, h.headline?.includes("\u0002") ?? false])).toEqual([[`Licensed pilot guide ${STAMP}`, true]]);
  // once text and licence agree, the next check asks with the ETag again
  await fetchAgain(licensed.id);
  expect(requested(`/${STAMP}/licensed.html`).at(-1)).toMatchObject({ ifNoneMatch: '"l1"' });
});

it("a sample application is never requested, even with a public-domain license on a federal host: its job ends done with no check (T9-e)", async () => {
  if (!agencyId) agencyId = ok(await admin.from("agencies").insert({ name: `T7 ${STAMP}` }).select("id").single(), "add an agency").id;
  const url = `https://www.nih.gov/${STAMP}/sample.pdf`;
  docs.pages.set(`/${STAMP}/sample.pdf`, { body: NOFO });
  // a row the review writer would now refuse (it keeps a sample link only), written past it as an older row could be
  superuserExec(`insert into public.grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                   reviewed_by, reviewed_at, data_origin, retrieved_from)
                 values (${agencyId}, 'global', 'sample_application', 'Sample application ${STAMP}', '${url}', 'public_domain_us_gov',
                   '17 U.S.C. 105; federal notice from www.nih.gov', 'verified', gen_random_uuid(), now(), 'live', 'https://www.nih.gov')`);
  const sample = await item(url);
  await fetchAgain(sample.id);
  expect(requested(`/${STAMP}/sample.pdf`)).toHaveLength(0);
  expect(await item(url)).toMatchObject({ current_version_id: null, last_checked_at: null, last_check_code: null });
  expect(await job(`fetch_doc:${sample.id}`)).toEqual({ status: "done", last_error_code: null });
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

it("a payload with neither id fails at once with bad_payload", async () => {
  const id = await enqueueGrantJob(admin, { kind: "fetch_official_document", payload: { note: STAMP } });
  await work();
  expect(ok(await admin.from("grant_jobs").select("status, last_error_code").eq("id", id).single(), "read the job")).toEqual({ status: "failed", last_error_code: "bad_payload" });
});
