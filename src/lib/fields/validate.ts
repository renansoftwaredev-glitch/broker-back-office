import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";
import { toCents } from "@/lib/money";

// The columns of a field_definitions row that validation needs; a database row fits.
export type FieldDefinition = { key: string; type: string; label?: string; options?: unknown; required?: boolean };

export type CustomResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: Record<string, string> };

type Parsed = { value: unknown } | { error: string };

const emailSchema = z.email();
const urlSchema = z.url({ protocol: /^https?$/ }); // never javascript: or data: links

// C576 (EN899, EN900): the server's bound on each type that keeps typed text, whatever the browser sent. Definitions carry no maximum of
// their own; text is one type for short answers and for GHL's large text, so it gets the codebase's long-text bound, 5000. The database
// refuses longer (CF001). Imports cut text to it instead (fitCustom, ruling 49).
export const MAX_LENGTH: Record<string, number> = { text: 5000, email: 254, url: 5000 };
// Code points, as Postgres length counts. A UTF-16 length within the bound is always within it, so most text is never spread.
export const overBound = (text: string, max: number) => text.length > max && [...text].length > max;
// shortcut: a ZIP is a text field known by its key ("zip", "home_zip", "zip_code"), US ZIP codes only, there being no ZIP type; add one if
// clients name ZIP fields otherwise or need other countries' postal codes.
export const isZipField = (def: FieldDefinition) => def.type === "text" && /(^|_)zip(_?code)?$/.test(def.key);
export const ZIP = /^\d{5}(-\d{4})?$/;
const named = (def: FieldDefinition) => def.label?.trim() || "This field";

// Number or numeric string. Hex, exponents, NaN and Infinity are refused.
function toNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string" && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

// A real calendar day written YYYY-MM-DD ("2026-02-30" is refused).
function isCalendarDate(raw: unknown): raw is string {
  const match = typeof raw === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseValue(def: FieldDefinition, raw: unknown): Parsed {
  const options = Array.isArray(def.options) ? def.options.filter((o): o is string => typeof o === "string") : [];
  const oneOf = { error: `Must be one of: ${options.join(", ")}` };
  const text = typeof raw === "string" ? raw.trim() : null;
  const max = MAX_LENGTH[def.type];
  if (max !== undefined && text !== null && overBound(text, max)) return { error: `${named(def)} can be at most ${max} characters` };
  switch (def.type) {
    case "text":
      if (text !== null && isZipField(def) && !ZIP.test(text)) return { error: `${named(def)} must be 5 digits, or ZIP+4 like 30309-1234` };
      return text === null ? { error: "Enter text" } : { value: text };
    case "number": {
      const n = toNumber(raw);
      return n === null ? { error: "Enter a number" } : { value: n };
    }
    case "money": {
      const cents = toCents(raw);
      return cents === null ? { error: "Enter an amount like 1250.50" } : { value: cents };
    }
    case "date":
      return isCalendarDate(raw) ? { value: raw } : { error: "Use the format YYYY-MM-DD" };
    case "boolean":
      if (typeof raw === "boolean") return { value: raw };
      return raw === "true" || raw === "false" ? { value: raw === "true" } : { error: "Choose yes or no" };
    case "dropdown":
      return typeof raw === "string" && options.includes(raw) ? { value: raw } : oneOf;
    case "multi-select":
      return Array.isArray(raw) && raw.every((v) => typeof v === "string" && options.includes(v))
        ? { value: [...new Set(raw)] }
        : oneOf;
    case "phone": {
      const phone = text === null ? null : normalizePhone(text);
      return phone ? { value: phone } : { error: "Phone not valid" };
    }
    case "email":
      return text !== null && emailSchema.safeParse(text).success ? { value: text } : { error: "Email not valid" };
    case "url":
      return text !== null && urlSchema.safeParse(text).success ? { value: text } : { error: "URL not valid" };
    default:
      return { error: `Unsupported field type "${def.type}"` };
  }
}

const isBlank = (raw: unknown) =>
  raw == null || (typeof raw === "string" && raw.trim() === "") || (Array.isArray(raw) && raw.length === 0);

// Checks a `custom` object against a client's field definitions (spec section 5). Unknown keys are refused,
// required fields must be present, blank optional fields are left out, and every value is converted to its stored
// form (money to integer cents, phone to E.164, ...). Every problem is reported, keyed by field key.
export function validateCustom(defs: FieldDefinition[], input: Record<string, unknown>): CustomResult {
  const byKey = new Map(defs.map((def) => [def.key, def]));
  const errors: Record<string, string> = {};
  const entries: [string, unknown][] = [];

  for (const key of Object.keys(input)) {
    if (!byKey.has(key)) errors[key] = "Unknown field";
  }
  for (const def of defs) {
    const raw = Object.hasOwn(input, def.key) ? input[def.key] : undefined;
    if (isBlank(raw)) {
      if (def.required) errors[def.key] = "Required";
      continue;
    }
    const parsed = parseValue(def, raw);
    if ("error" in parsed) errors[def.key] = parsed.error;
    else entries.push([def.key, parsed.value]);
  }

  // fromEntries defines own properties, so a field called "__proto__" cannot change the prototype
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: Object.fromEntries(entries) };
}

// C576 fix round 1 (EN900, EN902): an edit form sends every field back. A text sent as it is stored, or as a single-line input makes of it
// (its line breaks dropped), is the stored value, kept and not checked again, so a value stored before a rule (an import, C576's bounds)
// never blocks saving the rest. Strings only: a number sent for money is dollars, never the stored cents.
const unchanged = (sent: unknown, was: unknown) =>
  typeof sent === "string" && typeof was === "string" && (sent === was || (!/[\r\n]/.test(sent) && sent === was.replace(/[\r\n]/g, "")));

// An update's partial `custom` laid over the stored values (controller ruling 22): unsent keys stay, a key sent
// as null (or blank) is removed, and required fields must be present in the result.
// Only the sent values that differ from the stored ones are validated and converted. Stored values are already in stored form (money is
// cents), so validating them again would multiply money by 100, and one stale stored value would block every edit.
export function mergeCustom(
  defs: FieldDefinition[],
  stored: Record<string, unknown>,
  patch: Record<string, unknown>,
): CustomResult {
  const sent = Object.entries(patch).filter(([key, value]) => value !== undefined && !(Object.hasOwn(stored, key) && unchanged(value, stored[key])));
  const sentValues = Object.fromEntries(sent.filter(([, value]) => !isBlank(value)));
  const checked = validateCustom(defs.filter((def) => Object.hasOwn(sentValues, def.key)), sentValues);
  const errors = checked.ok ? {} : { ...checked.errors };

  const merged = new Map(Object.entries(stored));
  for (const [key] of sent) merged.delete(key);
  if (checked.ok) for (const [key, value] of Object.entries(checked.value)) merged.set(key, value);

  // Sent values were judged above; every other required field must already be stored.
  for (const def of defs) {
    if (def.required && !Object.hasOwn(sentValues, def.key) && isBlank(merged.get(def.key))) errors[def.key] = "Required";
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: Object.fromEntries(merged) };
}
