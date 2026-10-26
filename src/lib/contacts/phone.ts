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

// A US number in E.164, or null for anything else, another country's number included (Task R6a-2: open data and licence files).
export function normalizeUsPhone(raw: unknown): string | null {
  const e164 = typeof raw === "string" ? normalizePhone(raw) : null;
  return e164 && parsePhoneNumberFromString(e164)?.country === "US" ? e164 : null;
}

// A stored E.164 number as people write it: (212) 456-7890 for US numbers, +44 20 7946 0958 for the rest.
export function formatPhone(e164: string | null): string {
  if (!e164) return "";
  const phone = parsePhoneNumberFromString(e164);
  if (!phone) return e164;
  return phone.country === "US" ? phone.formatNational() : phone.formatInternational();
}

// A number as a log may hold it (Task R4b-1): the country code and the last four digits, the rest starred; "none" without one.
export function maskPhone(e164: string | null | undefined): string {
  if (!e164) return "none";
  return e164.length > 6 ? `${e164.slice(0, 2)}${"*".repeat(e164.length - 6)}${e164.slice(-4)}` : "****";
}

type Named = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null };

export const contactName = (c: Named) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || formatPhone(c.phone) || "Unnamed contact";

// The contact's address as lines (Task 34a): the street, then "City, ST 12345"; blank parts left out, none when nothing is stored. The
// invoice page builds the same lines in SQL (invoice_view).
type Addressed = { address_street: string | null; address_city: string | null; address_state: string | null; address_zip: string | null };
export function addressLines(c: Addressed): string[] {
  const place = [[c.address_city, c.address_state].map((v) => v?.trim()).filter(Boolean).join(", "), c.address_zip?.trim()].filter(Boolean).join(" ");
  return [c.address_street?.trim(), place].filter((line): line is string => !!line);
}

// A stored custom value as text. Money is stored as integer cents; everything else prints as stored.
export function formatCustomValue(type: string, value: unknown): string {
  if (value == null || value === "" || (typeof value === "object" && !Array.isArray(value))) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (type === "money" && typeof value === "number") return formatMoney(value);
  if (type === "boolean") return value === true ? "Yes" : value === false ? "No" : String(value);
  if (type === "phone" && typeof value === "string") return formatPhone(value);
  return String(value);
}
