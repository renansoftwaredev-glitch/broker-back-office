begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(90);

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

-- Workflow and run functions for people (Task 4). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   S0 = staff of agency 1 (no assignment)
-- M2 = owner of agency 2. Client A (agency 1, America/Chicago) and C (agency 2), both back-dated one day (EF10).
-- Workflows of A: w (a tag trigger, steps n_keep01 and n_gone01, never published), wdel (deleted, with a version), wm (a manual
-- trigger), ws (a daily schedule), wbad (no trigger). Contacts k, k2, k3 of A and kc of C. Runs r1, r2, r3 are made on w's version 1.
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
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select id, case name when 'agency-1' then 'A' else 'C' end, 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name)
  select c.id, v.n from clients c join (values ('A', 'k'), ('A', 'k2'), ('A', 'k3'), ('C', 'kc')) v (c, n) on v.c = c.name;
insert into workflows (client_id, name, draft)
  select c.id, v.n, v.d::jsonb
  from clients c
  join (values
    ('w', '{"schema": 1, "triggers": [{"id": "t_tagvip1", "kind": "contact.tag_added", "params": {"tag": "vip"}}], "settings": {"subject": "contact"}, "goals": [],
            "nodes": [{"id": "n_keep01", "type": "action", "kind": "add_tag", "params": {"tag": "kept"}},
                      {"id": "n_gone01", "type": "action", "kind": "add_tag", "params": {"tag": "gone"}}]}'),
    ('wdel', '{"schema": 1, "triggers": [{"id": "t_tagvip1", "kind": "contact.tag_added", "params": {}}], "nodes": []}'),
    ('wm', '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [],
             "nodes": [{"id": "n_exit0001", "type": "exit"}]}'),
    ('ws', '{"schema": 1, "triggers": [{"id": "t_daily001", "kind": "schedule", "params": {"daily_at": "07:00"}}], "settings": {"subject": "client"},
             "goals": [], "nodes": [{"id": "n_exit0001", "type": "exit"}]}'),
    ('wbad', '{"schema": 1, "triggers": [], "nodes": []}')) v (n, d) on c.name = 'A';
-- wdel has a version and was deleted while off (Task 78)
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, draft from workflows where name = 'wdel';
update workflows w set current_version_id = v.id, deleted_at = now()
  from workflow_versions v where v.workflow_id = w.id and w.name = 'wdel';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from workflows where name = 'w') as w,
  (select id from workflows where name = 'wdel') as wdel,
  (select id from workflows where name = 'wm') as wm,
  (select id from workflows where name = 'ws') as ws,
  (select id from workflows where name = 'wbad') as wbad,
  (select id from contacts where first_name = 'k') as k,
  (select id from contacts where first_name = 'k2') as k2,
  (select id from contacts where first_name = 'k3') as k3,
  (select id from contacts where first_name = 'kc') as kc,
  null::bigint as r1, null::bigint as r2, null::bigint as r3;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- staff S (assigned to A, MFA done)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select throws_ok($$select workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), '{}')$$, 'CR007', null, 'staff cannot publish');
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'CR007', null, 'staff cannot switch a workflow on');
select throws_ok($$select workflow_move_runs((select w from fx), false)$$, 'CR007', null, 'staff cannot move runs');

-- ---------------------------------------------------------------- staff S0 (no assignment, MFA done)
reset role;
set local request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","session_id":"77777777-7777-7777-7777-777777777777","aal":"aal2"}';
set local role authenticated;

select throws_ok($$select workflow_restore_version((select w from fx), 1)$$, '42501', null, 'staff not assigned to the client reach nothing');
select throws_ok($$select enrollment_start_manual((select wm from fx), (select k from fx))$$, '42501', null, 'nor start a run there');

-- ---------------------------------------------------------------- admin D, then M without MFA
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;

