// Audit Task 8: the audit screens' loaders read through the member's own session (row-level security decides what shows) and shape the rows.
import { beforeEach, expect, test } from "vitest";
import { getAudit, listAudits } from "@/lib/business-audit/load";
import { reasonWords } from "@/lib/business-audit/words";
import { fake } from "../actions/fake-supabase";

beforeEach(() => fake.reset());
const supabase = () => fake.client() as never;

const AUDIT = {
  id: 41, url: "https://lumen.example/", status: "running", pack_key: "med-spa", started_at: "2026-10-22T19:14:00Z", reviewed_at: null, requested_by: "u-1",
  opportunity_id: 9, companies: { name: "Lumen Aesthetics", domain: "lumen.example" }, opportunities: { name: "Lumen deal" },
};
const ev = (id: number, kind: string, extra = {}) => ({ id, kind, url: null, pages: null, captured_at: "2026-10-22T19:15:00Z", quote: null, note: null, storage_path: null, ...extra });

test("getAudit groups findings by part and attaches each finding's evidence", async () => {
  fake.ok("business_audits.select", AUDIT);
  fake.ok("business_audit_checks.select", [
    { check_key: "speed", status: "running", reason_code: null },
    { check_key: "search", status: "done", reason_code: null },
    { check_key: "reviews", status: "skipped", reason_code: "NO_PLACE" },
  ]);
  fake.ok("business_audit_findings.select", [
    { id: 3, check_key: "offers", key: "no_financing_shown", kind: "lack", severity: 2, sentence: "We did not find a financing option.", status: "open", dismissed_reason: null, evidence_ids: [11], measured_at: "2026-10-22T19:15:00Z" },
    { id: 2, check_key: "search", key: "no_local_data", kind: "lack", severity: 2, sentence: "We did not find local data.", status: "open", dismissed_reason: null, evidence_ids: [11, 12], measured_at: "2026-10-22T19:15:00Z" },
    { id: 4, check_key: "industry", key: "no_gallery", kind: "lack", severity: 2, sentence: "We did not find a gallery.", status: "dismissed", dismissed_reason: "On Instagram", evidence_ids: [11], measured_at: "2026-10-22T19:15:00Z" },
  ]);
  fake.ok("business_audit_evidence.select", [ev(11, "pages_read", { pages: ["https://lumen.example/"] }), ev(12, "page", { url: "https://lumen.example/", quote: "Welcome" })]);

  const audit = (await getAudit(supabase(), 7, 41))!;
  // every query is this client's and this audit's
  for (const table of ["business_audits", "business_audit_checks", "business_audit_findings", "business_audit_evidence"]) {
    expect(fake.one(`${table}.select`).filters, table).toEqual(expect.arrayContaining([["eq", "client_id", 7]]));
  }
  expect(audit).toMatchObject({ id: 41, company: "Lumen Aesthetics", domain: "lumen.example", deal: { id: 9, name: "Lumen deal" }, status: "running" });
  // the parts in the checks' order (search before offers), each finding with its own evidence rows in order
  expect(audit.parts.map((p) => [p.label, p.findings.map((f) => f.id)])).toEqual([["Search basics", [2]], ["Prices, financing and memberships", [3]]]);
  expect(audit.parts[0]!.findings[0]!.evidence.map((e) => [e.id, e.kind])).toEqual([[11, "pages_read"], [12, "page"]]);
  expect(audit.parts[1]!.findings[0]!.evidence.map((e) => e.id)).toEqual([11]); // only its own
  expect(audit.dismissed.map((f) => [f.id, f.reason])).toEqual([[4, "On Instagram"]]);
  // all 14 checks, in order, a missing row read as waiting, each with its words
  expect(audit.checks).toHaveLength(14);
  expect(audit.checks[0]).toEqual({ key: "speed", label: "Site speed and mobile", status: "running", reason: null, reasonCode: null });
  expect(audit.checks.find((c) => c.key === "reviews")).toEqual({ key: "reviews", label: "Reviews", status: "skipped", reason: "No Google listing was chosen", reasonCode: "NO_PLACE" });
  expect(audit.automated).toEqual({ done: 1, total: 9 });
});

test("getAudit is null for an audit the member cannot see", async () => {
  fake.ok("business_audits.select", null);
  expect(await getAudit(supabase(), 7, 41)).toBeNull();
});

