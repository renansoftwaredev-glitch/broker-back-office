begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(59);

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

-- The daily disposal (Funding Task 9, spec §6): vault_dispose_due lists what is due, vault_mark_disposed deletes the secret and marks
-- the row disposed (or removes a begun upload whose file never arrived), and the job then removes the file through the Storage API.
-- Fixtures (superuser; rolled back at the end). Agency 1 with owner M, clients A and B. On A, nine documents, numbered by their file:
--  1 stored, its date passed          2 stored, its date is today      3 stored, its date passed, legal hold
--  4 pending, begun 2 h 1 s ago       5 pending, begun exactly 2 h ago 6 pending, begun 2 h 1 s ago, its file arrived (never finished)
--  7 disposed, its file still there   8 disposed, its file gone        9 stored, no date (a deal still open)
-- and three values of contact cA: ssn (its date passed), ein (passed, legal hold), itin (received today); and an account number of
-- contact cOpen, who has an open deal, so it has no date (FR2). Files 1, 6 and 7 have an object in storage.objects, as an upload through
-- the Storage API leaves one.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at) select a.id, v.n, now() - interval '1 day' from agencies a, (values ('A'), ('B')) v (n);
insert into contacts (client_id, first_name) select id, v.n from clients, (values ('cA'), ('cOpen')) v (n) where name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select client_id, id, 'open', 'Open', 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, c.id, 'deal' from pipeline_stages s join contacts c on c.client_id = s.client_id and c.first_name = 'cOpen';
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, received_on, disposed_at, legal_hold, storage_path, created_at)
  select c.id, 'bank_statement', 'bank-statement-' || v.n || '.pdf', 'application/pdf', 100, v.status, 'staff',
         case when v.status <> 'pending' then date '2020-01-01' end, case when v.status = 'disposed' then now() - interval '1 day' end,
         v.n = 3, c.id || '/' || gen_random_uuid(), now() - v.age
  from clients c,
       (values (1, 'stored', interval '7 years'), (2, 'stored', interval '7 years'), (3, 'stored', interval '7 years'),
               (4, 'pending', interval '2 hours 1 second'), (5, 'pending', interval '2 hours'), (6, 'pending', interval '2 hours 1 second'),
               (7, 'disposed', interval '7 years'), (8, 'disposed', interval '7 years'), (9, 'stored', interval '7 years')) v (n, status, age)
  where c.name = 'A'
  order by v.n;
-- received 2020-01-01 with no contact or deal: kept until 2022-01-01. File 2's date is today; file 9 has none (the retention trigger
-- runs only when the received date, contact or deal changes, so these stay as set).
update vault_documents set retain_until = current_date where file_name = 'bank-statement-2.pdf';
update vault_documents set retain_until = null where file_name = 'bank-statement-9.pdf';
insert into vault_values (client_id, contact_id, kind, last4, received_on, legal_hold)
  select client_id, id, v.k, '6789', v.r, v.k = 'ein' from contacts, (values ('ssn', date '2020-01-01'), ('ein', date '2020-01-01'), ('itin', current_date)) v (k, r)
  where first_name = 'cA';
insert into vault_values (client_id, contact_id, kind, last4, received_on)
  select client_id, id, 'account_number', '4321', '2020-01-01' from contacts where first_name = 'cOpen';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select client_id, id, '\x01aa', 'v1' from vault_documents where status <> 'disposed';
insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version) select client_id, id, '\x01bb', '\x01cc', 'v1' from vault_values;
insert into storage.objects (bucket_id, name)
  select 'vault', storage_path from vault_documents where file_name in ('bank-statement-1.pdf', 'bank-statement-6.pdf', 'bank-statement-7.pdf');

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from vault_documents where file_name = 'bank-statement-1.pdf') as due,
  (select storage_path from vault_documents where file_name = 'bank-statement-1.pdf') as due_path,
  (select id from vault_documents where file_name = 'bank-statement-2.pdf') as today,
  (select id from vault_documents where file_name = 'bank-statement-3.pdf') as held,
  (select id from vault_documents where file_name = 'bank-statement-4.pdf') as stale,
  (select id from vault_documents where file_name = 'bank-statement-5.pdf') as fresh,
  (select id from vault_documents where file_name = 'bank-statement-6.pdf') as partial,
  (select id from vault_documents where file_name = 'bank-statement-7.pdf') as retry,
  (select id from vault_documents where file_name = 'bank-statement-9.pdf') as nodate,
  (select id from vault_values where kind = 'ssn') as vdue,
  (select id from vault_values where kind = 'ein') as vheld,
  (select id from vault_values where kind = 'itin') as vtoday,
  (select id from vault_values where kind = 'account_number') as vnodate;
