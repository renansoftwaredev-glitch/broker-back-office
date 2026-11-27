begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in grants_facts.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(43);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_jobs;
end $$;

-- Grant intelligence Task 18 (spec §11; rulings T5-b, T7-m): the daily schedule, the final-failure notices (grant_job_finish and the
-- lock_expired path of grant_jobs_claim), the facts-expired notice, the trim and grant_job_status's row limit. Fixtures (superuser; rolled
-- back): agency 1 with O owner, A admin and S staff assigned to client F; company X with contact cX and vault document Dx. O makes workspace
-- Wx (staff S) and links Dx to it, which queues its extract_document job. Client G (agency 2) has no grant workspace. Fix round 1: client
-- F2 of agency 1 has an active workspace too (its owners and admins are F's), and client H of agency 3 (O3 owner) only an archived one.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
-- Task 24 fix round 1 (T24-d): agency 1 is the platform's own, so its owners and admins get the setup-steps wording (the other agencies'
-- wording is grants_sources_operator.test.sql's)
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'F';
insert into companies (client_id, name) select c.id, 'X' from clients c where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'business_document', 'business-document-1.pdf', 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from contacts k;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from companies where name = 'X') as x, (select id from vault_documents where file_name = 'business-document-1.pdf') as dx;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-3');
insert into agency_members (agency_id, user_id, role) select id, '55555555-5555-5555-5555-555555555555', 'owner' from agencies where name = 'agency-3';
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F2'), ('agency-3', 'H')) v (n, c) on v.n = a.name;
insert into companies (client_id, name) select c.id, 'Co ' || c.name from clients c where c.name in ('F2', 'H');
insert into grant_workspaces (client_id, company_id, status, archived_at)
  select k.client_id, k.id, case k.name when 'Co H' then 'archived' else 'active' end, case k.name when 'Co H' then now() end
  from companies k where k.name in ('Co F2', 'Co H');
-- a job of p_kind that failed with p_code, reported as the worker's finish reports it
create function pg_temp.fail(p_kind text, p_code text) returns void language plpgsql as $$
declare
  v public.grant_jobs;
begin
  insert into public.grant_jobs (kind, status, attempts, last_error_code, finished_at) values (p_kind, 'failed', 6, p_code, now()) returning * into v;
  perform private.grant_job_failed(v);
end $$;
-- the people told under a key (the key without its :<user> suffix), as "<user> <repeats> <read>"
create function pg_temp.told(p_key text) returns text[] language sql stable as $$
  select coalesce(array_agg(n.user_id || ' ' || n.repeats || ' ' || (n.read_at is not null) order by n.user_id), '{}')
  from public.notifications n where n.engine_key like p_key || ':%'
$$;
create function pg_temp.text_of(p_key text) returns text language sql stable as $$
  select min(n.text) from public.notifications n where n.engine_key like p_key || ':%'
$$;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, null, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Gx', grant_document_link(pg_temp.id('Wx'), dx, 'business_plan') from fx;
reset role;
insert into ids select 'extract', j.id from grant_jobs j where j.dedupe_key = 'extract_document:' || pg_temp.id('Gx');

-- ---------------------------------------------------------------- the schedule

select is((select schedule || ' ' || command from cron.job where jobname = 'grants-sync-daily'),
  $$0 7 * * * select private.grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:daily', now())$$,
  'grants-sync-daily queues page 1 of the Grants.gov sync at 07:00 UTC, once a day');
select is((select schedule || ' ' || command from cron.job where jobname = 'grants-sam-daily'),
  $$30 7 * * * select private.grant_job_enqueue('sync_sam', '{}', null, 'sync_sam:daily', now())$$,
  'grants-sam-daily queues the SAM.gov sync at 07:30 UTC');
select is((select schedule || ' ' || command from cron.job where jobname = 'grants-expire-daily'),
  $$0 6 * * * select private.grant_job_enqueue('expire_facts', '{}', null, 'expire_facts:daily', now())$$,
  'grants-expire-daily queues the fact expiry at 06:00 UTC');
