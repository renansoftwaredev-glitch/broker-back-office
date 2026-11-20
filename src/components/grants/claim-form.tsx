"use client";

import { type FormEvent, useId, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { addClaim, removeClaim } from "@/lib/actions/grant-briefs";
import type { RefKind } from "@/lib/grants/research/claims";

type Option = { kind: RefKind; id: number; text: string };
const LABELS = [
  ["verified_fact", "Verified fact"], ["official_requirement", "Official requirement"], ["reasonable_analysis", "Analysis, not a published rule"],
  ["missing_evidence", "Missing evidence"],
] as const;

// "Add a statement" (spec §10.4): staff add a statement to a ready brief, with its section, its label and what it rests on (up to 10: the
// funder's statements, the customer's confirmed facts, the brief's own statements). The database holds it to its label and to the numbers
// of the rule or statement it cites (GR031), and refuses a promise or odds (GR044); each refusal shows on its field. A missing-evidence
// statement says what is missing. Only code writes a pattern, so that label is not offered.
export function ClaimForm({ briefId, sections, groups }: {
  briefId: number;
  sections: readonly { key: string; title: string }[];
  groups: readonly { title: string; options: readonly Option[] }[];
}) {
  const id = useId();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [label, setLabel] = useState<string>("reasonable_analysis");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const refs = form.getAll("ref").map((v) => {
      const [kind, ref] = String(v).split(":");
      return { kind: kind as RefKind, id: Number(ref) };
    });
    const saved = await submit(() => addClaim({
      brief_id: briefId, section: String(form.get(`${id}-section`)) as never, claim_type: label as never, text: String(form.get(`${id}-text`) ?? ""),
      needed_other: label === "missing_evidence" ? String(form.get(`${id}-needed`) ?? "") : null, refs,
    }));
    if (saved) {
      formRef.current?.reset();
      close();
    }
  }

  return (
    <form ref={formRef} aria-label="Add a statement" onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      <SelectField label="Section" id={`${id}-section`} defaultValue="strengths" error={fieldErrors.section}>
        {sections.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}
      </SelectField>
      <SelectField label="Label" id={`${id}-label`} value={label} onChange={(event) => setLabel(event.target.value)} error={fieldErrors.claim_type}
        hint="A verified fact rests on a confirmed fact; an official requirement on the funder's statement; an analysis on another statement.">
        {LABELS.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
      </SelectField>
      <TextAreaField label="Statement (required)" id={`${id}-text`} maxLength={600} error={fieldErrors.text}
        hint="Plain words. Write a number only as the rule or statement it rests on writes it. No promise of an award." />
      {label === "missing_evidence" && <TextField label="What is missing (required)" id={`${id}-needed`} maxLength={300} error={fieldErrors.needed_other} />}
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={fieldErrors.refs ? `${id}-refs-error` : undefined}>
        <legend className="text-sm font-medium">What it rests on (up to 10)</legend>
        {groups.filter((g) => g.options.length > 0).map((g) => (
          <div key={g.title} className="flex min-w-0 flex-col gap-1">
            <p className="text-sm text-muted-foreground">{g.title}</p>
            {g.options.map((o) => (
              <label key={`${o.kind}:${o.id}`} className="flex min-h-6 items-start gap-2 text-sm">
                <input type="checkbox" name="ref" value={`${o.kind}:${o.id}`} className="mt-0.5 size-4 shrink-0 accent-primary" />
                <span className="[overflow-wrap:anywhere]">{o.text}</span>
              </label>
            ))}
          </div>
        ))}
        <FormError id={`${id}-refs-error`} message={fieldErrors.refs ?? null} />
      </fieldset>
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" variant="outline" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Adding…" : "Add the statement"}</Button>
    </form>
  );
}

// "Remove" one statement of a ready brief, with why; the statements built on it go with it (the database's chain).
export function RemoveClaimForm({ claimId, text }: { claimId: number; text: string }) {
  const id = useId();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const note = String(new FormData(event.currentTarget).get(`${id}-note`) ?? "");
    if (await submit(() => removeClaim({ claim_id: claimId, note }))) close();
  }

  return (
    <form ref={formRef} aria-label={`Remove: ${text}`} onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      <TextAreaField label="Why it is removed (required)" id={`${id}-note`} maxLength={1000} error={fieldErrors.note}
        hint="Statements built on this one are removed with it." />
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" variant="outline" size="sm" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Removing…" : "Remove the statement"}</Button>
    </form>
  );
}
