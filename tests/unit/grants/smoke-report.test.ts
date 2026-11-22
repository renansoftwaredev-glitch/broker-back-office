import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowedRequest, assertNoSecrets, checkSyncRows, cleanup, cleanupOutcomes, compareSearchDetail, createdFunders, deleteSql, fieldCoverage, funderDeleteSql, funderOutcomes,
  keyedSourceRows, keyOf, opportunityFields, ownJobs, refusedOverrides, renderReport, reportPath, secretValues, smokeArgs, superuserDelete, writtenRows, type Run, type SourceRow,
  type SyncRow,
} from "../../../scripts/grants-smoke";

// Grant intelligence Task 26 (spec §13.1; R5, F4): the smoke run's pure parts. The live run itself is never part of a test.
const LOCAL = "http://127.0.0.1:58321";

describe("the guards", () => {
  it("refuses any grants base-URL override that is set, the vendor's own origin included; blank reads as unset", () => {
    expect(refusedOverrides({})).toEqual([]);
    expect(refusedOverrides({ GRANTS_GOV_BASE_URL: "", SIMPLER_GRANTS_BASE_URL: "  " })).toEqual([]);
    expect(refusedOverrides({ GRANTS_GOV_BASE_URL: "https://api.grants.gov", SAM_BASE_URL: "http://127.0.0.1:9", GHL_BASE_URL: "http://127.0.0.1:9" }))
      .toEqual(["GRANTS_GOV_BASE_URL", "SAM_BASE_URL"]);
    expect(refusedOverrides({ SIMPLER_GRANTS_BASE_URL: "http://127.0.0.1:9" })).toEqual(["SIMPLER_GRANTS_BASE_URL"]);
  });

  it("a key is present only when set and not blank, and is used trimmed", () => {
    expect(keyOf({ SAM_API_KEY: "  abc123  " }, "SAM_API_KEY")).toBe("abc123");
    expect(keyOf({ SAM_API_KEY: " \t " }, "SAM_API_KEY")).toBeNull();
    expect(keyOf({}, "SAM_API_KEY")).toBeNull();
  });

  it.each([
    "https://api.grants.gov/v1/api/search2",
    "https://api.grants.gov/v1/api/fetchOpportunity",
    "https://apply07.grants.gov/grantsws/rest/opportunity/details",
    "https://grants.gov/search-results-detail/357305",
    "https://api.simpler.grants.gov/v1/opportunities/search",
    "https://api.simpler.grants.gov/v1/opportunities/357305",
    "https://api.sam.gov/assistance-listings/v1/search?pageSize=10&status=Active",
    "https://sam.gov/fal/0123456789abcdef0123456789abcdef/view",
    "https://api.usaspending.gov/api/v2/search/spending_by_award/",
    "https://api.reporter.nih.gov/v2/projects/search",
    "https://api.nsf.gov/services/v1/awards.json?id=2550729",
    `${LOCAL}/rest/v1/grant_opportunities?select=source_id`,
  ])("allows %s", (url) => {
    expect(allowedRequest(url, LOCAL)).toBe(true);
  });

  it.each([
    "https://apply07.grants.gov/grantsws/rest/opportunity/att/download/123", // an attachment file: never
    "https://api.grants.gov/v1/api/fetchOpportunityX",
    "http://api.grants.gov/v1/api/search2",
    "https://api.grants.gov.example.com/v1/api/search2",
    "https://www.grants.gov/search-results-detail/357305",
    "https://grants.gov/search-results-detail/abc",
    "https://api.simpler.grants.gov/v1/opportunities/357305/attachments",
    "https://sam.gov/api/prod/fh/v1/programs",
    "https://api.usaspending.gov/api/v2/awards/ASST_NON_R41AI188982_075/download/",
    "https://api.reporter.nih.gov/v2/projects/export",
    "https://api.nsf.gov/services/v1/awards/2550729/projectoutcomes.json",
    "https://example.org/test-data/grants/fixture-grant-1", // a fixture's page
    "http://127.0.0.1:58322/", // the database port, not the API
    "not a url",
  ])("refuses %s", (url) => {
    expect(allowedRequest(url, LOCAL)).toBe(false);
  });

  it("collects every key-like value from the environment, trimmed, but not short values or addresses", () => {
    const secrets = secretValues({
      SAM_API_KEY: "abcdefgh12", SIMPLER_GRANTS_API_KEY: " xyz123456 ", SUPABASE_SERVICE_ROLE_KEY: "eyJhbGciOiJIUzI1NiJ9.x.y",
      WORKER_SECRET: "s3cr3t-value", GITHUB_TOKEN: "ghp_0123456789", NEXT_PUBLIC_SUPABASE_URL: LOCAL, OTHER_KEY: "abc", EMPTY_KEY: "",
    });
    expect(secrets.sort()).toEqual(["abcdefgh12", "eyJhbGciOiJIUzI1NiJ9.x.y", "ghp_0123456789", "s3cr3t-value", "xyz123456"]);
  });

  it("refuses to pass a text that holds a key value, without quoting it", () => {
    expect(() => assertNoSecrets("# report\nno keys here", ["abcdefgh12"])).not.toThrow();
    const attempt = () => assertNoSecrets("endpoint ?api_key=abcdefgh12", ["abcdefgh12"]);
    expect(attempt).toThrow(/key value/);
    try {
      attempt();
    } catch (error) {
      expect(String(error)).not.toContain("abcdefgh12");
      expect(String(error)).not.toContain("abcd");
    }
  });
});

