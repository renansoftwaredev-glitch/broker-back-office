import { notFound } from "next/navigation";
import { AUDIT_PRINT_CSS, AuditReport, LiveStrip, liveMissing } from "@/components/business-audit/audit-report";
import { PrintReportButton } from "@/components/business-audit/freeze-form";
import { auditClient } from "@/lib/business-audit/gate";
import { liveGoogle, liveLookups } from "@/lib/business-audit/google";
import { getAudit } from "@/lib/business-audit/load";
import { parseId } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Business check" };

// The printed report (Audit Task 13; spec §7, §8): the frozen report, and Google's live strip read now (billed and counted, never stored),
// on one Letter page, and page 2 (Your time-back plan, Task AR-4b) on a second when the report holds one; "Download PDF" is the browser's print. A 404 unless the audit is reviewed and the member reaches the agency's own
// account (auditClient, row-level security). The live strip counts toward the member's 10 live Google reads a minute (liveLookups).
export default async function AuditReportPage({ params }: { params: Promise<{ clientId: string; auditId: string }> }) {
  const raw = await params;
  const clientId = parseId(raw.clientId);
  const auditId = parseId(raw.auditId);
  const client = await auditClient(clientId);
  const supabase = await createServerSupabase();
  const audit = await getAudit(supabase, clientId, auditId);
  if (!audit || audit.status !== "done" || !audit.report) notFound();
  const { data: auth } = await supabase.auth.getUser();
  const reader = auth.user?.id ?? "";
  let live: Awaited<ReturnType<typeof liveGoogle>> | "busy" | null = null;
  if (audit.placeId && reader) {
    if (liveLookups.full(reader)) live = "busy";
    else {
      liveLookups.add(reader);
      live = await liveGoogle(supabase, clientId, auditId);
    }
  }
  // staff see why the live Google part is missing; the paper never shows this line (fix round 1, M4)
  const missing = liveMissing(live);
  return (
    <main data-paper className="mx-auto w-full max-w-[60rem] px-4 py-8 sm:px-6">
      <style href="audit-paper" precedence="default">{AUDIT_PRINT_CSS}</style>
      {missing && <p data-print-hide role="status" className="mb-4 rounded-md bg-warning-soft px-4 py-3 text-sm text-warning">{missing}</p>}
      <AuditReport report={audit.report} actions={<PrintReportButton />} live={live && live !== "busy" ? <LiveStrip data={live} zone={client.timezone} /> : null} />
    </main>
  );
}
