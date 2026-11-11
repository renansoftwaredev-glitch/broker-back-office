begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(53);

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

-- Task 78: delete a workflow (off only, WF009 by EN77), restore it within 90 days, then the nightly purge that keeps run history.
-- EN78: deleting ends the live runs that are not paused (exactly once: a send begun on a run nobody holds is recorded unknown, never sent
-- again; a run its executor still holds keeps its step for that executor); paused runs stay paused and nobody moves them while the workflow
-- is in the trash. Fixtures (superuser; rolled back at the end): M = owner of agency 1, D = admin of agency 1, S = staff of agency 1 assigned
-- to A. Client A back-dated one day. Workflows of A: woff (off, 2 versions), won (on), wrun (off, with runs in every state), wbulk (on, a
-- "Started from a contact" trigger, for a bulk add), wold (deleted 91 days ago, with a run, a step run, a bulk add and run history), wnew
-- (deleted 89 days ago).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
               ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r) on true;
insert into clients (agency_id, name, timezone, created_at) select id, 'A', 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
-- contacts made the way an import makes them: no contact.created event
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select c.id, 'k' || i, 'k' || i || '@example.test' from clients c, generate_series(1, 8) i;
set local engine.bulk = off;
insert into consents (client_id, contact_id, channel, purpose, status) select client_id, id, 'email', 'transactional', 'granted' from contacts;

-- a published workflow of A: on unless p_enabled is false, with the trigger kinds given
create function pg_temp.wf(p_name text, p_enabled boolean default false, p_kinds text[] default '{manual}') returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := jsonb_build_object('schema', 1, 'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb,
                                    'triggers', (select jsonb_agg(jsonb_build_object('id', 't_trig' || lpad(i::text, 4, '0'), 'kind', k, 'params', '{}'::jsonb))
                                                 from unnest(p_kinds) with ordinality as t (k, i)),
                                    'nodes', '[{"id": "n_step01", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = p_enabled, trigger_kinds = p_kinds where id = v_w;
  return v_w;
end $$;
create function pg_temp.k(p_n int) returns bigint language sql as $$ select id from contacts where first_name = 'k' || p_n $$;
-- a run of a workflow for contact k<n>, in the status given, at its step n_step01 (or n_mail01 for a send)
create function pg_temp.run(p_workflow bigint, p_n int, p_status text, p_code text default null, p_node text default 'n_step01') returns bigint
language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, status, error_code, next_run_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.k(p_n), 'contact', pg_temp.k(p_n), p_node, p_status, p_code, now() + interval '1 day'
  from workflows w where w.id = p_workflow
  returning id;
$$;
create function pg_temp.lease(p_run bigint) returns timestamptz language sql as $$
  update enrollments set locked_until = clock_timestamp() + interval '120 seconds' where id = p_run returning locked_until;
$$;
create function pg_temp.state(p_run bigint) returns text language sql as $$ select status || ':' || coalesce(error_code, '') from enrollments where id = p_run $$;
create temp table kept (name text primary key, v jsonb);
create function pg_temp.keep(p_name text, p_v jsonb) returns jsonb language sql as $$
  insert into kept values (p_name, p_v) on conflict (name) do update set v = excluded.v returning v;
$$;
create function pg_temp.kept(p_name text) returns jsonb language sql as $$ select v from kept where name = p_name $$;

create temp table fx as
select
  (select id from clients) as a,
  pg_temp.wf('woff') as woff,
  pg_temp.wf('won', true) as won,
  pg_temp.wf('wrun', true) as wrun,
  pg_temp.wf('wbulk', true) as wbulk,
  pg_temp.wf('wold') as wold,
  pg_temp.wf('wnew') as wnew;
-- woff has a second version
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 2, draft from workflows where name = 'woff';
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id and v.version = 2 and w.name = 'woff';
alter table fx add column woff_stamp timestamptz, add column rwait bigint, add column rfail bigint, add column rpause bigint, add column rloop bigint,
  add column ridle bigint, add column rheld bigint, add column rold bigint, add column job bigint;
update fx set woff_stamp = (select updated_at from workflows where id = fx.woff),
  rwait = pg_temp.run(wrun, 1, 'active'), rfail = pg_temp.run(wrun, 2, 'failed', 'TRANSIENT'), rpause = pg_temp.run(wrun, 3, 'paused', 'WORKFLOW_OFF'),
  rloop = pg_temp.run(wrun, 4, 'paused', 'SELF_TRIGGER'), ridle = pg_temp.run(wrun, 5, 'active', null, 'n_mail01'), rheld = pg_temp.run(wrun, 6, 'active', null, 'n_mail01'),
  rold = pg_temp.run(wold, 1, 'completed');
-- ridle: a send begun, then its executor died (the lease ran out). rheld: a send begun whose executor still holds the run.
select pg_temp.keep('ridle', engine_begin((select a from fx), (select ridle from fx), pg_temp.lease((select ridle from fx)), 'n_mail01', 1, 'gmail',
                                          '{"channel":"email","purpose":"transactional","body":"Hi"}'));
update enrollments set locked_until = now() - interval '1 minute' where id = (select ridle from fx);
select pg_temp.keep('rheld', engine_begin((select a from fx), (select rheld from fx), pg_temp.lease((select rheld from fx)), 'n_mail01', 1, 'gmail',
                                          '{"channel":"email","purpose":"transactional","body":"Hi"}'));
-- wrun went off while those runs were mid-way (a switch-off pauses active runs; these stand for runs it did not reach)
update workflows set enabled = false where id = (select wrun from fx);
-- wold: in the trash for 91 days, with a step run, run history and a bulk add; wnew: 89 days
insert into step_runs (client_id, enrollment_id, node_id, visit_no, status) select a, rold, 'n_step01', 1, 'done' from fx;
insert into enrollment_events (client_id, enrollment_id, workflow_id, kind) select a, rold, wold, 'started' from fx;
insert into enrollment_jobs (client_id, workflow_id, selection_label, total, start_at) select a, wold, 'Old list', 1, now() from fx;
update workflows set deleted_at = now() - interval '91 days' where id = (select wold from fx);
update workflows set deleted_at = now() - interval '89 days' where id = (select wnew from fx);
grant select on fx to authenticated;
-- Task 97: folders are records
insert into workflow_folders (client_id, name) select a, v.n from fx, (values ('Sales'), ('Elsewhere')) v (n);

-- ---------------------------------------------------------------- staff S (assigned to A, MFA done)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_delete((select woff from fx))$$, 'CR007', null, 'staff cannot delete a workflow');
select throws_ok($$select workflow_restore((select wold from fx))$$, 'CR007', null, 'nor restore one');
-- whoever may edit a workflow moves it to a folder: the folder and nothing else (no version, the draft and its stamp stay)
select results_eq($$update workflows set folder_id = (select id from workflow_folders where name = 'Sales') where id = (select woff from fx) returning name$$, $$values ('woff'::text)$$, 'staff move a workflow into a folder');
select is((select row(updated_at = (select woff_stamp from fx), draft = (select definition from workflow_versions v where v.workflow_id = w.id and v.version = 2),
                      (select count(*) from workflow_versions v where v.workflow_id = w.id))::text from workflows w where id = (select woff from fx)),
  '(t,t,2)', 'moving writes the folder only: the draft, its stamp and the versions stay');

