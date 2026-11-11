begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(77);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6b-2 (lead engine spec rev 8 "Sequences"; EN428 C3, C5, C9, C10, C17): the engine hooks for outreach. Business days
-- (private.add_business_days, engine_next_fire's business_days), a check's text bound to its hash, the senders' names, the people's
-- revise and approve, the generic approval refusing a prospecting email, and the service role's win-back start.
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's: client A (its own ai-agency account, New York) and client W (a business with
-- win-back). Agency 2: client C, its own ai-agency account (not Trifecta's). M owner (Dana Reyes), S staff assigned to A, R staff assigned to
-- A and named as the run's reviewer, U staff with no assignment; M2 owner of agency 2. A's run has two leads: L1 (Maria, ready) and L2 (Ben,
-- check). Maria has a workflow run waiting at an approval of the outreach draft "second", and a second run waiting at a reply draft's.
insert into auth.users (id, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', '{"full_name": "Dana Reyes"}'), ('22222222-2222-2222-2222-222222222222', '{"full_name": "Kim Lee"}'),
  ('44444444-4444-4444-4444-444444444444', '{"full_name": "Sam Ortiz"}'), ('66666666-6666-6666-6666-666666666666', '{"full_name": "Una Park"}'),
  ('77777777-7777-7777-7777-777777777777', '{"full_name": "Rae"}');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.n, 'ai-agency', 1, 'America/New_York' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into clients (agency_id, name, timezone) select id, 'W', 'America/Chicago' from agencies where name = 'agency-1';
insert into clients (agency_id, name, timezone) select id, 'X', 'America/Chicago' from agencies where name = 'agency-1'; -- no campaigns module
insert into client_plans (client_id, internal) select id, true from clients where name in ('A', 'C', 'W') on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u::uuid from clients c, unnest(array['44444444-4444-4444-4444-444444444444', '77777777-7777-7777-7777-777777777777']) u where c.name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into contacts (client_id, first_name) select id, 'Maria' from clients where name in ('A', 'C');
insert into contacts (client_id, first_name) select id, 'Ben' from clients where name = 'A';
insert into outbound_runs (client_id, kind, name, reviewers, created_by)
  select id, 'prospecting', 'Run', array['77777777-7777-7777-7777-777777777777']::uuid[], '11111111-1111-1111-1111-111111111111' from clients where name in ('A', 'C');
insert into outbound_leads (client_id, run_id, state, contact_id)
  select r.client_id, r.id, case k.first_name when 'Maria' then 'ready' else 'check' end, k.id
  from outbound_runs r join contacts k on k.client_id = r.client_id;
-- the outreach sequence's step 2 (a draft, then its approval) and, for the generic approval, a reply draft and its approval
insert into workflows (client_id, name, draft) select id, w, '{}' from clients, unnest(array['Outreach', 'Replies']) w where name = 'A';
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, case name
    when 'Outreach' then '{"nodes": [{"id": "n_draft01", "type": "action", "kind": "ai_draft", "params": {"name": "second", "mode": "outreach", "step": 2}},
                                     {"id": "n_appr001", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": ["second", "second_subject"], "timeout_hours": 24, "on_timeout": []}]}'
    else '{"nodes": [{"id": "n_draft01", "type": "action", "kind": "ai_draft", "params": {"name": "reply", "instructions": "Thank them"}},
                     {"id": "n_appr001", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": ["reply"], "timeout_hours": 24, "on_timeout": []}]}'
    end::jsonb
  from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, wait, vars)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id, 'n_appr001',
         jsonb_build_object('node', 'n_appr001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', now()),
         case w.name when 'Outreach' then '{"draft_second": "Old body", "draft_second_subject": "Old subject"}' else '{"draft_reply": "Thanks!"}' end::jsonb
  from workflow_versions v join workflows w on w.id = v.workflow_id join contacts k on k.client_id = v.client_id and k.first_name = 'Maria';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'W') as w,
  (select id from clients where name = 'X') as x,
  (select l.id from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name = 'Maria' and l.client_id = (select id from clients where name = 'A')) as l1,
  (select l.id from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name = 'Ben') as l2,
  (select l.id from outbound_leads l where l.client_id = (select id from clients where name = 'C')) as lc,
  (select e.id from enrollments e join workflows w on w.id = e.workflow_id where w.name = 'Outreach') as enr,
  (select e.id from enrollments e join workflows w on w.id = e.workflow_id where w.name = 'Replies') as enr_reply;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
-- a check through the service role's save, its text and hash agreeing: a first email (p_step) or an engine step (p_enrollment)
create function pg_temp.save(p_client bigint, p_lead bigint, p_step int, p_enrollment bigint, p_rules text, p_fact text, p_body text default 'Hello there.')
returns bigint language sql as $$
  select public.outreach_check_save(p_client, p_lead, 'draft', p_step, p_enrollment, case when p_enrollment is null then null else 'n_draft01' end,
    case when p_enrollment is null then null else 1 end, null, encode(sha256(convert_to('About the site' || E'\n\n' || p_body, 'UTF8')), 'hex'),
    '{"subject": {"phrase": "subject_site", "slots": []}, "sentences": []}', 'Trifecta', '11111111-1111-1111-1111-111111111111', null, p_rules,
    case when p_rules = 'passed' then '[]' else '[{"code": "UNBOUND"}]' end::jsonb, p_fact, '[]', 'About the site', p_body);
$$;
-- an engine step's check of a given visit (passed, Fact check supported)
create function pg_temp.save_at(p_enrollment bigint, p_visit int, p_body text) returns bigint language sql as $$
  select public.outreach_check_save((select a from fx), (select l1 from fx), 'draft', null, p_enrollment, 'n_draft01', p_visit, null,
    encode(sha256(convert_to('About the site' || E'\n\n' || p_body, 'UTF8')), 'hex'),
    '{"subject": {"phrase": "subject_site", "slots": []}, "sentences": []}', 'Trifecta', '11111111-1111-1111-1111-111111111111', null, 'passed',
    '[]', 'supported', '[]', 'About the site', p_body);
$$;
create temp table ids (k text primary key, id bigint);
grant all on ids to service_role;
grant select on ids to authenticated;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;

-- ---------------------------------------------------------------- business days (EN428 C9, C10)
select is(
  (select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, 'private.add_business_days(timestamptz, int, text)', 'execute')),
  0::bigint, 'private.add_business_days is executable by no API role');
select is(private.add_business_days('2026-10-23 21:00Z', 3, 'America/New_York'), '2026-10-28 21:00Z'::timestamptz,
  'Friday 17:00 plus 3 business days is Wednesday 17:00 (src/lib/time/business-days.ts gives the same)');
select is(private.add_business_days('2026-10-30 21:00Z', 3, 'America/New_York'), '2026-11-04 22:00Z'::timestamptz,
  'across the end of daylight saving it keeps 17:00: EDT on Friday, EST on Wednesday');
select is(array[private.add_business_days('2026-10-24 14:00Z', 1, 'America/New_York'), private.add_business_days('2026-10-24 14:00Z', 0, 'America/New_York'),
                private.add_business_days('2026-10-24 03:30Z', 1, 'America/New_York')],
  array['2026-10-26 14:00Z', '2026-10-24 14:00Z', '2026-10-27 03:30Z']::timestamptz[],
  'a Saturday plus 1 is Monday; plus 0 is the same instant; 23:30 Friday in New York (Saturday in UTC) plus 1 is Monday 23:30');
select throws_ok($$ select private.add_business_days(now(), -1, 'America/New_York') $$, '22023', null, 'a negative count is refused');
-- the older private.add_business_days(date, int) (20261010003754_business_calendar.sql: US federal holidays skipped, for the funding and
-- credit repair deadlines) is a separate overload, unchanged: a two-argument call, even with an untyped literal, still resolves to it
select is(array[pg_typeof(private.add_business_days('2026-10-09', 1))::text, private.add_business_days('2026-10-09', 1)::text], array['date', '2026-10-13'],
  'a two-argument call is still the funding calendar''s: Friday plus 1 skips Columbus Day');
select is(private.add_business_days('2026-10-09 21:00Z', 1, 'America/New_York'), '2026-10-12 21:00Z'::timestamptz,
  'the outreach one counts Columbus Day as a business day (weekends only [A])');
select is((select array_agg(pg_get_function_identity_arguments(oid) || '/' || pronargdefaults order by pronargs) from pg_proc
           where proname = 'add_business_days' and pronamespace = 'private'::regnamespace),
  array['p_from date, p_days integer/0', 'p_from timestamp with time zone, p_days integer, p_tz text/0'],
  'two overloads, neither with a default argument (a default zone would take the two-argument calls)');
set local role service_role;
select is(public.engine_next_fire((select a from fx), '{"business_days": 3}', null, '2026-10-30 21:00Z'), '2026-11-04 22:00Z'::timestamptz,
  'engine_next_fire: a business-days wait in the client''s zone when the run gives none');
select is(public.engine_next_fire((select a from fx), '{"business_days": 3}', 'America/Chicago', '2026-10-30 22:00Z'), '2026-11-04 23:00Z'::timestamptz,
  'engine_next_fire: a business-days wait in the zone given');
select throws_ok($$ select public.engine_next_fire((select a from fx), '{"business_days": 0}', null, now()) $$, '22023', null, 'engine_next_fire refuses 0 business days');
select throws_ok($$ select public.engine_next_fire((select a from fx), '{"business_days": 251}', null, now()) $$, '22023', null, 'engine_next_fire refuses 251 business days');
select throws_ok($$ select public.engine_next_fire((select a from fx), '{"business_days": 1.5}', null, now()) $$, '22023', null, 'engine_next_fire refuses part of a day');
select throws_ok($$ select public.engine_next_fire((select a from fx), '{"business_days": 3, "at": "09:00"}', null, now()) $$, '22023', null,
  'engine_next_fire refuses business days with anything else');
select is(public.engine_next_fire((select a from fx), '{"weekdays": [2], "at": "09:00"}', null, '2026-10-26 12:00Z'), '2026-10-27 13:00Z'::timestamptz,
  'engine_next_fire: a recurring wait is as before (the next Tuesday at 9:00 in New York)');
reset role;

-- ---------------------------------------------------------------- the check's text (bound to its hash)
select is(
  (select array_agg(has_function_privilege(r, p.oid, 'execute') order by r) || array[count(*) over () = 1, bool_and(p.prosecdef), bool_and(coalesce(p.proconfig @> array['search_path=""'], false))]
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r where p.proname = 'outreach_check_save' and p.pronamespace = 'public'::regnamespace
   group by p.oid),
  array[false, false, true, true, true, true], 'outreach_check_save: the service role''s only, one signature, definer, empty search_path');
-- Task R6b-4 fix round 1 (EN467, B7, B9): 21 arguments, the editor and the Fact check's input hash after the subject and the body
select is((select pronargs::int from pg_proc where proname = 'outreach_check_save' and pronamespace = 'public'::regnamespace), 21, 'with the subject and the body');
set local role service_role;
insert into ids select 'first', pg_temp.save((select a from fx), (select l1 from fx), 1, null, 'passed', null);
select is((select array[subject, body] from outreach_checks where id = pg_temp.id('first')), array['About the site', 'Hello there.'], 'the subject and body are stored');
select throws_ok($$ select public.outreach_check_save((select a from fx), (select l1 from fx), 'draft', 1, null, null, null, null, repeat('a', 64), '{}', 'Trifecta',
                    null, null, 'passed', '[]', null, '[]', 'About the site', 'Hello there.') $$, '23514', null, 'a text that is not its hash is refused');
select throws_ok($$ select public.outreach_check_save((select a from fx), (select l1 from fx), 'draft', 1, null, null, null, null, repeat('a', 64), '{}', 'Trifecta',
                    null, null, 'passed', '[]', null, '[]', null, null) $$, '22023', null, 'a check with no text is refused');

-- ---------------------------------------------------------------- the senders' names
select is((select array_agg(s::text) from public.outreach_senders((select a from fx), array['11111111-1111-1111-1111-111111111111',
             '66666666-6666-6666-6666-666666666666', '22222222-2222-2222-2222-222222222222']::uuid[]) s),
  array['(11111111-1111-1111-1111-111111111111,Dana,"Dana Reyes")'], 'outreach_senders: the first name and name of each person who reaches the account, no one else');
select throws_ok($$ select public.outreach_senders((select c from fx), array['22222222-2222-2222-2222-222222222222']::uuid[]) $$, 'OB001', null,
  'outreach_senders: Trifecta''s own account only');
reset role;
select is(
  (select array_agg(has_function_privilege(r, 'public.outreach_senders(bigint, uuid[])', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'outreach_senders is the service role''s only');

-- ---------------------------------------------------------------- revise (people's)
select is(
  (select array_agg(has_function_privilege(r, p.oid, 'execute') order by p.proname, r)
   from pg_proc p, unnest(array['anon', 'authenticated']) r where p.proname in ('outreach_draft_approve', 'outreach_draft_revise') and p.pronamespace = 'public'::regnamespace),
  array[false, true, false, true], 'outreach_draft_approve and outreach_draft_revise are the members''');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(public.outreach_draft_revise((select a from fx), pg_temp.id('first'), '{"subject": {"text": "x", "facts": []}, "sentences": []}'),
  jsonb_build_object('lead_id', (select l1 from fx), 'step', 1, 'enrollment_id', null, 'node_id', null, 'visit_no', null,
                     'sender_id', '11111111-1111-1111-1111-111111111111', 'previous_message_id', null, 'kind', 'draft', 'reply_message_id', null), -- Task R6d-2: the kind
  'revise: an owner gets the key and context the new revision is checked and saved with');
select throws_ok($$ select public.outreach_draft_revise((select a from fx), pg_temp.id('first'), '[]') $$, '22023', null, 'revise: the structure is an object');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$ select public.outreach_draft_revise((select a from fx), pg_temp.id('first'), '{}') $$, '42501', null, 'revise: aal1 is refused');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.outreach_draft_revise((select a from fx), pg_temp.id('first'), '{}') $$, '42501', null, 'revise: staff with no assignment are refused');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.outreach_draft_revise((select a from fx), pg_temp.id('first'), '{}') $$, '42501', null, 'revise: another agency''s owner is refused');
select throws_ok($$ select public.outreach_draft_revise((select c from fx), pg_temp.id('first'), '{}') $$, 'OB001', null,
  'revise: an account that is not Trifecta''s own is refused');
reset role;

-- ---------------------------------------------------------------- approve (people's)
set local role service_role;
insert into ids select 'passed_first', pg_temp.save((select a from fx), (select l1 from fx), 1, null, 'passed', 'supported');
insert into ids select 'check_lead', pg_temp.save((select a from fx), (select l2 from fx), 1, null, 'passed', 'supported');
insert into ids select 'step_old', pg_temp.save((select a from fx), (select l1 from fx), null, (select enr from fx), 'passed', 'supported', 'First wording.');
insert into ids select 'step', pg_temp.save((select a from fx), (select l1 from fx), null, (select enr from fx), 'passed', 'supported', 'Second wording.');
reset role;
set local role authenticated;
-- fix round 1 (EN450, review M1): approve asks require_client_access first, as revise does
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('passed_first')) $$, '42501', null, 'approve: aal1 is refused');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('passed_first')) $$, '42501', null, 'approve: another agency''s owner is refused');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('first')) $$, 'OB024', null,
  'approve refuses a check that is not passed (the Fact check has not run, and a newer revision superseded it)');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('step_old')) $$, 'OB024', null,
  'approve refuses a revision a newer one superseded, even one that passed then');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('passed_first')) $$, 'CR007', null,
  'approve: staff who are not the run''s reviewers may not approve');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select lives_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('passed_first')) $$, 'approve: the run''s reviewer approves a passed first email');