-- Release 10.23 gate finding 3: a day's enqueue adds nothing while the kind's job still waits (no worker URL yet): one job, never a backlog
delete from public.grant_jobs where kind = 'sync_sam';
do $$ begin execute (select command from cron.job where jobname = 'grants-sam-daily'); end $$;
update public.grant_jobs set created_at = created_at - interval '3 days', run_after = run_after - interval '3 days' where kind = 'sync_sam';
do $$ begin execute (select command from cron.job where jobname = 'grants-sam-daily'); end $$;
select is((select count(*)::int from public.grant_jobs where kind = 'sync_sam' and status = 'queued'), 1, 'a waiting SAM.gov sync is not queued again on a later day');
update public.grant_jobs set status = 'done', finished_at = now() where kind = 'sync_sam';
do $$ begin execute (select command from cron.job where jobname = 'grants-sam-daily'); end $$;
select is((select count(*)::int from public.grant_jobs where kind = 'sync_sam' and status = 'queued'), 1, 'once it ran, the next day queues it again');
delete from public.grant_jobs where kind = 'sync_sam';
select is((select schedule || ' ' || command from cron.job where jobname = 'grants-jobs-trim'), '30 5 * * * select private.grant_jobs_trim()',
  'grants-jobs-trim runs daily at 05:30 UTC');
