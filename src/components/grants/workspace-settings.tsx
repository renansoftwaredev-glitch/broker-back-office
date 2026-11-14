"use client";

import { type FormEvent, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { archiveWorkspace, setPrimaryContact, setWorkspaceStaff, unarchiveWorkspace } from "@/lib/actions/grant-workspaces";
import { type StaffOption, StaffChoices } from "./add-customer-form";

// The overview's controls for owners and admins (spec §9.1, ruling T9-a): who works on the workspace, its primary contact (a contact of
// its company) and archiving. Each saves on its own and says what happened; the database refuses anyone else and an archived workspace.

export function StaffForm({ workspaceId, staff, chosen }: { workspaceId: number; staff: StaffOption[]; chosen: string[] }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");
  if (staff.length === 0) return <StaffChoices staff={staff} />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const people = new FormData(event.currentTarget).getAll("staff").map(String);
    setDone("");
    if (await submit(() => setWorkspaceStaff({ workspace_id: workspaceId, staff: people }))) setDone("Saved. Anyone newly ticked is told.");
  }
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <StaffChoices staff={staff} chosen={chosen} error={Object.values(fieldErrors)[0]} />
      <FormError id="staff-form-error" message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={busy}>
          {busy ? "Saving…" : "Save staff"}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">{done}</p>
      </div>
    </form>
  );
}

export function PrimaryContactForm({ workspaceId, contacts, current }: { workspaceId: number; contacts: { id: number; name: string }[]; current: number | null }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("contact_id") ?? "");
    setDone("");
    if (await submit(() => setPrimaryContact({ workspace_id: workspaceId, contact_id: value ? Number(value) : null }))) setDone("Saved.");
  }
  // a contact that left the company is not offered again: the list then starts on "No primary contact" (the overview says why)
  const offered = contacts.some((c) => c.id === current);
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <SelectField
        label="Primary contact"
        id="contact_id"
        defaultValue={offered ? String(current) : ""}
        hint="Tasks about this customer's grants go to this person. Only the company's own contacts are offered."
        error={fieldErrors.contact_id}
      >
        {contacts.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value="">No primary contact</option>
      </SelectField>
      <FormError id="contact-form-error" message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={busy}>
          {busy ? "Saving…" : "Save primary contact"}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">{done}</p>
      </div>
    </form>
  );
}

// Two steps, inline: Archive workspace, then the question with Archive and Keep it.
export function ArchiveControl({ workspaceId, company }: { workspaceId: number; company: string }) {
  const { busy, error, submit } = useSubmit();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <div>
        <Button type="button" variant="outline" onClick={() => setAsking(true)}>
          Archive workspace
        </Button>
      </div>
    );
  }
  return (
    <div role="group" aria-labelledby="archive-question" className="flex flex-col gap-3">
      <p id="archive-question" className="text-sm">
        Archive {company}&apos;s workspace? Its facts and documents are kept and can still be read; nothing in it changes until an owner or admin
        restores it.
      </p>
      <FormError id="archive-error" message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" disabled={busy} onClick={() => submit(() => archiveWorkspace({ workspace_id: workspaceId }))}>
          {busy ? "Archiving…" : "Archive"}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

export function RestoreButton({ workspaceId }: { workspaceId: number }) {
  const { busy, error, submit } = useSubmit();
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button type="button" variant="outline" disabled={busy} onClick={() => submit(() => unarchiveWorkspace({ workspace_id: workspaceId }))}>
          {busy ? "Restoring…" : "Restore workspace"}
        </Button>
      </div>
      <FormError id="restore-error" message={error} />
    </div>
  );
}
