begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(46);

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

-- Engine tables (Task 3). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2   O = outsider
-- Clients A (agency 1) and C (agency 2), each with a contact, a workflow with version 1, a run on it, a step run and a run event.
-- A is back-dated one day: private.audit_settings writes nothing for a client created in the same transaction (EF10).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select id, case name when 'agency-1' then 'A' else 'C' end, now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into workflows (client_id, name, draft) select id, 'W', '{}' from clients;
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, trigger_id)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id, 't_abc123' from workflow_versions v join contacts k on k.client_id = v.client_id;
insert into step_runs (client_id, enrollment_id, node_id, visit_no, status) select client_id, id, 'n_abc123', 1, 'done' from enrollments;
insert into enrollment_events (client_id, enrollment_id, workflow_id, version, kind) select client_id, id, workflow_id, 1, 'started' from enrollments;
-- a task the engine made (EN25: only the engine sets engine_key)
insert into tasks (client_id, title, engine_key) select id, 'Engine task', 'zone:9' from clients where name = 'A';
-- stands for an engine definer a member calls (Tasks 4, 7): owned by postgres, so current_user inside it is postgres
create function pg_temp.engine_task(p_client bigint) returns void language sql security definer set search_path = ''
as $$ insert into public.tasks (client_id, title, engine_key) values (p_client, 'Made by a definer', 'definer:1') $$;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as k,
  (select w.id from workflows w join clients c on c.id = w.client_id where c.name = 'A') as w,
  (select v.id from workflow_versions v join clients c on c.id = v.client_id where c.name = 'A') as v,
  (select e.id from enrollments e join clients c on c.id = e.client_id where c.name = 'A') as r;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- staff S (assigned to A, MFA done)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from workflows), 1::bigint, 'staff reads their client''s workflows');
select lives_ok($$insert into workflows (client_id, name, draft) select a, 'Draft', '{}' from fx$$, 'staff creates a draft');
select lives_ok($$insert into workflows (client_id, key, name, draft) select a, 'lead_follow_up', 'From a template', '{}' from fx$$,
  'a member adds a pack template by its key (EF22, Task 80)');
select throws_ok($$insert into workflows (client_id, key, name, draft) select a, 'Lead follow-up', 'Bad key', '{}' from fx$$, '23514', null,
  'a template key is lower-case letters, digits and underscores');
select throws_ok($$update workflows set draft = '{"nodes": [{"params": {"body": "Your SSN 123-45-6789"}}]}' where name = 'Draft'$$, 'CR020', null,
  'a draft that holds a Social Security number is refused (CR020)');
select throws_ok($$update workflows set enabled = true$$, '42501', null, 'staff cannot switch a workflow on');
select throws_ok($$update workflows set current_version_id = 1$$, '42501', null, 'staff cannot set the current version');
select throws_ok($$delete from workflows$$, '42501', null, 'staff cannot delete a workflow row');
select throws_ok($$insert into workflow_versions (client_id, workflow_id, version, definition) select a, w, 9, '{}' from fx$$, '42501', null,
  'nobody adds a version through the API');
select throws_ok($$insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Xmas', '2026-12-25', '2026-12-25' from fx$$, '42501', null,
  'staff cannot add a closed day');
-- EN26: a draft is a JSON object of at most 512 KB, measured as the database's text of it ({"n": "<x>"} is 9 bytes plus the x's)
select throws_ok($$update workflows set draft = jsonb_build_object('n', repeat('x', 524280)) where name = 'Draft'$$, '23514', null,
  'a draft one byte over 512 KB is refused');
select lives_ok($$update workflows set draft = jsonb_build_object('n', repeat('x', 524279)) where name = 'Draft'$$, 'a draft of exactly 512 KB is saved');
select throws_ok($$update workflows set draft = '[]' where name = 'Draft'$$, '23514', null, 'a draft is a JSON object');
-- EN25: engine task keys are set by the engine only
select throws_ok($$insert into tasks (client_id, title, engine_key) select a, 'Mine', 'approval:1:1' from fx$$, '42501', null,
  'a member cannot make a task with an engine key');
select throws_ok($$update tasks set engine_key = 'mine' where engine_key = 'zone:9'$$, '42501', null, 'a member cannot change an engine task''s key');
select isnt_empty($$update tasks set done_at = now() where engine_key = 'zone:9' returning id$$, 'a member marks an engine task done');
select lives_ok($$select pg_temp.engine_task((select a from fx))$$, 'an engine definer a member calls sets a key');

-- ---------------------------------------------------------------- admin D
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;

select lives_ok($$insert into client_closed_days (client_id, label, starts_on, ends_on, repeats_yearly) select a, 'Christmas', '2026-12-25', '2026-12-26', true from fx$$,
  'an admin adds a yearly closed day');
reset role;  -- superuser read (client A back-dated, EF10); the claims stay D's
select is((select action || ':' || actor_user_id from audit_log order by id desc limit 1), 'settings.client_closed_days.insert:55555555-5555-5555-5555-555555555555',
  'adding a closed day is audited');
set local role authenticated;
select throws_ok($$delete from workflows where name = 'Draft'$$, '42501', null,
  'nobody deletes a workflow row directly: deleting goes through workflow_delete (Task 78)');
