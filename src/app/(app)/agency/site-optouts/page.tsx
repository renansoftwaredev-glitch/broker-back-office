import { SiteOptOuts } from "@/components/business-audit/site-optouts";
import { PageHeader } from "@/components/page-header";
import { administeredAgencies } from "@/lib/data/administered";
import { rows } from "@/lib/data/load";
import { dayWords } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Site opt-outs" };

// The sites that asked the audit's reader not to read them (Audit Task 8; spec §14, Decision 11). Owners and admins only; anyone else gets a
// 404 (administeredAgencies), as the database's policy keeps the rows from them.
export default async function SiteOptOutsPage() {
  // ponytail: one agency per user today, so the first owner (else admin) membership is the agency; an agency picker comes with multi-agency users.
  const role = (await administeredAgencies())[0]!;
  const supabase = await createServerSupabase();
  const list = rows(
    await supabase.from("business_audit_optouts").select("domain, reason, created_at").eq("agency_id", role.agency_id).order("domain"),
    "load the opt-out list",
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Site opt-outs"
        intro="Sites that asked us not to read them. No audit reads a site on this list, or any site under it."
      />
      <SiteOptOuts agencyId={role.agency_id} rows={list.map((r) => ({ domain: r.domain, reason: r.reason, added: dayWords(r.created_at) }))} />
    </div>
  );
}
