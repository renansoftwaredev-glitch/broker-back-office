// Audit Task 3: the audit actions check their input first (nothing reaches the database on a bad one), call the definer functions with the
// member's own session, and every code comes back in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
const kick = vi.hoisted(() => vi.fn());
vi.mock("@/lib/business-audit/server", () => ({ kickAuditWorker: kick }));
const google = vi.hoisted(() => ({ findPlaces: vi.fn(), liveGoogle: vi.fn(), liveLookups: null as unknown }));
vi.mock("@/lib/business-audit/google", async () => {
  const { perMinute } = await import("@/lib/rate-limit");
  google.liveLookups = perMinute(10);
  return google;
});
const admin = vi.hoisted(() => ({ client: null as unknown }));
const review = vi.hoisted(() => ({ audit: null as unknown, interview: null as unknown }));
vi.mock("@/lib/business-audit/load", () => ({ getAudit: async () => review.audit }));
vi.mock("@/lib/business-audit/review", async () => {
  const { CATALOG } = await import("@/lib/proposals/catalog");
  const { live } = await import("../../fixtures/proposal");
  return {
    reportInput: async (_s: unknown, _c: number, audit: unknown, choices: { show: Record<string, boolean>; evidencePage: boolean; readinessFigures?: boolean }) => ({
      audit, pack: null, audit_block: null, catalog: CATALOG, modules: live("crm"), prepared_by: "Trifecta", show_estimates: choices.show, today: "2026-10-12",
      include_evidence_page: choices.evidencePage, zone: "UTC", interview: review.interview, show_readiness_figures: choices.readinessFigures === true,
    }),
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));

import {
  auditPictures, beginEvidenceUpload, confirmAuditCheck, deleteBusinessAudit, dismissAuditFinding, evidenceFileUrl, findBusinessPlaces, followUpAuditTest,
  freezeAuditReport, logAuditTest, recordAuditObservation, setSiteOptOut, showGoogleData, startBusinessAudit,
} from "@/lib/actions/business-audits";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { FakeSupabase, failure, fake } from "./fake-supabase";

const service = new FakeSupabase();

const start = { clientId: 7, url: " Lumen.example ", companyId: null, companyName: " Lumen Aesthetics ", opportunityId: 12, packKey: "med-spa", placeId: null };

beforeEach(() => {
  fake.reset();
  service.reset();
  review.interview = null;
  admin.client = service.client();
  refresh.mockClear();
  kick.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("starts an audit with the session's client and a normalised address, then wakes the worker", async () => {
  fake.ok("rpc.business_audit_start", 41);
  expect(await startBusinessAudit(start)).toEqual({ ok: true, data: { auditId: 41 } });
  expect(fake.one("rpc.business_audit_start").payload).toEqual({
    p_client_id: 7, p_url: "https://lumen.example/", p_company_id: null, p_company_name: "Lumen Aesthetics", p_opportunity_id: 12, p_pack_key: "med-spa",
    p_place_id: null, p_city: null, p_not_on_google: false,
  });
  expect(kick).toHaveBeenCalledOnce();
  // "Other" runs the generic checks only
  await startBusinessAudit({ ...start, packKey: null });
  expect(fake.all("rpc.business_audit_start")[1]!.payload).toMatchObject({ p_pack_key: null });
});

// Audit Task 9: the city as typed, and the person's "Not on Google"; a listing and Not on Google together are refused before any call
// fix round 1, M5: a place ID is checked where it comes in
test("a place ID that is not one Google writes is refused before any call", async () => {
  for (const placeId of ["ChIJ/../x", "a b", "x".repeat(301)]) {
    expect(await startBusinessAudit({ ...start, placeId }), placeId).toMatchObject({ ok: false, fieldErrors: { placeId: placeId.length > 300 ? "Use 300 characters or fewer" : "Choose a listing Google found" } });
  }
  expect(fake.calls).toEqual([]);
});

test("the city and Not on Google go to the start; a listing and Not on Google together never do", async () => {
  fake.ok("rpc.business_audit_start", 42);
  await startBusinessAudit({ ...start, city: " Austin, TX ", notOnGoogle: true });
  expect(fake.one("rpc.business_audit_start").payload).toMatchObject({ p_place_id: null, p_city: "Austin, TX", p_not_on_google: true });
  fake.reset();
  expect(await startBusinessAudit({ ...start, placeId: "ChIJ_x", notOnGoogle: true })).toMatchObject({ ok: false, fieldErrors: { placeId: "Choose a Google listing or Not on Google, not both" } });
  expect(fake.calls).toEqual([]);
});

// the agency's own account: the ai-agency pack with every module on (client_entitlements), as staff read it too
const ownAccount = (demo = false, own = true) => {
  fake.ok("clients.select", { pack_key: "ai-agency", agencies: { is_demo: demo } });
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: own, modules: [], usage: {} }]);
};

