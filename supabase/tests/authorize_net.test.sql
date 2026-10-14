begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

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

-- Task 41 (Ruling EN192): Authorize.net's webhook notifications applied once per client (provider_event_seen / _done), a refund
-- transaction counted once (payment_refund_once: refund events carry no total), and our own refund or void sent at most once
-- (provider_request_begin / _finish: Authorize.net has no idempotency key). Fixtures (superuser; rolled back at the end): clients A
-- and B of one agency, back-dated one day (EF10); A has an open $100.00 invoice paid by Authorize.net transaction 6001.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at) select id, v.n, now() - interval '1 day' from agencies cross join (values ('A'), ('B')) v (n);
insert into invoices (client_id, provider, provider_invoice_id, kind, status, total_cents)
  select id, 'authorize_net', 'T0000000000000000001', 'payment_link', 'open', 10000 from clients where name = 'A';

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b;
grant select on fx to authenticated, service_role;

set local role service_role;
do $do$ begin perform payment_record((select a from fx), '{"provider":"authorize_net","type":"succeeded","providerPaymentId":"6001","providerInvoiceId":"T0000000000000000001","amountCents":10000,"method":"card"}'); end $do$;

-- notifications
select is(provider_event_seen((select a from fx), 'authorize_net', 'b5a6f7e0-0000-4000-8000-000000000001'), false, 'a new notification is not seen');
select lives_ok($$select provider_event_done((select a from fx), 'authorize_net', 'b5a6f7e0-0000-4000-8000-000000000001')$$, 'a notification is marked done');
select is(provider_event_seen((select a from fx), 'authorize_net', 'b5a6f7e0-0000-4000-8000-000000000001'), true, 'then it is seen');
select lives_ok($$select provider_event_done((select a from fx), 'authorize_net', 'b5a6f7e0-0000-4000-8000-000000000001')$$, 'marking it again changes nothing');
select is(provider_event_seen((select b from fx), 'authorize_net', 'b5a6f7e0-0000-4000-8000-000000000001'), false, 'another client''s same id is its own');
select throws_ok($$select provider_event_done((select a from fx), 'paypalx', 'n1')$$, '22023', null, 'an unknown provider is refused');
select throws_ok($$select provider_event_done((select a from fx), 'authorize_net', '')$$, '22023', null, 'an empty id is refused');

-- refunds counted once each
select is(payment_refund_once((select a from fx), 'authorize_net', '7001', '6001', 3000, now()) is not null, true, 'a refund of a recorded payment is recorded');
select is((select array[refunded_cents::text, status] from payments where provider_payment_id = '6001'), array['3000', 'partially_refunded'], 'the payment is partly refunded');
do $do$ begin perform payment_refund_once((select a from fx), 'authorize_net', '7001', '6001', 3000, now()); end $do$;
select is((select refunded_cents from payments where provider_payment_id = '6001'), 3000::bigint, 'the same refund again counts once');
do $do$ begin perform payment_refund_once((select a from fx), 'authorize_net', '7002', '6001', 2000, now()); end $do$;
select is((select refunded_cents from payments where provider_payment_id = '6001'), 5000::bigint, 'a second refund adds to the first');
do $do$ begin perform payment_refund_once((select a from fx), 'authorize_net', '7003', '6001', 9000, now()); end $do$;
select is((select array[refunded_cents::text, status] from payments where provider_payment_id = '6001'), array['10000', 'refunded'], 'refunds stop at the payment''s amount');
select is(payment_refund_once((select a from fx), 'authorize_net', '7004', '9999', 100, now()), null, 'a refund of a payment never recorded writes nothing');
select is(payment_refund_once((select b from fx), 'authorize_net', '7005', '6001', 100, now()), null, 'nor one of another client''s payment');
select is((select count(*) from payments), 1::bigint, 'still one payment');

-- our own refund or void, at most once
select is(provider_request_begin((select a from fx), 'authorize_net', 'run:1:n_refund:1'), 'go', 'a new request may be sent');
select is(provider_request_begin((select a from fx), 'authorize_net', 'run:1:n_refund:1'), 'unknown', 'one still being sent is not sent again');
select is(provider_request_finish((select a from fx), 'authorize_net', 'run:1:n_refund:1', 'done'), true, 'it is finished');
select is(provider_request_begin((select a from fx), 'authorize_net', 'run:1:n_refund:1'), 'done', 'a finished one is answered as done');
do $do$ begin perform provider_request_begin((select a from fx), 'authorize_net', 'run:2:n_refund:1'); end $do$;
do $do$ begin perform provider_request_finish((select a from fx), 'authorize_net', 'run:2:n_refund:1', 'failed'); end $do$;
select is(provider_request_begin((select a from fx), 'authorize_net', 'run:2:n_refund:1'), 'go', 'a refused one may be sent again');
do $do$ begin perform provider_request_finish((select a from fx), 'authorize_net', 'run:2:n_refund:1', 'unknown'); end $do$;
select is(array[provider_request_begin((select a from fx), 'authorize_net', 'run:2:n_refund:1'), provider_request_begin((select b from fx), 'authorize_net', 'run:2:n_refund:1')],
  array['unknown', 'go'], 'one whose outcome was lost is never sent again; another client''s same key is its own');
reset role;

-- grants: the service role only; the tables are closed to every API role
select is(
  (select count(*) from pg_proc p cross join (values ('anon'), ('authenticated')) r (role)
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('provider_event_seen', 'provider_event_done', 'payment_refund_once', 'provider_request_begin', 'provider_request_finish')
     and has_function_privilege(r.role, p.oid, 'execute')),
  0::bigint, 'neither anon nor authenticated execute the functions');
select is(
  (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('provider_event_seen', 'provider_event_done', 'payment_refund_once', 'provider_request_begin', 'provider_request_finish')
     and has_function_privilege('service_role', p.oid, 'execute')),
  5::bigint, 'the service role executes all five');
select is(
  (select count(*) from information_schema.role_table_grants
   where table_schema = 'private' and table_name in ('provider_events', 'provider_requests') and grantee in ('anon', 'authenticated', 'service_role')),
  0::bigint, 'no API role reaches the tables');

select * from finish();
rollback;
