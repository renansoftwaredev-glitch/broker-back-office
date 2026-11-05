import { CircleAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

// Labelled form fields. `id` doubles as the form field name.
// Pass `error` (the message) and the field shows it below, marks itself invalid and points to it with aria-describedby.
// Pass `errorId` instead (the id of a FormError shown elsewhere) when the message lives outside the field.
// Pass `hint` for a line of help text under the field; the field points to it after the error, so a screen reader reads the error first.
type FieldProps = { label: string; id: string; errorId?: string; error?: string | null; hint?: string };

export const control =
  "rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground aria-invalid:border-destructive";

function Field({ label, id, errorId, error, hint, children }: FieldProps & { children: (a11y: Record<string, unknown>) => ReactNode }) {
  const errorRef = error ? `${id}-error` : errorId;
  const describedBy = [errorRef, hint ? `${id}-hint` : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id, name: id, "aria-invalid": errorRef ? true : undefined, "aria-describedby": describedBy })}
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
      <FormError id={`${id}-error`} message={error ?? null} />
    </div>
  );
}

export function TextField({ label, id, errorId, error, hint, ...props }: FieldProps & ComponentProps<"input">) {
  return (
    <Field label={label} id={id} errorId={errorId} error={error} hint={hint}>
      {(a11y) => <input {...a11y} className={`h-9 ${control}`} {...props} />}
    </Field>
  );
}

export function SelectField({ label, id, errorId, error, hint, ...props }: FieldProps & ComponentProps<"select">) {
  return (
    <Field label={label} id={id} errorId={errorId} error={error} hint={hint}>
      {(a11y) => <select {...a11y} className={`h-9 ${control}`} {...props} />}
    </Field>
  );
}

export function TextAreaField({ label, id, errorId, error, hint, ...props }: FieldProps & ComponentProps<"textarea">) {
  return (
    <Field label={label} id={id} errorId={errorId} error={error} hint={hint}>
      {(a11y) => <textarea {...a11y} className={`min-h-24 py-2 ${control}`} {...props} />}
    </Field>
  );
}

// `live={false}`: a field's error that a form's own list of problems already announces (it stays linked by aria-describedby).
export function FormError({ id, message, live = true }: { id: string; message: string | null; live?: boolean }) {
  if (!message) return null;
  return (
    <p id={id} role={live ? "alert" : undefined} className="flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  );
}
