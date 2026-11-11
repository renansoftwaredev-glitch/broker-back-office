begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(61);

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

-- Task 77: add contacts to a workflow in bulk, now, at a set time or in batches (enrollment_jobs and its four functions).
-- Fixtures (superuser; rolled back at the end): M = owner of agency 1, D = admin of agency 1, S = staff of agency 1 assigned to A,
-- M2 = owner of agency 2. Client A (agency 1, America/Chicago) and C (agency 2), both back-dated one day (EF10).
-- Workflows of A: wm (on, subject contact, reentry after_end, triggers manual and contact.created), wx (on, no manual trigger), wd (on,
-- manual, subject opportunity). Contacts of A: k1–k5 tagged last-year (k1 already in a live run of wm, k2 with a marketing SMS grant),
-- k6–k11 for the id selections, 10,001 tagged big; kc of C. Saved list seg (tags include last-year) holds k1–k5.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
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
insert into clients (agency_id, name, timezone, created_at)
  select id, case name when 'agency-1' then 'A' else 'C' end, 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
-- contacts made the way an import makes them: no contact.created event, so only the bulk adds' events are queued
set local engine.bulk = on;
insert into contacts (client_id, first_name, tags)
  select c.id, v.n, v.t::text[]
  from clients c
  join (values ('A', 'k1', '{last-year}'), ('A', 'k2', '{last-year,vip}'), ('A', 'k3', '{last-year,vip}'), ('A', 'k4', '{last-year}'), ('A', 'k5', '{last-year}'),
               ('A', 'k6', '{}'), ('A', 'k7', '{}'), ('A', 'k8', '{}'), ('A', 'k9', '{}'), ('A', 'k10', '{}'), ('A', 'k11', '{}'), ('C', 'kc', '{last-year}')) v (c, n, t)
    on v.c = c.name
  order by v.n;
insert into contacts (client_id, first_name, tags) select c.id, 'big', '{big}' from clients c, generate_series(1, 10001) where c.name = 'A';
set local engine.bulk = off;
insert into segments (client_id, name, filter)
  select id, 'Last year', '{"all": [{"field": "tags", "op": "contains", "value": "last-year"}]}' from clients where name = 'A';

-- a published workflow of A: on, with the trigger kinds, subject and re-entry rule given
create function pg_temp.wf(p_name text, p_kinds text[], p_subject text default 'contact', p_reentry text default 'after_end') returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := jsonb_build_object('schema', 1, 'settings', jsonb_build_object('subject', p_subject, 'reentry', p_reentry), 'goals', '[]'::jsonb,
                                    'triggers', (select jsonb_agg(jsonb_build_object('id', 't_trig' || lpad(i::text, 4, '0'), 'kind', k, 'params', '{}'::jsonb))
                                                 from unnest(p_kinds) with ordinality as t (k, i)),
                                    'nodes', '[{"id": "n_exit0001", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = p_kinds where id = v_w;
  return v_w;
end $$;
-- one matcher pass, as the engine tick runs it: how many runs it started
create function pg_temp.match() returns int language sql as $$ select count(*)::int from engine_match_events(100) $$;
create function pg_temp.k(p_name text) returns bigint language sql as $$ select id from contacts where first_name = p_name $$;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  pg_temp.wf('wm', '{manual,contact.created}') as wm,
  pg_temp.wf('wx', '{contact.created}') as wx,
  pg_temp.wf('wd', '{manual}', 'opportunity') as wd,
  pg_temp.wf('wn', '{manual}', 'contact', 'never') as wn,
  pg_temp.wf('wq', '{manual}', 'contact', 'queue') as wq,
  pg_temp.wf('wfv', '{manual}') as wfv,
  pg_temp.wf('wfq', '{manual}', 'contact', 'queue') as wfq,
  pg_temp.wf('wf2', '{manual,manual}') as wf2,
  jsonb_build_object('segment_id', (select id from segments)) as sel,
  '{"filter": {"all": [{"field": "tags", "op": "contains", "value": "big"}]}}'::jsonb as big,
  pg_temp.k('kc') as kc, -- C's contact: no member of agency 1 can read it
  null::bigint as j, null::bigint as j2, null::bigint as j3;
grant select on fx to authenticated;
-- k1 is already in a live run of wm, and k5's run of wm has ended. For the re-entry modes (I1): wn ("never") has k3's ended run and k4's
-- live one; wq ("queue") has k1's live run.
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at, status, ended_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.k(v.k), 'contact', pg_temp.k(v.k), 'n_exit0001', now() + interval '1 day', v.s,
         case when v.s = 'completed' then now() end
  from (values ('wm', 'k1', 'active'), ('wm', 'k5', 'completed'), ('wn', 'k3', 'completed'), ('wn', 'k4', 'active'), ('wq', 'k1', 'active')) v (w, k, s)
  join workflows w on w.name = v.w;
-- the start filter (fix round 2): wfv and wfq start only contacts tagged vip (k2, k3); wf2 has two manual triggers, one whose filter names a
-- field that no longer exists (it passes nobody, as in the matcher) and one for vip. k1 is in a live run of wfv and of wfq, k2 of wfq.
update workflow_versions v
set definition = jsonb_set(v.definition, '{triggers}', case w.name
  when 'wf2' then '[{"id": "t_trig0001", "kind": "manual", "params": {}, "filter": {"all": [{"field": "custom.gone", "op": "eq", "value": "x"}]}},
                   {"id": "t_trig0002", "kind": "manual", "params": {}, "filter": {"all": [{"field": "tags", "op": "contains", "value": "vip"}]}}]'::jsonb
  else '[{"id": "t_trig0001", "kind": "manual", "params": {}, "filter": {"all": [{"field": "tags", "op": "contains", "value": "vip"}]}}]'::jsonb end)
