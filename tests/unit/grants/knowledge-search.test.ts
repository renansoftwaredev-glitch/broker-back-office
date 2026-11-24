import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { knowledgeQuery, searchAwards, searchKnowledge, searchProfileItems } from "@/lib/grants/knowledge/search";

// Phase 3 Task 8 (spec §7.4): searchKnowledge sends the typed filters as grant_knowledge_search's keys and reads its rows as section hits;
// knowledgeQuery reads the Knowledge page's address. The database's rules are supabase/tests/grants_p3_knowledge_search.test.sql's.
function db(result: { data: unknown; error: { code?: string } | null }) {
  const calls: { fn: string; args: unknown }[] = [];
  const client = { rpc: async (fn: string, args: unknown) => (calls.push({ fn, args }), result) } as unknown as SupabaseClient<Database>;
  return { client, calls };
}

const ROW = {
  section_id: 9, heading: "Cost sharing", headline: "\u0002Cost\u0003 sharing is not required.", item_id: 3, title: "Uniform guidance", version_label: "2024",
  licence_status: "public_domain_us_gov", source_url: "https://www.hhs.gov/guide.pdf", retrieved_at: "2026-11-15T10:00:00Z", superseded_by_title: null, data_origin: "live",
  attribution_text: null,
};

describe("searchKnowledge", () => {
  it("sends only the filters given, as the function's keys", async () => {
    const { client, calls } = db({ data: [], error: null });
    await searchKnowledge(client, "  cost sharing ", { agencyId: 3, funderId: 4, sectionKinds: ["eligibility"], docTypes: [], includeSuperseded: false, limit: 5 });
    expect(calls).toEqual([{ fn: "grant_knowledge_search", args: { p_query: "cost sharing", p_filters: { agency_id: 3, funder_id: 4, section_kind: ["eligibility"] }, p_limit: 5 } }]);
    await searchKnowledge(client, "x", { opportunityId: 2, assistanceListing: "10.080", licenceStatuses: ["link_only"], scope: "funder", includeSuperseded: true });
    expect(calls[1]!.args).toEqual({
      p_query: "x", p_limit: 20,
      p_filters: { opportunity_id: 2, assistance_listing: "10.080", licence_status: ["link_only"], scope: "funder", include_superseded: true },
    });
  });

  it("reads each row as a section hit", async () => {
    const { client } = db({ data: [ROW, { ...ROW, section_id: 10, headline: null, superseded_by_title: "New guide", data_origin: "fixture", attribution_text: "Example, CC BY 4.0" }], error: null });
    expect(await searchKnowledge(client, "cost sharing")).toEqual([
      { kind: "section", id: 9, title: "Uniform guidance", heading: "Cost sharing", versionLabel: "2024", headline: "\u0002Cost\u0003 sharing is not required.",
        licenceStatus: "public_domain_us_gov", sourceUrl: "https://www.hhs.gov/guide.pdf", retrievedAt: "2026-11-15T10:00:00Z", supersededBy: null, dataOrigin: "live", attribution: null },
      { kind: "section", id: 10, title: "Uniform guidance", heading: "Cost sharing", versionLabel: "2024", headline: null,
        licenceStatus: "public_domain_us_gov", sourceUrl: "https://www.hhs.gov/guide.pdf", retrievedAt: "2026-11-15T10:00:00Z", supersededBy: "New guide", dataOrigin: "fixture",
        attribution: "Example, CC BY 4.0" },
    ]);
  });

  it("a blank query asks nothing; a database error says its code only", async () => {
    const blank = db({ data: [ROW], error: null });
    expect(await searchKnowledge(blank.client, "   ")).toEqual([]);
    expect(blank.calls).toEqual([]);
    const failing = db({ data: null, error: { code: "42501" } });
    await expect(searchKnowledge(failing.client, "cost")).rejects.toThrow("Could not search the knowledge store (database error 42501)");
  });
});

