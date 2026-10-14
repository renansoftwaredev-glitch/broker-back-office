import { PageHeader } from "@/components/page-header";
import { TemplateGallery } from "@/components/template-gallery";
import { TriggerPicker } from "@/components/trigger-picker";
import { SaveIn } from "@/components/workflow-folders";
import { isAgencyOwnClient, loadFolders, loadReadyMade } from "@/lib/automation/load";
import { getClient, parseId } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "New workflow" };

// Where a workflow starts (Task 95c, direction §2.2): ready-made workflows for the client's industry by goal, or "Build your own", which
// asks what starts it first. Either way the workflow is added switched off, as a draft. Every member who reaches the client may (EN81).
// Task 97: ?folder= (a folder's id, from the list inside that folder) is where it is saved; "Save it in" changes it. A folder the client
// does not have is dropped.
export default async function NewWorkflowPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows/new">) {
  const clientId = parseId((await params).clientId);
  const asked = (await searchParams).folder;
  const [client, ready, agencyOwn, folders] = await Promise.all([
    getClient(clientId),
    loadReadyMade(clientId),
    createServerSupabase().then((supabase) => isAgencyOwnClient(supabase, clientId)),
    loadFolders(clientId),
  ]);
  const folder = folders.find((f) => typeof asked === "string" && String(f.id) === asked)?.id ?? null;
  const industry = ready.packName ? `for ${ready.packName} businesses` : "for your business";
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `/clients/${clientId}/workflows`, label: "Workflows" }}
        title="What should happen on its own?"
        intro={`Start from a ready-made workflow ${industry}, or build your own one step at a time. Nothing runs until you switch it on.`}
        actions={folders.length > 0 ? <SaveIn base={`/clients/${clientId}/workflows/new`} folders={folders} folder={folder} /> : undefined}
      />
      <div className="grid min-w-0 items-start gap-8 min-[1100px]:grid-cols-[minmax(0,1fr)_23rem]">
        <TemplateGallery clientId={clientId} heading={`Ready-made for ${client.name}`} own={ready.own} other={ready.other} folder={folder} />
        <TriggerPicker clientId={clientId} agencyOwn={agencyOwn} folder={folder} />
      </div>
    </div>
  );
}