reset role;
select is((select array[c.approved_by::text, (c.approved_at is not null)::text, l.state] from outreach_checks c join outbound_leads l on l.id = c.lead_id where c.id = pg_temp.id('passed_first')),
  array['77777777-7777-7777-7777-777777777777', 'true', 'approved'], 'the approver is recorded and the lead is approved with its first email');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('passed_first')) $$, '55000', null, 'approve: once');
-- Task R6b-4 fix round 1 (EN467, B11): a lead that is not waiting for its email says so in its own words
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('check_lead')) $$, 'OB034', null,
  'approve: a lead still in Check these is not approved through its email');
select throws_ok($$ select public.outreach_draft_revise((select a from fx), pg_temp.id('passed_first'), '{}') $$, '55000', null, 'revise: an approved email is not revised');
select lives_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('step')) $$, 'approve: an owner approves an engine step''s passed draft');
reset role;
select is(
  (select array[e.vars ->> 'draft_second', e.vars ->> 'draft_second_subject', e.vars #>> '{approved,second}', e.vars #>> '{approved,second_subject}', e.wait ->> 'fired']
   from enrollments e where e.id = (select enr from fx)),
  array['Second wording.', 'About the site', 'Second wording.', 'About the site', 'approval.decided'],
  'the engine''s approval is driven: the check''s own text is the draft and the approved text, and the run goes on');
select is((select kind || '/' || coalesce(actor_user_id::text, '') from enrollment_events where enrollment_id = (select enr from fx) order by id desc limit 1),
  'approved/11111111-1111-1111-1111-111111111111', 'the run''s history says who approved it');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('step')) $$, '55000', null, 'approve: an engine step''s draft once');
