import { FormError, SelectField, TextField } from "@/components/text-field";

// A field_definitions row, as the form needs it. Options come from the database as JSON; the page keeps only the strings.
export type FieldDef = { key: string; label: string; type: string; options: string[]; required: boolean };

// One input per custom field type (spec section 5). The input is named "custom.<key>", the key the action reports errors under.
// Money is typed in dollars ("1250.50"); the action stores cents.
export function CustomFieldInput({ def, error }: { def: FieldDef; error?: string }) {
  const id = `custom.${def.key}`;
  const label = `${def.label}${def.type === "money" ? " (USD)" : ""}${def.required ? " (required)" : ""}`;
  const common = { id, label, required: def.required, error };

  switch (def.type) {
    case "dropdown":
      return (
        <SelectField {...common} defaultValue="">
          <option value="">Not set</option>
          {def.options.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </SelectField>
      );
    case "boolean":
      return (
        <SelectField {...common} defaultValue="">
          <option value="">Not set</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </SelectField>
      );
    case "multi-select":
      return (
        <fieldset aria-describedby={error ? `${id}-error` : undefined} className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">{label}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {def.options.map((option) => (
              <label key={option} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={id} value={option} />
                {option}
              </label>
            ))}
          </div>
          <FormError id={`${id}-error`} message={error ?? null} />
        </fieldset>
      );
    case "date":
      return <TextField {...common} type="date" />;
    case "number":
    case "money":
      return <TextField {...common} inputMode="decimal" autoComplete="off" />;
    case "phone":
      return <TextField {...common} type="tel" autoComplete="off" />;
    case "email":
      return <TextField {...common} type="email" autoComplete="off" />;
    case "url":
      return <TextField {...common} type="url" autoComplete="off" />;
    default:
      return <TextField {...common} autoComplete="off" />;
  }
}
