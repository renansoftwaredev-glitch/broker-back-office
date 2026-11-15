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

test("finds the records with the same host and path, and those with the same opportunity number, among the public and the agency's own", async () => {
  fake.okOnce("grant_opportunities.select", [
    { id: 4, title: "Rural Arts &amp; Crafts", official_url: "https://www.grants.gov/search-results-detail/123/" },
    { id: 5, title: "Another page", official_url: "https://grants.gov/search-results-detail/1234" }, // a longer path: not the same page
  ]);
  fake.okOnce("grant_opportunities.select", [
    { id: 4, title: "Rural Arts &amp; Crafts", official_url: "https://www.grants.gov/search-results-detail/123/" },
    { id: 9, title: "Same number", official_url: "https://www.hhs.gov/grants/9" },
  ]);
  const found = await findDuplicates(supabase(), { official_url: "https://grants.gov/search-results-detail/123?x=1", opportunity_number: "  HHS-2026-001 ", agency_id: 3 });
  expect(found).toEqual([{ id: 4, title: "Rural Arts & Crafts" }, { id: 9, title: "Same number" }]);
  const [byUrl, byNumber] = fake.all("grant_opportunities.select");
  // R1: a member of two agencies never matches the other agency's staff records
  expect(byUrl!.filters).toContainEqual(["or", "owner_agency_id.is.null,owner_agency_id.eq.3"]);
  expect(byUrl!.filters).toContainEqual(["ilike", "official_url", "%grants.gov/search-results-detail/123%"]);
  expect(byNumber!.filters).toContainEqual(["or", "owner_agency_id.is.null,owner_agency_id.eq.3"]);
  expect(byNumber!.filters).toContainEqual(["ilike", "opportunity_number", "HHS-2026-001"]);
});

test("a wildcard in the address or the number is matched as itself; no number, no second read", async () => {
  fake.ok("grant_opportunities.select", []);
  expect(await findDuplicates(supabase(), { official_url: "https://example.org/grant_100%25", agency_id: 3 })).toEqual([]);
  expect(fake.one("grant_opportunities.select").filters).toContainEqual(["ilike", "official_url", "%example.org/grant\\_100\\%25%"]);
  fake.reset();
  fake.ok("grant_opportunities.select", []);
  await findDuplicates(supabase(), { official_url: "https://example.org/a", opportunity_number: "AB_1%", agency_id: 3 });
  expect(fake.all("grant_opportunities.select")[1]!.filters).toContainEqual(["ilike", "opportunity_number", "AB\\_1\\%"]);
});

test("a read that fails says so in words, never the database's text", async () => {
  fake.fail("grant_opportunities.select", { code: "57014", message: "raw database text" });
  await expect(findDuplicates(supabase(), { official_url: "https://example.org/a", agency_id: 3 })).rejects.toMatchObject({
    result: { ok: false, error: "Could not check the Grant Finder for this grant. Please try again." },
  });
});
