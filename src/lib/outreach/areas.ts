// Task R6a-7 (New run, step 2; EN416): the areas a run can work through, as coverage-plan areas ({key, name, state}). R6a-0's three Florida
// metros (sources/overture.ts METROS: the import clips them to their counties), Florida's 67 counties and Texas's largest counties, each
// named as the import clips it ("<Name> County"). A Texas area is offered only while Texas is on (OB017), and says why in words. Pure.
// ponytail: Texas lists its 12 largest counties; add the rest when Trifecta's Texas registration turns the setting on.
export type Area = { key: string; name: string; state: "FL" | "TX" };

const FLORIDA = ["Alachua", "Baker", "Bay", "Bradford", "Brevard", "Broward", "Calhoun", "Charlotte", "Citrus", "Clay", "Collier", "Columbia", "DeSoto", "Dixie",
  "Duval", "Escambia", "Flagler", "Franklin", "Gadsden", "Gilchrist", "Glades", "Gulf", "Hamilton", "Hardee", "Hendry", "Hernando", "Highlands", "Hillsborough",
  "Holmes", "Indian River", "Jackson", "Jefferson", "Lafayette", "Lake", "Lee", "Leon", "Levy", "Liberty", "Madison", "Manatee", "Marion", "Martin", "Miami-Dade",
  "Monroe", "Nassau", "Okaloosa", "Okeechobee", "Orange", "Osceola", "Palm Beach", "Pasco", "Pinellas", "Polk", "Putnam", "St. Johns", "St. Lucie", "Santa Rosa",
  "Sarasota", "Seminole", "Sumter", "Suwannee", "Taylor", "Union", "Volusia", "Wakulla", "Walton", "Washington"];
const TEXAS = ["Harris", "Dallas", "Tarrant", "Bexar", "Travis", "Collin", "Denton", "Hidalgo", "Fort Bend", "El Paso", "Williamson", "Montgomery"];

/** A county's key, as the run's plan and the import store it: "glades-county-fl". */
export const areaKey = (name: string, state: string): string => `${name}-${state}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const county = (state: "FL" | "TX") => (name: string): Area => ({ key: areaKey(`${name} County`, state), name: `${name} County`, state });
export const AREAS: readonly Area[] = [
  { key: "tampa-bay", name: "Tampa Bay", state: "FL" },
  { key: "orlando", name: "Orlando", state: "FL" },
  { key: "jacksonville", name: "Jacksonville", state: "FL" },
  ...FLORIDA.map(county("FL")),
  ...TEXAS.map(county("TX")),
];

export const TEXAS_UNAVAILABLE = "Unavailable, Texas needs registration first";

/** The New run picker's choices: every area, a Texas one disabled with its reason while Texas is off. */
export const areaChoices = (texas: boolean): { key: string; label: string; disabled: boolean }[] =>
  AREAS.map((a) => {
    const off = a.state === "TX" && !texas;
    return { key: a.key, label: `${a.name}, ${a.state}${off ? `: ${TEXAS_UNAVAILABLE}` : ""}`, disabled: off };
  });