test("Find on Google searches with the name and city, for the agency's own account only, and never for a demo agency", async () => {
  google.findPlaces.mockReset().mockResolvedValue([{ id: "ChIJ_1", name: "Lumen", address: "1 Main St" }]);
  expect(await findBusinessPlaces({ clientId: 7, name: " ", city: "Austin" })).toMatchObject({ ok: false, fieldErrors: { name: "Enter the business name" } });
  expect(fake.calls).toEqual([]);
  ownAccount();
  expect(await findBusinessPlaces({ clientId: 7, name: " Lumen ", city: " Austin, TX " })).toEqual({ ok: true, data: { demo: false, places: [{ id: "ChIJ_1", name: "Lumen", address: "1 Main St" }] } });
  expect(google.findPlaces).toHaveBeenCalledWith(expect.objectContaining({ clientId: 7 }), { name: "Lumen", city: "Austin, TX" });
  ownAccount(true);
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: true, data: { demo: true, places: [] } });
  ownAccount(false, false);
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: CODE_MESSAGES.BA001 });
  expect(google.findPlaces).toHaveBeenCalledOnce();
});

test("Google lookups are 10 a minute per member, Find on Google and Show Google data each; Google's failure reads in words", async () => {
  ownAccount();
  google.findPlaces.mockReset().mockResolvedValue([]);
  google.liveGoogle.mockReset().mockResolvedValue({ state: "no_place" });
  fake.user = { id: "user-rate" };
  for (let i = 0; i < 10; i++) expect((await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).ok).toBe(true);
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: "That is 10 Google lookups this minute. Try again in a minute." });
  expect(google.findPlaces).toHaveBeenCalledTimes(10);
  for (let i = 0; i < 10; i++) expect(await showGoogleData({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: { state: "no_place" } });
  expect((await showGoogleData({ clientId: 7, auditId: 41 })).ok).toBe(false);
  expect(google.liveGoogle).toHaveBeenCalledTimes(10);
  fake.user = { id: "user-other" };
  google.findPlaces.mockRejectedValueOnce(new Error("PLACES_HTTP_503"));
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: "Google did not answer. Try again, or choose Not on Google if you searched yourself." });
  google.findPlaces.mockRejectedValueOnce(new Error("PLACES_NOT_SET_UP"));
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: "Google's data is not set up yet." });
});

test("Show Google data never calls Google for a demo agency", async () => {
  google.liveGoogle.mockReset();
  ownAccount(true);
  fake.user = { id: "user-demo" };
  expect(await showGoogleData({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: { state: "demo" } });
  expect(google.liveGoogle).not.toHaveBeenCalled();
});

// Audit Task 10 (carry C186): a person's test or observation goes in with the member's session; its check's findings are rebuilt on the
// server from the stored rows and written with the service role for that client. The browser never sends a finding.
const missedCall = { id: 5, channel: "call", placed_at: "2026-10-06T19:14:00Z", outside_hours: false, outcome: "rang_out", answer_seconds: null, reply_at: null, checked_until: null, evidence_id: 31 };
const logged = { clientId: 7, auditId: 41, channel: "call" as const, toNumber: "(512) 555-0100", placedAt: "2026-10-06T19:14:00Z", outcome: "rang_out" as const, note: " Rang 8 times " };

test("a test call is logged with the member's session, then its findings are rebuilt from the stored tests and written by the server", async () => {
  fake.ok("rpc.business_audit_test_log", 5);
  fake.ok("business_audit_tests.select", [missedCall]);
  fake.ok("business_audit_observations.select", []);
  fake.ok("clients.select", { timezone: "America/Chicago" });
  service.ok("rpc.business_audit_findings_replace", null);
  expect(await logAuditTest(logged)).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.business_audit_test_log").payload).toMatchObject({ p_client_id: 7, p_audit_id: 41, p_to_number: "+15125550100", p_outcome: "rang_out", p_note: "Rang 8 times", p_storage_path: null });
  const writes = service.all("rpc.business_audit_findings_replace").map((c) => c.payload as { p_client_id: number; p_check_key: string; p_findings: { key: string; sentence: string; evidence_ids: number[] }[] });
  expect(writes.map((w) => [w.p_client_id, w.p_check_key])).toEqual([[7, "response"], [7, "ads"]]);
  expect(writes[0]!.p_findings).toMatchObject([{ key: "call_not_answered", sentence: "Our call on Tue Oct 6 at 2:14 PM rang out.", evidence_ids: [31] }]);
  expect(writes[1]!.p_findings).toEqual([]);
  // nothing the member could send reaches the findings: the payload has no finding at all
  expect(Object.keys(fake.one("rpc.business_audit_test_log").payload as object)).not.toContain("p_findings");
});

test("a test with no number, a time that is not one, or another audit's screenshot is refused before any call", async () => {
  expect(await logAuditTest({ ...logged, toNumber: "" })).toMatchObject({ ok: false, fieldErrors: { toNumber: "Enter the number you called or texted" } });
  expect(await logAuditTest({ ...logged, placedAt: "" })).toMatchObject({ ok: false, fieldErrors: { placedAt: "Enter a date and time" } });
  expect(await logAuditTest({ ...logged, storagePath: "7/99/0f8e7d6c-5b4a-4321-8fed-cba987654321.png" })).toMatchObject({ ok: false, fieldErrors: { storagePath: "The screenshot is not this audit's" } });
  // fix round 1 M7: another client's folder, even for an audit of the same number
  expect(await logAuditTest({ ...logged, storagePath: "8/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.png" })).toMatchObject({ ok: false, fieldErrors: { storagePath: "The screenshot is not this audit's" } });
  expect(fake.calls).toEqual([]);
  expect(service.calls).toEqual([]);
});

// fix round 1, M7: a screenshot is signed only after the member's session read an open audit (or the evidence row), into its own folder
const storage = () => {
  const createSignedUploadUrl = vi.fn(async (path: string) => ({ data: { path, token: "upload-token", signedUrl: "https://storage.example/u" }, error: null }));
  const createSignedUrl = vi.fn(async (path: string, seconds: number) => ({ data: { signedUrl: `https://storage.example/${path}?e=${seconds}` }, error: null }));
  const createSignedUrls = vi.fn(async (paths: string[], seconds: number) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://storage.example/${path}?e=${seconds}`, error: null })), error: null,
  }));
  const bucket = vi.fn(() => ({ createSignedUploadUrl, createSignedUrl, createSignedUrls }));
  admin.client = { storage: { from: bucket } };
  return { bucket, createSignedUploadUrl, createSignedUrl, createSignedUrls };
};

