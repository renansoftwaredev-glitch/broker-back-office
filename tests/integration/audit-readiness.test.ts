import { afterAll, beforeAll, expect, test, vi } from "vitest";

// Task AR-4a (ai-readiness-spec.md revision 2.1, §5, §10.1, §14.5, §19 "Integration"; carry C358; AR-1's rule: interviews are saved through
// the save definer by a signed-in member, never by direct inserts): a member saves a draft and finishes it with AR-2's actions, then freezes
// the report with the switch off (no hours or money on page 2) and on (the 90-day total leaves out a blocked task and an after-90-days
// task); a draft interview freezes with the warning and no page 2; an edit after the freeze read the interview is refused; no answer reaches
// a finding, the finding contract (business_audit_findings_for_company and its v2) or a log line.
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { finishInterview, saveInterviewDraft } from "@/lib/actions/business-audit-interview";
import { freezeAuditReport } from "@/lib/actions/business-audits";
import { dayIn } from "@/lib/format";
import { getAudit } from "@/lib/business-audit/load";
import type { ReadinessPart } from "@/lib/business-audit/readiness";
import { type InterviewAnswers, PARTS, type PartKey } from "@/lib/business-audit/readiness-registry";
import { type AuditReport, buildAuditReport } from "@/lib/business-audit/report";
import { reportInput } from "@/lib/business-audit/review";
import { findingsV2 } from "@/lib/business-audit/server";
import type { Labelled } from "@/lib/proposals/figures";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;
let member: Member;
let clientId = 0;
const logged: string[] = [];

// 30 office hours; answering (Days 61-90 until the receptionist ships, or the first 30 days once it does) and quotes (the first 30 days)
// are dated; new leads goes after 90 days in the test that lengthens its part; bookkeeping waits on K3 (no accounting software).
const ANSWERS: InterviewAnswers = {
  office_hours_week: 30, wage: 22,
  tasks: ["answering", "quotes", "new_leads", "bookkeeping"],
  hours_answering: 10, hours_quotes: 3, hours_new_leads: 4, hours_bookkeeping: 2, first_task: "quotes",
  business_line: "business_number", customer_records: "software", accounting: "nowhere_yet", list_export: "yes", price_list: "yes",
  handover_person: "yes", approver: "owner", accountant: "yes", kickoff: "yes", goal: "money",
};
// what no finding, contract row or log line may hold: the answers' keys and the owner's own choices
const ANSWER_WORDS = [...Object.keys(ANSWERS).filter((k) => k.includes("_")), "nowhere_yet", "business_number"];

async function audit(name: string): Promise<{ id: number; company: number }> {
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name, domain: `${name}.example` }).select("id").single(), "make a company").id;
  const id = ok(await admin.from("business_audits").insert({ client_id: clientId, company_id: company, url: `https://${name}.example/`, status: "review" }).select("id").single(), "make an audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({ client_id: clientId, audit_id: id, check_key: "basics", kind: "pages_read", url: `https://${name}.example/`, captured_at: "2026-11-02T15:00:00Z" }).select("id").single(), "its evidence").id;
  ok(await admin.from("business_audit_findings").insert({
    client_id: clientId, audit_id: id, company_id: company, check_key: "basics", key: "no_privacy_policy", kind: "lack", severity: 2,
    sentence: "Your site has no privacy policy page (read Nov 2, 2026).", evidence_ids: [evidence], measured_at: "2026-11-02T15:00:00Z",
  }).select("id"), "its gap");
  return { id, company };
}
const form = (auditId: number, answers: InterviewAnswers = ANSWERS) =>
  ({ clientId, auditId, businessType: "job_estimate" as const, how: "phone" as const, ownerAgreed: true, notHealth: true, answers });
const frozen = async (auditId: number): Promise<AuditReport> =>
  ok(await admin.from("business_audits").select("report").eq("id", auditId).single(), "read the report").report as unknown as AuditReport;
const lines = (p: ReadinessPart) => [...p.windows.flatMap((w) => w.lines), ...p.groundwork.lines];
const labelled = (v: unknown, key = ""): [string, Labelled][] =>
  Array.isArray(v) ? v.flatMap((x) => labelled(x, key))
  : v !== null && typeof v === "object" ? ("kind" in v && "value" in v ? [[key, v as Labelled]] : Object.entries(v).flatMap(([k, x]) => labelled(x, k)))
  : [];

beforeAll(async () => {
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")));
  }
  fx = await Fixture.create(admin);
  // the interview runs in Trifecta's own account or a demo agency's (BA012); audits run in the agency's own ai-agency account (BA001)
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1, timezone: "America/Chicago" }).select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
  member = await fx.owner();
  session.client = member.client;
});
afterAll(async () => {
  await fx?.cleanup();
  vi.restoreAllMocks();
});

test("a draft interview freezes with the review warning and no page 2", async () => {
  const { id } = await audit("draft-shop");
  expect(await saveInterviewDraft(form(id, { office_hours_week: 30, tasks: ["quotes"] }))).toMatchObject({ ok: true });
  const preview = buildAuditReport(await reportInput(member.client, clientId, (await getAudit(member.client, clientId, id))!, { show: {}, evidencePage: false }));
  expect(preview.warnings).toContain("The owner interview is not finished, so the report goes without its second page.");
  expect(preview.blockers).toEqual([]);
  expect(await freezeAuditReport({ clientId, auditId: id })).toEqual({ ok: true, data: true });
  const report = await frozen(id);
  expect(report.readiness).toBeNull();
  expect(report.lacks.map((l) => l.key)).toEqual(["no_privacy_policy"]);
});

