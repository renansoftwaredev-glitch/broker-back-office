begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- Fixtures (superuser; rolled back at the end). Two agencies, one client each (A and C),
-- one row in every public table per client, two packs.
-- M  = member of agency 1 (owns client A)    M2 = member of agency 2 (owns client C)
-- O  = outsider, member of no agency
-- Every public table needs a fixture row so the "member sees every table" check is a real positive control.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select id, case name when 'agency-1' then '11111111-1111-1111-1111-111111111111'::uuid
                       else '22222222-2222-2222-2222-222222222222'::uuid end, 'owner'
  from agencies;
insert into clients (agency_id, name) select id, case name when 'agency-1' then 'A' else 'C' end from agencies;
insert into locations (client_id, name) select id, 'loc' from clients;
insert into companies (client_id, name) select id, 'co' from clients;
insert into contacts (client_id, first_name, updated_at) select id, 'c' || name, '2000-01-01' from clients;
insert into field_definitions (client_id, object, key, label, type) select id, 'contact', 'k', 'K', 'text' from clients;
insert into segments (client_id, name) select id, 'seg' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'deal'
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id
  join contacts c on c.client_id = p.client_id;
insert into tasks (client_id, contact_id, title) select client_id, id, 'task' from contacts;
insert into activities (client_id, contact_id, type) select client_id, id, 'note' from contacts;
insert into consents (client_id, contact_id, channel, purpose, status)
  select client_id, id, 'sms', 'marketing', 'granted' from contacts;
insert into packs (key, version, archetype, name, definition) values ('p1', 1, 'a', 'P1', '{}'), ('p2', 1, 'a', 'P2', '{}');
insert into ghl_connections (client_id, ghl_location_id) select id, 'loc-' || name from clients;
insert into sync_jobs (client_id, direction, mode) select id, 'export', 'full' from clients;
insert into sync_errors (client_id, job_id, record_type, message) select client_id, id, 'contact', 'boom' from sync_jobs;
insert into sync_map (client_id, record_type, local_id, ghl_id) select id, 'contact', 1, 'g' || name from clients;

create temp table fx as
select
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from contacts where first_name = 'cC') as cc;
grant select on fx to authenticated;

