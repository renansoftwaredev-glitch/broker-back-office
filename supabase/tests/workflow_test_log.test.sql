begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(28);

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

-- The test run's log and the member reads of the test run and the run log (engine Task 14). Fixtures (superuser; rolled back):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2. Client A (agency 1, Chicago) and C (agency 2).
-- Contact ka of A, kc of C. Workflows of A: w1 (published; triggers tag added and manual), w2 (published; manual), wt (in the trash);
-- wc of C. A is closed tomorrow (its own date). Queued events of A: a tag event set aside (22023), a tag event matched, a deal event set
-- aside (not a trigger of w1), a manual event set aside for w2.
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
insert into contacts (client_id, first_name, email)
  select c.id, v.n, v.n || '@example.test' from clients c join (values ('A', 'ka'), ('C', 'kc')) v (c, n) on v.c = c.name;
insert into workflows (client_id, name, draft)
  select c.id, v.n, '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "nodes": []}'::jsonb
  from clients c join (values ('A', 'w1'), ('A', 'w2'), ('A', 'wt'), ('C', 'wc')) v (c, n) on v.c = c.name;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select client_id, id, 1, draft from workflows;
update workflows w set current_version_id = v.id, trigger_kinds = case w.name when 'w1' then array['contact.tag_added', 'manual'] else array['manual'] end
  from workflow_versions v where v.workflow_id = w.id;
update workflows set deleted_at = now() where name = 'wt';
insert into client_closed_days (client_id, label, starts_on, ends_on)
  select id, 'Inventory', (now() at time zone 'America/Chicago')::date + 1, (now() at time zone 'America/Chicago')::date + 1 from clients where name = 'A';
insert into private.automation_events (client_id, kind, source, external_id, payload, processed_at, error_code)
  select c.id, v.kind, 'test', v.ext, v.payload::jsonb, now(), v.code
  from clients c
  join (values
    ('contact.tag_added', 'e1', '{}', '22023'),
    ('contact.tag_added', 'e2', '{}', null),
    ('opportunity.stage_entered', 'e3', '{}', '22023'),
    ('manual', 'e4', '{"match": {"workflow_id": 0}}', '23503')) v (kind, ext, payload, code) on true
  where c.name = 'A';
update private.automation_events a set payload = jsonb_build_object('match', jsonb_build_object('workflow_id', w.id))
  from workflows w where a.external_id = 'e4' and w.name = 'w2';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from contacts where first_name = 'ka') as ka,
  (select id from contacts where first_name = 'kc') as kc,
  (select id from workflows where name = 'w1') as w1,
  (select id from workflows where name = 'w2') as w2,
  (select id from workflows where name = 'wt') as wt,
  (select id from workflows where name = 'wc') as wc,
  -- noon tomorrow and noon today in A's zone
  (((now() at time zone 'America/Chicago')::date + 1 + time '12:00') at time zone 'America/Chicago') as tomorrow_noon,
  (((now() at time zone 'America/Chicago')::date + 2)::timestamp at time zone 'America/Chicago') as reopens;
grant select on fx to authenticated;

-- A finished test: the steps a test run walked, codes and ids only.
create function pg_temp.steps() returns jsonb language sql as $$
  select '[{"node_id": "n_wait0001", "kind": "waiting", "reason_code": null, "detail": {"until": "2026-10-13T14:00:00.000Z"}},
           {"node_id": "n_mail0001", "kind": "held", "reason_code": "QUIET_HOURS", "detail": {"until": "2026-10-13T14:00:00.000Z", "body": "Hi ka"}},
           {"node_id": "n_mail0001", "kind": "step_done", "reason_code": null, "detail": {"channel": "email"}},
           {"node_id": "n_sms00001", "kind": "blocked", "reason_code": "NO_CONSENT", "detail": {"channel": "sms", "then": "task"}},
           {"node_id": null, "kind": "completed", "reason_code": null, "detail": {}}]'::jsonb
