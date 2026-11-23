begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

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

-- Task 101 (template engine gaps), the database's part of items 2, 3, 4, 7, 9 and 10. Fixtures (superuser; rolled back at the end): agency 1
-- with owner M, client A (Chicago) and its alert client AL; Ana in A, Bo in AL (A's billing contact); a Delivery pipeline in A (Working,
-- then Paid, its won stage) with two open deals.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at, timezone)
  select a.id, v.n, now() - interval '1 day', 'America/Chicago' from agencies a, (values ('A'), ('AL')) v (n);
update agencies set alert_client_id = (select id from clients where name = 'AL');
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, case name when 'A' then 'Ana' else 'Bo' end, 'x@example.test' from clients;
insert into pipelines (client_id, key, name) select id, 'delivery', 'Delivery' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.n, v.kind, v.pos from pipelines p cross join (values ('working', 'Working', 'open', 1), ('paid', 'Paid', 'won', 2)) v (k, n, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), v.n, 1000
  from pipeline_stages s cross join (values ('deposit job'), ('full job')) v (n) where s.key = 'working';
insert into invoices (client_id, contact_id, opportunity_id, provider, provider_invoice_id, kind, status, total_cents, description, deposit)
  select o.client_id, o.contact_id, o.id, 'stripe', v.ref, 'invoice', 'open', 1000, o.name, v.dep
  from opportunities o join (values ('deposit job', 'in_dep', true), ('full job', 'in_full', false)) v (n, ref, dep) on v.n = o.name;
insert into invoices (client_id, contact_id, provider, provider_invoice_id, kind, status, total_cents, description)
  select k.client_id, k.id, 'stripe', 'in_card', 'invoice', 'open', 1000, 'card' from contacts k where k.first_name = 'Ana';
insert into invoices (client_id, contact_id, provider, kind, status, total_cents, description, expires_on)
  select k.client_id, k.id, 'manual', 'estimate', v.st, 1000, v.n, (now() at time zone 'America/Chicago')::date + 10
  from contacts k cross join (values ('estimate open', 'open'), ('estimate draft', 'draft')) v (n, st) where k.first_name = 'Ana';
set local engine.bulk = off;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'AL') as al,
       (select id from contacts where first_name = 'Ana') as ana, (select id from contacts where first_name = 'Bo') as bo,
       (select id from invoices where description = 'estimate open') as est, (select id from invoices where description = 'estimate draft') as est_draft,
       repeat('e', 43) as token, repeat('d', 43) as token_draft;
grant select on fx to authenticated, service_role;
select public.estimate_issue_link(a, est, sha256(convert_to(token, 'UTF8')), null) from fx;
select public.estimate_issue_link(a, est_draft, sha256(convert_to(token_draft, 'UTF8')), null) from fx;

-- ---------------------------------------------------------------- 2. a deposit is no job done

select is((select column_default from information_schema.columns where table_name = 'invoices' and column_name = 'deposit'), 'false', 'deposit: false unless marked');
set local role service_role;
select payment_record((select a from fx), '{"provider": "stripe", "type": "succeeded", "providerPaymentId": "pi_dep", "providerInvoiceId": "in_dep", "amountCents": 1000, "method": "card"}');
select payment_record((select a from fx), '{"provider": "stripe", "type": "succeeded", "providerPaymentId": "pi_full", "providerInvoiceId": "in_full", "amountCents": 1000, "method": "card"}');
reset role;
select is((select status from invoices where provider_invoice_id = 'in_dep'), 'paid', 'the deposit is paid');
select is((select status || ' ' || s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.name = 'deposit job'), 'open working',
          'its deal stays where it was: a deposit paid is no job done');
select is((select status || ' ' || s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.name = 'full job'), 'won paid',
          'an invoice that is no deposit still moves its deal to the won stage');

-- ---------------------------------------------------------------- 7. a hard decline

set local role service_role;
select payment_record((select a from fx), '{"provider": "stripe", "type": "failed", "providerPaymentId": "in_card:attempt:1", "providerInvoiceId": "in_card", "amountCents": 1000, "method": "other", "failureCode": "STRIPE_CARD_UNUSABLE"}');
reset role;
select isnt((select card_unusable_at from invoices where provider_invoice_id = 'in_card'), null, 'a hard decline marks the invoice''s card unusable');
select is((select failure_code from payments where provider_payment_id = 'in_card:attempt:1'), 'STRIPE_CARD_UNUSABLE', 'and the failure keeps its code');
set local role service_role;
select payment_record((select a from fx), '{"provider": "stripe", "type": "failed", "providerPaymentId": "in_card:attempt:2", "providerInvoiceId": "in_card", "amountCents": 1000, "method": "other", "failureCode": "STRIPE_PAYMENT_FAILED"}');
reset role;
select is((select card_unusable_at from invoices where provider_invoice_id = 'in_card'), null, 'a later soft decline (a new card tried) clears it');
select is((select card_unusable_at from invoices where provider_invoice_id = 'in_full'), null, 'a payment that went through marks nothing');
-- fix round 1 (M-1): a failure whose decline could not be read neither sets nor clears the flag
set local role service_role;
select payment_record((select a from fx), '{"provider": "stripe", "type": "failed", "providerPaymentId": "in_card:attempt:3", "providerInvoiceId": "in_card", "amountCents": 1000, "method": "other", "failureCode": "STRIPE_CARD_UNUSABLE"}');
select payment_record((select a from fx), '{"provider": "stripe", "type": "failed", "providerPaymentId": "in_card:attempt:4", "providerInvoiceId": "in_card", "amountCents": 1000, "method": "other", "failureCode": "STRIPE_DECLINE_UNREAD"}');
reset role;
select isnt((select card_unusable_at from invoices where provider_invoice_id = 'in_card'), null, 'M-1: an unread decline after a hard one leaves the flag set');
select is((select failure_code from payments where provider_payment_id = 'in_card:attempt:4'), 'STRIPE_DECLINE_UNREAD', 'and keeps its own code');
select is((select prosecdef from pg_proc where oid = 'private.payment_card_unusable()'::regprocedure), true, 'the trigger runs as its owner');

