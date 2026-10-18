"use client";

import { GripVertical, Plus, X } from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Collapsible, CloseProvider } from "@/components/collapsible";
import { DeleteStageDialog } from "@/components/delete-stage-button";
import { NameForm } from "@/components/name-form";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { RowMenu } from "@/components/ui/row-menu";
import { useReorder } from "@/components/use-reorder";
import { reorderStages, upsertPipeline, upsertStage } from "@/lib/actions/settings";
import { keyFromName } from "@/lib/settings/keys";
import { STAGE_KINDS, type StageKind, stageKindLabel } from "@/lib/settings/labels";

export type PipelineRow = { id: number; key: string; name: string };
export type StageRow = { id: number; key: string; name: string; kind: string };

type Drag = { from: number; over: number | null; after: boolean };

// A pipeline pack rule: at least one open stage, exactly one won stage, at least one lost stage. A new stage can be open or
// lost, and won only while there is no won stage. Its key comes from its name. `readOnly` (staff): the pipeline and its stages as text,
// with no rename, move, delete or add controls.
// Task 98-4e (audit S5): each stage is one short row: a drag handle, its place, its name, a chip for a won or lost stage, and ⋮ with Rename,
// Move up, Move down and Delete stage. Dragging is for a pointer; ⋮ moves a stage with the keyboard (or one pointer press, WCAG 2.5.7) and
// keeps focus on that stage's ⋮. Rename opens a small form under its row (focus to the name; Close or a save gives focus back to ⋮).
export function PipelineEditor({
  clientId, pipeline, stages, readOnly,
}: { clientId: number; pipeline: PipelineRow; stages: StageRow[]; readOnly: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  const prefix = `stage-${pipeline.id}`;
  const { move, place, busy, error, announcement } = useReorder(prefix, stages, (ids) =>
    reorderStages({ client_id: clientId, pipeline_id: pipeline.id, ids }),
  );
  const [renaming, setRenaming] = useState<number | "pipeline" | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const kinds = STAGE_KINDS.filter(([kind]) => kind !== "won" || !stages.some((s) => s.kind === "won"));
  const heading = `pipeline-${pipeline.id}`;
  const menuId = (id: number | "pipeline") => `${prefix}-${id}-menu`;
  const close = (which: number | "pipeline") => {
    setRenaming(null);
    queueMicrotask(() => document.getElementById(menuId(which))?.focus());
  };

  // where a dragged stage lands: before or after the row the pointer is over, by which half of it the pointer is on
  const over = (index: number) => (event: DragEvent<HTMLLIElement>) => {
    if (!drag) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    if (drag.over !== index || drag.after !== after) setDrag({ ...drag, over: index, after });
  };
  const drop = (index: number) => (event: DragEvent<HTMLLIElement>) => {
    event.preventDefault();
    if (!drag) return;
    const before = drag.after ? index + 1 : index; // the place in today's order the stage goes in front of
    setDrag(null);
    void place(drag.from, before > drag.from ? before - 1 : before);
  };

  return (
    <section aria-labelledby={heading} className="card flex min-w-0 flex-col">
      <div className="flex items-center gap-2 py-3 pr-2 pl-5">
        <h2 ref={title} id={heading} tabIndex={-1} className="section-title min-w-0 flex-1 rounded-sm [overflow-wrap:anywhere]">
          {pipeline.name}
        </h2>
        <span className="meta shrink-0">{stages.length === 1 ? "1 stage" : `${stages.length} stages`}</span>
        {!readOnly && (
          <RowMenu
            id={menuId("pipeline")}
            label={`More actions for pipeline ${pipeline.name}`}
            items={[{ label: "Rename pipeline", opens: true, run: () => setRenaming("pipeline") }]}
          />
        )}
      </div>
      {renaming === "pipeline" && (
        <FormPanel title={`Rename pipeline ${pipeline.name}`} onClose={() => close("pipeline")}>
          <NameForm submitLabel="Save name" initial={pipeline.name} save={(name) => upsertPipeline({ client_id: clientId, key: pipeline.key, name })} />
        </FormPanel>
      )}
      <p role="status" className="sr-only">{announcement}</p>
      <div className="px-5 empty:hidden">
        <FormError id={`${heading}-error`} message={error} />
      </div>
      {stages.length === 0 ? (
        <p className="meta border-t px-5 py-3">This pipeline has no stages yet. A pipeline needs at least one open stage, one won stage and one lost stage.</p>
      ) : (
        <ol aria-label={`Stages of ${pipeline.name}`} className="flex flex-col border-t">
          {stages.map((stage, index) => (
            <li
              key={stage.id}
              draggable={!readOnly && !busy && renaming === null}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", stage.name);
                setDrag({ from: index, over: null, after: false });
              }}
              onDragOver={over(index)}
              onDrop={drop(index)}
              onDragEnd={() => setDrag(null)}
              data-drop={drag && drag.over === index && drag.from !== index ? (drag.after ? "after" : "before") : undefined}
              className={`border-b last:border-b-0 data-[drop=after]:shadow-[inset_0_-2px_0_var(--brand)] data-[drop=before]:shadow-[inset_0_2px_0_var(--brand)] ${drag?.from === index ? "opacity-60" : ""}`}
            >
              <div className="flex min-h-10 items-center gap-2 py-1 pr-2 pl-2">
                {!readOnly && <GripVertical aria-hidden="true" className="size-4 shrink-0 cursor-grab text-muted-foreground max-md:hidden" />}
                <span aria-hidden="true" className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                <h3 className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{stage.name}</h3>
                {/* the kind, fixed once the stage is created: a chip for won and lost, words for a screen reader on an open stage */}
                {stage.kind === "open" ? (
                  <span className="sr-only">{stageKindLabel(stage.kind)}</span>
                ) : (
                  <Chip tone={stage.kind === "won" ? "success" : "danger"}>
                    {stageKindLabel(stage.kind).replace(/ stage$/, "")}
                    <span className="sr-only"> stage</span>
                  </Chip>
                )}
                {!readOnly && (
                  <StageMenu
                    stage={stage}
                    index={index}
                    count={stages.length}
                    id={menuId(stage.id)}
                    onRename={() => setRenaming(stage.id)}
                    onMove={(by) => move(index, by, menuId(stage.id))}
                    onDeleted={() => title.current?.focus()}
                  />
                )}
              </div>
              {renaming === stage.id && (
                <FormPanel title={`Rename ${stage.name}`} onClose={() => close(stage.id)}>
                  <NameForm
                    submitLabel="Save name"
                    initial={stage.name}
                    save={(name) => upsertStage({ client_id: clientId, pipeline_id: pipeline.id, key: stage.key, name, kind: stage.kind as StageKind })}
                  />
                </FormPanel>
              )}
            </li>
          ))}
        </ol>
      )}
      {!readOnly && (
        <div className="border-t px-5 py-3 text-sm">
          <Collapsible flat title={`Add stage to ${pipeline.name}`}>
            <NameForm
              submitLabel="Add stage"
              kinds={kinds}
              clear
              save={(name, kind) =>
                upsertStage({ client_id: clientId, pipeline_id: pipeline.id, key: keyFromName(name, stages.map((s) => s.key)), name, kind: kind as StageKind })
              }
            />
          </Collapsible>
        </div>
      )}
    </section>
  );
}

