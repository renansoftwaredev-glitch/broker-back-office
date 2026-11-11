begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(62);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Audit Task 3 (audit spec §4, §13; plan refresh §T3): the functions people call, each behind its access check, and the opt-out list.
-- Fixtures (superuser; rolled back). Agency 1: client A (Trifecta's own ai-agency account, Chicago) with a company, a contact and a deal;
-- client X (ai-agency, not an own account: a marketing agency that bought the setup, refresh G7); client B (no pack). Agency 2 (a demo
-- agency): client C (its own ai-agency account). M owner, D admin, T staff assigned to A, M2 owner of agency 2.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.n, v.p, case when v.p is null then null else 1 end, 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', 'ai-agency'), ('agency-1', 'X', 'ai-agency'), ('agency-1', 'B', null), ('agency-2', 'C', 'ai-agency')) v (an, n, p) on v.an = a.name;
insert into client_plans (client_id, internal) select id, name in ('A', 'C') from clients
  on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '77777777-7777-7777-7777-777777777777' from clients where name = 'A';
insert into companies (client_id, name, domain) select id, 'Lumen Aesthetics', 'lumen.example' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'Lena' from clients where name in ('A', 'B');
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name in ('A', 'B');
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'Lumen deal' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;
insert into business_audit_optouts (agency_id, domain) select id, 'optedout.example' from agencies where name = 'agency-1';

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as a1,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'X') as x,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from companies where name = 'Lumen Aesthetics') as co,
  (select o.id from opportunities o join clients k on k.id = o.client_id where k.name = 'A') as deal,
  (select o.id from opportunities o join clients k on k.id = o.client_id where k.name = 'B') as deal_b;
grant select on fx to authenticated, service_role;
create temp table started (id bigint);
create temp table second_start (id bigint);
create temp table demo_start (id bigint);
grant all on started, second_start, demo_start to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;

-- ---------------------------------------------------------------- owner M: starting an audit
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select business_audit_start((select b from fx), 'https://x.example/', null, 'X', null, null, null, null, null)$$, 'BA001',
  'Audits run in the agency''s own account.', 'an audit outside the agency''s own account is refused with BA001');
select throws_ok($$select business_audit_start((select x from fx), 'https://x.example/', null, 'X', null, null, null, null, null)$$, 'BA001', null,
  'so is one on an ai-agency account that is not the agency''s own');
select throws_ok($$select business_audit_start((select a from fx), 'https://www.optedout.example/page', null, 'X', null, null, null, null, null)$$, 'BA002',
  'This site asked not to be read.', 'an opted-out site is refused, www. or not');
select throws_ok($$select business_audit_start((select a from fx), 'https://shop.optedout.example/', null, 'X', null, null, null, null, null)$$, 'BA002', null,
  'and so is a host under it');
select throws_ok($$select business_audit_start((select a from fx), 'ftp://x.example/', null, 'X', null, null, null, null, null)$$, '22023', null, 'a start needs a web address');
select throws_ok($$select business_audit_start((select a from fx), 'https://lumen.example/', null, 'L', (select deal_b from fx), null, null, null, null)$$, '23503', null,
  'a deal of another client is refused');

insert into started select business_audit_start((select a from fx), 'https://lumen.example/', null, 'Lumen', (select deal from fx), 'med-spa', null, null, null);
select is((select company_id from business_audits where id = (select id from started)), (select co from fx), 'a start without a company finds it by domain');
select is((select array[requested_by::text, status, pack_key, url] from business_audits where id = (select id from started)),
  array['11111111-1111-1111-1111-111111111111', 'running', 'med-spa', 'https://lumen.example/'], 'the audit is the caller''s, running');
select is((select string_agg(check_key || ':' || status || coalesce(':' || reason_code, ''), ',' order by check_key) from business_audit_checks where audit_id = (select id from started)),
  'ads:person,answers:queued,basics:queued,booking:queued,competitors:skipped:NO_PLACE,industry:queued,offers:queued,profile:skipped:NO_PLACE,'
  || 'response:person,reviews:skipped:NO_PLACE,search:queued,social:queued,speed:queued,tools:queued',
  'a start creates the 14 checks: the automated ones queued, the person ones waiting, the Google ones skipped with no listing chosen');
