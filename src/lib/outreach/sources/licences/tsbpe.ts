// Task R6a-2: the Texas State Board of Plumbing Examiners' Responsible Master Plumber list (https://tsbpe.texas.gov/download-csv/RMP/,
// "Tables are updated daily"). Confirm-only (EN416: Texas rows import even while Texas prospecting is off). The phone belongs to the
// licensed person's record and may be personal, so it is kept flagged and only ever used to match a business found elsewhere.
// Columns: the feasibility sample read LICENSE_NBR, PLUMB_COMPANY, PHONE, CITY, COUNTY and LIC_STATUS ('Current'); the address and the
// plumber's own name columns are not imported. A file without the columns the import needs is refused, never imported as nothing.
import Papa from "papaparse";
import { ProviderError } from "@/lib/automation/errors";
import { normalizeUsPhone } from "@/lib/contacts/phone";
import { cut, type LicenceRow } from "./index";

const NEEDED = ["LICENSE_NBR", "PLUMB_COMPANY", "LIC_STATUS"];

/** The list's current licences. */
export function parseTsbpe(csv: string): LicenceRow[] {
  const { data, meta } = Papa.parse<Record<string, string | undefined>>(csv, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toUpperCase() });
  if (NEEDED.some((column) => !meta.fields?.includes(column))) throw new ProviderError("IMPORT_BAD_FILE", null, true, null);
  return data.flatMap((r) => {
    const licence = cut(r.LICENSE_NBR, 40);
    if (r.LIC_STATUS?.trim() !== "Current" || !licence) return [];
    const phone = normalizeUsPhone(r.PHONE);
    return [
      {
        state: "TX",
        board: "tsbpe",
        licence_type: "RMP",
        trade: "plumbing",
        licence_number: licence,
        business_name: cut(r.PLUMB_COMPANY, 300),
        address: null,
        county: cut(r.COUNTY, 100)?.toUpperCase() ?? null,
        phone_e164: phone,
        phone_personal: phone !== null,
        expires_on: null,
      } satisfies LicenceRow,
    ];
  });
}
