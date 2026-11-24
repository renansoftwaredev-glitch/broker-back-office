begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(35);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 50 (spec §5.7, §12.5, §15.8; task-50-carries.md carries 2, 3, 5, 6, 8, 10 and 11): 20261124000158.
--  * private.grant_watch_due() and the cron grants-watch-hourly: due pages of approved sources with automation allowed, at most one page per host
--    ("www." aside), none while a check of the host waits or runs, and none for 24 hours after its robots file did not answer.
--  * public.grant_watch_pages(): the Sources page's reader; the platform owner reads every page, an owner or admin his agency's and the public ones.
--  * public.grant_source_check_save: a check's flags flag its program (down only) and tell its last verifier and the agency's owners and admins,
--    once per change (one unread notice per program, Task 44 I-1).
--  * public.grant_coverage_sources: a source whose last page check read its page within 14 days is Watched; one whose last check failed or
--    redirected is Failing; robots that forbid it leave it Manual.
-- Fixtures (superuser; rolled back): agency P is the platform's own (PO its owner); agency A has AO (owner), AA (admin), AS (staff, assigned to
-- its funding client FA, the programs' last verifier); agency B has BA (admin) and FB. Sources: w_ok (approved, allowed), w_manual (approved,
-- manual only), w_unapproved (allowed, not approved). Programs: wa (A's, Open) and wb (B's).
-- Fix round 1 (rulings T50-c, M-1, M-2, M-3, M-4): the robots hold is the page's robots_hold_until (as given, at most 30 days); a closed program's
-- notice says its check is due (wc); a retired program is neither flagged nor told of (wr); blocked_terms leaves a source Manual; the status
-- words of an open status flag add up.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'), ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies where name <> 'agency-p';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
-- only this file's sources and pages (a source or page an e2e run left stays out)
update grant_sources set approved_at = null, approved_by = null where jurisdiction = 'WY';
delete from grant_watched_pages;
delete from grant_jobs where kind = 'watch_page';
insert into grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status, approved_at, approved_by)
values ('w_ok', 'City grants', 'local', 'NV', 'watched_page', 'https://www.city.example.gov/grants', 'allowed', 'available', now(), gen_random_uuid()),
       ('w_manual', 'State office', 'state', 'NV', 'watched_page', 'https://business.example.gov/grants', 'manual_only', 'available', now(), gen_random_uuid()),
       ('w_unapproved', 'Town grants', 'local', 'NV', 'watched_page', 'https://www.town.example.gov/grants', 'allowed', 'available', null, null);
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state,
                                 recheck_due, close_date)
  select 'staff', v.s, a.id, 'live', 'https://www.city.example.gov', v.t, 'https://www.city.example.gov/grants/' || v.s, 'open', 'x', 'approved',
         now() + interval '20 days', date '2027-03-31'
  from (values ('wa', 'agency-a', 'Main Street Grant'), ('wb', 'agency-b', 'Harbor Grant'), ('wc', 'agency-a', 'Closed Grant'), ('wr', 'agency-a', 'Retired Grant'))
       v (s, n, t) join agencies a on a.name = v.n;
update grant_opportunities set source_status = 'closed' where source_id = 'wc';
insert into grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, verified_by, verified_at)
  select o.owner_agency_id, o.id, 'open', '[]', '55555555-5555-5555-5555-555555555555', now() - interval '3 days' from grant_opportunities o where o.source_id in ('wa', 'wc', 'wr');
insert into grant_program_details (opportunity_id, retired_at, retired_reason) select id, now() - interval '1 day', 'The program ended.' from grant_opportunities where source_id = 'wr';
delete from notifications; -- the staff grants' own "waiting for review" notices

