begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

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

-- The Authorize.net webhook in the health check (merge task, Ruling EN194; Task 41 carry 10, review C8): webhook_outcome takes the
-- provider with the client's id as its account; five refusals in a row raise a problem in Authorize.net's own words and what to do;
-- a streak whose client no longer has the connection is removed. Fixtures (superuser; rolled back at the end), clients back-dated one day.
delete from cron.job_run_details;
delete from public.health_problems;
delete from private.webhook_health;
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into clients (agency_id, name, created_at) select id, 'B', now() - interval '1 day' from agencies;
insert into connections (client_id, provider, status) select id, 'authorize_net', 'connected' from clients where name = 'A';
create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b;

select lives_ok($$select public.webhook_outcome('authorize_net', (select a from fx)::text, true)$$, 'an Authorize.net refusal is recorded');
select public.webhook_outcome('authorize_net', (select a from fx)::text, true) from generate_series(1, 4);
select is((select failures_in_row from private.webhook_health where provider = 'authorize_net' and account = (select a from fx)::text), 5,
  'five refusals in a row on the client''s own account');
select throws_ok($$select public.webhook_outcome('authorizenet', '1', true)$$, '22023', null, 'another spelling of the provider is refused');

select private.health_check();
select is((select words from health_problems where key = 'webhook_failing:authorize_net.' || (select a from fx) and resolved_at is null),
  'Authorize.net webhooks for A failed their signature check 5 times in a row.', 'the problem names Authorize.net and the client');
select ok((select todo from health_problems where key = 'webhook_failing:authorize_net.' || (select a from fx) and resolved_at is null)
          like '%Account, Webhooks%Signature Key%Authorize.net card%did not come from Authorize.net%',
  'what to do: check its deliveries, connect again with the current keys, or ignore posts that were not Authorize.net''s');

select public.webhook_outcome('authorize_net', (select a from fx)::text, false);
select private.health_check();
select ok(not exists (select 1 from health_problems where key like 'webhook_failing:authorize_net.%' and resolved_at is null),
  'one accepted delivery clears it');

-- failures inside the app: Authorize.net's name, not initcap's
insert into private.webhook_health (provider, account, failures_in_row) values ('authorize_net', 'app', 5);
select private.health_check();
select is((select words from health_problems where key = 'webhook_failing:authorize_net.app' and resolved_at is null),
  'Authorize.net webhooks failed inside the app 5 times in a row.', 'a failure inside the app names Authorize.net');
delete from private.webhook_health;

-- a streak whose client has no Authorize.net connection (B never connected; A disconnected) is removed and raises nothing
insert into private.webhook_health (provider, account, failures_in_row)
  values ('authorize_net', (select b from fx)::text, 5), ('authorize_net', (select a from fx)::text, 5);
delete from connections where client_id = (select a from fx) and provider = 'authorize_net';
select private.health_check();
select ok(not exists (select 1 from private.webhook_health where provider = 'authorize_net'), 'orphan Authorize.net streaks are deleted');
select ok(not exists (select 1 from health_problems where key like 'webhook_failing:authorize_net.%' and resolved_at is null),
  'and no problem stays open for them');

select * from finish();
rollback;