describe("the field-coverage table", () => {
  it("reads the upsert's 33 fields from the migration", () => {
    const fields = opportunityFields(readFileSync("supabase/migrations/20261114001300_grants_opportunities.sql", "utf8"));
    expect(fields).toHaveLength(33);
    expect(fields.slice(0, 2)).toEqual(["record_type", "backend"]);
    expect(fields).toContain("close_at");
    expect(() => opportunityFields("-- no such function")).toThrow();
  });

  const FIELDS = ["title", "close_date", "applicant_codes", "eligibility_text", "cost_sharing", "rolling"];

  it("a stated value is present (false included); null, blank, an empty list or a key left out is missing", () => {
    expect(fieldCoverage({ title: "A", close_date: null, applicant_codes: [], eligibility_text: " ", cost_sharing: false, rolling: false }, FIELDS))
      .toEqual({ present: ["title", "cost_sharing", "rolling"], missing: ["close_date", "applicant_codes", "eligibility_text"] });
    expect(fieldCoverage({ title: "A" }, FIELDS)).toEqual({ present: ["title"], missing: ["close_date", "applicant_codes", "eligibility_text", "cost_sharing", "rolling"] });
  });

  it("compares a search record with its detail: blanked (an empty value over a stated one), differs, and left out", () => {
    const fields = ["title", "open_date", "close_date", "funder_name", "assistance_listings", "description"];
    const detail = { title: "T", open_date: "2011-07-06", close_date: "2026-12-01", funder_name: "Department of Commerce", assistance_listings: ["11.431"], description: null };
    // the T15-h rule: the search leaves out what it lacks, so nothing is blanked
    expect(compareSearchDetail({ title: "T", open_date: "2011-07-06" }, detail, fields))
      .toEqual({ blanked: [], differs: [], omitted: ["close_date", "funder_name", "assistance_listings"] });
    expect(compareSearchDetail({ title: "T2", close_date: null, funder_name: "", assistance_listings: [], description: null }, detail, fields))
      .toEqual({ blanked: ["close_date", "funder_name", "assistance_listings"], differs: ["title"], omitted: ["open_date"] });
    // arrays compare by value; a field neither states is not listed
    expect(compareSearchDetail({ title: "T", assistance_listings: ["11.431"] }, { ...detail, open_date: null, close_date: null, funder_name: null }, fields))
      .toEqual({ blanked: [], differs: [], omitted: [] });
  });
});

