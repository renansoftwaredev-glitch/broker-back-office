import { CircleCheck, Info, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { CREDIT_RANGES, ENTITY_TYPES, FUNDING_KINDS, INTAKE_WORDS, STATES } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { Note } from "./steps";

// The online application's questions (Task F1-4, funding spec §11.2, §11.3, §17.4, §17.7), shared by the public step 1, the portal's steps 2
// and 3 and the staff form. Plain inputs read through FormData by the form that holds them (a native post still never puts an answer in a
// URL: every form is method="post"). Each answer is tied to its hint, its notes and its error (aria-describedby), and an error marks it
// invalid. 44 px tall on a phone (§17.7).

export const INPUT =
  "h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base aria-invalid:border-destructive sm:h-10 sm:text-sm disabled:opacity-60";
const LABEL = "text-sm font-medium";

export type Described = { hint?: string | null; error?: string | null; notes?: readonly Note[] };
export const describedBy = (id: string, d: Described): string | undefined =>
  [d.error && `${id}-error`, d.hint && `${id}-hint`, ...(d.notes ?? []).map((_, i) => `${id}-note-${i}`)].filter(Boolean).join(" ") || undefined;
export const invalid = (d: Described) => (d.error ? true : undefined);

/** §11.3's notes under the answer they concern: a soft amber warning, or the green positive note; words, with an icon beside them. */
export function Notes({ id, notes = [] }: { id: string; notes?: readonly Note[] }) {
  return (
    <div aria-live="polite" className="flex flex-col gap-1.5 empty:hidden">
      {notes.map((note, i) => (
        <p
          key={note.text}
          id={`${id}-note-${i}`}
          className={cn(
            "grid grid-cols-[auto_minmax(0,1fr)] gap-2 rounded-md px-2.5 py-2 text-sm leading-[1.375rem] [&_svg]:mt-0.5 [&_svg]:size-4",
            note.kind === "note" ? "bg-success-soft [&_svg]:text-success" : "bg-warning-soft [&_svg]:text-warning",
          )}
        >
          {note.kind === "note" ? <CircleCheck aria-hidden="true" /> : <Info aria-hidden="true" />}
          <span>{note.text}</span>
        </p>
      ))}
    </div>
  );
}

const FieldError = ({ id, error }: { id: string; error?: string | null }) =>
  error ? (
    <p id={`${id}-error`} className="text-sm font-medium text-destructive">
      {error}
    </p>
  ) : null;

/** One question: its label, the control (which takes `describedBy(id, …)` and `invalid(…)`), its hint, notes and error. */
export function Field({ id, label, hint, error, notes, children }: Described & { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="meta">
          {hint}
        </p>
      )}
      <Notes id={id} notes={notes} />
      <FieldError id={id} error={error} />
    </div>
  );
}

type Text = { id: string; name: string; label: string; value?: string; type?: string; inputMode?: "numeric" | "decimal" | "email" | "tel"; autoComplete?: string } & Described;
export function TextField({ id, name, label, value, type = "text", inputMode, autoComplete, ...d }: Text) {
  return (
    <Field id={id} label={label} {...d}>
      <input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        defaultValue={value}
        aria-describedby={describedBy(id, d)}
        aria-invalid={invalid(d)}
        className={INPUT}
      />
    </Field>
  );
}

export function SelectField({ id, name, label, value, options, ...d }: { id: string; name: string; label: string; value?: string; options: readonly (string | [string, string])[] } & Described) {
  return (
    <Field id={id} label={label} {...d}>
      <select id={id} name={name} defaultValue={value ?? ""} aria-describedby={describedBy(id, d)} aria-invalid={invalid(d)} className={INPUT}>
        <option value="">{LINK_COPY.choose}</option>
        {options.map((o) => {
          const [v, words] = typeof o === "string" ? [o, o] : o;
          return (
            <option key={v} value={v}>
              {words}
            </option>
          );
        })}
      </select>
    </Field>
  );
}

/** A box to tick, its words as its label; `errorId` ties an error to it. */
export function Tick({ id, name, words, checked = false, ...d }: { id: string; name: string; words: string; checked?: boolean } & Described) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 items-start gap-3 py-1 text-sm sm:min-h-8">
        <input id={id} name={name} type="checkbox" defaultChecked={checked} aria-describedby={describedBy(id, d)} aria-invalid={invalid(d)} className="mt-0.5 size-5 shrink-0" />
        <span>{words}</span>
      </label>
      <FieldError id={id} error={d.error} />
    </div>
  );
}

// ---------------------------------------------------------------- the questions

