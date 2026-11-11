begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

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

-- Fixtures (superuser; rolled back at the end).
-- M  = owner of agency 1   S = staff of agency 1, assigned to A, B and T   M2 = owner of agency 2   O = outsider (member of no agency)
-- Agency 1 clients: A (America/Chicago), T (Asia/Tokyo), B (UTC), X (archived). Agency 2 client: C.
-- wk(tz) is the start of the client's local Monday, mo(tz) the start of its local month (both as timestamptz).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, status, created_at)
  select a.id, v.n, v.tz, v.st, v.created
  from agencies a
  join (values
    ('agency-1', 'A', 'America/Chicago', 'active', '2026-01-15 20:00:00+00'::timestamptz),
    ('agency-1', 'T', 'Asia/Tokyo', 'active', '2026-01-15 20:00:00+00'),
    ('agency-1', 'B', 'UTC', 'active', '2026-01-15 20:00:00+00'),
    ('agency-1', 'X', 'UTC', 'archived', '2026-01-15 20:00:00+00'),
    ('agency-2', 'C', 'UTC', 'active', '2026-01-15 20:00:00+00')) v (an, n, tz, st, created) on v.an = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name in ('A', 'B', 'T');
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;

-- Contacts. A: just before and just after its local Monday, plus an imported one (not a lead) after it.
insert into contacts (client_id, first_name, created_at, imported_at)
  select c.id, 'a', v.at, v.imp
  from clients c
  cross join lateral (select date_trunc('week', now() at time zone 'America/Chicago') at time zone 'America/Chicago' as wk) w
  cross join lateral (values
    (w.wk - interval '1 minute', null::timestamptz),
    (w.wk + interval '1 minute', null),
    (w.wk + interval '2 minutes', now())) v (at, imp)
  where c.name = 'A';