test("an upload is signed only for an open audit the member reads, into that audit's own folder", async () => {
  const s = storage();
  fake.okOnce("business_audits.select", null);
  expect(await beginEvidenceUpload({ clientId: 7, auditId: 41, mime: "image/png" })).toEqual({ ok: false, error: "Audit not found." });
  fake.okOnce("business_audits.select", { id: 41, status: "done" });
  expect(await beginEvidenceUpload({ clientId: 7, auditId: 41, mime: "image/png" })).toEqual({ ok: false, error: "This audit is reviewed; start a new one." });
  expect(await beginEvidenceUpload({ clientId: 7, auditId: 41, mime: "image/gif" as never })).toMatchObject({ ok: false, fieldErrors: { mime: "Choose a PNG, JPEG or WebP image" } });
  expect(s.createSignedUploadUrl).not.toHaveBeenCalled();
  fake.okOnce("business_audits.select", { id: 41, status: "review" });
  const begun = await beginEvidenceUpload({ clientId: 7, auditId: 41, mime: "image/jpeg" });
  expect(begun).toMatchObject({ ok: true, data: { token: "upload-token", path: expect.stringMatching(/^7\/41\/[0-9a-f-]{36}\.jpg$/) } });
  expect(s.bucket).toHaveBeenCalledWith("audit-evidence");
  expect(fake.all("business_audits.select")[2]!.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 41]]));
});

// Task R6a-3 fix round 1 (review m5): a light audit (the lead engine's) takes nothing from people, so no upload is signed into its folder
test("no upload is signed into a light audit, running or not", async () => {
  const s = storage();
  fake.okOnce("business_audits.select", { id: 41, status: "running", mode: "light" });
  expect(await beginEvidenceUpload({ clientId: 7, auditId: 41, mime: "image/png" })).toEqual({ ok: false, error: "A light check takes no additions; run a full check." });
  expect(s.createSignedUploadUrl).not.toHaveBeenCalled();
});

test("a screenshot's address is signed for a minute, only for an evidence row the member reads that holds a file", async () => {
  const s = storage();
  fake.okOnce("business_audit_evidence.select", null);
  expect(await evidenceFileUrl({ clientId: 7, evidenceId: 5 })).toEqual({ ok: false, error: "This evidence has no file." });
  fake.okOnce("business_audit_evidence.select", { storage_path: null });
  expect(await evidenceFileUrl({ clientId: 7, evidenceId: 5 })).toEqual({ ok: false, error: "This evidence has no file." });
  expect(s.createSignedUrl).not.toHaveBeenCalled();
  fake.okOnce("business_audit_evidence.select", { storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.png" });
  expect(await evidenceFileUrl({ clientId: 7, evidenceId: 5 })).toEqual({ ok: true, data: { url: "https://storage.example/7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.png?e=60" } });
  expect(fake.all("business_audit_evidence.select")[2]!.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 5]]));
});