$$;
create function pg_temp.log_lines(p_run bigint) returns text language sql as $$
  select string_agg(concat_ws('|', e.kind, e.node_id, e.reason_code, e.detail::text, e.test, e.actor_user_id = '11111111-1111-1111-1111-111111111111'), ',' order by e.id)
  from public.enrollment_events e where e.enrollment_id = p_run
$$;
grant execute on function pg_temp.steps(), pg_temp.log_lines(bigint) to authenticated;
create temp table logged (who text, run bigint);
grant select, insert on logged to authenticated;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

insert into logged select 'M', workflow_test_log((select w1 from fx), (select ka from fx), pg_temp.steps());
select is((select row(e.test, e.status, e.contact_id = (select ka from fx), e.version_id, e.node_id, e.started_by, e.ended_at is not null)::text
           from enrollments e where e.id = (select run from logged where who = 'M')),
  row(true, 'completed', true, null::bigint, null::text, '11111111-1111-1111-1111-111111111111'::uuid, true)::text,
  'a test run is logged as a finished test run of the contact, started by the member, on no version (it ran the draft)');
select is(pg_temp.log_lines((select run from logged where who = 'M')),
  'started|{}|t|t,'
  || 'waiting|n_wait0001|{"until": "2026-10-13T14:00:00.000Z"}|t,'
  || 'held|n_mail0001|QUIET_HOURS|{"until": "2026-10-13T14:00:00.000Z"}|t,'
  || 'step_done|n_mail0001|{"channel": "email"}|t,'
  || 'blocked|n_sms00001|NO_CONSENT|{"then": "task", "channel": "sms"}|t,'
  || 'completed|{}|t',
  'one line per step in the normal log format, in order, all marked test, the member named on the start line only; a detail keeps only the known keys (no message text)');
select is((select count(*) from workflow_run_counts((select a from fx))), 0::bigint, 'the counts on the list leave the test run out');

-- an A/B split's line keeps the path's number, its id and the split mark (so the run log reads it as a live line); a path that is not an id, a split
-- mark that is not true and any other key are dropped (Task 75, EN72)
insert into logged select 'M-split', workflow_test_log((select w1 from fx), (select ka from fx),
  '[{"node_id": "n_split001", "kind": "branch", "reason_code": null, "detail": {"branch": 1, "path": "p_longpath1", "split": true, "text": "Hi ka"}},
    {"node_id": "n_split001", "kind": "branch", "reason_code": null, "detail": {"branch": 0, "path": "Wendy", "split": "yes"}}]'::jsonb);
select is(pg_temp.log_lines((select run from logged where who = 'M-split')),
  'started|{}|t|t,'
  || 'branch|n_split001|{"path": "p_longpath1", "split": true, "branch": 1}|t,'
  || 'branch|n_split001|{"branch": 0}|t',
  'a split line keeps the path number, its id and the split mark; anything else in a detail is dropped');
select is((select count(*) from workflow_split_counts((select w1 from fx), 'n_split001')), 0::bigint, 'and the split line of a test run is never counted');

select throws_ok($$select workflow_test_log((select w1 from fx), (select kc from fx), pg_temp.steps())$$, '23503', null,
  'a contact of another client is refused');
select throws_ok($$select workflow_test_log((select wt from fx), (select ka from fx), pg_temp.steps())$$, '42501', null,
  'a workflow in the trash is refused');
select throws_ok($$select workflow_test_log((select w1 from fx), (select ka from fx), '[{"kind": "started_twice"}]')$$, '22023', null,
  'a step of an unknown kind is refused');
select throws_ok($$select workflow_test_log((select w1 from fx), (select ka from fx), '[{"kind": "held", "reason_code": "quiet hours"}]')$$, '22023', null,
  'a reason that is not a code is refused');
