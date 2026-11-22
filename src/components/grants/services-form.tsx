"use client";

import { type FormEvent, useId, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveServices } from "@/lib/actions/grant-programs";

// Phase 3 Task 47 (spec §12.5, §12.6, §14): one of the agency's two lists on Sources, owners and admins only (the page is a 404 for anyone
// else, and grant_settings_services_save refuses staff with GR004): the expense types we sell ("Services we sell") or the states the coverage
// report covers ("States to cover", STATES only). Each list saves on its own; the other keeps its value.
export function ServicesForm({ clientId, field, legend, hint, options, selected, columns }: {
  clientId: number;
  field: "service_expense_types" | "coverage_states";
  legend: string;
  hint: string;
  options: readonly (readonly [value: string, words: string])[];
  selected: readonly string[];
  columns: string;
}) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const ticked = new FormData(event.currentTarget).getAll(field).map(String); // checked by the action
    setDone("");
    const saved = await submit(() => saveServices({ client_id: clientId, [field]: ticked } as Parameters<typeof saveServices>[0]));
    if (saved) setDone(ticked.length === 0 ? "Saved: none ticked." : `Saved: ${ticked.length} ticked.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => void onSubmit(event)} noValidate className="flex min-w-0 flex-col gap-3">
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-hint`}>
        <legend className="mb-1 text-sm font-medium">{legend}</legend>
        <p id={`${id}-hint`} className="max-w-[70ch] text-sm text-muted-foreground">{hint}</p>
        <div className={`grid gap-x-4 ${columns}`}>
          {options.map(([value, words]) => (
            <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" name={field} value={value} defaultChecked={selected.includes(value)} className="size-4 shrink-0 accent-primary" />
              {words}
            </label>
          ))}
        </div>
      </fieldset>
      <FormError id={`${id}-error`} message={fieldErrors[field] ?? error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : `Save ${legend.toLowerCase()}`}</Button>
        <p role="status" className="meta min-h-5">{done}</p>
      </div>
    </form>
  );
}