-- ---------------------------------------------------------------- an owner without MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select workflow_delete((select woff from fx))$$, '42501', null, 'an owner without MFA cannot delete');

-- ---------------------------------------------------------------- admin D: delete and restore
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_delete((select won from fx))$$, 'WF009', null, 'a workflow that is on cannot be deleted');
select lives_ok($$select workflow_delete((select woff from fx))$$, 'an admin deletes a workflow that is off');
select throws_ok($$select workflow_set_enabled((select woff from fx), true)$$, 'WF007', null, 'a deleted workflow cannot be turned on');
reset role;
select is((select action || ':' || object_id || ':' || actor_user_id from audit_log order by id desc limit 1),
  'workflow.deleted:' || (select woff from fx) || ':55555555-5555-5555-5555-555555555555', 'deleting is audited');

-- members still see it (the Deleted list) but cannot change it through the API (workflows_update, Task 3 m3)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from workflows where id = (select woff from fx) and deleted_at is not null), 1::bigint, 'members see a deleted workflow');
select is_empty($$update workflows set name = 'edited', draft = draft, folder_id = (select id from workflow_folders where name = 'Elsewhere') where id = (select woff from fx) returning id$$,
  'but cannot edit its name, draft or folder');
-- fix round 1 (I1): nor through the other definers; what comes back on restore is what was deleted
select throws_ok($$select workflow_restore_version((select woff from fx), 1)$$, 'WF007', null, 'nor restore a version into its draft');
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_publish((select woff from fx), (select updated_at from workflows where id = (select woff from fx)), '{}')$$, 'WF007', null,
  'an admin cannot publish a workflow in the trash');