-- pages: [url, source, grant, due, active]
insert into grant_watched_pages (source_key, url, opportunity_id, owner_agency_id, next_check_at, active)
  select v.k, v.u, o.id, o.owner_agency_id, now() + v.due, v.act
  from (values
    ('w_ok', 'https://www.city.example.gov/grants/wa', 'wa', interval '-2 hours', true),         -- due longest on city.example.gov: queued
    ('w_ok', 'https://city.example.gov/grants/list', null, interval '-1 hour', true),           -- the same host ("www." aside): waits for the next run
    ('w_ok', 'https://grants.county.example.gov/list', null, interval '-1 hour', true),         -- another host: queued
    ('w_manual', 'https://business.example.gov/grants/x', null, interval '-1 hour', true),      -- terms allow no automation
    ('w_unapproved', 'https://www.town.example.gov/grants/x', null, interval '-1 hour', true),  -- terms not approved
    ('w_ok', 'https://www.off.example.gov/x', null, interval '-1 hour', false),                -- no longer watched
    ('w_ok', 'https://www.later.example.gov/x', null, interval '1 hour', true),                -- not due
    ('w_ok', 'https://www.busy.example.gov/a', null, interval '-1 hour', true),                -- its host is held (T50-c: robots_hold_until)
    ('w_ok', 'https://www.busy.example.gov/b', null, interval '5 days', true),
    ('w_ok', 'https://www.heldover.example.gov/a', null, interval '-1 hour', true),            -- its host's hold is over: queued
    ('w_ok', 'https://www.heldover.example.gov/b', null, interval '5 days', true),
    ('w_ok', 'https://www.city.example.gov/grants/wc', 'wc', interval '5 days', true),
    ('w_ok', 'https://www.city.example.gov/grants/wr', 'wr', interval '5 days', true),
    ('w_ok', 'https://www.queued.example.gov/a', null, interval '-1 hour', true),              -- a check of its host waits in the queue
    ('w_ok', 'https://www.queued.example.gov/b', null, interval '5 days', true),
    ('w_ok', 'https://www.city.example.gov/grants/wb', 'wb', interval '5 days', true)
  ) v (k, u, g, due, act) left join grant_opportunities o on o.source_id = v.g;
update grant_watched_pages set robots_hold_until = now() + interval '40 hours' where url = 'https://www.busy.example.gov/b'; -- a 429's Retry-After
update grant_watched_pages set robots_hold_until = now() - interval '1 minute' where url = 'https://www.heldover.example.gov/b';
select private.grant_job_enqueue('watch_page', jsonb_build_object('watched_page_id', id), null, 'watch_page:' || id, now() + interval '1 hour')
  from grant_watched_pages where url = 'https://www.queued.example.gov/b';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.page(p_url text) returns bigint language sql security definer as $$ select id from public.grant_watched_pages where url = p_url $$;
