begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_sources_operator.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(30);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 3 (spec §5.4, §20; ruling P7): the source registry and the platform owner's terms approval. Fixtures (superuser; rolled
-- back): agency P is the platform's own, with PO its owner and PA its admin; agency O another, with OO its owner. The Phase 3 sources start
-- unapproved here whatever an earlier run left.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-p'), ('agency-o');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-p', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-o', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
update grant_sources set approved_by = null, approved_at = null, terms_reviewed_at = null;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ---------------------------------------------------------------- the seeded rows

select is((select array_agg(key || ' ' || coverage || ' ' || retrieval || ' ' || coalesce(jurisdiction, '-') order by key) from grant_sources
           where key in ('usaspending', 'nih_reporter', 'nsf_awards', 'ca_grants_portal', 'official_documents')),
  array['ca_grants_portal state open_data CA', 'nih_reporter federal official_api -', 'nsf_awards federal official_api -',
        'official_documents federal bulk_file -', 'usaspending federal official_api -'],
  'the five Phase 3 sources, each with its coverage, retrieval and state');
select is((select allowed_hosts from grant_sources where key = 'official_documents'), array['www.ecfr.gov', 'www.govinfo.gov', 'www.law.cornell.edu'],
  'official documents: the eCFR, govinfo.gov and the Cornell mirror on its real host (rulings P3-13, T3-b)');
select is((select status || ': ' || status_reason || ' ' || needs_key from grant_sources where key = 'fac'), 'unavailable: Key not set true',
  'the Federal Audit Clearinghouse is unavailable: key not set');
select is((select retrieval || ' ' || status || ': ' || status_reason from grant_sources where key = 'licensed_database'), 'licensed_feed unavailable: No license',
  'the licensed database is unavailable: no license');
select is((select count(*) from grant_sources where check_interval_hours = 168), (select count(*) from grant_sources), 'every source checks every 168 hours by default');

-- ---------------------------------------------------------------- checks

select throws_ok($$update grant_sources set check_interval_hours = 12 where key = 'usaspending'$$, '23514', null, 'a check every 12 hours is refused');
select throws_ok($$update grant_sources set automation = 'sometimes' where key = 'usaspending'$$, '23514', null, 'an unknown automation value is refused');
select throws_ok($$update grant_sources set allowed_hosts = array['https://www.ecfr.gov'] where key = 'usaspending'$$, '23514', null,
  'an allowed host is a host name, never an address with its scheme');

-- ---------------------------------------------------------------- usable: approved, or one of the three Phase 2 sources

select is(private.grant_source_usable('usaspending'), false, 'usaspending is not usable before its terms are approved');
select is((select approved_at from grant_sources where key = 'grants_gov'), null, 'Grants.gov has no recorded approval');
select is(array[private.grant_source_usable('grants_gov'), private.grant_source_usable('sam_listings'), private.grant_source_usable('staff')],
  array[true, true, true], 'the three Phase 2 sources stay usable with no approval');
select throws_ok($$select private.grant_source_require('nih_reporter')$$, 'GR029', null, 'an unapproved source is refused with GR029');
-- fix round 1 (M1): a missing key fails closed
select is(private.grant_source_usable(null), false, 'no key is not usable');
select throws_ok($$select private.grant_source_require(null)$$, 'GR029', null, 'no key is refused with GR029');

-- ---------------------------------------------------------------- only the platform owner approves or registers (GR030)

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_source_approve('usaspending', 'https://www.usaspending.gov/about', null)$$, 'GR030', null,
  'another agency''s owner cannot approve a source');
select throws_ok($$select grant_source_register('{"key": "ca_econ", "name": "California economic development", "retrieval": "watched_page"}')$$,
  'GR030', null, 'nor register one');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_source_approve('usaspending', 'https://www.usaspending.gov/about', null)$$, 'GR030', null,
  'the platform agency''s admin cannot approve either');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_source_approve('usaspending', 'https://www.usaspending.gov/about', 'Public domain: federal data')$$,
  'the platform owner approves the terms');
reset role;
select is((select approved_by = '11111111-1111-1111-1111-111111111111' and approved_at is not null and terms_reviewed_at = approved_at
                  and terms_url = 'https://www.usaspending.gov/about' and license_note = 'Public domain: federal data'
           from grant_sources where key = 'usaspending'), true,
  'approval records who, when, the terms page and the note');
select is((select count(*)::int from audit_log where action = 'grant_source.approve' and object_id = 'usaspending'
             and agency_id = (select id from agencies where name = 'agency-p') and actor_user_id = '11111111-1111-1111-1111-111111111111'), 1,
  'one audit row, on the platform agency');
select is(private.grant_source_usable('usaspending'), true, 'usaspending is usable once approved');

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(grant_source_register('{"key": "ca_econ", "name": "California economic development", "coverage": "economic_development",
  "jurisdiction": "CA", "retrieval": "watched_page", "home_url": "https://business.ca.gov", "automation": "not_checked"}'), 'ca_econ',
  'the platform owner registers a source, with a Phase 3 coverage value');
select throws_ok($$select grant_source_register('{"key": "ca_econ2", "name": "X", "retrieval": "watched_page", "approved_at": "2026-11-15T00:00:00Z"}')$$,
  '22023', null, 'register takes no approval field');
select throws_ok($$select grant_source_approve('nope', 'https://example.gov/terms', null)$$, 'P0002', null, 'approving a source that does not exist is refused');
select throws_ok($$select grant_source_approve('nih_reporter', null, null)$$, '22023', null, 'approval needs the terms page');
select throws_ok($$select grant_source_approve('nih_reporter', 'https://example.gov/terms', 'Our EIN is 12-3456789')$$, 'CR020', null,
  'a sensitive number in the licence note is refused');
reset role;
select is((select array[approved_by::text, approved_at::text, terms_reviewed_at::text, created_by::text] from grant_sources where key = 'ca_econ'),
  array[null, null, null, '11111111-1111-1111-1111-111111111111'], 'a registered source has no approval, and records who registered it');
select is((select count(*)::int from audit_log where action = 'grant_source.register' and object_id = 'ca_econ'), 1, 'registering is audited');

-- ---------------------------------------------------------------- ruling P7: who may call what

select is(array[has_function_privilege('service_role', 'public.grant_source_usable(text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_source_usable(text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_source_approve(text, text, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_source_approve(text, text, text)', 'execute'),
                has_function_privilege('authenticated', 'private.grant_source_usable(text)', 'execute')],
  array[true, false, true, false, false], 'the jobs'' wrapper is the service role''s; the writers are members''; the helper nobody''s');
-- fix round 1 (M4): exactly the columns of a sync's state (a table-level grant would list every column here); Phase 5 fix round 4 (review-fix3.md I-1,
-- 20261125004700): with the listings its last successful run did not save; fix round 5 (20261125004800): and when that run started
select is((select array_agg(p.column_name::text order by p.column_name) from information_schema.column_privileges p
           where p.table_schema = 'public' and p.table_name = 'grant_sources' and p.grantee = 'service_role' and p.privilege_type = 'UPDATE'),
  array['last_attempt_at', 'last_error_code', 'last_run_skipped', 'last_run_started_at', 'last_success_at', 'records', 'status', 'status_reason'],
  'the service role updates a sync''s state only, never an approval, the hosts or anything else');

select * from finish();
rollback;
