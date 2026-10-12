import { parsePhoneNumberFromString } from "libphonenumber-js";
import { formatMoney } from "@/lib/format";

// Every function that needs libphonenumber is in this file (not in lib/format.ts), so only the pages that show or read a phone number
// bundle it.

// Returns the number in E.164 (+12125551234), or null when the whole text is not a valid phone number.
// extract: false, so "fax: (212) 555-1234, ask for Bob" is refused instead of yielding the number inside it.
export function normalizePhone(raw: string, defaultCountry: "US" = "US"): string | null {
  const phone = parsePhoneNumberFromString(raw, { defaultCountry, extract: false });
  return phone?.isValid() ? phone.number : null;
}

// A stored E.164 number as people write it: (212) 456-7890 for US numbers, +44 20 7946 0958 for the rest.
export function formatPhone(e164: string | null): string {
  if (!e164) return "";
  const phone = parsePhoneNumberFromString(e164);
  if (!phone) return e164;
  return phone.country === "US" ? phone.formatNational() : phone.formatInternational();
}

type Named = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null };

export const contactName = (c: Named) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || formatPhone(c.phone) || "Unnamed contact";

// A stored custom value as text. Money is stored as integer cents; everything else prints as stored.
export function formatCustomValue(type: string, value: unknown): string {
  if (value == null || value === "" || (typeof value === "object" && !Array.isArray(value))) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (type === "money" && typeof value === "number") return formatMoney(value);
  if (type === "boolean") return value === true ? "Yes" : value === false ? "No" : String(value);
  if (type === "phone" && typeof value === "string") return formatPhone(value);
  return String(value);
}
