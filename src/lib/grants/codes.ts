// Grant intelligence Task 3 (spec §5.1, §7.1, F1): the Grants.gov applicant codes, and the applicant's own codes from its entity type alone.
// codes lists every category the type may fall in. A program that allows only some of them needs another check to decide: for a for-profit,
// 22 or 23 is settled only by the small_business_size comparator (Task 19) against the program's rule. Nothing here reads a size fact.
// forProfit is null for `other`: whether such an organization is a for-profit is not known.
import type { EntityType, FactKey } from "./facts";
import type { ProfileEntry } from "./profile";

// grants.gov/api/status-codes; under 25 and 99 the eligibility text decides
export const APPLICANT_CODES: Readonly<Record<string, string>> = {
  "00": "State governments",
  "01": "County",
  "02": "City or township",
  "04": "Special district",
  "05": "Independent school districts",
  "06": "Public and state higher education",
  "07": "Federally recognized tribal governments",
  "08": "Public or Indian housing authorities",
  "11": "Other tribal organizations",
  "12": "Nonprofits with 501(c)(3), other than higher education",
  "13": "Nonprofits without 501(c)(3), other than higher education",
  "20": "Private higher education",
  "21": "Individuals",
  "22": "For-profits other than small businesses",
  "23": "Small businesses",
  "25": "Others: see the eligibility text",
  "99": "Unrestricted: subject to the eligibility text",
};

const FOR_PROFIT = ["22", "23"];
const BY_TYPE: Record<EntityType, string[]> = {
  sole_prop: FOR_PROFIT,
  llc: FOR_PROFIT,
  s_corp: FOR_PROFIT,
  c_corp: FOR_PROFIT,
  partnership: FOR_PROFIT,
  cooperative: FOR_PROFIT, // a nonprofit cooperative is entered as nonprofit_other
  nonprofit_501c3: ["12"],
  nonprofit_other: ["13"],
  tribal_government: ["07"],
  tribal_org: ["11"],
  // state or local government: which level is not asked, so a program open to only some levels is left to the check
  government: ["00", "01", "02", "04", "08"],
  school_district: ["05"],
  college_public: ["06"],
  college_private: ["20"],
  individual: ["21"],
  other: ["25"],
};

export function applicantCodesFor(profile: Map<FactKey, ProfileEntry>): { codes: string[]; forProfit: boolean | null; factIds: number[]; confirmed: boolean } | null {
  const entry = profile.get("entity_type");
  const codes = entry && typeof entry.value === "string" && Object.hasOwn(BY_TYPE, entry.value) ? BY_TYPE[entry.value as EntityType] : undefined;
  if (!entry || !codes) return null;
  return { codes: [...codes], forProfit: entry.value === "other" ? null : codes === FOR_PROFIT, factIds: [entry.factId], confirmed: entry.confirmed };
}
