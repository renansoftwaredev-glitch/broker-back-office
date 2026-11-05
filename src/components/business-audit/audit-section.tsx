import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { healthPack, interviewLine, interviewOffered } from "@/lib/business-audit/interview";
import { getClient } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { hasAudits } from "@/lib/nav";
import { getEntitlements } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

type Interview = { status: string; finished_at: string | null };

// The deal's Audit section (Audit Task 13; spec §9), beside its Proposal section, on the agency's own ai-agency account: the latest audit of
// the deal's business (its company) or of the deal itself, its state in words, Open, Print report once reviewed, and Run again. Reads
// through row-level security; nothing shows to anyone the audits are not for. Task AR-2 (AI readiness spec §10.2): the owner interview's
// state in one line, where the interview is offered (Trifecta's own account or a demo agency's).
export async function AuditSection({ clientId, opportunityId, timeZone }: { clientId: number; opportunityId: number; timeZone: string }) {
  const [client, entitlements] = await Promise.all([getClient(clientId), getEntitlements(clientId)]);
  if (!hasAudits(client.pack_key, entitlements)) return null;
  const supabase = await createServerSupabase();
  const { data: deal } = await supabase.from("opportunities").select("company_id").eq("client_id", clientId).eq("id", opportunityId).maybeSingle();
  const or = deal?.company_id ? `company_id.eq.${Number(deal.company_id)},opportunity_id.eq.${opportunityId}` : `opportunity_id.eq.${opportunityId}`;
  const { data: latest, error } = await supabase
    .from("business_audits")
    .select("id, status, started_at, reviewed_at, report, pack_key, business_audit_checks(status), business_audit_findings(kind, status), business_audit_interviews(status, finished_at)")
    .eq("client_id", clientId)
    .eq("mode", "full") // a light audit is the lead engine's (Ruling EN414), never this section's
    .or(or)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`could not load the deal's audit (database error ${error.code})`);
  const base = `/clients/${clientId}/business-audits`;
  const row = latest as {
    id: number; status: string; started_at: string; reviewed_at: string | null; report: { glance?: { gaps?: number } } | null; pack_key: string | null;
    business_audit_checks: { status: string }[]; business_audit_findings: { kind: string; status: string }[];
    business_audit_interviews: Interview | Interview[] | null; // one per audit: an object, or a list in the generated types
  } | null;
  const gaps = (n: number) => `${n} ${n === 1 ? "gap" : "gaps"}`;
  let status = "No audit of this business yet.";
  if (row) {
    const running = row.business_audit_checks.filter((c) => c.status === "queued" || c.status === "running").length;
    const people = row.business_audit_checks.filter((c) => c.status === "person").length;
    const open = row.business_audit_findings.filter((f) => f.kind === "lack" && f.status === "open").length;
    status = row.status === "done"
      ? `Reviewed ${formatDateTime(row.reviewed_at ?? row.started_at, timeZone)}: ${gaps(row.report?.glance?.gaps ?? open)}.`
      : running > 0
        ? `Started ${formatDateTime(row.started_at, timeZone)}: ${running === 1 ? "1 check is" : `${running} checks are`} still running.`
        : people > 0
          ? `Waiting on ${people === 1 ? "1 person check" : `${people} person checks`}; ${gaps(open)} so far.`
          : `Ready to review: ${gaps(open)}.`;
  }
  const interview = row && (await interviewOffered(supabase, client))
    ? (await healthPack(supabase, row.pack_key))
      ? "Owner interview: not offered for health businesses."
      : interviewLine([row.business_audit_interviews ?? []].flat()[0] ?? null, timeZone)
    : null;
  return (
    <Section id="audit" title="Audit">
      <p className="text-sm">{status}</p>
      {interview && <p className="text-sm">{interview}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {row && <AppLink href={`${base}/${row.id}`}>Open the audit</AppLink>}
        {row?.status === "done" && <AppLink href={`${base}/${row.id}/report`}>Print report</AppLink>}
        <AppLink href={`${base}/new?deal=${opportunityId}`}>{row ? "Run again" : "Run an audit"}</AppLink>
      </div>
    </Section>
  );
}