reset role;
update outreach_checks set approved_at = null, approved_by = null where id = pg_temp.id('step');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('step')) $$, 'AP001', null, 'approve: a run no longer waiting decides nothing');
reset role;

-- fix round 1 (EN450, review M3): a draft of an earlier visit is not approved once the step was drafted again on a later visit
update enrollments set wait = jsonb_build_object('node', 'n_appr001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', now()),
                       vars = vars - 'approved'
where id = (select enr from fx);
set local role service_role;
insert into ids select 'visit1', pg_temp.save_at((select enr from fx), 2, 'Visit two.');
insert into ids select 'visit2', pg_temp.save_at((select enr from fx), 3, 'Visit three.');
reset role;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('visit1')) $$, 'AP001', null,
  'approve: a passed draft of an earlier visit is refused once a later visit has its own draft');
select lives_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('visit2')) $$, 'approve: the newest visit''s draft is approved');
reset role;

-- fix round 1 (EN450, review M6): an approval step that names a person is decided by that person or an owner or admin, never by anyone else
insert into workflows (client_id, name, draft) select (select a from fx), 'Named', '{}';
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, '{"nodes": [{"id": "n_draft01", "type": "action", "kind": "ai_draft", "params": {"name": "second", "mode": "outreach", "step": 2}},
                                       {"id": "n_appr001", "type": "approval", "approver": {"user_id": "44444444-4444-4444-4444-444444444444"}, "reviews": ["second", "second_subject"], "timeout_hours": 24, "on_timeout": []}]}'
  from workflows where name = 'Named';
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, wait, vars)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id, 'n_appr001',
         jsonb_build_object('node', 'n_appr001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', now()), '{}'
  from workflow_versions v join workflows w on w.id = v.workflow_id join contacts k on k.client_id = v.client_id and k.first_name = 'Maria'
  where w.name = 'Named';