describe("the sync rows check", () => {
  const now = Date.parse("2026-11-15T12:00:00.000Z");
  const row = (source_id: string, over: Partial<SyncRow> = {}): SyncRow => ({
    source_id, data_origin: "live", retrieved_from: "https://api.grants.gov", retrieved_at: "2026-11-15T11:58:00+00:00", ...over,
  });

  it("passes rows that are live, from the real origin and retrieved within 5 minutes", () => {
    expect(checkSyncRows(["1", "2"], [row("1"), row("2", { retrieved_at: "2026-11-15T11:55:00.000Z" })], now)).toEqual([]);
  });

  it("names each row that is not live, from another origin, too old or missing", () => {
    expect(checkSyncRows(["1", "2", "3", "4", "5"], [
      row("1"),
      row("2", { data_origin: "simulated" }),
      row("3", { retrieved_from: "http://127.0.0.1:9" }),
      row("4", { retrieved_at: "2026-11-15T11:54:59.000Z" }),
    ], now)).toEqual([
      "2: data_origin is simulated, not live",
      "3: retrieved_from is http://127.0.0.1:9, not https://api.grants.gov",
      "4: retrieved_at 2026-11-15T11:54:59.000Z is not within 5 minutes of the check",
      "5: no row",
    ]);
    expect(checkSyncRows(["1"], [row("1", { retrieved_at: "2026-11-15T12:05:01.000Z" })], now)).toEqual([
      "1: retrieved_at 2026-11-15T12:05:01.000Z is not within 5 minutes of the check",
    ]);
  });

  it("fails a page with no record", () => {
    expect(checkSyncRows([], [], now)).toEqual(["the sync page returned no record to check"]);
  });
});

describe("what the run removes afterwards (ruling T26-a)", () => {
  const at = "2026-11-15T12:00:00.000000+00:00";
  const later = "2026-11-15T12:00:05.123456+00:00";
  // the state of each id the sync page named, read before it wrote (null: no row yet)
  const before = new Map([
    ["1", null],
    ["2", { data_origin: "simulated", retrieved_at: at }],
    ["3", { data_origin: "live", retrieved_at: at }],
    ["4", { data_origin: "fixture", retrieved_at: at }],
  ]);

  it("a row is the run's when it is new or its retrieved_at moved; a row the upsert refused, or one the page never named, is not", () => {
    expect(writtenRows(before, [
      { id: 11, source_id: "1", data_origin: "live", retrieved_at: later },
      { id: 12, source_id: "2", data_origin: "live", retrieved_at: later },
      { id: 13, source_id: "3", data_origin: "live", retrieved_at: at }, // refused by the database: untouched
      { id: 14, source_id: "4", data_origin: "live", retrieved_at: later },
      { id: 15, source_id: "9", data_origin: "live", retrieved_at: later }, // not on the page
    ])).toEqual([
      { id: 11, source_id: "1", before: null },
      { id: 12, source_id: "2", before: "simulated" },
      { id: 14, source_id: "4", before: "fixture" },
    ]);
    expect(writtenRows(before, [])).toEqual([]);
  });

  it("the run's jobs are the ones queued after it started: the page-2 job and its rows' jobs, never an older one or another row's", () => {
    const jobs = [
      { id: 100, kind: "recheck", dedupe_key: "recheck:11", payload: { opportunity_id: 11 } }, // queued before the run
      { id: 101, kind: "sync_grants_gov", dedupe_key: "sync_grants_gov:2026-11-15:2", payload: { page: 2 } },
      { id: 102, kind: "recheck", dedupe_key: "recheck:12", payload: { opportunity_id: 12 } },
      { id: 103, kind: "recheck", dedupe_key: "recheck:77", payload: { opportunity_id: 77 } }, // another row's
      { id: 104, kind: "extract_document", dedupe_key: null, payload: { document_id: 12 } },
    ];
    expect(ownJobs(jobs, 100, [11, 12], "sync_grants_gov:2026-11-15:2")).toEqual([101, 102]);
    expect(ownJobs(jobs, 104, [11, 12], "sync_grants_gov:2026-11-15:2")).toEqual([]);
  });

  // live run 1 (2026-11-15): the service role may only read grant rows, so the delete runs as the local superuser, as the seed writes
  it("deletes by id only, as one statement, and never a row an application refers to", () => {
    expect(deleteSql([11, 12])).toBe(
      "delete from public.grant_opportunities o where o.id = any('{11,12}'::bigint[]) and not exists (select 1 from public.grant_applications a where a.opportunity_id = o.id);",
    );
    expect(() => deleteSql([])).toThrow();
    expect(() => deleteSql([1.5])).toThrow();
    expect(() => deleteSql([Number.NaN])).toThrow();
  });

  it("names each row's fate from what is still there after the delete", () => {
    const written = [{ id: 11, source_id: "1", before: null }, { id: 12, source_id: "2", before: "simulated" }, { id: 13, source_id: "3", before: "live" }];
    expect(cleanupOutcomes(written, new Set([12, 13]), new Set([12]))).toEqual([
      { source_id: "1", before: null, outcome: "deleted, with its requirements and change rows" },
      { source_id: "2", before: "simulated", outcome: "kept: an application refers to it (restrict)" },
      { source_id: "3", before: "live", outcome: "kept: still there after the delete" },
    ]);
  });
});