create function pg_temp.opp(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.read_urls() returns text[] language sql as $$ select coalesce(array_agg(w.url order by w.url), '{}') from public.grant_watch_pages() w $$;
create function pg_temp.save(p_url text, p jsonb) returns bigint language sql security definer as $$
  select public.grant_source_check_save(jsonb_build_object('watched_page_id', pg_temp.page(p_url)) || p) $$;
-- a page read: a hash and its fingerprint (the hashes do not matter here), with these status words and flags
create function pg_temp.read(p_url text, p_words text[], p_flags text[]) returns bigint language sql security definer as $$
  select pg_temp.save(p_url, jsonb_build_object('http_status', 200, 'final_url', p_url, 'content_hash', md5(random()::text) || md5(random()::text),
    'dates_hash', repeat('a', 64), 'amounts_hash', repeat('b', 64), 'status_words', to_jsonb(p_words), 'flags', to_jsonb(p_flags), 'robots_status', 'allowed')) $$;
create function pg_temp.told(p_user text) returns text[] language sql security definer as $$
  select coalesce(array_agg(n.text order by n.id), '{}') from public.notifications n where n.user_id = p_user::uuid and n.engine_key like 'grant_watch:%' and n.read_at is null $$;
grant execute on function pg_temp.as_user(text), pg_temp.read_urls() to authenticated, anon;

-- ---------------------------------------------------------------- the schedule (carries 3 and 8)

select is((select schedule || ' ' || command from cron.job where jobname = 'grants-watch-hourly'), '20 * * * * select private.grant_watch_due()',
  'grants-watch-hourly runs at 20 past every hour');
select ok((select p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
           from pg_proc p where p.oid = 'private.grant_watch_due()'::regprocedure), 'grant_watch_due: security definer, empty search path, no API role');
select is(private.grant_watch_due(), 3, 'one run queues three pages');
select is((select array_agg(w.url order by w.url) from grant_jobs j join grant_watched_pages w on w.id::text = j.payload ->> 'watched_page_id'
           where j.kind = 'watch_page' and j.status = 'queued' and j.dedupe_key = 'watch_page:' || w.id and j.run_after <= now()),
  array['https://grants.county.example.gov/list', 'https://www.city.example.gov/grants/wa', 'https://www.heldover.example.gov/a'],
  'due pages of approved sources with automation allowed, one per host (the one due longest): never a manual_only or unapproved source''s, an inactive or not yet due page, a host whose check waits, or a host held by a page''s robots_hold_until (a hold that is over holds nothing)');
select is(private.grant_watch_due(), 0, 'the next run queues nothing while those checks wait: one page of a host at a time');
update grant_jobs set status = 'done' where kind = 'watch_page' and payload ->> 'watched_page_id' = pg_temp.page('https://www.city.example.gov/grants/wa')::text;
update grant_watched_pages set next_check_at = now() + interval '7 days' where url = 'https://www.city.example.gov/grants/wa';
select is(private.grant_watch_due(), 1, 'once its check is done, the host''s other due page is queued');
select ok(exists (select 1 from grant_jobs where kind = 'watch_page' and status = 'queued'
                  and payload ->> 'watched_page_id' = pg_temp.page('https://city.example.gov/grants/list')::text), 'the same host without "www."');
delete from grant_jobs where kind = 'watch_page';

-- ---------------------------------------------------------------- the Sources page's reader (carry 10)

select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.grant_watch_pages()'::regprocedure),
  'grant_watch_pages: security definer, empty search path');
select is(array[has_function_privilege('authenticated', 'public.grant_watch_pages()', 'execute'), has_function_privilege('anon', 'public.grant_watch_pages()', 'execute'),
                has_function_privilege('service_role', 'public.grant_watch_pages()', 'execute')],
  array[true, false, false], 'members call it; anon and the service role do not');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(cardinality(pg_temp.read_urls()), 16, 'the platform owner reads every page, other agencies'' private ones too');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select ok('https://www.city.example.gov/grants/wa' = any (pg_temp.read_urls()) and not 'https://www.city.example.gov/grants/wb' = any (pg_temp.read_urls())
          and cardinality(pg_temp.read_urls()) = 15, 'agency A''s admin reads A''s page and the public ones, not B''s');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select ok('https://www.city.example.gov/grants/wb' = any (pg_temp.read_urls()) and not 'https://www.city.example.gov/grants/wa' = any (pg_temp.read_urls()),
  'agency B''s admin reads B''s page, not A''s');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.read_urls(), '{}'::text[], 'staff read none (owners and admins, as the table)');
reset role;
set local role anon;
select throws_ok($$select * from public.grant_watch_pages()$$, '42501', null, 'anon cannot call it');
reset role;
select pg_temp.save('https://www.busy.example.gov/a', '{"robots_status": "disallowed", "flags": ["robots_disallow"], "error_code": "robots_disallow"}');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select array[w.robots_status, w.check_flags::text, w.check_error_code, (w.check_http_status is null)::text, w.check_read::text]
           from public.grant_watch_pages() w where w.url = 'https://www.busy.example.gov/a'),
  array['disallowed', '{robots_disallow}', 'robots_disallow', 'true', 'false'], 'each page comes with its last check');
reset role;

-- ---------------------------------------------------------------- a change flags the program, down only, and tells people once (carries 2, 5)

