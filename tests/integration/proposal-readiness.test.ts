import { afterAll, beforeAll, expect, test, vi } from "vitest";

// Task AR-5 (ai-readiness-spec.md revision 2.1 §10.3, §19 "Integration"): a member finishes the owner interview and freezes the report
// (AR-4a's actions), with the hours switch off and on; "Use audit findings" on the deal of the audited business reads the frozen report with
// the member's own session and fills the blank staff hours and wage with the owner's own figures; the proposal leaves Time given back out,
// with the warning of its case.
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { finishInterview } from "@/lib/actions/business-audit-interview";
import { freezeAuditReport } from "@/lib/actions/business-audits";
import { applyAuditToDraft, loadAuditForProposal } from "@/lib/business-audit/for-proposal";
import type { InterviewAnswers } from "@/lib/business-audit/readiness-registry";
import { buildProposal, TIME_HOURS_HIDDEN, TIME_WITH_ROLE_PRICES } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import { prefillDraft } from "@/lib/proposals/draft";
import { MODULES } from "@/lib/proposals/modules";
import { roiPack } from "../fixtures/proposal";
import { Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;
let member: Member;
let clientId = 0;

// 30 office hours a week (130 a month) at $22 an hour
const ANSWERS: InterviewAnswers = {
  office_hours_week: 30, wage: 22, tasks: ["answering", "quotes"], hours_answering: 10, hours_quotes: 3, first_task: "quotes",
  business_line: "business_number", customer_records: "software", list_export: "yes", price_list: "yes", handover_person: "yes", kickoff: "yes", goal: "money",
};

// a reviewed audit of a company with a finished interview, frozen with the switch as given, and a deal of that company
async function frozenDeal(name: string, showReadinessFigures: boolean): Promise<{ audit: number; deal: number }> {
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name, domain: `${name}.example` }).select("id").single(), "make a company").id;
  const audit = ok(await admin.from("business_audits").insert({ client_id: clientId, company_id: company, url: `https://${name}.example/`, status: "review" }).select("id").single(), "make an audit").id;
  const form = { clientId, auditId: audit, businessType: "job_estimate" as const, how: "phone" as const, ownerAgreed: true, notHealth: true, answers: ANSWERS };
  expect(await finishInterview(form)).toMatchObject({ ok: true });
  expect(await freezeAuditReport({ clientId, auditId: audit, showReadinessFigures })).toEqual({ ok: true, data: true });
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, company_id: company, name: `${name} deal` }).select("id").single(), "make a deal").id;
  return { audit, deal };
}
let pipeline = 0;
let stage = 0;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  // the interview runs in Trifecta's own account or a demo agency's (BA012); audits run in the agency's own ai-agency account (BA001)
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1, timezone: "America/Chicago" }).select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
  pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline").id;
  stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "discovery_held", name: "Discovery held" }).select("id").single(), "make a stage").id;
  member = await fx.owner();
  session.client = member.client;
});
afterAll(async () => {
  await fx?.cleanup();
});

test.each([
  ["off", false, TIME_HOURS_HIDDEN],
  ["on", true, TIME_WITH_ROLE_PRICES],
])("Use audit findings prefills staff_hours and the wage from the frozen report (switch %s); the proposal leaves Time given back out", async (word, shown, warning) => {
  const { audit, deal } = await frozenDeal(`prefill-${word}`, shown);
  const feed = await loadAuditForProposal(member.client, clientId, deal, CATALOG);
  expect(feed).toMatchObject({ id: audit, readiness: { shown, staff_hours_month: 130, wage_cents: 2200 } });
  const hvac = roiPack("hvac");
  const start = prefillDraft({ business: "Prefill Shop", person: "Ann", custom: { industry: hvac.name } }, [hvac]);
  const { draft } = applyAuditToDraft(start, feed!, CATALOG);
  expect([draft.staff_hours, draft.figures.cost_per_hour]).toEqual(["130", { value: "22.00", basis: "business" }]);
  // typed figures stay
  const typed = applyAuditToDraft({ ...start, staff_hours: "90", figures: { ...start.figures, cost_per_hour: { value: "31.25", basis: "business" } } }, feed!, CATALOG).draft;
  expect([typed.staff_hours, typed.figures.cost_per_hour!.value]).toEqual(["90", "31.25"]);
  const built = buildProposal({
    number: 1, draft: { ...draft, show_estimates: { staff_hours_saved: true } }, pack: hvac, offer: null, agencyName: "Trifecta", catalog: CATALOG, modules: MODULES, today: "2026-11-05", audit: feed,
  });
  expect([built.content!.time, built.content!.headline.hours]).toEqual([null, null]);
  expect(built.warnings).toContain(warning);
});
