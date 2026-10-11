begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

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

-- Task 74: recurring waits ("every Tuesday at 9:00") ask private.next_fire for their next day and time, in the workflow's zone; a time the
-- clocks skip moves to the change, and a time that happens twice fires once, at its first occurrence. Condition waits wake on any event for
-- their run, and a wake that arrives while the executor holds the run (its re-check or its arrival is in progress) is marked late, so the
-- step's own write leaves it due at once (carry 1). Fixtures (superuser; rolled back at the end): client A (America/Chicago, back-dated),
-- contacts k1..k4, a pipeline with stage new and a deal of no contact; workflow wc (manual trigger) whose first step n_wait01 waits until
-- a deal is won, then n_next01; runs r1..r5 of wc as each test says.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, created_at) select id, 'A', 'America/Chicago', now() - interval '1 day' from agencies;
set local engine.bulk = on;  -- fixture records start nothing
insert into contacts (client_id, first_name) select c.id, v.n from clients c cross join (values ('k1'), ('k2'), ('k3'), ('k4')) v (n);
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new', 'New', 0, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name) select client_id, pipeline_id, id, 'no contact' from pipeline_stages;
set local engine.bulk = off;

create function pg_temp.wf() returns bigint language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := '{"schema": 1, "settings": {}, "goals": [], "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}],
                   "nodes": [{"id": "n_wait01", "type": "wait", "max_days": 30,
                              "wait": {"kind": "conditions", "recheck_minutes": 60, "on_timeout": [],
                                       "when": {"any": [{"all": [{"field": "deal.status", "op": "eq", "value": "won"}]}]}}},
                             {"id": "n_next01", "type": "exit"}]}';
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, 'wc', v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = '{manual}' where id = v_w;
  return v_w;
end $$;
-- a live run of wc at a node, with a wait and a time it is next due; leased (as engine_claim leases it) when p_leased
create function pg_temp.run(p_contact text, p_node text, p_wait jsonb, p_leased boolean, p_deal boolean default false) returns bigint
language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, wait, locked_until)
  select w.client_id, w.id, w.current_version_id, k.id, case when p_deal then 'opportunity' else 'contact' end,
         case when p_deal then (select id from opportunities) else k.id end,
         p_node, 2, now() + interval '1 hour', p_wait, case when p_leased then now() + interval '120 seconds' end
  from workflows w left join contacts k on k.first_name = p_contact
  where w.name = 'wc'
  returning id;
$$;
create function pg_temp.event(p_contact text, p_n int) returns bigint language sql as $$
  select engine_event_add(k.client_id, 'contact.tag_added', 'test', 'tag-' || p_n, 'contact', k.id, k.id, '{"match": {"tag": "x"}}')
  from contacts k where k.first_name = p_contact;
$$;

select pg_temp.wf();
create temp table fx as
select (select id from clients) as a,
       pg_temp.run('k1', 'n_wait01', jsonb_build_object('node', 'n_wait01', 'conditions', true, 'timeout_at', now() + interval '30 days'), true) as r1,  -- re-checking
       pg_temp.run('k2', 'n_wait01', '{}', true) as r2,  -- arriving: its wait is not set yet
       pg_temp.run('k3', 'n_wait01', jsonb_build_object('node', 'n_wait01', 'conditions', true, 'timeout_at', now() + interval '30 days'), false) as r3,  -- held
       pg_temp.run('k4', 'n_next01', '{}', true) as r4,  -- another step, leased
       pg_temp.run(null, 'n_wait01', jsonb_build_object('node', 'n_wait01', 'conditions', true, 'timeout_at', now() + interval '30 days'), false, true) as r5;  -- a deal's
grant select on fx to authenticated;

-- ---------------------------------------------------------------- the next day and time (private.next_fire)

select is(private.next_fire('{"weekdays": [2], "at": "09:00"}', 'America/Los_Angeles', '2026-10-14 15:00Z'), '2026-10-20 16:00:00+00',
  'from Wednesday 8:00 AM in Los Angeles, the next Tuesday 9:00 there');
