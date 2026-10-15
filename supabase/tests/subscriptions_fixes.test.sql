begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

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

-- Task 37 fix round 1 (I-2, I-4, M-1, M-4). Fixtures (superuser; rolled back at the end): agency 1 with clients A (no pack) and CR
-- (credit-repair), Chicago; each has Ana (ana@example.test).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a cross join (values ('A', null), ('CR', 'credit-repair')) v (c, p);
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients;
set local engine.bulk = off;
create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'CR') as cr;

-- the mirror with Stripe's start (p_started_at), the time the fetch returned (p_synced_at) and whether an amount varies
create function pg_temp.mirror(p_client bigint, p_sub text, p_status text, p_started interval, p_synced timestamptz, p_end boolean default false,
                               p_varies boolean default false) returns bigint language sql as $$
  select public.subscription_from_provider(p_client, 'stripe', p_sub, 'cus_1', 'ana@example.test', p_status, 'Gold', 4900, 'month', 1,
                                           now() + interval '20 days', null, p_end, null, now() - p_started, p_synced, p_varies);
$$;
create function pg_temp.created(p_sub text) returns bigint language sql as $$
  select count(*) from private.automation_events e join public.subscriptions s on s.id::text = e.payload -> 'vars' ->> 'subscription_id'
  where e.kind = 'subscription.created' and s.provider_subscription_id = p_sub;
$$;

-- ---------------------------------------------------------------- I-2: Stripe's own start drives subscription.created

select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_old', 'active', interval '30 days', now())$$, 'a plan from before go-live, first seen now');
select is(pg_temp.created('sub_old'), 0::bigint, 'a plan that started 30 days ago at Stripe emits no subscription.created (a backfill)');
select isnt((select started_at from subscriptions where provider_subscription_id = 'sub_old'), null, 'it is marked started all the same');
select is((select provider_started_at from subscriptions where provider_subscription_id = 'sub_old')::date, (now() - interval '30 days')::date, 'Stripe''s start is kept');
select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_new', 'active', interval '1 hour', now())$$, 'a plan started an hour ago');
select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_new', 'active', interval '1 hour', now() + interval '1 second')$$, 'and its next event');
select is(pg_temp.created('sub_new'), 1::bigint, 'a new plan emits subscription.created once');
select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_late', 'trialing', interval '47 hours', now())$$, 'a plan started 47 hours ago');
select is(pg_temp.created('sub_late'), 1::bigint, 'within 2 days counts as new [A]');

-- ---------------------------------------------------------------- M-1: an older fetch never overwrites a newer one

select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_new', 'active', interval '1 hour', now() + interval '1 minute', true)$$, 'the cancel''s answer (newer)');
select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_new', 'active', interval '1 hour', now() + interval '30 seconds', false)$$, 'a fetch from before the cancel, written late');
select is((select cancel_at_period_end from subscriptions where provider_subscription_id = 'sub_new'), true, 'the older fetch is ignored: it still ends at its period''s end');

-- ---------------------------------------------------------------- M-4: an amount that varies (metered or tiered prices)

select lives_ok($$select pg_temp.mirror((select a from fx), 'sub_meter', 'active', interval '1 hour', now(), false, true)$$, 'a metered plan');
select is((select amount_varies from subscriptions where provider_subscription_id = 'sub_meter'), true, 'its amount is marked as varying');

-- ---------------------------------------------------------------- I-4: no invoice kept for a credit-repair client

select lives_ok($$select pg_temp.mirror((select cr from fx), 'sub_cr', 'active', interval '30 days', now())$$, 'a credit-repair client''s subscription is mirrored');
select is(public.subscription_invoice_keep((select cr from fx), 'stripe', 'sub_cr', 'in_cr1', 'CR-1', 4900, 'https://invoice.stripe.com/i/cr'), null,
  'its failed renewal keeps no invoice (PY002 would refuse it, and the webhook would fail for days)');

select * from finish();
rollback;