from workflows w where w.id = v.workflow_id and w.name in ('wfv', 'wfq', 'wf2');
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.k(v.k), 'contact', pg_temp.k(v.k), 'n_exit0001', now() + interval '1 day'
  from (values ('wfv', 'k1'), ('wfq', 'k1'), ('wfq', 'k2')) v (w, k) join workflows w on w.name = v.w;
-- consents: k2 agreed to marketing texts. For the id selection: k6 agreed, then took it back (the newest row wins); k7 has two rows at
-- the same time, the higher id agreeing (the tie goes to the highest id); k8 has none (not agreed); k6 also agreed to marketing email.
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select (select a from fx), pg_temp.k(v.k), v.ch, 'marketing', v.s, now() - v.ago::interval
  from (values ('k2', 'sms', 'granted', '1 day'), ('k6', 'sms', 'granted', '2 days'), ('k6', 'sms', 'revoked', '1 day'),
               ('k7', 'sms', 'revoked', '1 day'), ('k7', 'sms', 'granted', '1 day'), ('k6', 'email', 'granted', '1 day')) v (k, ch, s, ago);

-- ---------------------------------------------------------------- staff S (assigned to A, MFA done)
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Last year', null, null, null)$$, 'CR007', null, 'staff cannot start a bulk add');
select is((select row(total, already_in, no_marketing_sms)::text from enrollment_job_preview((select wm from fx), (select sel from fx))), '(5,1,4)',
  'the preview counts who is already in and who has no marketing text consent');
select is((select row(already_in, reentry)::text from enrollment_job_preview((select wm from fx), (select sel from fx))), '(1,after_end)',
  'after the last run ends: only a live run holds a contact back (k5''s ended run does not)');
select is((select row(already_in, reentry)::text from enrollment_job_preview((select wn from fx), (select sel from fx))), '(2,never)',
  'never: every earlier run holds a contact back, ended ones too (k3 and k4)');
select is((select row(already_in, reentry)::text from enrollment_job_preview((select wq from fx), (select sel from fx))), '(1,queue)',
  'queue: a live run (k1), which the preview reports as queued, not skipped');
-- fix round 2: the "Started from a contact" trigger's own filter, read with the matcher's check (engine_contact_matches)
select is((select filtered_out from enrollment_job_preview((select wm from fx), (select sel from fx))), 0, 'a trigger with no filter takes everyone');
select is((select row(already_in, filtered_out)::text from enrollment_job_preview((select wfv from fx), (select sel from fx))), '(1,2)',
  'k4 and k5 fail the start filter; k1 fails it too but is counted once, as already in');