-- ---------------------------------------------------------------- 3. estimate.viewed

select is(has_function_privilege('service_role', 'public.estimate_viewed(text)', 'execute'), true, 'the page''s action (service role) records a view');
select is(has_function_privilege('authenticated', 'public.estimate_viewed(text)', 'execute'), false, 'members may not');
select is(has_function_privilege('anon', 'public.estimate_viewed(text)', 'execute'), false, 'anon may not');
set local role service_role;
select lives_ok($$select public.estimate_viewed((select token from fx))$$, 'the first open');
select lives_ok($$select public.estimate_viewed((select token from fx))$$, 'a second open');
select lives_ok($$select public.estimate_viewed((select token_draft from fx))$$, 'a draft''s link');
select lives_ok($$select public.estimate_viewed(repeat('z', 43))$$, 'a link that is no estimate''s');
select lives_ok($$select public.estimate_viewed('short')$$, 'a malformed token');
reset role;
select is((select count(*)::int from private.automation_events where kind = 'estimate.viewed'), 1, 'one estimate.viewed, for the first open only');
select is((select array[subject_type, subject_id::text, contact_id::text] from private.automation_events where kind = 'estimate.viewed'),
          array['invoice', (select est from fx)::text, (select ana from fx)::text], 'for the estimate, with its contact');
select is((select payload -> 'match' from private.automation_events where kind = 'estimate.viewed'), '{"kind": "estimate", "provider": "manual"}'::jsonb,
          'matching on provider and kind, as estimate.sent');
select isnt((select viewed_at from invoices where id = (select est from fx)), null, 'the estimate says it was opened');
select is((select viewed_at from invoices where id = (select est_draft from fx)), null, 'a draft is never opened by its link');
select is((select count(*)::int from activities where body ->> 'text' like 'Estimate % opened'), 1, 'one line on the timeline');

-- ---------------------------------------------------------------- 4. appointment.cancelled: late or not

insert into appointments (client_id, contact_id, title, starts_at, ends_at)
  select a, ana, v.t, now() + v.ahead, now() + v.ahead + interval '1 hour'
  from fx cross join (values ('soon', interval '10 hours'), ('later', interval '5 days'), ('past', interval '-3 hours')) v (t, ahead);
update appointments set status = 'cancelled';
select is((select jsonb_object_agg(x.title, a.payload #> '{match,late}') from private.automation_events a join appointments x on x.id = a.subject_id
           where a.kind = 'appointment.cancelled'),
          '{"soon": true, "later": false, "past": false}'::jsonb, 'a cancellation is late only for a visit still ahead within 48 hours');
select is((select payload -> 'match' from private.automation_events where kind = 'appointment.booked' limit 1), '{}'::jsonb, 'other appointment events are as before');

-- ---------------------------------------------------------------- 9. agency.payment_received

insert into client_billing (client_id, stripe_customer_id, billing_contact_id) select a, 'cus_a', bo from fx;
select is(has_function_privilege('authenticated', 'public.billing_payment_received(text, text)', 'execute'), false, 'members may not record a payment to the agency');
set local role service_role;
select public.billing_payment_received('cus_a', 'in_paid1');
select public.billing_payment_received('cus_a', 'in_paid1');
select public.billing_payment_received('cus_nobody', 'in_paid2');
select throws_ok($$select public.billing_payment_received('cus_a', 'not-an-invoice')$$, '22023', null, 'only a Stripe invoice id');
reset role;
select is((select array[client_id::text, subject_type, subject_id::text, payload #>> '{vars,stripe_invoice_id}'] from private.automation_events where kind = 'agency.payment_received'),
          array[(select al from fx)::text, 'contact', (select bo from fx)::text, 'in_paid1'],
          'once per invoice, in the alert client, for the billing contact, with the Stripe invoice id only');

-- ---------------------------------------------------------------- 10. the plan's product

select is((select count(*)::int from pg_proc where proname = 'subscription_from_provider'), 1, 'one subscription_from_provider (no overload)');
set local role service_role;
select public.subscription_from_provider((select a from fx), 'stripe', 'sub_gold', 'cus_x', 'x@example.test', 'active', 'Gold', 4900, 'month', 1, now() + interval '20 days',
                                         null, false, null, now() - interval '30 days', now(), false, 'prod_gold');
select public.subscription_from_provider((select a from fx), 'stripe', 'sub_gold', 'cus_x', 'x@example.test', 'active', 'Gold', 4900, 'month', 1, now() + interval '20 days',
                                         null, false, null, now() - interval '30 days', now() + interval '1 second', false);
reset role;
select is((select plan_ref from subscriptions where provider_subscription_id = 'sub_gold'), 'prod_gold', 'the product is kept, and a copy without one keeps it');
select throws_ok($$update subscriptions set plan_ref = '' where provider_subscription_id = 'sub_gold'$$, '23514', null, 'never an empty product');

select * from finish();
rollback;
