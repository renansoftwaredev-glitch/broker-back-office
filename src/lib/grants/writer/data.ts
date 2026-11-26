import "server-only";
import { cache } from "react";
import { dbFailure, type Supabase } from "@/lib/actions/common";
import { one, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { beingWritten } from "@/lib/grants/guide/steps";
import { changedAfterRelease, noteStage } from "@/lib/grants/guide/words";
import { getWriterPacket } from "@/lib/grants/handoff/packet";
import { sha256Hex } from "@/lib/grants/research/split";
import { BUILT } from "@/lib/grants/strategy-state";
import { type PointsState, professionalPoints } from "./approve/points";
import type { BasisKind, BudgetCategory, FundingSource } from "./budget/lines";
import { CURRENCY_SELECT, currencyRow, inputCurrent } from "./contract/currency";
import { parseWriterInput, type WriterInputV1 } from "./contract/packet-v1";
import { SectionBodySchema } from "./draft/body";
import type { Flag } from "./draft/check";
import { exportHandChecks } from "./export/checklist";
import { type DataOrigin, type ExportBudgetLine, type ExportRows, type ExportSection, type ExportSignoff, type ExportVersion, type Manifest, RENDERER_VERSION }
  from "./export/manifest";
import { researchNote, type WriterSnapshot } from "./guide/steps";
import type { Limit } from "./plan/skeleton";
import { type ComplianceState, compliance, documentsOf, unrejectedCritical } from "./review/compliance";
import { sectionStatus } from "./status";

// Grant writer Phase 4 Task 7: the server reads of the Writing pages, all through row-level security: an application the caller does not
// reach (owners and admins every workspace of the client's, staff the ones assigned to them) reads as none, so its page is the house 404.

const SECTION_COLUMNS =
  "id, position, title, required, source_ref_keys, criterion_ref_keys, limit_kind, limit_value, limit_ref_key, word_budget, plan_notes, notes_requested_at, notes_error, current_version_id, updated_at, write_requested_at, write_error, write_error_reason";
// Task 13: a version as the editor and the Writing page's status read it (its body and flags apart: loadVersionTexts)
const VERSION_COLUMNS = "id, section_id, version_no, parent_version_id, input_id, action, author_kind, created_by, created_at, word_count, char_count, dropped, over_limit, ai_derived";

// The application in the client the page names, its grant, its proposal (once writing started), the research it is written from (the
// proposal's input, else the application's current one), the plan's sections in order and (Task 13) each section's current version.
// Task 24: every column of the application, so Phase 5's prep_track is read once it exists (contract §12 R-b), and the data origins.
export async function loadWriting(supabase: Supabase, clientId: number, applicationId: number) {
  const app = row(
    await supabase.from("grant_applications").select("*, grant_opportunities(title, funder_name, data_origin)").eq("id", applicationId).eq("client_id", clientId).maybeSingle(),
    "load the grant application",
  );
  if (!app) return null;
  const proposal = row(
    await supabase.from("grant_proposals").select("id, input_id, data_origin, plan_confirmed_at, plan_confirmed_by, plan_hash, plan_unplaced, plan_hand_checks")
      .eq("application_id", app.id).eq("workspace_id", app.workspace_id).maybeSingle(),
    "load the proposal",
  );
  // Task 26b fix round 1 (M4): of the stored packet, only what inputCurrent reads (CURRENCY_SELECT)
  const inputs = supabase.from("grant_writer_inputs").select(`taken_at, data_origin, ai_rule, ai_scope, ${CURRENCY_SELECT}`).eq("workspace_id", app.workspace_id);
  const read = row(await (proposal ? inputs.eq("id", proposal.input_id) : inputs.eq("application_id", app.id).is("superseded_at", null)).maybeSingle(), "load the research");
  const input = read && currencyRow(read);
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
const ROUND_COLUMNS = "id, round_no, status, error, scope, input_id, version_ids, plan_hash, points, points_possible, not_judged_points, open_critical_major, done_at, created_at";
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

// Task 18 fix round 1 (M4): the Writing page's Review row: the newest round only, and for a finished one the severities and (fix wave round
// 1, I1) origins of its open findings, and its critical code findings an owner or admin rejected, as the release reads them (T17-a).
export async function loadReviewStatus(supabase: Supabase, workspaceId: number, proposalId: number) {
  const round = row(
    await supabase.from("grant_reviews").select("id, round_no, status, versions_hash, plan_hash").eq("proposal_id", proposalId).eq("workspace_id", workspaceId)
      .order("round_no", { ascending: false }).limit(1).maybeSingle(),
    "load the latest review round",
  );
  const findings = round?.status !== "done" ? [] : rows(
    await supabase.from("grant_review_findings").select("severity, origin, status, code_rule, kind, section_id, sentence_ids, evidence_ref_keys, text")
      .eq("review_id", round.id).eq("workspace_id", workspaceId).in("status", ["open", "rejected"]).order("id"),
    "load the review's findings",
  );
  // Task 24: the text the round read (GR109 compares it with the current versions' hash); fix wave FW-e M3: and the plan it read
  return round && { roundNo: round.round_no, status: round.status, versionsHash: round.versions_hash, planHash: round.plan_hash,
    open: findings.filter((f) => f.status === "open"),
    rejected: findings.filter((f) => f.status === "rejected" && f.origin === "code" && f.severity === "critical") };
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
// by hand" items, the workspace's documents, (Task 23) the sign-offs the manifest names and (fix round 1) the funder's AI rule now. Null when the proposal is not visible, or its
// research or a named version's stored text no longer reads (an export of it cannot be made or rebuilt).
const HAND_CHECK_WHY: Readonly<Record<string, string>> = {
  unknown_unit: "Its unit is not words, characters or pages, so the plan does not count it.",
  no_matching_section: "It names no section of the plan.",
  second_limit: "Its section has another limit already.",
  no_typed_value: "The research does not say what kind of rule it is, so the plan does not apply it.",
};
export async function loadExportRows(supabase: Supabase, m: Manifest, timeZone: string): Promise<ExportRows | null> {
  const proposal = row(
    await supabase.from("grant_proposals").select("id, workspace_id, application_id, input_id, data_origin, plan_hand_checks").eq("id", m.proposalId).maybeSingle(),
    "load the proposal",
  );
  if (!proposal) return null;
  const w = proposal.workspace_id;
  const [inputs, sections, versions, budgets, documents, signoffs, scopes, application] = await Promise.all([
    supabase.from("grant_writer_inputs").select("id, application_id, packet, origin, superseded_at").in("id", [...new Set([m.inputId, proposal.input_id])]).eq("workspace_id", w),
    supabase.from("grant_proposal_sections").select("id, title, required, limit_kind, limit_value, limit_ref_key, current_version_id")
      .eq("proposal_id", proposal.id).eq("workspace_id", w).order("position").order("id"),
    m.versionIds.length === 0 ? Promise.resolve({ data: [], error: null })
      : supabase.from("grant_section_versions").select("id, section_id, input_id, action, body, body_hash, flags").in("id", m.versionIds).eq("workspace_id", w),
    supabase.from("grant_budgets").select("id, current").eq("proposal_id", proposal.id).eq("workspace_id", w),
    supabase.from("grant_documents").select("kind, text_status, valid_until, vault_documents(status)").eq("workspace_id", w),
    // Task 23: the sign-offs the manifest names (a client package's: the ones that count when it is made)
    m.signoffIds.length === 0 ? Promise.resolve({ data: [], error: null })
      : supabase.from("grant_writer_signoffs").select("id, kind, person_name, person_role, covers, recorded_at").in("id", m.signoffIds)
        .eq("proposal_id", proposal.id).eq("workspace_id", w).order("id"),
    // Task 23 fix round 1 (T23-c): the funder's AI rule now (the gate's own answer), for the disclosure the client is told to make
    supabase.rpc("grant_ai_drafting_scope", { p_application_id: proposal.application_id }),
    supabase.from("grant_applications").select("stage").eq("id", proposal.application_id).eq("workspace_id", w).maybeSingle(), // m-3: the stage's words
  ]);
  const scope = rows(scopes, "read the funder's AI rule")[0];
  const disclosure = scope?.rule_id == null ? null
    : row(await supabase.from("grant_ai_use_rules").select("disclosure_text").eq("id", scope.rule_id).maybeSingle(), "read the funder's AI rule");
  const input = parseWriterInput(rows(inputs, "load the research").find((i) => i.id === m.inputId)?.packet);
  const own = rows(inputs, "load the research").find((i) => i.id === proposal.input_id);
  const stage = row(application, "load the application")?.stage;
  if (!input.ok || !own || !stage) return null;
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
    stage,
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
    signoffs: rows(signoffs, "load the sign-offs").map((s): ExportSignoff => ({
      id: s.id, kind: s.kind as ExportSignoff["kind"], personName: s.person_name, personRole: s.person_role, covers: s.covers as string[], recordedAt: s.recorded_at,
    })),
    handChecks: handChecks.map((h) => ({
      key: `plan:${h.refKey}`,
      words: `Check by hand this rule of the funder's, which the plan does not apply: "${items.get(h.refKey) ?? h.refKey}". ${HAND_CHECK_WHY[h.reason] ?? ""}`.trim(),
    })),
    documents: documentsOf(rows(documents, "load the documents").map((d) => ({ ...d, vault_documents: one(d.vault_documents) }))),
    today: localDate(new Date(m.createdAt), timeZone),
    aiRule: { rule: scope?.rule ?? "not_stated", disclosureText: disclosure?.disclosure_text ?? null },
  };
}

// Task 17's compliance pass reads (spec §13.4), shared by the review request and the release's own pass (Task 23, ruling T17-a), so both
// work out the same findings: the proposal's sections with their current text, the workspace's documents (none disposed), today in the
// client's time zone, and (fix wave FW-e M5) whether the grant is closed. versionIds: the current version ids the pass read, sorted. A
// failed read ends the action in words (dbFailure).
export async function loadComplianceState(supabase: Supabase, proposal: { id: number; input_id: number; workspace_id: number }, timeZone: string)
  : Promise<{ state: ComplianceState; versionIds: number[] }> {
  const { data: sections, error: sectionsError } = await supabase.from("grant_proposal_sections")
    .select("id, title, required, source_ref_keys, limit_kind, limit_value, limit_ref_key, current_version_id").eq("proposal_id", proposal.id).order("position").order("id");
  if (sectionsError) throw dbFailure(sectionsError, "read the sections");
  const ids = sections.flatMap((s) => s.current_version_id ?? []);
  const { data: versions, error: versionsError } = ids.length === 0 ? { data: [], error: null }
    : await supabase.from("grant_section_versions").select("id, body, input_id").in("id", ids);
  if (versionsError) throw dbFailure(versionsError, "read the sections' text");
  const { data: documents, error: documentsError } = await supabase.from("grant_documents").select("kind, text_status, valid_until, vault_documents(status)")
    .eq("workspace_id", proposal.workspace_id);
  if (documentsError) throw dbFailure(documentsError, "read the documents");
  // fix wave FW-e M5: whether the grant is closed now, as private.grant_application_closed says
  const { data: closed, error: closedError } = await supabase.rpc("grant_writer_grant_closed", { p_proposal_id: proposal.id });
  if (closedError) throw dbFailure(closedError, "read whether the grant is closed");
  // Task 26a (ruling T26a-b): the limits the plan holds as "Check by hand"
  const { data: plan, error: planError } = await supabase.from("grant_proposals").select("plan_hand_checks").eq("id", proposal.id).single();
  if (planError) throw dbFailure(planError, "read the plan");
  const handChecks = (Array.isArray(plan.plan_hand_checks) ? plan.plan_hand_checks : []) as { refKey?: unknown }[];
  return {
    state: {
      today: localDate(new Date(), timeZone),
      inputId: proposal.input_id,
      sections: sections.map((s) => {
        const v = versions.find((x) => x.id === s.current_version_id);
        const body = SectionBodySchema.safeParse(v?.body);
        const limit: Limit | null = s.limit_kind && s.limit_value && s.limit_ref_key ? { kind: s.limit_kind as Limit["kind"], value: s.limit_value, refKey: s.limit_ref_key } : null;
        return { id: s.id, title: s.title, required: s.required, sourceRefKeys: s.source_ref_keys, limit, current: v && body.success ? { body: body.data, inputId: v.input_id } : null };
      }),
      handChecks: handChecks.flatMap((h) => (typeof h.refKey === "string" ? [h.refKey] : [])),
      documents: documentsOf(documents.map((d) => ({ ...d, vault_documents: one(d.vault_documents) }))),
      closed: closed !== false, // a proposal the caller does not reach reads as nothing: closed (fail closed)
    },
    versionIds: [...ids].sort((a, b) => a - b),
  };
}

// Task 23 (spec §16.5): the state professionalPoints reads, for the rows of an export of the current text (so the Release page and the
// release read the points the SQL twin, private.grant_writer_points, counts): the grant's funder chain (grant_funder_of and
// grant_funder_chain, read by any agency member), the funder's AI rule now, the current budget's lines, the newest finished review round's
// findings and every "Check by hand" key.
export async function loadPointsState(supabase: Supabase, applicationId: number, exportRows: ExportRows): Promise<PointsState> {
  const app = row(await supabase.from("grant_applications").select("opportunity_id").eq("id", applicationId).single(), "load the grant application");
  const funderId = app === null ? null : row(await supabase.rpc("grant_funder_of", { p_opportunity_id: app.opportunity_id }), "load the grant's funder");
  const chain = funderId === null ? [] : (row(await supabase.rpc("grant_funder_chain", { p_funder_id: funderId }), "load the grant's funders") ?? []);
  const kinds = chain.length === 0 ? [] : rows(await supabase.from("grant_funders").select("kind").in("id", chain), "load the grant's funders");
  const round = row(
    await supabase.from("grant_reviews").select("id").eq("proposal_id", exportRows.proposalId).eq("status", "done").order("round_no", { ascending: false }).limit(1).maybeSingle(),
    "load the latest review round",
  );
  const judged = round === null ? [] : rows(
    await supabase.from("grant_review_findings").select("id").eq("review_id", round.id).eq("severity", "human_judgement").limit(1),
    "load the review's findings",
  );
  return {
    federal: kinds.length === 0 || kinds.some((f) => f.kind === "federal_agency" || f.kind === "federal_subagency"),
    aiRule: (await loadAiScope(supabase, applicationId)).rule,
    budgetCategories: exportRows.currentBudgetId === null ? null : (exportRows.budget?.lines ?? []).map((l) => l.category),
    humanJudgement: judged.length > 0,
    handChecks: [...new Set([...exportRows.handChecks, ...exportHandChecks(exportRows.input, exportRows.sections)].map((c) => c.key))],
  };
}

// ---------------------------------------------------------------- Task 24: the release as it stands, and the writing guide's snapshot

/** What a sign-off is bound to (private.grant_writer_binding's twin): the current versions' hash, as private.grant_versions_hash makes it
 *  (the sorted ids joined by commas), the current budget with its confirmation and (fix wave FW-e M3) the proposal's confirmed plan hash.
 *  A sign-off counts while all four are the ones it was given on (grant_writer_signoffs_counting). */
export const versionsHashOf = (ids: number[]) => sha256Hex([...ids].sort((a, b) => a - b).join(","));
type Bound = { versions_hash: string; budget_id: number | null; budget_confirmed_at: string | null; plan_hash: string | null };
export const countsNow = (s: Bound, hash: string, budget: { id: number; confirmed_at: string | null } | null, planHash: string | null) =>
  s.versions_hash === hash && s.budget_id === (budget?.id ?? null) && s.budget_confirmed_at === (budget?.confirmed_at ?? null) && s.plan_hash === planHash;
/** The sign-offs a client package names (private.grant_writer_package_current reads these kinds only). */
export const PACKAGE_SIGNOFF_KINDS: readonly string[] = ["professional_reviewed", "professional_waived", "hand_checks_done"];

// The release as it would be made now, for the Release page and the writing guide: the manifest of a client package of the current text,
// budget and counting sign-offs (as releaseToClient builds it) and its rows; the professional points (professionalPoints over
// loadPointsState, so the page shows what SQL counts) and every "Check by hand" item, each with the counting sign-off that covers it; and
// the newest release recorded (null before one). Null when the research or a stored text no longer reads.
const SIGNOFF_COLUMNS = "id, kind, person_name, person_role, covers, note, versions_hash, budget_id, budget_confirmed_at, plan_hash, recorded_at";
export async function loadRelease(supabase: Supabase, applicationId: number,
  proposal: { id: number; input_id: number; data_origin: string; workspace_id: number; plan_hash: string | null }, timeZone: string) {
  const w = proposal.workspace_id;
  const [sections, budget, signoffs] = await Promise.all([
    supabase.from("grant_proposal_sections").select("current_version_id").eq("proposal_id", proposal.id).eq("workspace_id", w),
    supabase.from("grant_budgets").select("id, confirmed_at").eq("proposal_id", proposal.id).eq("workspace_id", w).eq("current", true).maybeSingle(),
    supabase.from("grant_writer_signoffs").select(SIGNOFF_COLUMNS).eq("proposal_id", proposal.id).eq("workspace_id", w).order("id"),
  ]);
  const versionIds = rows(sections, "load the plan").flatMap((s) => s.current_version_id ?? []).sort((a, b) => a - b);
  const hash = versionsHashOf(versionIds);
  const now = row(budget, "load the budget");
  const all = rows(signoffs, "load the sign-offs").map((s) => ({ ...s, covers: s.covers as string[] }));
  const counting = all.filter((s) => PACKAGE_SIGNOFF_KINDS.includes(s.kind) && countsNow(s, hash, now, proposal.plan_hash));
  const m: Manifest = {
    purpose: "client_package", format: "zip", proposalId: proposal.id, inputId: proposal.input_id, versionIds, budgetId: now?.id ?? null,
    signoffIds: counting.map((s) => s.id), dataOrigin: proposal.data_origin as DataOrigin, createdAt: new Date().toISOString(), rendererVersion: RENDERER_VERSION,
  };
  const exportRows = await loadExportRows(supabase, m, timeZone);
  if (!exportRows) return null;
  const covering = (kinds: string[], key: string) => counting.find((s) => kinds.includes(s.kind) && s.covers.includes(key)) ?? null;
  const points = professionalPoints(exportRows.input, await loadPointsState(supabase, applicationId, exportRows));
  const checks = [...new Map([...exportRows.handChecks, ...exportHandChecks(exportRows.input, exportRows.sections)].map((c) => [c.key, c])).values()];
  return {
    m,
    rows: exportRows,
    versionsHash: hash,
    points: points.map((p) => ({ ...p, by: covering(["professional_reviewed", "professional_waived"], p.key) })),
    handChecks: checks.map((c) => ({ ...c, by: covering(["hand_checks_done"], c.key) })),
    released: all.findLast((s) => s.kind === "client_release_approved") ?? null,
  };
}
export type Release = NonNullable<Awaited<ReturnType<typeof loadRelease>>>;

// The writing guide's state of one application (writerGuide), with the reads it is made from so a page reads each once: the funder's AI
// rule now, the budget, the newest review round, the release and (fix wave round 1, I1) the compliance pass's reads (none before the writing
// starts).
type Writing = NonNullable<Awaited<ReturnType<typeof loadWriting>>>;

// Task 27 (found by the live journey), Polish 1 (M4): a live application's research is taken at Start writing (Task 26c), so none is stored
// before it. The research that waits is Phase 3's: ready when getWriterPacket (under the member's session) blocks nothing, else its block and
// step. Phase 3 failing leaves neither (the page shows "Open the application"; the code only is logged).
type Waiting = { ready: true } | { ready: false; blocked?: NonNullable<WriterSnapshot["blocked"]> };
// the guide's steps said in their own words (Phase 5 bridge B6, fix round 1, I1, I2): what eligibility needs, a closed grant, a strategy declined
const OWN_WORDS = new Set<string>(["profile", "documents", "rules", "eligibility", "writing"]);
async function phase3Ready(supabase: Supabase, app: { id: number }): Promise<Waiting> {
  try {
    const p = await getWriterPacket(supabase, app.id);
    if (!("blocked" in p)) return { ready: true };
    return { ready: false, blocked: { block: p.blocked, way: p.step.action, words: OWN_WORDS.has(p.step.key) ? `${p.step.title}. ${p.step.why}` : null, who: p.step.who } };
  } catch (e) {
    console.error("Phase 3's packet failed for a waiting application", (e as { code?: string })?.code ?? "unknown");
    return { ready: false };
  }
}

// Phase 5 bridge B6: research that changed. While the application is written, live, Phase 3 may hold the new research back (B6-c: eligibility, the brief);
// after the release, what B6-d's note says once the newest built strategy brief is out of date.
const isOutside = (app: object) => (app as Record<string, unknown>).prep_track === "outside"; // Phase 5's column, read only when there (R-b)
async function changedResearch(supabase: Supabase, { app, opportunity, proposal, input }: Writing, fresh: boolean): Promise<Pick<WriterSnapshot, "blocked" | "changedAfterRelease">> {
  if (!proposal || !input || fresh) return {};
  const outside = isOutside(app);
  if (beingWritten({ stage: app.stage, outside })) {
    const held = opportunity?.data_origin === "live" ? await phase3Ready(supabase, app) : null;
    return held && !held.ready ? { blocked: held.blocked } : {};
  }
  const stage = noteStage({ stage: app.stage, outside, decision: app.eligibility_decision });
  if (!stage) return {};
  const brief = row(await supabase.from("grant_strategy_briefs").select("status, stale_reason").eq("application_id", app.id).in("status", [...BUILT])
    .order("version", { ascending: false }).limit(1).maybeSingle(), "load the strategy brief");
  return { changedAfterRelease: brief?.status === "stale" ? changedAfterRelease(stage, brief.stale_reason) : null };
}

/** Fix round 1 (I6): whether the research of a page of the writing is current, and what the page says when it is not (researchNote). */
export async function loadResearchNote(supabase: Supabase, found: Writing, base: string) {
  const { app, proposal, input } = found;
  const fresh = input ? await inputCurrent(supabase, input) : false;
  return { fresh, note: researchNote({ base, stage: app.stage, outside: isOutside(app), started: proposal !== null, input: input && { current: fresh },
    ...(await changedResearch(supabase, found, fresh)) }) };
}

export async function loadWriterSnapshot(supabase: Supabase, found: Writing, base: string, timeZone: string) {
  const { app, opportunity, proposal, input, sections, current } = found;
  const waits = !proposal && !input && opportunity?.data_origin === "live" && app.stage === "strategy_approval";
  const [ai, budget, review, release, fresh, pass, ready] = await Promise.all([
    input ? loadAiScope(supabase, app.id) : null,
    proposal ? loadBudget(supabase, app.workspace_id, proposal.id) : null,
    proposal ? loadReviewStatus(supabase, app.workspace_id, proposal.id) : null,
    proposal ? loadRelease(supabase, app.id, { ...proposal, workspace_id: app.workspace_id }, timeZone) : null,
    input ? inputCurrent(supabase, input) : false,
    proposal ? loadComplianceState(supabase, { ...proposal, workspace_id: app.workspace_id }, timeZone) : null,
    waits ? phase3Ready(supabase, app) : null,
  ]);
  const changed = await changedResearch(supabase, found, fresh);
  const inputId = proposal?.input_id ?? 0;
  const aiAllowed = ai?.scope === "full_drafting";
  const open = review?.open ?? [];
  // fix wave round 1 (I1): the critical code findings the release refuses (T17-a): the compliance pass now, less those an owner or admin
  // rejected in the newest round (unreadable research: none, and steps 17 and 18 stay open)
  const codeCritical = review?.status === "done" && release && pass ? unrejectedCritical(compliance(release.rows.input, pass.state), review.rejected) : [];
  const snapshot: WriterSnapshot = {
    base,
    stage: app.stage,
    outside: isOutside(app),
    testData: [input?.data_origin, proposal?.data_origin, opportunity?.data_origin].some((o) => o !== undefined && o !== "live"),
    input: input ? { current: fresh } : ready?.ready ? { current: true } : null,
    blocked: ready && !ready.ready ? ready.blocked : changed.blocked,
    started: proposal !== null,
    scope: ai?.scope ?? "strategy_outline_review_only",
    planConfirmed: proposal?.plan_confirmed_at != null,
    sections: sections.map((s) => ({
      id: s.id, title: s.title, required: s.required,
      status: sectionStatus(s.current_version_id === null ? undefined : current.get(s.current_version_id), { inputId, aiAllowed }, s).status,
    })),
    budget: {
      // as the move reads it (Task 23, choice 5): a budget is needed when the proposal has one or the funder states budget rules
      needed: budget !== null || (release?.rows.input.packet.requirements.budgetRules.length ?? 1) > 0,
      state: budget === null ? "none" : budget.budget.status === "confirmed" ? "confirmed" : "draft",
      earlierResearch: budget !== null && budget.budget.input_id !== inputId,
      askClient: budget?.lines.some((l) => l.basis_kind === "client_to_provide") ?? false,
    },
    review: {
      state: (review?.status ?? "none") as WriterSnapshot["review"]["state"],
      roundNo: review?.roundNo ?? 0,
      onCurrentText: review !== null && release !== null && review.versionsHash === release.versionsHash && review.planHash === proposal?.plan_hash,
      // fix wave round 1 (I1): what the release refuses on the round, as it counts it: the reviewer's open critical findings (SQL's GR110,
      // origin not code, FW-e M6), the compliance pass's apart (above), and every open finding for a person to judge (GR110 too)
      openCritical: open.filter((f) => f.severity === "critical" && f.origin !== "code").length,
      codeCritical: codeCritical.map((f) => `${f.text} ${f.advice}`),
      openJudgement: open.filter((f) => f.severity === "human_judgement").length,
    },
    // unreadable research (no release rows) holds steps 17 and 18 open
    pointsOpen: release?.points.filter((p) => p.by === null).length ?? 1,
    handChecksOpen: release?.handChecks.filter((c) => c.by === null).length ?? 1,
    released: release?.released != null,
    changedAfterRelease: changed.changedAfterRelease,
    ineligible: app.stage === "client_review" && app.eligibility_decision === "ineligible",
  };
  return { snapshot, ai, budget, review, release };
}
