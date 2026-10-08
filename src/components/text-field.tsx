import type { ComponentProps, ReactNode } from "react";

// Labelled form fields. `id` doubles as the form field name.
// Pass `error` (the message) and the field shows it below, marks itself invalid and points to it with aria-describedby.
// Pass `errorId` instead (the id of a FormError shown elsewhere) when the message lives outside the field.
type FieldProps = { label: string; id: string; errorId?: string; error?: string | null };

const control =
  "rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Field({ label, id, errorId, error, children }: FieldProps & { children: (a11y: Record<string, unknown>) => ReactNode }) {
  const describedBy = error ? `${id}-error` : errorId;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id, name: id, "aria-invalid": describedBy ? true : undefined, "aria-describedby": describedBy })}
      <FormError id={`${id}-error`} message={error ?? null} />
    </div>
  );
}

export function TextField({ label, id, errorId, error, ...props }: FieldProps & ComponentProps<"input">) {
  return (
    <Field label={label} id={id} errorId={errorId} error={error}>
      {(a11y) => <input {...a11y} className={`h-9 ${control}`} {...props} />}
    </Field>
  );
}

export function SelectField({ label, id, errorId, error, ...props }: FieldProps & ComponentProps<"select">) {
  return (
    <Field label={label} id={id} errorId={errorId} error={error}>
      {(a11y) => <select {...a11y} className={`h-9 ${control}`} {...props} />}
    </Field>
  );
}

export function TextAreaField({ label, id, errorId, error, ...props }: FieldProps & ComponentProps<"textarea">) {
  return (
    <Field label={label} id={id} errorId={errorId} error={error}>
      {(a11y) => <textarea {...a11y} className={`min-h-24 py-2 ${control}`} {...props} />}
    </Field>
  );
}

export function FormError({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
