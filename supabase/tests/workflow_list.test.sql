begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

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

-- The workflow list's counts and the builder's step counts (Task 13). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2. Client A (agency 1) and C (agency 2).
-- Workflow w1 of A: r1 active and due, r2 active and waiting a day, r3 failed, r4 completed 10 minutes ago, and a test run.
-- Workflow w2 of A has no runs. Workflow wc of C has one failed run. Run history of w1: r1 and r2 at n_a, r2 held twice there, r3 failed
-- at n_b, r1 held at n_b 40 days ago (outside the 30 days), and a test run's line at n_a.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select id, case name when 'agency-1' then 'A' else 'C' end, 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name)
  select c.id, v.n from clients c join (values ('A', 'k1'), ('A', 'k2'), ('A', 'k3'), ('A', 'k4'), ('A', 'k5'), ('C', 'kc')) v (c, n) on v.c = c.name;
insert into workflows (client_id, name, draft)
  select c.id, v.n, '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "nodes": []}'::jsonb
  from clients c join (values ('A', 'w1'), ('A', 'w2'), ('C', 'wc')) v (c, n) on v.c = c.name;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, draft from workflows;
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id;

insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, next_run_at, started_at, test)
  select w.client_id, w.id, case when x.test then null else w.current_version_id end, k.id, 'contact', k.id, x.status, now() + x.wake,
         now() - x.ago, x.test
  from workflows w
  join (values
    ('w1', 'k1', 'active', interval '-1 minute', interval '3 hours', false),
    ('w1', 'k2', 'active', interval '1 day', interval '2 hours', false),
    ('w1', 'k3', 'failed', null, interval '1 hour', false),
    ('w1', 'k4', 'completed', null, interval '10 minutes', false),
    ('w1', 'k5', 'active', interval '1 day', interval '0', true),
    ('wc', 'kc', 'failed', null, interval '1 hour', false)) x (wf, who, status, wake, ago, test) on x.wf = w.name
  join contacts k on k.first_name = x.who;

insert into enrollment_events (client_id, enrollment_id, workflow_id, version, node_id, kind, created_at, test)
  select e.client_id, e.id, e.workflow_id, 1, x.node, x.kind, now() - x.ago, e.test
  from enrollments e
  join contacts k on k.id = e.contact_id
  join (values
    ('k1', 'n_a', 'step_done', interval '1 hour'),
    ('k2', 'n_a', 'step_done', interval '1 hour'),
    ('k2', 'n_a', 'held', interval '50 minutes'),
    ('k2', 'n_a', 'held', interval '40 minutes'),
    ('k3', 'n_b', 'step_failed', interval '30 minutes'),
    ('k1', 'n_b', 'held', interval '40 days'),
    ('k5', 'n_a', 'step_done', interval '1 minute')) x (who, node, kind, ago) on x.who = k.first_name;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from workflows where name = 'w1') as w1,
  (select id from workflows where name = 'wc') as wc,
  (select e.started_at from enrollments e join contacts k on k.id = e.contact_id where k.first_name = 'k4') as last_run;
grant select on fx to authenticated;

create function pg_temp.run_counts(p_client bigint) returns text language sql as $$
  select coalesce(string_agg(row(w.name, c.active, c.waiting, c.failed, c.last_run_at = (select last_run from fx))::text, ',' order by w.name), '')
  from public.workflow_run_counts(p_client) c join public.workflows w on w.id = c.workflow_id
$$;
create function pg_temp.step_counts(p_workflow bigint) returns text language sql as $$
  select coalesce(string_agg(row(s.node_id, s.reached, s.held, s.failed)::text, ',' order by s.node_id), '')
  from public.workflow_step_counts(p_workflow) s
$$;
grant execute on function pg_temp.run_counts(bigint), pg_temp.step_counts(bigint) to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.run_counts((select a from fx)), '(w1,2,1,1,t)',
  'counts per workflow: active runs, the active ones waiting, failed runs and the last start; test runs and workflows without runs are left out');
