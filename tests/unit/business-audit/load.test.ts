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
  expect(await listAudits(supabase(), 7)).toEqual([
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