select throws_ok($$select workflow_move_runs((select woff from fx), true)$$, 'WF007', null, 'nor move its runs to another version');
reset role;
select is((select row(draft = (select definition from workflow_versions v where v.workflow_id = w.id and v.version = 2),
                      (select count(*) from workflow_versions v where v.workflow_id = w.id), updated_at = (select woff_stamp from fx))::text
           from workflows w where id = (select woff from fx)),
  '(t,2,t)', 'its draft, its versions and its stamp are as they were when it was deleted');

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select workflow_restore((select woff from fx))$$, 'and restores it');
reset role;
select is((select action from audit_log order by id desc limit 1), 'workflow.restored', 'restoring is audited');   -- superuser read
select is((select row(deleted_at is null, enabled, (select count(*) from workflow_versions v where v.workflow_id = w.id))::text from workflows w where id = (select woff from fx)), '(t,f,2)', 'a restored workflow is off with its versions');
select is((select row(name, (select f.name from workflow_folders f where f.id = folder_id))::text from workflows where id = (select woff from fx)), '(woff,Sales)', 'its name and folder as they were');

-- ---------------------------------------------------------------- EN78: deleting ends the live runs that are not paused
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select isnt_empty($$select 1 from workflow_problems((select a from fx)) where workflow_id = (select wrun from fx)$$, 'wrun''s failed and looping runs are workflow problems');
select lives_ok($$select workflow_delete((select wrun from fx))$$, 'an admin deletes a workflow that still has runs');
select is_empty($$select 1 from workflow_problems((select a from fx)) where workflow_id = (select wrun from fx)$$, 'a deleted workflow drops out of every problem source');
reset role;
select is((select array_agg(pg_temp.state(x) order by x) from unnest(array[(select rwait from fx), (select rfail from fx)]) x),
  array['exited:WORKFLOW_DELETED', 'exited:WORKFLOW_DELETED'], 'a waiting run and a failed run end');
select is((select array_agg(pg_temp.state(x) order by x) from unnest(array[(select rpause from fx), (select rloop from fx)]) x),
  array['paused:WORKFLOW_OFF', 'paused:SELF_TRIGGER'], 'paused runs stay paused');
select is((select kind || ':' || reason_code || ':' || actor_user_id from enrollment_events where enrollment_id = (select rwait from fx) order by id desc limit 1),
  'exited:WORKFLOW_DELETED:55555555-5555-5555-5555-555555555555', 'each ended run says why, and who: "Ended: the workflow was deleted"');
select is((select after from audit_log where action = 'workflow.deleted' order by id desc limit 1), '{"runs": 4}'::jsonb, 'the audit counts the runs it ended');
-- a send in flight (EN45b/EN46): settled as unknown when nobody holds the run, left to its executor otherwise; never sent again
select is((select status || ':' || error_code from step_runs where id = (pg_temp.kept('ridle') ->> 'step_run_id')::bigint), 'unknown:INTERRUPTED',
  'a send no executor holds is recorded as unknown: it may have gone out, and it is never sent again');
select is((select status || ':' || error_code from messages where id = (pg_temp.kept('ridle') ->> 'message_id')::bigint), 'unknown:INTERRUPTED', 'and its message says so');
select is((select array_agg(kind || ':' || coalesce(reason_code, '') order by id) from enrollment_events where enrollment_id = (select ridle from fx)),
  array['step_unknown:INTERRUPTED', 'exited:WORKFLOW_DELETED'], 'its history says the step was cut off, then that the workflow was deleted');
select is((select status from step_runs where id = (pg_temp.kept('rheld') ->> 'step_run_id')::bigint), 'started', 'a send its executor still holds is left to that executor');
select is(engine_finish((select a from fx), (select rheld from fx), (select now() + interval '1 minute'), (pg_temp.kept('rheld') ->> 'step_run_id')::bigint, 'done', 'gm-1', null,
                        '{"node_id":"n_next01"}'), false, 'which records it without the lease, and moves nothing');
select is((select m.status || ':' || m.provider_id || ':' || pg_temp.state(e.id) from messages m join enrollments e on e.id = m.enrollment_id
           where m.id = (pg_temp.kept('rheld') ->> 'message_id')::bigint), 'sent:gm-1:exited:WORKFLOW_DELETED', 'shown as sent, and the run stays ended');
