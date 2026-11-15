// Grant intelligence Task 21 (spec §6, §10; F4; rulings T13-j, T15 Minor 7, T21-a): the Grant Finder's query and the words the Finder and a
// grant's page show. The query schema (q trimmed and capped, amounts in order, other funding types off by default), the filters the search
// sends, source HTML as plain paragraphs, and when a grant's detail is read again.
import { describe, expect, it, vi } from "vitest";
import { queueDetailFetch } from "@/lib/grants/detail-fetch";
import {
  awardWords, detailDue, FINDER_PAGE, finderQuerySchema, fundingLabel, httpsUrl, parseFinderQuery, plainText, searchOpportunities, sourceName, sourceText,
} from "@/lib/grants/search";

// the service-role client queueDetailFetch makes: the grant_jobs read it filters, and the queue calls it makes
const jobs = vi.hoisted(() => ({ existing: [] as { id: number }[], filters: [] as string[], calls: [] as unknown[], error: null as { code: string } | null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => (jobs.filters.push(`${table}.${c}=${String(v)}`), b),
        gte: (c: string, v: unknown) => (jobs.filters.push(`${table}.${c}>=${String(v)}`), b),
        limit: async () => ({ data: jobs.error ? null : jobs.existing, error: jobs.error }),
      };
      return b;
    },
    rpc: async (name: string, args: unknown) => (jobs.calls.push({ name, args }), { data: 9, error: null }),
  }),
}));

describe("finderQuerySchema", () => {
  it("trims q and caps it at 200 characters", () => {
    expect(finderQuerySchema.parse({ q: "  bakery ovens  " }).q).toBe("bakery ovens");
    const long = finderQuerySchema.parse({ q: ` ${"a".repeat(250)} ` }).q;
    expect(long).toHaveLength(200);
  });

  it("refuses a lowest amount above the highest, on the highest amount", () => {
    const parsed = finderQuerySchema.safeParse({ amount_min: "50000", amount_max: "1000" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path.join("."))).toEqual(["amount_max"]);
    expect(finderQuerySchema.parse({ amount_min: "1000", amount_max: "1000" })).toMatchObject({ amount_min: 1000, amount_max: 1000 });
  });

  it("defaults to grants only, page 1 and no status, applicant or other filter", () => {
    expect(finderQuerySchema.parse({})).toEqual({ q: "", status: [], applicant: [], funder: "", other_types: false, page: 1 });
    expect(finderQuerySchema.parse({ other_types: "on" }).other_types).toBe(true);
    expect(finderQuerySchema.parse({ other_types: "" }).other_types).toBe(false);
  });

  it("reads repeated statuses and leaves empty fields out", () => {
    expect(finderQuerySchema.parse({ status: ["open", "upcoming", "open"], amount_min: "", closes_within_days: "", aln: "" })).toEqual(
      { q: "", status: ["open", "upcoming"], applicant: [], funder: "", other_types: false, page: 1 },
    );
  });
});

describe("parseFinderQuery", () => {
  it("drops a field that does not parse and says why only for the amounts a person typed", () => {
    const { query, problems } = parseFinderQuery({ q: "ovens", status: "nonsense", amount_min: "9000", amount_max: "10", page: "-3", source: "elsewhere" });
    expect(query).toEqual({ q: "ovens", status: [], applicant: [], funder: "", other_types: false, page: 1, amount_min: 9000 });
    expect(problems).toEqual(["The highest amount is less than the lowest. It is left out of the search."]);
  });
  it("takes the first value of a field that is not a list", () => {
    expect(parseFinderQuery({ q: ["one", "two"], status: "open" }).query).toMatchObject({ q: "one", status: ["open"] });
  });
});

