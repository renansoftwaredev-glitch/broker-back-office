begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(40);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 48a (gate-3d-review.md I-1, M-1 to M-5 and the noted item; ruling G3D-d): 20261115005020.
--  * I-1: public.grant_watched_page_set (the platform owner's, GR030; active and interval_hours 24 to 720; audited), and grant_program_retire
--    stops the retired program's pages.
--  * M-2: grant_watched_page_add refuses a public grant (22023); a list of programs whose content changed tells the platform agency's owners once
--    per change.
--  * M-4: a failed watch_page job tells only the platform agency's owners, in its own words.
--  * M-1: grant_brief_save compares the services the build read (p.services) with what the grant may cover now.
--  * M-5: a source whose terms turned manual only is Manual in the coverage report at once.
--  * Noted: a check whose robots_hold_until is null leaves the page's hold as it was.
-- Fixtures (superuser; rolled back): agency P is the platform's own (PO its owner, PA its admin, client FP); agency A has AO (owner), AA (admin),
-- AS (staff, assigned to FA) and client FA; agency B has BA (admin) and client FB. Each client's company has an active grant workspace. Source
-- w_ok (approved, automation allowed). Programs ga and gr (agency A's staff programs), and gpub (a public Grants.gov grant).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('66666666-6666-6666-6666-666666666666'),
  ('33333333-3333-3333-3333-333333333333'), ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-p', '66666666-6666-6666-6666-666666666666', 'admin'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select id, case name when 'agency-p' then 'FP' when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select id, 'Co ' || name from clients;
insert into grant_workspaces (client_id, company_id, status) select client_id, id, 'active' from companies;
-- only this file's sources, pages and jobs (a source or page an e2e run left stays out)
update grant_sources set approved_at = null, approved_by = null where jurisdiction = 'ID';
delete from grant_watched_pages;
delete from grant_jobs where kind = 'watch_page';
insert into grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, allowed_hosts, automation, status, approved_at, approved_by)
values ('w_ok', 'City grants', 'local', 'MT', 'watched_page', 'https://www.city.example.gov/grants', array['grants.city.example.gov'], 'allowed', 'available', now(),
        gen_random_uuid());
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state)
  select 'staff', v.s, a.id, 'live', 'https://www.city.example.gov', v.t, 'https://www.city.example.gov/grants/' || v.s, 'open', 'x', 'approved'
  from (values ('ga', 'Main Street Grant'), ('gr', 'Ending Grant')) v (s, t) cross join agencies a where a.name = 'agency-a';
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
values ('grants_gov', 'gpub', null, 'live', 'https://www.grants.gov', 'A federal grant', 'https://www.city.example.gov/grants/gpub', 'posted', 'x');
delete from notifications; -- the staff grants' own "waiting for review" notices

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.opp(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.page(p_url text) returns bigint language sql security definer as $$ select id from public.grant_watched_pages where url = p_url $$;
create function pg_temp.add(p_url text, p_grant text default null) returns bigint language sql as $$
  select public.grant_watched_page_add(jsonb_build_object('source_key', 'w_ok', 'url', p_url, 'opportunity_id', pg_temp.opp(p_grant))) $$;
create function pg_temp.set(p_url text, p jsonb) returns void language plpgsql as $$ begin perform public.grant_watched_page_set(pg_temp.page(p_url), p); end $$;
create function pg_temp.save(p_url text, p jsonb) returns bigint language sql security definer as $$
  select public.grant_source_check_save(jsonb_build_object('watched_page_id', pg_temp.page(p_url)) || p) $$;
-- a page read with this hash (its fingerprint does not matter here)
create function pg_temp.read(p_url text, p_hash text) returns bigint language sql security definer as $$
  select pg_temp.save(p_url, jsonb_build_object('http_status', 200, 'final_url', p_url, 'content_hash', repeat(p_hash, 64), 'dates_hash', repeat('a', 64),
    'amounts_hash', repeat('b', 64), 'status_words', '[]'::jsonb, 'robots_status', 'allowed')) $$;
-- the unread list-of-programs notices of each person, as "<user> <text> | <where it opens, under the client's grants>"
create function pg_temp.list_told() returns text[] language sql security definer as $$
  select coalesce(array_agg(n.user_id::text || ' ' || n.text || ' | ' || regexp_replace(n.link, '^/clients/[0-9]+/grants/', '') order by n.id), '{}')
  from public.notifications n where n.engine_key like 'grant_watch_list:%' and n.read_at is null $$;
-- a job of p_kind that failed with p_code for page p_page, reported as the worker's finish reports it; the people told, as "<user> <text> | <link>"
create function pg_temp.fail(p_kind text, p_code text, p_page bigint default 999999999) returns text[] language plpgsql security definer as $$
declare
  v public.grant_jobs;
begin
  delete from public.notifications n where n.engine_key like 'grant_job_failed:%';
  insert into public.grant_jobs (kind, status, attempts, last_error_code, finished_at, payload)
  values (p_kind, 'failed', 1, p_code, now(), jsonb_build_object('watched_page_id', p_page))
  returning * into v;
  perform private.grant_job_failed(v);
  return (select coalesce(array_agg(n.user_id::text || ' ' || n.text || ' | ' || regexp_replace(n.link, '^/clients/[0-9]+/grants/', '') order by n.user_id), '{}')
          from public.notifications n where n.engine_key like 'grant_job_failed:%');
end $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- the pages, added by the platform owner: two of programs, two lists of programs on two hosts
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.add('https://www.city.example.gov/grants/ga', 'ga');
select pg_temp.add('https://www.city.example.gov/grants/gr', 'gr');
select pg_temp.add('https://city.example.gov/list');
select pg_temp.add('https://grants.city.example.gov/list');
reset role;

-- ---------------------------------------------------------------- I-1: stop, start and space out a page (GR030)

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{"active": false}')$$, 'GR030', 'Only the platform owner can do this.',
  'an agency admin stopping a page raises GR030');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{"interval_hours": 23}')$$, '22023', null, 'an interval under 24 hours is refused');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{"interval_hours": 721}')$$, '22023', null, 'an interval over 720 hours (30 days) is refused');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{"interval_hours": 24.5}')$$, '22023', null, 'an interval is whole hours');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{"active": "no"}')$$, '22023', null, 'active is true or false');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{"url": "https://city.example.gov/other"}')$$, '22023', null, 'a field off the list is refused');
