begin;
create extension if not exists pgtap with schema extensions;
select plan(47);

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
-- and nothing listed by an earlier run or by that delete
delete from private.vault_removals;
delete from private.purged_clients;

-- Engine Task 92-11: files the vault no longer needs leave Storage (C115: a purged client's folder; C72: superseded written-template
-- files no request uses), listed in private.vault_removals for the daily vault run to remove through the Storage API.
-- Fixtures (superuser; rolled back at the end). Agency 1 with owner M. P is purged (two vault objects, an object whose name is not a vault
-- path, and an object in the folder '<P>0', another client's folder that starts with P's id); K is kept (one document with its object);
-- E is purged with no objects. W (funding, so lenders and submissions are allowed) has contract files, all but u1 written ones:
--   w1 no template has it, nothing points at it (the one the sweep takes)   w2 a template's current file
--   w3 a sent request's original                                              w4 under a legal hold
--   w5 a registration's file (on delete set null)                             w6 in a submission (no foreign key)
--   w8 a document request's file (on delete set null)                         u1 (contract-7) an uploaded contract no one uses (not written)
-- Fix round 1 (EN307): the orphan pass lists vault objects whose client folder has no client row (see its block at the end).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, v.p, now() - interval '40 days' from agencies a, (values ('P', null), ('K', null), ('E', null), ('W', 'funding')) v (n, p);
insert into public.client_plans (client_id, internal) select id, true from clients where name = 'W' on conflict (client_id) do update set internal = true;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, legal_hold, storage_path)
  select c.id, 'contract', v.f, 'application/pdf', 100, 'stored', 'staff', v.f = 'contract-4.pdf', c.id || '/' || gen_random_uuid()
  from clients c join (values ('K', 'contract-9.pdf'), ('W', 'contract-1.pdf'), ('W', 'contract-2.pdf'), ('W', 'contract-3.pdf'), ('W', 'contract-4.pdf'),
                              ('W', 'contract-5.pdf'), ('W', 'contract-6.pdf'), ('W', 'contract-7.pdf'), ('W', 'contract-8.pdf')) v (n, f) on v.n = c.name;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;
insert into signing_written_files (client_id, document_id) select client_id, id from vault_documents where file_name between 'contract-1.pdf' and 'contract-8.pdf' and file_name <> 'contract-7.pdf';
insert into storage.objects (bucket_id, name) select 'vault', storage_path from vault_documents;
insert into storage.objects (bucket_id, name)
  select 'vault', c.id || '/' || gen_random_uuid() from clients c, generate_series(1, 2) where c.name = 'P'
  union all select 'vault', c.id || '/notes.txt' from clients c where c.name = 'P'
  union all select 'vault', c.id || '0/' || gen_random_uuid() from clients c where c.name = 'P';

create temp table fx as
select
  (select id from clients where name = 'P') as p, (select id from clients where name = 'K') as k,
  (select id from clients where name = 'E') as e, (select id from clients where name = 'W') as w,
  (select id from agencies) as agency,
  (select storage_path from vault_documents where file_name = 'contract-9.pdf') as k_path;
create temp table doc as select substring(file_name from 'contract-(\d)')::int as n, id, storage_path from vault_documents where client_id = (select w from fx);
grant select on fx, doc to authenticated, service_role;

insert into signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles)
  select (select w from fx), 'Written', 'Written agreement', id, sha256('two'), 1, '[{"position": 1, "role": "Client", "signer": "contact"}]'
  from doc where n = 2;
insert into signing_requests (client_id, title, source, original_document_id, original_sha256, page_count)
  select (select w from fx), 'Written agreement', 'text', id, sha256('three'), 1 from doc where n = 3;
insert into contacts (client_id, first_name) select w, 'cW' from fx;
insert into pipelines (client_id, key, name) select w, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select client_id, id, 'open', 'Open', 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, c.id, 'deal' from pipeline_stages s join contacts c on c.client_id = s.client_id;
insert into lenders (client_id, name, class, status) select w, 'Example Capital (Demo)', 'term', 'active' from fx;
insert into registrations (client_id, state, kind, vault_document_id) select w, 'TX', 'commercial_broker', (select id from doc where n = 5) from fx;
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids, document_ids)
  select o.client_id, o.id, l.id, 'Term loan', '{}', array[(select id from doc where n = 6)] from opportunities o join lenders l on l.client_id = o.client_id;
insert into document_links (client_id, contact_id, token_hash, expires_at) select client_id, id, sha256('w'), now() + interval '1 day' from contacts where first_name = 'cW';
insert into document_requests (client_id, link_id, kind, position, title, class, status, vault_document_id)
  select client_id, id, 'document', 1, 'Signed contract', 'business_document', 'received', (select id from doc where n = 8) from document_links;

-- what is listed for removal: path:client, one per line, by path
create function pg_temp.listed() returns text language sql as $$
  select coalesce(string_agg(r.storage_path || ':' || r.client_id, ',' order by r.storage_path), '') from private.vault_removals r;