select throws_ok($$select workflow_test_log((select w1 from fx), (select ka from fx), '[{"kind": "held", "node_id": "Wendy"}]')$$, '22023', null,
  'a node id that is not a step id is refused');
select throws_ok($$select workflow_test_log((select w1 from fx), (select ka from fx), '{"kind": "held"}')$$, '22023', null,
  'steps that are not a list are refused');

-- the gate preview at a time of the test's choosing, with send_anyway
select is(send_gate_preview((select a from fx), (select ka from fx), 'email', 'transactional', (select w1 from fx), null) ->> 'decision', 'send',
  'the preview answers for now by default');
select is((select row(x ->> 'decision', x ->> 'reason', (x ->> 'until')::timestamptz = (select reopens from fx))::text
           from (select send_gate_preview((select a from fx), (select ka from fx), 'email', 'transactional', (select w1 from fx), null, false,
                                          (select tomorrow_noon from fx)) as x) q),
  row('hold', 'CLOSED_DAY', true)::text,
  'at a later time it answers for that time: the closed day holds the message until the business opens');
select is(send_gate_preview((select a from fx), (select ka from fx), 'email', 'transactional', (select w1 from fx), null, true,
                            (select tomorrow_noon from fx)) ->> 'decision', 'send',
  'a step marked send anyway passes the closed day');
select is(client_closed_until((select a from fx), (select tomorrow_noon from fx)), (select reopens from fx),
  'the closed-day pause of a workflow, for the test run');
select is(client_closed_until((select a from fx), now()), null, 'open today');

-- the events the matcher set aside, for the run log
select is((select string_agg(x.kind || ':' || x.error_code, ',' order by x.kind) from workflow_set_aside_events((select w1 from fx)) x),
  'contact.tag_added:22023', 'the run log lists the events of its trigger kinds that were set aside, with their code');
select is((select string_agg(x.kind || ':' || x.error_code, ',') from workflow_set_aside_events((select w2 from fx)) x),
  'manual:23503', 'a manual start set aside shows on the workflow it named');

-- ---------------------------------------------------------------- staff S (assigned to A)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
insert into logged select 'S', workflow_test_log((select w1 from fx), (select ka from fx), '[]');
select is((select count(*) from enrollment_events where enrollment_id = (select run from logged where who = 'S')), 1::bigint,
  'assigned staff log a test run too (an empty test still has its start line)');
select is((select count(*) from workflow_set_aside_events((select w1 from fx))), 1::bigint, 'and see the events set aside');

-- ---------------------------------------------------------------- owner M2 of another agency, then M without MFA
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select workflow_test_log((select w1 from fx), (select ka from fx), '[]')$$, '42501', null, 'another agency cannot log a test run');
select throws_ok($$select send_gate_preview((select a from fx), (select ka from fx), 'email', 'transactional', null, null, false, now())$$, '42501', null,
  'nor preview the gate');
select throws_ok($$select client_closed_until((select a from fx), now())$$, '42501', null, 'nor read the closed days');
select throws_ok($$select * from workflow_set_aside_events((select w1 from fx))$$, '42501', null, 'nor the events set aside');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select workflow_test_log((select w1 from fx), (select ka from fx), '[]')$$, '42501', null, 'not without MFA');
select throws_ok($$select client_closed_until((select a from fx), now())$$, '42501', null, 'nor the closed days without MFA');

-- ---------------------------------------------------------------- grants
reset role;
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.workflow_test_log(bigint, bigint, jsonb)', 'public.client_closed_until(bigint, timestamptz)',
                             'public.workflow_set_aside_events(bigint)',
                             'public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text)']) f,
                unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true, false, true, false, true], 'the four are for members only');
select is((select count(*) from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('workflow_test_log', 'client_closed_until', 'workflow_set_aside_events', 'send_gate_preview')
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  4::bigint, 'each is a postgres-owned security definer with an empty search_path (one send_gate_preview: the old signature is gone)');

select * from finish();
rollback;