grant select on fx to authenticated, service_role;

-- an item's dispose log rows, as kind:user (empty user: the system)
create function pg_temp.dispose_log(p_kind text, p_id bigint) returns text language sql as $$
  select string_agg(concat(l.item_kind, ':', l.user_id), ',' order by l.id) from public.vault_access_log l
  where l.item_kind = p_kind and l.item_id = p_id and l.action = 'dispose'
$$;

-- ---------------------------------------------------------------- the listing (as the service role, with no member session)
set local request.jwt.claims = '';
set local role service_role;
select is(
  (select string_agg(r.kind || ':' || r.id, ',' order by r.kind, r.id) from vault_dispose_due(50) r),
  (select concat_ws(',', 'document:' || due, 'document:' || stale, 'document:' || partial, 'document:' || retry, 'value:' || vdue) from fx),
  'due: a stored document past its date, uploads begun more than 2 hours ago, a disposed document whose file is still there, a value past its date');
select is((select count(*) from vault_dispose_due(50) where id = (select held from fx)), 0::bigint, 'a legal hold stops disposal');
select is(
  (select string_agg(r.kind || ':' || coalesce(r.storage_path, '-') || ':' || r.client_id, ',' order by r.kind, r.id) from vault_dispose_due(50) r
   where r.id in ((select due from fx), (select vdue from fx))),
  (select 'document:' || due_path || ':' || a || ',value:-:' || a from fx),
  'each item comes with its client, and a document with its file path');
select is((select count(*) from vault_dispose_due(2)), 2::bigint, 'a batch is at most p_limit items');
-- a run's next batch starts after the last (kind, id) it saw, so one run walks the due set once
select is(
  (select string_agg(r.kind || ':' || r.id, ',' order by r.kind, r.id) from vault_dispose_due(50, 'document', (select partial from fx)) r),
  (select 'document:' || retry || ',value:' || vdue from fx),
  'after the cursor (document, id): the later documents, then the values');
select is((select count(*) from vault_dispose_due(50, 'value', (select vdue from fx))), 0::bigint, 'after the last item: nothing');
select is((select count(*) from vault_dispose_due(50) where id = (select vnodate from fx) and kind = 'value'), 0::bigint,
  'a value whose contact has an open deal has no date and is not listed (FR2)');

-- ---------------------------------------------------------------- a stored document past its date
select lives_ok($$select vault_mark_disposed((select a from fx), 'document', (select due from fx))$$, 'marking disposed works');
reset role;
select is((select status || ':' || (disposed_at is not null) from vault_documents where id = (select due from fx)), 'disposed:true', 'the metadata row stays as the disposal record');
select is((select count(*) from private.vault_secrets where document_id = (select due from fx)), 0::bigint, 'the wrapped key is gone');
select is(pg_temp.dispose_log('document', (select due from fx)), 'document:', 'the disposal is logged once, with no user (the system)');
-- a failure after this point (the Storage call) leaves the record and its file: the next run lists it again and finishes it
set local role service_role;
select is((select count(*) from vault_dispose_due(50) where id = (select due from fx)), 1::bigint, 'while its file is still there, the disposed document is listed again (a retry)');
select lives_ok($$select vault_mark_disposed((select a from fx), 'document', (select due from fx))$$, 'marking it again works');
reset role;
select is(pg_temp.dispose_log('document', (select due from fx)), 'document:', '... and changes and logs nothing more (idempotent)');
-- what the Storage API's remove does to the table (a direct delete is refused unless this setting is on)
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'vault' and name = (select due_path from fx);
set local role service_role;
select is((select count(*) from vault_dispose_due(50) where id = (select due from fx)), 0::bigint, 'once its file is removed it is no longer listed');