select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'WF003', null, 'a workflow with no version cannot be switched on');
select is(workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), array['email_provider']), 1, 'the first publish makes version 1');
select throws_ok($$select workflow_publish((select w from fx), '2000-01-01', '{}')$$, 'WF001', null, 'a draft changed since it was checked is not published');
select is((select definition from workflow_versions where workflow_id = (select w from fx) and version = 1), (select draft from workflows where id = (select w from fx)), 'the version is the draft as it was');
select is((select row(needs, published_by)::text from workflow_versions where workflow_id = (select w from fx) and version = 1),
  '({email_provider},55555555-5555-5555-5555-555555555555)', 'the version keeps what it needs and who published it');
select is((select row(trigger_kinds, next_fire_at is null, enabled, current_version_id = (select id from workflow_versions where workflow_id = w.id and version = 1))::text
           from workflows w where id = (select w from fx)),
  '({contact.tag_added},t,f,t)', 'publishing sets the current version and its trigger kinds and leaves the workflow off');
select throws_ok($$update workflow_versions set definition = '{}'$$, '42501', null, 'versions are immutable');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, '42501', null, 'an owner without MFA reaches nothing');

reset role;  -- superuser read
select is((select action || ':' || object_id || ':' || after::text || ':' || actor_user_id from audit_log order by id desc limit 1),
  'workflow.published:' || (select w from fx) || ':{"version": 1}:55555555-5555-5555-5555-555555555555', 'publishing is audited with the version number');

-- three runs on version 1: r1 at a step version 2 keeps (its last lease expired), r2 at a step it drops (waiting two days),
-- r3 held by the engine
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at, locked_until)
  select f.a, f.w, v.id, k.id, 'contact', k.id, x.n, now() + x.wake, now() + x.lock
  from fx f
  join workflow_versions v on v.workflow_id = f.w and v.version = 1
  join (values ('k', 'n_keep01', interval '0', interval '-1 minute'), ('k2', 'n_gone01', interval '2 days', null), ('k3', 'n_keep01', interval '0', interval '1 minute'))
    x (who, n, wake, lock) on true
  join contacts k on k.first_name = x.who;
update fx set r1 = (select e.id from enrollments e where e.contact_id = fx.k),
              r2 = (select e.id from enrollments e where e.contact_id = fx.k2),
              r3 = (select e.id from enrollments e where e.contact_id = fx.k3);

-- ---------------------------------------------------------------- staff S (assigned; EF26)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select lives_ok($$select workflow_restore_version((select w from fx), 1)$$, 'staff can restore a version into the draft');

-- ---------------------------------------------------------------- admin D: on and off
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;

select lives_ok($$select workflow_set_enabled((select w from fx), true)$$, 'an admin switches it on');
reset role;  -- superuser read
select is((select action || ':' || object_id from audit_log order by id desc limit 1), 'workflow.enabled:' || (select w from fx), 'switching on is audited');
set local role authenticated;
select lives_ok($$select workflow_set_enabled((select w from fx), false)$$, 'and off');
select is((select array_agg(distinct status || ':' || error_code) from enrollments where workflow_id = (select w from fx)), array['paused:WORKFLOW_OFF'], 'switching off pauses its active runs');
select is((select count(*) from enrollment_events where kind = 'paused' and reason_code = 'WORKFLOW_OFF' and version = 1
             and actor_user_id = '55555555-5555-5555-5555-555555555555'),
  3::bigint, 'each paused run gets an event naming who switched it off');
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'a run paused because its workflow is off is not retried');
reset role;  -- superuser read
select is((select action || ':' || object_id from audit_log order by id desc limit 1), 'workflow.disabled:' || (select w from fx), 'switching off is audited');
set local role authenticated;
select lives_ok($$select workflow_set_enabled((select w from fx), true)$$, 'switched on again');
select is((select array_agg(distinct status) from enrollments where workflow_id = (select w from fx)), array['active'], 'switching on resumes them');
select is(array[(select next_run_at - now() from enrollments where id = (select r1 from fx)), (select next_run_at - now() from enrollments where id = (select r2 from fx)),
                 (select next_run_at - now() from enrollments where id = (select r3 from fx))],
  array[interval '0', interval '2 days', interval '0'], 'a resumed run keeps a later wake-up time, others are due now (EN18)');

