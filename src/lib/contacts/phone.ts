import { parsePhoneNumberFromString } from "libphonenumber-js";

// Returns the number in E.164 (+15551234567), or null when it is not a phone number.
// isPossible (length and country rules) rather than isValid, which also checks the area code against the
// numbering plan and so rejects the 555 numbers used in demos and tests.
export function normalizePhone(raw: string, defaultCountry: "US" = "US"): string | null {
  const phone = parsePhoneNumberFromString(raw, defaultCountry);
  return phone?.isPossible() ? phone.number : null;
}
