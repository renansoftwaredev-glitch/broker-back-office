"use client";

import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { approveBrief } from "@/lib/actions/grant-briefs";
import { RECOMMENDATION_WORDS as OUTCOMES } from "@/lib/grants/guide/words";

export type Recommendation = keyof typeof OUTCOMES;

// "Approve" (spec §10.3, §10.4; carry 7), an owner's or admin's decision on a submitted brief. Only the recommendations this brief allows are
// offered: at or below its cap, never Proceed on test data, only Decline on a closed grant. One left out says what it would give and why it
// is not offered, so the form holds the line for Proceed too. GR036, GR040, GR006 and GR044 come back in their own words.
export function BriefApproveForm({ briefId, allowed, notOffered }: {
  briefId: number;
  allowed: readonly Recommendation[];
  notOffered: readonly { recommendation: Recommendation; why: string }[];
}) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [choice, setChoice] = useState<Recommendation | null>(allowed.length === 1 ? allowed[0]! : null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const note = String(new FormData(event.currentTarget).get(`${id}-note`) ?? "");
    await submit(() => approveBrief({ brief_id: briefId, recommendation: choice as Recommendation, note }));
  }

  return (
    <form ref={formRef} aria-label="Approve the brief" onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      <fieldset className="flex flex-col gap-2" aria-describedby={fieldErrors.recommendation ? `${id}-choice-error` : undefined}>
        <legend className="text-sm font-medium">Recommendation</legend>
        {allowed.map((r) => (
          <label key={r} className="flex min-h-6 items-start gap-2 text-sm">
            <input type="radio" name={`${id}-choice`} value={r} checked={choice === r} onChange={() => setChoice(r)} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>
              <span className="font-medium">{OUTCOMES[r].label}</span>
              <span className="block text-muted-foreground">{OUTCOMES[r].then}</span>
            </span>
          </label>
        ))}
        {notOffered.map((n) => (
          <p key={n.recommendation} className="text-sm text-muted-foreground">
            {OUTCOMES[n.recommendation].label} ({OUTCOMES[n.recommendation].then.split(":")[0]}) is not offered: {n.why}
          </p>
        ))}
        <FormError id={`${id}-choice-error`} message={fieldErrors.recommendation ?? null} />
      </fieldset>
      <TextAreaField label="Note" id={`${id}-note`} maxLength={1000} error={fieldErrors.note} hint="Why this recommendation. Kept with the brief. No promise of an award." />
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Approving…" : "Approve"}</Button>
    </form>
  );
}
