"use client";

import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { recordConsent } from "@/lib/actions/grant-documents";
import { CONSENT_PURPOSE, type ConsentKind } from "@/lib/grants/documents";

type Choice = { id: number; label: string };

// Phase 3 Task 39 (spec §4.8, §15.9; ruling T39-g): the client's signed permission for reviewer comments or a past application: who signed
// it, their role, the day, what it covers (future applications, or one of this customer's applications when there is one), the signed form
// (another of this customer's documents), and the one tick the kind needs. The database checks each of these again (GR052). Its button is
// the form's own, not the page's primary action (the upload stays that).
const WORDS: Record<ConsentKind, { why: string; tick: string }> = {
  reviewer_feedback: {
    why: "Reviewer comments are kept and not read. Record the client's signed permission now; reading them is not switched on yet.",
    tick: "The client received these comments as the applicant, not as a reviewer.",
  },
  past_application: {
    why: "A past application is used as this customer's own example only with the client's signed permission, and only for what it covers.",
    tick: "The client was the applicant on this application.",
  },
};

export function ConsentForm({ workspaceId, documentId, kind, name, documents, applications, onDone }: {
  workspaceId: number;
  documentId: number;
  kind: ConsentKind;
  name: string;
  documents: readonly Choice[]; // this customer's other documents, one of which is the signed form
  applications: readonly Choice[];
  onDone: () => void;
}) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [scope, setScope] = useState<"future_applications" | "this_application">("future_applications");
  const words = WORDS[kind];

  if (documents.length === 0) {
    return <p className="max-w-[65ch] text-sm text-muted-foreground">{words.why} Upload the signed permission form to this customer&apos;s documents first, then record it here.</p>;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(`${id}-${key}`) ?? "");
    const saved = await submit(() => recordConsent({
      workspace_id: workspaceId, document_id: documentId, purpose: CONSENT_PURPOSE[kind], scope,
      application_id: scope === "this_application" ? Number(text("application")) || null : null,
      signer_name: text("name"), signer_role: text("role"), signed_on: text("signed"),
      applicant_not_reviewer: form.get(`${id}-applicant`) === "on",
      evidence_document_id: Number(text("evidence")),
    }));
    if (saved) onDone();
  }

  return (
    <form ref={formRef} aria-label={`The client's signed permission: ${name}`} onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate
      className="flex max-w-2xl flex-col gap-3">
      <p className="max-w-[65ch] text-sm text-muted-foreground">{words.why}</p>
      <TextField label="Who signed it" id={`${id}-name`} maxLength={200} error={fieldErrors.signer_name} autoComplete="off" />
      <TextField label="Their role" id={`${id}-role`} maxLength={200} error={fieldErrors.signer_role} autoComplete="off" hint="For example: owner, or executive director." />
      <TextField label="Signed on" id={`${id}-signed`} type="date" error={fieldErrors.signed_on} />
      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-sm font-medium">What it covers</legend>
        <label className="flex min-h-6 items-start gap-2 text-sm">
          <input type="radio" name={`${id}-scope`} checked={scope === "future_applications"} onChange={() => setScope("future_applications")} className="mt-0.5 size-4 shrink-0 accent-primary" />
          Future applications
        </label>
        {applications.length > 0 && (
          <label className="flex min-h-6 items-start gap-2 text-sm">
            <input type="radio" name={`${id}-scope`} checked={scope === "this_application"} onChange={() => setScope("this_application")} className="mt-0.5 size-4 shrink-0 accent-primary" />
            This application only
          </label>
        )}
      </fieldset>
      {scope === "this_application" && (
        <SelectField label="Which application" id={`${id}-application`} defaultValue="" error={fieldErrors.application_id}>
          <option value="" disabled>Choose an application</option>
          {applications.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </SelectField>
      )}
      <SelectField label="The client's signed permission form" id={`${id}-evidence`} defaultValue="" error={fieldErrors.evidence_document_id}
        hint="Upload it to this customer's documents first if it is not listed.">
        <option value="" disabled>Choose a document</option>
        {documents.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </SelectField>
      <div className="flex flex-col gap-1.5">
        <label className="flex min-h-6 items-start gap-2 text-sm">
          <input type="checkbox" name={`${id}-applicant`} aria-invalid={fieldErrors.applicant_not_reviewer ? true : undefined}
            aria-describedby={fieldErrors.applicant_not_reviewer ? `${id}-applicant-error` : undefined} className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span>{words.tick}</span>
        </label>
        <FormError id={`${id}-applicant-error`} message={fieldErrors.applicant_not_reviewer ?? null} />
      </div>
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" variant="outline" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Recording…" : "Record permission"}</Button>
    </form>
  );
}