select throws_ok($$select pg_temp.set('https://city.example.gov/list', '{}')$$, '22023', null, 'a change names what it changes');
select throws_ok($$select public.grant_watched_page_set(-1, '{"active": false}')$$, 'P0002', null, 'a page that does not exist is refused');
select lives_ok($$select pg_temp.set('https://city.example.gov/list', '{"interval_hours": 24}'); select pg_temp.set('https://city.example.gov/list', '{"interval_hours": 720}')$$,
  '24 and 720 hours are the bounds, both allowed');
select lives_ok($$select pg_temp.set('https://city.example.gov/list', '{"active": false}')$$, 'the platform owner stops a page');
reset role;
select results_eq($$select w.active, w.interval_hours from grant_watched_pages w where w.url = 'https://city.example.gov/list'$$, $$values (false, 720)$$,
  'the page is stopped, with its interval');
select results_eq($$select a.before, a.after, a.actor_user_id::text from audit_log a
                    where a.action = 'grant_watched_page.set' and a.agency_id = (select id from agencies where name = 'agency-p') order by a.id$$,
  $$values ('{"active": true, "interval_hours": 168}'::jsonb, '{"active": true, "interval_hours": 24}'::jsonb, '11111111-1111-1111-1111-111111111111'::text),
           ('{"active": true, "interval_hours": 24}', '{"active": true, "interval_hours": 720}', '11111111-1111-1111-1111-111111111111'),
           ('{"active": true, "interval_hours": 720}', '{"active": false, "interval_hours": 720}', '11111111-1111-1111-1111-111111111111')$$,
  'each change is audited on the platform''s own agency as grant_watched_page.set, before and after');
