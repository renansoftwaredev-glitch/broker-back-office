begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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

-- Grant intelligence Phase 3 Task 45 (spec §4.9, §5.6; rulings T45-a, T45-b): the status check's California branch, closed as GR006 reads
-- it, grant_program_details_set, a failed sync's words and the daily schedule. Fixtures (superuser; rolled back): agency 1 (the platform's)
-- with owner O and client F, whose company has an active grant workspace; simulated California records written as the sync writes them.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into companies (client_id, name) select id, 'X' from clients;
insert into grant_workspaces (client_id, company_id, status) select client_id, id, 'active' from companies;
update public.grant_sources set approved_at = null, approved_by = null where key = 'ca_grants_portal';

create function pg_temp.ca(p_id text, p_status text, p_close date) returns bigint language sql as $$
  select id from public.grant_opportunity_upsert(jsonb_build_object('source_key', 'ca_grants_portal', 'source_id', p_id, 'data_origin', 'simulated',
    'retrieved_from', 'http://127.0.0.1:9', 'title', 'California grant ' || p_id, 'official_url', 'https://www.cde.ca.gov/' || p_id,
    'source_status', p_status, 'close_date', p_close, 'close_date_text', p_close::text || ' 16:00:00', 'locations', array['CA']));
$$;
create temp table ids (name text, id bigint);
grant select on ids to service_role, authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to service_role, authenticated;

-- ---------------------------------------------------------------- the status check (every branch kept)

select lives_ok($$insert into ids select 'open', pg_temp.ca('ca-open', 'active', current_date + 30)$$, 'California active');
select lives_ok($$insert into ids select 'past', pg_temp.ca('ca-past', 'active', current_date - 3)$$, 'California active, its date passed');
select lives_ok($$insert into ids select 'closed', pg_temp.ca('ca-closed', 'closed', current_date - 3)$$, 'California closed');
select lives_ok($$insert into ids select 'forecast', pg_temp.ca('ca-forecast', 'forecasted', current_date - 3)$$, 'California forecasted');
select throws_ok($$select pg_temp.ca('ca-posted', 'posted', null)$$, '23514', null, 'California never says posted');
select throws_ok($$select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "ca-t45-1", "data_origin": "simulated",
  "retrieved_from": "http://127.0.0.1:9", "title": "t", "official_url": "https://grants.gov/x", "source_status": "active"}'::jsonb)$$, '23514', null,
  'Grants.gov still never says active');
select lives_ok($$select public.grant_opportunity_upsert('{"source_key": "sam_listings", "source_id": "ca-t45-2", "data_origin": "simulated",
  "retrieved_from": "http://127.0.0.1:9", "title": "t", "official_url": "https://sam.gov/fal/x/view", "record_type": "program", "source_status": "active"}'::jsonb)$$,
  'SAM.gov still says active');

-- ---------------------------------------------------------------- GR006: a California grant's active reads as posted

select is(private.grant_opportunity_closed(pg_temp.id('past'), null, now()), true, 'an active California grant past its close date is closed');
select is(private.grant_opportunity_closed(pg_temp.id('open'), null, now()), false, 'one before its close date is not');
select is(private.grant_opportunity_closed(pg_temp.id('closed'), null, now()), true, 'closed at the source is closed');
select is(private.grant_opportunity_closed(pg_temp.id('forecast'), null, now()), false, 'forecasted is never certainly closed');

-- ---------------------------------------------------------------- ruling T45-a: grant_program_details_set

set local role service_role;
select lives_ok($$select public.grant_program_details_set(pg_temp.id('open'), '{"deadline_kind": "loi", "coverage": "state"}')$$, 'the service role sets a public grant''s details');
reset role;
select is((select deadline_kind || ' ' || coverage || ' ' || flags::text || ' ' || coalesce(flagged_at::text, '-') || ' ' || coalesce(retired_at::text, '-') || ' ' || coalesce(owner_agency_id::text, '-')
           from public.grant_program_details where opportunity_id = pg_temp.id('open')), 'loi state {} - - -', 'loi, state, never flagged or retired, no owner');
select is((select source_status || ' ' || coalesce(recheck_due::text, '-') || ' ' || coalesce(review_state, '-') from public.grant_opportunities where id = pg_temp.id('open')),
  'active - -', 'the grant''s status, re-check and review are untouched');
create temp table before_ctid as select ctid as at from public.grant_program_details where opportunity_id = (select id from ids where name = 'open');
set local role service_role;
select public.grant_program_details_set(pg_temp.id('open'), '{"deadline_kind": "loi", "coverage": "state"}');
reset role;
select is((select d.ctid = b.at from public.grant_program_details d, before_ctid b where d.opportunity_id = pg_temp.id('open')), true,
  'the same details again write nothing (the row is not touched)');