select is(private.next_fire('{"weekdays": [0], "at": "02:30"}', 'America/Chicago', '2026-03-07 12:00Z'), '2026-03-08 08:00:00+00',
  'spring forward: a 2:30 that does not exist moves to 3:00, when the clocks change');
select is(private.next_fire('{"daily_at": "02:30"}', 'America/Chicago', '2026-03-08 08:00Z'), '2026-03-09 07:30:00+00',
  '... once: from 3:00 that night the next 2:30 is the next day''s (schedules alike)');
select is(private.next_fire('{"weekdays": [0], "at": "01:30"}', 'Europe/London', '2026-03-28 12:00Z'), '2026-03-29 01:00:00+00',
  'in London the skipped 1:30 moves to 2:00 summer time');
select is(private.next_fire('{"daily_at": "02:15"}', 'Australia/Lord_Howe', '2026-10-03 12:00Z'), '2026-10-03 15:30:00+00',
  'a half-hour change (Lord Howe): the skipped 2:15 moves to 2:30');
select is(private.next_fire('{"weekdays": [0], "at": "01:30"}', 'America/Chicago', '2026-10-31 12:00Z'), '2026-11-01 06:30:00+00',
  'fall back: a 1:30 that happens twice is its first occurrence (daylight time)');
select is(private.next_fire('{"weekdays": [0], "at": "01:30"}', 'America/Chicago', '2026-11-01 06:30Z'), '2026-11-08 07:30:00+00',
  '... and fires once: from that 1:30 the next is a week later, not the repeated hour');
select is(private.next_fire('{"daily_at": "01:30"}', 'America/Chicago', '2026-11-01 06:45Z'), '2026-11-02 07:30:00+00',
  '... a daily 1:30 reached during the repeated hour waits for the next day');
select is(private.next_fire('{"month_days": [1, 15], "at": "09:00"}', 'America/Chicago', '2026-10-14 15:00Z'), '2026-10-15 14:00:00+00',
  'month days: the next of the 1st or the 15th at 9:00');
