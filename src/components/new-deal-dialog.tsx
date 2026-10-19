"use client";

import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { ContactPicker, type PickedContact } from "@/components/contact-picker";
import { OpportunityForm, type StageGroup } from "@/components/opportunity-form";
import { Button } from "@/components/ui/button";
import { createContact } from "@/lib/actions/contacts";
import type { ActionResult } from "@/lib/actions/result";
import type { FieldDef } from "@/lib/fields/form";

// The board's New deal (Task 98-2d): a dialog with the contact (pick one, No contact, or a new one typed here), then the deal's own form
// (name, value, stage of this pipeline, its fields), the same createOpportunity the contact page uses. A new contact is made first with
// createContact; if the deal then fails, the contact stays and the message says so. On a phone the button is pinned to the bottom.
export function NewDealDialog({ clientId, pipeline, fields }: { clientId: number; pipeline: StageGroup; fields: FieldDef[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PickedContact | null>({ kind: "none" });
  const [pickError, setPickError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [made, setMade] = useState<string | null>(null); // the new contact saved, when the deal itself then failed

  async function contact(data: FormData): Promise<ActionResult<{ id: number | null }>> {
    const now = picked;
    setPickError(null);
    if (!now) {
      setPickError("Choose a contact, No contact, or A new contact.");
      return { ok: false, error: "Choose a contact first." };
    }
    if (now.kind === "none") return { ok: true, data: { id: null } };
    if (now.kind === "contact") return { ok: true, data: { id: now.row.id } };
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const typed = { first_name: text("nc-first_name"), last_name: text("nc-last_name"), phone: text("nc-phone"), email: text("nc-email") };
    if (!Object.values(typed).some(Boolean)) {
      setPickError("Enter the new contact's name, phone or email.");
      return { ok: false, error: "Enter the new contact's name, phone or email." };
    }
    const saved = await createContact({ client_id: clientId, ...typed });
    if (!saved.ok) {
      // the contact's own field messages, in words, under the picker (the deal form has no fields of those names)
      const words = Object.values(saved.fieldErrors ?? {}).join(" ") || saved.error;
      setPickError(`The new contact was not saved. ${words}`);
      return { ok: false, error: `The new contact was not saved. ${words}` };
    }
    // made: if the deal itself fails, a second press uses this contact instead of making another one
    const name = [typed.first_name, typed.last_name].filter(Boolean).join(" ") || typed.email || typed.phone;
    setPicked({ kind: "contact", row: { id: saved.data.id, name, email: typed.email || null, phone: typed.phone, source: null, tags: [], ownerId: null } });
    setMade(name); // shown, and locked, in the picker until the dialog closes (98-2 review M-1)
    return { ok: true, data: { id: saved.data.id } };
  }

  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };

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
            setPicked({ kind: "none" });
            setPickError(null);
            setMade(null);
            setOpen(true);
            queueMicrotask(() => {
              dialog.current?.showModal();
              dialog.current?.querySelector<HTMLElement>("#picker-q")?.focus(); // the dialog opens on the contact search
            });
          }}
        >
          <Plus aria-hidden="true" />
          New deal
        </Button>
        <p role="status" className="text-sm empty:sr-only">{done}</p>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="new-deal-title"
        onClose={() => setOpen(false)}
        className="m-auto max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)] max-md:max-w-[calc(100vw-2rem)] max-md:p-4"
      >
        {open && (
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="new-deal-title" className="section-title">New deal</h2>
                <p className="meta">It starts in {pipeline.pipeline}, in the stage you choose.</p>
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={close}>
                <X aria-hidden="true" />
              </Button>
            </div>
            <OpportunityForm
              clientId={clientId}
              fields={fields}
              create={{
                contactId: null,
                groups: [pipeline],
                picker: <ContactPicker clientId={clientId} none create made={made} error={pickError} onPick={(p) => (setPicked(p), setPickError(null))} />,
                contact,
                onCreated: (name) => {
                  close();
                  setDone(`Added ${name}.`);
                  opener.current?.focus();
                },
              }}
            />
          </div>
        )}
      </dialog>
    </>
  );
}
