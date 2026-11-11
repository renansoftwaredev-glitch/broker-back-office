begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(69);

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

-- State rules, registrations and the incident register (Funding Task 17). State rules are the agency's copy of the research (CD §3.1):
-- every member reads them, owners and admins write them. Registrations are a client's own records: whoever reaches the client reads them,
-- owners and admins write them; nothing anywhere is refused for a missing registration (FR36). Security incidents are for owners only,
-- every verb, hold no sensitive number, and every write is audited by a definer trigger; the audit rows are for owners only too.
-- Fixtures (superuser; rolled back at the end). Agency 1 has client A (funding) and client P (no pack); agency 2 has client C. P holds a
-- registration written as the superuser, as one made before FR7 was enforced could be.
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1 (assigned to A)   M2 = owner of agency 2   S2 = staff of agency 2
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'),
    ('agency-2', '77777777-7777-7777-7777-777777777777', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, 'funding', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into clients (agency_id, name, created_at) select id, 'P', now() - interval '1 day' from agencies where name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into registrations (client_id, state, kind, status) select id, 'TX', 'sales_based_broker', 'pending' from clients where name = 'P';

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'P') as p;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- state rules
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select lives_ok(
  $$insert into state_rules (agency_id, state, law, products, max_amount_cents, max_inclusive, broker_registration, source_url, last_verified_on)
    select agency1, 'MO', 'RSMo 427.300', '{commercial_loan,open_end,factoring}', 50000000, true, true,
           'https://revisor.mo.gov/main/OneSection.aspx?section=427.300', '2026-10-08' from fx$$,
  'an owner adds a state rule');
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, max_amount_cents, max_inclusive, broker_registration, source_url, last_verified_on)
    select agency1, 'MO', 'RSMo 427.300 (edited)', '{commercial_loan}', null, null, true, 'https://revisor.mo.gov/x', '2026-10-08' from fx$$,
  '23505', null, 'one rule per agency and state, whatever its law text says');
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, max_amount_cents, max_inclusive, broker_registration, source_url, last_verified_on)
    select agency1, 'TX', 'ch. 398', '{sales_based}', 100000000, null, true, 'https://capitol.texas.gov/x', '2026-10-08' from fx$$,
  '23514', null, 'a cap says whether it is inclusive');
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, broker_registration, source_url, last_verified_on)
    select agency1, 'LA', 'R.S. 9:3137.10', '{payday}', false, 'https://www.legis.la.gov/x', '2026-10-08' from fx$$,
  '23514', null, 'products come from the five kinds of financing');
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, broker_registration, last_verified_on)
    select agency1, 'LA', 'R.S. 9:3137.10', '{sales_based}', false, '2026-10-08' from fx$$,
  '23502', null, 'every rule has its source');
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, broker_registration, source_url, last_verified_on)
    select agency1, 'la', 'R.S. 9:3137.10', '{sales_based}', false, 'https://www.legis.la.gov/x', '2026-10-08' from fx$$,
  '23514', null, 'a state is two capital letters');

do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select isnt_empty($$update state_rules set notes = 'Checked by counsel' returning id$$, 'an admin changes a state rule');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select count(*) from state_rules), 1::bigint, 'staff read their agency''s state rules');
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, broker_registration, source_url, last_verified_on)
    select agency1, 'LA', 'R.S. 9:3137.10', '{sales_based}', false, 'https://www.legis.la.gov/x', '2026-10-08' from fx$$,
  '42501', null, 'staff cannot write state rules');
select is_empty($$update state_rules set notes = 'x' returning id$$, 'staff cannot change a state rule');
select is_empty($$delete from state_rules returning id$$, 'staff cannot delete a state rule');

do $$ begin perform pg_temp.as('77777777-7777-7777-7777-777777777777', 'aal2'); end $$;
select is((select count(*) from state_rules), 0::bigint, 'staff of another agency read no state rule');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select throws_ok(
  $$insert into state_rules (agency_id, state, law, products, broker_registration, source_url, last_verified_on)
    select agency1, 'LA', 'R.S. 9:3137.10', '{sales_based}', false, 'https://www.legis.la.gov/x', '2026-10-08' from fx$$,
  '42501', null, 'an owner of another agency cannot write this agency''s state rules');
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1'); end $$;
select is((select count(*) from state_rules), 0::bigint, 'without MFA no state rule is read');

-- ---------------------------------------------------------------- registrations (records only, FR36)
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;

select lives_ok(
  $$insert into registrations (client_id, state, kind, number, status, renews_on, bond_cents, bond_expires_on)
    select a, 'MO', 'commercial_broker', 'MO-123', 'active', '2027-01-31', 1000000, '2027-06-30' from fx$$,
  'an admin records a Missouri broker registration with its bond');
select throws_ok(
  $$insert into registrations (client_id, state, kind, status) select a, 'MO', 'commercial_broker', 'pending' from fx$$,
  '23505', null, 'one registration per client, state and kind');
