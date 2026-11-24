begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Phase 3 Task 45 fix round 1 (ruling T45-e; task-45-review.md Minors 1, 6 and 7): who a failed California sync tells,
-- and grant_program_details_set for California records only. Fixtures (superuser; rolled back): agency 1 is the platform's, with owner O1,
-- admin A1 and client F; agency 2 has owner O2 and client G; each client's company has an active grant workspace.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into companies (client_id, name) select id, 'Co ' || name from clients;
insert into grant_workspaces (client_id, company_id, status) select client_id, id, 'active' from companies;

-- a sync_ca_portal job that failed with p_code, reported as the worker's finish reports it; the people told, as "<user> <text>"
create function pg_temp.fail(p_code text) returns text[] language plpgsql as $$
declare
  v public.grant_jobs;
begin
  delete from public.notifications;
  insert into public.grant_jobs (kind, status, attempts, last_error_code, finished_at) values ('sync_ca_portal', 'failed', 1, p_code, now()) returning * into v;
  perform private.grant_job_failed(v);
  return (select coalesce(array_agg(n.user_id::text || ' ' || n.text order by n.user_id), '{}') from public.notifications n
          where n.engine_key like 'grant_job_failed:sync_ca_portal:%');
end $$;

-- ---------------------------------------------------------------- M-1: approving a source is the platform owner's (GR030)

select is(pg_temp.fail('source_not_approved'),
  array['11111111-1111-1111-1111-111111111111 California grants were not read: the platform owner has not approved the California Grants Portal on the Sources page yet.'],
  'not approved: only the platform owner is told, not its admin or another agency');
update private.platform_settings set own_agency_id = null;
select is(pg_temp.fail('source_not_approved'), '{}'::text[], 'not approved, no platform agency: nobody is told');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
select is(cardinality(pg_temp.fail('http_500')), 3, 'a failed read still tells every owner and admin of an agency with a grant workspace');
select is((select min(n.text) from public.notifications n where n.engine_key like 'grant_job_failed:sync_ca_portal:%'),
  'California grants could not be read from the California Grants Portal (error http_500). The grants already stored are kept, open ones show Unverified after 72 hours without a sync, and the next daily sync tries again.',
  'in the same words as before');

-- ---------------------------------------------------------------- M-7: the daily page cap

select is(cardinality(pg_temp.fail('too_many_pages')), 3, 'too many pages: every owner and admin is told');
select is((select min(n.text) from public.notifications n where n.engine_key like 'grant_job_failed:sync_ca_portal:%'),
  'California grants could not all be read (error too_many_pages): the California Grants Portal lists more pages than the daily sync reads. The grants on the pages it read are kept; the rest wait until that limit is raised.',
  'and never told that the next sync tries again');

-- ---------------------------------------------------------------- M-6: California records only

create temp table ids (name text, id bigint);
grant select on ids to service_role;
insert into ids select 'ca', id from public.grant_opportunity_upsert('{"source_key": "ca_grants_portal", "source_id": "t45f-ca", "data_origin": "simulated",
  "retrieved_from": "http://127.0.0.1:9", "title": "t", "official_url": "https://www.cde.ca.gov/t", "source_status": "active"}'::jsonb);
insert into ids select 'gov', id from public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "t45f-gov", "data_origin": "simulated",
  "retrieved_from": "http://127.0.0.1:9", "title": "t", "official_url": "https://grants.gov/t", "source_status": "posted"}'::jsonb);
insert into public.grant_opportunities (source_key, source_id, owner_agency_id, data_origin, title, official_url, source_status, content_hash, review_state)
  select 'staff', 't45f-staff', id, 'live', 'A staff program', 'https://example.gov/p', 'open', 'x', 'pending' from agencies where name = 'agency-1';
insert into ids select 'staff', id from public.grant_opportunities where source_id = 't45f-staff';
set local role service_role;
select lives_ok($$select public.grant_program_details_set((select id from ids where name = 'ca'), '{"deadline_kind": "loi", "coverage": "state"}')$$, 'a California record''s details');
select throws_ok($$select public.grant_program_details_set((select id from ids where name = 'gov'), '{"deadline_kind": "loi"}')$$, '22023', null, 'never a Grants.gov record''s');
select throws_ok($$select public.grant_program_details_set((select id from ids where name = 'staff'), '{"deadline_kind": "loi"}')$$, '22023', null, 'never a staff program''s');
reset role;
select is((select count(*)::int from public.grant_program_details where opportunity_id in (select id from ids where name in ('gov', 'staff'))), 0, 'neither got a details row');

select * from finish();
rollback;
