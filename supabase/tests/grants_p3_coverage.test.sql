begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(28);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 46 (spec §12.5; task-46-carries.md carry 4): public.grant_coverage_sources(p_state), the coverage report's source counts per kind of
-- program: Known (approved sources registered for the state), Manual (known, checked by people: every one until 3D-2 watches pages) and
-- Failing (known, last check failed). Counts only: no URL, no error text, no key. Any agency member gets them; staff still cannot read
-- grant_sources; a signed-in person in no agency (the nearest a partner comes) gets nothing. Fixtures (superuser; rolled back): agency A has
-- AO (owner), AA (admin) and AS (staff); 6666 is signed in and in no agency. California's sources: the portal (state, approved), two city pages
-- approved (one failing), one city page not approved, an economic development office approved and manual only; Nevada has a city page.
-- Fix round 1 (rulings T46-a, T46-b; M-9): a data feed counts as watched while its last sync is within 72 hours, and a source nobody can read as
-- failing; public.grant_coverage_default_states(p_agency_id) gives the agency's grant customers' confirmed states. Agency B has BA (admin) and the
-- client FB. Customers (one workspace each): A1 confirmed Maine (its earlier New Hampshire superseded), A2 Vermont, Texas unconfirmed and
-- Oregon expired, A3 archived in California; B1 confirmed Washington.
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-a', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into companies (client_id, name)
  select c.id, v.k from clients c join (values ('FA', 'co-a1'), ('FA', 'co-a2'), ('FA', 'co-a3'), ('FB', 'co-b1')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id, status, archived_at)
  select client_id, id, case name when 'co-a3' then 'archived' else 'active' end, case name when 'co-a3' then now() end from companies where name like 'co-%';
create function pg_temp.fact(p_company text, p_value text, p_state text, p_valid date default null, p_supersedes bigint default null) returns bigint
language sql as $$
  insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note, valid_until, supersedes_id)
  select w.client_id, w.id, 'state', 'Based in ' || p_value, to_jsonb(p_value), 'staff_entry', p_state,
         case p_state when 'confirmed' then '33333333-3333-3333-3333-333333333333'::uuid end, case p_state when 'confirmed' then now() end,
         case p_state when 'confirmed' then 'Checked against the state filing (synthetic)' end, p_valid, p_supersedes
  from grant_workspaces w join companies k on k.id = w.company_id where k.name = p_company
  returning id
$$;
select pg_temp.fact('co-a1', 'ME', 'confirmed', null, pg_temp.fact('co-a1', 'NH', 'confirmed'));
-- fix round 2 (ruling T46-c): AS (staff) is assigned to FA and to A2's workspace only; AU (7777, staff) to no workspace
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, '55555555-5555-5555-5555-555555555555' from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'co-a2';
select pg_temp.fact('co-a2', 'VT', 'confirmed'), pg_temp.fact('co-a2', 'TX', 'unconfirmed'), pg_temp.fact('co-a2', 'OR', 'confirmed', current_date - 1),
       pg_temp.fact('co-a3', 'CA', 'confirmed'), pg_temp.fact('co-b1', 'WA', 'confirmed');

-- only this file's California sources count (a source an e2e run approved stays out)
update grant_sources set approved_at = null, approved_by = null where jurisdiction in ('CA', 'NV');
update grant_sources set approved_at = now(), approved_by = gen_random_uuid(), status = 'available', last_success_at = null where key = 'ca_grants_portal';
insert into grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status, status_reason, last_error_code, approved_at, approved_by)
values ('cov_ca_city_a', 'City A grants', 'local', 'CA', 'watched_page', 'https://www.city-a.example.gov/grants', 'not_checked', 'available', null, null, now(), gen_random_uuid()),
       ('cov_ca_city_b', 'City B grants', 'local', 'CA', 'watched_page', 'https://www.city-b.example.gov/grants', 'allowed', 'failing', 'The page could not be read.', 'http_500', now(), gen_random_uuid()),
       ('cov_ca_city_c', 'City C grants', 'local', 'CA', 'watched_page', 'https://www.city-c.example.gov/grants', 'not_checked', 'available', null, null, null, null),
       ('cov_ca_econ', 'State economic development', 'economic_development', 'CA', 'watched_page', 'https://business.example.ca.gov/grants', 'manual_only', 'available', null, null, now(), gen_random_uuid()),
       ('cov_nv_city', 'Nevada city grants', 'local', 'NV', 'watched_page', 'https://www.city-nv.example.gov/grants', 'not_checked', 'available', null, null, now(), gen_random_uuid());

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.counts(p_state text) returns text[] language sql as $$
  select coalesce(array_agg(c.coverage || ' ' || c.known || ' ' || c.manual || ' ' || c.failing order by c.coverage), '{}') from public.grant_coverage_sources(p_state) c
$$;
-- security definer: it looks up an agency the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
grant execute on function pg_temp.as_user(text), pg_temp.counts(text), pg_temp.agency(text) to authenticated, anon;

-- ---------------------------------------------------------------- the function itself

select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.grant_coverage_sources(text)'::regprocedure),
  'security definer, with an empty search path');
select is(pg_get_function_result('public.grant_coverage_sources(text)'::regprocedure), 'TABLE(coverage text, known integer, manual integer, failing integer)',
  'it returns the kind of program and three counts: no URL, no error text and no source key');
