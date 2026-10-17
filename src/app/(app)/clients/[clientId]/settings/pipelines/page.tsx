import { AddPipeline, PipelineEditor } from "@/components/pipeline-editor";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Pipeline settings" };

export default async function PipelinesSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/pipelines">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, roles, pipelineRows, stageRows] = await Promise.all([
    getClient(clientId),
    getMemberRoles(),
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("pipeline_stages").select("id, pipeline_id, key, name, kind").eq("client_id", clientId).order("position").order("id"),
  ]);
  const pipelines = rows(pipelineRows, "load the pipelines");
  const stages = rows(stageRows, "load the stages");
  const readOnly = !canManageBilling(roles, client.agency_id); // staff: the database refuses their settings writes
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="max-w-[70ch] text-sm text-muted-foreground">
        Stages are shown in the order the board lists them: drag a stage by its handle, or move it from its menu. A stage&apos;s type (open, won
        or lost) is fixed once it is created, and a pipeline keeps at least one open stage, exactly one won stage and at least one lost stage.
      </p>
      {!readOnly && <AddPipeline clientId={clientId} takenKeys={pipelines.map((p) => p.key)} />}
      {/* Task 98-4e: two pipelines side by side on a wide screen, so HVAC's five fit in about one and a half screens */}
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        {pipelines.map((pipeline) => (
          <PipelineEditor key={pipeline.id} clientId={clientId} pipeline={pipeline} stages={stages.filter((s) => s.pipeline_id === pipeline.id)} readOnly={readOnly} />
        ))}
      </div>
    </div>
  );
}
