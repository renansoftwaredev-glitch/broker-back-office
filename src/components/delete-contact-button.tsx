"use client";

import { useRouter } from "next/navigation";
import type { RefObject } from "react";
import { FormError } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { deleteContact } from "@/lib/actions/contacts";

// Deleting is permanent, so it asks first. A modal <dialog> traps focus, closes on Escape and hands focus back to what opened it (the
// page header's ⋮, Task 98-2b: Delete contact is in its menu, never a button of its own on the page).
export function DeleteContactDialog({ dialog, clientId, contactId, name }: { dialog: RefObject<HTMLDialogElement | null>; clientId: number; contactId: number; name: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();

  async function onDelete() {
    if (await submit(() => deleteContact(contactId), true)) router.push(`/clients/${clientId}/contacts`);
  }

  return (
    <dialog
        ref={dialog}
        aria-labelledby="delete-title"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id="delete-title" className="section-title">Delete {name}?</h2>
        <p className="mt-2">Their notes, tasks and consent history are deleted too. This cannot be undone.</p>
        <div className="mt-2">
          <FormError id="delete-error" message={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}>
            Delete contact
          </Button>
        </div>
      </dialog>
  );
}