select is(array[has_function_privilege('authenticated', 'public.grant_coverage_sources(text)', 'execute'),
                has_function_privilege('anon', 'public.grant_coverage_sources(text)', 'execute'),
                has_function_privilege('service_role', 'public.grant_coverage_sources(text)', 'execute')],
  array[true, false, false], 'signed-in members call it; anon and the service role do not');

-- ---------------------------------------------------------------- staff get counts, never the rows

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.counts('CA'), array['economic_development 1 1 0', 'local 2 1 1', 'state 1 1 0'],
  'staff get California''s counts: the portal, the two approved city pages (one failing) and the economic development office; the unapproved page is not known');
select is((select count(*)::int from public.grant_sources), 0, 'staff still cannot select grant_sources');
select is((select count(*)::int from public.grant_sources where jurisdiction = 'CA'), 0, 'nor any California source row');
select is(pg_temp.counts('NV'), array['local 1 1 0'], 'each state counts its own sources');
select is(pg_temp.counts('WY'), '{}'::text[], 'a state with no source gives no row');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.counts('CA'), array['economic_development 1 1 0', 'local 2 1 1', 'state 1 1 0'], 'the owner gets the same counts');
select ok((select count(*) from public.grant_sources) > 0, 'owners and admins still read grant_sources as before');

-- ---------------------------------------------------------------- anyone else gets nothing

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.counts('CA'), '{}'::text[], 'a signed-in person in no agency (as a partner) gets nothing');
select set_config('request.jwt.claims', jsonb_build_object('sub', '55555555-5555-5555-5555-555555555555', 'session_id', '55555555-5555-5555-5555-555555555555', 'aal', 'aal1')::text, true);
select is(pg_temp.counts('CA'), '{}'::text[], 'a session without its second factor gets nothing');
reset role;
set local role anon;
select throws_ok($$select * from public.grant_coverage_sources('CA')$$, '42501', null, 'anon cannot call it');
reset role;

-- ---------------------------------------------------------------- the counts follow the registry

update grant_sources set status = 'available' where key = 'cov_ca_city_b';
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'cov_ca_city_c';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.counts('CA'), array['economic_development 1 1 0', 'local 3 3 0', 'state 1 1 0'],
  'a page approved joins Known, and a page whose check passes again leaves Failing for Manual (no page is watched before 3D-2)');
reset role;
update grant_sources set approved_at = null, approved_by = null where key = 'ca_grants_portal';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.counts('CA'), array['economic_development 1 1 0', 'local 3 3 0'], 'a source not approved is not known');
reset role;

-- ---------------------------------------------------------------- fix round 1: only a checked source counts as checked (T46-a); nobody reads an unavailable one (M-9)

update grant_sources set approved_at = now(), approved_by = gen_random_uuid(), last_success_at = now() - interval '1 hour' where key = 'ca_grants_portal';
update grant_sources set last_success_at = now() where key = 'cov_ca_city_a';
insert into grant_sources (key, name, coverage, jurisdiction, retrieval, status, status_reason, approved_at, approved_by)
values ('cov_ca_econ_feed', 'Economic development feed', 'economic_development', 'CA', 'official_api', 'unavailable', 'Key not set', now(), gen_random_uuid());
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.counts('CA'), array['economic_development 2 1 1', 'local 3 3 0', 'state 1 0 0'],
  'the portal, synced an hour ago, is left out of Manual and Failing (Watched); a page is Manual whatever its date; an approved feed with no key is failing');
reset role;
update grant_sources set last_success_at = now() - interval '73 hours' where key = 'ca_grants_portal';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.counts('CA'), array['economic_development 2 1 1', 'local 3 3 0', 'state 1 1 0'], 'a feed last synced more than 72 hours ago is Manual');
reset role;
update grant_sources set last_success_at = now(), status = 'failing' where key = 'ca_grants_portal';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.counts('CA'), array['economic_development 2 1 1', 'local 3 3 0', 'state 1 0 1'], 'a feed whose last try failed is failing, whatever its last success');
reset role;

-- ---------------------------------------------------------------- fix round 1 (T46-b): the customers' confirmed states

select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.grant_coverage_default_states(bigint)'::regprocedure),
  'grant_coverage_default_states: security definer, with an empty search path');
select is(array[has_function_privilege('authenticated', 'public.grant_coverage_default_states(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_coverage_default_states(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_coverage_default_states(bigint)', 'execute')],
  array[true, false, false], 'signed-in members call it; anon and the service role do not');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-a')), array['VT'],
  'staff get only the states of the workspaces they are assigned to (ruling T46-c): A2''s Vermont, not Maine, which only A1 holds');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-a')), '{}'::text[], 'staff assigned to no workspace get none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-a')), array['ME', 'VT'],
  'the owner gets the confirmed states of every active customer, once each: not superseded, unconfirmed, expired or archived ones, nor another agency''s');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-a')), array['ME', 'VT'], 'an admin gets the same');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-a')), '{}'::text[], 'a member of another agency gets none of agency A''s');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-b')), array['WA'], 'and gets its own agency''s');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(public.grant_coverage_default_states(pg_temp.agency('agency-a')), '{}'::text[], 'a signed-in person in no agency (as a partner) gets none');
reset role;
set local role anon;
select throws_ok($$select public.grant_coverage_default_states(1)$$, '42501', null, 'anon cannot call it');
reset role;

select * from finish();
rollback;
