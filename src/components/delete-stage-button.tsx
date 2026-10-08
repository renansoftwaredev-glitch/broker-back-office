"use client";

import { useRouter } from "next/navigation";
import { useId, useRef } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { deleteStage } from "@/lib/actions/settings";

// Deleting is permanent, so it asks first. The action refuses a stage that holds deals, or the last stage of a kind, and says why here.
// A modal <dialog> traps focus, closes on Escape and hands focus back to the button; once the stage is gone, `onDeleted` places focus.
export function DeleteStageButton({ stageId, name, onDeleted }: { stageId: number; name: string; onDeleted: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { busy, error, submit } = useSubmit();

  async function onDelete() {
    if (!(await submit(() => deleteStage(stageId)))) return;
    dialog.current?.close();
    onDeleted();
    router.refresh();
  }

  return (
    <>
      <Button type="button" variant="destructive" size="sm" aria-label={`Delete stage ${name}`} onClick={() => dialog.current?.showModal()}>
        Delete
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id={titleId} className="section-title">Delete stage {name}?</h2>
        <p className="mt-2">A stage can be deleted only when no deals are in it. This cannot be undone.</p>
        <div className="mt-2">
          <FormError id={`${titleId}-error`} message={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}>
            Delete stage
          </Button>
        </div>
      </dialog>
    </>
  );
}