test("listAudits counts open gaps and finished automated checks, newest first", async () => {
  fake.ok("business_audits.select", [
    { ...AUDIT, business_audit_checks: [{ check_key: "search", status: "done" }, { check_key: "speed", status: "queued" }, { check_key: "response", status: "person" }],
      business_audit_findings: [{ kind: "lack", status: "open" }, { kind: "lack", status: "dismissed" }, { kind: "info", status: "open" }] },
  ]);
  expect(await listAudits(supabase(), 7)).toMatchObject([
    { id: 41, company: "Lumen Aesthetics", domain: "lumen.example", status: "running", startedAt: "2026-10-22T19:14:00Z", reviewedAt: null, gaps: 1, automated: { done: 1, total: 2 } },
  ]);
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["order", "started_at", { ascending: false }]]));
});

test("reason codes read in words, an unknown one plainly", () => {
  expect(reasonWords("ROBOTS_DISALLOWED")).toBe("The site asks automated readers not to read this page");
  expect(reasonWords("OPTED_OUT")).toBe("The site is on the opt-out list"); // fix round 1, M1: skipped at claim time
  expect(reasonWords("ROBOTS_UNREADABLE")).toBe("The site's rules for automated readers could not be read"); // fix round 1, M2
  expect(reasonWords("READER_HTTP_503")).toBe("The site answered with an error (503)");
  expect(reasonWords("SPEED_TIMEOUT")).toBe("Google's speed test did not answer");
  expect(reasonWords("WHATEVER")).toBe("Something went wrong");
  expect(reasonWords(null)).toBeNull();
});

// Task R6a-3 (EN414): a light audit is the lead engine's; the audit screens (the list, the audit page, its printed report) show full ones only.
test("the audit screens read full audits only, never a light one", async () => {
  fake.ok("business_audits.select", []);
  await listAudits(supabase(), 7);
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "mode", "full"]]));
  fake.reset();
  fake.ok("business_audits.select", null);
  expect(await getAudit(supabase(), 7, 41)).toBeNull();
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "mode", "full"]]));
});

// ---------------------------------------------------------------- Task AU-1 (spec §8.1, §11.3, §13; R-I4, CR M17)

const CHECK_ROWS = [
  { check_key: "speed", status: "done", reason_code: null, result: { request_hosts: [] } },
  { check_key: "booking", status: "done", reason_code: null,
    result: { texting: true, builder: { key: "ghl", label: "HighLevel", url: null }, request_pages: ["https://lumen.example/contact", 7] } },
  { check_key: "social", status: "done", reason_code: null,
    result: { profiles: [{ network: "instagram", url: "https://www.instagram.com/lumen" }, { network: "facebook", url: "https://facebook.com/lumen" }, { network: "x", url: "http://x.example/" }] } },
  { check_key: "profile", status: "done", reason_code: null, result: {} },
  { check_key: "reviews", status: "skipped", reason_code: "NO_PLACE", result: {} },
  { check_key: "response", status: "person", reason_code: null, result: {} },
];
const FINDING_ROWS = [
  { id: 5, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3, sentence: "No booking.", status: "open", dismissed_reason: null, evidence_ids: [11], measured_at: "2026-10-22T19:15:00Z", tool: null, origin: "automatic", met_by: null },
  { id: 6, check_key: "booking", key: "no_web_form", kind: "unsure", severity: 2, sentence: "Unsure form.", status: "open", dismissed_reason: null, evidence_ids: [11], measured_at: "2026-10-22T19:15:00Z", tool: null, origin: "automatic", met_by: null },
  { id: 7, check_key: "industry", key: "no_consult_booking", kind: "ok", severity: 1, sentence: "Consult found.", status: "open", dismissed_reason: null, evidence_ids: [12], measured_at: "2026-10-22T19:15:00Z", tool: null, origin: "automatic", met_by: "booking" },
  { id: 8, check_key: "response", key: "call_not_answered", kind: "ok", severity: 1, sentence: "Answered.", status: "open", dismissed_reason: null, evidence_ids: [13], measured_at: "2026-10-22T19:15:00Z", tool: null, origin: "person", met_by: null },
  { id: 9, check_key: "search", key: "seo_score", kind: "info", severity: 1, sentence: "Score.", status: "open", dismissed_reason: null, evidence_ids: [], measured_at: "2026-10-22T19:15:00Z", tool: null, origin: "automatic", met_by: null },
  { id: 10, check_key: "booking", key: "no_chat_or_text", kind: "ok", severity: 1, sentence: "Chat found.", status: "dismissed", dismissed_reason: "Not there", evidence_ids: [12], measured_at: "2026-10-22T19:15:00Z", tool: null, origin: "automatic", met_by: null },
];
const TEST_ROWS = [
  { id: 2, channel: "text", to_number: "+15125550100", placed_at: "2026-10-23T15:00:00Z", outside_hours: false, outcome: "waiting", answer_seconds: null, reply_at: null, checked_until: null, evidence_id: 14 },
  { id: 1, channel: "call", to_number: "+15125550100", placed_at: "2026-10-22T20:00:00Z", outside_hours: true, outcome: "voicemail", answer_seconds: null, reply_at: "2026-10-23T14:00:00Z", checked_until: "2026-10-24T20:00:00Z", evidence_id: 13 },
];
const WALK_AUDIT = { ...AUDIT, pack_key: "med-spa", place_id: null, city: "Austin, TX", reader: 2, report: null };

