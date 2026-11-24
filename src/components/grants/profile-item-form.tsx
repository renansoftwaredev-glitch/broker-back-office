"use client";

import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { SelectField, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { addProfileItem } from "@/lib/actions/grant-research";
import { PART_LABELS, type ProfilePart } from "@/lib/grants/research/claims";

const PARTS = (Object.keys(PART_LABELS) as ProfilePart[]).filter((p) => p !== "historical_award"); // award patterns are computed, never typed

// "Add a missed statement" (spec §8.3 step 2): a sentence the research missed, pasted from one of the official documents whose text is stored,
// with what it is about. The words must be the document's own (GR031 names a changed word); the statement is your agency's, and the review
// is saved again before approval.
export function ProfileItemForm({ clientId, profileId, documents }: { clientId: number; profileId: number; documents: readonly { id: number; title: string }[] }) {
  const uid = useId();
  const id = (field: string) => `${uid}${field}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (field: string) => String(form.get(id(field)) ?? "");
    setDone("");
    const added = await submit(() =>
      addProfileItem({ client_id: clientId, profile_id: profileId, document_id: Number(get("document")), part: get("part") as ProfilePart, quote: get("quote") }));
    if (added) {
      formRef.current?.reset();
      setDone("Added. Save the review again before it is approved.");
    }
  }

  if (documents.length === 0) return <p className="text-sm text-muted-foreground">No official document with stored text is read yet, so nothing can be quoted.</p>;
  return (
    <form ref={formRef} aria-label="Add a missed statement" onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-4">
      {/* Task 42a (Gate 3C I-6): statements are shared research, seen on every customer's work for this grant (GR053 guards it) */}
      <p className="text-sm text-muted-foreground">Write only what the funder&apos;s document says, never a customer&apos;s details.</p>
      <SelectField label="The official document that says it" id={id("document")} error={fieldErrors.document_id}>
        {documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
      </SelectField>
      <SelectField label="What it is about" id={id("part")} error={fieldErrors.part} defaultValue="">
        <option value="" disabled>Choose one</option>
        {PARTS.map((p) => <option key={p} value={p}>{PART_LABELS[p]}</option>)}
      </SelectField>
      <TextAreaField label="The sentence, copied from the document" id={id("quote")} maxLength={600} error={fieldErrors.quote}
        hint="Copy the whole sentence exactly as the document writes it: at least 30 characters and 4 words." />
      <FocusedError id={id("error")} message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Adding…" : "Add the statement"}</Button>
        <p role="status" className="text-sm empty:sr-only">{done}</p>
      </div>
    </form>
  );
}
