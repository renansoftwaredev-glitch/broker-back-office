"use client";

import { useEffect, useRef, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { readUnscanned } from "@/lib/actions/grant-documents";

// "Read it anyway" (spec §7.2, §11; F3): a file no scanner has checked is read for facts only after a person chooses it, and the choice is
// recorded with their name. The button asks first in a modal <dialog> that says the file has not been scanned for malware (focus stays
// in it, Escape closes it, and Cancel gives focus back to the button). Once chosen, `onDone` gives the focus to the document's row, since
// this button then goes, possibly before the answer is in (the refreshed page comes with it), so it is called here, never on close (T11-k:
// the focus never drops to the page).
export function ReadUnscannedButton({ workspaceId, documentId, name, onDone }: { workspaceId: number; documentId: number; name: string; onDone: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { busy, error, submit } = useSubmit();
  const titleId = `read-anyway-${documentId}-title`;
  // opened once per press (an inline ref would open it again on the re-render after the answer, once closed). Cancel takes the focus after
  // showModal (grants Task 12 fix round 1, M4): React writes no autofocus attribute, so the dialog would otherwise focus its first button.
  useEffect(() => {
    if (open && !dialog.current?.open) {
      dialog.current?.showModal();
      cancel.current?.focus();
    }
  }, [open]);

  async function choose() {
    if ((await submit(() => readUnscanned({ workspace_id: workspaceId, document_id: documentId }))) === null) return;
    dialog.current?.close(); // null once the refreshed page took this button away
    onDone();
  }

  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(true)} aria-label={`Read it anyway: ${name}`}>
        Read it anyway
      </Button>
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          aria-describedby={`${titleId}-body`}
          onClose={() => setOpen(false)}
          className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
        >
          <h2 id={titleId} className="section-title break-words">
            Read {name} anyway?
          </h2>
          <div id={`${titleId}-body`} className="mt-3 flex flex-col gap-2 text-sm">
            <p>This file has not been scanned for malware. No scanner is connected yet, so no file is checked.</p>
            <p className="text-muted-foreground">
              Its text is read on the server to find facts; nothing in it is run. Your choice is recorded with your name. Open the file in your
              own software only if you trust where it came from.
            </p>
          </div>
          <FocusedError id={`${titleId}-error`} message={error} />
          <div className="mt-5 flex justify-end gap-2">
            <Button ref={cancel} type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="button" focusableWhenDisabled disabled={busy} onClick={() => void choose()}>
              {busy ? "Recording…" : "Read it anyway"}
            </Button>
          </div>
        </dialog>
      )}
    </>
  );
}