select is((select private.grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:' || current_date, now())
           = private.grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:' || current_date, now())), true,
  'the day''s dedupe key queues the sync once while it waits');
delete from grant_jobs where kind = 'sync_grants_gov';

-- ---------------------------------------------------------------- privileges

select is((select array_agg(p.oid::regprocedure::text || ' ' || has_function_privilege('anon', p.oid, 'execute') || ' '
                            || has_function_privilege('authenticated', p.oid, 'execute') || ' '
                            || has_function_privilege('service_role', p.oid, 'execute') || ' ' || p.prosecdef || ' '
                            || (p.proconfig @> array['search_path=""']) order by p.oid::regprocedure::text collate "C")
           from pg_proc p where p.proname in ('grant_job_failed', 'grant_jobs_trim', 'grant_jobs_claim', 'grant_job_finish', 'grant_job_status', 'grant_facts_expire')),
  array['grant_facts_expire() false false true true true',
        'grant_job_finish(bigint,text,text,timestamp with time zone) false false true true true',
        'grant_job_status(bigint) false true false true true',
        'grant_jobs_claim(integer) false false true true true',
        'private.grant_job_failed(grant_jobs) false false false true true',
        'private.grant_jobs_trim() false false false true true'],
  'the re-created functions keep their grants; the new ones are for SQL callers only (definers, search_path pinned)');

-- ---------------------------------------------------------------- a sync's final failure (grant_job_finish)

set local role service_role;
insert into ids select 'sync1', grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:t', null);
update grant_jobs set status = 'running', attempts = 6, locked_until = now() + interval '6 minutes' where id = pg_temp.id('sync1');
select lives_ok($$select grant_job_finish(pg_temp.id('sync1'), 'failed', 'http_500', null)$$, 'the worker fails a sync on its last try');
reset role;
select is((select status || ' ' || last_error_code || ' ' || (last_attempt_at is not null) from grant_sources where key = 'grants_gov'),
  'failing http_500 true', 'the source shows failing with the code');
select is(pg_temp.told('source_failing:grants_gov:' || current_date),
  array['11111111-1111-1111-1111-111111111111 1 false', '33333333-3333-3333-3333-333333333333 1 false'],
  'the owner and the admin are told once each, though their agency has two grant clients; staff, the client without a workspace and the owner whose only workspace is archived are not');
select is(pg_temp.text_of('source_failing:grants_gov:' || current_date),
  'Grants.gov could not be read (error http_500). Its grants are kept, and open ones show Unverified after 72 hours without a sync. The next daily sync tries again.',
  'the notice names the source and its code, and says what happens next');
select is((select array_agg(distinct client_id::text || ' ' || link) from notifications where engine_key like 'source_failing:grants_gov:%'),
  array[(select f from fx) || ' /clients/' || (select f from fx) || '/grants/sources'],
  'it is filed under the person''s first client with an active grant workspace, and links to its Sources page');

update notifications set read_at = now() where engine_key like 'source_failing:grants_gov:%';
set local role service_role;
insert into ids select 'sync2', grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:t', null);
update grant_jobs set status = 'running', attempts = 6, locked_until = now() + interval '6 minutes' where id = pg_temp.id('sync2');
select grant_job_finish(pg_temp.id('sync2'), 'failed', 'http_502', null);
reset role;
select is(pg_temp.told('source_failing:grants_gov:' || current_date),
  array['11111111-1111-1111-1111-111111111111 1 true', '33333333-3333-3333-3333-333333333333 1 true'],
  'a second failure the same day tells no one again: no repeat, nothing marked unread');
select is((select last_error_code from grant_sources where key = 'grants_gov'), 'http_502', '... while the source shows the latest code');
select is(pg_temp.told('source_failing:grants_gov:' || (current_date + 1)), '{}'::text[], 'the key is the day''s (tomorrow tells again)');

-- the next step by code; the reason the sync gave stays only while its code does
update grant_sources set status_reason = 'Reads at most 3 pages', last_error_code = 'too_many_pages' where key = 'sam_listings';
select pg_temp.fail('sync_sam', 'too_many_pages');
select is((select status || ' ' || last_error_code || ' ' || status_reason from grant_sources where key = 'sam_listings'),
  'failing too_many_pages Reads at most 3 pages', 'the same code keeps the reason the sync gave');
select is(pg_temp.text_of('source_failing:sam_listings:' || current_date),
  'SAM.gov Assistance Listings could not be read (error too_many_pages). It lists more pages than the daily sync reads; the rest wait until that limit is raised. Its programs are kept as they were.',
  'too many pages: what waits, and no promise of another try');
delete from notifications where engine_key like 'source_failing:%';
select pg_temp.fail('sync_sam', 'quota_exceeded');
select is((select last_error_code || ' ' || coalesce(status_reason, '-') from grant_sources where key = 'sam_listings'), 'quota_exceeded -',
  'another code clears it');
select is(pg_temp.text_of('source_failing:sam_listings:' || current_date),
  'SAM.gov Assistance Listings could not be read (error quota_exceeded). Its daily limit was reached, and a higher limit may be needed (see the setup steps on the Sources page). Its programs are kept as they were. The next daily sync tries again.',
  'the quota: the daily limit, and that a higher one may be needed');
delete from notifications where engine_key like 'source_failing:%';
select pg_temp.fail('sync_sam', 'http_401');
select is(pg_temp.text_of('source_failing:sam_listings:' || current_date),
  'SAM.gov Assistance Listings could not be read (error http_401). Check its key in the setup steps on the Sources page. Its programs are kept as they were. The next daily sync tries again.',
  'a refused key: check it in the setup steps');
delete from notifications where engine_key like 'source_failing:sam_listings:%';

set local role service_role;
insert into ids select 'retry', grant_job_enqueue('sync_sam', '{}', null, 'sync_sam:t', null);
update grant_jobs set status = 'running', attempts = 1, locked_until = now() + interval '6 minutes' where id = pg_temp.id('retry');
select grant_job_finish(pg_temp.id('retry'), 'queued', 'http_503', now() + interval '1 minute');
select grant_job_finish(pg_temp.id('retry'), 'done', null, null); -- not running: left as it is
reset role;
select is((select status || ' ' || last_error_code from grant_jobs where id = pg_temp.id('retry')), 'queued http_503',
  'a retry is no final failure: the job waits and no one is told');
select is(pg_temp.told('source_failing:sam_listings:' || current_date), '{}'::text[], '... no notice for it');
delete from grant_jobs where id = pg_temp.id('retry');

-- ---------------------------------------------------------------- lock_expired (grant_jobs_claim), a sync and a document (T7-m)

set local role service_role;
insert into ids select 'sam', grant_job_enqueue('sync_sam', '{}', null, 'sync_sam:t', null);
reset role;
update grant_jobs set status = 'running', attempts = 6, locked_until = now() - interval '1 second'
  where id in (pg_temp.id('sam'), pg_temp.id('extract'));
set local role service_role;
select is((select count(*)::int from grant_jobs_claim(5)), 0, 'a claim finds nothing due: both jobs ran out of locks on their last try');
reset role;
select is((select array_agg(kind || ' ' || status || ' ' || last_error_code order by kind) from grant_jobs where id in (pg_temp.id('sam'), pg_temp.id('extract'))),
  array['extract_document failed lock_expired', 'sync_sam failed lock_expired'], 'both fail with lock_expired');
select is((select status || ' ' || last_error_code from grant_sources where key = 'sam_listings'), 'failing lock_expired',
  'the SAM.gov source shows failing with lock_expired');
select is(pg_temp.told('source_failing:sam_listings:' || current_date),
  array['11111111-1111-1111-1111-111111111111 1 false', '33333333-3333-3333-3333-333333333333 1 false'], 'its owners and admins are told');
select is((select text_status from grant_documents where id = pg_temp.id('Gx')), 'failed',
  'the document of an extraction that ran out of locks ends failed, never waiting for a job that will not run');
select is((select array_agg(user_id::text || ' ' || text) from notifications where engine_key like 'grant_document:' || pg_temp.id('Gx') || ':extract:%'),
  array['44444444-4444-4444-4444-444444444444 Could not read the facts of X''s business plan: try again or enter them by hand.'],
  'the workspace''s staff get the "Could not read" notice');

-- ---------------------------------------------------------------- other kinds, and a notice never blocks the end

set local role service_role;
insert into ids select 'detail', grant_job_enqueue('fetch_detail', '{"opportunity_id": 1}', null, null, null);
insert into ids select 'odd', grant_job_enqueue('extract_document', '{"grant_document_id": "x"}', (select f from fx), null, null);
insert into ids select 'recheck', grant_job_enqueue('recheck', '{}', (select g from fx), null, null);
reset role;
update grant_jobs set status = 'running', attempts = 1, locked_until = now() + interval '6 minutes'
  where id in (pg_temp.id('detail'), pg_temp.id('odd'), pg_temp.id('recheck'));
set local role service_role;
select grant_job_finish(pg_temp.id('detail'), 'failed', 'no_handler', null);
select lives_ok($$select grant_job_finish(pg_temp.id('odd'), 'failed', 'bad_payload', null)$$, 'a payload the notice cannot read still ends the job');
select grant_job_finish(pg_temp.id('recheck'), 'failed', 'DB_57014', null);
reset role;
select is((select array_agg(status order by id) from grant_jobs where id in (pg_temp.id('detail'), pg_temp.id('odd'), pg_temp.id('recheck'))),
  array['failed', 'failed', 'failed'], 'each one ends failed');
select is(pg_temp.text_of('grant_job_failed:fetch_detail:' || current_date),
  'A Grants.gov record could not be read again (error no_handler). The next daily sync tries again.',
  'a public detail fetch with no handler tells the owners and admins of the clients with a grant workspace');
select is(pg_temp.told('grant_job_failed:fetch_detail:' || current_date),
  array['11111111-1111-1111-1111-111111111111 1 false', '33333333-3333-3333-3333-333333333333 1 false'], '... once each');
select is(pg_temp.told('grant_job_failed:recheck:' || current_date), array['22222222-2222-2222-2222-222222222222 1 false'],
  'a client''s job tells that client''s owners and admins');
select is(pg_temp.text_of('grant_job_failed:recheck:' || current_date),
  'An eligibility re-check after a grant change did not run (error DB_57014). The check runs again at the next daily sync.',
  'a re-check''s notice points at no action that does not exist yet');

-- ---------------------------------------------------------------- the facts-expired notice

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'f1', grant_fact_add(pg_temp.id('Wx'), 'state', 'Based in Texas', '"TX"', 'client_statement', false, null);
insert into ids select 'f2', grant_fact_add(pg_temp.id('Wx'), 'entity_type', 'An LLC', '"llc"', 'client_statement', false, null);
reset role;
update grant_facts set valid_until = current_date - 1 where id in (pg_temp.id('f1'), pg_temp.id('f2'));
set local role service_role;
select is(grant_facts_expire(), 2, 'grant_facts_expire() still returns how many expired');
reset role;
select is((select array_agg(user_id::text || ' ' || text || ' ' || link) from notifications where engine_key like 'grant_facts_expired:' || pg_temp.id('Wx') || ':%'),
  array['44444444-4444-4444-4444-444444444444 2 facts expired: review them /clients/' || (select f from fx) || '/grants/customers/' || pg_temp.id('Wx') || '/evidence'],
  'the workspace''s staff are told how many, with a link to its evidence');
set local role service_role;
select is(grant_facts_expire(), 0, 'running it again changes nothing');
reset role;
select is((select count(*)::int from notifications where engine_key like 'grant_facts_expired:%'), 1, '... and tells no one again');

-- ---------------------------------------------------------------- trim

delete from grant_jobs;
insert into grant_jobs (kind, status, finished_at, updated_at) values
  ('fetch_detail', 'done', now() - interval '31 days', now() - interval '31 days'),
  ('fetch_detail', 'failed', now() - interval '31 days', now() - interval '31 days'),
  ('fetch_detail', 'done', now() - interval '29 days', now() - interval '29 days'),
  ('fetch_detail', 'queued', null, now() - interval '40 days');
select is(private.grant_jobs_trim(), 2, 'the trim deletes finished jobs over 30 days old');
select is((select array_agg(status order by status) from grant_jobs), array['done', 'queued'], '... and keeps newer ones and any still to run');

-- ---------------------------------------------------------------- grant_job_status's row limit

insert into grant_jobs (kind, client_id) select 'recheck', f from fx, generate_series(1, 205);
insert into ids select 'newest', max(id) from grant_jobs;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from grant_job_status((select f from fx))), 200, 'grant_job_status returns at most 200 jobs');
select is((select max(id) from grant_job_status((select f from fx))), pg_temp.id('newest'), '... the newest');

select * from finish();
rollback;