set local role service_role;
insert into ids select 'named', pg_temp.save_at((select e.id from enrollments e join workflows w on w.id = e.workflow_id where w.name = 'Named'), 1, 'Named step.');
reset role;
set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('named')) $$, 'AP002', null,
  'approve: the run''s reviewer may not decide an approval that names someone else');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('named')) $$,
  'approve: the person the approval names decides it (staff who are not the run''s reviewers)');
reset role;

-- fix round 1 (EN450, review M8): a new revision of an approved lead's email takes the approval away and puts the lead back to review
set local role service_role;
insert into ids select 'redraft', pg_temp.save((select a from fx), (select l1 from fx), 1, null, 'passed', 'supported', 'A new first email.');
reset role;
select is(
  (select array[(c.approved_by is null)::text, (c.approved_at is null)::text, (c.superseded_by = pg_temp.id('redraft'))::text, l.state]
   from outreach_checks c join outbound_leads l on l.id = c.lead_id where c.id = pg_temp.id('passed_first')),
  array['true', 'true', 'true', 'ready'], 'a new revision of an approved first email clears its approval and the lead is back to review');
select is((select count(*)::int from audit_log where action = 'outreach.approval_cleared' and object_id = pg_temp.id('passed_first')::text), 1,
  'the cleared approval is in the audit log');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.outreach_draft_approve((select a from fx), pg_temp.id('redraft')) $$, 'the new revision can be approved');