select ok(not has_function_privilege('authenticated', 'private.local_instant(timestamp without time zone, text)', 'execute')
          and not has_function_privilege('anon', 'private.local_instant(timestamp without time zone, text)', 'execute')
          and not has_function_privilege('service_role', 'private.local_instant(timestamp without time zone, text)', 'execute')
          and (select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.local_instant(timestamp without time zone, text)'::regprocedure),
  'private.local_instant: no API role calls it, search_path empty');

-- ---------------------------------------------------------------- engine_next_fire: the workflow's zone, else the client's

select is(engine_next_fire((select a from fx), '{"weekdays": [2], "at": "09:00"}', 'America/Los_Angeles', '2026-10-14 15:00Z'), '2026-10-20 16:00:00+00',
  'engine_next_fire in the zone it is given (the contact''s)');
select is(engine_next_fire((select a from fx), '{"weekdays": [2], "at": "09:00"}', null, '2026-10-14 15:00Z'), '2026-10-20 14:00:00+00',
  'no zone given: the client''s (Chicago)');
select is(engine_next_fire(0, '{"weekdays": [2], "at": "09:00"}', null, '2026-10-14 15:00Z'), null, 'a client that does not exist: no time');
select throws_ok($$select engine_next_fire((select a from fx), '{"weekdays": [], "at": "09:00"}', null, now())$$, '22023', null, 'no day chosen is refused');
select ok(has_function_privilege('service_role', 'public.engine_next_fire(bigint, jsonb, text, timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'public.engine_next_fire(bigint, jsonb, text, timestamptz)', 'execute')
          and not has_function_privilege('anon', 'public.engine_next_fire(bigint, jsonb, text, timestamptz)', 'execute')
          and (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.engine_next_fire(bigint, jsonb, text, timestamptz)'::regprocedure)
          and to_regprocedure('public.engine_next_fire(jsonb, text, timestamptz)') is null,
  'engine_next_fire is the service role''s, a definer with an empty search_path; the old form is gone');

-- ---------------------------------------------------------------- a wake while the step holds the run (carry 1)

select pg_temp.event('k1', 1), pg_temp.event('k2', 2), pg_temp.event('k3', 3), pg_temp.event('k4', 4);
select engine_event_add((select a from fx), 'opportunity.stage_entered', 'test', 'deal-1', 'opportunity', (select id from opportunities), null, '{"match": {}}');
select engine_match_events(50);

select is((select row(wait -> 'late', wait ? 'conditions', next_run_at = now())::text from enrollments where id = (select r1 from fx)), '(true,t,t)',
  'a leased run re-checking its conditions is marked late and due now, its wait kept');
select is((select row(wait -> 'late', next_run_at = now())::text from enrollments where id = (select r2 from fx)), '(true,t)',
  'a leased run arriving at a condition wait (its wait not set yet) is marked late too');
select is((select row(wait -> 'late', next_run_at = now())::text from enrollments where id = (select r3 from fx)), '(,t)',
  'a run held at its condition wait is due now, with no mark');
select is((select row(wait -> 'late', next_run_at > now())::text from enrollments where id = (select r4 from fx)), '(,t)',
  'a leased run at another step is left alone');
select is((select next_run_at = now() from enrollments where id = (select r5 from fx)), true, 'a deal''s run with no contact wakes on its deal''s event');

-- the step then writes what it decided: the late mark makes it due now
select ok(engine_hold((select a from fx), (select r1 from fx), (select locked_until from enrollments where id = (select r1 from fx)),
                      now() + interval '1 hour', 'CONDITION_WAIT', '{}', 0, true), 'the re-check''s quiet hold is written');
select is((select row(next_run_at = now(), wait ? 'late', wait ? 'conditions', error_code, locked_until)::text from enrollments where id = (select r1 from fx)),
  '(t,f,t,CONDITION_WAIT,)', '... and, marked late, the run is due now: its next claim re-checks within a tick');
select is((select count(*) from enrollment_events where enrollment_id = (select r1 from fx) and kind = 'held'), 0::bigint, '... with no history line (quiet)');
select is(engine_apply((select a from fx), (select r2 from fx), (select locked_until from enrollments where id = (select r2 from fx)), 'n_wait01', 2,
                       '{"kind": "none"}', jsonb_build_object('node_id', 'n_wait01', 'next_run_at', now() + interval '1 hour',
                                                              'wait', jsonb_build_object('node', 'n_wait01', 'conditions', true, 'timeout_at', now() + interval '30 days'))) ->> 'applied',
  'true', 'the arrival sets its wait');
select is((select row(next_run_at = now(), wait ? 'late', wait ? 'conditions', visit_no)::text from enrollments where id = (select r2 from fx)), '(t,f,t,3)',
  '... and, marked late, is due now instead of in an hour');

-- without a mark, a quiet hold waits for its time, and a new claim takes the mark off
update enrollments set locked_until = now() + interval '120 seconds' where id = (select r3 from fx);
select ok(engine_hold((select a from fx), (select r3 from fx), (select locked_until from enrollments where id = (select r3 from fx)),
                      now() + interval '1 hour', 'CONDITION_WAIT', '{}', 0, true), 'a quiet hold with no mark');
select is((select next_run_at = now() + interval '1 hour' from enrollments where id = (select r3 from fx)), true, '... waits until its next check');
update enrollments set wait = wait || '{"late": true}', next_run_at = now() - interval '1 second', locked_until = null where id = (select r4 from fx);
select is((select count(*) from engine_claim(25) c where c.id = (select r4 from fx)), 1::bigint, 'a marked run is claimed');
select is((select wait ? 'late' from enrollments where id = (select r4 from fx)), false, '... and the claim takes the mark off');

-- an event with no run of the contact at a condition wait wakes nothing
select pg_temp.event('k4', 5);
select engine_match_events(50);
select is((select count(*) from enrollments where id = (select r4 from fx) and wait ? 'late'), 0::bigint, 'an event for a contact with no condition wait marks nothing');

select * from finish();
rollback;