test("an observation keeps each field typed by hand, then its check's findings are rebuilt; a field of another check is refused", async () => {
  fake.ok("rpc.business_audit_observe", 1);
  fake.ok("business_audit_tests.select", []);
  fake.ok("business_audit_observations.select", [
    { check_key: "reviews", field: "replies_in_newest_10", value: 3, seen_at: "2026-10-10T15:00:00Z", evidence_id: 40 },
    { check_key: "reviews", field: "review_count", value: 40, seen_at: "2026-10-10T15:00:00Z", evidence_id: 41 },
  ]);
  fake.ok("clients.select", { timezone: "America/Chicago" });
  service.ok("rpc.business_audit_findings_replace", null);
  const seen = { clientId: 7, auditId: 41, check: "reviews" as const, seenAt: "2026-10-10T15:00:00Z" };
  expect(await recordAuditObservation({ ...seen, values: { rating: "4.64", review_count: "40", replies_in_newest_10: "3", newest_review_on: "" } })).toEqual({ ok: true, data: true });
  expect(fake.all("rpc.business_audit_observe").map((c) => [(c.payload as { p_field: string }).p_field, (c.payload as { p_value: unknown }).p_value]))
    .toEqual([["rating", 4.6], ["review_count", 40], ["replies_in_newest_10", 3]]);
  expect(service.one("rpc.business_audit_findings_replace").payload).toMatchObject({ p_check_key: "reviews", p_findings: [{ key: "reviews_unreplied", evidence_ids: [40] }] });
  fake.reset();
  expect(await recordAuditObservation({ ...seen, values: { meta_active_ads: "3" } })).toMatchObject({ ok: false, fieldErrors: { "values.meta_active_ads": "Not a field of this check" } });
  expect(await recordAuditObservation({ ...seen, values: { replies_in_newest_10: "11" } })).toMatchObject({ ok: false, fieldErrors: { "values.replies_in_newest_10": "Use 0 to 10" } });
  expect(await recordAuditObservation({ ...seen, values: { rating: "" } })).toMatchObject({ ok: false, fieldErrors: { values: "Fill in at least one field" } });
  expect(fake.calls).toEqual([]);
});

test("a missed call's follow-up needs a time or 'no one yet', and a BA007 refusal reads in words", async () => {
  expect(await followUpAuditTest({ clientId: 7, auditId: 41, testId: 5 })).toMatchObject({ ok: false, fieldErrors: { replyAt: "Enter when they answered, or that no one has yet" } });
  fake.fail("rpc.business_audit_test_follow_up", failure("BA007"));
  expect(await followUpAuditTest({ clientId: 7, auditId: 41, testId: 5, checkedUntil: "2026-10-08T20:00:00Z" })).toEqual({ ok: false, error: CODE_MESSAGES.BA007 });
  expect(service.calls).toEqual([]);
});

// Audit Task 13 (carry C186): the report is built and checked on the server from the audit the member's session reads, then frozen with the
// service role; the browser sends only the reviewer's choices.
const reviewed = (status: string, evidence = [{ id: 1, kind: "pages_read", url: "https://lumen.example/", pages: [], capturedAt: "2026-10-10T15:00:00Z", quote: null, note: null, file: false }]) => ({
  id: 41, url: "https://lumen.example/", status, packKey: null, placeId: null, city: "Austin, TX", startedAt: "2026-10-10T15:00:00Z", reviewedAt: null, requestedBy: null,
  company: "Lumen Aesthetics", domain: "lumen.example", deal: null, checks: [], automated: { done: 9, total: 9 }, dismissed: [],
  parts: [{ key: "search", label: "Search basics", findings: [{ id: 5, check: "search", key: "no_title", kind: "lack", severity: 2, sentence: "Your home page has no page title (read Oct 10, 2026).", measuredAt: "2026-10-10T15:00:00Z", reason: null, evidence, tool: null }] }],
  people: { tests: [], observations: {}, phones: [], texting: false, profiles: [], pagesRead: 3 },
});

