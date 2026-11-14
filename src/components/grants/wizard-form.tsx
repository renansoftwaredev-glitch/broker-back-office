"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { saveWizardStep } from "@/lib/actions/grant-facts";
import { FACT_CATALOGUE, type FactKey, type WizardStep } from "@/lib/grants/facts";
import { readAnswer } from "@/lib/grants/wizard";
import { FactField } from "./fact-field";

// A saved answer: its form text (formValues), whether its fact is confirmed, and one line on where it came from or who confirmed it.
export type SavedAnswer = { form: Record<string, string>; confirmed: boolean; line: string };

// One onboarding step (grant spec §9.2, ruling T10-a): every question of the step with the saved answer in it, a Confirmed box with the note
// that says how it was checked, and Save and continue, which saves the changed answers (the action compares them with the saved facts) and
// opens the next step. A refusal stays here: the field it names takes the focus.
export function WizardForm({ workspaceId, step, keys, saved, next, archived }: {
  workspaceId: number;
  step: WizardStep;
  keys: FactKey[];
  saved: Partial<Record<FactKey, SavedAnswer>>;
  next: { href: string; words: string };
  archived: boolean;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const get = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" ? value : "";
    };
    const answers = Object.fromEntries(keys.map((key) => [key, { value: readAnswer(key, get), confirmed: form.get(`${key}.confirmed`) === "on", note: get(`${key}.note`) }]));
    if (await submit(() => saveWizardStep({ workspace_id: workspaceId, step, answers }), true)) router.push(next.href);
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <fieldset disabled={archived} className="flex max-w-2xl min-w-0 flex-col">
        <legend className="sr-only">The questions of this step</legend>
        {keys.map((key) => (
          <FactAnswer key={key} factKey={key} saved={saved[key] ?? null} errors={fieldErrors} />
        ))}
      </fieldset>
      {/* a field error is said at its field; only a refusal of the whole step is said here */}
      <FocusedError id="wizard-error" message={Object.keys(fieldErrors).length > 0 ? null : error} />
      {!archived && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" focusableWhenDisabled disabled={busy}>
            {busy ? "Saving…" : next.words}
          </Button>
          <p className="text-sm text-muted-foreground">Only changed answers are saved. A blank question is skipped.</p>
        </div>
      )}
    </form>
  );
}

// One question. Confirmed shows once it has an answer (saved or typed), unless its fact is confirmed already. The note shows once
// Confirmed is ticked, and once a saved answer is changed: the change replaces the saved fact and is recorded as confirmed by the person
// who made it (grant_fact_edit), so it needs the note too.
function FactAnswer({ factKey, saved, errors }: { factKey: FactKey; saved: SavedAnswer | null; errors: Record<string, string> }) {
  const [ticked, setTicked] = useState(false);
  const [changed, setChanged] = useState(false);
  const { label } = FACT_CATALOGUE[factKey];
  const note = `${factKey}.note`;
  const box = `${factKey}.confirmed`;
  const editing = saved !== null && changed;

  return (
    <div
      className="flex min-w-0 flex-col gap-2.5 border-b py-5 first:pt-0 last:border-b-0 last:pb-0"
      onChange={(event) => {
        const { name } = event.target as HTMLInputElement;
        if (name !== note && name !== box) setChanged(true);
      }}
    >
      <FactField factKey={factKey} values={saved?.form ?? {}} error={errors[factKey]} />
      {saved && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <Chip tone={saved.confirmed ? "success" : "warning"}>{saved.confirmed ? "Confirmed" : "Not confirmed"}</Chip>
          <span className="min-w-0 [overflow-wrap:anywhere]">{saved.line}</span>
        </p>
      )}
      {/* a question with no answer has nothing to confirm */}
      {!saved?.confirmed && (saved !== null || changed) && (
        <label className="flex min-h-8 w-fit items-center gap-2 text-sm">
          <input type="checkbox" id={box} name={box} checked={ticked} onChange={(event) => setTicked(event.target.checked)} aria-label={`Confirmed: ${label}`} className="size-4 shrink-0" />
          Confirmed
        </label>
      )}
      {(ticked || editing || Boolean(errors[note])) && (
        <TextField
          label={`How you checked it: ${label}`}
          id={note}
          autoComplete="off"
          maxLength={500}
          error={errors[note]}
          hint={editing ? "You changed a saved answer. The new one replaces it and counts as confirmed by you." : "Such as: checked against the 2025 tax return."}
        />
      )}
    </div>
  );
}