select throws_ok(
  $$insert into registrations (client_id, state, kind, status) select a, 'TX', 'mca_broker', 'active' from fx$$,
  '23514', null, 'a registration is one of the four kinds');
select throws_ok(
  $$insert into registrations (client_id, state, kind, status) select a, 'TX', 'sales_based_broker', 'expired' from fx$$,
  '23514', null, 'a registration is active, pending or lapsed');
select throws_ok(
  $$insert into registrations (client_id, state, kind, status, bond_cents) select a, 'TX', 'sales_based_broker', 'active', -1 from fx$$,
  '23514', null, 'a bond is not negative');
select throws_ok(
  $$insert into registrations (client_id, state, kind, status, number) select a, 'TX', 'sales_based_broker', 'active', 'SSN 123-45-6789' from fx$$,
  'CR020', null, 'a registration number holds no SSN');
-- FR7: registrations are for funding and credit-repair clients only
select throws_ok(
  $$insert into registrations (client_id, state, kind, status) select p, 'MO', 'commercial_broker', 'active' from fx$$,
  '42501', null, 'an admin cannot record a registration for a client on another pack');
select throws_ok(
  $$update registrations set status = 'active' where client_id = (select p from fx)$$,
  '42501', null, 'an admin cannot change a registration of a client on another pack');
select lives_ok(
  $$update registrations set renews_on = '2027-01-31' where client_id = (select a from fx)$$,
  'an admin still changes a funding client''s registration');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select count(*) from registrations), 1::bigint, 'staff assigned to the client read its registrations (A only: P is not theirs)');
select throws_ok(
  $$insert into registrations (client_id, state, kind, status) select a, 'TX', 'sales_based_broker', 'pending' from fx$$,
  '42501', null, 'staff cannot record a registration');
select is_empty($$update registrations set status = 'lapsed' returning id$$, 'staff cannot change a registration');
select is_empty($$delete from registrations returning id$$, 'staff cannot delete a registration');

do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select is((select count(*) from registrations), 0::bigint, 'another agency reads no registration of this client');

-- ---------------------------------------------------------------- security incidents (owners only)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;

select lives_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, consumers_by_state, texas_registrant)
    select agency1, '2026-10-09', 'A laptop with bank statements was stolen.', '{"TX": 300, "FL": 2}', true from fx$$,
  'an owner records an incident');
select is((select count(*) from security_incidents), 1::bigint, 'an owner reads the incident');
-- the definer trigger wrote the audit row for a member (who cannot call private.audit): ids, dates and counts, never the summary
select is(
  (select array[action, actor_user_id::text, (after ? 'summary')::text, after -> 'consumers_by_state' ->> 'TX']
   from audit_log where object_type = 'security_incident'),
  array['security_incident.created', '11111111-1111-1111-1111-111111111111', 'false', '300'],
  'recording an incident writes an audit row in the owner''s name without the summary');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary) select agency1, '2026-10-09', 'Leaked SSN 123-45-6789' from fx$$,
  'CR020', null, 'an incident summary holds no SSN');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary) select agency1, '2026-10-09', 'Card 4111 1111 1111 1111 was seen' from fx$$,
  'CR020', null, 'an incident summary holds no card number');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary) select agency1, '2026-10-09', repeat('x', 2001) from fx$$,
  '23514', null, 'an incident summary is at most 2000 characters');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, consumers_by_state) select agency1, '2026-10-09', 'x', '{"Texas": 3}' from fx$$,
  '23514', null, 'consumer counts are keyed by state code');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, consumers_by_state) select agency1, '2026-10-09', 'x', '{"TX": -3}' from fx$$,
  '23514', null, 'a consumer count is not negative');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, consumers_by_state) select agency1, '2026-10-09', 'x', '{"TX": 1.5}' from fx$$,
  '23514', null, 'a consumer count is a whole number');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": "soon"}' from fx$$,
  '23514', null, 'a notice holds the date it was sent');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": "2026-99-99"}' from fx$$,
  '23514', null, 'a notice date is a real date');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": "2025-02-29"}' from fx$$,
  '23514', null, 'February 29 of a common year is not a date');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"123-45-6789": "2026-10-20"}' from fx$$,
  '23514', null, 'a notice key is one of the recipients, never free text such as an SSN');

-- the incident's id, for the members who cannot read it
reset role;
create temp table inc as select id from security_incidents;
grant select on inc to authenticated;

do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is((select count(*) from security_incidents), 0::bigint, 'admins read no incident; owners only');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary) select agency1, '2026-10-09', 'x' from fx$$,
  '42501', null, 'admins cannot record an incident');