-- T: just before and just after its local Monday.
insert into contacts (client_id, first_name, created_at)
  select c.id, 't', v.at
  from clients c
  cross join lateral (select date_trunc('week', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo' as wk) w
  cross join lateral (values (w.wk - interval '1 minute'), (w.wk + interval '1 minute')) v (at)
  where c.name = 'T';
-- B (UTC): local today - 6 at 00:01 (inside the 7 dates), today - 7 at 23:59 (outside), and one 70 days old (outside the scan window).
insert into contacts (client_id, first_name, created_at)
  select c.id, 'b', v.at
  from clients c
  cross join lateral (values
    ((((now() at time zone 'UTC')::date - 6)::timestamp + interval '1 minute') at time zone 'UTC'),
    ((((now() at time zone 'UTC')::date - 7)::timestamp + interval '23 hours 59 minutes') at time zone 'UTC'),
    (now() - interval '70 days')) v (at)
  where c.name = 'B';

-- B also has two contacts dated in the future (2 days ahead, and the year 10000): a member can insert any date, and neither is a lead yet.
insert into contacts (client_id, first_name, created_at)
  select c.id, 'b-future', v.at
  from clients c
  cross join lateral (values (now() + interval '2 days'), ('10000-01-01 00:00:00+00'::timestamptz)) v (at)
  where c.name = 'B';

-- Deals. A: open 1000 and 2500, one lost; won 100 just before and 250 just after the start of its local month.
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents, status, closed_at)
  select c.id, p.id, s.id, 'deal', v.cents, v.st, v.closed
  from clients c
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id
  cross join lateral (select date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago' as mo) m
  cross join lateral (values
    (1000, 'open', null::timestamptz),
    (2500, 'open', null),
    (400, 'lost', now()),
    (100, 'won', m.mo - interval '1 minute'),
    (250, 'won', m.mo + interval '1 minute')) v (cents, st, closed)
  where c.name = 'A';
-- A also has a won deal closed in the future (a member can insert any date): it is not won this month.
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents, status, closed_at)
  select c.id, p.id, s.id, 'future deal', 5000, 'won', now() + interval '1 day'
  from clients c
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id
  where c.name = 'A';
-- T: won 7 just before and 70 just after the start of its local month.
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents, status, closed_at)
  select c.id, p.id, s.id, 'deal', v.cents, 'won', v.closed
  from clients c
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id
  cross join lateral (select date_trunc('month', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo' as mo) m
  cross join lateral (values (7, m.mo - interval '1 minute'), (70, m.mo + interval '1 minute')) v (cents, closed)
  where c.name = 'T';

-- Payments (engine Task 24). A: 300 paid just before and 4000 just after the start of its local month (200 of it refunded), a failed one,
-- and one paid in the future; collected this month is 4000 - 200.
insert into payments (client_id, provider, provider_payment_id, amount_cents, refunded_cents, status, paid_at)
  select c.id, 'stripe', v.ref, v.cents, v.refunded, v.st, v.paid
  from clients c
  cross join lateral (select date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago' as mo) m
  cross join lateral (values
    ('p1', 300, 0, 'succeeded', m.mo - interval '1 minute'),
    ('p2', 4000, 200, 'partially_refunded', m.mo + interval '1 minute'),
    ('p3', 900, 0, 'failed', null::timestamptz),
    ('p4', 500, 0, 'succeeded', now() + interval '1 day')) v (ref, cents, refunded, st, paid)
  where c.name = 'A';

-- Tasks. A: open tasks due at 12:00 local on (today - 5) and one hour ago, a done task that is overdue, and one due tomorrow.
insert into tasks (client_id, title, due_at, done_at)
  select c.id, 'task', v.due, v.done
  from clients c
  cross join lateral (values
    (((((now() at time zone 'America/Chicago')::date - 5)::timestamp + interval '12 hours') at time zone 'America/Chicago'), null::timestamptz),
    (now() - interval '1 hour', null),
    (now() - interval '2 hours', now()),
    (now() + interval '1 day', null)) v (due, done)
  where c.name = 'A';

-- A also has two open tasks with a due date no one would enter (a member can insert any date): one in BC, one 6 years back. Neither is dated or counted.
insert into tasks (client_id, title, due_at)
  select c.id, 'ancient task', v.due
  from clients c
  cross join lateral (values ('0044-03-15 12:00:00+00 BC'::timestamptz), (now() - interval '6 years')) v (due)
  where c.name = 'A';

-- Sync jobs. A: done, then failed (the failed one has the higher id).
insert into sync_jobs (client_id, direction, mode, status) select id, 'export', 'full', 'done' from clients where name = 'A';
insert into sync_jobs (client_id, direction, mode, status) select id, 'export', 'full', 'failed' from clients where name = 'A';

-- Billing. A: active, 49700 cents a month.
insert into client_billing (client_id, monthly_fee_cents) select id, 49700 from clients where name = 'A';
-- PL15: T is an own account that still has a fee on its billing record (99900), which HQ must leave out of recurring revenue; A is on a plan
-- (not an own account) and B has no plan row at all.
insert into client_billing (client_id, monthly_fee_cents) select id, 99900 from clients where name = 'T';
insert into client_plans (client_id, plan_key, internal) select id, 'starter', false from clients where name = 'A';
insert into client_plans (client_id, internal) select id, true from clients where name = 'T';

-- Workflows (engine Task 16). a-on is on and its live version 2 needs twilio (version 1 needed resend); a-off and b-off are off and need
-- google and twilio; t-on is on. C: c-sched is on with a schedule that stopped (no next fire), c-trash is the same in the trash (its
-- version needs twilio, it also starts by hand), c-off the same switched off, c-live a schedule with its next fire set, c-lead (off) starts
-- on a new contact or by hand. X (archived, not assigned to staff S): x-on starts on a new contact. B's b-trash is on but in the trash
-- (Task 92-9 fix round 1, M-4: it must not count as a workflow switched on).
insert into workflows (client_id, name, draft, enabled, trigger_kinds, next_fire_at, deleted_at)
  select c.id, v.n, '{}', v.enabled, v.kinds, v.next_fire, v.deleted
  from clients c
  join (values
    ('A', 'a-on', true, '{contact.created}'::text[], null::timestamptz, null::timestamptz),
    ('A', 'a-off', false, '{contact.created}', null, null),
    ('B', 'b-off', false, '{contact.created}', null, null),
    ('B', 'b-trash', true, '{contact.created}', null, now()),
    ('T', 't-on', true, '{contact.created}', null, null),
    ('C', 'c-sched', true, '{schedule}', null, null),
    ('C', 'c-trash', true, '{schedule,manual}', null, now()),
    ('C', 'c-off', false, '{schedule}', null, null),
    ('C', 'c-live', true, '{schedule}', now() + interval '1 day', null),
    ('C', 'c-lead', false, '{contact.created,manual}', null, null),
    ('X', 'x-on', true, '{contact.created}', null, null)) v (cn, n, enabled, kinds, next_fire, deleted) on v.cn = c.name;
insert into workflow_versions (client_id, workflow_id, version, definition, needs)
  select w.client_id, w.id, v.version, '{}', v.needs
  from workflows w
  join (values ('a-on', 1, '{resend}'::text[]), ('a-on', 2, '{twilio}'), ('a-off', 1, '{google}'), ('b-off', 1, '{twilio}'), ('b-trash', 1, '{}'), ('t-on', 1, '{}'),
               ('c-sched', 1, '{}'), ('c-trash', 1, '{twilio}'), ('c-off', 1, '{}'), ('c-live', 1, '{}'), ('c-lead', 1, '{}'),
               ('x-on', 1, '{}')) v (n, version, needs) on v.n = w.name;
update workflows w set current_version_id = (select v.id from workflow_versions v where v.workflow_id = w.id order by v.version desc limit 1);

-- Connections. A: twilio stopped working and a-on needs it (counts); google is needed only by the off workflow, resend only by a-on's old
-- version, microsoft by nothing. B: twilio stopped working, needed only by the off workflow. T: twilio works. C: twilio stopped working,
-- needed only by the trashed c-trash.
insert into connections (client_id, provider, status)
  select c.id, v.p, v.st
  from clients c
  join (values ('A', 'twilio', 'invalid'), ('A', 'google', 'invalid'), ('A', 'resend', 'invalid'), ('A', 'microsoft', 'invalid'),
               ('B', 'twilio', 'invalid'), ('T', 'twilio', 'connected'), ('C', 'twilio', 'invalid')) v (cn, p, st) on v.cn = c.name;

-- Getting started facts (Task 92-9, C126): A has two locations (the first, lowest id, is the client's); T's sending settings name Resend.
insert into locations (client_id, name, phone, address) select id, 'main', '+13125550100', '1 Main St, Chicago, IL 60601' from clients where name = 'A';
insert into locations (client_id, name) select id, 'second' from clients where name = 'A';
insert into messaging_settings (client_id, email_provider) select id, 'resend' from clients where name = 'T';

-- Runs (each its own subject). A: one failed and one a guard paused (count); one running, one completed, one removed. B: one paused
-- because its workflow is off, a test run that failed and one a guard paused (none count). T: one stalled (counts; staff S reads it too,
-- so a source limited to owners and admins fails). C: one the visit guard paused (counts), one
-- whose last 6 leases ran out and is leased again (stalled, EN43: counts), and two that are not stalled (no lease; only 5 ran out); a
-- stalled test run, and a failed and a stalled run of the trashed c-trash (none count).
insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, status, error_code, test, expired_leases, locked_until)
  select w.client_id, w.id, w.current_version_id, 'contact', v.subject, v.st, v.code, v.test, v.leases, v.locked
  from workflows w
  join (values
    ('a-on', 1, 'failed', 'TRANSIENT', false, 0, null::timestamptz),
    ('a-on', 2, 'paused', 'SELF_TRIGGER', false, 0, null),
    ('a-on', 3, 'active', null, false, 0, null),
    ('a-on', 4, 'completed', null, false, 0, null),
    ('a-on', 5, 'exited', 'REMOVED', false, 0, null),
    ('b-off', 1, 'paused', 'WORKFLOW_OFF', false, 0, null),
    ('b-off', 2, 'failed', 'TRANSIENT', true, 0, null),
    ('b-off', 3, 'paused', 'SELF_TRIGGER', true, 0, null),
    ('t-on', 1, 'active', null, false, 6, now() + interval '1 minute'),
    ('c-sched', 1, 'paused', 'LOOP_NODE_VISITS', false, 0, null),
    ('c-sched', 2, 'active', null, false, 6, now() + interval '1 minute'),
    ('c-sched', 3, 'active', null, false, 6, null),
    ('c-sched', 4, 'active', null, false, 5, now() + interval '1 minute'),
    ('c-sched', 5, 'active', null, true, 6, now() + interval '1 minute'),
    ('c-trash', 1, 'failed', 'TRANSIENT', false, 0, null),
    ('c-trash', 2, 'active', null, false, 6, now() + interval '1 minute')) v (n, subject, st, code, test, leases, locked) on v.n = w.name;

-- Run history of T: one RUNS_PER_DAY refusal an hour ago (counts); one 25 hours ago, a test line and another refusal reason (none count).
-- C: a RUNS_PER_DAY refusal of the trashed c-trash an hour ago (does not count).
insert into enrollment_events (client_id, workflow_id, kind, reason_code, test, created_at)
  select w.client_id, w.id, 'blocked', v.code, v.test, v.at
  from workflows w
  cross join (values ('RUNS_PER_DAY', false, now() - interval '1 hour'), ('RUNS_PER_DAY', false, now() - interval '25 hours'),
                     ('RUNS_PER_DAY', true, now() - interval '1 hour'), ('REENTRY_LIVE', false, now() - interval '1 hour')) v (code, test, at)
  where w.name = 't-on';
insert into enrollment_events (client_id, workflow_id, kind, reason_code, created_at)
  select w.client_id, w.id, 'blocked', 'RUNS_PER_DAY', now() - interval '1 hour' from workflows w where w.name = 'c-trash';

-- Events of C the matcher set aside with an error: a new contact an hour ago (counts, for c-lead) and 25 hours ago (does not); one it
-- matched an hour ago; a manual start of the trashed c-trash an hour ago (does not count: c-lead also starts by hand, but the start names
-- c-trash). X: a new contact set aside an hour ago (for x-on).
insert into private.automation_events (client_id, kind, source, external_id, processed_at, error_code)
  select c.id, 'contact.created', 'test', v.ext, v.at, v.code
  from clients c
  cross join (values ('e1', now() - interval '1 hour', '23514'), ('e2', now() - interval '25 hours', '23514'), ('e3', now() - interval '1 hour', null)) v (ext, at, code)
  where c.name = 'C';
insert into private.automation_events (client_id, kind, source, external_id, payload, processed_at, error_code)
  select w.client_id, 'manual', 'test', 'm1', jsonb_build_object('match', jsonb_build_object('workflow_id', w.id)), now() - interval '1 hour', '23514'
  from workflows w where w.name = 'c-trash';
insert into private.automation_events (client_id, kind, source, external_id, processed_at, error_code)
  select id, 'contact.created', 'test', 'x1', now() - interval '1 hour', '23514' from clients where name = 'X';
-- EN51 (Task 17 fix round 1): two webhook leads of C set aside an hour ago. The one whose delivery made the contact (created: true) was
-- also meant for "Contact created", so it counts for c-lead; the one matched to a contact that existed does not (no workflow of C starts on
-- a new lead).
insert into private.automation_events (client_id, kind, source, external_id, payload, processed_at, error_code)
  select c.id, 'lead.received', 'test', v.ext, jsonb_build_object('match', jsonb_build_object('source', 'webhook') || v.m), now() - interval '1 hour', '23514'
  from clients c cross join (values ('l1', '{"created": true}'::jsonb), ('l2', '{}'::jsonb)) v (ext, m)
  where c.name = 'C';

-- The reasons workflow_problems(client) gives, as reason:workflow (or provider):count, in order.
create function pg_temp.reasons(p_client text) returns text[] language sql as $$
  select coalesce(array_agg(x.r order by x.r), '{}')
  from (select p.reason || ':' || coalesce(w.name, p.provider) || ':' || p.problems as r
        from public.workflow_problems((select id from public.clients where name = p_client)) p
        left join public.workflows w on w.id = p.workflow_id) x
$$;
-- Clients whose HQ count is not the sum of the reasons the workflow list names (EN61: whoever follows the flag finds why).
create function pg_temp.disagree() returns bigint language sql as $$
  select count(*) from public.agency_hq_summary() s
  where s.workflow_problems <> coalesce((select sum(p.problems) from public.workflow_problems(s.client_id) p), 0)
$$;

-- ---------------------------------------------------------------- owner M (MFA done)
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select results_eq($$select name from agency_hq_summary()$$, array['A', 'B', 'T'], 'owner gets one row per active client of the agency, none archived, none of another agency');
select is((select leads_week from agency_hq_summary() where name = 'A'), 1, 'leads_week starts at Chicago''s own Monday and skips imported contacts');
select is((select leads_week from agency_hq_summary() where name = 'T'), 1, 'leads_week starts at Tokyo''s own Monday');
select is((select won_month_cents from agency_hq_summary() where name = 'A'), 250::bigint, 'won this month uses Chicago''s own month');
select is((select won_month_cents from agency_hq_summary() where name = 'T'), 70::bigint, 'won this month uses Tokyo''s own month');
select is((select leads_7d from agency_hq_summary() where name = 'B'), 1, 'leads_7d counts the last 7 local dates');
select is((select collected_month_cents from agency_hq_summary() where name = 'A'), 3800::bigint, 'collected this month uses Chicago''s own month, net of refunds, paid payments only');
select is((select collected_month_cents from agency_hq_summary() where name = 'B'), 0::bigint, 'a client with no payments collected 0, not null');
select ok((select last_lead_on = today - 6 from agency_hq_summary() where name = 'B'), 'last_lead_on is the newest lead''s local date, ignoring leads outside the window');
select is((select array[open_value_cents, overdue_tasks] from agency_hq_summary() where name = 'A'), array[3500, 2]::bigint[], 'open value sums open deals; overdue counts open tasks past due');
select ok((select oldest_overdue_on = today - 5 from agency_hq_summary() where name = 'A'), 'oldest_overdue_on is the local date of the oldest overdue task');
select is((select last_sync_status from agency_hq_summary() where name = 'A'), 'failed', 'last_sync_status is the newest job''s status');
select is((select row(open_value_cents, won_month_cents, overdue_tasks, last_sync_status, billing_status)::text from agency_hq_summary() where name = 'B'), '(0,0,0,,)', 'a client with no data gets zeros and nulls, not a missing row');
select is((select billing_status || ':' || monthly_fee_cents from agency_hq_summary() where name = 'A'), 'active:49700', 'owner gets the billing columns');
select is((select leads_7d = 1 and last_lead_on = today - 6 from agency_hq_summary() where name = 'B'), true, 'a contact dated in the future is not a lead: it does not count and does not hide a quiet client');
select is((select overdue_tasks = 2 and oldest_overdue_on = today - 5 from agency_hq_summary() where name = 'A'), true, 'an open task due in BC or more than 5 years back is ignored');
select is((select won_month_cents from agency_hq_summary() where name = 'A'), 250::bigint, 'a deal won in the future is not won this month');
select is((select client_since from agency_hq_summary() where name = 'T'), '2026-01-16'::date, 'client_since is the creation date in the client''s own time zone');
select is((select row(billing_status, monthly_fee_cents, term_ends_on, started_on, went_live_on)::text from agency_hq_summary() where name = 'T'), '(,,,,)', 'PL15: an own account with a fee on its billing record shows no billing column');
select is((select coalesce(sum(monthly_fee_cents), 0) from agency_hq_summary() where billing_status in ('active', 'past_due')), 49700::numeric, 'PL15: the recurring revenue the page sums keeps a client on a plan and leaves the own account out');
select is((select workflow_problems from agency_hq_summary() where name = 'A'), 3, 'failed runs, guard pauses and invalid needed connections count');
select is((select workflow_problems from agency_hq_summary() where name = 'B'), 0, 'runs paused because the workflow is off and test runs do not count');
select is((select workflow_problems from agency_hq_summary() where name = 'T'), 2, 'a RUNS_PER_DAY refusal in the last 24 hours and a stalled run count');
select is((select count(*) from agency_hq_summary() where workflow_problems is null), 0::bigint, 'a client with no runs has 0, not null');
select results_eq($$select client_id from hq_engine_problems() order by 1$$, $$select id from clients where name in ('T', 'X') order by 1$$,
  'owner M''s engine problems are T''s stalled run and the archived client X''s set-aside event, none of agency 2''s');
select is(pg_temp.reasons('A'), array['connection:twilio:1', 'failed:a-on:1', 'paused:a-on:1'], 'the workflow list names A''s reasons: a failed run, a guard pause, a broken connection');
select is(pg_temp.reasons('T'), array['refused:t-on:1', 'stalled:t-on:1'], 'the workflow list names T''s refusal and stalled run');
select is(pg_temp.reasons('B'), '{}'::text[], 'the workflow list names nothing for B');
select is(pg_temp.reasons('C'), '{}'::text[], 'workflow_problems gives nothing of another agency''s client');
select is(pg_temp.disagree(), 0::bigint, 'every HQ count is the sum of the reasons the workflow list names (owner M)');
select is((select array_agg(name || ':' || has_contact || ':' || workflow_on order by name) from agency_hq_summary()),
  array['A:true:true', 'B:true:false', 'T:true:true'],
  'Getting started (C126): whether each client has a contact, and a workflow switched on and not in Deleted (B''s are off or in the trash)');
select is((select location_phone || ' | ' || location_address from agency_hq_summary() where name = 'A'), '+13125550100 | 1 Main St, Chicago, IL 60601',
  'the first location''s phone and address');
select is((select row(location_phone, location_address, email_provider, sms_provider)::text from agency_hq_summary() where name = 'B'), '(,,,)',
  'no location and no sending settings: nulls');
select is((select email_provider || ':' || sms_provider from agency_hq_summary() where name = 'T'), 'resend:twilio', 'the sending settings'' providers');
select is((select connections from agency_hq_summary() where name = 'T'), '[{"provider": "twilio", "status": "connected", "scopes": []}]'::jsonb,
  'the connections: provider, status and scopes only');
select is((select jsonb_array_length(connections) from agency_hq_summary() where name = 'A'), 4, 'every connection of the client');

-- ---------------------------------------------------------------- staff S (MFA done)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select results_eq($$select name from agency_hq_summary()$$, array['A', 'B', 'T'], 'staff gets the clients RLS shows them');
select is((select count(*) from agency_hq_summary() where num_nonnulls(billing_status, monthly_fee_cents, term_ends_on, started_on, went_live_on) > 0), 0::bigint, 'staff receives no billing column from agency_hq_summary');
select is((select array_agg(workflow_problems order by name) from agency_hq_summary()), array[3, 0, 2], 'staff gets the same workflow problem counts for the clients assigned to them');
select is((select array_agg(name || ':' || has_contact || ':' || workflow_on || ':' || jsonb_array_length(connections) order by name) from agency_hq_summary()),
  array['A:true:true:4', 'B:true:false:1', 'T:true:true:1'], 'staff get the same Getting started facts for the clients assigned to them');
select results_eq($$select client_id from hq_engine_problems()$$, $$select id from clients where name = 'T'$$,
  'staff S gets the engine problem of T, assigned to them, and none of X, not assigned');
select is(pg_temp.reasons('A'), array['connection:twilio:1', 'failed:a-on:1', 'paused:a-on:1'], 'staff reads the same reasons for a client assigned to them');
select is(pg_temp.reasons('T'), array['refused:t-on:1', 'stalled:t-on:1'], 'staff reads a stalled run of a client assigned to them (Task 17 carry 7)');

-- ---------------------------------------------------------------- owner M2 of the other agency
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select results_eq($$select name from agency_hq_summary()$$, array['C'], 'another agency sees only its own client');
select is((select has_contact || ':' || workflow_on from agency_hq_summary() where name = 'C'), 'false:true', 'C has no contact and a workflow on');
select is((select row(leads_7d, leads_week, last_lead_on)::text from agency_hq_summary() where name = 'C'), '(0,0,)', 'a client with no contacts gets zero leads and no last lead date, not nulls');
select is((select workflow_problems from agency_hq_summary() where name = 'C'), 5,
  'a visit-guard pause, a schedule that stopped, a stalled run and two events set aside in the last 24 hours (a new contact, a lead that made one) count');
select is(pg_temp.reasons('C'), array['paused:c-sched:1', 'schedule:c-sched:1', 'set_aside:c-lead:2', 'stalled:c-sched:1'],
  'the workflow list names C''s reasons; nothing of the trashed workflow, no stalled test run, no lead matched to a contact that existed');
select is((select array_agg(kind order by id) from workflow_set_aside_events((select id from workflows where name = 'c-lead'))),
  array['contact.created', 'contact.created', 'lead.received'],
  'c-lead''s run log lists its set-aside new contacts and the lead that made a contact (EN51), not the lead matched to an existing one');
select is(pg_temp.disagree(), 0::bigint, 'every HQ count is the sum of the reasons the workflow list names (owner M2)');

-- ---------------------------------------------------------------- outsider O
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;

select is_empty($$select 1 from agency_hq_summary()$$, 'an outsider gets no rows');

-- ---------------------------------------------------------------- owner M without MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select is_empty($$select 1 from agency_hq_summary()$$, 'a member without MFA gets no rows');
select is_empty($$select 1 from hq_engine_problems()$$, 'a member without MFA gets nothing from the engine problems helper');

-- ---------------------------------------------------------------- catalog
reset role;

select is((select array[has_function_privilege('anon', 'public.agency_hq_summary()', 'execute'), has_function_privilege('authenticated', 'public.agency_hq_summary()', 'execute')]), array[false, true], 'executable by authenticated only');
select ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.agency_hq_summary()'::regprocedure), 'security invoker with an empty search_path');
select is((select array_agg(has_function_privilege(r, 'public.hq_engine_problems()', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, false], 'the engine problems helper is executable by authenticated only');
select ok((select prosecdef and provolatile = 's' and proowner = 'postgres'::regrole and proconfig @> array['search_path=""']
           from pg_proc where oid = 'public.hq_engine_problems()'::regprocedure),
  'the engine problems helper is a stable postgres-owned security definer with an empty search_path');
select is((select array_agg(has_function_privilege(r, 'public.workflow_problems(bigint)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, false], 'workflow_problems is executable by authenticated only');
select ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.workflow_problems(bigint)'::regprocedure),
  'workflow_problems is security invoker with an empty search_path');
select hasnt_index('public', 'workflows', 'workflows_trigger_kinds', 'EN62: the unused GIN index on trigger_kinds is gone');

select * from finish();
rollback;