set local role service_role;
select public.grant_program_details_set(pg_temp.id('open'), '{"coverage": "state"}');
reset role;
select is((select deadline_kind from public.grant_program_details where opportunity_id = pg_temp.id('open')), 'loi', 'a key left out keeps its value');
set local role service_role;
select public.grant_program_details_set(pg_temp.id('open'), '{"deadline_kind": "not_stated"}');
reset role;
select is((select deadline_kind || ' ' || coverage from public.grant_program_details where opportunity_id = pg_temp.id('open')), 'not_stated state', 'a changed key is written');
set local role service_role;
select throws_ok($$select public.grant_program_details_set(pg_temp.id('open'), '{"flags": ["status_word"]}')$$, '22023', null, 'no other key, so never a flag');
select throws_ok($$select public.grant_program_details_set(pg_temp.id('open'), '{"deadline_kind": "soon"}')$$, '23514', null, 'a value the table refuses');
select throws_ok($$select public.grant_program_details_set(0, '{"coverage": "state"}')$$, 'P0002', null, 'no such grant');
select throws_ok($$select public.grant_program_details_set(pg_temp.id('open'), null)$$, '22023', null, 'details are an object');
reset role;
insert into public.grant_opportunities (source_key, source_id, owner_agency_id, data_origin, title, official_url, source_status, content_hash, review_state)
  select 'staff', 'ca-t45-staff', id, 'live', 'A staff program', 'https://example.gov/p', 'open', 'x', 'pending' from agencies;
insert into ids select 'staff', id from public.grant_opportunities where source_id = 'ca-t45-staff';
set local role service_role;
select throws_ok($$select public.grant_program_details_set(pg_temp.id('staff'), '{"deadline_kind": "loi"}')$$, '22023', null, 'never a staff program''s');
reset role;
set local role authenticated;
select throws_ok($$select public.grant_program_details_set(pg_temp.id('open'), '{"coverage": "state"}')$$, '42501', null, 'no member calls it');
reset role;
set local role anon;
select throws_ok($$select public.grant_program_details_set(1, '{}')$$, '42501', null, 'anon does not call it');
reset role;

-- ---------------------------------------------------------------- a failed sync, in its own words

create function pg_temp.fail(p_code text) returns void language plpgsql as $$
declare
  v public.grant_jobs;
begin
  insert into public.grant_jobs (kind, status, attempts, last_error_code, finished_at) values ('sync_ca_portal', 'failed', 6, p_code, now()) returning * into v;
  perform private.grant_job_failed(v);
end $$;
select pg_temp.fail('http_500');
select is((select array_agg(n.user_id::text || ' ' || n.text) from public.notifications n where n.engine_key like 'grant_job_failed:sync_ca_portal:%'),
  array['11111111-1111-1111-1111-111111111111 California grants could not be read from the California Grants Portal (error http_500). The grants already stored are kept, open ones show Unverified after 72 hours without a sync, and the next daily sync tries again.'],
  'the owner is told once, in the sync''s own words');
delete from public.notifications;
select pg_temp.fail('source_not_approved');
select is((select min(n.text) from public.notifications n where n.engine_key like 'grant_job_failed:sync_ca_portal:%'),
  'California grants were not read: the platform owner has not approved the California Grants Portal on the Sources page yet.', 'not approved: said as a setup step');

-- ---------------------------------------------------------------- the daily schedule

select is((select count(*)::int from cron.job where jobname = 'grants-ca-portal-daily'), 0, 'the broker product does not schedule grants-ca-portal-daily');
delete from public.grant_jobs;
-- the job's command, run by hand: the broker product does not schedule it
select private.grant_job_enqueue('sync_ca_portal', '{"offset":0}', null, 'sync_ca_portal:daily', now()) where private.grant_source_usable('ca_grants_portal');
select is((select count(*)::int from public.grant_jobs where kind = 'sync_ca_portal'), 0, 'not approved: nothing is queued');
update public.grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'ca_grants_portal';
-- the job's command, run by hand: the broker product does not schedule it
select private.grant_job_enqueue('sync_ca_portal', '{"offset":0}', null, 'sync_ca_portal:daily', now()) where private.grant_source_usable('ca_grants_portal');
-- the job's command, run by hand: the broker product does not schedule it
select private.grant_job_enqueue('sync_ca_portal', '{"offset":0}', null, 'sync_ca_portal:daily', now()) where private.grant_source_usable('ca_grants_portal');
select is((select array_agg(payload::text || ' ' || dedupe_key || ' ' || status) from public.grant_jobs where kind = 'sync_ca_portal'),
  array['{"offset": 0} sync_ca_portal:daily queued'], 'approved: one job from offset 0, once a day');

select * from finish();
rollback;