select is((select string_agg(title, '|' order by title) from tasks where opportunity_id = (select deal from fx)),
  'Audit: check the ad libraries (Lumen Aesthetics)|Audit: check the social profiles (Lumen Aesthetics)|'
  || 'Audit: place a test call after hours (Lumen Aesthetics)|Audit: place a test call in business hours (Lumen Aesthetics)',
  'a start creates the person tasks on the deal, with the company''s name');
select is((select count(*) from tasks where opportunity_id = (select deal from fx) and assignee_user_id = '11111111-1111-1111-1111-111111111111'), 4::bigint,
  'each assigned to the person who started the audit');
select is((select to_char(due_at at time zone 'America/Chicago', 'HH24:MI') from tasks where title like 'Audit: place a test call after hours%'), '19:30',
  'the after-hours call is due at 7:30 pm in the account''s time zone');
select is((select body ->> 'text' from activities where opportunity_id = (select deal from fx) and type = 'system'), 'Audit started', 'the deal''s timeline says the audit started');
select throws_ok($$select business_audit_start((select a from fx), 'https://lumen.example/again', (select co from fx), 'L', null, null, null, null, null)$$, 'BA004',
  'An audit of this business is still running.', 'a second running audit of one company is refused');

-- fix round 1, M7: the next start is made in a time zone where it is already past 7:30 pm (a fixed-offset zone: no daylight saving)
reset role;
create temp table late_zone as
  select name from pg_timezone_names where name like 'Etc/GMT%' and (now() at time zone name)::time between '19:31' and '23:58' order by name limit 1;
update clients set timezone = (select name from late_zone) where id = (select a from fx);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
insert into second_start select business_audit_start((select a from fx), 'http://Harbor.example/', null, '  Harbor Plumbing ', null, null, 'ChIJ_test', null, null);
select is((select array[c.name, c.domain] from business_audits a join companies c on c.id = a.company_id where a.id = (select id from second_start)),
  array['Harbor Plumbing', 'harbor.example'], 'a new domain makes a company with that domain');
select is((select string_agg(check_key || ':' || status || coalesce(':' || reason_code, ''), ',' order by check_key) from business_audit_checks
           where audit_id = (select id from second_start) and check_key in ('reviews', 'profile', 'competitors')),
  'competitors:done:LIVE,profile:done:LIVE,reviews:person', 'with a listing chosen, the profile and competitors are read live and reviews wait on a person');
select is((select count(*) from tasks where title = 'Audit: check the Google reviews and replies (Harbor Plumbing)'), 1::bigint, 'and the reviews task is made');
reset role;
select is((select array[to_char(t.due_at at time zone z.name, 'HH24:MI'), ((t.due_at at time zone z.name)::date - (now() at time zone z.name)::date)::text]
           from tasks t, late_zone z where t.title = 'Audit: place a test call after hours (Harbor Plumbing)'),
  array['19:30', '1'], 'started after 7:30 pm in the account''s time zone, the after-hours call is due at 7:30 pm the next day, never already overdue');

-- BA003: this month's 200 audits across the agency's clients (as superuser: 200 reviewed audits on A)
insert into business_audits (client_id, company_id, url, status) select (select a from fx), (select co from fx), 'https://lumen.example/', 'review' from generate_series(1, 198);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select business_audit_start((select a from fx), 'https://new.example/', null, 'N', null, null, null, null, null)$$, 'BA003',
  'This month''s audit limit is reached.', 'the monthly cap stops the 201st audit');
reset role;
delete from business_audits where status = 'review' and company_id = (select co from fx);

-- ---------------------------------------------------------------- staff T assigned to A: the person checks
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select throws_ok($$select business_audit_test_log((select a from fx), (select id from started), 'call', '+12125551234', now() + interval '1 hour', null, 'rang_out', null, null, null, null)$$,
  'BA007', 'A test result cannot be in the future or before the test.', 'a test in the future is refused');
select throws_ok($$select business_audit_test_log((select a from fx), (select id from started), 'text', '+12125551234', now() - interval '1 hour', null, 'replied', null, now() - interval '2 hours', null, null)$$,
  'BA007', null, 'a reply before the test is refused');
