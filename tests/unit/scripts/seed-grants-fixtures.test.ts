import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { mapDetail } from "@/lib/grants/connectors/grants-gov-legacy";
import { fixtureRecords, RESEARCH, researchAwards, researchStatements, seedSql, TEST_PREFIX } from "../../../scripts/seed-grants-fixtures";

// Grant intelligence Task 25 (spec §6; F4, R5): the grant fixture seed's records and its one statement, and its local-only guard.
test("every record is test data, titled TEST DATA, with an id no live record has: Task 15's three recorded ones, an open grant, a loan, a closed grant and the research grant", () => {
  const records = fixtureRecords();
  expect(records.map((r) => r.source_id)).toEqual(["fixture-329436", "fixture-355824", "fixture-357305", "fixture-grant-1", "fixture-loan-1", "fixture-closed-1", "fixture-research-1"]);
  for (const r of records) {
    // read in full, as a detail fetch writes it: a review of a record never read in full cannot be completed (fix wave A, F-A1)
    expect(r).toMatchObject({ source_key: "grants_gov", data_origin: "fixture", detail: true });
    expect(String(r.title).startsWith(TEST_PREFIX)).toBe(true);
    expect(r.retrieved_from).toEqual(expect.any(String));
    expect(String(r.official_url).startsWith("https://")).toBe(true);
  }
  // the recorded ones as the sync maps them, but for id, title, origin and where they come from
  const body = JSON.parse(readFileSync("tests/fixtures/grants/grants-gov/fetch-357305.json", "utf8")).response.data;
  const { source_id, title, ...fields } = mapDetail(body, null)!;
  expect(records[2]).toMatchObject({ ...fields, source_id: `fixture-${source_id}`, title: TEST_PREFIX + title, retrieved_from: "tests/fixtures/grants/grants-gov/fetch-357305.json" });
  expect(records.filter((r) => (r.instruments as string[]).includes("loan")).map((r) => r.source_id)).toEqual(["fixture-loan-1"]);
  expect(records.filter((r) => r.source_status === "closed").map((r) => r.source_id)).toEqual(["fixture-closed-1"]);
  // the journey's grant: open far ahead, for-profits of any size, three eligibility sentences
  expect(records[3]).toMatchObject({ source_status: "posted", close_date: "2029-06-29", close_time_basis: "unknown", applicant_codes: ["22", "23"], cost_sharing: false });
  expect(fixtureRecords()).toEqual(records); // nothing depends on the day: a second run writes the same rows
});

// Phase 3 Task 16 (spec §9, §16.1; F4): the Funder research fixtures.
test("the research grant names its funder, Assistance Listing 47.084 and one PDF attachment on a federal host", () => {
  const grant = fixtureRecords().find((r) => r.source_id === RESEARCH.sourceId)!;
  expect(grant).toMatchObject({ title: RESEARCH.title, funder_code: "TEST-SSF", opportunity_number: "TEST-RESEARCH-1", assistance_listings: ["47.084"], source_status: "posted" });
  expect(grant.attachments).toEqual([{ name: `${TEST_PREFIX}Program solicitation`, url: "https://www.grants.gov/test-data/grants/fixture-research-1/solicitation.pdf" }]);
  expect(RESEARCH.funder.startsWith(TEST_PREFIX)).toBe(true);
});

test("12 award records, all test data titled TEST DATA: 3 under the grant's own number, 9 with a recipient class", () => {
  const awards = researchAwards();
  expect(awards).toHaveLength(12);
  for (const { list, detail } of awards) {
    expect(list).toMatchObject({ data_origin: "fixture", assistance_listings: ["47.084"], awarding_agency: RESEARCH.funder });
    expect(String(list.title).startsWith(TEST_PREFIX) && String(list.recipient_name).startsWith(TEST_PREFIX)).toBe(true);
    expect(String(list.official_url)).toMatch(/^https:\/\/example\.org\/test-data\/awards\/fixture-award-\d{2}$/);
    expect(detail).toMatchObject({ source_id: list.source_id, detail: true });
  }
  expect(awards.filter((a) => a.detail.opportunity_number === RESEARCH.number)).toHaveLength(3);
  expect(awards.filter((a) => (a.detail.recipient_classes as string[]).length > 0)).toHaveLength(9);
  expect(researchAwards()).toEqual(awards);
});

test("the research statements write the funder and its codes, then the awards, the listing that links them, the fixed dates and the attachment's item; no rule, profile or brief", () => {
  const sql = researchStatements();
  const at = (needle: string) => sql.findIndex((line) => line.includes(needle));
  expect(at("grant_funder_upsert")).toBe(0);
  expect(sql.filter((line) => line.includes("grant_funder_code_set"))).toHaveLength(2);
  expect(sql.filter((line) => line.includes("grant_award_upsert"))).toHaveLength(24); // a list call and a detail call each
  expect(at("grant_award_listing_done")).toBeGreaterThan(sql.findLastIndex((line) => line.includes("grant_award_upsert")));
  expect(at("set retrieved_at = '2026-11-02T12:00:00Z'")).toBeGreaterThan(at("grant_award_listing_done"));
  expect(at("grant_knowledge_item_auto")).toBe(sql.length - 1);
  expect(sql.join("\n")).toContain('"doc_type":"nofo","data_origin":"fixture"');
  expect(sql.join("\n")).not.toMatch(/grant_ai_rule|grant_profile|grant_brief/);
  // in the one statement, after the setting and the grant records
  const lines = seedSql([{ source_id: "a" }], sql).split("\n");
  expect(lines.findIndex((l) => l.includes("grant_funder_upsert"))).toBeGreaterThan(lines.findIndex((l) => l.includes("grant_opportunity_upsert")));
  expect(lines.at(-1)).toBe("end $seed$;");
});

test("the statement sets the seed's setting before any write, writes each record once, and quotes them", () => {
  const sql = seedSql([{ source_id: "a", title: "O'Brien's grant" }, { source_id: "b", title: "B" }]);
  const lines = sql.split("\n");
  expect(lines[0]).toBe("do $seed$ begin");
  expect(lines[1]).toBe("  perform set_config('app.grants_seed', 'on', true);");
  expect(lines.filter((l) => l.includes("grant_opportunity_upsert"))).toHaveLength(2);
  expect(sql).toContain(`'{"source_id":"a","title":"O''Brien''s grant"}'::jsonb`);
  expect(lines.at(-1)).toBe("end $seed$;");
  expect(() => seedSql([{ title: "a $seed$ b" }])).toThrow("quote tag");
});

// As the demo seed (demo-safety.test.ts): refused before anything is read or written, and the key is never echoed.
test("the seed refuses a Supabase URL that is not local, says so, and does not echo the key", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed-grants-fixtures.ts"], {
    encoding: "utf8",
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "secret-key-for-this-test" },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Refusing to run");
  expect(result.stderr).toContain("abcdefgh.supabase.co");
  expect(result.stdout + result.stderr).not.toContain("secret-key-for-this-test");
  expect(result.stdout).toBe("");
}, 30_000);
