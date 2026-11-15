import type { ReactNode } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { FACT_CATALOGUE, type FactKey, STATES } from "@/lib/grants/facts";
import { COUNT_PERIODS, ENTITY_OPTIONS, FIELDS, FLAG_PARTS } from "@/lib/grants/wizard";

// One input per fact catalogue key (grant spec §4.2.1, Task 10), by its input kind (src/lib/grants/wizard.ts, which reads the inputs back
// as the key's typed value with readAnswer). Inputs are named "<key>" or "<key>.<part>", after `prefix` (an evidence row's edit form,
// so its ids stay unique on the page); `values` holds their starting text by those names (formValues). `error`, the key's one error, marks
// every input of the key invalid and is said once, under the field. Money is typed in dollars. No input asks for an ID number (T10-d).
export function FactField({ factKey, prefix = "", values, error }: { factKey: FactKey; prefix?: string; values: Record<string, string>; error?: string | null }) {
  const { label } = FACT_CATALOGUE[factKey];
  const { kind, hint } = FIELDS[factKey];
  const name = (part?: string) => (part ? `${factKey}.${part}` : factKey);
  const id = (part?: string) => prefix + name(part);
  const text = (part?: string) => values[name(part)] ?? "";
  const one = { id: id(), defaultValue: text(), error, hint };
  // a part of a key with several inputs: its error is the group's, said once under it
  const part = (p: string) => ({ id: id(p), defaultValue: text(p), errorId: error ? `${id()}-error` : undefined });

  switch (kind) {
    case "short":
      return <TextField label={label} {...one} autoComplete="off" maxLength={200} />;
    case "text":
      return <TextAreaField label={label} {...one} maxLength={4000} />;
    case "naics":
      return <TextField label={label} {...one} inputMode="numeric" autoComplete="off" maxLength={6} />;
    case "day":
      return <TextField label={label} {...one} type="date" />;
    case "url":
      return <TextField label={label} {...one} type="url" autoComplete="off" placeholder="https://" />;
    case "states":
      return <TextField label={label} {...one} autoComplete="off" />;
    case "money":
      return <TextField label={`${label} (USD)`} {...one} inputMode="decimal" autoComplete="off" />;
    case "entity":
    case "state":
    case "yesno":
      return (
        <SelectField label={label} {...one}>
          <option value="">Not answered</option>
          {kind === "entity" && ENTITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.words}</option>)}
          {kind === "state" && STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          {kind === "yesno" && (
            <>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </>
          )}
        </SelectField>
      );
    case "revenue":
      return (
        <Group id={id()} label={label} hint={hint} error={error}>
          <TextField label="Amount (USD)" {...part("amount")} inputMode="decimal" autoComplete="off" />
          <TextField label="Fiscal year it ends in" {...part("fiscal_year")} inputMode="numeric" autoComplete="off" maxLength={4} />
        </Group>
      );
    case "receipts":
      return (
        <Group id={id()} label={label} hint={hint} error={error}>
          <TextField label="Average a year (USD)" {...part("amount")} inputMode="decimal" autoComplete="off" />
          <TextField label="Years averaged" {...part("years")} autoComplete="off" placeholder="2023, 2024, 2025" />
        </Group>
      );
    case "headcount":
      return (
        <Group id={id()} label={label} hint={hint} error={error}>
          <TextField label="Number" {...part("count")} inputMode="numeric" autoComplete="off" />
          <TextField label="What it counts" {...part("basis")} autoComplete="off" maxLength={200} placeholder="Average of the last 24 months" list={`${id()}-periods`} />
          {/* Task 22: the size rule offers the same words, which the size check compares (T19-f, T19-g) */}
          <datalist id={`${id()}-periods`}>
            {COUNT_PERIODS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Group>
      );
    case "flags":
      return (
        <Group id={id()} label={label} hint={hint} error={error}>
          {Object.entries(FLAG_PARTS[factKey as keyof typeof FLAG_PARTS]).map(([p, words]) => (
            <div key={p} className="contents">
              <SelectField label={words} {...part(p)}>
                <option value="">Not answered</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </SelectField>
              {/* the visible "Ends on" begins its name, which says whose date it is (WCAG 2.5.3) */}
              <TextField label="Ends on" aria-label={`Ends on: ${words}`} type="date" {...part(`${p}.expires_on`)} />
            </div>
          ))}
        </Group>
      );
    case "size":
      return (
        <Group id={id()} label={label} hint={hint} error={error}>
          <TextField label="NAICS code (6 digits)" {...part("naics")} inputMode="numeric" autoComplete="off" maxLength={6} />
          <SelectField label="Basis" {...part("basis")}>
            <option value="">Not answered</option>
            <option value="employees">Employees</option>
            <option value="receipts">Average annual receipts</option>
          </SelectField>
          <TextField label="Limit (a head count, or dollars for receipts)" {...part("limit")} inputMode="decimal" autoComplete="off" />
          <TextField label="Effective on" type="date" {...part("effective_on")} />
          <TextField label="Source page (https)" type="url" {...part("source_url")} autoComplete="off" placeholder="https://www.sba.gov/" />
        </Group>
      );
  }
}

// A key with several inputs: a fieldset named by the key, its hint, its inputs two to a row from a small screen up, its one error.
function Group({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={[error ? `${id}-error` : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ") || undefined}>
      <legend className="text-sm font-medium">{label}</legend>
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">{children}</div>
      <FormError id={`${id}-error`} message={error ?? null} />
    </fieldset>
  );
}
