begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in grants_facts.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(11);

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

-- Grant intelligence Task 24 fix round 1 (review 1: Important 2, Minors 2 and 3; ruling T24-d): the operator's setup is the platform's own
-- agency's. Fixtures (superuser; rolled back): agency P is the platform's own (private.platform_settings), with PO owner and PA admin of client
-- FP; agency O another, with OO owner of client FO. Each client has an active grant workspace. O has a staff-entered grant; one public live
-- record. Failed public jobs: a re-check of O's grant, a re-check of the public record, a fetch_detail of a record that no longer exists and a
-- SAM.gov sync; FP's own failed extraction.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-p'), ('agency-o');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-p', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-o', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-p', 'FP'), ('agency-o', 'FO')) v (n, c) on v.n = a.name;
insert into companies (client_id, name) select c.id, 'Co ' || c.name from clients c;
insert into grant_workspaces (client_id, company_id) select k.client_id, k.id from companies k;
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, title, official_url, source_status, content_hash, review_state)
  select 'staff', 'op-staff', a.id, 'live', 'O staff grant', 'https://example.org/op-staff', 'open', 'h', 'pending' from agencies a where a.name = 'agency-o';
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'op-live', 'live', 'Public live', 'https://example.org/op-live', 'posted', 'h');

create temp table fx as
select (select id from clients where name = 'FP') as fp, (select id from clients where name = 'FO') as fo;
grant select on fx to authenticated;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- a job of p_kind that failed with p_code, reported as the worker's finish reports it
create function pg_temp.fail(p_kind text, p_code text) returns void language plpgsql as $$
declare
  v public.grant_jobs;
begin
  insert into public.grant_jobs (kind, status, attempts, last_error_code, finished_at) values (p_kind, 'failed', 6, p_code, now()) returning * into v;
  perform private.grant_job_failed(v);
end $$;
-- the text each person got under a source's key today, as "<user>: <text>"
create function pg_temp.texts(p_source text) returns text[] language sql stable as $$
  select coalesce(array_agg(n.user_id || ': ' || n.text order by n.user_id), '{}')
  from public.notifications n where n.engine_key like 'source_failing:' || p_source || ':' || current_date || ':%'
$$;

insert into grant_jobs (kind, payload, client_id, status, attempts, last_error_code, finished_at)
select v.kind, v.payload::jsonb, case when v.own then (select fp from fx) end, 'failed', 6, v.code, now() - v.ago * interval '1 minute'
from (values ('recheck', '{"opportunity_id": ' || (select id from grant_opportunities where source_id = 'op-staff') || '}', false, 'DB_40001', 5),
             ('recheck', '{"opportunity_id": ' || (select id from grant_opportunities where source_id = 'op-live') || '}', false, 'DB_57014', 4),
             ('fetch_detail', '{"opportunity_id": 999999999}', false, 'http_404', 3),
             ('fetch_detail', '{"opportunity_id": "x"}', false, 'bad_payload', 3),
             ('sync_sam', '{}', false, 'http_500', 2),
             ('extract_document', '{"grant_document_id": 1}', true, 'storage', 1)) v (kind, payload, own, code, ago);

-- ---------------------------------------------------------------- who is the platform's owner

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(is_platform_owner(), true, 'the platform agency''s owner is the platform owner');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(is_platform_owner(), false, 'its admin is not');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(is_platform_owner(), false, 'nor another agency''s owner');

-- ---------------------------------------------------------------- Minor 3: a public job shows only with a public or own record

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select array_agg(kind || ' ' || last_error_code order by finished_at desc) from grant_failed_jobs((select fp from fx))),
  array['extract_document storage', 'sync_sam http_500', 'recheck DB_57014'],
  'the platform agency reads its own job, the sync and the re-check of a public record: never another agency''s grant, a missing record or a bad id');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select array_agg(kind || ' ' || last_error_code order by finished_at desc) from grant_failed_jobs((select fo from fx))),
  array['sync_sam http_500', 'recheck DB_57014', 'recheck DB_40001'],
  'the other agency reads the re-check of its own staff-entered grant too, and not the platform client''s job');
