begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(79);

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
-- M, M3 = owners of agency 1 (alert client A)   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2 (no alert client)
-- pg_cron's run history is emptied inside this transaction, so only the runs below count.
delete from cron.job_run_details;
delete from public.app_errors;
delete from public.health_problems;
delete from private.webhook_health;
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'owner'),
               ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
update agencies set alert_client_id = (select id from clients where name = 'A') where name = 'agency-1';
-- Task R6f-3 (P1): Health is the platform's own agency's (its owners read it and get its alerts): agency 1 here
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1') where true;
-- A's Twilio and Resend connections: a streak counts only while its client has the connection (review N3)
insert into connections (client_id, provider, status) select id, p, 'connected' from clients, unnest(array['twilio', 'resend']) p where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '55555555-5555-5555-5555-555555555555'::uuid as m3;
grant select on fx to authenticated, service_role;

-- the health alerts M has in A
create function pg_temp.health_alerts(p_user uuid default '11111111-1111-1111-1111-111111111111') returns bigint language sql as $$
  select count(*) from public.notifications where user_id = p_user and engine_key like 'health:%';
$$;
-- a finished run of a job, `ago` before now
create function pg_temp.ran(p_job text, p_status text, p_ago interval) returns void language sql as $$
  insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
  select j.jobid, 900000000000 + (select count(*) from cron.job_run_details), 1, 'postgres', 'postgres', j.command, p_status, 'test', now() - p_ago, now() - p_ago
  from cron.job j where j.jobname = p_job;
$$;
-- P-1 fix round 1 (EN871): a run pg_cron could not start (no connection, no worker, a restart) is written failed with no start or end time
create function pg_temp.unstarted(p_job text) returns void language sql as $$
  insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
  select j.jobid, 900000000000 + (select count(*) from cron.job_run_details), null, 'postgres', 'postgres', j.command, 'failed', 'connection failed', null, null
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
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select public.app_error_record('server', 'render', '/', 'Error', null, null, null)$$, '42501', null,
  'a member cannot record an error');
select throws_ok($$select public.webhook_outcome('twilio', '1', true)$$, '42501', null, 'a member cannot record a webhook outcome');
select is((select count(*) from app_errors), 0::bigint, 'staff read no errors');
select is((select count(*) from health_problems), 0::bigint, 'staff read no health problems');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
select is((select count(*) from app_errors), 0::bigint, 'an admin reads no errors');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select is((select count(*) from app_errors), 0::bigint, 'an owner without MFA reads no errors');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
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

-- Review I2: a route reports a refusal only once it knows the provider account and a real signature check against that account's
-- secret failed; each account has its own streak; an accepted delivery clears only its own account's streak (re-review I2-a: the routes
-- report it before processing, so it must not clear the "app" streak; the app clears that on a 2xx answer).
set local role service_role;
select public.webhook_outcome('twilio', (select a from fx)::text, true) from generate_series(1, 5);
select public.webhook_outcome('twilio', '999', false); -- another client's good delivery
select public.webhook_outcome('stripe', 'app', true);
select throws_ok($$select public.webhook_outcome('gmail', 'app', true)$$, '22023', null, 'an unknown provider is refused');
select throws_ok($$select public.webhook_outcome('twilio', 'not an account!', true)$$, '22023', null, 'an account that is not plain is refused');
reset role;
select is((select failures_in_row from private.webhook_health where provider = 'twilio' and account = (select a from fx)::text), 5,
  'five refusals for one client count in a row');
select ok(not exists (select 1 from private.webhook_health where provider = 'twilio' and account = '999' and failures_in_row > 0),
  'another client''s good delivery leaves that client''s streak alone');
set local role service_role;
select public.webhook_outcome('stripe', 'platform', false);
reset role;
select is((select failures_in_row from private.webhook_health where provider = 'stripe' and account = 'app'), 1,
  'an account''s accepted delivery leaves the app streak alone (it is reported before the delivery is processed)');