select is(pg_temp.step_counts((select w1 from fx)), '(n_a,2,1,0),(n_b,1,0,1)',
  'per step over 30 days: runs that reached it, were held there, failed there; older and test lines are left out');

-- ---------------------------------------------------------------- staff S (assigned to A)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.run_counts((select a from fx)), '(w1,2,1,1,t)', 'staff assigned to the client see the same counts');
select is(pg_temp.step_counts((select w1 from fx)), '(n_a,2,1,0),(n_b,1,0,1)', 'and the same step counts');
select is(pg_temp.run_counts((select c from fx)), '', 'nothing of a client they do not reach');

-- ---------------------------------------------------------------- owner M2 of another agency, then M without MFA
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.run_counts((select a from fx)), '', 'another agency sees no counts');
select is(pg_temp.step_counts((select w1 from fx)), '', 'nor step counts');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select is(pg_temp.run_counts((select a from fx)), '', 'an owner without MFA sees no counts');

-- ---------------------------------------------------------------- the functions themselves
reset role;
select is((select string_agg(p.proname || ':' || p.prosecdef || ':' || array_to_string(p.proconfig, ';'), ',' order by p.proname)
           from pg_proc p where p.oid in ('public.workflow_run_counts(bigint)'::regprocedure, 'public.workflow_step_counts(bigint)'::regprocedure)),
  'workflow_run_counts:false:search_path="",workflow_step_counts:false:search_path=""', 'both are security invoker with an empty search_path');
select ok(not has_function_privilege('anon', 'public.workflow_run_counts(bigint)', 'execute')
          and not has_function_privilege('anon', 'public.workflow_step_counts(bigint)', 'execute'), 'anon cannot call them');
select ok(has_function_privilege('authenticated', 'public.workflow_run_counts(bigint)', 'execute')
          and has_function_privilege('authenticated', 'public.workflow_step_counts(bigint)', 'execute'), 'members can');

-- ---------------------------------------------------------------- updated_at is the draft's and the name's only (fix round 1)
-- (the transaction's now() is the fixtures' own, so each check first moves updated_at back to a known value)
update workflows set updated_at = '2000-01-01' where id = (select w1 from fx);
insert into workflow_folders (client_id, name) select client_id, 'Leads' from workflows where id = (select w1 from fx);
update workflows w set enabled = true, trigger_kinds = '{manual,schedule}', next_fire_at = now(), alerted_on = current_date,
  folder_id = (select f.id from workflow_folders f where f.client_id = w.client_id and f.name = 'Leads')
  where id = (select w1 from fx);
select is((select updated_at from workflows where id = (select w1 from fx)), '2000-01-01'::timestamptz,
  'switching on, the trigger kinds, the next fire, the alert day and the folder leave updated_at alone');
update workflows set name = 'w1 renamed' where id = (select w1 from fx);
select ok((select updated_at > '2000-01-01' from workflows where id = (select w1 from fx)), 'a new name moves it');
update workflows set updated_at = '2000-01-01' where id = (select w1 from fx);
update workflows set draft = draft || '{"goals": []}' where id = (select w1 from fx);
select ok((select updated_at > '2000-01-01' from workflows where id = (select w1 from fx)), 'a new draft moves it');

update workflows set updated_at = '2000-01-01', draft = draft || '{"goals": []}' where id = (select id from workflows where name = 'w2');
update workflows set updated_at = '2000-01-01' where name = 'w2';
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select workflow_publish((select id from workflows where name = 'w2'), '2000-01-01', '{}');
reset role;
select is((select updated_at from workflows where name = 'w2'), '2000-01-01'::timestamptz, 'publishing leaves it alone (the draft is unchanged)');
set local role authenticated;
select workflow_restore_version((select id from workflows where name = 'w2'), 1);
reset role;
select ok((select updated_at > '2000-01-01' from workflows where name = 'w2'), 'restoring an older version into the draft moves it');

select * from finish();
rollback;
