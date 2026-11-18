"use client";

import { createContext, type FormEvent, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import type { ActionResult } from "@/lib/actions/result";
import { TERMS } from "@/lib/grants/ops/words";
import { wallClockToIso } from "@/lib/time";

// Grant platform Phase 5 Task 11: the plumbing the application page's operations sections share. A section's notice (role=status) says
// what an action did and takes the focus, as JudgementPanel's does: the form pressed may leave the page once it refreshes. OpsForm is one
// labelled form from a list of fields, named as the action's input keys so its field errors land on them; ActionButton is one press.

const SayContext = createContext<(text: string) => void>(() => {});
export const useSay = () => useContext(SayContext);

export function Noticed({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [done, setDone] = useState<{ text: string } | null>(null); // a new object each time, so the same words take the focus again
  useEffect(() => {
    if (done) ref.current?.focus();
  }, [done]);
  return (
    <SayContext value={(text) => setDone({ text })}>
      <p ref={ref} role="status" tabIndex={-1} className="text-sm font-medium [overflow-wrap:anywhere] empty:hidden focus:outline-none">
        {done?.text}
      </p>
      {children}
    </SayContext>
  );
}

// A term with its tooltip (spec §10): the words show on hover and focus, and are the trigger's accessible description.
export function Term({ term, children }: { term: keyof typeof TERMS; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button type="button" aria-describedby={id} className="cursor-help rounded-sm underline decoration-dotted underline-offset-4">
              {children}
            </button>
          }
        />
        <TooltipContent>{TERMS[term]}</TooltipContent>
      </Tooltip>
      <span id={id} hidden>
        {TERMS[term]}
      </span>
    </>
  );
}

// A form that is the next step shows open under its own heading; any other starts closed (Collapsible), so a section keeps one primary
// action in view.
export function Disclose({ open, title, children }: { open: boolean; title: string; children: ReactNode }) {
  if (!open) {
    return (
      <Collapsible title={title} flat>
        {children}
      </Collapsible>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <h3 className="font-medium">{title}</h3>
      {children}
    </div>
  );
}

export type Option = readonly [value: string, label: string];
export type Field = { name: string; label: string; hint?: string } & (
  | { kind: "text" | "textarea" | "date" | "datetime"; value?: string; max?: number }
  | { kind: "select"; options: readonly Option[]; value?: string; choose?: string; optional?: boolean } // optional: the choose line is a choice ("No file")
  | { kind: "check" }
);
export type Values = Record<string, string | boolean>;

// A datetime-local value and a zone as the instant they name, or "" (the action's own words then say what to enter).
export const instant = (local: unknown, tz: unknown) => (typeof local === "string" && typeof tz === "string" ? (wallClockToIso(local, tz) ?? "") : "");
export const text = (v: string | boolean | undefined) => (typeof v === "string" ? v : "");
export const idOf = (v: string | boolean | undefined) => (typeof v === "string" && v !== "" ? Number(v) : undefined);

export function OpsForm<T>({ label, fields, submit, primary = false, run, done, children }: {
  label: string;
  fields: Field[];
  submit: string;
  primary?: boolean;
  run: (values: Values) => Promise<ActionResult<T>>;
  done: string | ((data: T) => string);
  children?: ReactNode;
}) {
  const uid = useId();
  const say = useSay();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit: send } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const values: Values = Object.fromEntries(fields.map((f) => [f.name, f.kind === "check" ? form.get(uid + f.name) === "on" : String(form.get(uid + f.name) ?? "")]));
    const result = await send(() => run(values));
    if (result === null) return;
    formRef.current?.reset();
    close();
    say(typeof done === "function" ? done(result) : done);
  }

  const onField = fields.some((f) => fieldErrors[f.name]);
  return (
    <form ref={formRef} method="post" noValidate aria-label={label} onSubmit={(e) => void onSubmit(e)} onKeyDown={stopEnterSubmit} className="flex max-w-xl min-w-0 flex-col gap-3">
      {fields.map((f) => {
        const id = uid + f.name;
        const error = fieldErrors[f.name];
        if (f.kind === "check") {
          return (
            <div key={f.name} className="flex flex-col gap-1">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" id={id} name={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} className="mt-0.5 size-4" />
                <span>{f.label}</span>
              </label>
              <FormError id={`${id}-error`} message={error ?? null} />
            </div>
          );
        }
        if (f.kind === "select") {
          return (
            <SelectField key={f.name} label={f.label} id={id} defaultValue={f.value ?? ""} error={error} hint={f.hint}>
              {(f.value === undefined || f.optional) && (
                <option value="" disabled={!f.optional}>
                  {f.choose ?? "Choose"}
                </option>
              )}
              {f.options.map(([value, words]) => (
                <option key={value} value={value}>
                  {words}
                </option>
              ))}
            </SelectField>
          );
        }
        if (f.kind === "textarea") return <TextAreaField key={f.name} label={f.label} id={id} defaultValue={f.value} maxLength={f.max} error={error} hint={f.hint} />;
        const type = f.kind === "datetime" ? "datetime-local" : f.kind;
        return <TextField key={f.name} label={f.label} id={id} type={type} defaultValue={f.value} maxLength={f.max} error={error} hint={f.hint} />;
      })}
      {children}
      <FocusedError id={`${uid}error`} message={onField ? null : error} />
      <div>
        <Button type="submit" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy}>
          {busy ? "Saving…" : submit}
        </Button>
      </div>
    </form>
  );
}

// One press that runs an action, with its refusal under it (the refusal takes the focus).
export function ActionButton<T>({ label, name, run, done, primary = false }: {
  label: string;
  name?: string; // the accessible name when the label alone is not enough ("Accept: Business plan")
  run: () => Promise<ActionResult<T>>;
  done: string | ((data: T) => string);
  primary?: boolean;
}) {
  const id = useId();
  const say = useSay();
  const { busy, error, submit } = useSubmit();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div>
        <Button
          type="button"
          size="sm"
          variant={primary ? "default" : "outline"}
          aria-label={name}
          focusableWhenDisabled
          disabled={busy}
          onClick={async () => {
            const result = await submit(run);
            if (result !== null) say(typeof done === "function" ? done(result) : done);
          }}
        >
          {label}
        </Button>
      </div>
      <FocusedError id={`${id}error`} message={error} />
    </div>
  );
}