-- ---------------------------------------------------------------- version 2 without n_gone01: moving runs
update workflows set draft = jsonb_set(draft, '{nodes}', '[{"id": "n_keep01", "type": "action", "kind": "add_tag", "params": {"tag": "kept"}}]')
  where id = (select w from fx);
select is(workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), '{}'), 2, 'the next publish makes version 2');
select is(workflow_move_runs((select w from fx), false), 1, 'the preview counts only runs at a step that still exists');
select is((select count(*) from enrollments e join workflow_versions v on v.id = e.version_id where v.version = 1), 3::bigint, 'the preview moves nothing');
select is(workflow_move_runs((select w from fx), true), 1, 'moving applies to the same runs');
select is((select count(*) from enrollment_events where kind = 'moved'), 1::bigint, 'each moved run gets an event');
select is(array(select v.version from fx f, unnest(array[f.r1, f.r2, f.r3]) with ordinality r (id, n)
                 join enrollments e on e.id = r.id join workflow_versions v on v.id = e.version_id order by r.n),
  array[2, 1, 1], 'r1 moves to version 2; r2''s step is gone and r3 is held by the engine, so both stay on version 1');
select ok((select locked_until is null from enrollments where id = (select r1 from fx)),
  'a moved run''s old lease is cleared, so an engine save from before the move is refused as stale');
select is((select version || ':' || node_id || ':' || actor_user_id from enrollment_events where kind = 'moved'),
  '2:n_keep01:55555555-5555-5555-5555-555555555555', 'the moved event names the new version and who moved it');
reset role;  -- superuser read
select is((select action || ':' || after::text from audit_log order by id desc limit 1), 'workflow.runs_moved:{"runs": 1}', 'moving runs is audited with the count');
set local role authenticated;
select is(workflow_move_runs((select w from fx), true), 0, 'a run already on the current version is not moved again');

-- restoring
select lives_ok($$select workflow_restore_version((select w from fx), 1)$$, 'an admin restores version 1');
select is((select draft from workflows where id = (select w from fx)), (select definition from workflow_versions where workflow_id = (select w from fx) and version = 1),
  'the draft is version 1 again');
select throws_ok($$select workflow_restore_version((select w from fx), 9)$$, '23503', null, 'a version that does not exist is refused');

-- ---------------------------------------------------------------- retry, skip and remove
reset role;
update enrollments set status = 'failed', error_code = 'WEBHOOK_HTTP_500', visit_no = 4, attempt = 3, first_failed_at = now() where id = (select r1 from fx);
set local request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","session_id":"77777777-7777-7777-7777-777777777777","aal":"aal2"}';
set local role authenticated;
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'staff retry changes nothing');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'assigned staff cannot retry either');
select is(enrollment_remove(array[(select r2 from fx)]), 0, 'nor remove');

-- M2, owner of agency 2 (MFA done): client A is out of reach
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'an owner of another agency retries none of A''s runs');
select is(enrollment_skip(array[(select r1 from fx)]), 0, 'skips none');
select is(enrollment_remove(array[(select r1 from fx), (select r2 from fx)]), 0, 'and removes none');
select throws_ok($$select workflow_publish((select w from fx), now(), '{}')$$, '42501', null, 'nor publishes A''s workflow');
select throws_ok($$select workflow_set_enabled((select w from fx), false)$$, '42501', null, 'nor switches it');
select throws_ok($$select workflow_move_runs((select w from fx), true)$$, '42501', null, 'nor moves its runs');
select throws_ok($$select workflow_restore_version((select w from fx), 1)$$, '42501', null, 'nor restores a version');
select throws_ok($$select enrollment_start_manual((select wm from fx), (select k from fx))$$, '42501', null, 'nor starts a run');

-- M, owner of agency 1, without MFA (aal1)
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'an owner without MFA retries nothing');
select is(enrollment_skip(array[(select r1 from fx)]), 0, 'skips nothing');
select is(enrollment_remove(array[(select r1 from fx), (select r2 from fx)]), 0, 'and removes nothing');

reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is(enrollment_retry(array[(select r1 from fx)]), 1, 'an admin retries a failed run');
select is((select row(status, visit_no, error_code, attempt)::text from enrollments where id = (select r1 from fx)), '(active,5,,0)', 'a retry is a new visit with the error cleared');
select is((select first_failed_at is null and next_run_at = now() from enrollments where id = (select r1 from fx)), true, 'and is due now');
select is((select count(*) from enrollment_events where enrollment_id = (select r1 from fx) and kind = 'retried' and actor_user_id = '55555555-5555-5555-5555-555555555555'),
  1::bigint, 'the retry is in the run''s history with who did it');
reset role;  -- superuser read
select is((select action || ':' || after::text from audit_log order by id desc limit 1), 'runs.retried:{"runs": 1}', 'retrying is audited with the count');
update enrollments set status = 'paused', error_code = 'LOOP_GUARD' where id = (select r1 from fx);
set local role authenticated;
select is(enrollment_skip(array[(select r1 from fx), (select r2 from fx)]), 1, 'an admin skips the paused run; the active one is ignored');
select is((select wait || jsonb_build_object('status', status, 'visit_no', visit_no) from enrollments where id = (select r1 from fx)),
  '{"skip": true, "status": "active", "visit_no": 6}'::jsonb, 'a skip resumes the run as a new visit and tells the executor to step past the node');
select is((select count(*) from enrollment_events where enrollment_id = (select r1 from fx) and kind = 'skipped'), 1::bigint, 'the skip is in the history');
select is(enrollment_remove(array[(select r2 from fx)]), 1, 'an admin removes a run');
select is((select status || ':' || error_code from enrollments where id = (select r2 from fx)), 'exited:REMOVED', 'a removed run ends as exited');
select isnt_empty($$select 1 from enrollment_events where enrollment_id = (select r2 from fx)$$, 'its history stays');
select is(enrollment_remove(array[(select r2 from fx)]), 0, 'a run that has ended is not removed again');

-- a failed run retried while its workflow is off waits for it to be switched on
select lives_ok($$select workflow_set_enabled((select w from fx), false)$$, 'switched off');
reset role;
update enrollments set status = 'failed', error_code = 'TRANSIENT' where id = (select r3 from fx);
set local role authenticated;
select is(enrollment_retry(array[(select r3 from fx)]), 1, 'an admin retries a failed run of a workflow that is off');
select is((select status || ':' || error_code from enrollments where id = (select r3 from fx)), 'paused:WORKFLOW_OFF', 'it waits, paused, until the workflow is on');
select lives_ok($$select workflow_set_enabled((select w from fx), true)$$, 'switched on');

-- ---------------------------------------------------------------- manual start
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select enrollment_start_manual((select w from fx), (select k from fx))$$, 'WF004', null, 'a manual start needs a workflow that is on with a manual trigger');

reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select workflow_publish((select wm from fx), (select updated_at from workflows where id = (select wm from fx)), '{}')$$, 'an admin publishes the manual workflow');
select throws_ok($$select enrollment_start_manual((select wm from fx), (select k from fx))$$, 'WF004', null, 'a manual workflow that is off cannot be started');
select lives_ok($$select workflow_set_enabled((select wm from fx), true)$$, 'and switches it on');

reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select enrollment_start_manual((select wm from fx), (select k from fx))$$, 'staff with access start a run by hand');
select throws_ok($$select enrollment_start_manual((select wm from fx), (select kc from fx))$$, '23503', null, 'a contact of another client is refused');
reset role;  -- superuser read
select is((select row(kind, source, subject_type, subject_id = f.k, contact_id = f.k, payload = jsonb_build_object('match', jsonb_build_object('workflow_id', f.wm), 'actor', '44444444-4444-4444-4444-444444444444'), processed_at is null)::text
           from private.automation_events, fx f where kind = 'manual'),
  '(manual,user,contact,t,t,t,t)', 'a manual start queues one manual event naming its workflow and who started it');
