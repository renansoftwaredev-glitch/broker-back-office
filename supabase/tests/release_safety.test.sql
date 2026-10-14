begin;
create extension if not exists pgtap with schema extensions;
select plan(55);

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

-- Release safety (engine Task 89, EN178): app_errors (no personal data, one row per fingerprint, bounded, owners read, daily trim),
-- webhook_outcome, and the health check (failed or late pg_cron jobs, a provider's webhooks failing in a row, the engine behind), one
-- open problem per key, one team alert when it opens, resolved when it clears.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- M = owner of agency 1 (alert client A)   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2 (no alert client)
-- pg_cron's run history is emptied inside this transaction, so only the runs below count.
delete from cron.job_run_details;
delete from public.app_errors;
delete from public.health_problems;
delete from private.webhook_health;
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
update agencies set alert_client_id = (select id from clients where name = 'A') where name = 'agency-1';

create temp table fx as
select (select id from clients where name = 'A') as a,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

-- the health alerts M has in A
create function pg_temp.health_alerts() returns bigint language sql as $$
  select count(*) from public.notifications where user_id = (select m from fx) and engine_key like 'health:%';
$$;
-- a finished run of a job, `ago` before now
create function pg_temp.ran(p_job text, p_status text, p_ago interval) returns void language sql as $$
  insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
  select j.jobid, 900000000000 + (select count(*) from cron.job_run_details), 1, 'postgres', 'postgres', j.command, p_status, 'test', now() - p_ago, now() - p_ago
  from cron.job j where j.jobname = p_job;
$$;

-- ---------------------------------------------------------------- the jobs

select is((select schedule from cron.job where jobname = 'health-check'), '*/15 * * * *', 'the health check runs every 15 minutes');
select is((select schedule from cron.job where jobname = 'app-errors-trim'), '13 4 * * *', 'the errors trim runs daily at 04:13 UTC');
select is(array[private.cron_interval('30 seconds'), private.cron_interval('* * * * *'), private.cron_interval('*/15 * * * *'),
                private.cron_interval('35 * * * *'), private.cron_interval('17 3 * * *')],
          array[interval '30 seconds', interval '1 minute', interval '15 minutes', interval '1 hour', interval '1 day'],
          'the schedules this app uses are read as intervals');
select ok(private.cron_interval('0 0 1 * *') is null, 'a schedule it cannot read is checked for failures only');

-- ---------------------------------------------------------------- app_error_record

set local role service_role;
select lives_ok($$select public.app_error_record('server', 'render', '/clients/12/contacts/345?email=ann@example.test#x', 'TypeError', 'PGRST116', '123456',
  E'    at load (webpack-internal:///(rsc)/./src/lib/x.ts:10:5)\n    at https://app.test/d/' || repeat('a', 43) || E':1:1\n    at ann@example.test')$$,
  'the service role records an error');
select lives_ok($$select public.app_error_record('server', 'render', '/clients/12/contacts/345', 'TypeError', 'PGRST116', '999',
  E'    at load (webpack-internal:///(rsc)/./src/lib/x.ts:10:5)\n    other')$$, 'the same error again');
reset role;
select is((select count from app_errors), 2, 'the same error is one row with a count');
select is((select route from app_errors), '/clients/[id]/contacts/[id]', 'the route keeps no query, fragment or number');
select ok((select stack not like '%example.test%' and stack not like '%' || repeat('a', 43) || '%' from app_errors),
  'no email address and no link token is stored in the stack');
select is((select digest from app_errors), '999', 'the newest digest is kept');
set local role service_role;
select lives_ok($$select public.app_error_record('browser', 'browser', '/', 'Not a name!', 'has spaces', 'x y', null)$$, 'odd values are cleaned, not refused');
select throws_ok($$select public.app_error_record('elsewhere', 'render', '/', 'Error', null, null, null)$$, '22023', null,
  'an unknown source is refused');
reset role;
select is((select array[name, coalesce(code, '-'), coalesce(digest, '-')] from app_errors where source = 'browser'), array['Error', '-', '-'],
  'a name, a code or a digest that is not plain is dropped');

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select public.app_error_record('server', 'render', '/', 'Error', null, null, null)$$, '42501', null,
  'a member cannot record an error');
