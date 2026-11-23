begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(39);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 49 (spec §4.6, §5.7, §15.8; task-49-carries.md): watched pages, their checks, the writers and the trim. Fixtures (superuser;
-- rolled back): agency P is the platform's own (PO its owner); agency A has AA (admin) and AS (staff); agency B has BA (admin). Sources:
-- w_allowed (approved, automation allowed, home www.city.example.gov, allowed host grants.county.example.gov), w_manual (approved, manual only)
-- and w_unapproved (automation allowed, not approved). Grants: wp-a (agency A's) and wp-a2 (A's too), wp-b (B's), all on one official page.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, allowed_hosts, automation, check_interval_hours, status, approved_at, approved_by)
values ('w_allowed', 'City grants', 'local', 'CA', 'watched_page', 'https://www.city.example.gov/grants', array['grants.county.example.gov'], 'allowed', 72,
        'available', now(), gen_random_uuid()),
       ('w_manual', 'State office', 'state', 'CA', 'watched_page', 'https://business.example.ca.gov/grants', null, 'manual_only', 168, 'available', now(),
        gen_random_uuid()),
       ('w_unapproved', 'Town grants', 'local', 'CA', 'watched_page', 'https://www.town.example.gov/grants', null, 'allowed', 168, 'available', null, null);
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state)
  select 'staff', v.s, a.id, 'live', 'https://www.city.example.gov', 'A city program', 'https://www.city.example.gov/grants/small-business', 'open', 'x', 'approved'
  from (values ('wp-a', 'agency-a'), ('wp-a2', 'agency-a'), ('wp-b', 'agency-b')) v (s, n) join agencies a on a.name = v.n;
delete from grant_watched_pages; -- only this file's pages (a public one an e2e run added stays out)

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: it looks up a grant the caller may not read
create function pg_temp.opp(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.add(p_source text, p_url text, p_grant text default null) returns bigint language sql as $$
  select public.grant_watched_page_add(jsonb_build_object('source_key', p_source, 'url', p_url, 'opportunity_id', pg_temp.opp(p_grant)))
$$;
create function pg_temp.page_id(p_grant text) returns bigint language sql security definer as $$
  select w.id from public.grant_watched_pages w join public.grant_opportunities o on o.id = w.opportunity_id where o.source_id = p_grant
$$;
create function pg_temp.save(p jsonb) returns bigint language sql as $$ select public.grant_source_check_save(p) $$;
-- fix round 1 (review M4): the checks of a grant's page that p_user reads, signed in as p_user (run as authenticated)
create function pg_temp.checks_read(p_user text, p_grant text) returns int language plpgsql as $$
declare
  v int;
begin
  perform pg_temp.as_user(p_user);
  select count(*)::int into v from public.grant_source_checks c where c.watched_page_id = pg_temp.page_id(p_grant);
  return v;
end $$;
grant execute on function pg_temp.as_user(text), pg_temp.opp(text), pg_temp.add(text, text, text), pg_temp.page_id(text), pg_temp.save(jsonb),
  pg_temp.checks_read(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- the functions and the tables

select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p
           where p.oid in ('public.grant_watched_page_add(jsonb)'::regprocedure, 'public.grant_source_check_save(jsonb)'::regprocedure)),
  'both writers are security definer with an empty search_path');
select is(array[has_function_privilege('authenticated', 'public.grant_watched_page_add(jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_watched_page_add(jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_watched_page_add(jsonb)', 'execute')],
  array[true, false, false], 'grant_watched_page_add: members (the platform owner) only');
select is(array[has_function_privilege('authenticated', 'public.grant_source_check_save(jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_source_check_save(jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_source_check_save(jsonb)', 'execute')],
  array[false, true, false], 'grant_source_check_save: the service role only');
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'grant_source_checks'),
  array['id', 'watched_page_id', 'fetched_at', 'http_status', 'final_url', 'content_hash', 'changed', 'flags', 'error_code', 'created_at', 'updated_at'],
  'a check stores the hash and the flags, and no column for the page''s text');
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'grant_watched_pages'),
  array['id', 'source_key', 'url', 'opportunity_id', 'owner_agency_id', 'interval_hours', 'last_checked_at', 'next_check_at', 'last_hash', 'last_status',
        'robots_status', 'consecutive_failures', 'active', 'created_by', 'created_at', 'updated_at', 'last_dates_hash', 'last_amounts_hash', 'last_status_words',
        'robots_hold_until'], -- Task 50 fix round 1 (T50-c): the host's robots hold
  'fix round 1 (T49-a): a page keeps the last read''s fingerprint (two hashes and the status words), and no column for its text');
