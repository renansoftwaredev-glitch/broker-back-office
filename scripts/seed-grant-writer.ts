// Usage: npm run seed:grant-writer                    seeds the grant writer's fixtures into the demo's funding client (npm run demo:seed)
//        npm run seed:grant-writer -- --client <id>   or into that funding-pack client
// LOCAL ONLY: it stops, before touching anything, unless NEXT_PUBLIC_SUPABASE_URL is the local Supabase API and its key the running local
// stack's (localServiceClient, as scripts/seed-grants-fixtures.ts). Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
//
// Grant writer Phase 4 Task 3 (spec §6.3; contract §9). For each fixture of tests/fixtures/grants/writer/packets (parsed, so a broken one
// stops the seed): a test grant ("TEST DATA: " title, data_origin fixture, through grant_opportunity_upsert as seed-grants-fixtures.ts
// writes its records), a synthetic company named "TEST DATA: " and the fixture's legal name with its grant workspace, an application at
// strategy_approval (written as the database owner: Phase 3's stage functions do not exist at this base), then grant_writer_input_seed. One
// statement that first sets app.grants_seed = 'on' for its own transaction (GR008 refuses fixture rows from anyone else), run as the local
// superuser by the Supabase CLI (--local: never a linked database). A second run finds the grant, company, workspace and application it
// made (and leaves the application's stage as it is) and writes a new input that supersedes the last, so each application keeps one
// current input. Nothing is deleted.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { TEST_PREFIX } from "./seed-grants-fixtures";
import { localServiceClient } from "./shared";

export const PACKETS = "tests/fixtures/grants/writer/packets";
const USAGE = "Usage: npm run seed:grant-writer [-- --client <id>]";

export type WriterFixture = { name: string; input: WriterInputV1 };

// Every fixture file, parsed, by name.
export function writerFixtures(): WriterFixture[] {
  return readdirSync(PACKETS).filter((f) => f.endsWith(".json")).sort().map((file) => {
    const parsed = parseWriterInput(JSON.parse(readFileSync(join(PACKETS, file), "utf8")));
    if (!parsed.ok) throw new Error(`${file} does not parse: ${parsed.issues.join("; ")}`);
    return { name: file.slice(0, -".json".length), input: parsed.input };
  });
}

// The client id of `--client <id>`, or null for the demo's funding client.
export function clientArg(args: string[]): number | null {
  if (args.length === 0) return null;
  if (args.length === 2 && args[0] === "--client" && /^[1-9]\d{0,17}$/.test(args[1]!)) return Number(args[1]);
  throw new Error(USAGE);
}

// The fixture's test grant, in the shape public.grant_opportunity_upsert takes: its header's fields, a fixture's id and title.
export function grantRecord({ name, input }: WriterFixture): Record<string, unknown> {
  const o = input.opportunity;
  const day = o.closeAt && o.closeTz ? new Intl.DateTimeFormat("en-CA", { timeZone: o.closeTz }).format(new Date(o.closeAt)) : null; // YYYY-MM-DD there
  return {
    source_key: "grants_gov", source_id: `fixture-writer-${name}`, record_type: "opportunity", data_origin: "fixture", retrieved_from: "scripts/seed-grant-writer.ts",
    title: TEST_PREFIX + o.title, funder_name: o.funderName, opportunity_number: o.opportunityNumber, official_url: o.officialUrl,
    description: "Written by the grant writer fixture seed. Not a real funding opportunity.", instruments: ["grant"], source_status: "posted",
    award_floor_cents: o.awardFloorCents, award_ceiling_cents: o.awardCeilingCents, cost_sharing: o.costSharing,
    close_date: day, close_at: o.closeAt, close_tz: o.closeTz, close_time_basis: o.closeTimeBasis, close_date_text: o.closeDateText,
    attachments: [], detail: true,
  };
}

const legalName = (input: WriterInputV1) => input.packet.client.facts.find((f) => f.fieldKey === "legal_name")?.value;
export const companyName = ({ name, input }: WriterFixture) => {
  const legal = legalName(input);
  return TEST_PREFIX + (typeof legal === "string" ? legal : name);
};

// The one statement: the seed's setting, the client, then each fixture's grant, company, workspace, application and input.
export function seedSql(clientId: number | null, fixtures: WriterFixture[]): string {
  const quoted = (s: string) => {
    if (s.includes("$seed$")) throw new Error("A fixture holds the statement's quote tag");
    return `'${s.replaceAll("'", "''")}'`;
  };
  const json = (v: unknown) => `${quoted(JSON.stringify(v))}::jsonb`;
  const client = clientId === null
    ? "select array_agg(c.id) into v_ids from public.clients c join public.agencies a on a.id = c.agency_id where a.is_demo and c.pack_key = 'funding';"
    : `select array_agg(c.id) into v_ids from public.clients c where c.id = ${clientId} and c.pack_key = 'funding';`;
  return [
    "do $seed$",
    "declare v_ids bigint[]; v_client bigint; v_company bigint; v_workspace bigint; v_opp bigint; v_app bigint;",
    "begin",
    "  perform set_config('app.grants_seed', 'on', true);",
    `  ${client}`,
    "  if cardinality(v_ids) is distinct from 1 then",
    "    raise exception 'Found no single funding-pack client to seed: run npm run demo:seed first, or pass --client <id>. Nothing was changed.';",
    "  end if;",
    "  v_client := v_ids[1];",
    ...fixtures.flatMap((f) => [
      `  select u.id into v_opp from public.grant_opportunity_upsert(${json(grantRecord(f))}) u;`,
      `  select k.id into v_company from public.companies k where k.client_id = v_client and k.name = ${quoted(companyName(f))} order by k.id limit 1;`,
      `  if v_company is null then insert into public.companies (client_id, name) values (v_client, ${quoted(companyName(f))}) returning id into v_company; end if;`,
      "  insert into public.grant_workspaces (client_id, company_id) values (v_client, v_company) on conflict (company_id) do nothing;",
      "  select w.id into v_workspace from public.grant_workspaces w where w.company_id = v_company;",
      "  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)",
      "    values (v_client, v_workspace, v_opp, 'strategy_approval', 'eligible') on conflict (workspace_id, opportunity_id) do nothing;",
      "  select a.id into v_app from public.grant_applications a where a.workspace_id = v_workspace and a.opportunity_id = v_opp;",
      `  perform public.grant_writer_input_seed(v_app, ${json(f.input)});`,
    ]),
    "end $seed$;",
  ].join("\n");
}

function main() {
  const clientId = clientArg(process.argv.slice(2));
  localServiceClient(); // stops here unless the Supabase URL is local
  const fixtures = writerFixtures();
  const dir = mkdtempSync(join(tmpdir(), "grant-writer-seed-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, fixtures));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Seeded ${fixtures.length} grant writer fixture inputs (test data): ${fixtures.map((f) => f.name).join(", ")}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
