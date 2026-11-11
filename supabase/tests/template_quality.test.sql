begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(20);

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

-- Task 100b. Fixtures (superuser; rolled back at the end): owner M of agency 1 with clients A (no pack) and FD (funding), both Chicago, each
-- with Ana and one yearly Stripe subscription; client A has a workflow on subscription.renewal_notice 30 days before, client FD one too.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a, (values ('A', null), ('FD', 'funding')) v (c, p);
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients;
set local engine.bulk = off;
insert into subscriptions (client_id, contact_id, provider, provider_subscription_id, status, amount_cents, interval, interval_count, next_charge_on)
  select c.id, k.id, 'stripe', 'sub_' || c.name, 'active', 120000, 'year', 1, (now() at time zone 'America/Chicago')::date + 30
  from clients c join contacts k on k.client_id = c.id;

create function pg_temp.wf(p_client text, p_params jsonb, p_enabled boolean default true) returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = p_client);
  v_triggers jsonb := jsonb_build_array(jsonb_build_object('id', 't_notice01', 'kind', 'subscription.renewal_notice', 'params', p_params));
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', v_triggers, 'settings', '{"subject": "contact"}'::jsonb, 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_first1", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, 'notice ' || p_params::text, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = p_enabled, trigger_kinds = array['subscription.renewal_notice'] where id = v_w;
  return v_w;
end $$;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'FD') as fd,
       (select s.id from subscriptions s join clients c on c.id = s.client_id where c.name = 'A') as sub_a,
       (now() at time zone 'America/Chicago')::date as today;

-- ---------------------------------------------------------------- the renewal notice

select is(private.subscription_sweep(), 0, 'no workflow asks for a notice: nothing');
select pg_temp.wf('A', '{"days_before": 30, "interval": "year"}');
select pg_temp.wf('A', '{"days_before": 14}', false);
select is(private.subscription_sweep(), 1, 'an enabled workflow 30 days ahead: one notice for the yearly plan due in 30 days');
select is(private.subscription_sweep(), 0, 'once per renewal and lead time');
select is((select payload -> 'match' from private.automation_events where kind = 'subscription.renewal_notice'),
          '{"provider": "stripe", "interval": "year", "days_before": 30}'::jsonb, 'match carries the provider, the interval and the days');
select is((select (payload -> 'vars') - 'renews_on'::text from private.automation_events where kind = 'subscription.renewal_notice'),
          jsonb_build_object('subscription_id', (select sub_a from fx)::text, 'frequency', 'every year', 'amount', '$1,200.00'),
          'vars: the subscription, how often and the amount');
select is((select subject_type || ' ' || (contact_id = subject_id) from private.automation_events where kind = 'subscription.renewal_notice'),
          'contact true', 'the subject is the contact');
-- a missed day is caught up within 2 days; further away is not yet, closer than 2 days fewer is past
update subscriptions set next_charge_on = (select today + 28 from fx) where id = (select sub_a from fx);
select is(private.subscription_sweep(), 1, 'a renewal 28 days ahead still gets its 30-day notice (a missed sweep)');
update subscriptions set next_charge_on = (select today + 27 from fx) where id = (select sub_a from fx);
select is(private.subscription_sweep(), 0, 'one 27 days ahead does not');
update subscriptions set next_charge_on = (select today + 31 from fx) where id = (select sub_a from fx);
select is(private.subscription_sweep(), 0, 'one 31 days ahead does not yet');
-- the 3-day reminder keeps its own path and now names the amount and how often
update subscriptions set next_charge_on = (select today + 3 from fx), interval = 'month', interval_count = 3 where id = (select sub_a from fx);
select is(private.subscription_sweep(), 1, 'the 3-day reminder still goes');
select is((select payload -> 'vars' ->> 'frequency' from private.automation_events where kind = 'subscription.charge_upcoming'), 'every 3 months',
          'the reminder says how often');
select is((select payload -> 'match' from private.automation_events where kind = 'subscription.charge_upcoming'), '{"provider": "stripe"}'::jsonb,
          'the reminder''s match is as it was');
-- EN10: a funding client's events never carry the amount
select pg_temp.wf('FD', '{"days_before": 30}');
select is(private.subscription_sweep(), 1, 'the funding client''s notice');
select is((select payload -> 'vars' ? 'amount' from private.automation_events e join clients c on c.id = e.client_id
           where c.name = 'FD' and e.kind = 'subscription.renewal_notice'), false, 'a status-only client''s event has no amount');

-- fix rounds 1 and 2 (I4, R1-m2, ruling M-4): a metered or tiered plan never shows "$0.00": its amount reads in words that fit "renews
-- <day> for <amount>" and "Amount: <amount>"
update subscriptions set amount_varies = true, amount_cents = 0 where id = (select sub_a from fx);
select is((select private.subscription_vars(s) ->> 'amount' from subscriptions s where s.id = (select sub_a from fx)), 'an amount that varies with your use',
          'a varying amount is said in words, never $0.00');
update subscriptions set amount_varies = false, amount_cents = 120000 where id = (select sub_a from fx);
select is((select private.subscription_vars(s) ->> 'amount' from subscriptions s where s.id = (select sub_a from fx)), '$1,200.00', 'a fixed amount as before');

-- ---------------------------------------------------------------- the deposit setting

select is((select deposit_percent_bp from payment_settings where client_id = (select a from fx)), null, 'no settings row yet');
insert into payment_settings (client_id) select a from fx;
select throws_ok($$update payment_settings set deposit_state = 'ca' where client_id = (select a from fx)$$, '23514', null,
                 'a state is two capital letters');
grant select on fx to authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$update payment_settings set deposit_percent_bp = 2500, deposit_state = 'MD' where client_id = (select a from fx)$$,
                'an owner sets the deposit percent and the state');
reset role;
select is((select deposit_percent_bp || ' ' || deposit_state from payment_settings where client_id = (select a from fx)), '2500 MD', 'both are kept');

select * from finish();
rollback;
