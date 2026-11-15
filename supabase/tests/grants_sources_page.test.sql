begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in grants_facts.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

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

-- Grant intelligence Task 24 (spec §8, §10, §11; F4; rulings T13-j, Task 18 carry): the Sources page's reads. Fixtures (superuser; rolled
-- back): agency 1 with O owner, A admin and S staff (assigned to client F), agency 2 with O2 owner of client G. Agency 1 has two staff-entered
-- grants and agency 2 one; one public live and one public fixture Grants.gov record. Jobs: two public ones failed (a fetch_detail whose
-- payload names the public live record, a re-check of it), F's failed extraction, G's failed extraction, and a public queued and a done one.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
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

insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, title, official_url, source_status, content_hash, review_state)
select 'staff', 'sp-' || a.name || '-' || n, a.id, 'live', 'Staff grant ' || n, 'https://example.org/sp/' || n, 'open', 'h', 'pending'
from agencies a cross join generate_series(1, 2) n where a.name = 'agency-1' or n = 1;
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
values ('grants_gov', 'sp-live', 'live', 'Public live', 'https://example.org/sp-live', 'posted', 'h');
do $$ begin
  perform set_config('app.grants_seed', 'on', true);
  insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'sp-fixture', 'fixture', 'Public fixture', 'https://example.org/sp-fixture', 'posted', 'h');
  perform set_config('app.grants_seed', 'off', true);
end $$;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select count(*) from grant_opportunities where source_key = 'grants_gov' and data_origin = 'live') as gov_live,
       (select count(*) from grant_opportunities where source_key = 'grants_gov' and data_origin = 'fixture') as gov_fixture;
grant select on fx to authenticated;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

insert into grant_jobs (kind, payload, client_id, status, attempts, last_error_code, finished_at)
select v.kind, v.payload::jsonb, case v.who when 'F' then (select f from fx) when 'G' then (select g from fx) end, v.status, 6, v.code, now() - v.ago * interval '1 minute'
from (values ('fetch_detail', '{"opportunity_id": ' || (select id from grant_opportunities where source_id = 'sp-live') || '}', null, 'failed', 'http_500', 3),
             ('recheck', '{"opportunity_id": ' || (select id from grant_opportunities where source_id = 'sp-live') || '}', null, 'failed', 'DB_57014', 2),
             ('extract_document', '{"grant_document_id": 1}', 'F', 'failed', 'storage', 1),
             ('extract_document', '{"grant_document_id": 2}', 'G', 'failed', 'vault_key', 0),
             ('sync_grants_gov', '{"page": 1}', null, 'queued', null, 0),
             ('sync_sam', '{}', null, 'done', null, 0)) v (kind, payload, who, status, code, ago);

-- ---------------------------------------------------------------- the functions

select is(
  (select array_agg(p.oid::regprocedure::text || ' ' || has_function_privilege('anon', p.oid, 'execute') || ' '
                    || has_function_privilege('authenticated', p.oid, 'execute') || ' ' || p.prosecdef || ' '
                    || (p.proconfig @> array['search_path=""']) order by p.oid::regprocedure::text collate "C")
   from pg_proc p where p.proname in ('grant_source_rows', 'grant_failed_jobs')),
  array['grant_failed_jobs(bigint) false true true true', 'grant_source_rows() false true false true'],
  'members call both; the job read is a definer, the row count runs as the caller (search_path pinned in both)');
select is(pg_get_function_result('public.grant_failed_jobs(bigint)'::regprocedure),
  'TABLE(id bigint, kind text, attempts integer, last_error_code text, created_at timestamp with time zone, finished_at timestamp with time zone, client_job boolean)',
  'the job read returns codes, counts and times: no payload, no dedupe key');

-- ---------------------------------------------------------------- grant_source_rows: as the caller reads the records

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select n from grant_source_rows() where source_key = 'staff' and data_origin = 'live'), 2::bigint,
  'an owner counts their own agency''s staff-entered grants only');
select is((select n from grant_source_rows() where source_key = 'grants_gov' and data_origin = 'live'), (select gov_live from fx),
  'and every public live record');
select is((select n from grant_source_rows() where source_key = 'grants_gov' and data_origin = 'fixture'), (select gov_fixture from fx),
  'and every public fixture record');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select n from grant_source_rows() where source_key = 'staff'), 1::bigint, 'another agency''s owner counts theirs');

-- ---------------------------------------------------------------- grant_failed_jobs: owners and admins, public and own failed jobs

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select array_agg(kind || ' ' || last_error_code || ' ' || attempts || ' ' || client_job order by finished_at desc) from grant_failed_jobs((select f from fx))),
  array['extract_document storage 6 true', 'recheck DB_57014 6 false', 'fetch_detail http_500 6 false'],
  'the owner reads the public failed jobs and the client''s own, newest first; never another client''s, a queued or a done one');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from grant_failed_jobs((select f from fx))), 3, 'so does an admin');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select * from grant_failed_jobs((select f from fx))$$, 'GR004', 'Only owners and admins can do this for grants.', 'staff are refused (GR004)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select * from grant_failed_jobs((select f from fx))$$, '42501', null, 'another agency''s owner cannot read the client''s');
select is((select array_agg(kind || ' ' || last_error_code order by finished_at desc) from grant_failed_jobs((select g from fx))),
  array['extract_document vault_key', 'recheck DB_57014', 'fetch_detail http_500'], 'and reads their own client''s with the public ones');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select * from grant_failed_jobs((select f from fx))$$, '42501', null, 'an owner without MFA is refused');
reset role;
set local role anon;
select throws_ok($$select * from grant_failed_jobs(1)$$, '42501', null, 'anonymous callers cannot call it');
select throws_ok($$select * from grant_source_rows()$$, '42501', null, 'nor count the records');
reset role;

insert into grant_jobs (kind, status, attempts, last_error_code, finished_at) select 'fetch_detail', 'failed', 6, 'timeout', now() - n * interval '1 second' from generate_series(1, 60) n;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from grant_failed_jobs((select f from fx)) where not client_job), 50, 'at most the newest 50 public jobs');
select is((select count(*)::int from grant_failed_jobs((select f from fx)) where last_error_code = 'timeout'), 50, '... the newest');
select is((select count(*)::int from grant_failed_jobs((select f from fx)) where client_job), 1,
  'and the client''s own still show, never pushed out by public ones (fix round 1, Minor 2)');
reset role;

select * from finish();
rollback;
