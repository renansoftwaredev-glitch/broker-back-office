// Grant intelligence Task 22 (Review Focus 4; R1): a grant staff enter by hand is matched against the Finder's records by its official
// address's host and path, and by its opportunity number, before it is added.
import { beforeEach, expect, test } from "vitest";
import type { Supabase } from "@/lib/actions/common";
import { duplicateKey, findDuplicates } from "@/lib/grants/duplicates";
import { fake } from "../actions/fake-supabase";

const supabase = () => fake.client() as unknown as Supabase;
beforeEach(() => fake.reset());

test("the same Grants.gov page with www., another case, a trailing slash and a query is one key (Review Focus 4)", () => {
  expect(duplicateKey("https://www.Grants.gov/search-results-detail/123/?x=1")).toBe(duplicateKey("https://grants.gov/search-results-detail/123"));
});

test("the key is the host lower-cased without www. and the path without its trailing slash; no query or fragment; the path keeps its case", () => {
  expect(duplicateKey("https://WWW.Example.ORG/Grants/Arts/#apply")).toBe("example.org/Grants/Arts");
  expect(duplicateKey("https://example.org/")).toBe("example.org");
  expect(duplicateKey("https://example.org")).toBe("example.org");
  expect(duplicateKey("https://example.org/grants//")).toBe("example.org/grants");
  expect(duplicateKey("https://example.org/a")).not.toBe(duplicateKey("https://example.org/A"));
  expect(duplicateKey("https://www2.example.org/a")).not.toBe(duplicateKey("https://example.org/a"));
  expect(duplicateKey("not an address")).toBe("");
});

const MINE = "owner_agency_id.is.null,and(owner_agency_id.eq.3,review_state.neq.rejected)";

test("finds the records with the same host and path, and those with the same opportunity number from the same funder or host (Minor 2)", async () => {
  fake.okOnce("grant_opportunities.select", []); // the exact addresses
  fake.okOnce("grant_opportunities.select", [
    { id: 4, title: "Rural Arts &amp; Crafts", funder_name: "Department of Arts", official_url: "https://www.grants.gov/search-results-detail/123/" },
    { id: 5, title: "Another page", funder_name: "Department of Arts", official_url: "https://grants.gov/search-results-detail/1234" }, // a longer path: not the same page
  ]);
  fake.okOnce("grant_opportunities.select", [
    { id: 4, title: "Rural Arts &amp; Crafts", funder_name: "Department of Arts", official_url: "https://www.grants.gov/search-results-detail/123/" },
    { id: 9, title: "Same number, same funder", funder_name: "  health &amp; HUMAN   services ", official_url: "https://www.hhs.gov/grants/9" },
    { id: 10, title: "Same number, another funder elsewhere", funder_name: "State of Iowa", official_url: "https://iowa.gov/grants/10" },
    { id: 11, title: "Same number, same host", funder_name: null, official_url: "https://WWW.grants.gov/search-results-detail/77" },
  ]);
  const found = await findDuplicates(supabase(), {
    official_url: "https://grants.gov/search-results-detail/123?x=1", opportunity_number: "  HHS-2026-001 ", funder_name: "Health & Human Services", agency_id: 3,
  });
  expect(found).toEqual([
    { id: 4, title: "Rural Arts & Crafts", by: "page" }, { id: 9, title: "Same number, same funder", by: "number" }, { id: 11, title: "Same number, same host", by: "number" },
  ]);
  const [exact, byUrl, byNumber] = fake.all("grant_opportunities.select");
  // R1: a member of two agencies never matches the other agency's staff records; I-2: nor the agency's own rejected ones, so a grant
  // rejected in review can be entered again, corrected
  for (const read of [exact, byUrl, byNumber]) expect(read!.filters).toContainEqual(["or", MINE]);
  expect(exact!.filters).toContainEqual(["in", "official_url", [
    "https://grants.gov/search-results-detail/123", "https://grants.gov/search-results-detail/123/",
    "https://www.grants.gov/search-results-detail/123", "https://www.grants.gov/search-results-detail/123/",
  ]]);
  expect(byUrl!.filters).toContainEqual(["ilike", "official_url", "%grants.gov/search-results-detail/123%"]);
  expect(byNumber!.filters).toContainEqual(["ilike", "opportunity_number", "HHS-2026-001"]);
});

test("an exact address is found even past the cap on the wider search (review 1, Minor 10)", async () => {
  fake.okOnce("grant_opportunities.select", [{ id: 7, title: "The home page grant", official_url: "https://www.example.org/" }]);
  fake.okOnce("grant_opportunities.select", Array.from({ length: 200 }, (_, i) => ({ id: 100 + i, title: "Other", official_url: `https://example.org/p/${i}` })));
  expect(await findDuplicates(supabase(), { official_url: "https://example.org", agency_id: 3 })).toEqual([{ id: 7, title: "The home page grant", by: "page" }]);
  expect(fake.all("grant_opportunities.select")[0]!.filters).toContainEqual(["in", "official_url", ["https://example.org", "https://example.org/", "https://www.example.org", "https://www.example.org/"]]);
});

test("a wildcard in the address or the number is matched as itself; no number, no third read", async () => {
  fake.ok("grant_opportunities.select", []);
  expect(await findDuplicates(supabase(), { official_url: "https://example.org/grant_100%25", agency_id: 3 })).toEqual([]);
  expect(fake.all("grant_opportunities.select")).toHaveLength(2);
  expect(fake.all("grant_opportunities.select")[1]!.filters).toContainEqual(["ilike", "official_url", "%example.org/grant\\_100\\%25%"]);
  fake.reset();
  fake.ok("grant_opportunities.select", []);
  await findDuplicates(supabase(), { official_url: "https://example.org/a", opportunity_number: "AB_1%", agency_id: 3 });
  expect(fake.all("grant_opportunities.select")[2]!.filters).toContainEqual(["ilike", "opportunity_number", "AB\\_1\\%"]);
});

test("a read that fails says so in words, never the database's text", async () => {
  fake.fail("grant_opportunities.select", { code: "57014", message: "raw database text" });
  await expect(findDuplicates(supabase(), { official_url: "https://example.org/a", agency_id: 3 })).rejects.toMatchObject({
    result: { ok: false, error: "Could not check the Grant Finder for this grant. Please try again." },
  });
});
