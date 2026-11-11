begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(9);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 92-8. C20 (Task 32 review M1): the approver's task closes wherever the run leaves its approval wait (it ends, moves on, or a
-- person's Skip replaces the wait), and only that run's task; a hold or a re-arm keeps it open. C114: a rate-limit hold starts the retry
-- ladder's 72-hour total (first_failed_at), as a transient one does.
-- Fixtures (superuser; rolled back at the end), the client back-dated one day (EF10): M owner of agency 1 (client A).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into contacts (client_id, first_name) select c.id, v.n from clients c join (values ('Ana'), ('Ben'), ('Cal'), ('Dee'), ('Eve'), ('Fay')) v (n) on true;

insert into workflows (client_id, name, draft, enabled) select id, 'Replies', '{}', true from clients;
insert into workflow_versions (client_id, workflow_id, version, definition)
select w.client_id, w.id, 1, jsonb_build_object(
  'schema', 1, 'triggers', '[{"id": "t_manual01", "kind": "manual", "params": {}}]'::jsonb, 'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb,
  'nodes', '[{"id": "n_appr0001", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": [], "timeout_hours": 72, "on_timeout": []},
             {"id": "n_tag00001", "type": "action", "kind": "add_tag", "params": {"tag": "after"}}]'::jsonb)
from workflows w;
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id;

-- a run waiting at the approval, as the executor leaves it, with the approver's task
create function pg_temp.waiting(p_contact text) returns bigint language sql as $$
  with run as (
    insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, wait)
    select w.client_id, w.id, w.current_version_id, k.id, 'contact', k.id, 'n_appr0001', 4, now() + interval '1 day',
           jsonb_build_object('node', 'n_appr0001', 'event', 'approval.decided', 'timeout_at', now() + interval '1 day', 'since', now())
    from workflows w join contacts k on k.client_id = w.client_id
    where k.first_name = p_contact
    returning id, client_id)
  insert into tasks (client_id, title, engine_key) select client_id, 'Approve a message', 'approval:' || id || ':4' from run returning (select id from run);
$$;
create function pg_temp.open(p_run bigint) returns boolean language sql as $$
  select done_at is null from tasks where engine_key = 'approval:' || p_run || ':4';
$$;
create temp table fx as
select pg_temp.waiting('Ana') as removed, pg_temp.waiting('Ben') as moved, pg_temp.waiting('Cal') as ended, pg_temp.waiting('Dee') as skipped,
       pg_temp.waiting('Eve') as held, pg_temp.waiting('Fay') as other;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ---------------------------------------------------------------- C20

-- a person's Remove, fired by a member (the trigger is a definer: a member cannot write tasks of other runs or private)
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(enrollment_remove(array[(select removed from fx)]), 1, 'an owner removes a run waiting for approval');
reset role;
select is(pg_temp.open((select removed from fx)), false, 'its approver''s task is closed');

-- the engine moves a run on (a goal's go_to), or ends it (a reply, a goal's exit, REVIEW_GONE)
update enrollments set node_id = 'n_tag00001', visit_no = 5, wait = '{}' where id = (select moved from fx);
select is(pg_temp.open((select moved from fx)), false, 'a run moved to another step closes its task');
update enrollments set status = 'exited', error_code = 'REPLIED', ended_at = now() where id = (select ended from fx);
select is(pg_temp.open((select ended from fx)), false, 'a run that ends closes its task');

-- a person's Skip replaces the wait
update enrollments set status = 'failed', error_code = 'TRANSIENT' where id = (select skipped from fx);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(enrollment_skip(array[(select skipped from fx)]), 1, 'an owner skips a failed run at its approval');
reset role;
select is(pg_temp.open((select skipped from fx)), false, 'its task is closed');

-- a hold (a closed day) and a re-arm keep the wait: the approval can still be decided, so the task stays open
update enrollments set locked_until = clock_timestamp() + interval '120 seconds' where id = (select held from fx);
select engine_hold(e.client_id, e.id, e.locked_until, now() + interval '1 hour', 'CLOSED_DAY', '{}', 0) from enrollments e where e.id = (select held from fx);
update enrollments set visit_no = 6, next_run_at = now() + interval '1 day' where id = (select held from fx);
select is(array[pg_temp.open((select held from fx)), pg_temp.open((select other from fx))], array[true, true],
  'a held or re-armed run keeps its task, and no other run''s task is touched');

-- ---------------------------------------------------------------- C114

update enrollments set locked_until = clock_timestamp() + interval '120 seconds', first_failed_at = null where id = (select other from fx);
select engine_hold(e.client_id, e.id, e.locked_until, now() + interval '72 hours', 'RATE_LIMIT', '{}', 1) from enrollments e where e.id = (select other from fx);
select isnt((select first_failed_at from enrollments where id = (select other from fx)), null, 'a rate-limit hold starts the 72-hour total');
update enrollments set locked_until = clock_timestamp() + interval '120 seconds', first_failed_at = now() - interval '2 days' where id = (select other from fx);
select engine_hold(e.client_id, e.id, e.locked_until, now() + interval '72 hours', 'RATE_LIMIT', '{}', 2) from enrollments e where e.id = (select other from fx);
select ok((select first_failed_at < now() - interval '1 day' from enrollments where id = (select other from fx)), 'and keeps the first failure''s time');

select * from finish();
rollback;
