import { formatPhone } from "@/lib/contacts/phone";
import { dollarsText } from "@/lib/money";

// A field_definitions row, as a form needs it. Options come from the database as JSON; only the strings are kept.
export type FieldDef = { key: string; label: string; type: string; options: string[]; required: boolean };

export function toFieldDefs(defs: { key: string; label: string; type: string; options: unknown; required: boolean }[]): FieldDef[] {
  return defs.map((def) => ({
    key: def.key,
    label: def.label,
    type: def.type,
    options: Array.isArray(def.options) ? def.options.filter((o): o is string => typeof o === "string") : [],
    required: def.required,
  }));
}

// A stored custom value as the form shows it for editing: the text the action accepts back.
// Money is stored as integer cents and typed in dollars; a phone is shown the way people write it.
export function customFormValue(type: string, value: unknown): string | string[] {
  if (value == null) return type === "multi-select" ? [] : "";
  if (type === "multi-select") return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  if (type === "money") return typeof value === "number" ? dollarsText(value) : "";
  if (type === "boolean") return value === true ? "true" : value === false ? "false" : "";
  if (type === "phone") return typeof value === "string" ? formatPhone(value) : "";
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