test("save a draft, finish, freeze with the switch off: page 2 has no hours or money, only the owner's own figures", async () => {
  const { id } = await audit("off-shop");
  expect(await saveInterviewDraft(form(id, { office_hours_week: 30 }))).toMatchObject({ ok: true });
  expect(await finishInterview(form(id))).toMatchObject({ ok: true });
  const saved = ok(await admin.from("business_audit_interviews").select("status, finished_at").eq("audit_id", id).single(), "read the interview");
  expect(saved.status).toBe("done");
  expect(await freezeAuditReport({ clientId, auditId: id })).toEqual({ ok: true, data: true });
  const p = (await frozen(id)).readiness!;
  expect([p.shown, p.hours, p.money, p.formula]).toEqual([false, null, null, null]);
  expect(lines(p).every((l) => l.hours === null)).toBe(true);
  expect(labelled(p).sort(([a], [b]) => a.localeCompare(b))).toEqual([ // jsonb keeps its own key order
    ["staff_hours_month", { value: 130, unit: "hours", kind: "business" }],
    ["wage_cents", { value: 2200, unit: "money", kind: "business" }],
  ]);
  expect(p.told_on).toBe(dayIn(saved.finished_at!, "America/Chicago"));
  expect(p.groundwork.lines.map((l) => l.task)).toEqual(["bookkeeping"]);
});

// No task reaches After 90 days with today's parts (AR-3b decision 8), so this test lengthens the new-lead forms part (B6) to 12 weeks for
// its own freeze and puts it back: new leads then builds in 14 weeks.
test("with the switch on, the 90-day total leaves out a blocked task and an after-90-days task", async () => {
  const { id } = await audit("on-shop");
  expect(await finishInterview(form(id))).toMatchObject({ ok: true });
  const parts = PARTS as Record<PartKey, (typeof PARTS)[PartKey]>;
  const before = parts.B6;
  parts.B6 = { ...before, weeks: [12, 12] };
  try {
    expect(await freezeAuditReport({ clientId, auditId: id, showReadinessFigures: true })).toEqual({ ok: true, data: true });
  } finally {
    parts.B6 = before;
  }
  const p = (await frozen(id)).readiness!;
  expect(p.shown).toBe(true);
  // answering 10 + quotes 3 = 13 hours a week, dated; new leads (4, after 90 days) and bookkeeping (2, behind K3) are left out
  expect(p.hours).toMatchObject({
    low: { value: 2.82, kind: "assumption", formula: "13 h a week × 52 ÷ 12 × 5%" }, high: { value: 7.32, kind: "assumption", formula: "13 h a week × 52 ÷ 12 × 13%" },
  });
  expect(p.money).toMatchObject({ low: { value: 6197, kind: "assumption" }, high: { value: 16111, kind: "assumption" } }); // 13 × $22 × 52 ÷ 12 × 5% and 13%
  expect(p.dated.count).toBe(2);
  expect(p.windows.find((w) => w.key === "after_90")!.lines.map((l) => [l.task, l.hours])).toEqual([["new_leads", null]]);
  expect(p.groundwork.lines.map((l) => [l.task, l.hours])).toEqual([["bookkeeping", null]]);
});

test("C358: an edit after the freeze read the interview is refused (BA013), and nothing is frozen", async () => {
  const { id } = await audit("race-shop");
  expect(await finishInterview(form(id))).toMatchObject({ ok: true });
  const read = ok(await admin.from("business_audit_interviews").select("updated_at").eq("audit_id", id).single(), "the freeze's read").updated_at;
  expect(await saveInterviewDraft(form(id))).toMatchObject({ ok: true }); // the edit, in its own transaction
  const db = scopedDb(admin, clientId);
  const args = { p_audit_id: id, p_report: { v: 1 }, p_user_id: member.id };
  expect((await db.rpc("business_audit_review", { ...args, p_interview_updated_at: read })).error?.code).toBe("BA013");
  expect(ok(await admin.from("business_audits").select("status, report").eq("id", id).single(), "read the audit")).toEqual({ status: "review", report: null });
  const now = ok(await admin.from("business_audit_interviews").select("updated_at").eq("audit_id", id).single(), "read it again").updated_at;
  expect(now).not.toBe(read);
  expect((await db.rpc("business_audit_review", { ...args, p_interview_updated_at: now })).error).toBeNull();
});

test("no answer in any business_audit_findings row, the finding contract or a log line", async () => {
  const { id, company } = await audit("quiet-shop");
  expect(await finishInterview(form(id))).toMatchObject({ ok: true });
  expect(await freezeAuditReport({ clientId, auditId: id, showReadinessFigures: true })).toEqual({ ok: true, data: true });
  const rows = ok(await admin.from("business_audit_findings").select("*").eq("client_id", clientId), "read the findings");
  const contract = ok(await member.client.rpc("business_audit_findings_for_company", { p_client_id: clientId, p_company_id: company }), "the contract");
  const v2 = await findingsV2(scopedDb(admin, clientId), company);
  expect(contract.map((f) => f.key)).toEqual(["no_privacy_policy"]);
  expect(v2.map((f) => f.key)).toEqual(["no_privacy_policy"]);
  for (const [what, text] of [["the findings", JSON.stringify(rows)], ["the contract", JSON.stringify(contract)], ["v2", JSON.stringify(v2)], ["the logs", logged.join("\n")]] as const) {
    for (const word of ANSWER_WORDS) expect(text.includes(word), `${what} hold ${word}`).toBe(false);
  }
  // and the frozen report holds page 2 with the owner's figures, so the check above reads where they would show
  expect((await frozen(id)).readiness!.staff_hours_month).toEqual({ value: 130, unit: "hours", kind: "business" });
});
