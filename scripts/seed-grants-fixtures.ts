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
// Phase 3 Task 16 (spec §9, §16.1; F4): the Funder research fixtures, all fixture data titled "TEST DATA: ": one funder (its Grants.gov and
// USAspending codes), one grant under Assistance Listing 47.084 with one PDF attachment on a federal host (the e2e run's official-docs mock
// serves it), the attachment's knowledge item (as a fetch registers it: public domain, not fetched yet), 12 award records (3 under the grant's
// own number, 9 under its program; 9 with a recipient class) and the 47.084 listing row that links them. No profile, brief or AI rule. Award
// and listing dates are fixed after the writers run (they stamp now()), so a second run on another day leaves the same dates.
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
    synthetic("research-1", {
      title: RESEARCH.title, funder_name: RESEARCH.funder, funder_code: RESEARCH.funderCode, opportunity_number: RESEARCH.number, instruments: ["grant"],
      source_status: "posted", open_date: "2026-11-01", ...closeFields(FAR_CLOSE, null), applicant_codes: ["20", "22", "23"], assistance_listings: [RESEARCH.listing],
      award_floor_cents: 5_000_000, award_ceiling_cents: 50_000_000, cost_sharing: false, attachments: [{ name: RESEARCH.attachment.name, url: RESEARCH.attachment.url }],
      eligibility_text: "Small businesses, nonprofits and institutions of higher education may apply.",
    }),
  ];
}

const SEED_FILE = "scripts/seed-grants-fixtures.ts";
// The Funder research fixtures (Task 16). The attachment is on a federal host, so the fetch registers it as public domain and reads it; in an
// e2e run GRANT_DOCS_BASE_URL sends its path to the official-docs mock (tests/e2e/global-setup.ts), which serves this path.
export const RESEARCH = {
  sourceId: "fixture-research-1",
  title: `${TEST_PREFIX}Synthetic Science Research Grant (synthetic)`,
  funder: `${TEST_PREFIX}Synthetic Science Foundation`,
  funderKey: "test:synthetic-science",
  funderCode: "TEST-SSF",
  number: "TEST-RESEARCH-1",
  listing: "47.084",
  attachment: { name: `${TEST_PREFIX}Program solicitation`, url: "https://www.grants.gov/test-data/grants/fixture-research-1/solicitation.pdf" },
} as const;
const AWARD_DAY = "2026-11-02T12:00:00Z"; // fixed: the writers stamp now(), so the seed sets it after them
const LISTED_AT = "2026-11-02T00:00:00Z"; // the pass started before its awards were read (a link needs listed_at <= retrieved_at)

// The 12 award records, as a list call and then a detail call write them. 1 to 3 name the grant's number (exact links), the rest only its
// listing (program links). 9 have a recipient class; awards 4 and 5 share a recipient.
export function researchAwards(): { list: Record<string, unknown>; detail: Record<string, unknown> }[] {
  const classes = ["small_business", "small_business", "nonprofit", "higher_education", "small_business", "nonprofit", "higher_education", "small_business", "nonprofit"];
  const states = ["TX", "TX", "CA", "NY", "TX", "CA", "OH", "TX", "CA", "NY", "WA", "CA"];
  return Array.from({ length: 12 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    const recipient = i === 4 ? "04" : n; // award 5 goes to award 4's recipient
    const sourceId = `fixture-award-${n}`;
    return {
      list: {
        source_id: sourceId, award_number: `TEST-AWD-${n}`, awarding_agency: RESEARCH.funder, assistance_listings: [RESEARCH.listing],
        recipient_name: `${TEST_PREFIX}Recipient ${recipient}`, recipient_uei: `TESTUEI00${recipient}`, recipient_state: states[i], title: `${TEST_PREFIX}Synthetic research project ${n}`,
        amount_obligated_cents: (i + 1) * 2_500_000, fiscal_year: 2023 + (i % 4), award_date: `${2023 + (i % 4)}-06-15`, award_type: "04",
        official_url: `https://example.org/test-data/awards/${sourceId}`, data_origin: "fixture", retrieved_from: SEED_FILE,
      },
      detail: { source_id: sourceId, detail: true, opportunity_number: i < 3 ? RESEARCH.number : null, recipient_classes: classes[i] ? [classes[i]] : [] },
    };
  });
}

// The statements after the grant records, in the order the links need: the funder and its codes (the grant's funder and the awards' funder
// come from them), the awards, the listing row (its writer links the awards to every grant holding 47.084), the fixed dates, then the
// attachment's knowledge item. A live 47.084 pass already stored keeps its row: the seed never replaces live data (F4).
export function researchStatements(): string[] {
  const q = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
  const grant = `(select id from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${RESEARCH.sourceId}')`;
  const funder = `(select id from public.grant_funders where funder_key = '${RESEARCH.funderKey}')`;
  return [
    `perform public.grant_funder_upsert(${q({ funder_key: RESEARCH.funderKey, name: RESEARCH.funder, kind: "federal_agency", data_origin: "fixture", retrieved_from: SEED_FILE })});`,
    `perform public.grant_funder_code_set('grants_gov', '${RESEARCH.funderCode}', ${funder});`,
    `perform public.grant_funder_code_set('usaspending', '${RESEARCH.funder.replaceAll("'", "''")}', ${funder});`,
    ...researchAwards().flatMap((a) => [`perform public.grant_award_upsert(${q(a.list)});`, `perform public.grant_award_upsert(${q(a.detail)});`]),
    `if not exists (select 1 from public.grant_award_listings where listing = '${RESEARCH.listing}' and data_origin = 'live') then`,
    `    perform public.grant_award_listing_done(${q({ listing: RESEARCH.listing, capped: false, data_origin: "fixture", retrieved_from: SEED_FILE, listed_at: LISTED_AT })});`,
    "  end if;",
    `update public.grant_awards set retrieved_at = '${AWARD_DAY}', detail_retrieved_at = '${AWARD_DAY}' where source_id like 'fixture-award-%' and data_origin = 'fixture';`,
    `update public.grant_award_listings set detail_done_at = '${AWARD_DAY}' where listing = '${RESEARCH.listing}' and data_origin = 'fixture';`,
    `perform public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', ${grant}) || ${q({
      source_url: RESEARCH.attachment.url, title: RESEARCH.attachment.name, doc_type: "nofo", data_origin: "fixture", retrieved_from: SEED_FILE })});`,
  ];
}

// One statement: the seed's setting, then every record and the research fixtures, so the setting covers exactly these writes (it ends with
// the statement's transaction).
export function seedSql(records: Record<string, unknown>[], after: string[] = []): string {
  const json = records.map((r) => JSON.stringify(r));
  if ([...json, ...after].some((j) => j.includes("$seed$"))) throw new Error("A record holds the statement's quote tag");
  return [
    "do $seed$ begin",
    "  perform set_config('app.grants_seed', 'on', true);",
    ...json.map((j) => `  perform public.grant_opportunity_upsert('${j.replaceAll("'", "''")}'::jsonb);`),
    ...after.map((s) => `  ${s}`),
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
    writeFileSync(file, seedSql(records, researchStatements()));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Wrote ${records.length} grant fixture records and the Funder research fixtures (test data, titles starting "${TEST_PREFIX.trim()}").`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