// Gate 3A (the Task 17 run left us:hhs-ophs behind): the funders the sync's seedFunders created are the run's rows too
describe("the funders the run's sync created", () => {
  // each Grants.gov code the page named, and whether a funder had it before the page wrote
  const codes = new Map([["HHS-OPHS", false], ["HHS", true], ["DOE-OCED", false]]);

  it("are the funders of a code that was new, made after the run started; never one that was already there", () => {
    expect(createdFunders(codes, 852, [
      { code: "HHS-OPHS", funder_id: 853, funder_key: "us:hhs-ophs" },
      { code: "HHS", funder_id: 2, funder_key: "us:hhs" }, // its code was there before the page wrote
      { code: "DOE-OCED", funder_id: 41, funder_key: "us:doe-oced" }, // a new code on a funder that was already there (its key matched)
      { code: "NSF-NEW", funder_id: 860, funder_key: "us:nsf-new" }, // a code the page never named
    ])).toEqual([{ id: 853, funder_key: "us:hhs-ophs" }]);
    expect(createdFunders(new Map(), 852, [])).toEqual([]);
  });

  it("deletes them with their codes, as one statement, and only those nothing else refers to", () => {
    expect(funderDeleteSql([853, 854])).toBe(
      "with held as (select f.id from public.grant_funders f where f.id = any('{853,854}'::bigint[]) and ("
      + "exists (select 1 from public.grant_knowledge_items i where i.funder_id = f.id) or exists (select 1 from public.grant_awards a where a.funder_id = f.id) "
      + "or exists (select 1 from public.grant_ai_use_rules r where r.funder_id = f.id) "
      + "or exists (select 1 from public.grant_funder_codes c where c.funder_id = f.id and c.source_key <> 'grants_gov') "
      + "or exists (select 1 from public.grant_funders c where c.parent_funder_id = f.id and c.id <> all('{853,854}'::bigint[])))), "
      + "gone as (select f.id from public.grant_funders f where f.id = any('{853,854}'::bigint[]) and f.id not in (select id from held) "
      + "and not exists (select 1 from public.grant_funders c join held h on h.id = c.id where c.parent_funder_id = f.id)), "
      + "codes as (delete from public.grant_funder_codes c where c.funder_id in (select id from gone)) "
      + "delete from public.grant_funders f where f.id in (select id from gone);",
    );
    expect(() => funderDeleteSql([])).toThrow(RangeError);
    expect(() => funderDeleteSql([1.5])).toThrow(RangeError);
  });

  // Task 18a fix round 1 (review Minor 4): "another record refers to it" only when a reference was found; a funder still there without one
  // was not deleted, which the check counts as a failure
  it("are listed under Rows this run wrote, each with what became of it, and a reference is claimed only when one was found", () => {
    const created = [{ id: 853, funder_key: "us:hhs-ophs" }, { id: 854, funder_key: "us:doe-new" }, { id: 855, funder_key: "us:doe-odd" }];
    expect(funderOutcomes(created, new Set([854, 855]), new Set([854]))).toEqual([
      { source_id: "funder us:hhs-ophs", before: null, outcome: "deleted, with its funder codes" },
      { source_id: "funder us:doe-new", before: null, outcome: "kept: another record refers to it" },
      { source_id: "funder us:doe-odd", before: null, outcome: "not deleted" },
    ]);
    const run: Run = { date: "2026-11-17", startedAt: "", finishedAt: "", checks: [], calls: [], coverage: [], notes: [], keep: false, sources: [],
      cleanup: funderOutcomes(created, new Set([854, 855]), new Set([854])) };
    const report = renderReport(run);
    expect(report).toContain("| funder us:hhs-ophs | none (new) | deleted, with its funder codes |");
    expect(report).toContain("| funder us:doe-new | none (new) | kept: another record refers to it |");
    expect(report).toContain("| funder us:doe-odd | none (new) | not deleted |");
  });
});