test("Freeze report builds the report on the server and freezes it with the service role, never one the browser sends", async () => {
  review.audit = reviewed("review");
  service.ok("rpc.business_audit_review", null);
  const sent = { clientId: 7, auditId: 41, showEstimates: { faster_lead_response: true }, includeEvidencePage: false, report: { v: 1, lacks: [{ sentence: "Anything" }] } };
  expect(await freezeAuditReport(sent as never)).toEqual({ ok: true, data: true });
  const call = service.one("rpc.business_audit_review").payload as { p_client_id: number; p_audit_id: number; p_user_id: string; p_report: { lacks: { sentence: string }[]; business: string } };
  expect([call.p_client_id, call.p_audit_id, call.p_user_id]).toEqual([7, 41, "user-1"]);
  expect(call.p_report.business).toBe("Lumen Aesthetics");
  expect(call.p_report.lacks.map((l) => l.sentence)).toEqual(["Your home page has no page title (read Oct 10, 2026)."]);
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]); // nothing through the member's session writes
});

test("Freeze report refuses while a check runs, once reviewed, and when the report fails its facts check", async () => {
  review.audit = reviewed("running");
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: false, error: "A check is still running. Freeze the report once every check has finished." });
  review.audit = reviewed("done");
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: false, error: "This audit is reviewed; start a new one." });
  review.audit = reviewed("review", []);
  const blocked = await freezeAuditReport({ clientId: 7, auditId: 41 });
  expect(blocked).toMatchObject({ ok: false, error: expect.stringMatching(/^The report cannot be frozen yet\. A gap has no evidence/) });
  review.audit = null;
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: false, error: "Audit not found." });
  expect(service.calls).toEqual([]);
});

// Task AR-4a (AI readiness spec §5 items 4 and 5, PG5b; carry C358): page 2 is frozen with the report, its hours and money only when the
// reviewer switched them on (off by default), and the freeze sends the interview's saved time as it read it, so an edit made since is refused.
const finished = {
  status: "done", businessType: "job_estimate", how: "phone", ownerAgreed: true, notHealth: true, savedAt: "2026-11-05T15:30:00.123456+00:00", finishedAt: "2026-11-05T15:30:00Z",
  answers: { office_hours_week: 30, wage: 22, tasks: ["quotes"], hours_quotes: 20, handover_person: "yes", kickoff: "yes", goal: "money" },
};
type Frozen = { p_interview_updated_at: string | null; p_report: { readiness: { shown: boolean; hours: unknown } | null } };

test("Freeze report freezes page 2 with the switch off by default, and sends the interview's saved time it read (C358)", async () => {
  review.audit = reviewed("review");
  review.interview = finished;
  service.ok("rpc.business_audit_review", null);
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: true });
  const call = service.one("rpc.business_audit_review").payload as Frozen;
  expect(call.p_interview_updated_at).toBe("2026-11-05T15:30:00.123456+00:00");
  expect([call.p_report.readiness!.shown, call.p_report.readiness!.hours]).toEqual([false, null]);
});

test("Freeze report shows the hours and money when the reviewer switched them on", async () => {
  review.audit = reviewed("review");
  review.interview = finished;
  service.ok("rpc.business_audit_review", null);
  expect(await freezeAuditReport({ clientId: 7, auditId: 41, showReadinessFigures: true })).toEqual({ ok: true, data: true });
  const call = service.one("rpc.business_audit_review").payload as Frozen;
  expect(call.p_report.readiness!.shown).toBe(true);
  expect(call.p_report.readiness!.hours).toMatchObject({ low: { kind: "assumption" } });
});

test("Freeze report with no interview sends none, and an interview changed since the freeze read it reads BA013's words", async () => {
  review.audit = reviewed("review");
  service.ok("rpc.business_audit_review", null);
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: true });
  const call = service.one("rpc.business_audit_review").payload as Frozen;
  expect([call.p_interview_updated_at, call.p_report.readiness]).toEqual([null, null]);
  service.fail("rpc.business_audit_review", failure("BA013"));
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: false, error: CODE_MESSAGES.BA013 });
  expect(CODE_MESSAGES.BA013).toBe("The owner interview changed while the report was being frozen. Check the preview and freeze it again.");
});

// Fix round 1 (Ruling EN590, review M3): BA013 refreshes the page, so the preview the words ask to check shows the interview as stored now and
// the next Freeze is of what the reviewer saw; any other refusal leaves the page as it was
test("Freeze report refreshes the preview on BA013, and only on BA013", async () => {
  review.audit = reviewed("review");
  review.interview = finished;
  service.fail("rpc.business_audit_review", failure("BA013"));
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toEqual({ ok: false, error: CODE_MESSAGES.BA013 });
  expect(refresh).toHaveBeenCalledTimes(1);
  refresh.mockClear();
  service.fail("rpc.business_audit_review", failure("22023"));
  expect(await freezeAuditReport({ clientId: 7, auditId: 41 })).toMatchObject({ ok: false });
  expect(refresh).not.toHaveBeenCalled();
});