select is((select action || ':' || object_id || ':' || after::text from audit_log order by id desc limit 1),
  'runs.started:' || (select wm from fx) || ':{"contact_id": ' || (select k from fx) || '}', 'a manual start is audited');

-- ---------------------------------------------------------------- deleted, unpublishable and scheduled workflows (D)
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_set_enabled((select wdel from fx), true)$$, 'WF007', null, 'a deleted workflow cannot be switched on');
select throws_ok($$select workflow_publish((select wbad from fx), (select updated_at from workflows where id = (select wbad from fx)), '{}')$$, 'WF002', null,
  'a draft without a trigger is not published');
update workflows set draft = '{"schema": 1, "triggers": [{"id": "t_daily001", "kind": "schedule", "params": {"daily_at": "7am"}}], "nodes": []}' where id = (select wbad from fx);
select throws_ok($$select workflow_publish((select wbad from fx), (select updated_at from workflows where id = (select wbad from fx)), '{}')$$, 'WF002', null,
  'a schedule the database cannot read is not published');
select is(workflow_publish((select ws from fx), (select updated_at from workflows where id = (select ws from fx)), '{}'), 1, 'a scheduled workflow is published');
reset role;  -- superuser read
select is((select row(trigger_kinds, next_fire_at = private.next_fire('{"daily_at": "07:00"}', 'America/Chicago', now()))::text from workflows where id = (select ws from fx)),
  '({schedule},t)', 'its next fire is the next 07:00 in the client''s time zone');

-- ---------------------------------------------------------------- recurring times (Task 74)
select is(private.next_fire('{"weekdays": [2], "at": "09:00"}', 'America/Chicago', '2026-10-14 15:00Z'), '2026-10-20 14:00:00+00', 'weekdays: from a Wednesday, the next Tuesday 09:00 local');
select is(private.next_fire('{"month_days": [15], "at": "09:00"}', 'America/Chicago', '2026-10-15 15:00Z'), '2026-11-15 15:00:00+00', 'month days: after 09:00 on the 15th, the 15th of next month (CST)');
select is(private.next_fire('{"weekdays": [1], "at": "09:00"}', 'America/Chicago', '2026-03-07 15:00Z'), '2026-03-09 14:00:00+00', 'weekdays across spring-forward keep 09:00 local');
select is(private.next_fire('{"daily_at": "09:00"}', 'America/Chicago', '2026-10-14 14:00Z'), '2026-10-15 14:00:00+00', 'daily: strictly after, so exactly 09:00 gives tomorrow');
select is(private.next_fire('{"monthly_day": 1, "at": "00:30"}', 'America/Chicago', '2026-10-31 12:00Z'), '2026-11-01 05:30:00+00', 'monthly: 00:30 on the fall-back day is still daylight time');
select throws_ok($$select private.next_fire('{"weekdays": [7], "at": "09:00"}', 'America/Chicago', now())$$, '22023', null, 'a weekday is 0 to 6');
select ok(not has_function_privilege('authenticated', 'public.engine_next_fire(bigint,jsonb,text,timestamptz)', 'execute'), 'engine_next_fire is for the service role only');
select ok(has_function_privilege('service_role', 'public.engine_next_fire(bigint,jsonb,text,timestamptz)', 'execute')
          and not has_function_privilege('anon', 'public.engine_next_fire(bigint,jsonb,text,timestamptz)', 'execute')
          and (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.engine_next_fire(bigint,jsonb,text,timestamptz)'::regprocedure),
  'the service role calls it through a definer (it cannot use schema private)');

-- catalog
select is((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('workflow_publish','workflow_set_enabled','workflow_restore_version','workflow_move_runs','enrollment_retry','enrollment_skip','enrollment_remove','enrollment_start_manual') and prosecdef and proconfig @> array['search_path=""'] and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')), 8::bigint, 'the eight functions are definers callable by authenticated only');

select * from finish();
rollback;