reset role;
update outbound_leads set state = 'contacted' where id = (select l1 from fx);
set local role service_role;
select throws_ok($$ select pg_temp.save((select a from fx), (select l1 from fx), 1, null, 'passed', 'supported', 'Too late.') $$, '55000', null,
  'once the lead was emailed, its approved email is not drafted again');
reset role;

-- ---------------------------------------------------------------- a draft's model calls (fix round 1, EN450 I1; EN428 C11)
select is(
  (select array_agg(p.proname || ':' || has_function_privilege(r, p.oid, 'execute') order by p.proname, r)
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
   where p.proname in ('outreach_draft_calls', 'outreach_draft_call_take', 'outreach_draft_call_settle') and p.pronamespace = 'public'::regnamespace),
  array['outreach_draft_call_settle:false', 'outreach_draft_call_settle:false', 'outreach_draft_call_settle:true', 'outreach_draft_call_take:false',
        'outreach_draft_call_take:false', 'outreach_draft_call_take:true', 'outreach_draft_calls:false', 'outreach_draft_calls:false', 'outreach_draft_calls:true'],
  'the draft-call functions are the service role''s only');
set local role service_role;
insert into ids select 'call1', public.outreach_draft_call_take((select a from fx), (select l2 from fx), 3, null, null, null, 1);
select throws_ok($$ select public.outreach_draft_call_take((select a from fx), (select l2 from fx), 3, null, null, null, 1) $$, '55000', null,
  'a draft''s attempt 1 is taken once');