reset role;

-- ---------------------------------------------------------------- T24-d: the source notices by audience

select pg_temp.fail('sync_sam', 'http_401');
select is(pg_temp.texts('sam_listings'), array[
  '11111111-1111-1111-1111-111111111111: SAM.gov Assistance Listings could not be read (error http_401). Check its key in the setup steps on the Sources page. Its programs are kept as they were. The next daily sync tries again.',
  '22222222-2222-2222-2222-222222222222: SAM.gov Assistance Listings could not be read (error http_401). Sources and their keys are set up by the platform team. If a source stays unavailable, contact support. Its programs are kept as they were. The next daily sync tries again.',
  '33333333-3333-3333-3333-333333333333: SAM.gov Assistance Listings could not be read (error http_401). Check its key in the setup steps on the Sources page. Its programs are kept as they were. The next daily sync tries again.'],
  'a refused key: the platform agency''s owner and admin get the setup steps; another agency gets the platform-team words');
delete from notifications where engine_key like 'source_failing:%';
select pg_temp.fail('sync_sam', 'quota_exceeded');
select is(pg_temp.texts('sam_listings'), array[
  '11111111-1111-1111-1111-111111111111: SAM.gov Assistance Listings could not be read (error quota_exceeded). Its daily limit was reached, and a higher limit may be needed (see the setup steps on the Sources page). Its programs are kept as they were. The next daily sync tries again.',
  '22222222-2222-2222-2222-222222222222: SAM.gov Assistance Listings could not be read (error quota_exceeded). Sources and their keys are set up by the platform team. If a source stays unavailable, contact support. Its programs are kept as they were. The next daily sync tries again.',
  '33333333-3333-3333-3333-333333333333: SAM.gov Assistance Listings could not be read (error quota_exceeded). Its daily limit was reached, and a higher limit may be needed (see the setup steps on the Sources page). Its programs are kept as they were. The next daily sync tries again.'],
  'the daily limit: the same split');
delete from notifications where engine_key like 'source_failing:%';
select pg_temp.fail('sync_sam', 'too_many_pages');
select is(pg_temp.texts('sam_listings'), array[
  '11111111-1111-1111-1111-111111111111: SAM.gov Assistance Listings could not be read (error too_many_pages). It lists more pages than the daily sync reads; the rest wait until that limit is raised. Its programs are kept as they were.',
  '22222222-2222-2222-2222-222222222222: SAM.gov Assistance Listings could not be read (error too_many_pages). Sources and their keys are set up by the platform team. If a source stays unavailable, contact support. Its programs are kept as they were.',
  '33333333-3333-3333-3333-333333333333: SAM.gov Assistance Listings could not be read (error too_many_pages). It lists more pages than the daily sync reads; the rest wait until that limit is raised. Its programs are kept as they were.'],
  'more pages than the sync reads: the same split, with no promise of another try');
delete from notifications where engine_key like 'source_failing:%';
select pg_temp.fail('sync_grants_gov', 'http_500');
select is((select count(distinct text)::int from notifications where engine_key like 'source_failing:grants_gov:%'), 1,
  'a failure no setup step fixes reads the same for everyone');
select is((select count(*)::int from notifications where engine_key like 'source_failing:grants_gov:%'), 3, '... and still tells all three');

-- with no platform agency (none set, as before go-live), every agency gets the platform-team words
delete from notifications where engine_key like 'source_failing:%';
update private.platform_settings set own_agency_id = null;
select pg_temp.fail('sync_sam', 'http_403');
select is((select count(*)::int from notifications where engine_key like 'source_failing:sam_listings:%' and text like '%set up by the platform team%'), 3,
  'with no platform agency, nobody is sent to the setup steps');

select * from finish();
rollback;
