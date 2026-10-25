import { CircleAlert, CircleCheck, LoaderCircle, Plus, ScanSearch } from "lucide-react";
import Link from "next/link";
import { CostPanel } from "@/components/business-audit/cost-panel";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { loadAuditCosts } from "@/lib/business-audit/costs";
import { auditClient } from "@/lib/business-audit/gate";
import { type AuditListRow, listAudits } from "@/lib/business-audit/load";
import { canManageBilling, getMemberRoles, parseId } from "@/lib/data/load";
import { dayIn, formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Audits" };

// A prospect audit's state on the list (Audit Task 8): running with its count of automated checks finished, ready for review, reviewed.
function AuditState({ audit, zone }: { audit: AuditListRow; zone: string }) {
  if (audit.status === "running") {
    return <Chip tone="info"><LoaderCircle aria-hidden="true" />Running: {audit.automated.done} of {audit.automated.total} checks done</Chip>;
  }
  if (audit.status === "review") return <Chip tone="warning"><CircleAlert aria-hidden="true" />Ready for review</Chip>;
  if (audit.status === "done") return <Chip tone="success"><CircleCheck aria-hidden="true" />Reviewed{audit.reviewedAt ? ` ${dayIn(audit.reviewedAt, zone)}` : ""}</Chip>;
  return <Chip tone="danger"><CircleAlert aria-hidden="true" />Could not finish</Chip>;
}

// The audits of Trifecta's own account (Audit Task 8; spec §9): every audit by company, newest first, with its state and its open gaps; for
// owners and admins, this month's costs (Audit Task 15).
export default async function AuditsPage({ params }: PageProps<"/clients/[clientId]/business-audits">) {
  const clientId = parseId((await params).clientId);
  const [client, roles, supabase] = await Promise.all([auditClient(clientId), getMemberRoles(), createServerSupabase()]);
  const admin = canManageBilling(roles, client.agency_id);
  const [audits, costs] = await Promise.all([listAudits(supabase, clientId), admin ? loadAuditCosts(supabase, clientId, client.agency_id) : null]);
  const base = `/clients/${clientId}/business-audits`;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audits"
        intro="Check a business's website, Google listing and phone answers before a sales call. Every gap comes with its proof."
        actions={<Link href={`${base}/new`} className={buttonVariants()}><Plus aria-hidden="true" />New audit</Link>}
      />
      {audits.length === 0 ? (
        <EmptyState icon={ScanSearch} title="No audits yet">Start one from a business&apos;s website address.</EmptyState>
      ) : (
        <DataList
          caption="Audits"
          rows={audits}
          rowKey={(a) => a.id}
          columns={[
            {
              header: "Business",
              phone: "title",
              cell: (a) => (
                <span className="flex min-w-0 flex-col">
                  <Link href={`${base}/${a.id}`} className="row-link font-medium [overflow-wrap:anywhere]">{a.company}</Link>
                  {a.domain && <span className="meta [overflow-wrap:anywhere]">{a.domain}</span>}
                </span>
              ),
            },
            { header: "Status", phone: "below", cell: (a) => <AuditState audit={a} zone={client.timezone} /> },
            { header: "Open gaps", phone: "meta", num: true, unit: (a) => (a.gaps === 1 ? "open gap" : "open gaps"), cell: (a) => a.gaps },
            { header: "Started", phone: "meta", cell: (a) => formatDateTime(a.startedAt, client.timezone) },
          ]}
        />
      )}
      {costs && <CostPanel costs={costs} />}
    </div>
  );
}