$$;
-- the vault objects in a client's own folder, as the purge's listing must find them
create function pg_temp.folder(p_client bigint) returns text language sql as $$
  select coalesce(string_agg(o.name || ':' || p_client, ',' order by o.name), '') from storage.objects o
  where o.bucket_id = 'vault' and split_part(o.name, '/', 1) = p_client::text and o.name !~ 'notes';
$$;
-- the Storage API's removal of one object (a direct delete is refused unless allowed)
create function pg_temp.storage_removes(p_name text) returns void language plpgsql as $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects o where o.bucket_id = 'vault' and o.name = p_name;
  perform set_config('storage.allow_delete_query', 'false', true);
end $$;

-- ---------------------------------------------------------------- shape and grants

select is((select relrowsecurity from pg_class where oid = 'private.vault_removals'::regclass), true, 'the removal list has row-level security');
select is((select relrowsecurity from pg_class where oid = 'private.purged_clients'::regclass), true, 'so has the purged clients list');
select is((select array_agg(has_table_privilege(r, 'private.vault_removals', 'select') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'no API role reads the removal list');
select is((select array_agg(has_function_privilege(r, 'public.vault_removals_due(int)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'only the service role lists the files to remove');
select is((select array_agg(has_function_privilege(r, 'public.vault_removals_done(bigint, text[])', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'only the service role drops removed files');
select is((select array_agg(has_function_privilege(r, 'private.signing_written_sweep()', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'no API role runs the written-files sweep');
select is((select schedule || ' ' || command from cron.job where jobname = 'signing-written-sweep'), '11 4 * * * select private.signing_written_sweep()',
  'the sweep runs nightly at 04:11 UTC, after the purge and before the vault run');

-- ---------------------------------------------------------------- C115: the purge lists the client's own folder

create temp table p_files as select pg_temp.folder((select p from fx)) as want;
grant select on p_files to service_role;
update clients set deleted_at = now() - interval '31 days', deleted_from_status = 'active' where name in ('P', 'E');
select is((select string_agg(code, ',' order by client_id) from private.purge_deleted_clients()), 'PURGED,PURGED', 'the purge removes P and E');
select is(pg_temp.listed(), (select want from p_files), 'P''s two vault objects are listed, with P''s id');
select is((select count(*) from private.vault_removals where storage_path like '%notes%' or split_part(storage_path, '/', 1) <> (select p from fx)::text), 0::bigint,
  'never the object that is not a vault path, the folder ''<P>0'' or another client''s object');
select is((select array_agg(client_id || ':' || agency_id || ':' || removed) from private.purged_clients),
  array[(select p from fx) || ':' || (select agency from fx) || ':0'], 'P waits for its files with its agency; E had none and is done');
select is((select count(*) from storage.objects where bucket_id = 'vault' and split_part(name, '/', 1) = (select p from fx)::text), 3::bigint,
  'nothing is removed by SQL: the files wait for the Storage API');

-- ---------------------------------------------------------------- the daily run's two calls

set local role service_role;
select is((select string_agg(storage_path || ':' || client_id, ',' order by storage_path) from public.vault_removals_due(1000)), (select want from p_files),
  'the run lists P''s files with their client');
select is((select count(*) from public.vault_removals_due(1)), 1::bigint, 'in batches of p_limit');
select is((select count(*) from public.vault_removals_due(100000)), 2::bigint, 'and at most 1000 a call');
reset role;
-- a path a vault document still has is never listed, even if it got onto the list
insert into private.vault_removals (storage_path, client_id) select k_path, k from fx;
set local role service_role;
select is((select count(*) from public.vault_removals_due(1000) where client_id = (select k from fx)), 0::bigint, 'a file still in use is never listed');
select is(public.vault_removals_done((select k from fx), array[(select k_path from fx)]), 0, 'nor dropped while its object is there');
reset role;
delete from private.vault_removals where client_id = (select k from fx);

create temp table p_paths as select array_agg(storage_path order by storage_path) as a from private.vault_removals;
grant select on p_paths to service_role;
set local role service_role;
select is(public.vault_removals_done((select p from fx), (select a from p_paths)), 0, 'files still in Storage stay listed');
reset role;
select pg_temp.storage_removes((select a[1] from p_paths));
set local role service_role;
select is(public.vault_removals_done((select k from fx), (select a from p_paths)), 0, 'another client''s call never drops P''s paths');
select is(public.vault_removals_done((select p from fx), (select a from p_paths)), 1, 'the removed one is dropped, the other stays');
reset role;
select is((select removed from private.purged_clients where client_id = (select p from fx)), 1, 'P''s count so far');
select is((select count(*) from audit_log where action = 'client.files_removed'), 0::bigint, 'no audit before the last file is gone');
select pg_temp.storage_removes((select a[2] from p_paths));
set local role service_role;
select is(public.vault_removals_done((select p from fx), (select a from p_paths)), 1, 'a later run finishes the partial one');
reset role;
select is((select array_agg(concat_ws('|', client_id, actor_user_id, object_type, object_id, before, after)) from audit_log where action = 'client.files_removed'),
  array[(select p from fx) || '|client|' || (select p from fx) || '|{"files": 2}'], 'audited once, by the system, with the count only');
select is((select count(*) from private.purged_clients), 0::bigint, 'P is done');
set local role service_role;
select is(public.vault_removals_done((select p from fx), (select a from p_paths)), 0, 'running again changes nothing');
reset role;
select is((select count(*) from audit_log where action = 'client.files_removed'), 1::bigint, 'and audits nothing again');
select is((select count(*) from storage.objects where bucket_id = 'vault' and (name like '%notes%' or split_part(name, '/', 1) in ((select p from fx) || '0', (select k from fx)::text))), 3::bigint,
  'the other folders'' objects and the odd name are still there');

-- ---------------------------------------------------------------- C72: the written-files sweep

select is(private.signing_written_sweep(), 1, 'the sweep deletes one file');
select is((select array_agg(n order by n) from doc where id not in (select id from vault_documents)), array[1], 'w1, which nothing uses');
select is((select array_agg(n order by n) from doc d join vault_documents v using (id) where v.status = 'stored'), array[2, 3, 4, 5, 6, 7, 8],
  'a template''s file, a request''s, one under hold, one a registration, a submission or a document request has, and an upload all stay');
select is((select count(*) from private.vault_secrets where document_id = (select id from doc where n = 1)), 0::bigint, 'its key went with the row');
select is(pg_temp.listed(), (select storage_path || ':' || (select w from fx) from doc where n = 1), 'its object is listed for removal, with its client');
select is((select string_agg(action || ':' || coalesce(user_id::text, 'system'), ',') from vault_access_log where item_kind = 'document' and item_id = (select id from doc where n = 1)),
  'dispose:system', 'the disposal is logged, by the system');
select is(private.signing_written_sweep(), 0, 'a second sweep finds nothing');
-- a record the listing does not name (here a signer's signature) points at w2 once no template has it: the foreign key refuses the
-- delete, in its own subtransaction, and the file stays
insert into signing_signers (client_id, request_id, position, role, signature_document_id)
  select r.client_id, r.id, 1, 'Client', (select id from doc where n = 2) from signing_requests r;
delete from signing_templates;
select is(private.signing_written_sweep(), 0, 'a file a foreign key still points at is never deleted');
select is((select status from vault_documents where id = (select id from doc where n = 2)), 'stored', 'and keeps its row, its key and its object');

-- ---------------------------------------------------------------- fix round 1 (EN307): the orphan pass

-- Now: P's two files are gone, its odd name stays; '<P>0' (no client row) still has its object. Added: an orphan vault folder, a stray
-- object in K's folder (K's row exists), a non-vault name in an orphan folder, and an object in another bucket.
insert into storage.buckets (id, name) values ('not-vault', 'not-vault');
insert into storage.objects (bucket_id, name)
  select 'vault', '999999993/' || gen_random_uuid()
  union all select 'vault', (select k from fx) || '/' || gen_random_uuid()
  union all select 'vault', '999999992/notes.txt'
  union all select 'not-vault', '999999991/' || gen_random_uuid();
create temp table orphans as
  select array_agg(o.name order by o.name) as want from storage.objects o
  where o.bucket_id = 'vault' and split_part(o.name, '/', 1) in ((select p from fx) || '0', '999999993');
delete from private.vault_removals;
-- (the delete of every agency at the top left the database's own vault objects without a client row too: they are orphans here as well)

select is((select array_agg(has_function_privilege(r, 'private.vault_list_orphans()', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'no API role runs the orphan pass');
select is((select schedule || ' ' || command from cron.job where jobname = 'vault-orphans'), '5 4 * * * select private.vault_list_orphans()',
  'the orphan pass runs nightly at 04:05 UTC, before the vault run');
create temp table first_pass as select private.vault_list_orphans() as n;
select is((select n from first_pass), (select count(*)::int from private.vault_removals), 'the orphan pass says how many it listed');
select ok((select array_agg(storage_path) from private.vault_removals) @> (select want from orphans) and cardinality((select want from orphans)) = 2,
  'each orphan folder''s vault objects are listed (''<P>0'' and 999999993)');
select is((select count(*) from private.vault_removals where split_part(storage_path, '/', 1)::bigint <> client_id), 0::bigint, 'each with its folder''s id as its client');
select is((select count(*) from private.vault_removals r where exists (select 1 from clients c where c.id = r.client_id)), 0::bigint,
  'never an object in a folder whose client row exists (K''s stray object, W''s and K''s documents)');
select is((select count(*) from private.vault_removals where storage_path like '%notes%' or client_id = 999999991), 0::bigint,
  'never a name that is not a vault path, nor another bucket''s object');
select is(private.vault_list_orphans(), 0, 'a second pass lists nothing again');
create temp table orphan_paths as select array_agg(storage_path) as a from private.vault_removals where client_id = 999999993;
grant select on orphan_paths to service_role;
select pg_temp.storage_removes(a[1]) from orphan_paths;
set local role service_role;
select is(public.vault_removals_done(999999993, (select a from orphan_paths)), 1, 'the daily run drops an orphan once its object is gone');
reset role;
select is((select count(*) from audit_log where action = 'client.files_removed'), 1::bigint, 'an orphan has no agency on record: no audit row (P''s stays the only one)');

select * from finish();
rollback;