select is_empty($$update security_incidents set summary = 'x' returning id$$, 'admins cannot change an incident');
select is_empty($$delete from security_incidents returning id$$, 'admins cannot delete an incident');
select is(public.save_incident_notices((select id from inc), '{"FTC": "2026-10-20"}', '{}'), null::bigint, 'save_incident_notices changes nothing for an admin');
select is(
  (select array[count(*) filter (where object_type = 'security_incident'), least(count(*), 1)] from audit_log),
  array[0, 1]::bigint[], 'admins read the audit log but not its incident rows');

do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select count(*) from security_incidents), 0::bigint, 'staff read no incident');
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select is((select count(*) from security_incidents), 0::bigint, 'an owner of another agency reads no incident of this agency');

do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select isnt_empty($$update security_incidents set notices = '{"Florida": "2026-10-20"}' returning id$$, 'an owner records a notice as sent');
-- save_incident_notices merges in SQL (the FR38 pattern): two saves of different keys keep both; a cleared key goes
select is(public.save_incident_notices((select id from inc), '{"Texas OCCC": "2026-10-21"}', '{}'), (select id from inc),
  'save_incident_notices returns the incident it saved');
select lives_ok($$select public.save_incident_notices((select id from inc), '{"Florida Department of Legal Affairs": "2026-10-22"}', null)$$,
  'a second save names another recipient');
select is((select notices from security_incidents),
  '{"Florida": "2026-10-20", "Texas OCCC": "2026-10-21", "Florida Department of Legal Affairs": "2026-10-22"}'::jsonb,
  'two saves with different keys both keep their keys');
select lives_ok($$select public.save_incident_notices((select id from inc), '{}', '{Florida}')$$, 'a save clears one recipient');
select is((select notices from security_incidents),
  '{"Texas OCCC": "2026-10-21", "Florida Department of Legal Affairs": "2026-10-22"}'::jsonb, 'the cleared recipient is gone and the others stay');
select throws_ok($$select public.save_incident_notices((select id from inc), '{"Someone": "2026-10-22"}', '{}')$$,
  '23514', null, 'save_incident_notices takes only the recipients');
select is(
  (select count(*) from audit_log where object_type = 'security_incident' and action = 'security_incident.updated'
                                    and actor_user_id = '11111111-1111-1111-1111-111111111111'),
  4::bigint, 'each save is audited in the owner''s name');
select ok((select count(*) from audit_log where object_type is distinct from 'security_incident') > 0, 'an owner still reads the audit log''s other rows');
select isnt_empty($$delete from security_incidents returning id$$, 'an owner deletes an incident');
select is(
  (select array_agg(action order by id) from audit_log where object_type = 'security_incident'),
  array['security_incident.created', 'security_incident.updated', 'security_incident.updated', 'security_incident.updated',
        'security_incident.updated', 'security_incident.deleted'],
  'every incident write is audited');

-- a notice value is a real day written YYYY-MM-DD, never month or day 00 (which Postgres would normalize) or an array (which lax jsonpath
-- would unwrap)
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": "2026-00-10"}' from fx$$,
  '23514', null, 'month 00 is not a date');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": "2026-01-00"}' from fx$$,
  '23514', null, 'day 00 is not a date');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": ["2026-10-20"]}' from fx$$,
  '23514', null, 'a date inside an array is not a notice value');
select throws_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{"FTC": []}' from fx$$,
  '23514', null, 'an empty array is not a notice value');
select lives_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices)
    select agency1, '2026-10-09', 'x', '{"FTC": "2026-10-20", "New York DFS": "2024-02-29", "Texas OCCC": "2026-12-31"}' from fx$$,
  'real dates are accepted, February 29 of a leap year among them');
select lives_ok(
  $$insert into security_incidents (agency_id, discovered_on, summary, notices) select agency1, '2026-10-09', 'x', '{}' from fx$$,
  'no notice sent yet is accepted');

-- ---------------------------------------------------------------- catalog and cascade
reset role;
select is(
  (select array[p.prosecdef, p.proconfig @> array['search_path=""'], has_function_privilege('authenticated', p.oid, 'execute'),
                has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute')]
   from pg_proc p where p.oid = 'private.audit_security_incident()'::regprocedure),
  array[true, true, false, false, false], 'the incident audit trigger is security definer, with an empty search_path, executable by no API role');
select is(
  (select array[p.prosecdef, p.proconfig @> array['search_path=""'], has_function_privilege('authenticated', p.oid, 'execute'),
                has_function_privilege('anon', p.oid, 'execute')]
   from pg_proc p where p.oid = 'public.save_incident_notices(bigint, jsonb, text[])'::regprocedure),
  array[false, true, true, false], 'save_incident_notices is security invoker (RLS keeps it for owners), for members only, with an empty search_path');
insert into security_incidents (agency_id, discovered_on, summary) select agency2, '2026-10-09', 'x' from fx;
select lives_ok($$delete from agencies where name = 'agency-2'$$, 'an agency delete takes its incidents with it');

select * from finish();
rollback;