-- Names of public tables that have at least one row visible to the current role, comma-separated.
create function pg_temp.visible_tables() returns text language sql as $$
  select coalesce(string_agg(tablename, ',' order by tablename), '')
  from pg_tables
  where schemaname = 'public'
    and (xpath('/row/c/text()',
               query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::bigint > 0
$$;

-- ---------------------------------------------------------------- outsider O (MFA done, no agency)
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.visible_tables(), '', 'outsider sees no rows in any public table');
select is((select count(*) from packs), 0::bigint, 'outsider cannot read packs');
select throws_ok(
  $$insert into contacts (client_id, first_name) select a, 'x' from fx$$,
  '42501', null, 'outsider cannot insert into a client');

-- ---------------------------------------------------------------- member M without MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select is(pg_temp.visible_tables(), '', 'member without MFA (aal1) sees nothing');
select throws_ok(
  $$insert into contacts (client_id, first_name) select a, 'x' from fx$$,
  '42501', null, 'member without MFA cannot insert');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111"}';
set local role authenticated;

select is(pg_temp.visible_tables(), '', 'token without an aal claim sees nothing');

-- ---------------------------------------------------------------- member M with MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(
  pg_temp.visible_tables(),
  (select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname = 'public'),
  'member with MFA sees rows in every public table');
select is((select count(*) from contacts), 1::bigint, 'member sees only their own agency''s contacts');
select is(
  (select array[(select count(*) from agencies), (select count(*) from agency_members), (select count(*) from clients)]),
  array[1, 1, 1]::bigint[], 'member sees only their own agency, its members and its clients');
select is((select count(*) from packs), 2::bigint, 'member with MFA can read all packs');

-- cross-tenant writes
select throws_ok(
  $$update contacts set client_id = (select c from fx) where id = (select ca from fx)$$,
  '42501', null, 'cannot move a row to a client without access');
select throws_ok(
  $$insert into contacts (client_id, first_name) select c, 'x' from fx$$,
  '42501', null, 'cannot insert into another agency''s client');
select is_empty(
  $$update contacts set first_name = 'hacked' where id = (select cc from fx) returning id$$,
  'cannot update another agency''s contact');
select is_empty(
  $$delete from contacts where id = (select cc from fx) returning id$$,
  'cannot delete another agency''s contact');

-- own-client writes work, including the updated_at trigger run by a non-superuser
select lives_ok(
  $$update contacts set first_name = 'renamed' where id = (select ca from fx)$$,
  'member can update their own client''s contact');
select ok(
  (select updated_at > '2000-01-01' from contacts where id = (select ca from fx)),
  'updated_at is maintained when a non-superuser updates a contact');
select lives_ok(
  $$insert into contacts (client_id, first_name) select a, 'tmp' from fx$$,
  'member can insert into their own client');
select isnt_empty(
  $$delete from contacts where first_name = 'tmp' returning id$$,
  'member can delete their own client''s contact');

-- clients table (keyed by id and agency_id, not client_id)
select lives_ok(
  $$insert into clients (agency_id, name) select id, 'A2' from agencies where name = 'agency-1'$$,
  'member can create a client in their own agency');
select throws_ok(
  $$insert into clients (agency_id, name) select agency2, 'x' from fx$$,
  '42501', null, 'member cannot create a client in another agency');
select throws_ok(
  $$update clients set agency_id = (select agency2 from fx) where id = (select a from fx)$$,
  '42501', null, 'member cannot move a client to another agency');

-- agencies, agency_members and packs are read-only for authenticated
select throws_ok(
  $$insert into agencies (name) values ('mine')$$,
  '42501', null, 'member cannot create an agency');
select is_empty(
  $$update agencies set name = 'renamed' returning id$$,
  'member cannot rename an agency');
select throws_ok(
  $$insert into agency_members (agency_id, user_id, role) select agency2, '11111111-1111-1111-1111-111111111111', 'owner' from fx$$,
  '42501', null, 'member cannot add themselves to another agency');
select is_empty(
  $$update agency_members set role = 'staff' returning id$$,
  'member cannot change roles');
select is_empty(
  $$delete from agency_members returning id$$,
  'member cannot remove members');
select throws_ok(
  $$insert into packs (key, version, archetype, name, definition) values ('p3', 1, 'a', 'P3', '{}')$$,
  '42501', null, 'member cannot publish a pack');
select is_empty(
  $$delete from packs returning id$$,
  'member cannot delete packs');

-- ---------------------------------------------------------------- member M2 of the other agency
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is(
  (select string_agg(first_name, ',') from contacts), 'cC',
  'the other agency''s member sees only their own contact');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  (select array[
     has_function_privilege('anon', 'private.has_client_access(bigint)', 'execute'),
     has_function_privilege('authenticated', 'private.has_client_access(bigint)', 'execute'),
     has_function_privilege('anon', 'private.is_agency_member(bigint)', 'execute'),
     has_function_privilege('authenticated', 'private.is_agency_member(bigint)', 'execute'),
     has_function_privilege('anon', 'private.is_any_agency_member()', 'execute'),
     has_function_privilege('authenticated', 'private.is_any_agency_member()', 'execute')]),
  array[false, true, false, true, false, true],
  'access helpers are executable by authenticated only');
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and p.proname in ('has_client_access', 'is_agency_member', 'is_any_agency_member')
     and p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']),
  3::bigint, 'access helpers are stable security definer with an empty search_path');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and roles <> '{authenticated}'),
  0::bigint, 'every policy is scoped to authenticated');
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
     and not exists (select 1 from pg_policies p
                     where p.schemaname = 'public' and p.tablename = c.relname and p.cmd = 'SELECT')),
  0::bigint, 'every public table has a select policy');
select is(
  (select count(*) from pg_class c cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) v (cmd)
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
     and c.relname not in ('agencies', 'agency_members', 'packs')
     and not exists (select 1 from pg_policies p
                     where p.schemaname = 'public' and p.tablename = c.relname and p.cmd = v.cmd)),
  0::bigint, 'every client table has select, insert, update and delete policies');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and cmd = 'UPDATE' and with_check is null),
  0::bigint, 'every update policy has a with check');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and (qual ilike '%user_metadata%' or with_check ilike '%user_metadata%'))
  + (select count(*) from pg_proc p where p.pronamespace = 'private'::regnamespace and pg_get_functiondef(p.oid) ilike '%user_metadata%'),
  0::bigint, 'authorization never reads user_metadata');

-- A table created after this migration starts closed (default privileges revoked)
create table public.zz_default_privileges_probe (id int);
select is(
  (select count(*) from aclexplode((select relacl from pg_class where oid = 'public.zz_default_privileges_probe'::regclass)) x
   join pg_roles g on g.oid = x.grantee where g.rolname in ('anon', 'authenticated', 'service_role')),
  0::bigint, 'new public tables start with no grants for API roles');

select * from finish();
rollback;