function detailRows() {
  fake.ok("business_audits.select", WALK_AUDIT);
  fake.ok("business_audit_checks.select", CHECK_ROWS);
  fake.ok("business_audit_findings.select", FINDING_ROWS);
  fake.ok("business_audit_evidence.select", [
    ev(11, "pages_read", { check_key: "booking", pages: ["https://lumen.example/"] }), ev(12, "page", { check_key: "booking", url: "https://lumen.example/book" }),
    ev(13, "person", { check_key: "response" }), ev(14, "person", { check_key: "response" }),
    ev(15, "screenshot", { check_key: "speed", captured_at: "2026-10-22T19:16:00Z", storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654320.jpg" }),
    ev(16, "screenshot", { check_key: "speed", captured_at: "2026-10-23T19:16:00Z", storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654321.jpg" }),
    ev(17, "screenshot", { check_key: "reviews", captured_at: "2026-10-24T19:16:00Z", storage_path: "7/41/0f8e7d6c-5b4a-4321-8fed-cba987654322.png" }),
  ]);
  fake.ok("business_audit_tests.select", [...TEST_ROWS].sort((a, b) => a.placed_at.localeCompare(b.placed_at)));
}

test("getAudit keeps Found and still-to-check rows out of the parts, so today's page shows gaps and information only", async () => {
  detailRows();
  const audit = (await getAudit(supabase(), 7, 41))!;
  expect(audit.parts.flatMap((p) => p.findings.map((f) => [f.key, f.kind]))).toEqual([["seo_score", "info"], ["no_online_booking", "lack"]]);
  expect(audit.found.map((p) => [p.key, p.findings.map((f) => f.id)])).toEqual([["response", [8]], ["industry", [7]]]);
  expect(audit.unsure.map((p) => [p.label, p.findings.map((f) => f.id)])).toEqual([["Online booking and after-hours", [6]]]);
  expect(audit.dismissed.map((f) => f.id)).toEqual([10]);
  expect(audit.found[1]!.findings[0]).toMatchObject({ kind: "ok", origin: "automatic", metBy: "booking" });
  expect(audit.found[0]!.findings[0]).toMatchObject({ origin: "person", metBy: null });
});

test("getAudit gives the walk-through's inputs: the speed check's newest picture, reader 2, the builder and the request pages", async () => {
  detailRows();
  const audit = (await getAudit(supabase(), 7, 41))!;
  expect(audit.picture).toEqual({ evidenceId: 16, capturedAt: "2026-10-23T19:16:00Z" });
  expect(audit.walkReady).toBe(true);
  expect(audit.builder).toEqual({ key: "ghl", label: "HighLevel", url: null });
  expect(audit.requestPages).toEqual(["https://lumen.example/contact"]);
  fake.reset();
  fake.ok("business_audits.select", { ...WALK_AUDIT, reader: 1 });
  fake.ok("business_audit_checks.select", [{ check_key: "booking", status: "done", reason_code: null, result: { builder: { key: 3 } } }]);
  const old = (await getAudit(supabase(), 7, 41))!;
  expect([old.picture, old.walkReady, old.builder, old.requestPages, old.found, old.unsure]).toEqual([null, false, null, [], [], []]);
});

test("getAudit and listAudits fill the same AuditItemInput from the same rows (one count for the work view and the list)", async () => {
  detailRows();
  const detail = (await getAudit(supabase(), 7, 41))!;
  fake.reset();
  // the list embeds the same rows; the check rows' result arrives as its two read fields, the findings and tests in any order
  fake.ok("business_audits.select", [{
    ...WALK_AUDIT,
    business_audit_checks: CHECK_ROWS.map(({ result, ...c }) => ({ ...c, texting: (result as { texting?: unknown }).texting ?? null, profiles: (result as { profiles?: unknown }).profiles ?? null })),
    business_audit_findings: [...FINDING_ROWS].reverse().map(({ id, key, kind, status, origin, met_by }) => ({ id, key, kind, status, origin, met_by })),
    business_audit_tests: TEST_ROWS.map(({ placed_at, channel, outside_hours, outcome, reply_at, checked_until }) => ({ placed_at, channel, outside_hours, outcome, reply_at, checked_until })),
  }]);
  const [row] = await listAudits(supabase(), 7);
  expect(row!.items).toEqual(detail.items);
  expect(detail.items).toEqual({
    packKey: "med-spa",
    place: "not_on_google", // no listing chosen and the profile check done: the person's Not on Google
    texting: true,
    profiles: 2,
    checks: expect.arrayContaining([{ key: "booking", status: "done", reasonCode: null }, { key: "reviews", status: "skipped", reasonCode: "NO_PLACE" },
      { key: "answers", status: "queued", reasonCode: null }]),
    findings: [
      { key: "no_online_booking", kind: "lack", status: "open", origin: "automatic", metBy: null },
      { key: "no_web_form", kind: "unsure", status: "open", origin: "automatic", metBy: null },
      { key: "no_consult_booking", kind: "ok", status: "open", origin: "automatic", metBy: "booking" },
      { key: "call_not_answered", kind: "ok", status: "open", origin: "person", metBy: null },
      { key: "seo_score", kind: "info", status: "open", origin: "automatic", metBy: null },
      { key: "no_chat_or_text", kind: "ok", status: "dismissed", origin: "automatic", metBy: null },
    ],
    tests: [
      { channel: "call", outsideHours: true, outcome: "voicemail", replyAt: "2026-10-23T14:00:00Z", checkedUntil: "2026-10-24T20:00:00Z" },
      { channel: "text", outsideHours: false, outcome: "waiting", replyAt: null, checkedUntil: null },
    ],
  });
  expect(detail.items.checks).toHaveLength(14);
  expect(row).toMatchObject({ city: "Austin, TX", walkReady: true, walk: null });
});

// fix round 1, m7: two tests logged with the same placed_at come out in id order from both readers, whatever order the rows arrive in
test("tests placed at the same moment are ordered by id in both readers", async () => {
  const tied = [
    { id: 4, channel: "call", to_number: null, placed_at: "2026-10-23T15:00:00Z", outside_hours: true, outcome: "voicemail", answer_seconds: null, reply_at: null, checked_until: null, evidence_id: 13 },
    { id: 3, channel: "text", to_number: null, placed_at: "2026-10-23T15:00:00Z", outside_hours: false, outcome: "waiting", answer_seconds: null, reply_at: null, checked_until: null, evidence_id: 14 },
  ];
  detailRows();
  fake.ok("business_audit_tests.select", tied);
  const detail = (await getAudit(supabase(), 7, 41))!;
  expect(detail.items.tests.map((t) => t.channel)).toEqual(["text", "call"]);
  fake.reset();
  fake.ok("business_audits.select", [{ ...WALK_AUDIT, business_audit_checks: [], business_audit_findings: [],
    business_audit_tests: [...tied].reverse().map(({ id, placed_at, channel, outside_hours, outcome, reply_at, checked_until }) => ({ id, placed_at, channel, outside_hours, outcome, reply_at, checked_until })) }]);
  expect((await listAudits(supabase(), 7))[0]!.items.tests).toEqual(detail.items.tests);
});

test("a chosen listing reads as chosen; with none and the profile check skipped there is no place answer", async () => {
  fake.ok("business_audits.select", [{ ...WALK_AUDIT, place_id: "ChIJ_x", business_audit_checks: [], business_audit_findings: [], business_audit_tests: [] },
    { ...WALK_AUDIT, id: 42, business_audit_checks: [{ check_key: "profile", status: "skipped", reason_code: "NO_PLACE", texting: null, profiles: null }], business_audit_findings: [], business_audit_tests: [] }]);
  expect((await listAudits(supabase(), 7)).map((r) => r.items.place)).toEqual(["chosen", null]);
});

test("a frozen walk-through row carries its frozen walk part for the list", async () => {
  fake.ok("business_audits.select", [{ ...WALK_AUDIT, status: "done", walk: { stops: [] }, business_audit_checks: [], business_audit_findings: [], business_audit_tests: [] }]);
  expect((await listAudits(supabase(), 7))[0]!.walk).toEqual({ stops: [] });
});
