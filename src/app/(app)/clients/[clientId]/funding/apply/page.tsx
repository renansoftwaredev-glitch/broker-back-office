import { notFound } from "next/navigation";
import { StaffApplyForm } from "@/components/funding/apply/staff-form";
import { PageHeader } from "@/components/page-header";
import { getClient, parseId, row, rows } from "@/lib/data/load";
import { intakePage } from "@/lib/funding/intake-server";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { LenderForMatch, LenderStatus } from "@/lib/funding/match";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: LINK_COPY.staffTitle };

// The staff form, FUND/apply (Task F1-4, funding spec §11.1): New application for a file taken by phone. The funding layout keeps it the
// funding pack's. It reads, through row-level security for the viewer, the business funding pipeline's New Application stage and, with the
// lender hub on the plan, the client's lenders with their criteria and agreements (each in or out as the deal page matches them); §11.3's
// summary comes from the same read as the public page (funding_intake_view, by the client's booking slug; numbers and words only), after
// getClient has shown the viewer reaches this client. The form saves through the members' own actions.
export default async function StaffApplyPage({ params }: PageProps<"/clients/[clientId]/funding/apply">) {
  const id = parseId((await params).clientId);
  const client = await getClient(id);
  if (client.pack_key !== "funding") notFound();
  const supabase = await createServerSupabase();
  const [stageRead, slugRead, hub] = await Promise.all([
    supabase.from("pipeline_stages").select("id, pipeline_id, pipelines!inner(key)").match({ client_id: id, key: "new_application", kind: "open", "pipelines.key": "business_funding" }).maybeSingle(),
    supabase.from("clients").select("booking_slug").eq("id", id).maybeSingle(),
    moduleOn(id, "lender_hub"),
  ]);
  const stage = row(stageRead, "load the New Application stage");
  const slug = row(slugRead, "load the client")?.booking_slug ?? null;
  const lenders: LenderForMatch[] = hub
    ? rows(
        await supabase.from("lenders").select("id, name, status, bans_double_funding, lender_agreements(status), lender_criteria(*)").eq("client_id", id).order("name"),
        "load the lenders",
      ).map(({ lender_agreements, lender_criteria, ...l }) => ({
        ...l,
        status: l.status as LenderStatus,
        hasActiveAgreement: lender_agreements.some((a) => a.status === "active"),
        criteria: lender_criteria,
      }))
    : [];
  const summary = hub && slug ? ((await intakePage(slug))?.summary ?? null) : null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={LINK_COPY.staffTitle} intro={LINK_COPY.staffLead} back={{ href: `/clients/${id}/funding`, label: "Funding HQ" }} />
      {stage ? (
        <StaffApplyForm clientId={id} pipelineId={stage.pipeline_id} stageId={stage.id} lenders={lenders} summary={summary} todayIso={localDate(new Date(), client.timezone)} />
      ) : (
        <p>{LINK_COPY.staffNoStage}</p>
      )}
    </div>
  );
}
