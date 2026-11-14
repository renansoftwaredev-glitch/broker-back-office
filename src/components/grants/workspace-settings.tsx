"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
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

// Fix round 1 (M1, WCAG 2.4.3): archiving or restoring swaps the part of the page the pressed button sat in, so the button goes. The id of
// the control to focus once the refreshed page shows it is kept here, set before the action runs (the page can come back before the action's
// answer does), and RefocusAfterChange focuses it when it mounts again; the overview gives it a key that changes with the archived state.
// Ids: "restore-workspace" (the Restore button the archived notice shows) and "next-step-action" (the Next step's link after a restore).
let pendingFocus: string | null = null;

export function RefocusAfterChange() {
  useEffect(() => {
    const target = pendingFocus && document.getElementById(pendingFocus);
    if (!target) return;
    pendingFocus = null;
    target.focus();
  });
  return null;
}

// Two steps, inline: Archive workspace, then the question with Archive and Keep it. The question takes focus when it opens; Keep it gives
// it back to Archive workspace; a refused archive leaves it on the question, under which the reason shows.
export function ArchiveControl({ workspaceId, company }: { workspaceId: number; company: string }) {
  const { busy, error, submit } = useSubmit();
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const refocus = useRef<"opener" | "question" | null>(null);
  useEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    refocus.current = null;
    (target === "opener" ? opener.current : question.current)?.focus();
  });
  const show = (open: boolean) => {
    setAsking(open);
    refocus.current = open ? "question" : "opener";
  };

  async function archive() {
    pendingFocus = "restore-workspace";
    if (await submit(() => archiveWorkspace({ workspace_id: workspaceId }))) return;
    pendingFocus = null;
    question.current?.focus(); // the pressed button was disabled while busy, which dropped the focus
  }

  if (!asking) {
    return (
      <div>
        <Button ref={opener} type="button" variant="outline" onClick={() => show(true)}>
          Archive workspace
        </Button>
      </div>
    );
  }
  return (
    <div role="group" aria-labelledby="archive-question" className="flex flex-col gap-3">
      <p ref={question} id="archive-question" tabIndex={-1} className="text-sm focus:outline-none">
        Archive {company}&apos;s workspace? Its facts and documents are kept and can still be read; nothing in it changes until an owner or admin
        restores it.
      </p>
      <FormError id="archive-error" message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" disabled={busy} onClick={archive}>
          {busy ? "Archiving…" : "Archive"}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => show(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

// Restore, in the archived notice. After it the notice goes, and the Next step's link takes the focus.
export function RestoreButton({ workspaceId }: { workspaceId: number }) {
  const { busy, error, submit } = useSubmit();
  const button = useRef<HTMLButtonElement>(null);
  // a refused restore gives the focus back to the button once it is enabled again (it was disabled while busy, which dropped the focus)
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [busy]);

  async function restore() {
    pendingFocus = "next-step-action";
    refocus.current = true;
    if (await submit(() => unarchiveWorkspace({ workspace_id: workspaceId }))) refocus.current = false;
    else pendingFocus = null;
  }
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button ref={button} id="restore-workspace" type="button" variant="outline" disabled={busy} onClick={restore} aria-describedby={error ? "restore-error" : undefined}>
          {busy ? "Restoring…" : "Restore workspace"}
        </Button>
      </div>
      <FormError id="restore-error" message={error} />
    </div>
  );
}