/** Step 1's questions (and the staff form's About the applicant): name, email, phone with §11.4's call line, the share owned. */
export function AboutFields({
  prefix,
  errors,
  shareLabel = LINK_COPY.ownership,
  shareHint = LINK_COPY.ownershipHint,
  callLine = true,
}: {
  prefix: string;
  errors: Record<string, string>;
  shareLabel?: string;
  shareHint?: string;
  callLine?: boolean;
}) {
  const f = (name: string) => ({ id: `${prefix}-${name}`, name, error: errors[name] });
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
      <TextField {...f("first_name")} label={LINK_COPY.firstName} autoComplete="given-name" />
      <TextField {...f("last_name")} label={LINK_COPY.lastName} autoComplete="family-name" />
      <TextField {...f("email")} label={LINK_COPY.email} type="email" inputMode="email" autoComplete="email" />
      <TextField {...f("phone")} label={LINK_COPY.phone} type="tel" inputMode="tel" autoComplete="tel" hint={callLine ? INTAKE_WORDS.callLine : null} />
      <TextField {...f("ownership_percent")} label={shareLabel} inputMode="numeric" hint={shareHint} />
    </div>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map(
  (m, i): [string, string] => [String(i + 1).padStart(2, "0"), m],
);
const ADVANCES: [string, string][] = [
  ["0", LINK_COPY.advancesNone],
  ["1", LINK_COPY.advancesOne],
  ["2", LINK_COPY.advancesMore],
];

export type BusinessDefaults = {
  legal_name?: string;
  dba?: string;
  entity_type?: string;
  industry?: string;
  state?: string;
  started?: string; // YYYY-MM
  monthly_sales?: string;
  existing_advances?: string;
  credit_range?: string;
};

/**
 * Step 2's questions (§11.2), with §11.3's notes under the answers they concern. Started in is a month and a year: one question, a group with
 * its own legend; the open advances are three choices.
 */
export function BusinessFields({
  prefix,
  values,
  errors,
  notes,
  dba = true,
}: {
  prefix: string;
  values: BusinessDefaults;
  errors: Record<string, string>;
  notes: Partial<Record<string, readonly Note[]>>;
  dba?: boolean;
}) {
  const id = (name: string) => `${prefix}-${name}`;
  const [year = "", month = ""] = values.started?.split("-") ?? [];
  const started = { error: errors.started, notes: notes.started };
  const advances = { error: errors.existing_advances, notes: notes.existing_advances };
  return (
    <div className="flex flex-col gap-5">
      <TextField id={id("legal_name")} name="legal_name" label={LINK_COPY.legalName} value={values.legal_name} error={errors.legal_name} autoComplete="organization" />
      {dba && <TextField id={id("dba")} name="dba" label={LINK_COPY.dba} value={values.dba} error={errors.dba} />}
      <SelectField id={id("entity_type")} name="entity_type" label={LINK_COPY.entityType} value={values.entity_type} options={ENTITY_TYPES} error={errors.entity_type} />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <TextField id={id("industry")} name="industry" label={LINK_COPY.industry} value={values.industry} error={errors.industry} notes={notes.industry} />
        <SelectField id={id("state")} name="state" label={LINK_COPY.state} value={values.state} options={STATES} error={errors.state} notes={notes.state} />
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className={cn(LABEL, "mb-1.5")}>{LINK_COPY.started}</legend>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={id("started_month")} className="meta">
              {LINK_COPY.startedMonth}
            </label>
            <select id={id("started_month")} name="started_month" defaultValue={month} aria-describedby={describedBy(id("started"), started)} aria-invalid={invalid(started)} className={INPUT}>
              <option value="">{LINK_COPY.choose}</option>
              {MONTHS.map(([v, words]) => (
                <option key={v} value={v}>
                  {words}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={id("started_year")} className="meta">
              {LINK_COPY.startedYear}
            </label>
            <input
              id={id("started_year")}
              name="started_year"
              inputMode="numeric"
              maxLength={4}
              defaultValue={year}
              aria-describedby={describedBy(id("started"), started)}
              aria-invalid={invalid(started)}
              className={INPUT}
            />
          </div>
        </div>
        <Notes id={id("started")} notes={notes.started} />
        <FieldError id={id("started")} error={errors.started} />
      </fieldset>
      <TextField
        id={id("monthly_sales")}
        name="monthly_sales"
        label={LINK_COPY.monthlySales}
        value={values.monthly_sales}
        inputMode="decimal"
        hint={LINK_COPY.monthlySalesHint}
        error={errors.monthly_sales_cents}
        notes={notes.monthly_sales_cents}
      />
      <fieldset role="radiogroup" className="flex min-w-0 flex-col gap-1.5" aria-describedby={describedBy(id("existing_advances"), advances)} aria-invalid={invalid(advances)}>
        <legend className={cn(LABEL, "mb-1.5")}>{LINK_COPY.advances}</legend>
        <div className="grid grid-cols-3 gap-2">
          {ADVANCES.map(([v, words]) => (
            <label key={v} className="flex min-h-11 items-center justify-center gap-2 rounded-md border border-input bg-card px-2 text-sm font-medium has-[:checked]:border-primary has-[:checked]:bg-secondary sm:min-h-10">
              <input
                type="radio"
                name="existing_advances"
                value={v}
                defaultChecked={values.existing_advances === v}
                aria-describedby={describedBy(id("existing_advances"), advances)}
                className="size-4 shrink-0"
              />
              {words}
            </label>
          ))}
        </div>
        <Notes id={id("existing_advances")} notes={notes.existing_advances} />
        <FieldError id={id("existing_advances")} error={errors.existing_advances} />
      </fieldset>
      <SelectField
        id={id("credit_range")}
        name="credit_range"
        label={LINK_COPY.credit}
        value={values.credit_range}
        options={CREDIT_RANGES}
        hint={LINK_COPY.creditHint}
        error={errors.credit_range}
        notes={notes.credit_range}
      />
    </div>
  );
}

/** Other owners with 20% or more (§11.2): up to 3, each a name, an email and a share; `keys` are the rows shown. */
export function OwnerFields({ prefix, keys, errors, onAdd, onRemove }: { prefix: string; keys: number[]; errors: Record<string, string>; onAdd: () => void; onRemove: (key: number) => void }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby={`${prefix}-owners-hint`}>
      <legend className={LABEL}>{LINK_COPY.owners}</legend>
      <p id={`${prefix}-owners-hint`} className="meta">
        {LINK_COPY.ownersHint}
      </p>
      {keys.map((key, i) => {
        const f = (name: string) => ({ id: `${prefix}-owner-${key}-${name}`, name: `owner-${key}-${name}`, error: errors[`owners.${i}.${name === "share" ? "ownership_percent" : name}`] });
        const n = String(i + 1);
        return (
          <fieldset key={key} className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-semibold">{LINK_COPY.ownerOf.replace("{n}", n)}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
              <TextField {...f("name")} label={LINK_COPY.ownerName} />
              <TextField {...f("email")} label={LINK_COPY.ownerEmail} type="email" inputMode="email" />
              <TextField {...f("share")} label={LINK_COPY.ownerShare} inputMode="numeric" />
            </div>
            <div>
              <Button type="button" variant="outline" onClick={() => onRemove(key)} className="max-sm:h-11">
                <X aria-hidden="true" />
                {LINK_COPY.removeOwner.replace("{n}", n)}
              </Button>
            </div>
          </fieldset>
        );
      })}
      {keys.length < 3 && (
        <div>
          <Button type="button" variant="outline" onClick={onAdd} className="max-sm:h-11">
            {LINK_COPY.addOwner}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

export type NeedDefaults = { amount?: string; use_of_funds?: string; needed_by?: string; kind?: string; business_purpose?: boolean };

/** Step 3's questions (§11.2): the amount, what it is for, by when, the kind of funding or Not sure, and the business-purpose box. */
export function NeedFields({ prefix, values, errors, todayIso, purpose = INTAKE_WORDS.businessPurpose }: { prefix: string; values: NeedDefaults; errors: Record<string, string>; todayIso: string; purpose?: string }) {
  const id = (name: string) => `${prefix}-${name}`;
  const use = { error: errors.use_of_funds };
  return (
    <div className="flex flex-col gap-5">
      <TextField id={id("amount")} name="amount" label={LINK_COPY.amount} value={values.amount} inputMode="decimal" hint={LINK_COPY.amountHint} error={errors.amount_cents} />
      <Field id={id("use_of_funds")} label={LINK_COPY.useOfFunds} {...use}>
        <textarea
          id={id("use_of_funds")}
          name="use_of_funds"
          maxLength={500}
          rows={3}
          defaultValue={values.use_of_funds}
          aria-describedby={describedBy(id("use_of_funds"), use)}
          aria-invalid={invalid(use)}
          className={cn(INPUT, "h-auto py-2.5 sm:h-auto")}
        />
      </Field>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field id={id("needed_by")} label={LINK_COPY.neededBy} error={errors.needed_by}>
          <input
            id={id("needed_by")}
            name="needed_by"
            type="date"
            min={todayIso}
            defaultValue={values.needed_by}
            aria-describedby={describedBy(id("needed_by"), { error: errors.needed_by })}
            aria-invalid={invalid({ error: errors.needed_by })}
            className={INPUT}
          />
        </Field>
        <SelectField id={id("kind")} name="kind" label={LINK_COPY.kind} value={values.kind} options={Object.keys(FUNDING_KINDS)} error={errors.kind} />
      </div>
      <Tick id={id("business_purpose")} name="business_purpose" words={purpose} checked={values.business_purpose} error={errors.business_purpose} />
    </div>
  );
}

/** The first error's field in the form, focused (the field marked invalid; for a group of choices, its first choice). */
export function focusFirstInvalid(form: HTMLFormElement | null) {
  const marked = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
  (marked?.matches("input, select, textarea") ? marked : marked?.querySelector<HTMLElement>("input"))?.focus();
}

/** zod's issues as the form's errors: each path's first message, keyed by the dotted path. */
export function issuesToErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[issue.path.map(String).join(".")] ??= issue.message;
  return errors;
}