set local role service_role;
select public.webhook_outcome('stripe', 'app', false);
reset role;
select is((select failures_in_row from private.webhook_health where provider = 'stripe' and account = 'app'), 0,
  'a delivery the app answered 2xx clears it');
delete from private.webhook_health where provider = 'stripe';

-- ---------------------------------------------------------------- the health check

select ok(not exists (select 1 from pg_proc p where p.proname = 'health_check' and has_function_privilege('authenticated', p.oid, 'execute')),
  'members cannot run the health check');

-- a job that failed its last run, the webhook problem above, nothing else (no run history at all: nothing is late yet)
select pg_temp.ran('stale-deal-sweep', 'failed', interval '5 minutes');
select is(private.health_check(), 2, 'two problems: the failed job and the failing webhooks');
select is((select array_agg(key order by key) from health_problems where resolved_at is null),
  array['cron_failed:stale-deal-sweep', 'webhook_failing:twilio.' || (select a from fx)], 'one open problem each');
select is(pg_temp.health_alerts(), 2::bigint, 'one team alert each for an owner of the agency with an alert client');
select is(pg_temp.health_alerts((select m3 from fx)), 2::bigint, 'and the same for its second owner (review I1)');
select ok((select words from health_problems where key like 'webhook_failing:%') = 'Twilio webhooks for A failed their signature check 5 times in a row.'
          and (select todo from health_problems where key like 'webhook_failing:%') like '%Twilio card%Auth Token%',
  'a Twilio refusal names the client and sends the owner to its Twilio card, not to Vercel');
select ok((select bool_and(text like 'Health problem: %Open Alerts, System health, for what to do.' and link is null) from notifications where engine_key like 'health:%'),
  'the alert says what it is and where to look');
select ok(not exists (select 1 from notifications where user_id = (select m2 from fx)), 'an agency without an alert client gets no alert');

select is(private.health_check(), 2, 'the next check finds the same two');
select is((select count(*) from health_problems), 2::bigint, 'still one row each (deduped)');
select is(pg_temp.health_alerts(), 2::bigint, 'no second alert while the problem stays open');
select is(pg_temp.health_alerts((select m3 from fx)), 2::bigint, 'for either owner');

-- the job succeeds, a delivery goes through: both clear
select pg_temp.ran('stale-deal-sweep', 'succeeded', interval '1 minute');
set local role service_role;
select public.webhook_outcome('twilio', (select a from fx)::text, false);
reset role;
select is(private.health_check(), 0, 'nothing open once the job succeeded and a delivery went through');
select is((select count(*) from health_problems where resolved_at is null), 0::bigint, 'both problems are resolved');

-- it fails again within 6 hours of clearing: open again on HQ, no new alert (review I2's cooldown [A]); after 6 hours, a new alert
select pg_temp.ran('stale-deal-sweep', 'failed', interval '10 seconds');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_failed:stale-deal-sweep' and resolved_at is null), 'the problem is open again');
select is((select sum(repeats) from notifications where user_id = (select m from fx) and engine_key like 'health:%'), 2::bigint,
  'no alert again within 6 hours of the same problem clearing');
-- Task P-1: only a finished run sets the last status, so a run still going after the failure leaves the job failed
select pg_temp.ran('stale-deal-sweep', 'running', interval '8 seconds');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_failed:stale-deal-sweep' and resolved_at is null),
  'a run still going after a failure leaves the job failed');
-- P-1 fix round 1 (EN871): the newest run decides (its runid), so an unstarted failed run before a success does not keep the job failed
select pg_temp.unstarted('stale-deal-sweep');
select pg_temp.ran('stale-deal-sweep', 'succeeded', interval '5 seconds');
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'cron_failed:stale-deal-sweep' and resolved_at is null),
  'a failed run with no start time before a success leaves the job not failed');