select lives_ok($$select business_audit_test_log((select a from fx), (select id from started), 'call', '+12125551234', now() - interval '1 hour', false, 'rang_out', null, null, 'Rang 8 times', null)$$,
  'a missed call is logged');
select is((select count(*) from tasks where title = 'Audit: check for a call back (Lumen Aesthetics)' and due_at > now() + interval '46 hours'
           and assignee_user_id = '77777777-7777-7777-7777-777777777777'), 1::bigint, 'a missed call creates the call-back check due 48 hours after it');
select is((select array[kind, note, recorded_by::text] from business_audit_evidence where audit_id = (select id from started) and check_key = 'response'),
  array['person', 'Rang 8 times', '77777777-7777-7777-7777-777777777777'], 'the test is kept with a person''s evidence');
-- carry C186 (Audit Task 10): no member stores a finding sentence; the server writes the person checks' findings with the service role
select throws_ok($$select business_audit_findings_replace((select a from fx), (select id from started), 'response', '[]')$$, '42501', null,
  'a member cannot call business_audit_findings_replace (C186)');
reset role;
set local role service_role;
select throws_ok($$select business_audit_findings_replace((select a from fx), (select id from started), 'speed', '[]')$$, '22023', null,
  'people cannot replace automated findings');
select lives_ok($$select business_audit_findings_replace((select a from fx), (select id from started), 'response', jsonb_build_array(jsonb_build_object(
    'key', 'call_not_answered', 'kind', 'lack', 'severity', 4, 'sentence', 'Our call rang out.', 'values', '[]'::jsonb,
    'evidence_ids', (select jsonb_agg(id) from business_audit_evidence where audit_id = (select id from started) and check_key = 'response'), 'measured_at', now())))$$,
  'a person''s finding on its test''s evidence is kept');
select is((select status from business_audit_checks where audit_id = (select id from started) and check_key = 'response'), 'done', 'and the check is done once a test is logged');
select throws_ok($$select business_audit_findings_replace((select a from fx), (select id from started), 'ads', '[{"key": "no_ads_seen", "kind": "lack", "severity": 2, "sentence": "x", "values": [], "evidence_ids": [], "measured_at": "2026-10-22T00:00:00Z"}]')$$,
  'BA005', 'Every gap needs its evidence.', 'a person''s lack without evidence is refused');