-- the stopped page is the one due longest on its host (city.example.gov, "www." aside), so it would be the host's page if it were watched
update grant_watched_pages set next_check_at = now() - interval '2 hours' where url = 'https://city.example.gov/list';
create function pg_temp.queued() returns text[] language sql security definer as $$
  select coalesce(array_agg(w.url order by w.url), '{}') from public.grant_jobs j join public.grant_watched_pages w on w.id::text = j.payload ->> 'watched_page_id'
  where j.kind = 'watch_page' and j.status = 'queued' $$;
select private.grant_watch_due();
select is(pg_temp.queued(), array['https://grants.city.example.gov/list', 'https://www.city.example.gov/grants/ga'],
  'a stopped page is never queued, though it is due longest on its host: its host''s next due page is');
delete from grant_jobs where kind = 'watch_page';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select pg_temp.set('https://city.example.gov/list', '{"active": true}')$$, 'the platform owner watches it again');
reset role;
select private.grant_watch_due();
select is(pg_temp.queued(), array['https://city.example.gov/list', 'https://grants.city.example.gov/list'], 'Watch again: the page is queued again, first on its host');
delete from grant_jobs where kind = 'watch_page';

-- ---------------------------------------------------------------- I-1: a retired program's pages stop

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_program_retire(pg_temp.opp('gr'), 'The program ended.');
reset role;
select results_eq($$select o.source_id, w.active from grant_watched_pages w join grant_opportunities o on o.id = w.opportunity_id order by o.source_id$$,
  $$values ('ga'::text, true), ('gr', false)$$, 'retiring a program stops its pages; another program''s page is still watched');
-- fix round 1 (m-2, ruling G3D-g): a retired program's page stays stopped, and no new page is added for it
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select pg_temp.set('https://www.city.example.gov/grants/gr', '{"active": true}')$$, '22023',
  'This program is retired, so its page is no longer watched.', 'Watch again is refused for a retired program''s page');
select throws_ok($$select pg_temp.add('https://www.city.example.gov/grants/gr-again', 'gr')$$, '22023',
  'This program is retired, so its page is no longer watched.', 'a page of a retired program is not added');
reset role;

-- ---------------------------------------------------------------- M-2: no page nobody can see

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select pg_temp.add('https://www.city.example.gov/grants/gpub', 'gpub')$$, 'GR057',
  'A public grant is checked by its own source''s sync. Watch a program staff verified, or a list of programs.',
  'a public grant''s page is refused, with a code of its own (fix round 1, m-3: GR057)');
reset role;

-- a list of programs: the first read is no change; a new hash is one, told to the platform agency's owners once per change. The job runs as
-- the service role, with nobody signed in (a notice never goes to the person whose action it reports)
select set_config('request.jwt.claims', '', true);
select pg_temp.read('https://city.example.gov/list', 'c');
select is(pg_temp.list_told(), '{}'::text[], 'the first read of a list of programs is no change, so nobody is told');
select pg_temp.read('https://city.example.gov/list', 'd');
select is(pg_temp.list_told(), array['11111111-1111-1111-1111-111111111111 The list of programs at https://city.example.gov/list changed. Check it for new programs and add each as a program lead. | sources'],
  'its content changed: the platform agency''s owner is told, never its admin or another agency, and the notice opens Sources');
select pg_temp.read('https://city.example.gov/list', 'd');
select pg_temp.save('https://city.example.gov/list', '{"http_status": 503, "error_code": "http_503"}');
select is(cardinality(pg_temp.list_told()), 1, 'the same content again, or a check that read nothing, tells nobody again');
select pg_temp.read('https://city.example.gov/list', 'e');
select is((select count(*)::int from notifications where engine_key like 'grant_watch_list:%'), 1,
  'a new change replaces the unread notice: one per change, as the program notices');
update notifications set read_at = now() where engine_key like 'grant_watch_list:%';
select pg_temp.read('https://city.example.gov/list', 'f');
select is((select count(*)::int from notifications where engine_key like 'grant_watch_list:%'), 2, 'a notice the owner read stays beside the new one');
update private.platform_settings set own_agency_id = null;
delete from notifications where engine_key like 'grant_watch_list:%';
select pg_temp.read('https://city.example.gov/list', 'a');
select is(pg_temp.list_told(), '{}'::text[], 'with no platform agency, nobody is told');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');

