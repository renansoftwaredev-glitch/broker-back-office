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
};

// `row` is the 1-based position in the rows given. The caller adds the offset of its chunk.
export type ImportWarning = { row: number; message: string };

const emailSchema = z.email();
// The same limits as the contact form (createContact).
const MAX_TEXT = 100;
const MAX_TAG = 50;

const clean = (value: string | null | undefined) => value?.trim() || null;

// Cleans CSV rows for import_contacts and reports what it changed or dropped:
// - text is trimmed (blank -> null); email case is kept, the database compares it in lower case
// - an invalid phone or email becomes null and the row is kept
// - a row that breaks a text limit or the client's custom fields (spec section 5), or has nothing left, is skipped
export function prepareImportRows(rows: ImportRow[], defs: FieldDefinition[]): { rows: PreparedRow[]; warnings: ImportWarning[] } {
  const prepared: PreparedRow[] = [];
  const warnings: ImportWarning[] = [];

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
    if (tags.some((tag) => tag.length > MAX_TAG)) problems.push(`tags: Use ${MAX_TAG} characters or fewer per tag`);
    const custom = validateCustom(defs, raw.custom ?? {});
    if (!custom.ok) problems.push(...Object.entries(custom.errors).map(([field, message]) => `${field}: ${message}`));
    if (problems.length > 0 || !custom.ok) return warn(`Row skipped. ${problems.join("; ")}`);

    const value = custom.value as Record<string, Json>; // validation only produces JSON values
    if (!email && !phone && !tags.length && !Object.keys(value).length && !Object.values(text).some(Boolean)) {
      return warn("Row skipped. It has no data");
    }
    prepared.push({ ...text, email, phone, tags, custom: value });
  });

  return { rows: prepared, warnings };
}