select throws_ok($$ select public.outreach_draft_call_take((select a from fx), (select l2 from fx), 3, null, null, null, 3) $$, '55000', null,
  'an attempt is the next one, never one ahead');
insert into ids select 'call2', public.outreach_draft_call_take((select a from fx), (select l2 from fx), 3, null, null, null, 2);
select throws_ok($$ select public.outreach_draft_call_take((select a from fx), (select l2 from fx), 3, null, null, null, 3) $$, '55000', null,
  'a draft makes at most 2 calls');
select lives_ok($$ select public.outreach_draft_call_take((select a from fx), (select l2 from fx), 2, null, null, null, 1) $$,
  'another step of the lead is another draft');
select lives_ok($$ select public.outreach_draft_call_take((select a from fx), (select l1 from fx), null, (select enr from fx), 'n_draft01', 1, 1) $$,
  'an engine step''s draft counts its own calls');
insert into ids select 'l2_check', pg_temp.save((select a from fx), (select l2 from fx), 3, null, 'refused', null);
select lives_ok($$ select public.outreach_draft_call_settle((select a from fx), pg_temp.id('call1'), 'refused', pg_temp.id('l2_check')) $$,
  'a call is settled with the revision its answer was saved as');
select throws_ok($$ select public.outreach_draft_call_settle((select a from fx), pg_temp.id('call1'), 'passed', null) $$, '55000', null, 'once');
select throws_ok($$ select public.outreach_draft_call_settle((select a from fx), pg_temp.id('call2'), 'refused', pg_temp.id('first')) $$, '55000', null,
  'never with another lead''s check');