test.each(["", "ftp://lumen.example/", "https://lumen.example:8443/", "https://user:pw@lumen.example/", "https://localhost/", "not a site"])(
  "a bad address is refused before any call: %j",
  async (url) => {
    expect(await startBusinessAudit({ ...start, url })).toMatchObject({ ok: false, fieldErrors: { url: "Enter the website address, like https://example.com" } });
    expect(fake.calls).toEqual([]);
    expect(kick).not.toHaveBeenCalled();
  },
);

test("an industry without audit content, or no business name for a new company, is refused before any call", async () => {
  expect(await startBusinessAudit({ ...start, packKey: "funding" })).toMatchObject({ ok: false, fieldErrors: { packKey: "Choose an industry" } });
  expect(await startBusinessAudit({ ...start, companyName: " " })).toMatchObject({ ok: false, fieldErrors: { companyName: "Enter the business name" } });
  expect(fake.calls).toEqual([]);
});

test.each(["BA001", "BA002", "BA003", "BA004", "BA005", "BA007"])("%s maps to its message", async (code) => {
  fake.fail("rpc.business_audit_start", failure(code));
  const result = await startBusinessAudit(start);
  expect(result).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  expect(CODE_MESSAGES[code]).toMatch(/^[A-Z].+\.$/);
  expect(kick).not.toHaveBeenCalled();
});

// Task AR-1 (AI readiness spec §14.4): the owner interview's codes, right after BA008
test("BA009-BA012 say the owner interview's refusals, right after BA008", () => {
  const codes = Object.keys(CODE_MESSAGES);
  expect(codes.slice(codes.indexOf("BA008"), codes.indexOf("BA008") + 5)).toEqual(["BA008", "BA009", "BA010", "BA011", "BA012"]);
  expect([CODE_MESSAGES.BA009, CODE_MESSAGES.BA010, CODE_MESSAGES.BA011, CODE_MESSAGES.BA012]).toEqual([
    "The owner interview isn't offered for health businesses.",
    "Confirm the owner agreed to these questions first.",
    "Confirm this business is not a health provider first.",
    "The owner interview isn't offered in this account.",
  ]);
});

// Task AR-4a (carry C358): the freeze's refusal of an interview changed since it was read, right after BA012
test("BA013 follows BA012", () => {
  const codes = Object.keys(CODE_MESSAGES);
  expect(codes[codes.indexOf("BA012") + 1]).toBe("BA013");
});

test("a dismissal without a reason is refused before any call; with one, and undoing it, go to the database", async () => {
  expect(await dismissAuditFinding({ clientId: 7, findingId: 3, reason: " ab ", dismiss: true })).toMatchObject({
    ok: false, fieldErrors: { reason: "Say why, in 3 to 300 characters" },
  });
  expect(fake.calls).toEqual([]);
  fake.ok("rpc.business_audit_finding_dismiss", null);
  expect(await dismissAuditFinding({ clientId: 7, findingId: 3, reason: " It's in the footer ", dismiss: true })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.business_audit_finding_dismiss").payload).toEqual({ p_client_id: 7, p_finding_id: 3, p_reason: "It's in the footer", p_dismiss: true });
  await dismissAuditFinding({ clientId: 7, findingId: 3, reason: "", dismiss: false });
  expect(fake.all("rpc.business_audit_finding_dismiss")[1]!.payload).toEqual({ p_client_id: 7, p_finding_id: 3, p_reason: null, p_dismiss: false });
  expect(refresh).toHaveBeenCalledTimes(2);
});

test("delete and the opt-out list call their functions; staff get the owners-and-admins message", async () => {
  fake.ok("rpc.business_audit_delete", null);
  expect(await deleteBusinessAudit({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.business_audit_delete").payload).toEqual({ p_client_id: 7, p_audit_id: 41 });
  fake.fail("rpc.business_audit_optout_set", failure("CR007"));
  expect(await setSiteOptOut({ agencyId: 2, domain: " https://www.Quiet.example/contact ", on: true, reason: " Asked by phone " })).toEqual({
    ok: false, error: "Only owners and admins can do this.",
  });
  expect(fake.one("rpc.business_audit_optout_set").payload).toEqual({ p_agency_id: 2, p_domain: "quiet.example", p_on: true, p_reason: "Asked by phone" });
  expect(await setSiteOptOut({ agencyId: 2, domain: "nowhere", on: true, reason: "" })).toMatchObject({
    ok: false, fieldErrors: { domain: "Enter a site address, like example.com" },
  });
});

// ---------------------------------------------------------------- Task AU-1 (spec §8.2, §13, §14): the 1-minute check and the pictures

test("BA014 follows BA013 and reads in words", async () => {
  const codes = Object.keys(CODE_MESSAGES);
  expect(codes[codes.indexOf("BA013") + 1]).toBe("BA014");
  expect(CODE_MESSAGES.BA014).toBe("Every check needs its proof.");
});

const NOV_4 = new Date("2026-11-05T03:30:00Z"); // Nov 4 in Chicago
const unsure = { id: 3, audit_id: 41, check_key: "booking", key: "no_web_form", kind: "unsure", status: "open", origin: "automatic", evidence_ids: [11, 12] };
const walkAudit = { id: 41, status: "review", mode: "full", reader: 2, url: "https://lumen.example/", pack_key: "med-spa" };
function confirmRows(finding: Record<string, unknown> = unsure, audit: Record<string, unknown> = walkAudit) {
  fake.ok("business_audit_findings.select", finding);
  fake.ok("business_audits.select", audit);
  fake.ok("business_audit_evidence.select", [{ id: 11, kind: "pages_read", url: null }, { id: 12, kind: "page", url: "https://lumen.example/contact?x=1" }]);
  fake.ok("clients.select", { timezone: "America/Chicago" });
  service.ok("rpc.business_audit_finding_confirm", null);
}
async function onNov4<T>(run: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ now: NOV_4, toFake: ["Date"] });
  try {
    return await run();
  } finally {
    vi.useRealTimers();
  }
}

test("Confirm reads the finding and its audit with the member's session, builds the answer on the server and saves it with the service role", async () => {
  confirmRows();
  expect(await onNov4(() => confirmAuditCheck({ clientId: 7, findingId: 3, found: true, note: " In the footer " }))).toEqual({ ok: true, data: true });
  expect(service.one("rpc.business_audit_finding_confirm").payload).toEqual({
    p_client_id: 7, p_audit_id: 41, p_finding_id: 3, p_found: true, p_sentence: "We found a contact form on your page /contact when we looked on Nov 4, 2026.", p_twins: [],
    p_user_id: "user-1", p_note: "In the footer", p_storage_path: null,
  });
  for (const table of ["business_audit_findings", "business_audits", "business_audit_evidence"]) {
    expect(fake.one(`${table}.select`).filters, table).toEqual(expect.arrayContaining([["eq", "client_id", 7]]));
  }
  expect(fake.one("business_audit_findings.select").filters).toEqual(expect.arrayContaining([["eq", "id", 3]]));
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "id", 41]]));
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]); // nothing through the member's session writes
  expect(refresh).toHaveBeenCalled();
});

