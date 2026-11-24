"use client";

import { type FormEvent, useId } from "react";
import { FocusedError } from "@/components/focused-error";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { recordDisclosure, reviewDisclosure } from "@/lib/actions/grant-programs";
import { DISCLOSURE_TEXT, TOLD_HOW } from "@/lib/grants/discovery/services";

// Phase 3 Task 47 (spec §12.6, §13.2 step 5): the client is told this grant may pay for our services, in DISCLOSURE_TEXT's words, then a second
// person reviews the record before the grant is discussed with them. The database checks who may do each (GR038 for the recorder reviewing
// their own record, unless the agency has one member only, who then says how they checked it in the note).

/** Read the words to the client, then record who was told, how and the day, with a customer's document that shows it if there is one. */
export function RecordDisclosureForm({ clientId, applicationId, today, documents }: {
  clientId: number;
  applicationId: number;
  /** the client's day, YYYY-MM-DD: the latest day that can be chosen */
  today: string;
  documents: readonly { id: number; label: string }[];
}) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(`${id}-${key}`) ?? "");
    await submit(() => recordDisclosure({
      client_id: clientId, application_id: applicationId, client_person_name: text("name"), told_how: text("how") as keyof typeof TOLD_HOW,
      told_on: text("day"), evidence_document_id: Number(text("evidence")) || null,
    }));
  }

  return (
    <form ref={formRef} aria-label="Record the disclosure" onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate
      className="flex max-w-2xl flex-col gap-3">
      <figure className="flex flex-col gap-1.5">
        <figcaption className="text-sm font-medium">Read this to the client, word for word</figcaption>
        <blockquote className="max-w-[70ch] rounded-lg border bg-muted px-4 py-3 text-sm leading-relaxed">{DISCLOSURE_TEXT}</blockquote>
      </figure>
      <TextField label="Who at the client was told" id={`${id}-name`} maxLength={200} autoComplete="off" error={fieldErrors.client_person_name}
        hint="Their name. No ID or card numbers." />
      <SelectField label="How they were told" id={`${id}-how`} defaultValue="phone" error={fieldErrors.told_how}>
        {Object.entries(TOLD_HOW).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
      </SelectField>
      <TextField label="The day they were told" id={`${id}-day`} type="date" max={today} defaultValue={today} error={fieldErrors.told_on} />
      <SelectField label="Evidence (optional)" id={`${id}-evidence`} defaultValue="" error={fieldErrors.evidence_document_id}
        hint="A document of this customer's that shows it, such as a signed copy or the email.">
        <option value="">None</option>
        {documents.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </SelectField>
      <FocusedError id={`${id}-error`} message={error} />
      {/* outline: the guide's current step is the page's one primary action, and it leads here */}
      <Button type="submit" variant="outline" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Recording…" : "Record that the client was told"}</Button>
    </form>
  );
}

/** The second person's review: anyone on the workspace but the person who recorded it, or the agency's only member with a note. */
export function ReviewDisclosureForm({ clientId, disclosureId }: { clientId: number; disclosureId: number }) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    await submit(() => reviewDisclosure({ client_id: clientId, disclosure_id: disclosureId, note: String(new FormData(event.currentTarget).get(`${id}-note`) ?? "") }));
  }

  return (
    <form ref={formRef} aria-label="Review the disclosure" onSubmit={(event) => void onSubmit(event)} noValidate className="flex max-w-2xl flex-col gap-3">
      <TextAreaField label="How you checked it (optional)" id={`${id}-note`} maxLength={1000} error={fieldErrors.note}
        hint="Required only when you are your agency's only member: say how you checked that the client was told." />
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" variant="outline" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Reviewing…" : "Mark reviewed"}</Button>
    </form>
  );
}
