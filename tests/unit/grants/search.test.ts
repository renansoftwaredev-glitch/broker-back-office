// Grant intelligence Task 21 (spec §6, §10; F4; rulings T13-j, T15 Minor 7, T21-a): the Grant Finder's query and the words the Finder and a
// grant's page show. The query schema (q trimmed and capped, amounts in order, other funding types off by default), the filters the search
// sends, source HTML as plain paragraphs, and when a grant's detail is read again.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DeadlineCitation } from "@/components/grants/source-line";
import { queueDetailFetch } from "@/lib/grants/detail-fetch";
import {
  awardWords, deadlineSourceWords, detailDue, detailFiltered, FINDER_PAGE, finderQuerySchema, fundingLabel, httpsUrl, originWords, parseFinderQuery, plainText, requirementState, searchOpportunities,
  sourceLineWords, sourceName, sourceText, statusReason,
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
    expect(finderQuerySchema.parse({})).toEqual({ q: "", status: [], applicant: [], funder: "", other_types: false, unread: false, page: 1 });
    expect(finderQuerySchema.parse({ other_types: "on" }).other_types).toBe(true);
    expect(finderQuerySchema.parse({ other_types: "" }).other_types).toBe(false);
  });

  it("reads repeated statuses and leaves empty fields out", () => {
    expect(finderQuerySchema.parse({ status: ["open", "upcoming", "open"], amount_min: "", closes_within_days: "", aln: "" })).toEqual(
      { q: "", status: ["open", "upcoming"], applicant: [], funder: "", other_types: false, unread: false, page: 1 },
    );
  });
});

describe("parseFinderQuery", () => {
  it("says one thing about one bad amount (fix round 1, Minor 9)", () => {
    expect(parseFinderQuery({ amount_min: "100", amount_max: "-1" }).problems).toEqual(["Enter the highest amount in whole dollars. It is left out of the search."]);
    expect(parseFinderQuery({ amount_min: "abc", amount_max: "10" }).problems).toEqual(["Enter the lowest amount in whole dollars. It is left out of the search."]);
  });
  it("drops a field that does not parse and says why only for the amounts a person typed", () => {
    const { query, problems } = parseFinderQuery({ q: "ovens", status: "nonsense", amount_min: "9000", amount_max: "10", page: "-3", source: "elsewhere" });
    expect(query).toEqual({ q: "ovens", status: [], applicant: [], funder: "", other_types: false, unread: false, page: 1, amount_min: 9000 });
    expect(problems).toEqual(["The highest amount is less than the lowest. It is left out of the search."]);
  });
  it("takes the first value of a field that is not a list", () => {
    expect(parseFinderQuery({ q: ["one", "two"], status: "open" }).query).toMatchObject({ q: "one", status: ["open"] });
  });
});

