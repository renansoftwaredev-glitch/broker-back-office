begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(27);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 32: the approval step. A run waiting at an approval is decided with enrollment_approve: by an owner or admin of the client for an
-- owner-or-admin approval, or by the person the step names; edits only on the drafts the step reviews, each at most 1,600 characters with
-- no control characters; one decision per wait; audited. approvals_waiting lists what the caller can decide.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10): M owner, D admin, S staff assigned to A, all of
-- agency 1; M2 owner of agency 2 (client C).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name) select c.id, v.n from clients c join (values ('Ana'), ('Ben'), ('Cal'), ('Dee'), ('Eve')) v (n) on true where c.name = 'A';

-- one workflow of A whose version holds two approvals: n_appr0001 (owners and admins) and n_appr0002 (names S); both review "reply"
insert into workflows (client_id, name, draft) select id, 'Replies', '{}' from clients where name = 'A';
insert into workflow_versions (client_id, workflow_id, version, definition)
select w.client_id, w.id, 1, jsonb_build_object(
  'schema', 1, 'triggers', '[{"id": "t_manual01", "kind": "manual", "params": {}}]'::jsonb, 'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb,
  'nodes', '[{"id": "n_appr0001", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": ["reply"], "timeout_hours": 72, "on_timeout": []},
             {"id": "n_appr0002", "type": "approval", "approver": {"user_id": "44444444-4444-4444-4444-444444444444"}, "reviews": ["reply"], "timeout_hours": 72, "on_timeout": []}]'::jsonb)
from workflows w where w.name = 'Replies';

-- a run waiting at an approval, as the executor leaves it
create function pg_temp.waiting(p_node text, p_contact text, p_timeout interval default interval '1 day') returns bigint language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, wait, vars)
  select w.client_id, w.id, v.id, k.id, 'contact', k.id, p_node, 4, now() + p_timeout,
         jsonb_build_object('node', p_node, 'event', 'approval.decided', 'timeout_at', now() + p_timeout, 'since', now()),
         '{"draft_reply": "Thanks for the kind words!"}'
  from workflows w
  join workflow_versions v on v.workflow_id = w.id
  join contacts k on k.client_id = w.client_id
  where w.name = 'Replies' and k.first_name = p_contact
  returning id;
$$;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       pg_temp.waiting('n_appr0001', 'Ana') as r1, pg_temp.waiting('n_appr0002', 'Ben') as r2,
       pg_temp.waiting('n_appr0001', 'Cal', interval '-1 minute') as r3, pg_temp.waiting('n_appr0001', 'Dee') as r4, pg_temp.waiting('n_appr0002', 'Eve') as r5;
grant select on fx to authenticated, service_role;
insert into tasks (client_id, title, engine_key) select a, 'Approve a message for Ana', 'approval:' || r1 || ':3' from fx;

create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.long_text() returns jsonb language sql as $$ select jsonb_build_object('reply', repeat('a', 1601)); $$;
grant execute on function pg_temp.long_text() to authenticated;

-- ---------------------------------------------------------------- who decides

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, '{}')$$, 'CR007', null, 'staff cannot approve an owner-or-admin approval');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, '{}')$$, '42501', null, 'another agency cannot');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, '{}')$$, '42501', null, 'a session without MFA cannot');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select enrollment_approve((select r2 from fx), 'n_appr0002', now(), true, '{}')$$, 'AP002', null, 'an owner cannot decide an approval that names someone else');

-- ---------------------------------------------------------------- what an edit may be

select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, '{"subject": "Hi"}')$$, 'AP003', null, 'an edit outside the reviewed keys is refused');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, pg_temp.long_text())$$, 'AP004', null, 'an edit over 1,600 characters is refused');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, jsonb_build_object('reply', 'Hi' || chr(7)))$$, 'AP004', null, 'an edit with a control character is refused');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, '{"reply": "   "}')$$, 'AP004', null, 'an empty edit is refused');
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0002', now(), true, '{}')$$, 'AP001', null, 'a step the run is not waiting at is refused');
select throws_ok($$select enrollment_approve((select r3 from fx), 'n_appr0001', now(), true, '{}')$$, 'AP001', null, 'an approval whose time ran out is refused');
-- I1: the page names the wait it read (its `since`); a page left open from an earlier visit of the step decides nothing
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now() - interval '1 day', true, '{}')$$, 'AP001', null,
  'a decision for an earlier visit is refused');