-- ---------------------------------------------------------------- M-4: a failed watch_page job

-- fix round 1 (m-1, ruling G3D-g): the words depend on the page: a program's, or a list of programs (or a page no longer there)
select is(pg_temp.fail('watch_page', 'lock_expired', pg_temp.page('https://www.city.example.gov/grants/ga')),
  array['11111111-1111-1111-1111-111111111111 An official page could not be checked (error lock_expired). Its program keeps its status; the page is checked again within the hour. See Sources, Watched pages. | sources'],
  'a failed check of a program''s page tells only the platform agency''s owner, never its admin or another agency, with the next step');
select is(pg_temp.fail('watch_page', 'lock_expired', pg_temp.page('https://city.example.gov/list')),
  array['11111111-1111-1111-1111-111111111111 An official page could not be checked (error lock_expired). Nothing about any program changed; the page is checked again within the hour. See Sources, Watched pages. | sources'],
  'a failed check of a list of programs names no program');
select is(pg_temp.fail('watch_page', 'bad_payload'),
  array['11111111-1111-1111-1111-111111111111 An official page could not be checked (error bad_payload). Nothing about any program changed; the page is checked again within the hour. See Sources, Watched pages. | sources'],
  'a failed check of a page that cannot be found names no program either');
update private.platform_settings set own_agency_id = null;
select is(pg_temp.fail('watch_page', 'lock_expired'), '{}'::text[], 'with no platform agency, nobody is told');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
select is(cardinality(pg_temp.fail('fetch_detail', 'http_500')), 5, 'another public job still tells every owner and admin of a client with a grant workspace');

-- ---------------------------------------------------------------- M-1: a services change during a build is caught at save

insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, pg_temp.opp('ga') from grant_workspaces w join clients c on c.id = w.client_id where c.name = 'FA';
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap, requested_by)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, v, 'building', repeat(chr(96 + v), 64), 'investigate', '22222222-2222-2222-2222-222222222222'
  from grant_applications a, generate_series(1, 5) v where a.opportunity_id = pg_temp.opp('ga');
create function pg_temp.brief(p_version int) returns bigint language sql security definer as $$
  select id from public.grant_strategy_briefs where opportunity_id = pg_temp.opp('ga') and version = p_version $$;
create function pg_temp.save_p(p_services jsonb) returns jsonb language sql as $$
  select jsonb_build_object('claims', '[]'::jsonb,
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths',
                        'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation']) s),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1', 'services', p_services) $$;
-- the brief saved with these services read, then its standing (or the refusal's code)
create function pg_temp.saved(p_version int, p_services jsonb) returns text language plpgsql security definer as $$
begin
  perform public.grant_brief_save(pg_temp.brief(p_version), pg_temp.save_p(p_services));
  return (select status || coalesce(': ' || stale_reason, '') from public.grant_strategy_briefs where id = pg_temp.brief(p_version));
exception when others then
  return 'refused: ' || sqlstate;
end $$;
select is(pg_temp.saved(1, 'null'), 'ready', 'a build that read no services risk, on a grant that may not cover our services, is ready');
-- the owner ticks Website, and the program pays for websites, three quotes, its approved vendors only
insert into grant_settings (agency_id, service_expense_types) select id, '{website}' from agencies where name = 'agency-a';
insert into grant_program_details (opportunity_id, eligible_expense_types, quotes_required, approved_provider_required) values (pg_temp.opp('ga'), '{website}', 3, 'yes');
select is(pg_temp.saved(2, '{"federal": false, "quotesRequired": 3, "approvedProvider": "yes"}'), 'ready', 'a build that read the services risk as it is now is ready');
select is(pg_temp.saved(3, 'null'), 'stale: What we sell or the program''s buying rules changed while it was built.',
  'M-1: what we sell changed during the build (the risk was not read): the brief is saved, then marked stale, never ready');
select is(pg_temp.saved(4, '{"federal": false, "quotesRequired": 2, "approvedProvider": "yes"}'), 'stale: What we sell or the program''s buying rules changed while it was built.',
  'a change to the program''s buying rules during the build is caught the same way');
select is(pg_temp.saved(5, '"x"'), 'refused: 22023', 'the services read are an object or null');

-- ---------------------------------------------------------------- M-5: a source whose terms turned manual only is Manual at once

insert into grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status, approved_at, approved_by)
  select 'id_' || v, 'Idaho ' || v, 'local', 'ID', 'watched_page', 'https://www.' || v || '.example.gov/', 'allowed', 'available', now(), gen_random_uuid()
  from unnest(array['read', 'turned', 'turnedfailed']) v;