select is((select row(already_in, filtered_out)::text from enrollment_job_preview((select wfq from fx), (select sel from fx))), '(1,3)',
  'queue: a contact in a live run who fails the filter is not queued (the matcher checks the filter first), so k1 is filtered out; k2 is queued');
select is((select row(already_in, filtered_out)::text from enrollment_job_preview((select wf2 from fx), (select sel from fx))), '(0,3)',
  'with two triggers a contact passing either starts; a filter on a field that no longer exists passes nobody');
select is((select row(total, no_marketing_sms, no_marketing_email)::text
           from enrollment_job_preview((select wm from fx), jsonb_build_object('ids', jsonb_build_array(pg_temp.k('k6'), pg_temp.k('k7'), pg_temp.k('k8'))))),
  '(3,2,2)', 'consent is the latest row: newest time, then highest id; a contact with no row has not agreed');
select is((select total from enrollment_job_preview((select wm from fx), (select big from fx))), 10001, 'the preview counts a list over the limit, so the owner sees it');
select throws_ok($$select enrollment_job_preview((select wm from fx), '{"segment_id": 1, "ids": [1]}')$$, '22023', null, 'a selection is one of a saved list, a filter or ids');

-- ---------------------------------------------------------------- admin D
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select throws_ok($$select enrollment_job_create((select wx from fx), (select sel from fx), 'Last year', null, null, null)$$, 'WF004', null,
  'a bulk add needs a workflow that is on with a manual trigger');
select throws_ok($$select enrollment_job_create((select wd from fx), (select sel from fx), 'Last year', null, null, null)$$, 'WF004', null,
  'and one that runs for contacts');
select throws_ok($$select enrollment_job_create((select wm from fx), (select big from fx), 'Everyone', null, null, null)$$, 'WF005', null,
  'more than 10,000 contacts is refused with nothing written');
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Far', now() + interval '364 days', 2, 1440)$$, 'WF006', null,
  'a last batch more than a year away is refused (EN76)');
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Far', now() + interval '366 days', null, null)$$, '22023', null,
  'a start more than a year away is refused');
select throws_ok($$select enrollment_job_create((select wm from fx), '{"filter": {"all": [{"field": "tags", "op": "contains", "value": "nobody"}]}}', 'Nobody', null, null, null)$$,
  'WF008', null, 'a selection that holds nobody is refused');
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Last year', now(), 2, 4)$$, '23514', null,
  'batches are at least 5 minutes apart');
select is((select count(*) from enrollment_jobs), 0::bigint, 'none of the refusals wrote a job');
select lives_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Last year', now(), 2, 60)$$, 'an admin adds a saved list in batches of 2 every hour');

-- ---------------------------------------------------------------- superuser: what the add wrote
reset role;
update fx set j = (select id from enrollment_jobs where selection_label = 'Last year');
select is((select count(*) from private.automation_events where source not like 'job:%'), 0::bigint, 'the refused adds queued nothing');
select is((select array_agg((extract(epoch from e.not_before - j.start_at) / 60)::int order by e.id) from private.automation_events e, enrollment_jobs j
           where j.id = (select j from fx) and e.source = 'job:' || j.id),
  array[0, 0, 60, 60, 120], 'batches of 2 every 60 minutes are released at 0, 60 and 120 minutes');
select is((select array_agg(e.contact_id order by e.id) from private.automation_events e where e.source = 'job:' || (select j from fx)),
  array[pg_temp.k('k1'), pg_temp.k('k2'), pg_temp.k('k3'), pg_temp.k('k4'), pg_temp.k('k5')], 'one event per contact, in contact order');
select is((select e.kind || ' ' || e.external_id || ' ' || e.payload::text from private.automation_events e where e.source = 'job:' || (select j from fx) order by e.id limit 1),
  'manual ' || (select j from fx) || ':' || pg_temp.k('k1') || ' '
    || jsonb_build_object('match', jsonb_build_object('workflow_id', (select wm from fx)), 'actor', '55555555-5555-5555-5555-555555555555', 'job_id', (select j from fx))::text,
  'each event is a manual start of this workflow naming the person and the job');
