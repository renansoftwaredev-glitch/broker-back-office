// The proposal feed (Audit Task 14; spec §10; plan refresh §T14): a reviewed audit's gaps and the tools it saw, for the proposal of the same
// business's deal. Only a frozen report feeds a proposal: its gaps and their sources are the ones auditFactsCheck passed at review, never a
// gap the reviewer dismissed and never a live Google value (spec §7: those are written nowhere, so no frozen report holds one). The audit is
// read with the member's own session (row-level security), and only an audit of the deal's own company or of the deal itself, so one
// prospect's audit never reaches another prospect's proposal. The proposal recomputes savings from the tools with its own rules (spec §10.5).
import { z } from "zod";
import type { Supabase } from "@/lib/actions/common";
import type { CatalogRow } from "@/lib/proposals/catalog";
import type { ProposalDraft } from "@/lib/proposals/draft";
import type { SourceRef } from "@/lib/proposals/figures";
import { lowestRow, REPORT_CAPS } from "./report";

export type AuditForProposal = {
  id: number;
  checked_on: string; // the audit's day in the account's zone, "YYYY-MM-DD"
  reviewed_at: string;
  // the frozen report's gaps, by its gap number, each with the source the report printed for it ("what we observed")
  findings: { id: number; sentence: string; source: SourceRef }[];
  tools: string[]; // the catalog row each priced tool of the report's save part starts from: its lowest priced row
};

const MAX_TOOLS = 30; // draftSchema's cap

// The parts of a frozen report (AuditReport, report.ts) the feed reads; stored JSON is parsed, never trusted.
const frozenSchema = z.object({
  v: z.literal(1),
  checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lacks: z.array(z.object({ n: z.number().int().positive(), sentence: z.string().min(1).max(300), source: z.number().int().positive() })).max(REPORT_CAPS.lacks),
  sources: z.array(z.object({ name: z.string(), url: z.string().nullable(), date: z.string().nullable(), kind: z.string().nullable() })),
  save: z.array(z.object({ tool: z.string(), price: z.unknown() })),
});
const toolSchema = z.object({ name: z.string(), catalog: z.string() });

/** The feed from a frozen report and the audit's open tool_seen findings ({ name, catalog }); null when the report does not read. Pure. */
export function auditForProposal(id: number, reviewedAt: string, report: unknown, toolsSeen: unknown[], catalog: readonly CatalogRow[]): AuditForProposal | null {
  const frozen = frozenSchema.safeParse(report);
  if (!frozen.success) return null;
  const { checked_on, lacks, sources, save } = frozen.data;
  const findings = lacks.flatMap((l) => {
    const source = sources[l.source - 1];
    return source ? [{ id: l.n, sentence: l.sentence, source }] : [];
  });
  const priced = new Set(save.filter((s) => s.price !== null && s.price !== undefined).map((s) => s.tool));
  const tools: string[] = [];
  for (const raw of toolsSeen) {
    const seen = toolSchema.safeParse(raw);
    if (!seen.success || !priced.has(seen.data.name)) continue;
    const row = lowestRow(catalog, seen.data.catalog);
    if (row && !tools.includes(row.id)) tools.push(row.id);
  }
  return { id, checked_on, reviewed_at: reviewedAt, findings, tools };
}

/**
 * "Use audit findings" (spec §10.2): the draft takes the audit and every gap of its frozen report (the report's top gaps by severity, at
 * most 6), and each priced tool it saw as a catalog row at the catalog price (PG's prefill rule then decides what shows), skipping a tool
 * already listed by any plan or by name. The missed-call test is left as it is: one or two test calls are anecdotes, and the proposal's test
 * would print them as a share of calls not answered (spec §5.5; auditFactsCheck refuses a rate made from test calls). Pure.
 */
export function applyAuditToDraft(draft: ProposalDraft, audit: AuditForProposal, catalog: readonly CatalogRow[]): ProposalDraft {
  const toolOf = (id: string | null) => catalog.find((r) => r.id === id)?.tool ?? null;
  const listed = new Set(draft.tools.map((t) => (toolOf(t.catalog_id) ?? t.name).trim().toLowerCase()).filter(Boolean));
  const tools = [...draft.tools];
  for (const id of audit.tools) {
    const name = toolOf(id)?.toLowerCase();
    if (!name || listed.has(name) || tools.length >= MAX_TOOLS) continue;
    listed.add(name);
    tools.push({ catalog_id: id, name: "", plan: "", quantity: 1, monthly: null, modules: [] });
  }
  return { ...draft, audit: { id: audit.id, found: audit.findings.map((f) => f.id).slice(0, REPORT_CAPS.lacks) }, tools };
}

/**
 * The deal's reviewed audit, read with the member's own session: the one with `auditId`, or the newest reviewed one when it is left out.
 * Only an audit of the deal's company or of the deal itself, in the same client; null when there is none.
 */
export async function loadAuditForProposal(supabase: Supabase, clientId: number, opportunityId: number, catalog: readonly CatalogRow[], auditId?: number): Promise<AuditForProposal | null> {
  const { data: deal, error } = await supabase.from("opportunities").select("company_id").eq("client_id", clientId).eq("id", opportunityId).maybeSingle();
  if (error) throw new Error(`could not load the deal (database error ${error.code ?? "unknown"})`);
  if (!deal) return null;
  const of = deal.company_id === null ? `opportunity_id.eq.${opportunityId}` : `company_id.eq.${Number(deal.company_id)},opportunity_id.eq.${opportunityId}`;
  let query = supabase.from("business_audits").select("id, report, reviewed_at, business_audit_findings(key, status, tool)").eq("client_id", clientId).eq("status", "done").or(of);
  if (auditId !== undefined) query = query.eq("id", auditId);
  const { data: row, error: auditError } = await query.order("reviewed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (auditError) throw new Error(`could not load the audit (database error ${auditError.code ?? "unknown"})`);
  if (!row || !row.reviewed_at) return null;
  const seen = (row.business_audit_findings ?? []).filter((f) => f.key === "tool_seen" && f.status === "open").map((f) => f.tool);
  return auditForProposal(row.id, row.reviewed_at, row.report, seen, catalog);
}