-- re-review N2: the cooldown runs from the key's last alert. Flapping: the alert went out 7 hours ago and the problem cleared a moment ago:
-- it opens again, and alerts again
update health_problems set alerted_at = now() - interval '7 hours', opened_at = now() - interval '7 hours'
  where key = 'cron_failed:stale-deal-sweep' and alerted_at is not null;
select pg_temp.ran('stale-deal-sweep', 'failed', interval '1 second');
select private.health_check();
select is((select sum(repeats) from notifications where user_id = (select m from fx) and engine_key like 'health:%'), 3::bigint,
  'more than 6 hours after its last alert it alerts again, however recently it cleared');
select is((select count(*) from health_problems where key = 'cron_failed:stale-deal-sweep' and alerted_at is not null), 2::bigint,
  'each problem row says whether it alerted');
-- P-1 fix round 1 (EN871): and an unstarted failed run after a success leaves the job failed
select pg_temp.ran('stale-deal-sweep', 'succeeded', interval '0 seconds');
select pg_temp.unstarted('stale-deal-sweep');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_failed:stale-deal-sweep' and resolved_at is null),
  'a failed run with no start time after a success leaves the job failed');

-- a real failure after a forged Stripe episode: the episode alerted 9 hours ago and lasted until a minute ago; the real one alerts
insert into health_problems (key, words, todo, opened_at, alerted_at, resolved_at)
  values ('webhook_failing:stripe.platform', 'x', 'y', now() - interval '9 hours', now() - interval '9 hours', now() - interval '1 minute');
insert into private.webhook_health (provider, account, failures_in_row) values ('stripe', 'platform', 5);
select private.health_check();
select is((select count(*) from notifications where user_id = (select m from fx) and text like '%Stripe webhooks for the platform''s own account%'), 1::bigint,
  'a real failure soon after a long forged episode still alerts');
delete from private.webhook_health;

-- re-review N3: streaks of a client that is gone, or whose connection was removed, are deleted and raise nothing
insert into private.webhook_health (provider, account, failures_in_row)
  values ('twilio', '987654321', 5), ('resend', (select c from fx)::text, 5), ('twilio', (select a from fx)::text, 5);
delete from connections where client_id = (select a from fx) and provider = 'twilio';
select private.health_check();
select ok(not exists (select 1 from private.webhook_health), 'every orphan streak is deleted (no client, no connection)');
select ok(not exists (select 1 from health_problems where key like 'webhook_failing:twilio.%' and resolved_at is null)
          and not exists (select 1 from health_problems where key like 'webhook_failing:resend.' || (select c from fx) and resolved_at is null),
  'and no problem stays open for them');

-- each provider's own words and what to do (review I2)
insert into private.webhook_health (provider, account, failures_in_row)
  values ('resend', (select a from fx)::text, 5), ('stripe', 'connect', 6), ('twilio', 'app', 5);
select private.health_check();
select is((select words from health_problems where key = 'webhook_failing:resend.' || (select a from fx) and resolved_at is null),
  'Resend webhooks for A failed their signature check 5 times in a row.', 'Resend names the client');
select ok((select todo from health_problems where key = 'webhook_failing:resend.' || (select a from fx) and resolved_at is null) like '%Resend card%secret itself%',
  'Resend: connect again on the card; the app manages the secret');
select ok((select words like 'Stripe webhooks for connected accounts%6 times%' and todo like '%STRIPE_CONNECT_WEBHOOK_SECRET%did not come from Stripe%'
           from health_problems where key = 'webhook_failing:stripe.connect' and resolved_at is null),
  'Stripe: the Vercel secret, and the refusals may not be Stripe''s');
select ok((select words = 'Twilio webhooks failed inside the app 5 times in a row.' and todo like 'Read Errors below%'
           from health_problems where key = 'webhook_failing:twilio.app' and resolved_at is null),
  'a failure inside the app points at Errors');
delete from private.webhook_health;