describe("the report", () => {
  const run: Run = {
    date: "2026-11-15",
    startedAt: "2026-11-15T12:00:00.000Z",
    finishedAt: "2026-11-15T12:03:10.000Z",
    checks: [
      { name: "search2 page 1 (the sync's)", result: "pass", detail: "hitCount 1428, 25 hits, 25 mapped" },
      { name: "search and detail agree: 103313", result: "fail", detail: "differs: title (a | b)\nsecond line" },
      { name: "Simpler search page", result: "not run", detail: "key not set" },
      { name: "Simpler updated_at across two days", result: "owed", detail: "compare 357305 on another day" },
    ],
    calls: [{ step: "sync page 1", method: "POST", endpoint: "https://api.grants.gov/v1/api/search2", at: "2026-11-15T12:00:01.000Z", status: 200 }],
    coverage: [
      { id: "103313", from: "fetchOpportunity", present: ["title", "close_date"], missing: ["award_floor_cents"] },
      { id: "357305", from: "search2 hit", present: ["title"], missing: [] },
    ],
    sources: [
      { source: "usaspending", endpoint: "https://api.usaspending.gov/api/v2/search/spending_by_award/", at: "2026-11-15T12:01:00.000Z", status: 200, present: ["source_id", "award_number"], missing: ["title"], result: "pass", detail: "100 records, 0 skipped" },
      { source: "nsf_awards", endpoint: "https://api.nsf.gov/services/v1/awards.json", at: "2026-11-15T12:01:02.000Z", status: 200, present: ["program_element"], missing: ["amount_total_cents"], result: "fail", detail: "no award" },
      ...keyedSourceRows({ sam: null, simpler: null, fac: null }, []),
    ],
    notes: ["The sync queued page 2; this run removed that job."],
    keep: false,
    cleanup: [
      { source_id: "357305", before: "simulated", outcome: "deleted, with its requirements and change rows" },
      { source_id: "360001", before: null, outcome: "kept: an application refers to it (restrict)" },
    ],
  };
  const report = renderReport(run);

  it("heads with the date, the command, the UTC times and the counts, and names no address or key", () => {
    expect(report.startsWith("# Grants smoke run, 2026-11-15\n")).toBe(true);
    expect(report).toContain("`npx tsx --conditions=react-server scripts/grants-smoke.ts --target local`");
    expect(report).toContain("Started 2026-11-15T12:00:00.000Z, finished 2026-11-15T12:03:10.000Z (UTC).");
    expect(report).toContain("Database: this worktree's local Supabase stack (the local-only guard passed first).");
    expect(report).toContain("Result: 1 pass, 1 fail, 1 not run, 1 owed.");
    expect(report).toContain("No key value is written here");
  });

  it("writes one row per check, with not-run reasons in the result and cells kept on one line", () => {
    expect(report).toContain("| 1 | search2 page 1 (the sync's) | pass | hitCount 1428, 25 hits, 25 mapped |");
    expect(report).toContain("| 2 | search and detail agree: 103313 | FAIL | differs: title (a \\| b) second line |");
    expect(report).toContain("| 3 | Simpler search page | not run: key not set |  |");
    expect(report).toContain("| 4 | Simpler updated_at across two days | owed | compare 357305 on another day |");
  });

  it("lists every endpoint called and the fields present and missing per record", () => {
    expect(report).toContain("| sync page 1 | POST | https://api.grants.gov/v1/api/search2 | 2026-11-15T12:00:01.000Z | 200 |");
    expect(report).toContain("| 103313 | fetchOpportunity | 2 | title, close_date | award_floor_cents |");
    expect(report).toContain("| 357305 | search2 hit | 1 | title | none |");
    expect(report).toContain("- The sync queued page 2; this run removed that job.");
  });

  it("writes one row per new source with endpoint, UTC time, fields present and missing, and pass or fail", () => {
    expect(report).toContain("| usaspending | https://api.usaspending.gov/api/v2/search/spending_by_award/ | 2026-11-15T12:01:00.000Z | 200 | source_id, award_number | title | pass |");
    expect(report).toContain("| nsf_awards | https://api.nsf.gov/services/v1/awards.json | 2026-11-15T12:01:02.000Z | 200 | program_element | amount_total_cents | FAIL: no award |");
  });

  it("says not run: key not set for sam_listings, simpler and fac with no key, and writes no key value", () => {
    for (const source of ["sam_listings", "simpler", "fac"]) expect(report).toContain(`| ${source} | none | none | none | none | none | not run: key not set |`);
    const rows = keyedSourceRows({ sam: "sam-key-value-123", simpler: "simpler-key-value-456", fac: "fac-key-value-789" }, [{ name: "SAM.gov listing page", result: "pass", detail: "ok" }]);
    const text = renderReport({ ...run, sources: rows });
    for (const k of ["sam-key-value-123", "simpler-key-value-456", "fac-key-value-789"]) expect(text).not.toContain(k);
    expect(rows.map((r: SourceRow) => `${r.source}:${r.result}`)).toEqual(["sam_listings:pass", "simpler:not run", "fac:not run"]);
    expect(rows[2]!.detail).toBe("no connector yet");
  });

  it("says so when no endpoint was called", () => {
    expect(renderReport({ ...run, calls: [] })).toContain("No endpoint was called.");
  });

  it("lists each row the run wrote with its origin before the run and what became of it", () => {
    expect(report).toContain("| 357305 | simulated | deleted, with its requirements and change rows |");
    expect(report).toContain("| 360001 | none (new) | kept: an application refers to it (restrict) |");
    expect(renderReport({ ...run, cleanup: [] })).toContain("This run wrote no grant row.");
  });

  it("shows --keep in the command when the run kept its rows", () => {
    expect(renderReport({ ...run, keep: true })).toContain("`npx tsx --conditions=react-server scripts/grants-smoke.ts --target local --keep`");
  });

  // fix wave C (Task 26 review Minors 4 and 5): the report says how the delete ran, and that a replaced row's earlier content is gone
  it("says the delete ran as the local superuser through the CLI, and that a replaced row was deleted, not restored", () => {
    expect(report).toContain("The delete ran as the local database superuser through the Supabase CLI (`supabase db query --local`)");
    expect(report).toContain("A row that was there before the run and that the sync replaced (357305) is deleted, not restored");
    const onlyNew = renderReport({ ...run, cleanup: [{ source_id: "360002", before: null, outcome: "deleted, with its requirements and change rows" }] });
    expect(onlyNew).toContain("local database superuser");
    expect(onlyNew).not.toContain("is deleted, not restored");
    expect(renderReport({ ...run, cleanup: [] })).not.toContain("local database superuser");
  });
});