-- fix round 1, M6: a person finding is stored under its own check (the after-hours call is the booking check's), and rebuilding the test
-- calls replaces only the person findings, never the worker's booking findings
create temp table person_rows as select jsonb_build_object('key', 'call_not_answered', 'kind', 'lack', 'severity', 4, 'sentence', 'Our call rang out.', 'values', '[]'::jsonb,
    'check_key', 'response', 'evidence_ids', (select jsonb_agg(id) from business_audit_evidence where audit_id = (select id from started) and check_key = 'response'), 'measured_at', now()) as call,
  jsonb_build_object('key', 'after_hours_not_answered', 'kind', 'lack', 'severity', 4, 'sentence', 'Our call after business hours went to voicemail.', 'values', '[]'::jsonb,
    'check_key', 'booking', 'evidence_ids', (select jsonb_agg(id) from business_audit_evidence where audit_id = (select id from started) and check_key = 'response'), 'measured_at', now()) as late;
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a.client_id, a.id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online.',
         array(select id from business_audit_evidence where audit_id = a.id and check_key = 'response'), now()
  from business_audits a where a.id = (select id from started);
select business_audit_findings_replace((select a from fx), (select id from started), 'response', jsonb_build_array((select call from person_rows), (select late from person_rows)));
select is((select check_key from business_audit_findings where audit_id = (select id from started) and key = 'after_hours_not_answered'), 'booking',
  'the after-hours call is stored under the booking check');
select business_audit_findings_replace((select a from fx), (select id from started), 'response', jsonb_build_array((select call from person_rows)));
select is((select string_agg(check_key || ':' || key, ',' order by key) from business_audit_findings where audit_id = (select id from started) and check_key in ('booking', 'response')),
  'response:call_not_answered,booking:no_online_booking', 'rebuilding the test calls drops the after-hours gap and keeps the worker''s booking gap');
select throws_ok($$select business_audit_findings_replace((select a from fx), (select id from started), 'response',
    '[{"key": "speed_poor_lab", "kind": "lack", "severity": 2, "sentence": "x", "check_key": "speed", "values": [], "evidence_ids": [], "measured_at": "2026-10-22T00:00:00Z"}]')$$,
  '22023', null, 'a person check cannot store a finding under another check');
delete from business_audit_findings where audit_id = (select id from started) and key = 'no_online_booking';
select is((select count(*) from business_audit_findings where audit_id = (select id from started) and check_key = 'response'), 1::bigint, 'the call gap stays');
reset role;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
-- a missed call's follow-up: no call back by a time, or the time it came (BA007: never before the test, never in the future)
select throws_ok($$select business_audit_test_follow_up((select a from fx), (select id from started), (select id from business_audit_tests where audit_id = (select id from started)),
  null, now() + interval '1 hour')$$, 'BA007', null, 'a follow-up in the future is refused');
select lives_ok($$select business_audit_test_follow_up((select a from fx), (select id from started), (select id from business_audit_tests where audit_id = (select id from started)),
  null, now())$$, 'a person records that no one called back yet');
select is((select checked_until is not null and reply_at is null from business_audit_tests where audit_id = (select id from started)), true,
  'the test keeps how long the person looked');
select throws_ok($$select business_audit_observe((select a from fx), (select id from started), 'reviews', 'rating', '4.6', now() + interval '1 hour', null, null)$$,
  'BA007', null, 'an observation in the future is refused');
select lives_ok($$select business_audit_observe((select a from fx), (select id from started), 'reviews', 'rating', '4.6', now(), null, null)$$, 'an observation is kept');
select lives_ok($$select business_audit_observe((select a from fx), (select id from started), 'reviews', 'rating', '4.7', now(), 'Rechecked', null)$$, 'and seen again');
select is((select array_agg(value::text) from business_audit_observations where audit_id = (select id from started)), array['4.7'], 'one value per field, the newest');
select throws_ok($$select business_audit_finding_dismiss((select a from fx), (select id from business_audit_findings where key = 'call_not_answered'), ' x ', true)$$,
  '22023', null, 'a dismissal needs a reason of 3 characters or more');
select lives_ok($$select business_audit_finding_dismiss((select a from fx), (select id from business_audit_findings where key = 'call_not_answered'), 'They called back in 5 minutes', true)$$,
  'a finding is dismissed with its reason');
select is((select array[status, dismissed_reason, dismissed_by::text] from business_audit_findings where key = 'call_not_answered'),
  array['dismissed', 'They called back in 5 minutes', '77777777-7777-7777-7777-777777777777'], 'and says who and why');
-- carry C186 (Audit Task 13): no member freezes a report they wrote; the server builds and checks it, then freezes it with the service role
select throws_ok($$select business_audit_review((select a from fx), (select id from started), '{"v": 1}', '77777777-7777-7777-7777-777777777777', null)$$, '42501', null,
  'a member cannot call business_audit_review (C186)');
select throws_ok($$select business_audit_delete((select a from fx), (select id from started))$$, 'CR007', null, 'staff cannot delete an audit (CR007)');
select throws_ok($$select business_audit_optout_set((select a1 from fx), 'x.example', true, 'asked')$$, 'CR007', null, 'staff cannot change the opt-out list');
reset role;

-- review: the audit is in review once nothing automated is left
update business_audit_checks set status = 'done' where audit_id = (select id from started) and status = 'queued';
update business_audits set status = 'review' where id = (select id from started);
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select lives_ok($$select business_audit_finding_dismiss((select a from fx), (select id from business_audit_findings where key = 'call_not_answered'), null, false)$$,
  'a dismissal is undone');
reset role;
set local role service_role;
select throws_ok($$select business_audit_review((select a from fx), (select id from started), '{"v": 1}', '22222222-2222-2222-2222-222222222222', null)$$, '42501', null,
  'the reviewer must reach the client (another agency''s owner cannot)');
select throws_ok($$select business_audit_review((select a from fx), (select id from started), '[1]', '77777777-7777-7777-7777-777777777777', null)$$, '22023', null,
  'a report is an object');
select lives_ok($$select business_audit_review((select a from fx), (select id from started), '{"v": 1}', '77777777-7777-7777-7777-777777777777', null)$$, 'a reviewed audit is frozen');
reset role;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
set local role authenticated;
select is((select array[status, reviewed_by::text] from business_audits where id = (select id from started)), array['done', '77777777-7777-7777-7777-777777777777'],
  'by the reviewer');
select is((select string_agg(body ->> 'text', '|' order by id) from activities where opportunity_id = (select deal from fx) and type = 'system'),
  'Audit started|Audit reviewed: 1 gap found', 'the deal''s timeline counts the open gaps');
select throws_ok($$select business_audit_test_log((select a from fx), (select id from started), 'call', '+12125551234', now(), null, 'answered_live', 3, null, null, null)$$,
  '22023', null, 'a frozen audit takes no more tests');
reset role;

-- ---------------------------------------------------------------- another agency, an admin, the opt-out list
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select throws_ok($$select business_audit_test_log((select a from fx), (select id from second_start), 'call', '+12125551234', now(), null, 'answered_live', 3, null, null, null)$$,
  '42501', null, 'another agency cannot log a test');
insert into demo_start select business_audit_start((select c from fx), 'https://demo.example/', null, 'Demo Spa', null, null, null, null, null);
select is((select status || ':' || (select count(*) from business_audit_checks k where k.audit_id = a.id and k.status = 'skipped' and k.reason_code = 'DEMO')
           from business_audits a where a.id = (select id from demo_start)), 'review:9', 'a demo agency''s audit calls nothing: its automated checks are skipped');
reset role;

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select lives_ok($$select business_audit_delete((select a from fx), (select id from second_start))$$, 'an admin deletes an audit');
select lives_ok($$select business_audit_optout_set((select a1 from fx), ' WWW.Quiet.Example ', true, 'Asked by phone')$$, 'an admin adds a site to the opt-out list');
select lives_ok($$select business_audit_optout_set((select a1 from fx), 'optedout.example', false, null)$$, 'and removes one');
reset role;
select is((select string_agg(domain, ',' order by domain) from business_audit_optouts), 'quiet.example', 'the domain is kept in lower case without www.');
select is((select string_agg(action || ':' || object_id, ',' order by id) from audit_log where action like 'business_audit.%' or action like 'audit_optout.%'),
  format('business_audit.deleted:%s,audit_optout.added:quiet.example,audit_optout.removed:optedout.example', (select id from second_start)),
  'a deleted audit and opt-out changes are in the audit log');

-- fix round 1, M8: this month's audits are 1 kept, 198 more (as superuser) and the one the admin deleted, which still counts: 200
insert into business_audits (client_id, company_id, url, status) select (select a from fx), (select co from fx), 'https://lumen.example/', 'review' from generate_series(1, 198);
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$select business_audit_start((select a from fx), 'https://new.example/', null, 'N', null, null, null, null, null)$$, 'BA003', null,
  'a deleted audit still counts toward the month''s 200: deleting audits frees no room under the cap');
reset role;

-- every new public function: members call it, anon never
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'business_audit%'
           and p.proname not in ('business_audit_claim', 'business_audit_check_save', 'business_audit_findings_replace', 'business_audit_review',
                                 'business_audit_removals_due', 'business_audit_removals_done', -- the service role's (Task 15: business_audit_contract.test.sql pins them)
                                 -- R6a-3: the lead engine's (business_audit_light.test.sql pins them)
                                 'business_audit_light_start', 'business_audit_reply_start', 'business_audit_findings_v2_for_worker',
                                 -- R6a-5: the pipeline's claim of a light audit's site checks (outbound_pipeline.test.sql pins it)
                                 'business_audit_light_claim',
                                 -- AU-1: the person's 1-minute answer, saved by the server (business_audit_three_states.test.sql pins it)
                                 'business_audit_finding_confirm')
           and (has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute')
                or not p.prosecdef or not p.proconfig @> array['search_path=""'])), 0::bigint,
  'the people functions are definers with an empty search path, for members only');

select * from finish();
rollback;
