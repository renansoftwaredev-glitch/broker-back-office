import "server-only";
import { cache } from "react";
import type { Supabase } from "@/lib/actions/common";
import { one, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import type { BasisKind, BudgetCategory, FundingSource } from "./budget/lines";
import { inputCurrent } from "./contract/currency";
import { parseWriterInput, type WriterInputV1 } from "./contract/packet-v1";
import { SectionBodySchema } from "./draft/body";
import type { Flag } from "./draft/check";
import type { DataOrigin, ExportBudgetLine, ExportRows, ExportSection, ExportVersion, Manifest } from "./export/manifest";
import type { Limit } from "./plan/skeleton";
import { documentsOf } from "./review/compliance";

// Grant writer Phase 4 Task 7: the server reads of the Writing pages, all through row-level security: an application the caller does not
// reach (owners and admins every workspace of the client's, staff the ones assigned to them) reads as none, so its page is the house 404.

const SECTION_COLUMNS =
  "id, position, title, required, source_ref_keys, criterion_ref_keys, limit_kind, limit_value, limit_ref_key, word_budget, plan_notes, notes_requested_at, notes_error, current_version_id, updated_at, write_requested_at, write_error, write_error_reason";
// Task 13: a version as the editor and the Writing page's status read it (its body and flags apart: loadVersionTexts)
const VERSION_COLUMNS = "id, section_id, version_no, parent_version_id, input_id, action, author_kind, created_by, created_at, word_count, char_count, dropped, over_limit, ai_derived";

// The application in the client the page names, its grant, its proposal (once writing started), the research it is written from (the
// proposal's input, else the application's current one), the plan's sections in order and (Task 13) each section's current version.
export async function loadWriting(supabase: Supabase, clientId: number, applicationId: number) {
  const app = row(
    await supabase.from("grant_applications").select("id, workspace_id, stage, grant_opportunities(title, funder_name)").eq("id", applicationId).eq("client_id", clientId).maybeSingle(),
    "load the grant application",
  );
  if (!app) return null;
  const proposal = row(
    await supabase.from("grant_proposals").select("id, input_id, plan_confirmed_at, plan_confirmed_by, plan_unplaced, plan_hand_checks")
      .eq("application_id", app.id).eq("workspace_id", app.workspace_id).maybeSingle(),
    "load the proposal",
  );
  const inputs = supabase.from("grant_writer_inputs").select("id, taken_at, data_origin, ai_rule, ai_scope, superseded_at").eq("workspace_id", app.workspace_id);
  const input = row(await (proposal ? inputs.eq("id", proposal.input_id) : inputs.eq("application_id", app.id).is("superseded_at", null)).maybeSingle(), "load the research");
  const sections = proposal === null ? [] : rows(
    await supabase.from("grant_proposal_sections").select(SECTION_COLUMNS).eq("proposal_id", proposal.id).eq("workspace_id", app.workspace_id).order("position").order("id"),
    "load the plan",
  );
  const current = await loadVersionTexts(supabase, app.workspace_id, sections.flatMap((s) => s.current_version_id ?? []));
  return { app, opportunity: one(app.grant_opportunities), proposal, input, sections, current };
}

// Task 13: the versions of `ids` with their bodies and flags, by id.
export async function loadVersionTexts(supabase: Supabase, workspaceId: number, ids: number[]) {
  const found = ids.length === 0 ? [] : rows(
    await supabase.from("grant_section_versions").select(`${VERSION_COLUMNS}, body, flags`).in("id", ids).eq("workspace_id", workspaceId),
    "load the sections' text",
  );
  return new Map(found.map((v) => [v.id, v]));
}

// Task 13: the funder's AI rule for an application as it is now, and what it allows (grant_ai_drafting_scope, the function the SQL gate
// asks): the Writing and section pages read the same answer (fix round 1, M2). No rule recorded is not_stated.
export async function loadAiScope(supabase: Supabase, applicationId: number): Promise<{ scope: string; rule: string }> {
  const [found] = rows(await supabase.rpc("grant_ai_drafting_scope", { p_application_id: applicationId }), "read the funder's AI rule");
  return found ?? { scope: "strategy_outline_review_only", rule: "not_stated" };
}

// Task 13: every version of a section, newest first, without bodies (the history).
export async function loadVersionsOf(supabase: Supabase, workspaceId: number, sectionId: number) {
  return rows(
    await supabase.from("grant_section_versions").select(VERSION_COLUMNS).eq("section_id", sectionId).eq("workspace_id", workspaceId).order("version_no", { ascending: false }),
    "load the section's history",
  );
}

// Task 15: the proposal's current budget with its lines in order and their links, or null before one is started. updated_at stays the
// database's text (a line saved whole names it back exactly).
const BUDGET_COLUMNS = "id, version_no, input_id, periods, status, confirmed_by, confirmed_at, unlinked_notes, proposal_requested_at, proposal_error";
const LINE_COLUMNS =
  "id, position, period, category, description, quantity_unit, quantity_hundredths, unit_cost_cents, amount_cents, funding_source, basis_kind, basis_ref_key, indirect_base_categories, indirect_rate_bp, justification, author_kind, updated_at";
export async function loadBudget(supabase: Supabase, workspaceId: number, proposalId: number) {
  const budget = row(
    await supabase.from("grant_budgets").select(BUDGET_COLUMNS).eq("proposal_id", proposalId).eq("workspace_id", workspaceId).eq("current", true).maybeSingle(),
    "load the budget",
  );
  if (!budget) return null;
  const lines = rows(
    await supabase.from("grant_budget_lines").select(LINE_COLUMNS).eq("budget_id", budget.id).eq("workspace_id", workspaceId).order("position").order("id"),
    "load the budget's lines",
  );
  const links = lines.length === 0 ? [] : rows(
    await supabase.from("grant_budget_links").select("line_id, section_id, sentence_id").in("line_id", lines.map((l) => l.id)).eq("workspace_id", workspaceId),
    "load the budget's links",
  );
  return { budget, lines, links };
}

// Task 18: the proposal's review rounds, newest first, and for the newest finished round (`shown`, null before one) its results and
// findings in order. A running or failed round has nothing to show of its own.
const ROUND_COLUMNS = "id, round_no, status, error, scope, input_id, version_ids, points, points_possible, not_judged_points, open_critical_major, done_at, created_at";
const FINDING_COLUMNS =
  "id, severity, kind, section_id, sentence_ids, evidence_ref_keys, text, advice, suggested_text, origin, status, fixed_version_id, status_note, status_by, status_at";
export async function loadReviews(supabase: Supabase, workspaceId: number, proposalId: number) {
  const rounds = rows(
    await supabase.from("grant_reviews").select(ROUND_COLUMNS).eq("proposal_id", proposalId).eq("workspace_id", workspaceId).order("round_no", { ascending: false }),
    "load the review rounds",
  );
  const shown = rounds.find((r) => r.status === "done") ?? null;
  if (!shown) return { rounds, shown, results: [], findings: [] };
  const [results, findings] = await Promise.all([
    supabase.from("grant_review_criteria").select("id, criterion_ref_key, section_id, weight_points, level, points, reason").eq("review_id", shown.id).eq("workspace_id", workspaceId).order("id"),
    supabase.from("grant_review_findings").select(FINDING_COLUMNS).eq("review_id", shown.id).eq("workspace_id", workspaceId).order("id"),
  ]);
  return { rounds, shown, results: rows(results, "load the review's results"), findings: rows(findings, "load the review's findings") };
}

// Task 18 fix round 1 (M4): the Writing page's Review row: the newest round only, and for a finished one the severities of its open
// findings (nothing else is read).
export async function loadReviewStatus(supabase: Supabase, workspaceId: number, proposalId: number) {
  const round = row(
    await supabase.from("grant_reviews").select("id, round_no, status").eq("proposal_id", proposalId).eq("workspace_id", workspaceId)
      .order("round_no", { ascending: false }).limit(1).maybeSingle(),
    "load the latest review round",
  );
  const open = round?.status !== "done" ? [] : rows(
    await supabase.from("grant_review_findings").select("severity").eq("review_id", round.id).eq("workspace_id", workspaceId).eq("status", "open"),
    "load the review's open findings",
  );
  return round && { roundNo: round.round_no, status: round.status, open: open.map((f) => f.severity) };
}

// The page and its metadata of one render share the read.
export const getWriting = cache(async (clientId: number, applicationId: number) => loadWriting(await createServerSupabase(), clientId, applicationId));

// The input's packet, parsed before any use; null when it does not parse (GR100).
export async function loadPacket(supabase: Supabase, inputId: number): Promise<WriterInputV1 | null> {
  const found = row(await supabase.from("grant_writer_inputs").select("packet").eq("id", inputId).single(), "load the research");
  const parsed = parseWriterInput(found?.packet);
  return parsed.ok ? parsed.input : null;
}

// Task 22 (spec §15.6): the rows an export's manifest names (export/manifest.ts), as plain data: the proposal's research state and its plan
// as they are now, the manifest's input, versions and budget as stored, the proposal's current budget (currentBudgetId), its plan's "Check
// by hand" items and the workspace's documents. Null when the proposal is not visible, or its research or a named version's stored text no
// longer reads (an export of it cannot be made or rebuilt). Sign-offs: none until Task 23 records them.
const HAND_CHECK_WHY: Readonly<Record<string, string>> = {
  unknown_unit: "Its unit is not words, characters or pages, so the plan does not count it.",
  no_matching_section: "It names no section of the plan.",
  second_limit: "Its section has another limit already.",
};
export async function loadExportRows(supabase: Supabase, m: Manifest, timeZone: string): Promise<ExportRows | null> {
  const proposal = row(
    await supabase.from("grant_proposals").select("id, workspace_id, input_id, data_origin, plan_hand_checks").eq("id", m.proposalId).maybeSingle(),
    "load the proposal",
  );
  if (!proposal) return null;
  const w = proposal.workspace_id;
  const [inputs, sections, versions, budgets, documents] = await Promise.all([
    supabase.from("grant_writer_inputs").select("id, packet, origin, superseded_at").in("id", [...new Set([m.inputId, proposal.input_id])]).eq("workspace_id", w),
    supabase.from("grant_proposal_sections").select("id, title, required, limit_kind, limit_value, limit_ref_key, current_version_id")
      .eq("proposal_id", proposal.id).eq("workspace_id", w).order("position").order("id"),
    m.versionIds.length === 0 ? Promise.resolve({ data: [], error: null })
      : supabase.from("grant_section_versions").select("id, section_id, input_id, action, body, body_hash, flags").in("id", m.versionIds).eq("workspace_id", w),
    supabase.from("grant_budgets").select("id, current").eq("proposal_id", proposal.id).eq("workspace_id", w),
    supabase.from("grant_documents").select("kind, text_status, valid_until, vault_documents(status)").eq("workspace_id", w),
  ]);
  const input = parseWriterInput(rows(inputs, "load the research").find((i) => i.id === m.inputId)?.packet);
  const own = rows(inputs, "load the research").find((i) => i.id === proposal.input_id);
  if (!input.ok || !own) return null;
  const stored: ExportVersion[] = [];
  for (const v of rows(versions, "load the sections' text")) {
    const body = SectionBodySchema.safeParse(v.body);
    if (!body.success) return null;
    stored.push({ id: v.id, sectionId: v.section_id, inputId: v.input_id, action: v.action, body: body.data, bodyHash: v.body_hash, flags: v.flags as Flag[] });
  }
  const allBudgets = rows(budgets, "load the budgets");
  const lines = m.budgetId === null || !allBudgets.some((b) => b.id === m.budgetId) ? null : rows(
    await supabase.from("grant_budget_lines").select(LINE_COLUMNS).eq("budget_id", m.budgetId).eq("workspace_id", w).order("position").order("id"),
    "load the budget's lines",
  );
  const items = new Map(input.input.packet.requirements.submission.map((r) => [`item:${r.id}`, r.text]));
  const handChecks = (Array.isArray(proposal.plan_hand_checks) ? proposal.plan_hand_checks : []) as { refKey: string; reason: string }[];
  return {
    proposalId: proposal.id,
    dataOrigin: proposal.data_origin as DataOrigin,
    inputId: proposal.input_id,
    input: input.input,
    inputCurrent: await inputCurrent(supabase, own),
    sections: rows(sections, "load the plan").map((s): ExportSection => ({
      id: s.id, title: s.title, required: s.required, currentVersionId: s.current_version_id,
      limit: s.limit_kind && s.limit_value && s.limit_ref_key ? { kind: s.limit_kind as Limit["kind"], value: s.limit_value, refKey: s.limit_ref_key } : null,
    })),
    versions: stored,
    budget: lines === null ? null : {
      id: m.budgetId!,
      lines: lines.map((l): ExportBudgetLine => ({
        id: l.id, position: l.position, period: l.period, category: l.category as BudgetCategory, description: l.description, quantityUnit: l.quantity_unit,
        quantityHundredths: l.quantity_hundredths, unitCostCents: l.unit_cost_cents, amountCents: l.amount_cents, fundingSource: l.funding_source as FundingSource,
        basisKind: l.basis_kind as BasisKind, basisRefKey: l.basis_ref_key, indirectBaseCategories: l.indirect_base_categories as BudgetCategory[] | null,
        indirectRateBp: l.indirect_rate_bp, justification: l.justification,
      })),
    },
    currentBudgetId: allBudgets.find((b) => b.current)?.id ?? null,
    signoffs: [],
    handChecks: handChecks.map((h) => ({
      key: `plan:${h.refKey}`,
      words: `Check by hand this rule of the funder's, which the plan does not apply: "${items.get(h.refKey) ?? h.refKey}". ${HAND_CHECK_WHY[h.reason] ?? ""}`.trim(),
    })),
    documents: documentsOf(rows(documents, "load the documents").map((d) => ({ ...d, vault_documents: one(d.vault_documents) }))),
    today: localDate(new Date(m.createdAt), timeZone),
  };
}