-- nobody moves a run of a deleted workflow: the claim, Retry and Skip
update enrollments set status = 'active', error_code = null, next_run_at = now() - interval '1 minute' where id = (select rpause from fx);
select is_empty($$select 1 from engine_claim(25) c where c.workflow_id = (select wrun from fx)$$, 'the engine never claims a run of a deleted workflow');
update enrollments set status = 'paused', error_code = 'WORKFLOW_OFF', locked_until = null where id = (select rpause from fx);
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is(enrollment_retry(array[(select rloop from fx)]), 0, 'a paused run cannot be retried while its workflow is deleted');
select is(enrollment_skip(array[(select rloop from fx)]), 0, 'nor skipped');
select is(pg_temp.state((select rloop from fx)), 'paused:SELF_TRIGGER', 'it stays as it was');
-- restore: off, with its history; the ended runs stay ended
select lives_ok($$select workflow_restore((select wrun from fx))$$, 'an admin restores it');
reset role;
select is((select row((select enabled from workflows where id = wrun), pg_temp.state(rwait), pg_temp.state(rpause),
                      (select count(*) from enrollment_events h where h.workflow_id = wrun) > 0)::text from fx),
  '(f,exited:WORKFLOW_DELETED,paused:WORKFLOW_OFF,t)', 'it is back off, its ended runs stay ended, its paused runs wait for it, its history is there');

-- ---------------------------------------------------------------- a bulk add's waiting contacts start nothing once the workflow is deleted
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select enrollment_job_create((select wbulk from fx), jsonb_build_object('ids', jsonb_build_array(pg_temp.k(7), pg_temp.k(8))),
                                               'Two contacts', null, null, null)$$, 'a bulk add of two contacts');
select workflow_set_enabled((select wbulk from fx), false);
select lives_ok($$select workflow_delete((select wbulk from fx))$$, 'its workflow is turned off and deleted before the engine matches it');
reset role;
update fx set job = (select id from enrollment_jobs where selection_label = 'Two contacts');
select is((select count(*)::int from engine_match_events(100)), 0, 'its waiting contacts start nothing');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select workflow_restore((select wbulk from fx));
select workflow_set_enabled((select wbulk from fx), true);
reset role;
select is((select count(*)::int from engine_match_events(100)) + (select count(*)::int from enrollments where workflow_id = (select wbulk from fx)), 0,
  'nor after it is restored and turned on again (EN75)');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is((select row(pending, started, skipped)::text from enrollment_job_status((select job from fx))), '(0,0,2)', 'and the bulk add counts them as skipped');

-- ---------------------------------------------------------------- the purge, 90 days after a delete
reset role;
select is(private.purge_deleted_workflows(), 1, 'the purge removes a workflow deleted 91 days ago and keeps one deleted 89 days ago');
select is((select count(*) from workflows where id in ((select wold from fx), (select wnew from fx))), 1::bigint, 'wnew stays in the trash');
select is((select (select count(*) from workflow_versions where workflow_id = f.wold) + (select count(*) from enrollments where workflow_id = f.wold)
                  + (select count(*) from step_runs where enrollment_id = f.rold) + (select count(*) from enrollment_jobs where workflow_id = f.wold) from fx f), 0::bigint,
  'its versions, runs, step runs and bulk adds go with it');
select isnt_empty($$select 1 from enrollment_events where workflow_id = (select wold from fx)$$, 'its run history stays');
select is((select count(*) from cron.job where jobname = 'workflow-purge'), 1::bigint, 'the purge is scheduled');
select is((select schedule || ' ' || command from cron.job where jobname = 'workflow-purge'), '27 3 * * * select private.purge_deleted_workflows()', 'nightly at 03:27');
select is((select count(*) from pg_proc p where p.proname = 'purge_deleted_workflows' and p.pronamespace = 'private'::regnamespace
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('service_role', p.oid, 'execute')),
  1::bigint, 'the purge is a definer with an empty search_path that no API role runs');
-- fix round 1 (M4): a workflow that is gone (the purge took it) is never reported deleted or restored. These two tests check the refusal
-- for a workflow already purged. The other branch, "the purge took the row while we waited for its lock", needs a second session holding
-- the lock, which one pgTAP session cannot reach: only the two-session probe in task-78-report.md proves it.
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_restore((select wold from fx))$$, '42501', null, 'a purged workflow cannot be restored');
select throws_ok($$select workflow_delete((select wold from fx))$$, '42501', null, 'nor deleted again');
reset role;
select is((select count(*) from pg_proc p where p.proname in ('workflow_delete', 'workflow_restore') and p.pronamespace = 'public'::regnamespace
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')),
  2::bigint, 'delete and restore are definers with an empty search_path that members call and anon does not');

select * from finish();
rollback;