// Phase 3 Task 10 (ruling T10-b): searchAwards sends the typed filters as grant_award_search's keys, with the same 200-character cap.
describe("searchAwards", () => {
  const AWARD = {
    award_id: 4, award_number: "2400001", title: "Ocean sensor network", recipient_name: "Coastal Labs Inc", recipient_state: "CA",
    recipient_classes: ["small_business"], amount_obligated_cents: 50000000, fiscal_year: 2025, award_date: "2025-03-01", assistance_listings: ["47.084"],
    funder_id: 7, official_url: "https://www.usaspending.gov/award/ASST_NON_1", retrieved_at: "2026-11-16T10:00:00Z", data_origin: "live",
  };

  it("sends only the filters given, as the function's keys, and returns the rows", async () => {
    const { client, calls } = db({ data: [AWARD], error: null });
    expect(await searchAwards(client, "  ocean  ", { funderId: 7, assistanceListing: "47.084", fiscalYear: 2025, recipientState: "CA",
      recipientClass: "small_business", limit: 5 })).toEqual([AWARD]);
    await searchAwards(client, "ocean", { funderId: null, recipientClass: undefined });
    expect(calls).toEqual([
      { fn: "grant_award_search", args: { p_query: "ocean", p_limit: 5,
        p_filters: { funder_id: 7, assistance_listing: "47.084", fiscal_year: 2025, recipient_state: "CA", recipient_class: "small_business" } } },
      { fn: "grant_award_search", args: { p_query: "ocean", p_filters: {}, p_limit: 20 } },
    ]);
  });

  it("cuts the query at 200 characters; a blank one asks nothing; a database error says its code only", async () => {
    const { client, calls } = db({ data: [], error: null });
    await searchAwards(client, "a".repeat(250));
    expect((calls[0]!.args as { p_query: string }).p_query).toBe("a".repeat(200));
    expect(await searchAwards(client, "   ")).toEqual([]);
    expect(calls).toHaveLength(1);
    const failing = db({ data: null, error: { code: "42501" } });
    await expect(searchAwards(failing.client, "ocean")).rejects.toThrow("Could not search the award records (database error 42501)");
  });
});

// Phase 3 Task 22: searchProfileItems sends the typed filters as grant_profile_item_search's keys, with the same cap. The database's rules
// (approved research only, removals hidden) are supabase/tests/grants_p3_profiles.test.sql's.
describe("searchProfileItems", () => {
  it("sends only the filters given, as the function's keys, and returns the rows; a blank query asks nothing; an error says its code only", async () => {
    const ROW_ITEM = { item_id: 5, profile_id: 2, statement: "Applications have a page limit.", headline: null, part: "submission_rule" };
    const { client, calls } = db({ data: [ROW_ITEM], error: null });
    expect(await searchProfileItems(client, "  page limit ", { agencyId: 3, opportunityId: 9, parts: ["submission_rule"], claimTypes: [], limit: 5 }))
      .toEqual([ROW_ITEM]);
    await searchProfileItems(client, "a".repeat(250), { funderId: 4, claimTypes: ["official_requirement"] });
    expect(await searchProfileItems(client, "   ")).toEqual([]);
    expect(calls).toEqual([
      { fn: "grant_profile_item_search", args: { p_query: "page limit", p_limit: 5, p_filters: { agency_id: 3, opportunity_id: 9, part: ["submission_rule"] } } },
      { fn: "grant_profile_item_search", args: { p_query: "a".repeat(200), p_limit: 20, p_filters: { funder_id: 4, claim_type: ["official_requirement"] } } },
    ]);
    const failing = db({ data: null, error: { code: "42501" } });
    await expect(searchProfileItems(failing.client, "page")).rejects.toThrow("Could not search the funder research (database error 42501)");
  });
});

describe("knowledgeQuery", () => {
  it("reads the search and the filters it knows", () => {
    const { q, filters, filtered } = knowledgeQuery({ q: " cost sharing ", kind: "eligibility", doc: "nofo", licence: "link_only", funder: "12", aln: "10.080", old: "1" });
    expect(q).toBe("cost sharing");
    expect(filtered).toBe(true);
    expect(filters).toEqual({ funderId: 12, assistanceListing: "10.080", docTypes: ["nofo"], sectionKinds: ["eligibility"], licenceStatuses: ["link_only"], includeSuperseded: true });
  });

  it("leaves out a value it does not know, and takes the first of a repeated one", () => {
    const { filters, filtered, values } = knowledgeQuery({ q: ["first", "second"], kind: "drop table", doc: "playbooks", licence: "", funder: "0", aln: "10080", old: "yes" });
    expect(values.q).toBe("first");
    expect(filtered).toBe(false);
    expect(filters).toEqual({ funderId: null, assistanceListing: null, docTypes: [], sectionKinds: [], licenceStatuses: [], includeSuperseded: false });
  });
});