select pg_temp.read('https://www.city.example.gov/grants/wa', '{}', '{}');
select is((select count(*)::int from grant_program_details where opportunity_id = pg_temp.opp('wa')), 0, 'a read with no flag flags nothing');
select is(pg_temp.told('33333333-3333-3333-3333-333333333333'), '{}'::text[], 'and tells nobody');
select pg_temp.read('https://www.city.example.gov/grants/wa', '{"funds exhausted"}', '{status_word}');
select results_eq($$select d.flags, d.page_status_words, d.flagged_at is not null, o.recheck_due <= now(), o.source_status, o.close_date, o.review_state
                    from grant_program_details d join grant_opportunities o on o.id = d.opportunity_id where o.source_id = 'wa'$$,
  $$values ('{status_word}'::text[], '{funds exhausted}'::text[], true, true, 'open'::text, date '2027-03-31', 'approved'::text)$$,
  'a new status word flags the program (its re-check now: Unverified) and keeps the words; its status, dates and review stay as they were');
select is(pg_temp.told(u), array['The official page of Main Street Grant now says "funds exhausted". The Grant Finder shows it as Unverified. Check the official page again; an owner or admin then approves it on Review.'],
  'told once: ' || u)
  from unnest(array['33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', '55555555-5555-5555-5555-555555555555']) u;
select is((select array_agg(distinct n.link) from notifications n where n.engine_key like 'grant_watch:%'),
  array['/clients/' || (select id from clients where name = 'FA') || '/grants/programs/grant/' || pg_temp.opp('wa')], 'each opens the program''s verification screen');
select pg_temp.save('https://www.city.example.gov/grants/wa', '{"http_status": 404, "final_url": "https://www.city.example.gov/grants/wa", "flags": ["not_found"], "error_code": "http_404"}');
select is(pg_temp.told('22222222-2222-2222-2222-222222222222'), array['The official page of Main Street Grant could not be read. The Grant Finder shows it as Unverified. Check the official page again; an owner or admin then approves it on Review.'],
  'a new flag tells again, and replaces the unread notice: one per program (Task 44 I-1)');
select pg_temp.save('https://www.city.example.gov/grants/wa', '{"http_status": 404, "final_url": "https://www.city.example.gov/grants/wa", "flags": ["not_found"], "error_code": "http_404"}');
select is((select count(*)::int from notifications where engine_key like 'grant_watch:%'), 3, 'the page still gone, its program already flagged so: nobody is told again');
update notifications set read_at = now() where user_id = '33333333-3333-3333-3333-333333333333' and engine_key like 'grant_watch:%';
select pg_temp.read('https://www.city.example.gov/grants/wa', '{"funds exhausted", paused}', '{status_word}');
select is((select count(*)::int from notifications where user_id = '33333333-3333-3333-3333-333333333333' and engine_key like 'grant_watch:%'), 2,
  'a status word is always news; the notice someone read stays');
select is((select page_status_words from grant_program_details where opportunity_id = pg_temp.opp('wa')), '{funds exhausted,paused}'::text[],
  'M-4: while its status flag is open, the words the page newly says add to the words it said');
select pg_temp.read('https://grants.county.example.gov/list', '{closed}', '{status_word}');
select is((select array_agg(opportunity_id) from grant_program_details where flagged_at = now()), array[pg_temp.opp('wa')], 'an index page (no program) flags nothing');
select is((select count(*)::int from notifications where engine_key like 'grant_watch:%'), 4, 'and tells nobody');

-- M-1: a closed program reads Closed, not Unverified, so its notice says its check is due
select pg_temp.read('https://www.city.example.gov/grants/wc', '{"now open"}', '{status_word}');
select is(pg_temp.told('22222222-2222-2222-2222-222222222222'), array[
  'The official page of Main Street Grant now says "paused". The Grant Finder shows it as Unverified. Check the official page again; an owner or admin then approves it on Review.',
  'The official page of Closed Grant now says "now open". Its check is due now. Check the official page again; an owner or admin then approves it on Review.'],
  'an Open program''s notice says the Finder shows it Unverified; a Closed one''s says its check is due now');
