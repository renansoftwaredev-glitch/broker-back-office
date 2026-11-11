begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(37);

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

-- Stripe agency billing (engine Task 25): the columns Stripe writes, the webhook's event ids, billing_from_stripe (the billing status,
-- the AI add-on and the agency's dunning event) and billing_contact_pays. Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   Clients A, B and HQ (agency 1; HQ is its alert client, Pat is A's billing contact
-- there), C (agency 2, Sam its contact), back-dated one day (EF10).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-1', 'HQ'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
update agencies set alert_client_id = (select id from clients where name = 'HQ') where name = 'agency-1';
insert into contacts (client_id, first_name) select id, 'Pat' from clients where name = 'HQ';
insert into contacts (client_id, first_name) select id, 'Sam' from clients where name = 'C';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from clients where name = 'HQ') as hq, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'HQ') as pat,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'C') as sam;
grant select on fx to authenticated, service_role;
insert into client_billing (client_id, stripe_customer_id, billing_contact_id) select a, 'cus_A1', pat from fx;
insert into client_billing (client_id, stripe_customer_id, billing_contact_id) select b, 'cus_B1', sam from fx; -- a contact of another client

create function pg_temp.dunning(p_client bigint) returns table (contact_id bigint, external_id text, invoice text)
language sql as $$
  select e.contact_id, e.external_id, e.payload #>> '{vars,stripe_invoice_id}'
  from private.automation_events e where e.client_id = p_client and e.kind = 'agency.payment_failed' order by e.id;
$$;
create function pg_temp.billing(p_client bigint) returns text
language sql as $$
  select concat_ws('|', b.billing_status, coalesce(b.ai_addon, '-'), coalesce(b.stripe_subscription_id, '-')) from client_billing b where b.client_id = p_client;
$$;

-- ---------------------------------------------------------------- the columns (superuser)

select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'client_billing' and indexdef like '%(billing_contact_id)%'),
  'client_billing.billing_contact_id is indexed (EF28)');
select throws_ok($$update client_billing set ai_addon = 'pro' where client_id = (select a from fx)$$, '23514', null, 'the AI add-on is growth or unlimited');
select throws_ok($$update client_billing set stripe_customer_id = 'acct_1' where client_id = (select a from fx)$$, '23514', null, 'a customer id has Stripe''s shape');
select throws_ok($$update client_billing set stripe_customer_id = 'cus_A1' where client_id = (select b from fx)$$, '23505', null, 'one client per Stripe customer');

-- ---------------------------------------------------------------- members link the customer and the contact; Stripe's columns are Stripe's

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select lives_ok($$update client_billing set stripe_customer_id = 'cus_A1', billing_contact_id = (select pat from fx), billing_status = 'active' where client_id = (select a from fx)$$,
  'an admin links the Stripe customer and the billing contact');
select throws_ok($$update client_billing set ai_addon = 'unlimited' where client_id = (select a from fx)$$, '42501', 'The subscription and the AI add-on come from Stripe.',
  'an admin cannot give a client the AI add-on');
select throws_ok($$update client_billing set stripe_subscription_id = 'sub_X' where client_id = (select a from fx)$$, '42501', null, 'nor set its subscription');
select throws_ok($$insert into client_billing (client_id, ai_addon) select hq, 'growth' from fx$$, '42501', null, 'nor insert a row that has one');
reset role;

