"use client";

import { type FormEvent, useId, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { addSignoff } from "@/lib/actions/grant-briefs";
import type { ProfessionalTrigger } from "@/lib/grants/research/needs";

// A sign-off (spec §4.7, §13.2 steps 8 and 9): who confirmed it, their role, and how (a note of 10 to 1,000 characters). For the client's
// confirmations (`stepKey` objectives, budget or evidence:<claim id>, a missing item the client accepted) that is all. For the professional
// step, the points it covers are ticked one by one; a grant professional's review, or, for an owner or admin only (`admin`), a waiver, which
// must tick every point. The database checks each of these again (GR040).
export function SignoffForm({ applicationId, stepKey, name, points = [], admin = false }: {
  applicationId: number;
  stepKey: string;
  name: string;
  points?: readonly { key: string; text: string }[];
  admin?: boolean;
}) {
  const id = useId();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const professional = stepKey === "professional";
  const [kind, setKind] = useState<"professional_reviewed" | "professional_waived">("professional_reviewed");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(`${id}-${key}`) ?? "");
    const saved = await submit(() => addSignoff({
      application_id: applicationId, step_key: stepKey, kind: professional ? kind : "client_confirmed",
      person_name: text("name"), person_role: text("role"), note: text("note"), points_acknowledged: form.getAll("point").map(String) as ProfessionalTrigger[],
    }));
    if (saved) close();
  }

  return (
    <form ref={formRef} aria-label={name} onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      {professional && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">What is recorded</legend>
          <label className="flex min-h-6 items-start gap-2 text-sm">
            <input type="radio" name={`${id}-kind`} checked={kind === "professional_reviewed"} onChange={() => setKind("professional_reviewed")} className="mt-0.5 size-4 shrink-0 accent-primary" />
            A grant professional reviewed the points ticked below
          </label>
          {admin && (
            <label className="flex min-h-6 items-start gap-2 text-sm">
              <input type="radio" name={`${id}-kind`} checked={kind === "professional_waived"} onChange={() => setKind("professional_waived")} className="mt-0.5 size-4 shrink-0 accent-primary" />
              <span>Waive the review: no grant professional reads it. Tick every point to say you know each one. The brief then reads Not reviewed by a grant professional.</span>
            </label>
          )}
        </fieldset>
      )}
      {professional && (
        <fieldset className="flex flex-col gap-1.5" aria-describedby={fieldErrors.points_acknowledged ? `${id}-points-error` : undefined}>
          <legend className="text-sm font-medium">Points covered</legend>
          {points.map((p) => (
            <label key={p.key} className="flex min-h-6 items-start gap-2 text-sm">
              <input type="checkbox" name="point" value={p.key} className="mt-0.5 size-4 shrink-0 accent-primary" />
              <span>{p.text}</span>
            </label>
          ))}
          <FormError id={`${id}-points-error`} message={fieldErrors.points_acknowledged ?? null} />
        </fieldset>
      )}
      <TextField label="Who confirmed it" id={`${id}-name`} maxLength={200} error={fieldErrors.person_name} autoComplete="off" />
      <TextField label="Their role" id={`${id}-role`} maxLength={200} error={fieldErrors.person_role} autoComplete="off"
        hint={professional ? "The reviewer's credential, or your own role for a waiver." : "The client contact's title."} />
      <TextAreaField label="How it was confirmed (required)" id={`${id}-note`} maxLength={1000} error={fieldErrors.note}
        hint="For example: read to the owner on a call, or approved by email. No ID or card numbers." />
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" variant="outline" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Recording…" : "Record it"}</Button>
    </form>
  );
}