-- ---------------------------------------------------------------- what the caller can decide

select is((select array_agg(enrollment_id order by enrollment_id) from approvals_waiting((select a from fx))), array[(select r1 from fx), (select r4 from fx)],
  'an owner sees the owner-or-admin approvals still in time, not one naming someone else');
select is((select drafts ->> 'reply' from approvals_waiting() where enrollment_id = (select r1 from fx)), 'Thanks for the kind words!', 'with the draft to read');

-- ---------------------------------------------------------------- an approval

select lives_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), true, jsonb_build_object('reply', 'Thanks so much for the kind words!' || chr(10) || 'Ana'))$$,
  'an owner approves with an edit');
reset role;
select is((select vars ->> 'draft_reply' from enrollments where id = (select r1 from fx)), 'Thanks so much for the kind words!' || chr(10) || 'Ana', 'the edit replaces the draft');
select is((select vars #>> '{approved,reply}' from enrollments where id = (select r1 from fx)), 'Thanks so much for the kind words!' || chr(10) || 'Ana',
  'and is recorded as the approved text');
select is((select (wait ->> 'fired') || ':' || (next_run_at <= now()) || ':' || (locked_until is null) from enrollments where id = (select r1 from fx)), 'approval.decided:true:true',
  'the run is due now, its wait marked decided');
select is((select kind || ':' || actor_user_id || ':' || detail::text from enrollment_events where enrollment_id = (select r1 from fx)),
  'approved:11111111-1111-1111-1111-111111111111:{"edited": 1}', 'the history names who approved, counts the drafts changed, and keeps no text');
select is((select count(*)::int from audit_log where action = 'runs.approved' and object_id = (select r1 from fx)::text and actor_user_id = '11111111-1111-1111-1111-111111111111'), 1,
  'the approval is audited');
select isnt((select done_at from tasks where engine_key = 'approval:' || (select r1 from fx) || ':3'), null, 'the approver''s task is done');
set local role authenticated;
select throws_ok($$select enrollment_approve((select r1 from fx), 'n_appr0001', now(), false, '{}')$$, 'AP001', null, 'a second decision is refused');

-- ---------------------------------------------------------------- the named approver

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array_agg(enrollment_id order by enrollment_id) from approvals_waiting(null)), array[(select r2 from fx), (select r5 from fx)], 'staff see only the approvals that name them');
select lives_ok($$select enrollment_approve((select r2 from fx), 'n_appr0002', now(), false, '{}')$$, 'a named approver can');
-- M5: once they no longer work on the client, the person the step names cannot decide it (the run times out into the owner's task)
reset role;
delete from client_assignments where user_id = '44444444-4444-4444-4444-444444444444';
set local role authenticated;
select throws_ok($$select enrollment_approve((select r5 from fx), 'n_appr0002', now(), true, '{}')$$, '42501', null, 'a named approver who left the client cannot');
reset role;
select is((select (wait ->> 'stop') || ':' || coalesce(vars ->> 'approved', 'none') from enrollments where id = (select r2 from fx)), 'REJECTED:none',
  'a rejection ends the run at its next step and approves nothing');

-- ---------------------------------------------------------------- M2: the client's owner gets a timed-out approval's task

set local role service_role;
select is(engine_client_owner((select a from fx)), '11111111-1111-1111-1111-111111111111'::uuid, 'the client''s owner is the agency''s owner');
reset role;

-- ---------------------------------------------------------------- a client in Deleted

update clients set deleted_at = now(), deleted_from_status = status where id = (select a from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select enrollment_approve((select r4 from fx), 'n_appr0001', now(), true, '{}')$$, '42501', null, 'an approval of a client in Deleted cannot be decided');
reset role;

select * from finish();
rollback;
