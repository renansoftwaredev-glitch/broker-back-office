import { AddPipeline, PipelineEditor } from "@/components/pipeline-editor";
import { parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Pipeline settings" };

export default async function PipelinesSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/pipelines">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [pipelineRows, stageRows] = await Promise.all([
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("pipeline_stages").select("id, pipeline_id, key, name, kind").eq("client_id", clientId).order("position").order("id"),
  ]);
  const pipelines = rows(pipelineRows, "load the pipelines");
  const stages = rows(stageRows, "load the stages");
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Stages are shown in the order the board lists them. A stage&apos;s type (open, won or lost) is fixed once it is created, and a
        pipeline keeps at least one open stage, exactly one won stage and at least one lost stage.
      </p>
      <AddPipeline clientId={clientId} takenKeys={pipelines.map((p) => p.key)} />
      {pipelines.map((pipeline) => (
        <PipelineEditor key={pipeline.id} clientId={clientId} pipeline={pipeline} stages={stages.filter((s) => s.pipeline_id === pipeline.id)} />
      ))}
    </div>
  );
}