select is(array[has_table_privilege('authenticated', 'public.grant_watched_pages', 'insert'), has_table_privilege('service_role', 'public.grant_watched_pages', 'update'),
                has_table_privilege('service_role', 'public.grant_source_checks', 'insert')],
  array[false, false, false], 'nobody writes either table but the two writers');
select lives_ok($$select private.grant_job_enqueue('watch_page', '{"watched_page_id": 1}', null, 'watch_page:test', now())$$, 'grant_jobs takes the watch_page kind');

-- ---------------------------------------------------------------- who may add a page (GR030, GR042)

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.add('w_allowed', 'https://www.city.example.gov/grants/small-business', 'wp-a')$$, 'GR030', null,
  'an agency admin adding a page raises GR030');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select pg_temp.add('w_manual', 'https://business.example.ca.gov/grants/x', 'wp-a')$$, 'GR042', null, 'a manual_only source raises GR042');
select throws_ok($$select pg_temp.add('w_unapproved', 'https://www.town.example.gov/grants/x', 'wp-a')$$, 'GR042', null, 'an unapproved source raises GR042');
select throws_ok($$select pg_temp.add('no_such', 'https://www.city.example.gov/grants/x', 'wp-a')$$, 'GR042', null, 'an unknown source raises GR042');
select throws_ok($$select pg_temp.add('w_allowed', 'https://www.elsewhere.example.gov/grants/x', 'wp-a')$$, 'GR042', null,
  'a page off the source''s site raises GR042: its terms approval does not cover it');
select throws_ok($$select pg_temp.add('w_allowed', 'http://www.city.example.gov/grants/x', 'wp-a')$$, '22023', null, 'a page needs an https address');
select throws_ok($$select public.grant_watched_page_add('{"source_key": "w_allowed", "url": "https://www.city.example.gov/a", "active": false}')$$, '22023', null,
  'a field off the list is refused');
select throws_ok($$select public.grant_watched_page_add('{"source_key": "w_allowed", "url": "https://www.city.example.gov/a", "opportunity_id": -1}')$$, 'P0002', null,
  'a grant that does not exist is refused');

select lives_ok($$select pg_temp.add('w_allowed', 'https://www.city.example.gov/grants/small-business', 'wp-a')$$, 'the platform owner watches agency A''s page');
select lives_ok($$select pg_temp.add('w_allowed', 'https://www.city.example.gov/grants/small-business', 'wp-b')$$,
  'two agencies can each watch one URL: B''s grant on the same page');
select throws_ok($$select pg_temp.add('w_allowed', 'https://www.city.example.gov/grants/small-business', 'wp-a2')$$, '23505', null,
  'one agency watches a page once');
select lives_ok($$select pg_temp.add('w_allowed', 'https://city.example.gov/programs')$$, 'an index page (no grant), on the home host without "www."');
select lives_ok($$select pg_temp.add('w_allowed', 'https://grants.county.example.gov/list')$$, 'a page on one of the source''s allowed hosts');
reset role;

select results_eq($$select o.source_id, w.owner_agency_id = o.owner_agency_id, w.interval_hours, w.robots_status, w.active, w.next_check_at <= now(), w.created_by::text
                    from grant_watched_pages w join grant_opportunities o on o.id = w.opportunity_id order by o.source_id$$,
  $$values ('wp-a'::text, true, 72, 'not_checked'::text, true, true, '11111111-1111-1111-1111-111111111111'::text),
           ('wp-b', true, 72, 'not_checked', true, true, '11111111-1111-1111-1111-111111111111')$$,
  'each page copies its grant''s agency and the source''s interval, and is due at once');
select is((select count(*)::int from audit_log where action = 'grant_watched_page.add' and agency_id = (select id from agencies where name = 'agency-p')), 4,
  'each page added is audited on the platform''s own agency as grant_watched_page.add');

-- ---------------------------------------------------------------- who reads

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select array_agg(coalesce(o.source_id, w.url) order by w.id) from grant_watched_pages w left join grant_opportunities o on o.id = w.opportunity_id),
  array['wp-a', 'https://city.example.gov/programs', 'https://grants.county.example.gov/list'], 'agency A''s admin reads A''s page and the public ones, not B''s');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_watched_pages where opportunity_id = pg_temp.opp('wp-a')), 0, 'agency B''s admin does not read A''s page');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_watched_pages), 0, 'staff do not read watched pages (owners and admins, as grant_sources)');