test("a note of 268 characters is kept whole", async () => {
  confirmRows();
  await onNov4(() => confirmAuditCheck({ clientId: 7, findingId: 3, found: true, note: "x".repeat(268) }));
  expect(service.one("rpc.business_audit_finding_confirm").payload).toMatchObject({ p_note: "x".repeat(268) });
});

test("an answer on book online carries its twins' sentences; It is not there on a Found visitor item is a No", async () => {
  confirmRows({ ...unsure, key: "no_online_booking", kind: "ok", evidence_ids: [12] });
  await onNov4(() => confirmAuditCheck({ clientId: 7, findingId: 3, found: false, storagePath: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.png" }));
  expect(service.one("rpc.business_audit_finding_confirm").payload).toMatchObject({
    p_found: false, p_storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.png",
    p_sentence: "When we looked at your page /contact on Nov 4, 2026, we did not find a way to book online.",
    p_twins: [{ key: "no_consult_booking", sentence: "When we looked at your page /contact on Nov 4, 2026, we did not find a way to book a consultation online." }],
  });
});

test("with no page named, the answer names the home page", async () => {
  confirmRows();
  fake.ok("business_audit_evidence.select", [{ id: 11, kind: "pages_read", url: null }]);
  await onNov4(() => confirmAuditCheck({ clientId: 7, findingId: 3, found: false }));
  expect(service.one("rpc.business_audit_finding_confirm").payload).toMatchObject({ p_sentence: "When we looked at your home page on Nov 4, 2026, we did not find a contact form." });
});

test("Confirm refuses before any service-role call: reader 1, light, reviewed, answered, a code item and another audit's screenshot", async () => {
  const refused = async (finding: Record<string, unknown>, audit: Record<string, unknown>, input: Partial<Parameters<typeof confirmAuditCheck>[0]> = {}) => {
    fake.reset();
    confirmRows(finding, audit);
    return confirmAuditCheck({ clientId: 7, findingId: 3, found: true, ...input });
  };
  expect(await refused(unsure, { ...walkAudit, reader: 1 })).toEqual({ ok: false, error: "Run this audit again to use this check." });
  expect(await refused(unsure, { ...walkAudit, mode: "light", status: "running" })).toEqual({ ok: false, error: "A light check takes no additions; run a full check." });
  expect(await refused(unsure, { ...walkAudit, status: "done" })).toEqual({ ok: false, error: "This audit is reviewed; start a new one." });
  expect(await refused({ ...unsure, origin: "person", kind: "ok" }, walkAudit, { found: false })).toEqual({ ok: false, error: "This check is answered already." });
  expect(await refused({ ...unsure, kind: "ok" }, walkAudit)).toEqual({ ok: false, error: "This check is answered already." }); // a Found takes only No
  expect(await refused({ ...unsure, kind: "lack" }, walkAudit, { found: false })).toEqual({ ok: false, error: "This check is answered already." });
  expect(await refused({ ...unsure, status: "dismissed" }, walkAudit)).toEqual({ ok: false, error: "This check is answered already." });
  // "It is not there" is for a visitor item only, as the definer says; a still-to-check item with no 1-minute question cannot be answered
  expect(await refused({ ...unsure, check_key: "search", key: "no_title", kind: "ok" }, walkAudit, { found: false })).toEqual({ ok: false, error: "This check is answered already." });
  expect(await refused({ ...unsure, check_key: "search", key: "no_local_data" }, walkAudit)).toEqual({ ok: false, error: "This check cannot be answered here." });
  expect(await refused(unsure, walkAudit, { storagePath: "7/99/0f8e7d6c-5b4a-4321-8fed-cba987654321.png" })).toEqual({ ok: false, error: "The screenshot is not this audit's" });
  fake.reset();
  fake.ok("business_audit_findings.select", null);
  expect(await confirmAuditCheck({ clientId: 7, findingId: 3, found: true })).toEqual({ ok: false, error: "Finding not found." });
  expect(service.calls).toEqual([]);
});

test("Confirm's input is checked first: no call on a bad id, a missing answer or a long note", async () => {
  expect(await confirmAuditCheck({ clientId: 7, findingId: 0, found: true })).toMatchObject({ ok: false, fieldErrors: { findingId: "Invalid id" } });
  expect(await confirmAuditCheck({ clientId: 7, findingId: 3 } as never)).toMatchObject({ ok: false, fieldErrors: { found: expect.any(String) } });
  // fix round 1, m4: the proof's note holds "A person checked the page: yes. " (32 characters) and the person's note, in 300
  expect(await confirmAuditCheck({ clientId: 7, findingId: 3, found: true, note: "x".repeat(269) })).toMatchObject({ ok: false, fieldErrors: { note: "Use 268 characters or fewer" } });
  expect(fake.calls).toEqual([]);
});

test("the pictures are signed for 600 s in one Storage call, only for screenshots the member's session reads in the client's own folder", async () => {
  const s = storage();
  fake.ok("business_audit_evidence.select", [
    { id: 16, audit_id: 41, storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.jpg", captured_at: "2026-10-23T19:16:00Z" },
    { id: 15, audit_id: 41, storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654320.jpg", captured_at: "2026-10-22T19:16:00Z" },
    { id: 18, audit_id: 42, storage_path: "8/42/0f8e7d6c-5b4a-4321-8fed-cba987654321.jpg", captured_at: "2026-10-23T19:16:00Z" },
    { id: 19, audit_id: 43, storage_path: null, captured_at: "2026-10-23T19:16:00Z" },
  ]);
  expect(await auditPictures({ clientId: 7, auditIds: [41, 42, 43] })).toEqual({
    ok: true, data: [{ auditId: 41, evidenceId: 16, capturedAt: "2026-10-23T19:16:00Z", url: "https://storage.example/7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.jpg?e=600" }],
  });
  expect(s.createSignedUrls).toHaveBeenCalledExactlyOnceWith(["7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.jpg"], 600);
  expect(fake.one("business_audit_evidence.select").filters).toEqual(expect.arrayContaining([
    ["eq", "client_id", 7], ["in", "audit_id", [41, 42, 43]], ["eq", "kind", "screenshot"], ["eq", "check_key", "speed"],
  ]));
});

test("pictures: at most 100 audits, none asks nothing, and a Storage failure reads in words", async () => {
  const s = storage();
  expect(await auditPictures({ clientId: 7, auditIds: Array.from({ length: 101 }, (_, i) => i + 1) })).toMatchObject({ ok: false, fieldErrors: { auditIds: "At most 100 audits" } });
  expect(await auditPictures({ clientId: 7, auditIds: [] })).toEqual({ ok: true, data: [] });
  expect(fake.calls).toEqual([]);
  fake.ok("business_audit_evidence.select", [{ id: 16, audit_id: 41, storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.jpg", captured_at: "2026-10-23T19:16:00Z" }]);
  s.createSignedUrls.mockResolvedValueOnce({ data: null as never, error: { message: "down" } as never });
  expect(await auditPictures({ clientId: 7, auditIds: [41] })).toEqual({ ok: false, error: "Could not reach the file store. Please try again." });
});
