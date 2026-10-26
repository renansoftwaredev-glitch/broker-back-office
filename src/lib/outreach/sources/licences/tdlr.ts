// Task R6a-2: Texas TDLR's licences through the Texas Open Data Portal's API ("TDLR - All Licenses", dataset 7358-krk7; its robots.txt allows
// /resource with a 1-second crawl delay, which the import keeps between requests). Name, licence and county only (with the expiry): the
// request never asks for the phone, the address, the owner's name or the mailing fields, and the parser would not keep them if they came.
// TDLR's own full-field CSV is never fetched (its robots.txt disallows /*.csv). Confirm-only (EN416).
import { cut, isoDate, licenceUrl, type LicenceRow, type LicenceTrade } from "./index";

/** The licence types the import reads, and their trades. */
export const TDLR_TYPES = { "A/C Contractor": "hvac", "Electrical Contractor": "electrical" } as const satisfies Record<string, LicenceTrade>;
export type TdlrType = keyof typeof TDLR_TYPES;

const FIELDS = "license_type,license_number,business_county,business_name,license_expiration_date_mmddccyy";

/** One page of one licence type, in the portal's own row order. */
export function tdlrUrl(type: TdlrType, offset: number, limit: number): string {
  // percent-encoded (a space as %20, as the portal's own examples write it), the $ names as they are
  const query = Object.entries({ $select: FIELDS, $where: `license_type='${type}'`, $order: ":id", $limit: String(limit), $offset: String(offset) })
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");
  return licenceUrl("tdlr", `/resource/7358-krk7.json?${query}`);
}

/** The rows of a page that are a contractor licence of ours. */
export function parseTdlr(rows: unknown[]): LicenceRow[] {
  return rows.flatMap((raw) => {
    const r = (raw !== null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const type = typeof r.license_type === "string" && Object.hasOwn(TDLR_TYPES, r.license_type) ? (r.license_type as TdlrType) : null;
    const licence = cut(r.license_number, 40);
    if (!type || !licence) return [];
    const date = /^(\d{2})(\d{2})(\d{4})$/.exec(typeof r.license_expiration_date_mmddccyy === "string" ? r.license_expiration_date_mmddccyy.trim() : "");
    return [
      {
        state: "TX",
        board: "tdlr",
        licence_type: type,
        trade: TDLR_TYPES[type],
        licence_number: licence,
        business_name: cut(r.business_name, 300),
        address: null,
        county: cut(r.business_county, 100)?.toUpperCase() ?? null,
        phone_e164: null,
        phone_personal: false,
        expires_on: date ? isoDate(date[3]!, date[1]!, date[2]!) : null,
      } satisfies LicenceRow,
    ];
  });
}
