"use client";

import { useRouter } from "next/navigation";
import { type RefObject, useId } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { deleteStage } from "@/lib/actions/settings";

// Deleting is permanent, so it asks first. The action refuses a stage that holds deals, or the last stage of a kind, and says why here.
// A modal <dialog> traps focus, closes on Escape and hands focus back to what opened it (the stage's ⋮, Task 98-4e); once the stage is gone,
// `onDeleted` places focus.
export function DeleteStageDialog({ stageId, name, dialogRef, onDeleted }: { stageId: number; name: string; dialogRef: RefObject<HTMLDialogElement | null>; onDeleted: () => void }) {
  const router = useRouter();
  const titleId = useId();
  const { busy, error, submit } = useSubmit();

  async function onDelete() {
    if (!(await submit(() => deleteStage(stageId)))) return;
    dialogRef.current?.close();
    onDeleted();
    router.refresh();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      <h2 id={titleId} className="section-title">Delete stage {name}?</h2>
      <p className="mt-2">A stage can be deleted only when no deals are in it. This cannot be undone.</p>
      <div className="mt-2">
        <FormError id={`${titleId}-error`} message={error} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}>
          Delete stage
        </Button>
      </div>
    </dialog>
  );
}