insert into grant_watched_pages (source_key, url, next_check_at) select 'id_' || v, 'https://www.' || v || '.example.gov/p', now() + interval '1 day'
  from unnest(array['read', 'turned', 'turnedfailed']) v;
insert into grant_source_checks (watched_page_id, fetched_at, http_status, content_hash, error_code)
  select pg_temp.page('https://www.' || v.s || '.example.gov/p'), now() - interval '2 days', v.st, v.h, v.e
  from (values ('read', 200, repeat('c', 64), null), ('turned', 200, repeat('c', 64), null), ('turnedfailed', 503, null, 'http_503')) v (s, st, h, e);
update grant_sources set automation = 'manual_only' where key in ('id_turned', 'id_turnedfailed');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select array[c.known, c.manual, c.failing] from public.grant_coverage_sources('ID') c), array[3, 2, 0],
  'a source read 2 days ago is Watched; once its terms turn manual only it is Manual at once, whether its last check read the page or failed');
reset role;

-- ---------------------------------------------------------------- noted: a null hold leaves the hold as it was

select pg_temp.save('https://grants.city.example.gov/list', jsonb_build_object('error_code', 'robots_unreachable', 'robots_status', 'unreachable',
  'robots_hold_until', now() + interval '36 hours'));
select pg_temp.save('https://grants.city.example.gov/list', '{"http_status": 503, "error_code": "http_503", "robots_hold_until": null}');
select is((select robots_hold_until from grant_watched_pages where url = 'https://grants.city.example.gov/list'), now() + interval '36 hours',
  'a check whose hold is null leaves the page''s hold as it was, as one without a hold');

-- fix round 1 (m-2): the Sources page's reader marks a retired program's page
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select array_agg(w.program_retired order by w.url) from public.grant_watch_pages() w where w.opportunity_id is not null), array[false, true],
  'the Sources reader says which pages belong to a retired program (ga, gr), so the page offers no Watch again for it');
reset role;

-- ---------------------------------------------------------------- the functions this file's migration writes

select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p
           where p.oid in ('public.grant_watched_page_set(bigint, jsonb)'::regprocedure, 'public.grant_watched_page_add(jsonb)'::regprocedure,
                           'public.grant_program_retire(bigint, text)'::regprocedure, 'public.grant_source_check_save(jsonb)'::regprocedure,
                           'public.grant_brief_save(bigint, jsonb)'::regprocedure, 'public.grant_coverage_sources(text)'::regprocedure,
                           'private.grant_job_failed(public.grant_jobs)'::regprocedure)),
  'each function re-created or added is security definer with an empty search path');
select is(array[has_function_privilege('authenticated', 'public.grant_watched_page_set(bigint, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_watched_page_set(bigint, jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_watched_page_set(bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_watched_page_add(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_program_retire(bigint, text)', 'execute'),
                has_function_privilege('service_role', 'public.grant_source_check_save(jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_source_check_save(jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_brief_save(bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_brief_save(bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_coverage_sources(text)', 'execute'),
                has_function_privilege('service_role', 'private.grant_job_failed(public.grant_jobs)', 'execute')],
  array[true, false, false, true, true, true, false, true, false, true, false],
  'grant_watched_page_set: members (the platform owner) only; every re-created function keeps its callers');

select * from finish();
rollback;
