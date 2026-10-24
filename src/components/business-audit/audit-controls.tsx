"use client";

import { RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { deleteBusinessAudit, dismissAuditFinding } from "@/lib/actions/business-audits";

// The audit page's controls (Audit Task 8): Dismiss a finding with the reason it is wrong, open a dismissed one again, the page reading its
// checks again while any still run, and Delete audit for owners and admins.

const REFRESH_MS = 10_000; // [A] how often the page reads its checks again while any is waiting to run or running (plan Task 8)

/** While checks run, the page reads again every 10 s. It reads only the audit's own rows: nothing billable (refresh §T8). */
export function AuditRefresh({ running }: { running: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, router]);
  return null;
}

/** "Dismiss", then the reason (3 to 300 characters) and Dismiss again; Cancel closes it. */
export function DismissFinding({ clientId, findingId, sentence }: { clientId: number; findingId: number; sentence: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = useId();

  // the reason field takes focus when the form opens; Dismiss takes it back when Cancel closes it
  useEffect(() => {
    if (open) formRef.current?.querySelector("input")?.focus();
    else if (closing.current) opener.current?.focus();
    closing.current = false;
  }, [open, formRef]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get(`${id}-reason`) ?? "");
    if (!(await submit(() => dismissAuditFinding({ clientId, findingId, reason, dismiss: true })))) return;
    router.refresh();
  }

  if (!open) {
    return (
      <div>
        <Button ref={opener} type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Dismiss: ${sentence}`}>
          <X aria-hidden="true" />Dismiss
        </Button>
      </div>
    );
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2 border-t border-dashed pt-3">
      <TextField
        label="Why is this wrong?"
        id={`${id}-reason`}
        autoComplete="off"
        maxLength={300}
        hint="3 to 300 characters. The reason stays with the audit."
        error={fieldErrors.reason ?? null}
      />
      <FormError id={`${id}-error`} message={error && !fieldErrors.reason ? error : null} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>Dismiss</Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            closing.current = true;
            setOpen(false);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A dismissed finding back on the list. */
export function ReopenFinding({ clientId, findingId, sentence }: { clientId: number; findingId: number; sentence: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function reopen() {
    if (await submit(() => dismissAuditFinding({ clientId, findingId, reason: "", dismiss: false }))) router.refresh();
  }
  return (
    <div className="flex flex-col gap-1">
      <div>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={reopen} aria-label={`Open again: ${sentence}`}>
          <RotateCcw aria-hidden="true" />Open again
        </Button>
      </div>
      <FormError id={`reopen-${findingId}-error`} message={error} />
    </div>
  );
}

/** The page's ⋮ for owners and admins: Delete audit, after a question. */
export function DeleteAudit({ clientId, auditId, company }: { clientId: number; auditId: number; company: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { busy, error, submit } = useSubmit();
  async function onDelete() {
    if (!(await submit(() => deleteBusinessAudit({ clientId, auditId }), true))) return;
    router.push(`/clients/${clientId}/business-audits`);
  }
  return (
    <>
      <RowMenu label="More actions for this audit" items={[{ label: "Delete audit", destructive: true, opens: true, run: () => dialog.current?.showModal() }]} />
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">Delete the audit of {company}?</h2>
        {/* fix round 1, M9: stored screenshot files are removed by the retention pass (Task 15), not by the delete */}
        <p className="mt-2 text-sm">Its checks, findings and proof go now, and any screenshot files it saved leave storage within two days. The company and its deal stay.</p>
        <FormError id="delete-audit-error" message={error} />
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}>Delete audit</Button>
        </div>
      </dialog>
    </>
  );
}