// A stage's ⋮ and its delete question (one dialog per stage, opened from the menu; it gives focus back to ⋮ on Cancel).
function StageMenu({ stage, index, count, id, onRename, onMove, onDeleted }: {
  stage: StageRow; index: number; count: number; id: string; onRename: () => void; onMove: (by: -1 | 1) => void; onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <RowMenu
        id={id}
        label={`More actions for stage ${stage.name}`}
        items={[
          { label: "Rename", opens: true, run: onRename },
          { label: "Move up", disabled: index === 0, run: () => onMove(-1) },
          { label: "Move down", disabled: index === count - 1, run: () => onMove(1) },
          { label: "Delete stage", destructive: true, opens: true, run: () => dialog.current?.showModal() },
        ]}
      />
      <DeleteStageDialog stageId={stage.id} name={stage.name} dialogRef={dialog} onDeleted={onDeleted} />
    </>
  );
}

// The rename form under its row: a named region, focus to the name field when it opens; Close, or the form's own save, closes it.
function FormPanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus(), []); // once, as it opens
  return (
    <div
      ref={box}
      role="region"
      aria-label={title}
      className="mb-3 flex flex-col gap-2 rounded-md border bg-surface-2 p-4 [li_&]:mx-2"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold">{title}</p>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <CloseProvider close={onClose}>{children}</CloseProvider>
    </div>
  );
}

// Fix round 1 (N3): the page's own header row: the sentence on the left and, for owners and admins, Add pipeline on the right (as the mock),
// which opens its form under the row; Close or a save gives focus back to the button.
export function PipelinesHeader({ clientId, takenKeys, readOnly, children }: { clientId: number; takenKeys: string[]; readOnly: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    queueMicrotask(() => button.current?.focus());
  };
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <p className="max-w-[70ch] text-sm text-muted-foreground">{children}</p>
        {!readOnly && (
          <Button ref={button} type="button" variant="outline" aria-expanded={open} aria-controls="add-pipeline-panel" onClick={() => (open ? close() : setOpen(true))}>
            <Plus aria-hidden="true" />
            Add pipeline
          </Button>
        )}
      </div>
      <div id="add-pipeline-panel" hidden={!open}>
        {open && (
          <FormPanel title="Add pipeline" onClose={close}>
            <NameForm submitLabel="Add pipeline" clear save={(name) => upsertPipeline({ client_id: clientId, key: keyFromName(name, takenKeys), name })} />
          </FormPanel>
        )}
      </div>
    </div>
  );
}
