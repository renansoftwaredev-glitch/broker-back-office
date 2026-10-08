"use client";

import { useRef } from "react";
import { Collapsible } from "@/components/collapsible";
import { DeleteStageButton } from "@/components/delete-stage-button";
import { MoveButtons } from "@/components/move-buttons";
import { NameForm } from "@/components/name-form";
import { FormError } from "@/components/text-field";
import { useReorder } from "@/components/use-reorder";
import { reorderStages, upsertPipeline, upsertStage } from "@/lib/actions/settings";
import { keyFromName } from "@/lib/settings/keys";
import { STAGE_KINDS, type StageKind, stageKindLabel } from "@/lib/settings/labels";

export type PipelineRow = { id: number; key: string; name: string };
export type StageRow = { id: number; key: string; name: string; kind: string };

// A pipeline pack rule: at least one open stage, exactly one won stage, at least one lost stage. A new stage can be open or
// lost, and won only while there is no won stage. Its key comes from its name.
export function PipelineEditor({ clientId, pipeline, stages }: { clientId: number; pipeline: PipelineRow; stages: StageRow[] }) {
  const title = useRef<HTMLHeadingElement>(null);
  const { move, error, announcement } = useReorder(`stage-${pipeline.id}`, stages, (ids) =>
    reorderStages({ client_id: clientId, pipeline_id: pipeline.id, ids }),
  );
  const kinds = STAGE_KINDS.filter(([kind]) => kind !== "won" || !stages.some((s) => s.kind === "won"));
  const heading = `pipeline-${pipeline.id}`;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <h2 ref={title} id={heading} tabIndex={-1} className="rounded-sm text-lg font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring">
        {pipeline.name}
      </h2>
      <Collapsible title={`Rename pipeline ${pipeline.name}`}>
        <NameForm
          submitLabel="Save name"
          initial={pipeline.name}
          save={(name) => upsertPipeline({ client_id: clientId, key: pipeline.key, name })}
        />
      </Collapsible>
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id={`${heading}-error`} message={error} />
      {stages.length === 0 ? (
        <p>This pipeline has no stages yet. A pipeline needs at least one open stage, one won stage and one lost stage.</p>
      ) : (
        <ol aria-label={`Stages of ${pipeline.name}`} className="flex flex-col gap-3">
          {stages.map((stage, index) => (
            <li key={stage.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-4">
              <div className="min-w-0">
                <h3 className="font-medium break-words">{stage.name}</h3>
                <p className="text-sm text-muted-foreground">{stageKindLabel(stage.kind)}, fixed once the stage is created</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <MoveButtons prefix={`stage-${pipeline.id}`} id={stage.id} name={stage.name} index={index} count={stages.length} onMove={move} />
                <DeleteStageButton stageId={stage.id} name={stage.name} onDeleted={() => title.current?.focus()} />
              </div>
              <div className="basis-full">
                <Collapsible title={`Rename ${stage.name}`}>
                  <NameForm
                    submitLabel="Save name"
                    initial={stage.name}
                    save={(name) => upsertStage({ client_id: clientId, pipeline_id: pipeline.id, key: stage.key, name, kind: stage.kind as StageKind })}
                  />
                </Collapsible>
              </div>
            </li>
          ))}
        </ol>
      )}
      <Collapsible title={`Add stage to ${pipeline.name}`}>
        <NameForm
          submitLabel="Add stage"
          kinds={kinds}
          clear
          save={(name, kind) =>
            upsertStage({ client_id: clientId, pipeline_id: pipeline.id, key: keyFromName(name, stages.map((s) => s.key)), name, kind: kind as StageKind })
          }
        />
      </Collapsible>
    </section>
  );
}

export function AddPipeline({ clientId, takenKeys }: { clientId: number; takenKeys: string[] }) {
  return (
    <Collapsible title="Add pipeline">
      <NameForm submitLabel="Add pipeline" clear save={(name) => upsertPipeline({ client_id: clientId, key: keyFromName(name, takenKeys), name })} />
    </Collapsible>
  );
}
