import { FormError, SelectField, TextField } from "@/components/text-field";
import type { FieldDef } from "@/lib/fields/form";

// One input per custom field type (spec section 5). The input is named "custom.<key>" (the key the action reports errors under), after any prefix.
// Money is typed in dollars ("1250.50"); the action stores cents. `value` is the starting value (see customFormValue).
// `idPrefix` keeps ids unique when two forms with custom fields share a page ("opp-" gives "opp-custom.<key>").
export function CustomFieldInput({ def, error, value, idPrefix = "" }: { def: FieldDef; error?: string; value?: string | string[]; idPrefix?: string }) {
  const id = `${idPrefix}custom.${def.key}`;
  const label = `${def.label}${def.type === "money" ? " (USD)" : ""}${def.required ? " (required)" : ""}`;
  const text = typeof value === "string" ? value : "";
  const common = { id, label, required: def.required, error };

  switch (def.type) {
    case "dropdown": {
      // A stored value that is no longer an option stays selectable, so saving other changes does not drop it.
      const options = !text || def.options.includes(text) ? def.options : [...def.options, text];
      return (
        <SelectField {...common} defaultValue={text}>
          <option value="">Not set</option>
          {options.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </SelectField>
      );
    }
    case "boolean":
      return (
        <SelectField {...common} defaultValue={text}>
          <option value="">Not set</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </SelectField>
      );
    case "multi-select": {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <fieldset aria-describedby={error ? `${id}-error` : undefined} className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">{label}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {def.options.map((option) => (
              <label key={option} className="flex items-center gap-2 text-sm">
                {/* aria-invalid on each box gives the error a focusable target: a failed save moves focus to the first one */}
                <input
                  type="checkbox"
                  name={id}
                  value={option}
                  defaultChecked={chosen.includes(option)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-error` : undefined}
                />
                {option}
              </label>
            ))}
          </div>
          <FormError id={`${id}-error`} message={error ?? null} />
        </fieldset>
      );
    }
    case "date":
      return <TextField {...common} type="date" defaultValue={text} />;
    case "number":
    case "money":
      return <TextField {...common} inputMode="decimal" autoComplete="off" defaultValue={text} />;
    case "phone":
      return <TextField {...common} type="tel" autoComplete="off" defaultValue={text} />;
    case "email":
      return <TextField {...common} type="email" autoComplete="off" defaultValue={text} />;
    case "url":
      return <TextField {...common} type="url" autoComplete="off" defaultValue={text} />;
    default:
      return <TextField {...common} autoComplete="off" defaultValue={text} />;
  }
}