-- ---------------------------------------------------------------- uploads that never finished
select lives_ok($$select vault_mark_disposed((select a from fx), 'document', (select stale from fx))$$, 'an upload begun more than 2 hours ago is disposed');
reset role;
select is(
  (select count(*) from vault_documents where id = (select stale from fx)) + (select count(*) from private.vault_secrets where document_id = (select stale from fx)),
  0::bigint, '... and with no file arrived, its row and its key are removed');
select is(pg_temp.dispose_log('document', (select stale from fx)), 'document:', '... logged once, with no user');
set local role service_role;
select lives_ok($$select vault_mark_disposed((select a from fx), 'document', (select partial from fx))$$, 'an unfinished upload whose file arrived is disposed');
reset role;
select is(
  (select status || ':' || (disposed_at is not null) || ':' || (select count(*) from private.vault_secrets where document_id = d.id) from vault_documents d
   where d.id = (select partial from fx)),
  'disposed:true:0', '... its key goes and its row stays, disposed, while its file is still there (never a file with no row)');
select is(pg_temp.dispose_log('document', (select partial from fx)), 'document:', '... logged once, with no user');
set local role service_role;
select is((select count(*) from vault_dispose_due(50) where id = (select partial from fx)), 1::bigint, '... and it is listed until the job removes the file');
select throws_ok($$select vault_mark_disposed((select a from fx), 'document', (select fresh from fx))$$, '55000', null, 'an upload begun 2 hours ago or less is not disposed');
reset role;
select is((select status || ':' || (select count(*) from private.vault_secrets where document_id = d.id) from vault_documents d where d.id = (select fresh from fx)),
  'pending:1', '... and keeps its row and its key');

-- ---------------------------------------------------------------- what is not disposed
set local role service_role;
select throws_ok($$select vault_mark_disposed((select a from fx), 'document', (select held from fx))$$, '55000', null, 'a held document is refused, even when asked directly');
select throws_ok($$select vault_mark_disposed((select a from fx), 'document', (select today from fx))$$, '55000', null, 'a document whose date is today is kept until tomorrow');
select throws_ok($$select vault_mark_disposed((select a from fx), 'document', (select nodate from fx))$$, '55000', null, 'a document with no date (still in use) is kept');
select throws_ok($$select vault_mark_disposed((select b from fx), 'document', (select today from fx))$$, 'P0002', null, 'an item of another client is not found');
select throws_ok($$select vault_mark_disposed((select a from fx), 'file', (select due from fx))$$, '22023', null, 'an unknown kind is refused');
reset role;
select is(
  (select count(*) from private.vault_secrets where document_id in ((select held from fx), (select today from fx), (select nodate from fx))),
  3::bigint, 'the refused documents keep their keys');

-- ---------------------------------------------------------------- values
set local role service_role;
select lives_ok($$select vault_mark_disposed((select a from fx), 'value', (select vdue from fx))$$, 'a value past its date is disposed');
reset role;
select is(
  (select (disposed_at is not null) || ':' || (select count(*) from private.vault_secrets where value_id = v.id) from vault_values v where v.id = (select vdue from fx)),
  'true:0', '... its ciphertext and key are gone and the row stays, disposed');
select is((select last4 from vault_values where id = (select vdue from fx)), '', '... and its last four digits are cleared (FR24)');
select is(pg_temp.dispose_log('value', (select vdue from fx)), 'value:', '... logged once, with no user');
set local role service_role;
select lives_ok($$select vault_mark_disposed((select a from fx), 'value', (select vdue from fx))$$, 'disposing it again changes nothing');
select is((select count(*) from vault_dispose_due(50) where kind = 'value'), 0::bigint, '... and it is no longer listed');
select throws_ok($$select vault_mark_disposed((select a from fx), 'value', (select vheld from fx))$$, '55000', null, 'a held value is refused');
select throws_ok($$select vault_mark_disposed((select a from fx), 'value', (select vtoday from fx))$$, '55000', null, 'a value received today is not due');
select throws_ok($$select vault_mark_disposed((select a from fx), 'value', (select vnodate from fx))$$, '55000', null, 'a value with no date (open deal) is not due (FR2)');
reset role;
select is((select count(*) from private.vault_secrets where value_id in ((select vheld from fx), (select vtoday from fx), (select vnodate from fx))), 3::bigint,
  'the refused values keep their secrets');
