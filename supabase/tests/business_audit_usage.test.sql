begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(18);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Audit Task 9 (audit spec §5.7, §7, §12; plan refresh §T9): the Google usage meter, the city and "Not on Google" at the start.
-- Fixtures (superuser; rolled back). Agency 1: client A (Trifecta's own ai-agency account, Chicago) with a company. Agency 2: its owner M2.
-- M owner and T staff assigned to A in agency 1.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select id, 'A', 'ai-agency', 1, 'America/Chicago' from agencies where name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '77777777-7777-7777-7777-777777777777' from clients;

create temp table fx as
select (select id from agencies where name = 'agency-1') as a1, (select id from clients where name = 'A') as a;
grant select on fx to authenticated;
create temp table started (id bigint);
grant all on started to authenticated;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;

-- ---------------------------------------------------------------- the usage meter
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select lives_ok($$select business_audit_usage_add((select a from fx), 'places_details_enterprise')$$, 'staff assigned to the account add usage');
select lives_ok($$select business_audit_usage_add((select a from fx), 'places_details_enterprise')$$, 'a second call of the same SKU');
select lives_ok($$select business_audit_usage_add((select a from fx), 'places_text_search_pro')$$, 'another SKU');
select is_empty($$select 1 from business_audit_usage$$, 'staff do not read usage');
select throws_ok($$select business_audit_usage_add((select a from fx), 'places_photos')$$, '23514', null, 'an unknown SKU is refused');
select throws_ok($$insert into business_audit_usage (agency_id, month, sku) values ((select a1 from fx), date_trunc('month', now())::date, 'places_text_search_pro')$$,
  '42501', null, 'nobody writes usage directly');
reset role;

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select string_agg(sku || '=' || calls, ',' order by sku) from business_audit_usage
           where agency_id = (select a1 from fx) and month = date_trunc('month', now(), 'UTC')::date),
  'places_details_enterprise=2,places_text_search_pro=1', 'usage counts by agency, month (UTC) and SKU; the owner reads it');
reset role;

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select throws_ok($$select business_audit_usage_add((select a from fx), 'places_details_enterprise')$$, '42501', null, 'another agency adds no usage');
select is_empty($$select 1 from business_audit_usage$$, 'another agency reads no usage');
reset role;

select is((select array_agg(has_function_privilege(r, 'public.business_audit_usage_add(bigint, text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated']) r), array[false, true], 'members add usage; anon never');

-- ---------------------------------------------------------------- the start: city and "Not on Google"
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select throws_ok($$select business_audit_start((select a from fx), 'https://both.example/', null, 'B', null, null, 'ChIJ_x', 'Austin, TX', true)$$, '22023', null,
  'a listing and Not on Google together are refused');
insert into started select business_audit_start((select a from fx), 'https://lumen.example/', null, 'Lumen', null, 'med-spa', null, '  Austin, TX ', true);
reset role;

select is((select city from business_audits where id = (select id from started)), 'Austin, TX', 'the city is kept as typed, trimmed');
select is((select string_agg(check_key || ':' || status || ':' || coalesce(reason_code, '-'), ',' order by check_key) from business_audit_checks
           where audit_id = (select id from started) and check_key in ('profile', 'reviews', 'competitors')),
  'competitors:skipped:NO_PLACE,profile:done:-,reviews:skipped:NO_PLACE', 'Not on Google: the profile check is done, reviews and competitors skipped');
select is((select f.kind || ':' || f.severity || ':' || f.sentence from business_audit_findings f where f.audit_id = (select id from started) and f.key = 'profile_not_found'),
  'lack:2:We did not find your business on Google Maps when we searched on ' || to_char((now() at time zone 'America/Chicago')::date, 'Mon FMDD, YYYY') || '.',
  'Not on Google is a stored lack with a fixed sentence and the date in the account''s zone');
select is((select e.kind || ':' || e.recorded_by from business_audit_findings f join business_audit_evidence e on e.id = any (f.evidence_ids)
           where f.audit_id = (select id from started) and f.key = 'profile_not_found'),
  'person:77777777-7777-7777-7777-777777777777', 'its evidence is the person who searched');

-- fix round 1, M5: a place ID is only what Google writes (letters, digits, - and _), at the start and in the table
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select throws_ok($$select business_audit_start((select a from fx), 'https://bad.example/', null, 'B', null, null, 'ChIJ/../x', null, false)$$, '23514', null,
  'a place ID with other characters is refused');
reset role;
select throws_ok($$update business_audits set place_id = 'a b' where id = (select id from started)$$, '23514', null, 'and the table refuses one too');

select is((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'business_audit_start'), 1::bigint,
  'business_audit_start has one signature (the old one is dropped)');

select * from finish();
rollback;