select is(public.outreach_draft_calls((select a from fx), (select l2 from fx), 3, null, null, null),
  jsonb_build_array(jsonb_build_object('id', pg_temp.id('call1'), 'attempt', 1, 'outcome', 'refused', 'check_id', pg_temp.id('l2_check')),
                    jsonb_build_object('id', pg_temp.id('call2'), 'attempt', 2, 'outcome', null, 'check_id', null)),
  'the draft''s calls, by attempt, a lost outcome counted all the same');
select throws_ok($$ select public.outreach_draft_call_take((select c from fx), (select lc from fx), 1, null, null, null, 1) $$, 'OB001', null,
  'draft calls are Trifecta''s own account''s only');
reset role;
select throws_ok($$ insert into private.outreach_draft_calls (client_id, lead_id, step, attempt) values ((select a from fx), (select l2 from fx), 4, 3) $$, '23514', null,
  'the table itself refuses a third attempt');

-- ---------------------------------------------------------------- the generic approval refuses a prospecting email (EN428 C5)
reset role;
update enrollments set wait = jsonb_build_object('node', 'n_appr001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', '2026-10-26 12:00Z')
where id = (select enr from fx);
update enrollments set wait = jsonb_build_object('node', 'n_appr001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', '2026-10-26 12:00Z')
where id = (select enr_reply from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.enrollment_approve((select enr from fx), 'n_appr001', '2026-10-26 12:00Z', true, '{"second": "Anything at all."}') $$, 'OB025', null,
  'enrollment_approve refuses an approval of a prospecting email, with or without edits');
select lives_ok($$ select public.enrollment_approve((select enr_reply from fx), 'n_appr001', '2026-10-26 12:00Z', true, '{}') $$,
  'enrollment_approve still decides a reply draft''s approval');
reset role;

-- ---------------------------------------------------------------- win-back start (EN428 C17)
-- W's contacts: E1 emailable; E2 no consent; E3 revoked; E4 Do not disturb for email; E5 no address; E6 bounced; all match the filter.
-- Fix round 1 (EN450, review M2): E7 granted, then revoked (newest); E8 revoked, then granted (newest)
insert into contacts (client_id, first_name, email) select (select w from fx), 'E' || g, case when g = 5 then null else 'e' || g || '@example.test' end from generate_series(1, 8) g;
insert into consents (client_id, contact_id, channel, purpose, status, source)
  select client_id, id, 'email', 'marketing', case first_name when 'E3' then 'revoked' else 'granted' end, 'import' from contacts
  where client_id = (select w from fx) and first_name not in ('E2', 'E7', 'E8');
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select k.client_id, k.id, 'email', 'marketing', v.status, 'import', now() - v.age
  from contacts k join (values ('E7', 'granted', interval '2 days'), ('E7', 'revoked', interval '1 day'),
                               ('E8', 'revoked', interval '2 days'), ('E8', 'granted', interval '1 day')) v (n, status, age) on v.n = k.first_name
  where k.client_id = (select w from fx);
