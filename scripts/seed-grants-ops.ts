// Usage: npm run seed:grants-ops    writes the grant operations fixture (test data) into the local demo; a second run writes it afresh
// LOCAL ONLY: it stops, before touching anything, unless NEXT_PUBLIC_SUPABASE_URL is the local Supabase API and its key the running local
// stack's (localServiceClient, as scripts/seed-grants-fixtures.ts). Run `npm run demo:seed` and `npm run seed:grants` first.
//
// Grant platform Phase 5 Task 11 (spec §12, contracts C-2, C-5, C-8). In the demo agency's funding client "Trifecta Funding (Demo)" (is_demo,
// so the e2e suite's single-agency check is untouched): the synthetic company OPS_COMPANY with its contact, its grant workspace, and two
// applications on seed:grants' fixture grants, every row test data because the grants are (data_origin 'fixture'):
//  * the NEEDS VERIFICATION application on fixture-grant-1 (its saved check, ruling T6-a), which the e2e journey takes from lead to closeout;
//  * the C-2 stand-in for Phase 4: an application on fixture-329436 at client review on the platform track (C-5), with version 1 a
//    platform_export of tests/fixtures/grants/phase4/export.json (its fingerprint and size as the fixture gives them, a vault row with no
//    stored object behind it: nothing reads it), approved inside the agency by the demo owner, as Phase 4 releases it (C-2 v1.1: a release
//    is an owner's or admin's step and counts as the internal approval), so it waits for the client's written approval. A fixture version is
//    never live: test_data is true (C-8).
// Everything runs in one statement as the local superuser, with app.grants_seed = 'on' for its own transaction (GR008). The previous run's
// fixture goes first: its documents disposed of as the approved disposal does (app.grant_disposing, also this transaction only), then the
// company (its workspace, applications and every Phase 5 row go with it), its contacts (their tasks and document links go with them) and
// the document rows; then their stored objects are removed from Storage.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { localServiceClient } from "./shared";

export const OPS_CLIENT = "Trifecta Funding (Demo)";
export const OPS_COMPANY = "Juniper Bakery Ops (synthetic test data)";
export const OPS_GRANT = "fixture-grant-1";
export const OPS_PLATFORM_GRANT = "fixture-329436";
const EXPORT_FILE = "tests/fixtures/grants/phase4/export.json";

type Export = { _note: string; export_ref: string; file_name: string; byte_size: number; pages: number; fingerprint: string };

export function exportFixture(): Export {
  const fx = JSON.parse(readFileSync(EXPORT_FILE, "utf8")) as Export;
  if (!fx._note.startsWith("TEST DATA:") || !/^[0-9a-f]{64}$/.test(fx.fingerprint) || !(fx.byte_size > 0) || !(fx.pages > 0) || !fx.export_ref) {
    throw new Error(`${EXPORT_FILE} is not the C-2 fixture: it needs its TEST DATA note, a 64-hex fingerprint, a size, pages and an export id`);
  }
  return fx;
}

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;

// The fixture's removal (v_client is the demo funding client): its documents disposed of as the approved disposal does, then the company
// (its workspace, applications and every Phase 5 row go with it), its contacts and the document rows.
function removeLines(): string {
  return `  select array_agg(k.id) into v_old from public.companies k where k.client_id = v_client and k.name = ${lit(OPS_COMPANY)};
  select array_agg(t.id) into v_old_contacts from public.contacts t where t.client_id = v_client and t.company_id = any (v_old);
  select array_agg(d.id) into v_old_docs from public.vault_documents d where d.client_id = v_client and d.company_id = any (v_old);
  perform set_config('app.grant_disposing', 'on', true);
  update public.vault_documents d set status = 'disposed', disposed_at = now() where d.id = any (v_old_docs) and d.status <> 'disposed';
  delete from public.companies k where k.id = any (v_old);
  delete from public.contacts t where t.id = any (v_old_contacts);
  delete from public.vault_documents d where d.id = any (v_old_docs);
  perform set_config('app.grant_disposing', '', true);`;
}

// The removal alone, for npm run demo:reset: the fixture's grant documents are protected (GR003), so the demo agency's delete stops on them.
export function removeSql(): string {
  return `do $remove$
declare
  v_client bigint; v_old bigint[]; v_old_contacts bigint[]; v_old_docs bigint[];
begin
  perform set_config('app.grants_seed', 'on', true);
  select c.id into v_client from public.clients c join public.agencies a on a.id = c.agency_id where a.is_demo and c.name = ${lit(OPS_CLIENT)};
  if v_client is null then return; end if;
${removeLines()}
end
$remove$;
`;
}

type Db = ReturnType<typeof localServiceClient>;