select throws_ok($$select public.webhook_outcome('twilio', 500)$$, '42501', null, 'a member cannot record a webhook outcome');
select is((select count(*) from app_errors), 0::bigint, 'staff read no errors');
select is((select count(*) from health_problems), 0::bigint, 'staff read no health problems');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
select is((select count(*) from app_errors), 0::bigint, 'an admin reads no errors');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select is((select count(*) from app_errors), 0::bigint, 'an owner without MFA reads no errors');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select count(*) from app_errors), 2::bigint, 'an owner reads the errors');
select throws_ok($$delete from app_errors$$, '42501', null, 'an owner cannot delete errors');
reset role;
set local role anon;
select throws_ok($$select count(*) from app_errors$$, '42501', null, 'anon reads nothing');
reset role;

-- bounded: at most 60 new rows a minute
set local role service_role;
select public.app_error_record('server', 'route', '/flood-' || i, 'Error', null, null, null) from generate_series(1, 70) i;
reset role;
select is((select count(*) from app_errors where route like '/flood-%'), 59::bigint, 'at most 60 new server errors a minute are kept (1 was already there)');
-- review S1: made-up browser reports cannot crowd out the server's errors, nor the other way round
set local role service_role;
select public.app_error_record('browser', 'browser', '/after-flood', 'Error', null, null, null);
reset role;
select ok(exists (select 1 from app_errors where route = '/after-flood'), 'a browser report still counts after the server''s minute is full');
set local role service_role;
select public.app_error_record('browser', 'browser', '/browser-flood-' || i, 'Error', null, null, null) from generate_series(1, 70) i;
reset role;
select is((select count(*) from app_errors where source = 'browser'), 60::bigint, 'and at most 60 new browser reports a minute');

-- the trim: rows not seen for 30 days go, and all but the newest 500
update app_errors set last_at = now() - interval '31 days', created_at = now() - interval '31 days' where route = '/flood-1';
insert into app_errors (fingerprint, source, kind, route, name, last_at, created_at)
  select md5('old' || i), 'server', 'route', '/old', 'Error', now() - interval '1 day' - make_interval(secs => i), now() - interval '1 day'
  from generate_series(1, 500) i;
select private.app_errors_trim();
select ok(not exists (select 1 from app_errors where route = '/flood-1'), 'an error not seen for 30 days is trimmed');
select is((select count(*) from app_errors where source = 'server'), 500::bigint, 'at most the newest 500 server errors are kept');
select is((select count(*) from app_errors where source = 'browser'), 60::bigint, 'the browser''s reports are trimmed on their own');
select ok(exists (select 1 from app_errors where route = '/clients/[id]/contacts/[id]'), 'the newest are the ones kept');

-- ---------------------------------------------------------------- webhook outcomes

set local role service_role;
select public.webhook_outcome('twilio', s) from unnest(array[500, 403, 401, 502, 503]) s;
reset role;
select is((select failures_in_row from private.webhook_health where provider = 'twilio'), 5, '5xx and 401/403 answers count in a row');
set local role service_role;
select public.webhook_outcome('stripe', 404);
select throws_ok($$select public.webhook_outcome('gmail', 500)$$, '22023', null, 'an unknown provider is refused');
reset role;
select ok(not exists (select 1 from private.webhook_health where provider = 'stripe'), 'another 4xx is not a failure');
-- Stripe's routes answer 400 to a missing or wrong signature (Stripe's convention), so for Stripe a 400 is a refusal: a wrong
-- STRIPE_WEBHOOK_SECRET must raise the alert like Twilio's 403 and Resend's 401 (security review S2)
set local role service_role;
select public.webhook_outcome('stripe', 400);
select public.webhook_outcome('resend', 400);
reset role;
select is((select failures_in_row from private.webhook_health where provider = 'stripe'), 1, 'a Stripe 400 (signature refused) counts');
select ok(not exists (select 1 from private.webhook_health where provider = 'resend' and failures_in_row > 0), 'a Resend 400 (a bad payload after the signature) does not');
delete from private.webhook_health where provider = 'stripe';

-- ---------------------------------------------------------------- the health check