// A stand-in for the Supabase client: every call is recorded and returns the same builder, which resolves to no rows.
function fake() {
  const calls: string[] = [];
  const builder: Record<string, unknown> = new Proxy({}, {
    get(_, name: string) {
      if (name === "then") return (resolve: (v: unknown) => void) => resolve({ data: [], count: 0, error: null });
      return (...args: unknown[]) => {
        calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(", ")})`);
        return builder;
      };
    },
  });
  return { calls, supabase: { from: (table: string) => (calls.push(`from("${table}")`), builder) } as never };
}

describe("searchOpportunities", () => {
  const now = new Date("2026-11-15T15:00:00Z");

  it("by default hides funding known not to be a grant, keeps the agency's own and public records, and pages by 50", async () => {
    const { calls, supabase } = fake();
    expect(await searchOpportunities(supabase, finderQuerySchema.parse({}), { agencyId: 4, now })).toEqual({ rows: [], total: 0 });
    expect(calls).toContain('or("is_grant.eq.true,and(instruments.eq.{},record_type.eq.opportunity)")');
    expect(calls).toContain('or("owner_agency_id.is.null,owner_agency_id.eq.4")');
    expect(calls).toContain(`range(0, ${FINDER_PAGE - 1})`);
    expect(calls.some((c) => c.startsWith("textSearch"))).toBe(false);
  });

  it("shows other funding types on request, and searches the words with websearch_to_tsquery", async () => {
    const { calls, supabase } = fake();
    await searchOpportunities(supabase, finderQuerySchema.parse({ q: "bakery ovens", other_types: "on", page: "3" }), { agencyId: 4, now });
    expect(calls.some((c) => c.startsWith('or("is_grant'))).toBe(false);
    expect(calls).toContain('textSearch("search", "bakery ovens", {"type":"websearch","config":"english"})');
    expect(calls).toContain(`range(${2 * FINDER_PAGE}, ${3 * FINDER_PAGE - 1})`);
  });

  it("sends each filter, the deadline window from today in New York, and amounts in cents", async () => {
    const { calls, supabase } = fake();
    const q = finderQuerySchema.parse({
      applicant: ["23"], instrument: "loan", funder: "Agriculture", closes_within_days: "30", amount_min: "10000", amount_max: "50000",
      cost_sharing: "none", aln: "10.080", source: "grants_gov",
    });
    await searchOpportunities(supabase, q, { agencyId: 4, now });
    expect(calls).toEqual(expect.arrayContaining([
      'overlaps("applicant_codes", ["23"])', 'contains("instruments", ["loan"])', 'ilike("funder_name", "%Agriculture%")',
      'gte("close_date", "2026-11-15")', 'lte("close_date", "2026-12-15")', 'eq("cost_sharing", false)', 'contains("assistance_listings", ["10.080"])',
      'eq("source_key", "grants_gov")',
      'or("award_ceiling_cents.gte.1000000,and(award_ceiling_cents.is.null,award_floor_cents.gte.1000000)")',
      'or("award_floor_cents.lte.5000000,and(award_floor_cents.is.null,award_ceiling_cents.lte.5000000)")',
    ]));
    // a chosen instrument is a request for that type, so the grants-only default does not hide it
    expect(calls.some((c) => c.startsWith('or("is_grant'))).toBe(false);
  });

  it("filters by status on the shown status: test data never counts as open", async () => {
    const { calls, supabase } = fake();
    await searchOpportunities(supabase, finderQuerySchema.parse({ status: ["open", "test_data"] }), { agencyId: 4, now });
    expect(calls).toContain('or("data_origin.neq.live,and(data_origin.eq.live,record_type.eq.opportunity,source_status.in.(posted,open))")');
  });
});

describe("source text (ruling T15 Minor 7)", () => {
  it("decodes entities, drops tags and scripts, and keeps paragraphs", () => {
    expect(sourceText("<p>Funds ovens &amp; mixers&#8217; parts.</p><p>Second<br>line</p><script>alert(1)</script><!-- note -->")).toEqual([
      "Funds ovens & mixers’ parts.", "Second", "line",
    ]);
    expect(sourceText("First paragraph.\n\nSecond   paragraph.")).toEqual(["First paragraph.", "Second paragraph."]);
    expect(sourceText(null)).toEqual([]);
    expect(plainText("Food &amp; Nutrition&nbsp;<b>Grant</b>")).toBe("Food & Nutrition Grant");
  });
  it("links only https addresses", () => {
    expect(httpsUrl("https://grants.gov/x")).toBe("https://grants.gov/x");
    for (const bad of ["http://grants.gov/x", "javascript:alert(1)", "", null, 7]) expect(httpsUrl(bad)).toBeNull();
  });
});

describe("words", () => {
  it("names each source in its own words, never from grant_sources (ruling T13-j)", () => {
    expect([sourceName("grants_gov"), sourceName("sam_listings"), sourceName("staff")]).toEqual(["Grants.gov", "SAM.gov Assistance Listings", "Entered by staff"]);
  });
  it("labels funding that is not a grant, and an opportunity whose type is not stated", () => {
    expect(fundingLabel(["loan"], false, "opportunity")).toBe("Not a grant: loan");
    expect(fundingLabel(["procurement_contract", "other"], false, "opportunity")).toBe("Not a grant: contract");
    expect(fundingLabel(["grant", "loan"], true, "opportunity")).toBeNull();
    expect(fundingLabel([], false, "opportunity")).toBe("Funding type not stated");
    expect(fundingLabel([], false, "program")).toBe("Not a grant: no funding type stated");
  });
  it("says the award range", () => {
    expect(awardWords(1_000_000, 5_000_000)).toBe("$10,000 to $50,000");
    expect(awardWords(null, 5_000_000)).toBe("Up to $50,000");
    expect(awardWords(1_000_000, null)).toBe("From $10,000");
    expect(awardWords(5_000_000, 5_000_000)).toBe("$50,000");
    expect(awardWords(null, null)).toBe("Not stated");
  });
});

describe("detailDue", () => {
  const now = new Date("2026-11-15T12:00:00Z");
  const record = { source_key: "grants_gov", data_origin: "live", detail_retrieved_at: null as string | null };
  it("is due for a live Grants.gov record never read in full or read 24 hours ago or more", () => {
    expect(detailDue(record, now)).toBe(true);
    expect(detailDue({ ...record, detail_retrieved_at: "2026-11-14T12:00:00Z" }, now)).toBe(true);
    expect(detailDue({ ...record, detail_retrieved_at: "2026-11-14T12:00:01Z" }, now)).toBe(false);
  });
  it("is never due for test data, a SAM.gov listing or a staff record", () => {
    expect(detailDue({ ...record, data_origin: "fixture" }, now)).toBe(false);
    expect(detailDue({ ...record, data_origin: "simulated" }, now)).toBe(false);
    expect(detailDue({ ...record, source_key: "sam_listings" }, now)).toBe(false);
    expect(detailDue({ ...record, source_key: "staff" }, now)).toBe(false);
  });
});

describe("queueDetailFetch (ruling T21-d)", () => {
  const now = new Date("2026-11-15T12:00:00Z");
  const reset = (existing: { id: number }[], error: { code: string } | null = null) => Object.assign(jobs, { existing, filters: [], calls: [], error });

  it("queues fetch_detail:<id> when no job of that key was made in the last 24 hours", async () => {
    reset([]);
    await queueDetailFetch(7, now);
    expect(jobs.filters).toEqual(["grant_jobs.dedupe_key=fetch_detail:7", "grant_jobs.created_at>=2026-11-14T12:00:00.000Z"]);
    expect(jobs.calls).toEqual([{ name: "grant_job_enqueue", args: { p_kind: "fetch_detail", p_payload: { opportunity_id: 7 }, p_client_id: null, p_dedupe_key: "fetch_detail:7", p_run_after: null } }]);
  });
  it("queues nothing when one was made in that time, whatever its end", async () => {
    reset([{ id: 3 }]);
    await queueDetailFetch(7, now);
    expect(jobs.calls).toEqual([]);
  });
  it("logs a failure with the id and a code only, and never throws to the page", async () => {
    reset([], { code: "XX000" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(queueDetailFetch(7, now)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("could not queue a grant detail fetch", { opportunityId: 7, code: "DB_XX000" });
    expect(jobs.calls).toEqual([]);
    log.mockRestore();
  });
});