// One statement as the local superuser (the CLI takes one statement per call).
function runLocal(sql: string) {
  const dir = mkdtempSync(join(tmpdir(), "grants-ops-seed-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, sql);
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// the fixture's stored objects, removed once its rows are gone: only the demo agency's (agencies.is_demo), as narrow as the SQL delete (T11 M13)
async function fixtureFiles(db: Db): Promise<string[]> {
  const { data, error } = await db.from("vault_documents").select("storage_path, companies!inner(name), clients!inner(name, agencies!clients_agency_id_fkey!inner(is_demo))")
    .eq("companies.name", OPS_COMPANY).eq("clients.name", OPS_CLIENT).eq("clients.agencies.is_demo", true);
  if (error) throw new Error(`Could not read the previous fixture's files: ${error.message}`);
  return data.map((d) => d.storage_path);
}

async function removeFiles(db: Db, paths: string[]) {
  if (paths.length === 0) return;
  const { error } = await db.storage.from("vault").remove(paths);
  if (error) throw new Error(`The fixture's rows are gone, but its files stay in Storage: ${error.message}`);
}

// Removes the fixture (rows, then files). A demo without it is left as it is.
export async function removeOpsFixture(db: Db): Promise<void> {
  const files = await fixtureFiles(db);
  runLocal(removeSql());
  await removeFiles(db, files);
}

export function seedSql(fx: Export): string {
  return `do $seed$
declare
  v_client bigint; v_owner uuid; v_old bigint[]; v_old_contacts bigint[]; v_old_docs bigint[];
  v_company bigint; v_contact bigint; v_ws bigint; v_grant public.grant_opportunities; v_grant2 public.grant_opportunities;
  v_app bigint; v_app2 bigint; v_check bigint; v_doc bigint;
begin
  perform set_config('app.grants_seed', 'on', true);
  select c.id, (select m.user_id from public.agency_members m where m.agency_id = a.id and m.role = 'owner' order by m.created_at limit 1)
    into v_client, v_owner
  from public.clients c join public.agencies a on a.id = c.agency_id where a.is_demo and c.name = ${lit(OPS_CLIENT)};
  if v_client is null then raise exception 'The demo funding client is missing. Run npm run demo:seed first.'; end if;
  select o.* into v_grant from public.grant_opportunities o where o.source_key = 'grants_gov' and o.source_id = ${lit(OPS_GRANT)};
  select o.* into v_grant2 from public.grant_opportunities o where o.source_key = 'grants_gov' and o.source_id = ${lit(OPS_PLATFORM_GRANT)};
  if v_grant.id is null or v_grant2.id is null then raise exception 'The grant fixture records are missing. Run npm run seed:grants first.'; end if;

  -- the previous run's fixture
${removeLines()}

  insert into public.companies (client_id, name) values (v_client, ${lit(OPS_COMPANY)}) returning id into v_company;
  insert into public.contacts (client_id, company_id, first_name, last_name) values (v_client, v_company, 'June', 'Ops (synthetic)') returning id into v_contact;
  insert into public.grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (v_client, v_company, v_contact, v_owner) returning id into v_ws;

  -- the journey's application: needs verification, with its saved check (an outside start needs one, ruling T6-a)
  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, created_by)
    values (v_client, v_ws, v_grant.id, 'client_information_needed', v_owner) returning id into v_app;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_client, v_ws, v_app, v_owner, null, 'client_information_needed', 'Started by the operations fixture seed (test data)');
  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version, trigger, checked_by, checked_at)
    values (v_client, v_ws, v_app, v_grant.id, 'needs_verification', 'open', v_grant.content_hash, 'seed-grants-ops', 'manual', v_owner, now()) returning id into v_check;
  update public.grant_applications a set latest_check_id = v_check, eligibility_decision = 'needs_verification' where a.id = v_app;

  -- the C-2 stand-in: Phase 4's export registered as version 1 of a platform-track application at client review (C-5)
  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, prep_track, created_by)
    values (v_client, v_ws, v_grant2.id, 'client_review', 'platform', v_owner) returning id into v_app2;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_client, v_ws, v_app2, v_owner, null, 'client_review', 'Phase 4 stand-in written by the operations fixture seed (test data)');
  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version, trigger, checked_by, checked_at)
    values (v_client, v_ws, v_app2, v_grant2.id, 'needs_verification', 'open', v_grant2.content_hash, 'seed-grants-ops', 'manual', v_owner, now()) returning id into v_check;
  update public.grant_applications a set latest_check_id = v_check, eligibility_decision = 'needs_verification' where a.id = v_app2;
  insert into public.vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
    values (v_client, v_company, 'business_document', ${lit(fx.file_name)}, 'application/pdf', ${fx.byte_size}, 'stored', 'staff', v_client || '/' || gen_random_uuid())
    returning id into v_doc;
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, pages) values (v_client, v_company, v_ws, v_doc, 'other', ${fx.pages});
  -- C-2 v1.1: the release is the owner's step, so the version is approved inside the agency at release
  insert into public.grant_application_versions (client_id, workspace_id, application_id, version_no, source, export_ref, grant_document_id, fingerprint, byte_size,
      file_name, status, internal_approved_by, internal_approved_at, test_data)
    values (v_client, v_ws, v_app2, 1, 'platform_export', ${lit(fx.export_ref)}, v_doc, ${lit(fx.fingerprint)}, ${fx.byte_size}, ${lit(fx.file_name)}, 'internal_approved',
      v_owner, now(), v_grant2.data_origin <> 'live');
end $seed$;`;
}

async function main() {
  if (process.argv.length > 2) throw new Error("Usage: npm run seed:grants-ops");
  const db = localServiceClient(); // stops here unless the Supabase URL is local
  const fx = exportFixture();
  const old = await fixtureFiles(db);
  runLocal(seedSql(fx));
  await removeFiles(db, old);
  console.log(`Wrote the grant operations fixture (test data): ${OPS_COMPANY} in ${OPS_CLIENT}, two applications, version 1 of the Phase 4 stand-in.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    // the CLI's own error carries the database's words (the seed's own raise says which seed to run first); never a key or a path of a file
    const message = e instanceof Error ? e.message : String(e);
    console.error(message.split("\n").find((l) => /ERROR|Run npm|Could not|Usage|Refusing|is not the C-2/.test(l)) ?? message);
    process.exit(1);
  });
}