// fix wave C (Task 26 review Minor 1): the superuser delete's failure reaches the report as a fixed sentence and the exit status only,
// never the CLI's stderr (it can hold the local database address)
describe("the superuser delete", () => {
  it("runs the CLI with --local and the delete, and reports a failure without its message", () => {
    const seen: string[][] = [];
    superuserDelete(deleteSql([7, 9]), (_file, args) => void seen.push([...args]));
    expect(seen).toEqual([["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", deleteSql([7, 9])]]);
    const failing = () => {
      throw Object.assign(new Error("Command failed: postgresql://postgres:postgres@127.0.0.1:58322/postgres refused"), { status: 3 });
    };
    expect(() => superuserDelete(deleteSql([7]), failing)).toThrow("The local superuser delete failed (exit status 3). Nothing else was read from it.");
    try {
      superuserDelete(funderDeleteSql([7]), failing);
    } catch (error) {
      expect(String(error)).not.toMatch(/postgres|127\.0\.0\.1|refused/);
    }
  });
});

// fix wave C (Task 26 review Minor 2): a run whose sync named no row still says the cleanup had nothing to do
describe("the cleanup", () => {
  it("records a pass, 'no row was named', when the sync page named no id", async () => {
    const run: Run = { date: "2026-11-15", startedAt: "", finishedAt: "", checks: [], calls: [], coverage: [], notes: [], keep: false, cleanup: [], sources: [] };
    await cleanup({ run, touched: new Map(), jobsBefore: 0, nextKey: "", step: "", tap: null, refused: [], onTap: null, codes: new Map(), fundersBefore: 0 }, {} as never);
    expect(run.checks).toEqual([{ name: "the run removed the rows it wrote (T26-a)", result: "pass", detail: "no row was named" }]);
  });
});

