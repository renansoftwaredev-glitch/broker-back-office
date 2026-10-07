import { parsePhoneNumberFromString } from "libphonenumber-js";

// Returns the number in E.164 (+12125551234), or null when the whole text is not a valid phone number.
// extract: false, so "fax: (212) 555-1234, ask for Bob" is refused instead of yielding the number inside it.
export function normalizePhone(raw: string, defaultCountry: "US" = "US"): string | null {
  const phone = parsePhoneNumberFromString(raw, { defaultCountry, extract: false });
  return phone?.isValid() ? phone.number : null;
}