select is((select string_agg(last4, ',' order by id) from vault_values where id in ((select vheld from fx), (select vtoday from fx), (select vnodate from fx))),
  '6789,6789,4321', '... and their last four digits');

-- ---------------------------------------------------------------- vault_open: only a stored document opens
do $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111', 'aal', 'aal2', 'amr', json_build_array(
    json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 60)))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
select is((select vault_open('document', (select fresh from fx), 'review', null) ->> 'code'), 'PENDING', 'a document that has not finished uploading does not open');
reset role;
select is((select concat(user_id, ':', action, ':', refusal) from vault_access_log order by id desc limit 1),
  '11111111-1111-1111-1111-111111111111:failed_attempt:PENDING', '... and the attempt is logged first');
set local role authenticated;
select is((select vault_open('document', (select fresh from fx), null, null) ->> 'code'), 'REASON', 'the refusal order is kept: a missing reason comes first');
select is((select vault_open('document', (select due from fx), 'review', null) ->> 'code'), 'DISPOSED', 'a disposed document is still DISPOSED');
select is((select vault_open('document', (select today from fx), 'review', null) ->> 'ok'), 'true', 'a stored document still opens');
reset role;
set local request.jwt.claims = '';

-- ---------------------------------------------------------------- one run at a time: the lease
create temp table lease as select vault_dispose_claim() as lock;
grant select on lease to service_role;
set local role service_role;
select isnt((select lock from lease), null, 'a run takes the lease');
select is(vault_dispose_claim(), null, 'a second run while it is held gets nothing (never two runs at once)');
select lives_ok($$select vault_dispose_release((select lock - interval '1 second' from lease))$$, 'a release with another run''s lock ...');
select is(vault_dispose_claim(), null, '... does not free the lease');
select lives_ok($$select vault_dispose_release((select lock from lease))$$, 'the run that holds it releases it');
select isnt(vault_dispose_claim(), null, 'and the next run takes it');
reset role;
update private.vault_dispose_lease set locked_until = now() - interval '1 second';
set local role service_role;
select isnt(vault_dispose_claim(), null, 'an expired lease is taken');
reset role;

-- ---------------------------------------------------------------- grants, the cron schedule and its call
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.vault_dispose_claim()', 'public.vault_dispose_due(integer,text,bigint)', 'public.vault_dispose_release(timestamp with time zone)',
                     'public.vault_mark_disposed(bigint,text,bigint)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true, false, false, true], 'only the service role disposes');
select is((select schedule || ' ' || command from cron.job where jobname = 'vault-dispose'), '23 4 * * * select private.call_vault_dispose()',
  'vault-dispose runs daily at 04:23 UTC');
select is(private.call_vault_dispose(), null, 'without the vault_dispose_url and worker_secret secrets nothing is called');
select vault.create_secret(E' http://localhost:3000/api/vault/dispose\n', 'vault_dispose_url');
select vault.create_secret(E's3cret\n', 'worker_secret');
select isnt(private.call_vault_dispose(), null, 'with both secrets a request is queued');
select is((select url || ' ' || (headers ->> 'Authorization') from net.http_request_queue order by id desc limit 1),
  'http://localhost:3000/api/vault/dispose Bearer s3cret', '... to the trimmed address, with the trimmed worker secret');
select is(
  (select bool_or(has_function_privilege(r, 'private.call_vault_dispose()', 'execute')) from unnest(array['anon', 'authenticated', 'service_role']) r),
  false, 'no API role may call the cron function');

-- FR22: the fixtures' holds are lifted before the file ends
update vault_documents set legal_hold = false where legal_hold;
update vault_values set legal_hold = false where legal_hold;

select * from finish();
rollback;