insert into contact_dnd (client_id, contact_id, channel, source) select client_id, id, 'email', 'manual' from contacts where client_id = (select w from fx) and first_name = 'E4';
insert into private.email_suppressions (client_id, email_sha256, source) select client_id, private.email_hash(email), 'bounce' from contacts where client_id = (select w from fx) and first_name = 'E6';
select is(
  (select array_agg(has_function_privilege(r, 'public.winback_start(bigint, text, text, jsonb, text[], jsonb, uuid)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'winback_start is the service role''s only');
set local role service_role;
insert into ids select 'winback', (public.winback_start((select w from fx), 'winback_2', 'Win-back, 2 emails',
  '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}', array['google'],
  '{"all": []}', '11111111-1111-1111-1111-111111111111') ->> 'workflow_id')::bigint;
reset role;
select is(
  (select array[w.enabled::text, w.trigger_kinds::text, v.version::text, v.needs::text, w.name, (v.published_by = w.created_by)::text]
   from workflows w join workflow_versions v on v.id = w.current_version_id where w.id = pg_temp.id('winback')),
  array['true', '{manual}', '1', '{google}', 'Win-back, 2 emails', 'true'], 'win-back: the template is copied into a workflow of its own, published and on');
select is(
  (select array_agg(k.first_name order by k.first_name) from private.automation_events a join contacts k on k.id = a.contact_id
   where a.client_id = (select w from fx) and a.kind = 'manual' and a.payload #>> '{match,workflow_id}' = pg_temp.id('winback')::text
     and a.created_at >= (select enabled_at from workflows where id = pg_temp.id('winback'))),
  array['E1', 'E8'], 'win-back enrols only the emailable contacts: an address, the newest email marketing consent granted, no Do not disturb, no bounce');
select is((select total from enrollment_jobs where workflow_id = pg_temp.id('winback')), 2, 'win-back: one bulk start, with its count');
-- fix round 1 (EN450, review M5): while it runs, a second start of the same template (a double submit) answers it and makes nothing
set local role service_role;
select is(public.winback_start((select w from fx), 'winback_2', 'Win-back, 2 emails',
  '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}', array['google'],
  '{"all": []}', '11111111-1111-1111-1111-111111111111') - 'started_at', jsonb_build_object('workflow_id', pg_temp.id('winback'), 'enrolled', 2, 'running', true),
  'win-back: a second start while the first runs answers the first (R6b-4 fix round 1: with the day it started)');
reset role;
select is((select count(*)::int from workflows where client_id = (select w from fx) and name = 'Win-back, 2 emails'), 1, 'and makes no second workflow');
update workflows set enabled = false where id = pg_temp.id('winback');
set local role service_role;
select isnt((public.winback_start((select w from fx), 'winback_2', 'Win-back, 2 emails',
  '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}', array['google'],
  '{"all": []}', null) ->> 'workflow_id')::bigint, pg_temp.id('winback'), 'once the first is switched off, the template starts again');
set local role service_role;
select throws_ok($$ select public.winback_start((select x from fx), 'winback_2', 'W', '{"triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}}',
                    '{}', '{"all": []}', null) $$, 'PL001', null, 'win-back needs the campaigns module');
update consents set status = 'revoked' where client_id = (select w from fx);
select throws_ok($$ select public.winback_start((select w from fx), 'winback_other', 'W', '{"triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}}',
                    '{}', '{"all": []}', null) $$, 'WF008', null, 'win-back with nobody to email starts nothing');
select throws_ok($$ select public.winback_start((select w from fx), 'winback_other', 'W', '{"triggers": [{"id": "t_new0001", "kind": "contact.created", "params": {}}], "settings": {"subject": "contact"}}',
                    '{}', '{"all": []}', null) $$, '22023', null, 'win-back needs a template started from a contact');
reset role;

select * from finish();
rollback;
