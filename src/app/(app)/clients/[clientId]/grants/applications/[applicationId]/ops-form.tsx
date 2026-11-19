"use client";

import { ChevronRight } from "lucide-react";
import { createContext, type FormEvent, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { CloseProvider, useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import type { ActionResult } from "@/lib/actions/result";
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

// A form that is the next step shows open; any other starts closed, so a section keeps one primary action in view. One <details> either
// way (T11 M4), so the form inside is never mounted again when an action refreshes the page and the next step changes: a refusal's words
// stay. Becoming the next step opens it. It closes once saved (as Collapsible's form does), and a form saved while it was the next step
// closes when it stops being the next step; one that was refused stays open. Looks as Collapsible's flat form.
export function Disclose({ open, title, children }: { open: boolean; title: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  const [openAtFirst] = useState(open); // the attribute is rendered once, so React never closes it on a later render
  const isNext = useRef(open);
  const closeLater = useRef(false);
  useEffect(() => {
    isNext.current = open;
    if (open && details.current) details.current.open = true;
    if (!open && closeLater.current && details.current) details.current.open = false;
    closeLater.current = false;
  }, [open]);
  const close = () => {
    if (isNext.current) {
      closeLater.current = true;
      return;
    }
    if (details.current) details.current.open = false;
    details.current?.querySelector("summary")?.focus();
  };
  return (
    <details ref={details} open={openAtFirst} className="group">
      <summary className="flex min-h-7 cursor-pointer list-none items-center gap-2 rounded-sm font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 [details[open]>summary>&]:rotate-90" />
        {title}
      </summary>
      <div className="mt-3">
        <CloseProvider close={close}>{children}</CloseProvider>
      </div>
    </details>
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
