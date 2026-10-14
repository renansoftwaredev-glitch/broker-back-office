import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { TemplateGallery } from "@/components/template-gallery";
import { TriggerPicker } from "@/components/trigger-picker";
import { isAgencyOwnClient, loadReadyMade } from "@/lib/automation/load";
import { getClient, parseId } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "New workflow" };

// Where a workflow starts (Task 95c, direction §2.2): ready-made workflows for the client's industry by goal, or "Build your own", which
// asks what starts it first. Either way the workflow is added switched off, as a draft. Every member who reaches the client may (EN81).
export default async function NewWorkflowPage({ params }: PageProps<"/clients/[clientId]/workflows/new">) {
  const clientId = parseId((await params).clientId);
  const [client, ready, agencyOwn] = await Promise.all([getClient(clientId), loadReadyMade(clientId), createServerSupabase().then((supabase) => isAgencyOwnClient(supabase, clientId))]);
  const industry = ready.packName ? `for ${ready.packName} businesses` : "for your business";
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-1">
        <Link
          href={`/clients/${clientId}/workflows`}
          className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Workflows
        </Link>
        <h1 className="page-title text-balance max-md:text-2xl">What should happen on its own?</h1>
        <p className="max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
          Start from a ready-made workflow {industry}, or build your own one step at a time. Nothing runs until you switch it on.
        </p>
      </div>
      <div className="grid min-w-0 items-start gap-8 min-[1100px]:grid-cols-[minmax(0,1fr)_23rem]">
        <TemplateGallery clientId={clientId} heading={`Ready-made for ${client.name}`} own={ready.own} other={ready.other} />
        <TriggerPicker clientId={clientId} agencyOwn={agencyOwn} />
      </div>
    </div>
  );
}
