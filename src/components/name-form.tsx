"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import type { ActionResult } from "@/lib/actions/result";

// A form for a pipeline's or a stage's name, and for a new stage's type (`kinds`). `save` sends the action.
// Once saved the page is read again and the disclosure around the form closes; `clear` also empties the form (an add form).
export function NameForm({
  submitLabel, initial = "", kinds, clear = false, save,
}: {
  submitLabel: string;
  initial?: string;
  kinds?: readonly (readonly [value: string, label: string])[];
  clear?: boolean;
  save: (name: string, kind: string) => Promise<ActionResult<unknown>>;
}) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const uid = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const saved = await submit(() => save(String(data.get(`${uid}-name`) ?? ""), String(data.get(`${uid}-kind`) ?? "")));
    if (!saved) return;
    if (clear) form.reset();
    router.refresh();
    close();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <TextField label="Name (required)" id={`${uid}-name`} autoComplete="off" defaultValue={initial} error={fieldErrors.name} />
      {kinds ? (
        <SelectField label="Stage type" id={`${uid}-kind`} defaultValue={kinds[0]?.[0]} error={fieldErrors.kind}>
          {kinds.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </SelectField>
      ) : null}
      <FormError id={`${uid}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>{submitLabel}</Button>
      </div>
    </form>
  );
}