select ok(not exists (select 1 from pg_proc p where p.proname = 'health_check' and has_function_privilege('authenticated', p.oid, 'execute')),
  'members cannot run the health check');

-- a job that failed its last run, the webhook problem above, nothing else (no run history at all: nothing is late yet)
select pg_temp.ran('stale-deal-sweep', 'failed', interval '5 minutes');
select is(private.health_check(), 2, 'two problems: the failed job and the failing webhooks');
select is((select array_agg(key order by key) from health_problems where resolved_at is null), array['cron_failed:stale-deal-sweep', 'webhook_failing:twilio'],
  'one open problem each');
select is(pg_temp.health_alerts(), 2::bigint, 'one team alert each for the owner of the agency with an alert client');
select ok((select bool_and(text like 'Health problem: %Open Agency HQ for what to do.' and link is null) from notifications where engine_key like 'health:%'),
  'the alert says what it is and where to look');
select ok(not exists (select 1 from notifications where user_id = (select m2 from fx)), 'an agency without an alert client gets no alert');

select is(private.health_check(), 2, 'the next check finds the same two');
select is((select count(*) from health_problems), 2::bigint, 'still one row each (deduped)');
select is(pg_temp.health_alerts(), 2::bigint, 'no second alert while the problem stays open');

-- the job succeeds, a delivery goes through: both clear
select pg_temp.ran('stale-deal-sweep', 'succeeded', interval '1 minute');
set local role service_role;
select public.webhook_outcome('twilio', 200);
reset role;
select is(private.health_check(), 0, 'nothing open once the job succeeded and a delivery went through');
select is((select count(*) from health_problems where resolved_at is null), 0::bigint, 'both problems are resolved');

-- it fails again: a new problem and a new alert
select pg_temp.ran('stale-deal-sweep', 'failed', interval '10 seconds');
select private.health_check();
select is((select sum(repeats) from notifications where user_id = (select m from fx) and engine_key like 'health:%'), 3::bigint,
  'a problem that comes back alerts again (within 10 minutes the same alert counts it and is unread again)');

-- late: an hourly job that last ran 3 hours ago; a job with no run is late only once the check has watched for twice its schedule
select pg_temp.ran('signing-expire', 'succeeded', interval '3 hours');
select pg_temp.ran('signing-stuck', 'succeeded', interval '30 minutes');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_late:signing-expire' and resolved_at is null), 'an hourly job not run for 3 hours is late');
select ok(not exists (select 1 from health_problems where key = 'cron_late:signing-stuck'), 'an hourly job that ran 30 minutes ago is not');
select ok(not exists (select 1 from health_problems where key = 'cron_late:invoice-overdue-sweep'), 'a job with no run is not late while the check has not watched long');
select pg_temp.ran('health-check', 'succeeded', interval '3 hours');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_late:invoice-overdue-sweep' and resolved_at is null),
  'a job with no run is late once the check has watched for more than twice its schedule');

-- the engine behind: a run due 20 minutes ago that the tick would claim, checked only once the engine is switched on (engine_url)
insert into contacts (client_id, first_name) select a, 'k' from fx;
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'w', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition, needs) select client_id, id, 1, '{}', '{}' from workflows;
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id;
insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, contact_id, status, next_run_at)
  select w.client_id, w.id, w.current_version_id, 'contact', k.id, k.id, 'active', now() - interval '20 minutes'
  from workflows w join contacts k on k.client_id = w.client_id;
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'engine_behind'), 'the engine is not checked while it is switched off');
select vault.create_secret('http://engine.test/api/engine', 'engine_url');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'engine_behind' and resolved_at is null), 'a run due 20 minutes ago means the engine is behind');
update enrollments set next_run_at = now() - interval '2 minutes';
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'engine_behind' and resolved_at is null), 'a run due 2 minutes ago does not');

-- owners read the problems; the trim keeps resolved ones 90 days
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select ok((select count(*) from health_problems) > 0, 'an owner reads the health problems');
reset role;
update health_problems set resolved_at = now() - interval '91 days' where key = 'engine_behind';
select private.app_errors_trim();
select ok(not exists (select 1 from health_problems where key = 'engine_behind'), 'a problem resolved more than 90 days ago is trimmed');

select * from finish();
rollback;
