// Phase 3 Task 13 (spec §9.2; rulings T10-a, T10-e): linkLevel, the TypeScript side of private.grant_award_link_level. The 14 rows are the
// shared case table of the Task 10 report, also pinned in supabase/tests/grants_p3_awards.test.sql and grants_p3_research_cron.test.sql.
import { describe, expect, it } from "vitest";
import { linkLevel } from "@/lib/grants/awards/match";

// Funders: NSF; HHS with its child NIH. A grant's funderIds are its funder and that funder's descendants.
const NSF = 1;
const HHS = 2;
const NIH = 3;
const of = { NSF: [NSF], HHS: [HHS, NIH], NIH: [NIH], none: [] as number[] };

type Row = [string | null, string[], number | null, string | null, string[], number[], "exact" | "program" | null, string];
const CASES: Row[] = [
  ["24-580", [], null, "NSF 24-580", [], of.none, "exact", "1: equal normalized numbers are exact"],
  ["24-580", ["47.084"], NSF, "24-580", ["47.084"], of.NSF, "exact", "2: exact comes before program"],
  ["24-580", ["47.084"], NSF, "NSF 25-001", ["47.084"], of.NSF, "program", "3: other numbers, a shared listing and the same funder"],
  [null, ["93.855"], NIH, null, ["93.855"], of.HHS, "program", "4: an award of a child of the grant's funder"],
  [null, ["93.855"], HHS, null, ["93.855"], of.NIH, null, "5: a grant of a child funder does not link an award of its parent"],
  [null, ["93.855"], NIH, null, ["93.855"], of.NIH, "program", "6: a grant of a child funder links an award of that child"],
  [null, ["47.084", "47.041"], NSF, null, ["47.041"], of.NSF, "program", "7: an award with two listings links on its second"],
  [null, ["47.084", "47.041"], NSF, null, ["47.084"], of.NSF, "program", "8: an award with two listings links on its first"],
  [null, ["47.084"], HHS, null, ["47.084"], of.NSF, null, "9: a shared listing with another funder"],
  [null, ["47.084"], null, null, ["47.084"], of.NSF, null, "10: a shared listing with no award funder"],
  [null, ["47.084"], NSF, null, ["47.084"], of.none, null, "11: a shared listing with no grant funder"],
  [null, [], NSF, null, [], of.NSF, null, "12: no listing and no number"],
  ["24-580", ["47.084"], NSF, "25-001", ["47.041"], of.NSF, null, "13: other numbers and no shared listing"],
  ["pa-24-245", [], null, " PA-24-245 ", [], of.none, "exact", "14: case and spaces do not matter"],
];

describe("linkLevel (the shared case table)", () => {
  it.each(CASES)("%s / %j / %s against %s / %j / %j gives %s (case %s)", (an, al, af, gn, gl, gf, want) => {
    expect(linkLevel({ opportunity_number: an, assistance_listings: al, funder_id: af }, { opportunity_number: gn, assistance_listings: gl, funderIds: gf })).toBe(want);
  });

  // Task 42a (Gate 3C I-4, eval gap 2): equal numbers are exact only when the dropped agency prefixes agree (when both have one), the award's
  // funder is in the grant's chain, or a listing is shared. Also pinned in supabase/tests/grants_p3_awards.test.sql.
  it("never links another agency's notice as exact once its prefix drops", () => {
    const grant = { opportunity_number: "NSF 26-512", assistance_listings: ["47.084"], funderIds: of.NSF };
    expect(linkLevel({ opportunity_number: "NIH 26-512", assistance_listings: ["93.855"], funder_id: NIH }, grant)).toBeNull();
    expect(linkLevel({ opportunity_number: "NIH 26-512", assistance_listings: [], funder_id: null }, grant)).toBeNull();
    // the same digits stay exact on any one of the three
    expect(linkLevel({ opportunity_number: "NSF 26-512", assistance_listings: [], funder_id: null }, grant)).toBe("exact");
    expect(linkLevel({ opportunity_number: "NIH 26-512", assistance_listings: [], funder_id: NSF }, grant)).toBe("exact");
    expect(linkLevel({ opportunity_number: "NIH 26-512", assistance_listings: ["47.084"], funder_id: NIH }, grant)).toBe("exact");
  });

  it("never calls two missing numbers equal, nor two numbers that normalize to nothing", () => {
    const award = { opportunity_number: null, assistance_listings: [], funder_id: NSF };
    expect(linkLevel(award, { opportunity_number: null, assistance_listings: [], funderIds: of.NSF })).toBeNull();
    expect(linkLevel({ ...award, opportunity_number: "  " }, { opportunity_number: "NSF ", assistance_listings: [], funderIds: of.NSF })).toBeNull();
  });
});