select throws_ok($$update workflows set deleted_at = now() where name = 'Draft'$$, '42501', null, 'members cannot set deleted_at');

-- ---------------------------------------------------------------- M2 and O (MFA done), M without MFA
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from enrollments), 1::bigint, 'another agency sees only its own runs');

reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from enrollment_events), 0::bigint, 'an outsider reads no run history');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select is((select count(*) from workflows), 0::bigint, 'a member without MFA reads nothing');

-- ---------------------------------------------------------------- owner M (MFA done), then the service role
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select throws_ok($$update enrollment_events set reason_code = 'x'$$, '42501', null, 'run history cannot be edited by members');
select throws_ok($$delete from enrollment_events$$, '42501', null, 'run history cannot be deleted by members');

reset role;
set local role service_role;

select lives_ok($$insert into enrollment_events (client_id, enrollment_id, workflow_id, version, kind) select a, r, w, 1, 'step_done' from fx$$,
  'the engine role appends run history');
select lives_ok($$insert into tasks (client_id, title, engine_key) select a, 'From the engine', 'zone:2' from fx$$, 'the engine role makes a task with a key');
select throws_ok($$update enrollment_events set reason_code = 'x'$$, '42501', null, 'the engine role cannot edit run history');
select throws_ok($$delete from enrollment_events$$, '42501', null, 'the engine role cannot delete run history either');

-- ---------------------------------------------------------------- superuser
reset role;

-- the partitions exist from now on, however long ago the database was reset (the nightly maintenance makes them, Task 10)
do $$ begin perform private.ensure_event_partitions(); end $$;
insert into enrollment_events (client_id, kind, created_at) select a, 'started', now() + interval '1 month' from fx;
select is((select tableoid::regclass::text from enrollment_events where created_at > now() + interval '20 days' limit 1),
  'private.enrollment_events_' || to_char(now() + interval '1 month', 'YYYY_MM'), 'next month''s events land in next month''s private partition');
insert into enrollment_events (client_id, kind, created_at) select a, 'started', '2099-06-01' from fx;
select is((select tableoid::regclass::text from enrollment_events where created_at > '2099-01-01'), 'private.enrollment_events_default',
  'an event with no month partition lands in the default partition');
-- five months ahead has no partition yet (the migration makes this month and the next two): the event waits in the default partition,
-- and moves into its month's partition when that month is made
insert into enrollment_events (client_id, kind, created_at) select a, 'started', date_trunc('month', now()) + interval '5 months' from fx;
do $$ begin perform private.ensure_event_partitions(6); end $$;
select is((select tableoid::regclass::text from enrollment_events where created_at = date_trunc('month', now()) + interval '5 months'),
  'private.enrollment_events_' || to_char(date_trunc('month', now()) + interval '5 months', 'YYYY_MM'),
  'an event that waited in the default partition moves into its month''s partition when that month is made');
select ok(not has_table_privilege('authenticated', 'private.enrollment_events_default', 'select')
          and not has_table_privilege('service_role', 'private.enrollment_events_default', 'select'),
  'the partitions themselves grant nothing to API roles');

select throws_ok($$insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id) select a, w, v, k, 'contact', k from fx$$,
  '23505', null, 'one live run per workflow and subject');
select lives_ok($$insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, test) select a, w, v, k, 'contact', k, true from fx$$,
  'a test run never conflicts with a live run');
select throws_ok($$insert into enrollments (client_id, workflow_id, subject_type, subject_id) select a, w, 'client', a from fx$$,
  '23514', null, 'a live run has a version (only a test run of a draft may lack one)');
select throws_ok($$insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, test, trigger_id) select a, w, v, 'contact', k, true, 'lead' from fx$$,
  '23514', null, 'a run records a trigger id of the definition''s form (t_ and 6 to 16 letters or digits)');
select throws_ok($$insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, test) select a, w, v, 'deal', k, true from fx$$,
  '23514', null, 'a run''s subject is one of the registry''s subject types');
select throws_ok($$insert into tasks (client_id, title, engine_key) select a, t, 'zone:1' from fx, (values ('x'), ('y')) v (t)$$, '23505', null,
  'an engine task key is used once per client');
select throws_ok($$update clients set booking_url = 'http://x.test' where id = (select a from fx)$$, '23514', null, 'booking links are https');
select throws_ok($$update contacts set timezone = '' where id = (select k from fx)$$, '23514', null, 'a contact''s time zone is not blank');
select ok(not has_table_privilege('authenticated', 'private.automation_events', 'select'), 'members cannot read the event queue');
select ok((select relrowsecurity from pg_class where oid = 'public.enrollment_events'::regclass), 'run history has row-level security');

-- the purge of a deleted workflow (Task 78) takes its versions, runs and step runs with it; its run history stays
delete from workflows where id = (select w from fx);
select is((select array[(select count(*) from workflow_versions where workflow_id = fx.w), (select count(*) from enrollments where workflow_id = fx.w),
                        (select count(*) from step_runs where enrollment_id = fx.r)] from fx),
  array[0, 0, 0]::bigint[], 'deleting a workflow deletes its versions, runs and step runs');
select ok((select count(*) from enrollment_events where workflow_id = (select w from fx)) > 0, 'its run history stays');

select * from finish();
rollback;
