import { NewAuditForm } from "@/components/business-audit/new-audit-form";
import { PageHeader } from "@/components/page-header";
import { auditClient } from "@/lib/business-audit/gate";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { param, parseId, rows } from "@/lib/data/load";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "New audit" };
// The start's kick (kickAuditWorker) reads the site in after(), which runs within this page's maxDuration (it sets its Server Actions'
// too): AUDIT_BUDGET_MS (90 s) and the last request, as the worker route's 120.
export const maxDuration = 120;

// New audit (Audit Task 8; spec §4.1). `?deal=<id>`: started from a deal, whose company is the business and whose website is filled in.
// The industries are those with audit content (src/lib/business-audit/industries.ts), named as their packs are.
export default async function NewAuditPage({ params, searchParams }: PageProps<"/clients/[clientId]/business-audits/new">) {
  const clientId = parseId((await params).clientId);
  await auditClient(clientId);
  const dealId = positiveInt(param((await searchParams).deal));
  const supabase = await createServerSupabase();
  const keys = Object.keys(INDUSTRY_AUDITS);
  const [packs, deal] = await Promise.all([
    supabase.from("packs").select("key, name").in("key", keys).order("version", { ascending: false }),
    dealId === null
      ? null
      : supabase.from("opportunities").select("id, name, company_id, companies!opportunities_client_id_company_id_fkey(name, domain)").eq("client_id", clientId).eq("id", dealId).maybeSingle(),
  ]);
  const names = new Map<string, string>();
  for (const pack of rows(packs, "load the industries")) if (!names.has(pack.key)) names.set(pack.key, pack.name);
  const industries = keys.map((key) => ({ key, label: names.get(key) ?? key })).sort((a, b) => a.label.localeCompare(b.label));
  if (deal?.error) throw new Error(`could not load the deal (database error ${deal.error.code})`);
  const found = deal?.data as { id: number; name: string; company_id: number | null; companies: { name: string; domain: string | null } | null } | null | undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="New audit"
        intro="We read the business's public pages and run Google's speed test; people check the phone, the reviews and the ads. Nothing is sent to the business."
        back={{ href: `/clients/${clientId}/business-audits`, label: "Audits" }}
      />
      <NewAuditForm
        clientId={clientId}
        industries={industries}
        deal={found ? { id: found.id, name: found.name, companyId: found.company_id, company: found.companies?.name ?? null } : null}
        website={found?.companies?.domain ? `https://${found.companies.domain}` : ""}
      />
    </div>
  );
}
