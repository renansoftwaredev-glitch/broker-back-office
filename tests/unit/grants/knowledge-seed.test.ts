// Phase 3 Task 9 (spec §5.8, §5.9, §7.2; rulings P3-13, T9-b, T9-c): the knowledge seed list. KNOWLEDGE_SEED is the source of truth; the
// migration holds the same rows as one JSON list between $seed$ markers, compared here row for row, and names no other address.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { FEDERAL_DOMAINS, freshnessDays } from "@/lib/grants/knowledge/licence";
import { KNOWLEDGE_SEED, type SeedItem } from "@/lib/grants/knowledge/seed";

const MIGRATION = readFileSync("supabase/migrations/20261115000900_grants_knowledge_seed.sql", "utf8");
const host = (u: string) => new URL(u).hostname;
const cited = (citation: string): SeedItem => {
  const found = KNOWLEDGE_SEED.filter((s) => s.citation === citation);
  expect(found, citation).toHaveLength(1);
  return found[0]!;
};

// spec §5.8's three groups and its samples, by the name each item is cited by
const OFFICIAL = [
  "89 FR 30046", "NSF 24-1, Chapter I", "NSF 24-1, Chapter II", "NSF 24-1, Chapter III", "NSF 24-1, Chapter IV", "NSF 24-1, Chapter X", "NSF 26-510",
  "NSF notice on AI", "NOT-OD-24-010", "NOT-OD-25-132", "NIH GPS 2.3.11", "G.400", "PA-24-245", "OSTI Phase I tutorial", "Grants.gov scam page",
  "FTC consumer alert, 2026-03-05", "SBA grants page",
];
const CFR = ["2 CFR 200.1", "2 CFR 200.202–200.211", "2 CFR 200.300–200.301", "2 CFR 200.400–200.476", "2 CFR 200 Appendix I", "34 CFR 75.210", "34 CFR 77.1"];
// LIVE CHECK 18 (2026-11-16): every CFR item was read on the eCFR API, none is open. This list records that result, so the open branch of
// the test below has nothing to run on today (fix round 1, M4).
const READ_ON_OFFICIAL_PATH = CFR;
const REPORTED = [
  "NSF 26-200", "NSF 26-202", "PA-27-100", "PA-27-102", "SBA SBIR/STTR Policy Directive", "P.L. 119-83", "DOE SBIR/STTR FOA Part V.A", "USDA NIFA SBIR",
  "7 CFR 3403", "EDA PWEAA NOFO", "13 CFR 301–307", "7 CFR 4280 subpart E", "Grants.gov Learning Center", "OMB 4040-0004", "EO 14332",
];
const SAMPLES = ["NIAID sample applications", "NEH sample narratives"];
// fix round 1 (M2): the citations that are real identifiers (CFR ranges, FR, NSF, NOT, PA, P.L., EO and OMB numbers), the only ones stored
// as version_label; every other key stays in this file
const IDENTIFIERS = [
  ...CFR, "89 FR 30046", "NSF 24-1, Chapter I", "NSF 24-1, Chapter II", "NSF 24-1, Chapter III", "NSF 24-1, Chapter IV", "NSF 24-1, Chapter X", "NSF 26-510",
  "NOT-OD-24-010", "NOT-OD-25-132", "PA-24-245", "NSF 26-200", "NSF 26-202", "PA-27-100", "PA-27-102", "P.L. 119-83", "7 CFR 3403", "13 CFR 301–307",
  "7 CFR 4280 subpart E", "OMB 4040-0004", "EO 14332",
];
// LIVE CHECK 14: research named these non-federal programs; they go through the candidate queue, never the seed
const NON_FEDERAL = /cambridge|boynton|santa monica|nebraska|ohio|techcred|state sbir match/i;
// federal bodies whose sites the licence list leaves out (they stay link only until a person records the licence check)
const OTHER_FEDERAL = ["sbir.gov", "neh.gov"];

// the migration's rows: the JSON list between the $seed$ markers
function migrationRows(): unknown[] {
  const m = MIGRATION.match(/\$seed\$([\s\S]*?)\$seed\$/);
  expect(m, "the migration holds its rows between $seed$ markers").not.toBeNull();
  return JSON.parse(m![1]!) as unknown[];
}

