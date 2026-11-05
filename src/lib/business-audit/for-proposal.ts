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
import { centsToText } from "@/lib/proposals/offer";
import { BOUNDS } from "./readiness-registry";
import { lowestRow, REPORT_CAPS } from "./report";

export type AuditForProposal = {
  id: number;
  checked_on: string; // the audit's day in the account's zone, "YYYY-MM-DD"
  reviewed_at: string;
  // the frozen report's gaps, by its gap number, each with the source the report printed for it ("what we observed")
  findings: { id: number; sentence: string; source: SourceRef }[];
  // every catalog tool the audit saw (spec §10.2, Ruling EN406), as the catalog row it starts from: its lowest priced row, or its first row
  // when the catalog prices none (the editor then reads "Price not checked" and asks for the prospect's figure)
  tools: string[];
  // AR-5 (ai-readiness-spec.md revision 2.1 §10.3): the frozen report's readiness part (page 2), null when it has none: the reviewer's hours
  // switch, and the owner's own office hours a month and wage in cents, frozen whether or not the switch was on (C364). Absent: a feed made
  // before AR-5, read as none.
  readiness?: { shown: boolean; staff_hours_month: number | null; wage_cents: number | null } | null;
};

const MAX_TOOLS = 30; // draftSchema's cap

// The owner's own figure as page 2 freezes it (kind business, C364), inside the interview's bounds (§6.2, BOUNDS)
const ownFigure = <U extends "hours" | "money">(unit: U, value: z.ZodNumber) => z.object({ value, unit: z.literal(unit), kind: z.literal("business") }).nullable();
// The parts of a frozen report (AuditReport, report.ts) the feed reads; stored JSON is parsed, never trusted.
const frozenSchema = z.object({
  v: z.literal(1),
  checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lacks: z.array(z.object({ n: z.number().int().positive(), sentence: z.string().min(1).max(300), source: z.number().int().positive() })).max(REPORT_CAPS.lacks),
  sources: z.array(z.object({ name: z.string(), url: z.string().nullable(), date: z.string().nullable(), kind: z.string().nullable() })),
  readiness: z
    .object({
      shown: z.boolean(),
      staff_hours_month: ownFigure("hours", z.number().min(0).max((BOUNDS.office_hours_week[1] * 52) / 12)),
      wage_cents: ownFigure("money", z.number().int().min(0).max(BOUNDS.wage[1] * 100)),
    })
    .nullable()
    .optional(),
});
const toolSchema = z.object({ name: z.string(), catalog: z.string() });

/** The feed from a frozen report and the audit's open tool_seen findings ({ name, catalog }); null when the report does not read. Pure. */
export function auditForProposal(id: number, reviewedAt: string, report: unknown, toolsSeen: unknown[], catalog: readonly CatalogRow[]): AuditForProposal | null {
  const frozen = frozenSchema.safeParse(report);
  if (!frozen.success) return null;
  const { checked_on, lacks, sources, readiness: part } = frozen.data;
  const findings = lacks.flatMap((l) => {
    const source = sources[l.source - 1];
    return source ? [{ id: l.n, sentence: l.sentence, source }] : [];
  });
  // EN406: every detected catalog tool, priced in the report or not, and past the report's save cap too; the proposal prices each by its
  // own rule (spec §10.5)
  const tools: string[] = [];
  for (const raw of toolsSeen) {
    const seen = toolSchema.safeParse(raw);
    if (!seen.success) continue;
    const row = lowestRow(catalog, seen.data.catalog) ?? catalog.find((r) => r.tool === seen.data.catalog);
    if (row && !tools.includes(row.id)) tools.push(row.id);
  }
  const readiness = part ? { shown: part.shown, staff_hours_month: part.staff_hours_month?.value ?? null, wage_cents: part.wage_cents?.value ?? null } : null;
  return { id, checked_on, reviewed_at: reviewedAt, findings, tools, readiness };
}

/**
 * "Use audit findings" (spec §10.2): the draft takes the audit and every gap of its frozen report (the report's top gaps by severity, at
 * most 6), and each catalog tool it saw at the catalog price (PG's prefill rule then decides what shows: V and D rows prefill, the rest ask
 * for the prospect's figure), skipping a tool already listed by any plan or by name. `leftOut` counts the tools not added because the draft
 * already holds MAX_TOOLS (EN406: the editor says so). The missed-call test is left as it is: one or two test calls are anecdotes, and the
 * proposal's test would print them as a share of calls not answered (spec §5.5; auditFactsCheck refuses a rate made from test calls).
 * AR-5 (ai-readiness-spec.md revision 2.1 §10.3 item 1): a readiness part fills a blank `staff_hours` with the owner's office hours a month
 * in whole hours, and a blank wage (`figures.cost_per_hour`, basis business) with the owner's wage, whether or not the hours switch was on;
 * a figure the user typed is kept, and nothing is written back. Calls and job value stay the deal's (prefillDraft). Pure.
 */
export function applyAuditToDraft(draft: ProposalDraft, audit: AuditForProposal, catalog: readonly CatalogRow[]): { draft: ProposalDraft; leftOut: number } {
  const toolOf = (id: string | null) => catalog.find((r) => r.id === id)?.tool ?? null;
  const listed = new Set(draft.tools.map((t) => (toolOf(t.catalog_id) ?? t.name).trim().toLowerCase()).filter(Boolean));
  const tools = [...draft.tools];
  let leftOut = 0;
  for (const id of audit.tools) {
    const name = toolOf(id)?.toLowerCase();
    if (!name || listed.has(name)) continue;
    if (tools.length >= MAX_TOOLS) {
      leftOut++;
      continue;
    }
    listed.add(name);
    tools.push({ catalog_id: id, name: "", plan: "", quantity: 1, monthly: null, modules: [] });
  }
  const own = audit.readiness;
  // §10.3: office hours a week × 52 ÷ 12 in whole hours. The week is in half hours, so the month's fraction is a sixth and its two-decimal
  // frozen value rounds the same (C364 forbids recomputing money from it, not this)
  const staff_hours = draft.staff_hours.trim() === "" && own?.staff_hours_month != null ? String(Math.round(own.staff_hours_month)) : draft.staff_hours;
  const wageBlank = (draft.figures.cost_per_hour?.value ?? "").trim() === "";
  const figures = wageBlank && own?.wage_cents != null ? { ...draft.figures, cost_per_hour: { value: centsToText(own.wage_cents), basis: "business" as const } } : draft.figures;
  return { draft: { ...draft, audit: { id: audit.id, found: audit.findings.map((f) => f.id).slice(0, REPORT_CAPS.lacks) }, tools, staff_hours, figures }, leftOut };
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