select is((select row(total, start_at = now(), batch_size, every_minutes, created_by, cancelled_at)::text from enrollment_jobs where id = (select j from fx)),
  '(5,t,2,60,55555555-5555-5555-5555-555555555555,)', 'the job keeps the snapshot''s count, the schedule and who made it');
select is((select action || ' ' || object_id || ' ' || after::text || ' ' || actor_user_id from audit_log order by id desc limit 1),
  'workflow.bulk_started ' || (select wm from fx) || ' ' || jsonb_build_object('job_id', (select j from fx), 'contacts', 5)::text || ' 55555555-5555-5555-5555-555555555555',
  'starting is audited with counts and ids only');
select ok((select bool_and(e.created_at > now() and e.created_at = j.created_at) from private.automation_events e, enrollment_jobs j
           where j.id = (select j from fx) and e.source = 'job:' || j.id),
  'the job and its events are stamped with the time of the add, not of its transaction: never older than a switch-on it waited for (EN39)');
select is(pg_temp.match(), 1, 'only the first batch is matched now, and a contact already in the workflow is skipped');
select is((select row(contact_id = pg_temp.k('k2'), started_by, job_id = (select j from fx))::text from enrollments where job_id = (select j from fx)),
  '(t,55555555-5555-5555-5555-555555555555,t)', 'the run started for k2, by the admin, from this job');

-- ---------------------------------------------------------------- staff S sees the job and its progress, and cannot cancel it
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from enrollment_jobs), 1::bigint, 'staff assigned to the client see its bulk adds');
select is((select row(pending, started, skipped, next_at = now() + interval '60 minutes')::text from enrollment_job_status((select j from fx))), '(3,1,1,t)',
  'the status: 3 waiting, 1 started, 1 skipped (already in), the next batch in an hour');
select throws_ok($$select enrollment_job_cancel((select j from fx))$$, 'CR007', null, 'staff cannot cancel a bulk add');

-- ---------------------------------------------------------------- admin D cancels the rest
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select is(enrollment_job_cancel((select j from fx)), 3, 'cancel removes the waiting events');
select is((select count(*) from enrollments where job_id = (select j from fx)), 1::bigint, 'and keeps the run already started');
select is((select row(pending, started, skipped, next_at)::text from enrollment_job_status((select j from fx))), '(0,1,1,)', 'nothing is left waiting');
select is((select row(cancelled_at = now(), cancelled_contacts)::text from enrollment_jobs where id = (select j from fx)), '(t,3)',
  'the job says when it was cancelled and how many it left out: 1 started + 1 skipped + 3 cancelled = 5');
reset role;
select is((select action || ' ' || after::text from audit_log order by id desc limit 1), 'workflow.bulk_cancelled ' || jsonb_build_object('job_id', (select j from fx), 'contacts', 3)::text,
  'cancelling is audited');

-- ---------------------------------------------------------------- ids: only this client's contacts that exist (carry 5)
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is((select total from enrollment_job_preview((select wm from fx),
           jsonb_build_object('ids', jsonb_build_array(pg_temp.k('k10'), pg_temp.k('k11'), (select kc from fx), 999999999, pg_temp.k('k10'))))),
  2, 'another client''s id, an id that does not exist and a repeat are not counted');
select lives_ok($$select enrollment_job_create((select wm from fx), jsonb_build_object('ids', jsonb_build_array(pg_temp.k('k10'), pg_temp.k('k11'), (select kc from fx))),
                                               'Two', null, null, null)$$, 'an add of chosen contacts, now');
reset role;
update fx set j3 = (select id from enrollment_jobs where selection_label = 'Two');
select is((select array_agg(contact_id order by id) from private.automation_events where source = 'job:' || (select j3 from fx)),
  array[pg_temp.k('k10'), pg_temp.k('k11')], 'another client''s contact gets no event');
-- k11 is deleted after the add was made, before the matcher reaches it
delete from contacts where id = pg_temp.k('k11');
select is(pg_temp.match(), 1, 'a contact deleted after the add was made starts no run');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is((select row(pending, started, skipped)::text from enrollment_job_status((select j3 from fx))), '(0,1,1)', 'and is counted as skipped');

