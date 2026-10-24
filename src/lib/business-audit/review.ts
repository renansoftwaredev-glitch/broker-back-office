// The report's inputs as the review reads them (Audit Task 13): the audit through the member's own session (row-level security), the
// industry's ROI pack, the agency's name and the module registry as it stands. The preview on the audit page and freezeAuditReport build
// from the same function, so what is previewed is what is frozen.
import "server-only";
import type { Supabase } from "@/lib/actions/common";
import { CATALOG } from "@/lib/proposals/catalog";
import { loadRoiPacks } from "@/lib/proposals/load";
import { MODULES } from "@/lib/proposals/modules";
import { INDUSTRY_AUDITS } from "./industries";
import type { AuditDetail } from "./load";
import { buildAuditReport, type ReportInput } from "./report";

export type ReviewChoices = { show: Record<string, boolean>; evidencePage: boolean };

const one = <T>(embed: T | T[] | null | undefined): T | null => (Array.isArray(embed) ? (embed[0] ?? null) : (embed ?? null));

export async function reportInput(supabase: Supabase, clientId: number, audit: AuditDetail, choices: ReviewChoices): Promise<ReportInput> {
  const [packs, agency] = await Promise.all([
    audit.packKey ? loadRoiPacks(supabase) : Promise.resolve([]),
    supabase.from("clients").select("timezone, agencies!clients_agency_id_fkey(name)").eq("id", clientId).maybeSingle(),
  ]);
  if (agency.error) throw new Error(`could not load the agency (database error ${agency.error.code})`);
  return {
    audit,
    pack: packs.find((p) => p.key === audit.packKey) ?? null,
    audit_block: INDUSTRY_AUDITS[audit.packKey ?? ""] ?? null,
    catalog: CATALOG,
    modules: MODULES,
    prepared_by: one(agency.data?.agencies as { name: string } | { name: string }[] | null)?.name ?? "",
    show_estimates: choices.show,
    today: new Date().toISOString().slice(0, 10),
    include_evidence_page: choices.evidencePage,
    zone: agency.data?.timezone || "UTC",
  };
}

/** The gains that rest on an assumption for this audit's gaps: the switches the reviewer may turn on (PG5b). */
export function assumptionGains(input: ReportInput): { key: string; need: string }[] {
  if (!input.pack) return [];
  const all = buildAuditReport({ ...input, show_estimates: Object.fromEntries(input.pack.roi.estimates.map((e) => [e.key, true])) });
  return (all.report?.gains ?? []).filter((g) => g.label === "Assumption").map((g) => ({ key: g.key, need: g.need }));
}