select is((select array_agg(r::text order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.billing_from_stripe(text, text, text, text, text, int)', 'execute')
              or has_function_privilege(r, 'public.billing_contact_pays(bigint, bigint, text)', 'execute')
              or has_function_privilege(r, 'public.stripe_event_seen(text)', 'execute')
              or has_function_privilege(r, 'public.stripe_event_done(text)', 'execute')),
  array['service_role'], 'only the service role calls the Stripe functions');

-- ---------------------------------------------------------------- billing_from_stripe (service role)

set local role service_role;
select lives_ok($$select billing_from_stripe('cus_A1', 'sub_A1', 'active', 'growth', null, null)$$, 'an active subscription with the Growth add-on');
reset role;
select is(pg_temp.billing((select a from fx)), 'active|growth|sub_A1', '... sets the status, the add-on and the subscription');
set local role service_role;
select billing_from_stripe('cus_A1', 'sub_A1', 'active', null, null, null);
reset role;
select is(pg_temp.billing((select a from fx)), 'active|-|sub_A1', 'removing the add-on item clears it');
set local role service_role;
select billing_from_stripe('cus_A1', 'sub_A1', null, 'unlimited', null, null);
reset role;
select is(pg_temp.billing((select a from fx)), 'active|-|sub_A1', 'an incomplete subscription (no word) changes nothing (EN163)');
set local role service_role;
select billing_from_stripe('cus_ZZ', 'sub_ZZ', 'past_due', null, 'in_ZZ', 1);
select billing_from_stripe('cus_A1', 'sub_OLD', 'canceled', null, null, null);
reset role;
select is((select count(*) from private.automation_events where kind = 'agency.payment_failed'), 0::bigint, 'a customer no client links changes nothing');
select is(pg_temp.billing((select a from fx)), 'active|-|sub_A1', 'an older subscription of the customer ending changes nothing');

-- dunning: once per failed invoice attempt, for the billing contact in the alert client
set local role service_role;
select billing_from_stripe('cus_A1', 'sub_A1', 'past_due', 'growth', 'in_A1', 1);
select billing_from_stripe('cus_A1', 'sub_A1', 'past_due', 'growth', 'in_A1', 1); -- a second event for the same failure (verify row 7)
reset role;
select is(pg_temp.billing((select a from fx)), 'past_due|growth|sub_A1', 'a failed payment makes the client past due');
select results_eq($$select * from pg_temp.dunning((select hq from fx))$$,
  $$select (select pat from fx), 'in_A1:1', 'in_A1'$$,
  'one agency.payment_failed in the alert client, for the billing contact, with the invoice id only');
select is((select count(*) from private.automation_events e where e.kind = 'agency.payment_failed' and e.payload::text ~ 'cus_|sub_|growth|past_due'),
  0::bigint, 'the event carries nothing from client_billing (carry 7)');
set local role service_role;
select billing_from_stripe('cus_A1', 'sub_A1', 'past_due', 'growth', 'in_A1', 2);
select billing_from_stripe('cus_A1', 'sub_A1', 'active', 'growth', 'in_A9', 1); -- the payment went through after all: no dunning
reset role;
select is((select array_agg(external_id order by external_id) from pg_temp.dunning((select hq from fx))), array['in_A1:1', 'in_A1:2'],
  'the second attempt is a second event; a failure reported while the subscription is active is none');
set local role service_role;
select billing_from_stripe('cus_B1', 'sub_B1', 'past_due', null, 'in_B1', 1);
reset role;
select is((select count(*) from private.automation_events where kind = 'agency.payment_failed' and external_id like 'in_B1%'), 0::bigint,
  'a billing contact of another client gets no dunning');
select is(pg_temp.billing((select b from fx)), 'past_due|-|sub_B1', '... though the status is still written');
set local role service_role;
select billing_from_stripe('cus_A1', 'sub_A1', 'canceled', 'unlimited', null, null);
reset role;
select is(pg_temp.billing((select a from fx)), 'canceled|-|sub_A1', 'a canceled subscription keeps no AI add-on');
update clients set deleted_at = now() where id = (select b from fx);
set local role service_role;
select billing_from_stripe('cus_B1', 'sub_B1', 'active', 'growth', null, null);
reset role;
select is(pg_temp.billing((select b from fx)), 'past_due|-|sub_B1', 'a client in Deleted is left alone (EN100)');
set local role service_role;
select throws_ok($$select billing_from_stripe('cus_A1', 'sub_A1', 'unpaid', null, null, null)$$, '22023', null, 'only the four words are written');
select throws_ok($$select billing_from_stripe('cus_A1', 'sub_A1', 'past_due', null, 'in_A1', null)$$, '22023', null, 'a failed invoice comes with its attempt');
select throws_ok($$select billing_from_stripe('cus_A1', 'sub_A1', 'active', 'ai_growth', null, null)$$, '22023', null, 'the add-on is a word, not Stripe''s metadata');

-- ---------------------------------------------------------------- billing_contact_pays

select ok(billing_contact_pays((select hq from fx), (select pat from fx), 'cus_A1'), 'the alert client''s billing contact pays for A''s customer');
select ok(not billing_contact_pays((select hq from fx), (select pat from fx), 'cus_B1'), 'not for another client''s customer');
select ok(not billing_contact_pays((select a from fx), (select pat from fx), 'cus_A1'), 'and only in the alert client');

-- ---------------------------------------------------------------- the webhook's event ids

select ok(not stripe_event_seen('evt_1'), 'a new event is not seen');
select stripe_event_done('evt_1');
select stripe_event_done('evt_1');
select ok(stripe_event_seen('evt_1'), 'an applied event is seen, once');
select throws_ok($$select stripe_event_done('not an id')$$, '22023', null, 'an event id has Stripe''s shape');
reset role;
insert into private.stripe_events (event_id, received_at) values ('evt_old', now() - interval '31 days');
set local role service_role;
select stripe_event_done('evt_2');
reset role;
select is((select array_agg(event_id order by event_id) from private.stripe_events where event_id in ('evt_1', 'evt_2', 'evt_old')), array['evt_1', 'evt_2'],
  'ids older than 30 days go');

-- ---------------------------------------------------------------- review M2: a new or cleared customer clears what Stripe wrote

update client_billing set stripe_subscription_id = 'sub_A1', ai_addon = 'unlimited', billing_status = 'active' where client_id = (select a from fx);
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update client_billing set stripe_customer_id = 'cus_A2' where client_id = (select a from fx);
reset role;
select is(pg_temp.billing((select a from fx)), 'active|-|-', 'linking another customer clears the old subscription and AI add-on');
set local role service_role;
select billing_from_stripe('cus_A2', 'sub_A2', 'canceled', null, null, null);
reset role;
select is(pg_temp.billing((select a from fx)), 'canceled|-|sub_A2', '... so the new customer''s first event is written, even a canceled one');
update client_billing set ai_addon = 'growth' where client_id = (select a from fx);
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update client_billing set stripe_customer_id = null where client_id = (select a from fx);
reset role;
select is(pg_temp.billing((select a from fx)), 'canceled|-|-', 'clearing the customer clears them too');
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select throws_ok($$update client_billing set stripe_customer_id = 'cus_A3', ai_addon = 'unlimited' where client_id = (select a from fx)$$, '42501', null,
  'a member still cannot set the add-on along with a new customer');
reset role;

select * from finish();
rollback;