// A stand-in for the Supabase client: every call is recorded and returns the same builder, which resolves to no rows.
// `answers`: what each awaited query gets, in order (then no rows).
function fake(answers: unknown[] = []) {
  const calls: string[] = [];
  const builder: Record<string, unknown> = new Proxy({}, {
    get(_, name: string) {
      if (name === "then") return (resolve: (v: unknown) => void) => resolve(answers.shift() ?? { data: [], count: 0, error: null });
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
      'or("applicant_codes.ov.{23}")', 'or("instruments.cs.{loan}")', 'ilike("funder_name", "%Agriculture%")',
      'gte("close_date", "2026-11-15")', 'lte("close_date", "2026-12-15")', 'or("cost_sharing.eq.false")', 'contains("assistance_listings", ["10.080"])',
      'eq("source_key", "grants_gov")',
      'or("award_ceiling_cents.gte.1000000,and(award_ceiling_cents.is.null,award_floor_cents.gte.1000000)")',
      'or("award_floor_cents.lte.5000000,and(award_floor_cents.is.null,award_ceiling_cents.lte.5000000)")',
    ]));
    // a chosen instrument is a request for that type, so the grants-only default does not hide it
    expect(calls.some((c) => c.startsWith('or("is_grant'))).toBe(false);
  });

  it("F-B1: Show them keeps the records not read in full beside each filter on a field only the full record has", async () => {
    const { calls, supabase } = fake();
    const q = finderQuerySchema.parse({ applicant: ["23"], instrument: "loan", amount_min: "10000", amount_max: "50000", cost_sharing: "required", unread: "1" });
    expect(q.unread).toBe(true);
    await searchOpportunities(supabase, q, { agencyId: 4, now });
    const unread = "and(source_key.eq.grants_gov,detail_retrieved_at.is.null)";
    expect(calls).toEqual(expect.arrayContaining([
      `or("applicant_codes.ov.{23},${unread}")`, `or("instruments.cs.{loan},${unread}")`, `or("cost_sharing.eq.true,${unread}")`,
      `or("award_ceiling_cents.gte.1000000,and(award_ceiling_cents.is.null,award_floor_cents.gte.1000000),${unread}")`,
      `or("award_floor_cents.lte.5000000,and(award_floor_cents.is.null,award_ceiling_cents.lte.5000000),${unread}")`,
    ]));
    expect(detailFiltered(q)).toBe(true);
    expect(detailFiltered(finderQuerySchema.parse({ q: "ovens", funder: "Agriculture", closes_within_days: "30", aln: "10.080", source: "grants_gov", other_types: "on" }))).toBe(false);
    for (const one of [{ applicant: ["23"] }, { instrument: "grant" }, { amount_min: "1" }, { amount_max: "1" }, { cost_sharing: "none" }]) {
      expect(detailFiltered(finderQuerySchema.parse(one)), JSON.stringify(one)).toBe(true);
    }
  });

  it("F-B1: a Grants.gov record not read in full says so; one read in full, a staff record and a SAM.gov listing do not", async () => {
    const base = {
      content_hash: "h", record_type: "opportunity", data_origin: "live", title: "Ovens", funder_name: null, instruments: [], is_grant: false, source_status: "posted",
      close_date: "2026-12-20", close_at: null, close_tz: null, close_time_basis: "unknown", rolling: false, archive_date: null, award_floor_cents: null,
      award_ceiling_cents: null, last_verified_at: "2026-11-15T07:00:00Z", retrieved_at: "2026-11-15T07:00:00Z", review_state: null, recheck_due: null,
    };
    const found = [
      { ...base, id: 1, source_key: "grants_gov", detail_retrieved_at: null },
      { ...base, id: 2, source_key: "grants_gov", detail_retrieved_at: "2026-11-15T07:05:00Z" },
      { ...base, id: 3, source_key: "staff", detail_retrieved_at: null, review_state: "approved" },
      { ...base, id: 4, source_key: "sam_listings", record_type: "program", source_status: "active", detail_retrieved_at: null },
    ];
    const { calls, supabase } = fake([{ data: found, count: 4, error: null }]);
    const { rows } = await searchOpportunities(supabase, finderQuerySchema.parse({}), { agencyId: 4, now });
    expect(calls.some((c) => c.startsWith("select(") && c.includes("detail_retrieved_at"))).toBe(true);
    expect(rows.map((r) => r.detailRead)).toEqual([false, true, true, true]);
  });

  it("a page past the last one is empty, with the real total (fix round 1, Minor 1)", async () => {
    const { calls, supabase } = fake([{ data: null, count: null, error: { code: "PGRST103" } }, { data: [], count: 120, error: null }]);
    expect(await searchOpportunities(supabase, finderQuerySchema.parse({ page: "9" }), { agencyId: 4, now })).toEqual({ rows: [], total: 120 });
    expect(calls).toContain(`range(${8 * FINDER_PAGE}, ${9 * FINDER_PAGE - 1})`);
    expect(calls).toContain("range(0, 0)");
  });

  it("reads the reviewed deadlines of the shown records only (fix round 1, Minor 6)", async () => {
    const shown = {
      id: 5, content_hash: "h5", source_key: "grants_gov", record_type: "opportunity", data_origin: "live", title: "Ovens &amp; mixers", funder_name: null, instruments: ["grant"],
      is_grant: true, source_status: "posted", close_date: "2026-12-20", close_at: null, close_tz: null, close_time_basis: "unknown", rolling: false, archive_date: null,
      award_floor_cents: null, award_ceiling_cents: null, last_verified_at: "2026-11-15T07:00:00Z", retrieved_at: "2026-11-15T07:00:00Z", review_state: null, recheck_due: null,
    };
    const review = { id: 1, opportunity_id: 5, content_hash: "h5", deadline_at: "2026-12-20T22:00:00Z", deadline_tz: "America/New_York" };
    const { calls, supabase } = fake([{ data: [shown], count: 1, error: null }, { data: [review], error: null }]);
    const { rows, total } = await searchOpportunities(supabase, finderQuerySchema.parse({}), { agencyId: 4, now });
    expect(calls).toContain('in("opportunity_id", [5])');
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({ title: "Ovens & mixers", deadline: "Closes Dec 20, 2026, 5:00 PM ET (stated by the funder)" });
  });

  it("filters by status on the shown status: test data never counts as open", async () => {
    const { calls, supabase } = fake();
    await searchOpportunities(supabase, finderQuerySchema.parse({ status: ["open", "test_data"] }), { agencyId: 4, now });
    // Task 45: active is the California Grants Portal's posted (SAM.gov's active listings are programs)
    expect(calls).toContain('or("data_origin.neq.live,and(data_origin.eq.live,record_type.eq.opportunity,source_status.in.(posted,open,active))")');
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

describe("provenance words (fix round 1, Minors 2, 3, 4)", () => {
  const at = "2026-11-15T13:02:00Z";
  it("never names a real source for test data, which says Test data as its banner does", () => {
    for (const data_origin of ["fixture", "simulated"]) {
      expect(sourceLineWords({ source_key: "grants_gov", data_origin, retrieved_at: at, last_verified_at: null }, "America/Chicago")).toBe("Test data, loaded Nov 15, 2026, 7:02 AM CST");
      expect(originWords({ source_key: "grants_gov", data_origin })).toEqual({
        subject: "The test data", link: "The address in the test record", unchanged: "No change recorded since the test data was loaded.", fields: "From the test record's own fields",
      });
    }
    expect(sourceLineWords({ source_key: "grants_gov", data_origin: "fixture", retrieved_at: at, last_verified_at: null }, "America/Chicago", true)).toBe("Test data, loaded Nov 15, 2026");
  });
  it("a test record's source-default deadline never names a real source (re-review 1)", () => {
    const r = { close_date: "2026-11-20", close_at: "2026-11-20T22:00:00Z", close_tz: "America/New_York", close_time_basis: "source_default" as const };
    for (const data_origin of ["fixture", "simulated"]) expect(deadlineSourceWords(r, { source_key: "grants_gov", data_origin })).not.toMatch(/Grants\.gov/);
    expect(deadlineSourceWords(r, { source_key: "grants_gov", data_origin: "live" })).toMatch(/Grants\.gov default, cited/);
  });
  it("P1, P2: every deadline line names who gave it, and test data never says the funder stated it", () => {
    const unknown = { close_date: "2026-11-20", close_at: null, close_tz: null, close_time_basis: "unknown" as const };
    const reviewed = { ...unknown, reviewed_deadline: { at: "2026-11-20T22:00:00Z", tz: "America/New_York" } };
    expect(deadlineSourceWords(unknown, { source_key: "grants_gov", data_origin: "live" })).toBe("Closes Nov 20, 2026 (date given by Grants.gov); time not stated");
    expect(deadlineSourceWords(unknown, { source_key: "staff", data_origin: "live" })).toBe("Closes Nov 20, 2026 (date given by staff); time not stated");
    expect(deadlineSourceWords(unknown, { source_key: "sam_listings", data_origin: "live" })).toBe("Closes Nov 20, 2026 (date given by SAM.gov Assistance Listings); time not stated");
    expect(deadlineSourceWords(reviewed, { source_key: "grants_gov", data_origin: "live" })).toBe("Closes Nov 20, 2026, 5:00 PM ET (stated by the funder)");
    for (const data_origin of ["fixture", "simulated"]) {
      expect(deadlineSourceWords(unknown, { source_key: "grants_gov", data_origin })).toBe("Closes Nov 20, 2026 (date in the test data); time not stated");
      expect(deadlineSourceWords(reviewed, { source_key: "grants_gov", data_origin })).toBe("Closes Nov 20, 2026, 5:00 PM ET (stated in the test data)");
    }
  });
  it("P2: the review-stated deadline shows the review's quote and its official link (https only)", () => {
    const html = (quote: string, url: unknown) => renderToStaticMarkup(createElement(DeadlineCitation, { quote, url }));
    expect(html("Applications are due Nov 20 at 5 PM ET.", "https://grants.gov/nofo.pdf")).toMatch(
      /The approved review quotes: “Applications are due Nov 20 at 5 PM ET\.”.*href="https:\/\/grants\.gov\/nofo\.pdf".*Where it is stated/);
    expect(html("Due Nov 20.", "http://example.org/x")).not.toContain("href"); // not https: no link
    expect(html("", "https://grants.gov/nofo.pdf")).toBe(""); // no quote: nothing
  });
  it("says a live record's source, when it was retrieved and last verified", () => {
    expect(sourceLineWords({ source_key: "grants_gov", data_origin: "live", retrieved_at: at, last_verified_at: at }, "America/Chicago")).toBe(
      "From Grants.gov, retrieved Nov 15, 2026, 7:02 AM CST, last verified Nov 15, 2026",
    );
    expect(originWords({ source_key: "sam_listings", data_origin: "live" })).toEqual({
      subject: "SAM.gov Assistance Listings", link: "The record on SAM.gov Assistance Listings", unchanged: "No change recorded since SAM.gov Assistance Listings first gave this record.",
      fields: "From the SAM.gov Assistance Listings record's own fields",
    });
  });
  it("words a staff-entered record as entered by staff", () => {
    expect(sourceLineWords({ source_key: "staff", data_origin: "live", retrieved_at: at, last_verified_at: null }, "America/Chicago", true)).toBe("Entered by staff on Nov 15, 2026");
    expect(originWords({ source_key: "staff", data_origin: "live" })).toMatchObject({ subject: "Staff", link: "The official page", unchanged: "No change recorded since it was entered." });
  });
  it("says where each requirement comes from and its review state", () => {
    const fields = "From the Grants.gov record's own fields";
    expect(requirementState({ origin: "source_field", review_state: "approved", approved_hash: null }, "h2", fields)).toBe(fields);
    expect(requirementState({ origin: "staff", review_state: "pending", approved_hash: null }, "h2", fields)).toBe("Entered by staff, waiting for review");
    expect(requirementState({ origin: "staff", review_state: "approved", approved_hash: "h2" }, "h2", fields)).toBe("Entered by staff, approved");
    expect(requirementState({ origin: "staff", review_state: "approved", approved_hash: "h1" }, "h2", fields)).toBe("Entered by staff, approved for an earlier version: waiting for review again");
    expect(requirementState({ origin: "document_extract", review_state: "pending", approved_hash: null }, "h2", fields)).toBe("Drafted from an official document, waiting for review");
    expect(requirementState({ origin: "document_extract", review_state: "approved", approved_hash: "h2" }, "h2", fields)).toBe("Drafted from an official document, approved");
  });
});

describe("statusReason (fix round 1, Minor 5)", () => {
  const stale = { shown: "unverified", underlying: "open", reason: "last verified more than 72 hours ago", verification: "stale" } as const;
  it("gives a stale record's last-seen status with its date", () => {
    expect(statusReason(stale, "2026-11-10T15:00:00Z", "America/Chicago")).toBe("Last verified more than 72 hours ago; last seen Open, Nov 10, 2026");
    expect(statusReason(stale, null, "America/Chicago")).toBe("Last verified more than 72 hours ago; last seen Open");
  });
  it("gives other reasons as they are, and none for test data", () => {
    expect(statusReason({ shown: "unverified", underlying: "open", reason: "closes today, time unknown", verification: "closes_today_time_unknown" }, null, "UTC")).toBe("Closes today, time unknown");
    expect(statusReason({ shown: "test_data", underlying: "open", reason: "Test data: not a real funding opportunity", verification: "test_data" }, null, "UTC")).toBeNull();
    expect(statusReason({ shown: "open", underlying: "open", reason: null, verification: "verified" }, null, "UTC")).toBeNull();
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