describe("KNOWLEDGE_SEED", () => {
  test("holds spec §5.8's groups and samples, each item once", () => {
    const all = [...OFFICIAL, ...CFR, ...REPORTED, ...SAMPLES];
    expect(KNOWLEDGE_SEED.map((s) => s.citation).sort()).toEqual([...all].sort());
    expect(new Set(KNOWLEDGE_SEED.map((s) => s.source_url)).size).toBe(KNOWLEDGE_SEED.length);
  });

  test("every item has an https official address on a federal body's site", () => {
    for (const s of KNOWLEDGE_SEED) {
      expect(s.source_url, s.citation).toMatch(/^https:\/\/[a-z0-9.-]+\//i);
      const h = host(s.source_url);
      expect([...FEDERAL_DOMAINS, ...OTHER_FEDERAL].some((d) => h === d || h.endsWith(`.${d}`)), `${s.citation}: ${h}`).toBe(true);
    }
  });

  test("read on the official page: verified; reported only: reported", () => {
    for (const c of OFFICIAL) expect(cited(c).evidence_label, c).toBe("verified");
    for (const c of REPORTED) expect(cited(c).evidence_label, c).toBe("reported");
    expect(KNOWLEDGE_SEED.map((s) => s.evidence_label)).not.toContain("verified_mirror");
  });

  test("every item waits for its licence check as link only; the copyrighted samples stay link only, with our own note", () => {
    for (const s of KNOWLEDGE_SEED) expect(s.licence_status, s.citation).toBe("link_only");
    for (const c of SAMPLES) {
      expect(cited(c).doc_type, c).toBe("sample_application");
      expect(cited(c).summary_note, c).toMatch(/copyright/i);
    }
    expect(KNOWLEDGE_SEED.filter((s) => s.doc_type === "sample_application").map((s) => s.citation).sort()).toEqual([...SAMPLES].sort());
  });

  test("version_label holds only a real identifier; the DOE item's Part V.A claim is our unverified note, not its title (fix round 1, M2)", () => {
    for (const s of KNOWLEDGE_SEED) expect(s.version_label, s.citation).toBe(IDENTIFIERS.includes(s.citation) ? s.citation : null);
    const doe = cited("DOE SBIR/STTR FOA Part V.A");
    expect(doe.title).not.toMatch(/Part V\.A/);
    expect(doe.summary_note).toMatch(/Part V\.A.*not yet (read|confirmed) on the official page/);
  });

  test("NIH PA-24-245 is entered as superseded by PA-27-100 (LIVE CHECK 9: PA-27-100 is a reissue of PA-24-245)", () => {
    expect(cited("PA-24-245")).toMatchObject({ superseded: true, superseded_by: "PA-27-100" });
    expect(cited("PA-24-245").source_url).toBe("https://grants.nih.gov/grants/guide/pa-files/PA-24-245.html"); // the path LIVE CHECK 9 read (M9)
    for (const s of KNOWLEDGE_SEED.filter((x) => x.citation !== "PA-24-245")) expect(s, s.citation).toMatchObject({ superseded: false, superseded_by: null });
  });

  test("no item names a non-federal program (LIVE CHECK 14)", () => {
    for (const s of KNOWLEDGE_SEED) expect(`${s.title} ${s.publisher} ${s.citation} ${s.summary_note ?? ""}`, s.citation).not.toMatch(NON_FEDERAL);
  });

  test("a funder item names a funder the funders migration seeds; a global item names none", () => {
    for (const s of KNOWLEDGE_SEED) {
      if (s.scope === "funder") expect(["us:nsf", "us:hhs", "us:hhs-nih"], s.citation).toContain(s.funder_key);
      else expect(s, s.citation).toMatchObject({ scope: "global", funder_key: null });
    }
  });
});

describe("the CFR items (ruling P3-13)", () => {
  test("the official address is on the eCFR or govinfo.gov, never the mirror", () => {
    for (const c of CFR) {
      const s = cited(c);
      expect(["www.ecfr.gov", "www.govinfo.gov"], c).toContain(host(s.source_url));
      expect(host(s.source_url), c).not.toMatch(/law\.cornell\.edu$/);
      expect(s.citation, c).toMatch(/^(2|34) CFR \d+(\.\d+)?/);
      expect(["verified", "reported"], c).toContain(s.evidence_label);
    }
  });

  test("a mirror is the Cornell LII fallback, labelled unofficial mirror; an item without one has no label", () => {
    for (const s of KNOWLEDGE_SEED) {
      if (s.mirror_url === null) expect(s.mirror_label, s.citation).toBeNull();
      else {
        expect(s.mirror_label, s.citation).toBe("unofficial mirror");
        expect(host(s.mirror_url), s.citation).toBe("www.law.cornell.edu"); // ruling T3-b: its real host
      }
    }
  });

  test("verified only when LIVE CHECK 18 read it on the official path; an item left open there is reported", () => {
    for (const c of CFR) expect(cited(c).evidence_label, c).toBe(READ_ON_OFFICIAL_PATH.includes(c) ? "verified" : "reported");
  });
});

describe("the migration", () => {
  test("holds the seed's rows exactly, each with its re-check interval", () => {
    expect(migrationRows()).toEqual(KNOWLEDGE_SEED.map((s) => ({ ...s, freshness_days: freshnessDays(s.doc_type, false) })));
  });

  test("every source_url of the seed appears in it, and it names no other address", () => {
    const urls = new Set(MIGRATION.match(/https:\/\/[^\s"'$]+/g) ?? []);
    for (const s of KNOWLEDGE_SEED) expect(urls.has(s.source_url), s.citation).toBe(true);
    const known = new Set(KNOWLEDGE_SEED.flatMap((s) => (s.mirror_url ? [s.source_url, s.mirror_url] : [s.source_url])));
    expect([...urls].filter((u) => !known.has(u))).toEqual([]);
  });

  test("fetches nothing and writes only live rows", () => {
    expect(MIGRATION).not.toMatch(/http_get|net\.http|pg_net|grant_jobs/i);
    expect(MIGRATION).not.toMatch(/'(fixture|simulated)'/);
  });
});
