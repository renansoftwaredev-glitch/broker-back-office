begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 5 bridges B4 and B6, fix round 7 (task-b456-fix-7-brief.md, ruling 2; review-fix6.md m-1; 20261125005100): a SAM.gov or portal run whose listings
-- match none of the stored records (ids_changed, not retried) tells the owners and admins to ask the platform team, never that the next daily sync tries
-- again, as it fails the same way until the reader is fixed. Fixtures (superuser; rolled back): agency 1 is the platform's, with owner O1, admin A1 and
-- client F; agency 2 has owner O2 and client G; each client's company has an active grant workspace.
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

-- a p_kind job that failed with ids_changed, reported as the worker's finish reports it; the people told, as "<user> <text>"
create function pg_temp.fail(p_kind text) returns text[] language plpgsql as $$
declare
  v public.grant_jobs;
begin
  delete from public.notifications;
  insert into public.grant_jobs (kind, status, attempts, last_error_code, finished_at) values (p_kind, 'failed', 1, 'ids_changed', now()) returning * into v;
  perform private.grant_job_failed(v);
  return (select coalesce(array_agg(n.user_id::text || ' ' || n.text order by n.user_id), '{}') from public.notifications n);
end $$;

select is(pg_temp.fail('sync_ca_portal'), array(select u || ' California grants could not be read from the California Grants Portal (error ids_changed). The grants '
    || 'already stored are kept, and open ones show Unverified after 72 hours without a sync. Ask the platform team to check this source''s reader.'
  from unnest(array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333']) u order by u),
  'the portal: every owner and admin, of either agency, is told to ask the platform team, not that the next daily sync tries again');
select is(pg_temp.fail('sync_sam'), array(select u || ' SAM.gov Assistance Listings could not be read (error ids_changed). Its programs are kept as they were. '
    || 'Ask the platform team to check this source''s reader.'
  from unnest(array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333']) u order by u),
  'SAM.gov: the same, in the platform agency''s words and every other agency''s alike');

select * from finish();
rollback;