-- re-review 2 R2-2 (Task 93): a problem the cooldown held back alerts on a later check once the cooldown has passed, while it is open
update health_problems set alerted_at = now() - interval '2 hours' where key = 'webhook_failing:stripe.connect';
select private.health_check(); -- the streak is gone: the problem clears
insert into private.webhook_health (provider, account, failures_in_row) values ('stripe', 'connect', 5);
create temp table r22 as select pg_temp.health_alerts() as n;
select private.health_check();
select is(pg_temp.health_alerts() - (select n from r22), 0::bigint, 'opened again 2 hours after its last alert: held back');
update health_problems set alerted_at = now() - interval '7 hours' where key = 'webhook_failing:stripe.connect' and alerted_at is not null;
select private.health_check();
select is(pg_temp.health_alerts() - (select n from r22), 1::bigint, 'still open once the cooldown has passed: it alerts on the next check');
select private.health_check();
select is(pg_temp.health_alerts() - (select n from r22), 1::bigint, 'and only once');
delete from private.webhook_health;

-- late: an hourly job that last ran 3 hours ago; a job with no run is late only once the check has watched for twice its schedule
select pg_temp.ran('signing-expire', 'succeeded', interval '3 hours');
select pg_temp.ran('signing-stuck', 'succeeded', interval '30 minutes');
-- C165: first seen long ago, so only the check's own short watch holds it back below
update private.cron_jobs_seen set first_seen = now() - interval '3 hours' where jobid = (select jobid from cron.job where jobname = 'invoice-overdue-sweep');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_late:signing-expire' and resolved_at is null), 'an hourly job not run for 3 hours is late');
select ok(not exists (select 1 from health_problems where key = 'cron_late:signing-stuck'), 'an hourly job that ran 30 minutes ago is not');
select ok(not exists (select 1 from health_problems where key = 'cron_late:invoice-overdue-sweep'), 'a job with no run is not late while the check has not watched long');
select pg_temp.ran('health-check', 'succeeded', interval '3 hours');
update private.cron_jobs_seen set first_seen = now() where jobid = (select jobid from cron.job where jobname = 'invoice-overdue-sweep');
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'cron_late:invoice-overdue-sweep'),
  'C165: nor while the job itself was first seen less than twice its schedule ago');
update private.cron_jobs_seen set first_seen = now() - interval '3 hours' where jobid = (select jobid from cron.job where jobname = 'invoice-overdue-sweep');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_late:invoice-overdue-sweep' and resolved_at is null),
  'a job with no run is late once the check has watched, and the job was first seen, more than twice its schedule ago');
-- C165: a brand-new job with no run yet is not late on the check that first sees it, however long the check has watched; late once
-- twice its schedule has passed since it was first seen; its row goes when the job does
select cron.schedule('c165-new', '20 * * * *', 'select 1');
select private.health_check();
select ok(not exists (select 1 from health_problems where key = 'cron_late:c165-new'), 'C165: a new hourly job with no run yet is not late');
update private.cron_jobs_seen set first_seen = now() - interval '2 hours 1 minute' where jobid = (select jobid from cron.job where jobname = 'c165-new');
select private.health_check();
select ok(exists (select 1 from health_problems where key = 'cron_late:c165-new' and resolved_at is null),
  'C165: late once two hours have passed since it was first seen with no run');
create temp table c165 as select jobid from cron.job where jobname = 'c165-new';
select cron.unschedule('c165-new');
select private.health_check();
select ok(not exists (select 1 from private.cron_jobs_seen s join c165 using (jobid)), 'C165: a removed job''s first-seen row goes');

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
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select ok((select count(*) from health_problems) > 0, 'an owner reads the health problems');
reset role;
update health_problems set resolved_at = now() - interval '91 days' where key = 'engine_behind';
select private.app_errors_trim();
select ok(not exists (select 1 from health_problems where key = 'engine_behind'), 'a problem resolved more than 90 days ago is trimmed');

select * from finish();
rollback;