// fix wave C (Task 26 review Minor 3): main's order. A non-local NEXT_PUBLIC_SUPABASE_URL is refused (exit 2) before any client, request or
// file. Run in an empty folder, so no .env.local is ever loaded and no report can land in the worktree.
describe("main's guard order", () => {
  it("exits 2 with no report for a non-local Supabase address", () => {
    const dir = mkdtempSync(join(tmpdir(), "grants-smoke-"));
    try {
      const root = process.cwd();
      const run = spawnSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), "--conditions=react-server", "--tsconfig", join(root, "tsconfig.json"),
        join(root, "scripts/grants-smoke.ts"), "--target", "local"], {
        cwd: dir, encoding: "utf8", timeout: 60_000,
        env: { NODE_ENV: "test", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" },
      });
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("Refusing to run: NEXT_PUBLIC_SUPABASE_URL is not a local address");
      expect(existsSync(join(dir, "docs"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});

// Phase 3 Task 45 fix round 1 (ruling T45-e, M-5): --only runs the California check alone and names its own report
describe("the arguments", () => {
  it("needs --target local; takes --keep and --only ca_grants_portal; refuses any other value or flag", () => {
    expect(smokeArgs(["--target", "local"])).toEqual({ keep: false, only: undefined });
    expect(smokeArgs(["--target", "local", "--keep"])).toEqual({ keep: true, only: undefined });
    expect(smokeArgs(["--target", "local", "--only", "ca_grants_portal"])).toEqual({ keep: false, only: "ca_grants_portal" });
    for (const bad of [[], ["--target", "staging"], ["--only", "ca_grants_portal"], ["--target", "local", "--only", "sam_listings"], ["--target", "local", "--only"], ["--target", "local", "--all"]]) {
      expect(smokeArgs(bad), bad.join(" ")).toBeNull();
    }
  });
  it("a run with --only writes its own report beside the full run's, never over it", () => {
    expect(reportPath("2026-11-22", undefined)).toBe("docs/grants/smoke/2026-11-22-phase-3.md");
    expect(reportPath("2026-11-22", "ca_grants_portal")).toBe("docs/grants/smoke/2026-11-22-phase-3-ca_grants_portal.md");
  });
  it("the report's command line shows --only", () => {
    const run: Run = { date: "2026-11-22", startedAt: "s", finishedAt: "f", checks: [], calls: [], coverage: [], notes: [], keep: false, cleanup: [], sources: [], only: "ca_grants_portal" };
    expect(renderReport(run)).toContain("scripts/grants-smoke.ts --target local --only ca_grants_portal`");
  });
});
