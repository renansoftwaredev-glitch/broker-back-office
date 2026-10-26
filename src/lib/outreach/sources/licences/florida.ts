// Task R6a-2: Florida DBPR's licensee files (spec "The import runner"): construction (CONSTRUCTIONLICENSE_1.csv, board 06) and electrical
// contractors (lic08el.csv, board 08), refreshed weekly, public records under Chapter 119. No phone, website or email in either.
// Layout (DBPR's "File Layout Information", read 2026-10-25; the sample measured the construction file without a header row): Board Number,
// Occupation Code (the letters: CAC, CFC, ...), Licensee Name, Doing Business as Name, Class Code, Address Line 1-3, City, State, Zip,
// County Code, License Number, Primary Status, Secondary Status, Original Licensure Date, Effective Date, Expiration Date, Blank, Renewal
// Period, Alternate Lic#. Only current (C) and active (A) licences are kept, so NULL & VOID, inactive and delinquent rows never are.
// The Licensee Name is the licensed person's: never imported (a full owner name); the business name is the "Doing Business as" name only.
// The address is the licensee's address of record, which for a sole proprietor can be a home: no street line is ever imported, only the
// city, state and ZIP, and the county (fix round 1).
import Papa from "papaparse";
import { cut, isoDate, type LicenceRow, type LicenceTrade } from "./index";

// DBPR's occupation codes ("Understanding DBPR Codes", read 2026-10-25): air conditioning and mechanical are HVAC; alarm system contractors
// (EF, EG, EY, EZ) and the specialties are not electrical contractors
const CODES: Record<"construction" | "electrical", Record<string, LicenceTrade>> = {
  construction: { CAC: "hvac", RA: "hvac", CMC: "hvac", RM: "hvac", CFC: "plumbing", RF: "plumbing", CCC: "roofing", RC: "roofing" },
  electrical: { EC: "electrical", ER: "electrical" },
};

// DBPR's county codes 11 to 77 in its own order (same page): 23 is Dade, and St. Johns (65) and St. Lucie (66) come before Santa Rosa (67)
const COUNTIES = (
  "ALACHUA,BAKER,BAY,BRADFORD,BREVARD,BROWARD,CALHOUN,CHARLOTTE,CITRUS,CLAY,COLLIER,COLUMBIA,DADE,DESOTO,DIXIE,DUVAL,ESCAMBIA,FLAGLER," +
  "FRANKLIN,GADSDEN,GILCHRIST,GLADES,GULF,HAMILTON,HARDEE,HENDRY,HERNANDO,HIGHLANDS,HILLSBOROUGH,HOLMES,INDIAN RIVER,JACKSON,JEFFERSON," +
  "LAFAYETTE,LAKE,LEE,LEON,LEVY,LIBERTY,MADISON,MANATEE,MARION,MARTIN,MONROE,NASSAU,OKALOOSA,OKEECHOBEE,ORANGE,OSCEOLA,PALM BEACH,PASCO," +
  "PINELLAS,POLK,PUTNAM,ST. JOHNS,ST. LUCIE,SANTA ROSA,SARASOTA,SEMINOLE,SUMTER,SUWANNEE,TAYLOR,UNION,VOLUSIA,WAKULLA,WALTON,WASHINGTON"
).split(",");

function row(c: string[], board: "construction" | "electrical"): LicenceRow | null {
  const [, code = "", , dba, , , , , city, state, zip, county = "", number = "", primary, secondary, , , expires = "", , , alternate] = c;
  const trade = Object.hasOwn(CODES[board], code) ? CODES[board][code] : undefined;
  if (!trade || primary !== "C" || secondary !== "A") return null;
  const licence = cut(alternate || (number ? `${code}${number}` : ""), 40);
  if (!licence) return null;
  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(expires);
  return {
    state: "FL",
    board: board === "construction" ? "dbpr_construction" : "dbpr_electrical",
    licence_type: code,
    trade,
    licence_number: licence,
    business_name: cut(dba, 300),
    address: cut([city, [state, zip].filter(Boolean).join(" ")].filter(Boolean).join(", "), 300),
    county: /^\d+$/.test(county) ? (COUNTIES[Number(county) - 11] ?? null) : null,
    phone_e164: null,
    phone_personal: false,
    expires_on: date ? isoDate(date[3]!, date[1]!, date[2]!) : null,
  };
}

/** One DBPR licensee file's current, active licences in our trades. Parsed row by row in 1 MB chunks: the real 47 MB construction file
 *  (263,858 rows) read as one string grew the process to 2.8 GB; in chunks it peaks near 300 MB (fix round 1, live check). */
export function parseDbpr(csv: string, board: "construction" | "electrical"): LicenceRow[] {
  const rows: LicenceRow[] = [];
  Papa.parse<string[]>(csv, {
    skipEmptyLines: true,
    chunkSize: 1 << 20,
    step: ({ data }) => {
      const kept = row(data.map((cell) => cell.trim()), board); // a header row's code ("Occupation Code") is not a trade's
      if (kept) rows.push(kept);
    },
  });
  return rows;
}
