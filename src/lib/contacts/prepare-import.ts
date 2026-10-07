import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";
import type { Json } from "@/lib/database.types";
import { type FieldDefinition, validateCustom } from "@/lib/fields/validate";

// One CSV row after column mapping. Values are text as read from the file; `custom` values are checked below.
export const importRowSchema = z.object({
  first_name: z.string().nullish(),
  last_name: z.string().nullish(),
  email: z.string().nullish(),
  phone: z.string().nullish(),
  source: z.string().nullish(),
  tags: z.array(z.string()).optional(),
  custom: z.record(z.string(), z.unknown()).optional(),
});
export type ImportRow = z.input<typeof importRowSchema>;

// A row as import_contacts takes it.
export type PreparedRow = {
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null; // E.164
  source: string | null;
  tags: string[];
  custom: Record<string, Json>;
  /** Keys of required custom fields the row has no value for. Only a row that creates a contact needs them. */
  missing_required: string[];
};

// `row` is the 1-based position in the rows given. The caller adds the offset of its chunk.
export type ImportWarning = { row: number; message: string };

const emailSchema = z.email();
// The same limits as the contact form (createContact).
const MAX_TEXT = 100;
const MAX_TAG = 50;
const MAX_TAGS = 50;

const clean = (value: string | null | undefined) => value?.trim() || null;

const YES_NO = new Map([["true", true], ["yes", true], ["false", false], ["no", false]]);

// What spreadsheets write in a CSV, rewritten to what validateCustom accepts (the contact form stays strict).
// TRUE/Yes/no for booleans; $, spaces and thousands commas for money and numbers ("1,5" is not a thousands comma).
// Anything else is passed on for validateCustom to refuse.
function fromCsv(type: string | undefined, value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (type === "boolean") return YES_NO.get(value.trim().toLowerCase()) ?? value;
  if (type === "money" || type === "number") {
    const text = value.replace(/[$\s]/g, "");
    return /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replaceAll(",", "") : text;
  }
  return value;
}

// Cleans CSV rows for import_contacts and reports what it changed or dropped:
// - text is trimmed (blank -> null); email case is kept, the database compares it in lower case
// - an invalid phone or email becomes null and the row is kept
// - a row that breaks a text limit or has an invalid custom value (spec section 5), or has nothing left, is skipped
// - required custom fields are not enforced here: a row lacking one is kept with the key in `missing_required`,
//   because only creating a contact needs it and import_contacts knows whether a row creates one
// `rowNumbers[i]` is the 1-based row (in `rows`) that `result.rows[i]` came from.
export function prepareImportRows(
  rows: ImportRow[],
  defs: FieldDefinition[],
): { rows: PreparedRow[]; warnings: ImportWarning[]; rowNumbers: number[] } {
  const prepared: PreparedRow[] = [];
  const warnings: ImportWarning[] = [];
  const rowNumbers: number[] = [];
  const types = new Map(defs.map((def) => [def.key, def.type]));
  const optional = defs.map((def) => ({ ...def, required: false }));

  rows.forEach((raw, index) => {
    const row = index + 1;
    const warn = (message: string) => warnings.push({ row, message });

    const text = { first_name: clean(raw.first_name), last_name: clean(raw.last_name), source: clean(raw.source) };
    const tags = [...new Set((raw.tags ?? []).map((tag) => tag.trim()).filter(Boolean))];

    let email = clean(raw.email);
    if (email && !(email.length <= 254 && emailSchema.safeParse(email).success)) {
      email = null;
      warn("Email not valid, left empty");
    }
    let phone = clean(raw.phone);
    if (phone) {
      phone = normalizePhone(phone);
      if (!phone) warn("Phone not valid, left empty");
    }

    const problems = Object.entries(text)
      .filter(([, value]) => (value?.length ?? 0) > MAX_TEXT)
      .map(([field]) => `${field}: Use ${MAX_TEXT} characters or fewer`);
    if (tags.length > MAX_TAGS) problems.push(`tags: Use ${MAX_TAGS} tags or fewer`);
    else if (tags.some((tag) => tag.length > MAX_TAG)) problems.push(`tags: Use ${MAX_TAG} characters or fewer per tag`);
    const input = Object.fromEntries(Object.entries(raw.custom ?? {}).map(([key, v]) => [key, fromCsv(types.get(key), v)]));
    const custom = validateCustom(optional, input);
    if (!custom.ok) problems.push(...Object.entries(custom.errors).map(([field, message]) => `${field}: ${message}`));
    if (problems.length > 0 || !custom.ok) return warn(`Row skipped. ${problems.join("; ")}`);

    const value = custom.value as Record<string, Json>; // validation only produces JSON values
    if (!email && !phone && !tags.length && !Object.keys(value).length && !Object.values(text).some(Boolean)) {
      return warn("Row skipped. It has no data");
    }
    const missing_required = defs.filter((def) => def.required && !Object.hasOwn(value, def.key)).map((def) => def.key);
    prepared.push({ ...text, email, phone, tags, custom: value, missing_required });
    rowNumbers.push(row);
  });

  return { rows: prepared, warnings, rowNumbers };
}
