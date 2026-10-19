begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
delete from private.vault_removals;
delete from private.purged_clients;
delete from cron.job_run_details;
delete from public.health_problems;

-- Task C164. C150: a vault document's row deleted by any path (a signing that did not happen, a refused template save, the sweep) lists
-- its object for the daily vault run, so a Storage call that fails right after leaves no object behind with no row. C151: the Health check
-- opens a problem once a file due for removal has waited more than 3 days [A] (Storage refusing night after night).
-- Fixtures (superuser; rolled back at the end): client K with three contract documents: d1 and d2 with their objects, d3 a begun upload
-- whose file never arrived (no object).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select id, 'K' from agencies;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select c.id, 'contract', v.f, 'application/pdf', 100, v.s, 'staff', c.id || '/' || gen_random_uuid()
  from clients c, (values ('contract-1.pdf', 'stored'), ('contract-2.pdf', 'stored'), ('contract-3.pdf', 'pending')) v (f, s);
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;
insert into storage.objects (bucket_id, name) select 'vault', storage_path from vault_documents where file_name <> 'contract-3.pdf';
create temp table fx as
  select (select id from clients where name = 'K') as k,
         (select storage_path from vault_documents where file_name = 'contract-1.pdf') as d1,
         (select storage_path from vault_documents where file_name = 'contract-2.pdf') as d2,
         (select storage_path from vault_documents where file_name = 'contract-3.pdf') as d3;

-- ---------------------------------------------------------------- C150

delete from vault_documents where file_name in ('contract-1.pdf', 'contract-3.pdf');
select is((select string_agg(storage_path || ':' || client_id, ',') from private.vault_removals), (select d1 || ':' || k from fx),
  'a deleted document''s object is listed with its client');
select ok(not exists (select 1 from private.vault_removals where storage_path = (select d3 from fx)), 'a row whose file never arrived lists nothing');
select ok(not exists (select 1 from private.vault_removals where storage_path = (select d2 from fx)), 'a document still there is never listed');
-- a row whose path is not the vault's shape (made by hand) is still deleted; its object is not listed (the list takes vault paths only)
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k, 'contract', 'contract-4.pdf', 'application/pdf', 1, 'stored', 'staff', k || '/notes.txt' from fx;
insert into storage.objects (bucket_id, name) select 'vault', k || '/notes.txt' from fx;
select lives_ok($$delete from vault_documents where file_name = 'contract-4.pdf'$$, 'a row whose path is not a vault path is still deleted');
select ok(not exists (select 1 from private.vault_removals where storage_path like '%notes%'), 'and nothing is listed for it');

-- ---------------------------------------------------------------- C151

select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'vault_removals_behind' and resolved_at is null), 'a file listed today raises nothing');
update private.vault_removals set created_at = now() - interval '3 days 1 minute';
select private.health_check();
select is((select words || ' | ' || todo from health_problems where key = 'vault_removals_behind' and resolved_at is null),
  'Vault files waiting to leave Storage have waited more than 3 days. | ' ||
  'Check that the vault-dispose job succeeds and POST /api/vault/dispose answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
  'If it does and says "Removal failed", Storage refuses the removals: ask for help. This clears by itself once they are removed.',
  'one waiting more than 3 days opens a problem that says what to check');
-- a path a document still has is never due, so it never raises one (it can only get listed by hand)
delete from private.vault_removals;
insert into private.vault_removals (storage_path, client_id, created_at) select d2, k, now() - interval '4 days' from fx;
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'vault_removals_behind' and resolved_at is null), 'a listed path a document still has raises nothing');
delete from private.vault_removals;
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'vault_removals_behind' and resolved_at is null), 'and nothing listed clears it');

select * from finish();
rollback;
