import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";

// The columns of a field_definitions row that validation needs; a database row fits.
export type FieldDefinition = { key: string; type: string; options?: unknown; required?: boolean };

export type CustomResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: Record<string, string> };

type Parsed = { value: unknown } | { error: string };

const emailSchema = z.email();
const urlSchema = z.url({ protocol: /^https?$/ }); // never javascript: or data: links

// Number or numeric string. Hex, exponents, NaN and Infinity are refused.
function toNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string" && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

// Dollars ("7500.50" or 7500.5) to integer cents, read from the digits so floating point cannot shift a cent.
function toCents(raw: unknown): number | null {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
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
  switch (def.type) {
    case "text":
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

// An update's partial `custom` laid over the stored values (controller ruling 22): unsent keys stay, a key sent
// as null (or blank) is removed, and required fields must be present in the result.
// Only the sent values are validated and converted. Stored values are already in stored form (money is cents),
// so validating them again would multiply money by 100, and one stale stored value would block every edit.
export function mergeCustom(
  defs: FieldDefinition[],
  stored: Record<string, unknown>,
  patch: Record<string, unknown>,
): CustomResult {
  const sent = Object.entries(patch).filter(([, value]) => value !== undefined);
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