reset role;

-- ---------------------------------------------------------------- the monitor's checks

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'))), '42501', null, 'members cannot save a check');
reset role;
set local role service_role;
select lives_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'http_status', 200,
  'final_url', 'https://www.city.example.gov/grants/small-business', 'content_hash', repeat('a', 64), 'robots_status', 'allowed',
  'dates_hash', repeat('c', 64), 'amounts_hash', repeat('d', 64), 'status_words', '[]'::jsonb)), 'the first check');
select lives_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'http_status', 200,
  'final_url', 'https://www.city.example.gov/grants/small-business', 'content_hash', repeat('b', 64), 'flags', '["status_word", "amount_changed"]'::jsonb,
  'dates_hash', repeat('e', 64), 'amounts_hash', repeat('f', 64), 'status_words', '["paused", "closed"]'::jsonb)),
  'a check that found a change');
select lives_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'flags', '["dns_failure"]'::jsonb, 'error_code', 'dns_failure')),
  'a check that read nothing');
select throws_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'text', 'Funds exhausted')), '22023', null,
  'a check takes no page text');
select throws_ok($$select pg_temp.save('{"watched_page_id": -1}')$$, 'P0002', null, 'a page that does not exist is refused');
-- fix round 1 (T49-a): a page read gives its hash and its fingerprint together, and a status word is one of the four
select throws_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'content_hash', repeat('a', 64))), '22023', null,
  'a hash without its fingerprint is refused');
select throws_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'dates_hash', repeat('a', 64),
  'amounts_hash', repeat('a', 64), 'status_words', '[]'::jsonb)), '22023', null, 'a fingerprint without a page read is refused');
select throws_ok(format('select pg_temp.save(%L)', jsonb_build_object('watched_page_id', pg_temp.page_id('wp-a'), 'content_hash', repeat('a', 64),
  'dates_hash', repeat('a', 64), 'amounts_hash', repeat('a', 64), 'status_words', '["weather"]'::jsonb)), '23514',
  'new row for relation "grant_watched_pages" violates check constraint "grant_watched_pages_last_status_words_check"', 'the check refuses an unknown status word');
reset role;
select results_eq($$select c.http_status, c.changed, c.flags, c.error_code from grant_source_checks c where c.watched_page_id = pg_temp.page_id('wp-a') order by c.id$$,
  $$values (200, false, '{}'::text[], null::text), (200, true, '{amount_changed,status_word}', null), (null, false, '{dns_failure}', 'dns_failure')$$,
  'each check keeps its status, flags and code; it is changed when its hash differs from the last one read');
select results_eq($$select w.last_hash = repeat('b', 64), w.last_status, w.robots_status, w.consecutive_failures, w.next_check_at > now() + interval '71 hours',
                           w.last_dates_hash = repeat('e', 64), w.last_amounts_hash = repeat('f', 64), w.last_status_words
                    from grant_watched_pages w where w.id = pg_temp.page_id('wp-a')$$,
  $$values (true, null::int, 'allowed'::text, 1, true, true, true, '{closed,paused}'::text[])$$,
  'the page keeps the last read''s hash and fingerprint (status words sorted) and its robots status, counts the failure and is next due one interval later');
set local role authenticated;
select is(array[pg_temp.checks_read('22222222-2222-2222-2222-222222222222', 'wp-a'), pg_temp.checks_read('44444444-4444-4444-4444-444444444444', 'wp-a'),
                pg_temp.checks_read('55555555-5555-5555-5555-555555555555', 'wp-a')],
  array[3, 0, 0], 'fix round 1 (M4): agency A''s admin reads the 3 checks of A''s page; agency B''s admin and agency A''s staff each read 0');
reset role;

-- ---------------------------------------------------------------- the trim (180 days)

delete from grant_jobs where status in ('done', 'failed'); -- only this file's rows count
insert into grant_source_checks (watched_page_id, fetched_at, http_status) values
  (pg_temp.page_id('wp-b'), now() - interval '181 days', 200), (pg_temp.page_id('wp-b'), now() - interval '179 days', 200);
select is(private.grant_jobs_trim(), 1, 'the trim deletes the one check over 180 days old (and no job: none is finished)');
select is((select array_agg(c.fetched_at > now() - interval '180 days') from grant_source_checks c where c.watched_page_id = pg_temp.page_id('wp-b')),
  array[true], 'the check under 180 days old stays');

select * from finish();
rollback;
