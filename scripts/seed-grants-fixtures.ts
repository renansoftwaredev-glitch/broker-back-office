// Usage: npm run seed:grants    writes the grant fixture records (test data) into the local database; a second run writes the same rows
// LOCAL ONLY: it stops, before touching anything, unless NEXT_PUBLIC_SUPABASE_URL is the local Supabase API and its key the running local
// stack's (localServiceClient, as scripts/seed-demo.ts). Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
//
// Grant intelligence Task 25 (spec §6, §13; F4, R5). The three Grants.gov records Task 15 recorded live (tests/fixtures/grants/grants-gov),
// mapped by the sync's own mapper, and three synthetic ones: an open grant a small Texas for-profit can be checked against (the e2e
// journey's), a loan and a closed grant. Every one is data_origin 'fixture', its title starts "TEST DATA: " and its id "fixture-", so it never
// replaces a live record of the same grant and no screen shows it as live (F4). They go through public.grant_opportunity_upsert, as the sync
// writes, in one statement that first sets app.grants_seed = 'on' for its own transaction (GR008 refuses fixture rows from anyone else), run
// as the local superuser by the Supabase CLI (--local: never a linked database). The upsert leaves an unchanged record as it is, so running
// it again changes nothing. Dates are fixed, never "today": a second run on another day writes the same rows too.
// No grant document, workspace, client or agency row is written, so the e2e suite's single-agency check and `delete from public.agencies`
// cleanups are untouched (grants Task 4 minor). Each record is written as read in full (`detail`), as a detail fetch writes it, so its
// requirement review can be completed (fix wave A, F-A1).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mapDetail } from "@/lib/grants/connectors/grants-gov-legacy";
import { closeFields } from "@/lib/grants/connectors/normalized";
import { localServiceClient } from "./shared";

export const TEST_PREFIX = "TEST DATA: ";
const RECORDED = ["329436", "355824", "357305"]; // fetch-1.json is Grants.gov's answer for an id with no record: nothing to map
// shortcut: fixed close dates keep the rows the same on every run; move FAR_CLOSE forward before it passes (mid-2029)
const FAR_CLOSE = "2029-06-29";

// The records the seed writes, in the shape public.grant_opportunity_upsert takes. Pure but for reading the recorded files.
export function fixtureRecords(): Record<string, unknown>[] {
  const recorded = RECORDED.map((id) => {
    const file = `tests/fixtures/grants/grants-gov/fetch-${id}.json`;
    const mapped = mapDetail(JSON.parse(readFileSync(file, "utf8")).response.data, null);
    if (!mapped) throw new Error(`${file} no longer maps: the seed would leave its record out`);
    return { ...mapped, source_id: `fixture-${id}`, title: TEST_PREFIX + mapped.title, data_origin: "fixture", retrieved_from: file, detail: true };
  });
  const synthetic = (id: string, fields: Record<string, unknown>) => ({
    source_key: "grants_gov", source_id: `fixture-${id}`, record_type: "opportunity", data_origin: "fixture", retrieved_from: "scripts/seed-grants-fixtures.ts",
    official_url: `https://example.org/test-data/grants/fixture-${id}`, description: "Written by the grant fixture seed. Not a real funding opportunity.",
    attachments: [], detail: true, ...fields,
  });
  return [
    ...recorded,
    synthetic("grant-1", {
      title: `${TEST_PREFIX}Neighborhood Food Business Grant (synthetic)`, funder_name: "Department of Synthetic Commerce (test data)", opportunity_number: "TEST-GRANT-1",
      instruments: ["grant"], source_status: "posted", open_date: "2026-11-01", ...closeFields(FAR_CLOSE, null), applicant_codes: ["22", "23"],
      award_floor_cents: 500_000, award_ceiling_cents: 2_500_000, cost_sharing: false,
      eligibility_text: "Applicants must be located in Texas. Applicants must have 50 or fewer employees. Funds may be used for kitchen equipment.",
    }),
    synthetic("loan-1", {
      title: `${TEST_PREFIX}Small Business Equipment Loan (synthetic)`, funder_name: "Synthetic Lending Office (test data)", opportunity_number: "TEST-LOAN-1",
      instruments: ["loan"], source_status: "posted", ...closeFields(FAR_CLOSE, null), applicant_codes: ["23"],
    }),
    synthetic("closed-1", {
      title: `${TEST_PREFIX}Community Kitchen Grant (synthetic)`, funder_name: "Department of Synthetic Commerce (test data)", opportunity_number: "TEST-CLOSED-1",
      instruments: ["grant"], source_status: "closed", ...closeFields("2026-06-30", null), applicant_codes: ["22", "23"],
    }),
  ];
}

// One statement: the seed's setting, then every record, so the setting covers exactly these writes (it ends with the statement's transaction).
export function seedSql(records: Record<string, unknown>[]): string {
  const json = records.map((r) => JSON.stringify(r));
  if (json.some((j) => j.includes("$seed$"))) throw new Error("A record holds the statement's quote tag");
  return [
    "do $seed$ begin",
    "  perform set_config('app.grants_seed', 'on', true);",
    ...json.map((j) => `  perform public.grant_opportunity_upsert('${j.replaceAll("'", "''")}'::jsonb);`),
    "end $seed$;",
  ].join("\n");
}

function main() {
  if (process.argv.length > 2) throw new Error("Usage: npm run seed:grants");
  localServiceClient(); // stops here unless the Supabase URL is local
  const records = fixtureRecords();
  const dir = mkdtempSync(join(tmpdir(), "grants-seed-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(records));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Wrote ${records.length} grant fixture records (test data, titles starting "${TEST_PREFIX.trim()}").`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
