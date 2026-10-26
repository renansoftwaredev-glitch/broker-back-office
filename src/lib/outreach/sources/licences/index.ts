// Task R6a-2 (spec R6a "Sources", "The import runner"): what the licence-file parsers share. A licence row confirms a business found
// elsewhere; it is never a list source. It keeps the licence type and number, the business name, the business address (Florida), the county,
// the business phone (TSBPE only, flagged "may be personal") and the expiry. Never an owner telephone, a mailing address or an owner's name.
// Fetched only through testBase("LICENCE_BASE_URL") (tests point it at tests/integration/mocks/outreach-data.ts).
import { ProviderError } from "@/lib/automation/errors";
import { testBase } from "@/lib/connectors/test-override";
import type { Trade } from "../overture";

export type LicenceBoard = "dbpr_construction" | "dbpr_electrical" | "tsbpe" | "tdlr";
export type LicenceTrade = Exclude<Trade, "law">;

/** A private.licence_records row as the import writes it. */
export type LicenceRow = {
  state: "FL" | "TX";
  board: LicenceBoard;
  licence_type: string;
  trade: LicenceTrade;
  licence_number: string;
  business_name: string | null;
  address: string | null;
  county: string | null;
  phone_e164: string | null;
  phone_personal: boolean;
  expires_on: string | null;
};

const HOSTS = { dbpr: "https://www2.myfloridalicense.com", tsbpe: "https://tsbpe.texas.gov", tdlr: "https://data.texas.gov" } as const;

/** A licence source's address: its own host, or the test mock's. */
export const licenceUrl = (host: keyof typeof HOSTS, path: string): string => `${testBase("LICENCE_BASE_URL") ?? HOSTS[host]}${path}`;

/** The answer of a licence source; a failure is a code (IMPORT_UNREACHABLE, IMPORT_HTTP_<status>), never the URL or a body. Its timeout
 *  ends with the run: at most 120 s (DBPR's construction file is about 47 MB), and never past the run's deadline plus the 50 s the
 *  function has after it (maxDuration 300, a 240 s budget; fix round 1, M7). */
export async function fetchLicence(url: string, deadline: number): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1_000, Math.min(120_000, deadline + 50_000 - Date.now()))) });
  } catch {
    throw new ProviderError("IMPORT_UNREACHABLE", null, false, null);
  }
  if (!response.ok) throw new ProviderError(`IMPORT_HTTP_${response.status}`, response.status, true, null);
  return response;
}

export const cut = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

/** A calendar date as YYYY-MM-DD, or null when the parts are not one. */
export function isoDate(year: string, month: string, day: string): string | null {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return /^\d{4}$/.test(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : null;
}
