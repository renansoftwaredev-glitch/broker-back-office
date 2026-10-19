"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { ContactPicker, type PickedContact } from "@/components/contact-picker";
import { InvoiceEditor } from "@/components/invoice-editor";
import { Button } from "@/components/ui/button";
import type { ContactListRow } from "@/lib/contacts/search";

// Payments' New invoice (Task 98-2e): first choose who it is for (the contact search, in a dialog), then the same invoice editor the
// contact page opens. Nothing new is stored here: the editor saves the draft with the existing actions. On a phone the button is pinned.
export function NewInvoiceButton({ clientId, statusOnly }: { clientId: number; statusOnly: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<PickedContact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ContactListRow | null>(null);
  const [done, setDone] = useState("");

  function onContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (picked?.kind !== "contact") return setError("Choose who the invoice is for.");
    dialog.current?.close(); // focus goes back to New invoice, which the editor then gives back to as well
    setPicking(false);
    setEditing(picked.row);
  }

  return (
    <>
      <div className="flex flex-col items-end gap-1">
        <Button
          ref={opener}
          type="button"
          data-pinned-bar
          className="max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md"
          onClick={() => {
            setDone("");
            setPicked(null);
            setError(null);
            setPicking(true);
            queueMicrotask(() => {
              dialog.current?.showModal();
              dialog.current?.querySelector<HTMLElement>("#picker-q")?.focus(); // the dialog opens on the contact search
            });
          }}
        >
          <Plus aria-hidden="true" />
          New invoice
        </Button>
        <p role="status" className="text-sm empty:sr-only">{done}</p>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="new-invoice-title"
        onClose={() => setPicking(false)}
        className="m-auto max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)] max-md:max-w-[calc(100vw-2rem)] max-md:p-4"
      >
        {picking && (
          <form method="post" onSubmit={onContinue} noValidate className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="new-invoice-title" className="section-title">New invoice</h2>
                <p className="meta">Who is it for? Then add what they are paying for.</p>
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={() => dialog.current?.close()}>
                <X aria-hidden="true" />
              </Button>
            </div>
            <ContactPicker clientId={clientId} error={error} onPick={(p) => (setPicked(p), setError(null))} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Continue</Button>
              <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </dialog>
      {editing && (
        <InvoiceEditor
          clientId={clientId}
          contactId={editing.id}
          contactName={editing.name}
          opportunityId={null}
          hasPhone={editing.phone.trim() !== ""}
          statusOnly={statusOnly}
          onClose={(words) => {
            setEditing(null);
            if (words) {
              setDone(words);
              router.refresh();
            }
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </>
  );
}
