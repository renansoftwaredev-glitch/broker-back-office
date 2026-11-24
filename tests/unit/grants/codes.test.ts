// Grant intelligence Task 3 (spec §5.1, §7.1, F1): the applicant category comes from entity_type alone. Size never decides a code: whether
// 22 or 23 applies is the small_business_size check's (Task 19), against the program's rule.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APPLICANT_CODES, applicantCodesFor } from "@/lib/grants/codes";
import { ENTITY_TYPES, type FactKey } from "@/lib/grants/facts";
import type { ProfileEntry } from "@/lib/grants/profile";

// a profile with one entry per value, ids from 1 in order
const profileOf = (values: Partial<Record<FactKey, unknown>>, confirmed: boolean): Map<FactKey, ProfileEntry> =>
  new Map(Object.entries(values).map(([key, value], i) => [key as FactKey, { key: key as FactKey, factId: i + 1, value, confirmed }]));

describe("applicantCodesFor", () => {
  it("maps a confirmed LLC to both for-profit codes and leaves size to the program's rule", () => {
    expect(applicantCodesFor(profileOf({ entity_type: "llc", employees: 12 }, true))).toEqual({ codes: ["22", "23"], forProfit: true, factIds: [expect.any(Number)], confirmed: true });
  });

  it("maps a 501(c)(3) to 12 and returns null without entity_type", () => {
    expect(applicantCodesFor(profileOf({ entity_type: "nonprofit_501c3" }, false))).toEqual({ codes: ["12"], forProfit: false, factIds: [1], confirmed: false });
    expect(applicantCodesFor(profileOf({ state: "TX", employees: 12 }, true))).toBeNull();
    expect(applicantCodesFor(profileOf({ entity_type: "partnership_of_sorts" }, true))).toBeNull();
  });

  it("says nothing about profit for an organization of type other", () => {
    expect(applicantCodesFor(profileOf({ entity_type: "other" }, true))).toEqual({ codes: ["25"], forProfit: null, factIds: [1], confirmed: true });
    expect(applicantCodesFor(profileOf({ entity_type: "individual" }, true))?.forProfit).toBe(false);
  });

  it("gives every for-profit type 22 and 23 whatever its size, and every type codes from the official list", () => {
    for (const type of ["sole_prop", "llc", "s_corp", "c_corp", "partnership", "cooperative"]) {
      for (const employees of [1, 499, 5000]) {
        expect(applicantCodesFor(profileOf({ entity_type: type, employees: { count: employees, basis: "now" }, annual_revenue: { cents: employees * 1e8, fiscal_year: 2025 } }, true))).toMatchObject({ codes: ["22", "23"], forProfit: true });
      }
    }
    for (const type of ENTITY_TYPES) {
      const r = applicantCodesFor(profileOf({ entity_type: type }, true));
      expect(r?.codes.length, type).toBeGreaterThan(0);
      for (const code of r!.codes) expect(Object.hasOwn(APPLICANT_CODES, code), `${type} ${code}`).toBe(true);
    }
  });

  it("reads no size fact anywhere in codes.ts (F1)", () => {
    expect(readFileSync("src/lib/grants/codes.ts", "utf8")).not.toMatch(/employees|revenue|receipts|size_standard|affiliate/);
  });
});

describe("APPLICANT_CODES", () => {
  it("holds the official Grants.gov applicant codes in words", () => {
    expect(Object.keys(APPLICANT_CODES).sort()).toEqual(["00", "01", "02", "04", "05", "06", "07", "08", "11", "12", "13", "20", "21", "22", "23", "25", "99"]);
    expect(APPLICANT_CODES["23"]).toBe("Small businesses");
    expect(APPLICANT_CODES["12"]).toBe("Nonprofits with 501(c)(3), other than higher education");
  });

  // FR-7 round 7 (ruling FR-bo): private.grant_is_bare_type (20261124100212) is a closed vocabulary of type-name words. The pgTAP file asks
  // SQL about every label; this proves its rows are these labels, so a new or reworded label fails here until SQL is asked about it.
  it("every label is asked of private.grant_is_bare_type in the pgTAP file, and only 25 and 99 name no type", () => {
    const sql = readFileSync("supabase/tests/grants_p3_drafted_rule_groups.test.sql", "utf8");
    const block = sql.slice(sql.indexOf("-- APPLICANT_CODES (codes.ts): begin"), sql.indexOf("-- APPLICANT_CODES (codes.ts): end"));
    const rows = [...block.matchAll(/\('(\d\d)', '([^']*)', (true|false)\)/g)].map((m) => [m[1], m[2], m[3] === "true"]);
    const labels = Object.entries(APPLICANT_CODES).sort(([a], [b]) => a.localeCompare(b));
    expect(rows).toEqual(labels.map(([code, label]) => [code, label, code !== "25" && code !== "99"]));
  });
});