-- ---------------------------------------------------------------- EN75: turning the workflow off and on ends a drip's remaining batches
select lives_ok($$select enrollment_job_create((select wm from fx), jsonb_build_object('ids', jsonb_build_array(pg_temp.k('k6'), pg_temp.k('k7'), pg_temp.k('k8'), pg_temp.k('k9'))),
                                               'Drip', now(), 2, 60)$$, 'a drip of 2 batches');
reset role;
update fx set j2 = (select id from enrollment_jobs where selection_label = 'Drip');
select is(pg_temp.match(), 2, 'its first batch starts');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select workflow_set_enabled((select wm from fx), false);
select workflow_set_enabled((select wm from fx), true);
reset role;
-- the switch-on happened after the add was made (in one transaction now() never moves: the clock does), and the second batch's time has come
update workflows set enabled_at = clock_timestamp() where id = (select wm from fx);
update private.automation_events set not_before = now() where source = 'job:' || (select j2 from fx) and processed_at is null;
select is(pg_temp.match(), 0, 'after an off and on, the remaining batch starts nothing (EN75)');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is((select row(pending, started, skipped, next_at)::text from enrollment_job_status((select j2 from fx))), '(0,2,2,)',
  'and the status adds up: 2 started + 2 skipped + 0 waiting = 4');

-- ---------------------------------------------------------------- the preview and the matcher agree on the start filter (fix round 2)
select lives_ok($$select enrollment_job_create((select wfv from fx), (select sel from fx), 'VIP check', null, null, null)$$, 'an add to the filtered workflow');
reset role;
select is(pg_temp.match(), 2, 'it starts exactly the preview''s 5 - 1 already in - 2 filtered out: k2 and k3');
set local role authenticated;

-- ---------------------------------------------------------------- an owner without MFA (aal1) is refused by all four (M7)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select enrollment_job_preview((select wm from fx), (select sel from fx))$$, '42501', null, 'aal1: no preview');
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Last year', null, null, null)$$, '42501', null, 'aal1: no add');
select throws_ok($$select enrollment_job_cancel((select j2 from fx))$$, '42501', null, 'aal1: no cancel');
select throws_ok($$select enrollment_job_status((select j2 from fx))$$, '42501', null, 'aal1: no status');

-- ---------------------------------------------------------------- another agency, and the API
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from enrollment_jobs), 0::bigint, 'another agency sees no job');
select throws_ok($$select enrollment_job_preview((select wm from fx), (select sel from fx))$$, '42501', null, 'nor previews another agency''s workflow');
select throws_ok($$select enrollment_job_status((select j from fx))$$, '42501', null, 'nor reads another agency''s job');
select throws_ok($$insert into enrollment_jobs (client_id, workflow_id, selection_label, total, start_at) select a, wm, 'x', 1, now() from fx$$, '42501', null,
  'no member writes a job directly');
reset role;
select is((select count(*) from pg_proc p
           where p.proname in ('enrollment_job_preview', 'enrollment_job_create', 'enrollment_job_cancel', 'enrollment_job_status') and p.pronamespace = 'public'::regnamespace
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')),
  4::bigint, 'the four functions are definers with an empty search_path that members call and anon does not');
select is((select count(*) from pg_proc p where p.proname = 'enrollment_job_contacts' and p.pronamespace = 'private'::regnamespace
             and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')),
  1::bigint, 'the selection helper is called by the definers only');

-- EN80: one daylight-saving rule. The engine's helper reads a time the clocks skip as the moment they change, and a time that happens twice as
-- its first occurrence; src/lib/time.ts wallClockToIso (which reads a bulk add's set time) is pinned to these same instants in
-- tests/unit/time.test.ts.
select is(private.local_instant('2027-03-14 02:30', 'America/Chicago'), '2027-03-14 08:00+00'::timestamptz, 'a skipped 2:30 is 3:00, when the clocks change');
select is(private.local_instant('2026-11-01 01:30', 'America/New_York'), '2026-11-01 05:30+00'::timestamptz, 'a repeated 1:30 is its first occurrence');

select * from finish();
rollback;