-- M-2: a retired program is neither flagged nor told of; its check is recorded
select pg_temp.read('https://www.city.example.gov/grants/wr', '{closed}', '{status_word}');
select results_eq($$select d.flagged_at is null, d.flags, (select count(*)::int from grant_source_checks c where c.watched_page_id = pg_temp.page('https://www.city.example.gov/grants/wr')),
                           (select count(*)::int from notifications n where n.engine_key like 'grant_watch:' || d.opportunity_id || ':%')
                    from grant_program_details d where d.opportunity_id = pg_temp.opp('wr')$$,
  $$values (true, '{}'::text[], 1, 0)$$, 'a retired program gets no flag and no notice; the check is still recorded');

-- T50-c: the hold is kept as given up to 30 days, and a check without one leaves it as it was
select pg_temp.save('https://www.later.example.gov/x', jsonb_build_object('error_code', 'robots_unreachable', 'robots_status', 'unreachable',
  'robots_hold_until', now() + interval '60 days'));
select is((select robots_hold_until from grant_watched_pages where url = 'https://www.later.example.gov/x'), now() + interval '30 days',
  'a hold asked for 60 days is kept 30 days');
select pg_temp.save('https://www.later.example.gov/x', jsonb_build_object('error_code', 'robots_unreachable', 'robots_status', 'unreachable',
  'robots_hold_until', now() + interval '36 hours'));
select is((select robots_hold_until from grant_watched_pages where url = 'https://www.later.example.gov/x'), now() + interval '36 hours', 'a shorter one as given');
select pg_temp.save('https://www.later.example.gov/x', '{"http_status": 503, "error_code": "http_503", "robots_status": "allowed"}');
select is((select robots_hold_until from grant_watched_pages where url = 'https://www.later.example.gov/x'), now() + interval '36 hours',
  'a check without a hold leaves the page''s hold as it was');
select throws_ok($$select pg_temp.save('https://www.later.example.gov/x', '{"robots_hold_until": "soon"}')$$, '22007', null, 'a hold that is not a time is refused');

-- ---------------------------------------------------------------- coverage: Watched (carry 6, spec §12.5)

insert into grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status, approved_at, approved_by)
  select 'wy_' || v, 'Wyoming ' || v, 'local', 'WY', 'watched_page', 'https://www.' || v || '.example.gov/', 'allowed', 'available', now(), gen_random_uuid()
  from unnest(array['watched', 'old', 'failed', 'redirected', 'disallowed', 'terms', 'none']) v;
insert into grant_watched_pages (source_key, url, next_check_at) select 'wy_' || v, 'https://www.' || v || '.example.gov/p', now() + interval '1 day'
  from unnest(array['watched', 'old', 'failed', 'redirected', 'disallowed', 'terms']) v;
insert into grant_source_checks (watched_page_id, fetched_at, http_status, content_hash, flags, error_code)
  select pg_temp.page('https://www.' || v.s || '.example.gov/p'), now() - v.ago, v.st, v.h, v.f, v.e
  from (values ('watched', interval '20 days', 500, null, '{}'::text[], 'http_500'), ('watched', interval '2 days', 200, repeat('c', 64), '{status_word}', null),
               ('old', interval '20 days', 200, repeat('c', 64), '{}', null), ('failed', interval '2 days', 200, repeat('c', 64), '{}', null),
               ('failed', interval '1 day', 503, null, '{}', 'http_503'), ('redirected', interval '1 day', 200, repeat('c', 64), '{redirect}', null),
               ('disallowed', interval '1 day', null, null, '{robots_disallow}', 'robots_disallow'), ('terms', interval '1 day', null, null, '{}', 'blocked_terms')
       ) v (s, ago, st, h, f, e);
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select array[c.known, c.manual, c.failing] from public.grant_coverage_sources('WY') c), array[7, 4, 2],
  'Watched (Known - Manual - Failing) is the source read within 14 days; one read 20 days ago, one robots forbid, one whose terms forbid it (blocked_terms, M-3) and one with no page are Manual; one whose last check failed and one that redirected are Failing');
reset role;

select * from finish();
rollback;
