begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(10);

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

-- Fixtures (superuser; rolled back at the end). One agency, owner M, 100 clients (time zones cycle Chicago, Tokyo, UTC).
-- Per client: 1,000 contacts (100 created in the last 60 days, 900 created 90-500 days ago, every tenth imported), 50 deals
-- (20 open, 30 won with closed_at spread over 400 days), 20 tasks (10 overdue), 2 sync jobs and a billing row.
-- Engine Task 16, per client: a workflow that is on and needs twilio (connected), 200 runs (5 failed, 95 completed, 100 waiting, of which
-- one is stalled: its last 6 leases ran out), 2,000 history lines plus one RUNS_PER_DAY refusal an hour ago, and one event set aside an
-- hour ago (beside the 1,000 events its contacts queued).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone)
  select a.id, 'client-' || lpad(g::text, 3, '0'), (array['America/Chicago', 'Asia/Tokyo', 'UTC'])[g % 3 + 1]
  from agencies a cross join generate_series(1, 100) g;
insert into contacts (client_id, first_name, created_at, imported_at)
  select c.id, 'c',
    case when g <= 100 then now() - (g % 59) * interval '1 day' - interval '1 hour'
         else now() - (90 + (g * 37) % 411) * interval '1 day' end,
    case when g % 10 = 0 then now() end
  from clients c cross join generate_series(1, 1000) g;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents, status, closed_at)
  select p.client_id, p.id, s.id, 'deal', g * 100,
    case when g <= 20 then 'open' else 'won' end,
    case when g <= 20 then null else now() - (g * 13 % 400) * interval '1 day' end
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id cross join generate_series(1, 50) g;
insert into tasks (client_id, title, due_at)
  select c.id, 'task', case when g <= 10 then now() - g * interval '1 day' else now() + g * interval '1 day' end
  from clients c cross join generate_series(1, 20) g;
insert into sync_jobs (client_id, direction, mode, status)
  select c.id, 'export', 'full', s from clients c cross join unnest(array['done', 'failed']) s;
insert into client_billing (client_id, monthly_fee_cents) select id, 49700 from clients;
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select id, 'wf', '{}', true, '{contact.created}' from clients;
insert into workflow_versions (client_id, workflow_id, version, definition, needs) select client_id, id, 1, '{}', '{twilio}' from workflows;
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id;
insert into connections (client_id, provider, status) select id, 'twilio', 'connected' from clients;
insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, status, error_code, next_run_at, expired_leases, locked_until)
  select w.client_id, w.id, w.current_version_id, 'contact', g,
    case when g <= 5 then 'failed' when g <= 100 then 'completed' else 'active' end,
    case when g <= 5 then 'TRANSIENT' end,
    case when g > 100 then now() + interval '1 day' end,
    case when g = 200 then 6 else 0 end,
    case when g = 200 then now() + interval '1 minute' end
  from workflows w cross join generate_series(1, 200) g;
insert into enrollment_events (client_id, enrollment_id, workflow_id, kind, created_at)
  select e.client_id, e.id, e.workflow_id, 'step_done', now() - (e.id % 48) * interval '1 hour' from enrollments e cross join generate_series(1, 10) g;
insert into enrollment_events (client_id, workflow_id, kind, reason_code, created_at)
  select client_id, id, 'blocked', 'RUNS_PER_DAY', now() - interval '1 hour' from workflows;
insert into private.automation_events (client_id, kind, source, external_id, processed_at, error_code)
  select id, 'contact.created', 'test', 'aside', now() - interval '1 hour', '23514' from clients;
analyze public.clients, public.contacts, public.opportunities, public.tasks, public.sync_jobs, public.client_billing, public.workflows,
  public.workflow_versions, public.connections, public.enrollments, public.enrollment_events, private.automation_events;

-- Defined by the superuser in the session's temp schema; the owner calls them below and they run as the caller (security invoker).
create function pg_temp.hq_ms() returns numeric language plpgsql as $$
declare
  t0 timestamptz := clock_timestamp();
begin
  perform count(*) from public.agency_hq_summary();
  return extract(epoch from clock_timestamp() - t0) * 1000;
end $$;

create function pg_temp.plan_of(p_function regprocedure) returns text language plpgsql as $$
declare
  line text;
  plan text := '';
begin
  for line in execute 'explain ' || (select prosrc from pg_proc where oid = p_function) loop
    plan := plan || line || E'\n';
  end loop;
  return plan;
end $$;

create function pg_temp.hq_plan() returns text language sql as $$ select pg_temp.plan_of('public.agency_hq_summary()') $$;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is((select count(*) from agency_hq_summary()), 100::bigint, 'one row per client at 100 clients');
select cmp_ok(pg_temp.hq_ms(), '<', 1000::numeric, '100 clients summarize in under a second');
select matches(pg_temp.hq_plan(), 'contacts_new_leads_idx', 'the lead counts read the partial lead index');
select doesnt_match(pg_temp.hq_plan(), 'Seq Scan on contacts', 'no sequential scan of contacts');
select doesnt_match(pg_temp.hq_plan(), 'Seq Scan on enrollments', 'the problem count reads the partial run index');
select matches(pg_temp.hq_plan(), 'enrollments_problem_idx', 'the failed and paused runs are read through enrollments_problem_idx');
select doesnt_match(pg_temp.hq_plan(), 'Seq Scan on enrollment_events_' || to_char(now(), 'YYYY_MM'),
  'the refusals are read through the run history index, not a scan of this month''s history');
select matches(pg_temp.hq_plan(), 'Index Cond: [^\n]*enrollment_id IS NULL',
  'the RUNS_PER_DAY refusals keep enrollment_id IS NULL in the index condition (Task 17 carry 8)');
select is((select sum(workflow_problems) from agency_hq_summary()), 800::bigint, 'each client counts its 5 failed runs, the refusal, the set-aside event and the stalled run');

-- The helper's own plan (a definer: the caller's EXPLAIN shows it as one function scan). Explained as the superuser, with owner M's claims.
reset role;
select doesnt_match(pg_temp.plan_of('public.hq_engine_problems()'), 'Seq Scan on (enrollments|automation_events)\M',
  'stalled runs and set-aside events are read through their partial indexes');
select * from finish();
rollback;
