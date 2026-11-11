begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(31);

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

-- The overdue sweep, Stripe's refusal for funding and credit repair, and what Stripe's Connect events change (engine Task 26).
-- Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1
-- Clients (agency 1, back-dated one day, EF10): A in Pacific/Kiritimati (UTC+14), B in Pacific/Pago_Pago (UTC-11), so one moment is a
-- different local day for each; CR (credit-repair), FD (funding), X (in Deleted). A contact each.
-- Invoices, due relative to each client's own local today: A: over (open, yesterday), today (open, today), paid (-5), void (-5),
-- part (partially paid, -3), link (an open payment link with a due date, -3); B: over (open, yesterday); X: over (open, yesterday).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r) on true;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.c, v.p, v.tz, now() - interval '1 day'
  from agencies a cross join (values ('A', null, 'Pacific/Kiritimati'), ('B', null, 'Pacific/Pago_Pago'), ('CR', 'credit-repair', 'UTC'),
                                     ('FD', 'funding', 'UTC'), ('X', null, 'UTC')) v (c, p, tz);
update clients set deleted_at = now() where name = 'X';
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'k' || lower(name) from clients;
set local engine.bulk = off;

create function pg_temp.local_today(p_client text) returns date language sql as $$
  select (now() at time zone c.timezone)::date from clients c where c.name = p_client
$$;
insert into invoices (client_id, contact_id, provider, provider_invoice_id, kind, status, total_cents, amount_paid_cents, due_on, description)
select c.id, k.id, v.provider, v.ref, v.kind, v.status, 10000, v.paid, pg_temp.local_today(c.name) + v.days, v.d
from clients c join contacts k on k.client_id = c.id
join (values
  ('A', 'over', 'stripe', 'in_over', 'invoice', 'open', 0, -1),
  ('A', 'today', 'manual', null, 'invoice', 'open', 0, 0),
  ('A', 'paid', 'manual', null, 'invoice', 'paid', 10000, -5),
  ('A', 'void', 'manual', null, 'invoice', 'void', 0, -5),
  ('A', 'part', 'stripe', 'in_part', 'invoice', 'partially_paid', 1000, -3),
  ('A', 'link', 'stripe', 'plink_1', 'payment_link', 'open', 0, -3),
  ('B', 'over', 'manual', null, 'invoice', 'open', 0, -1),
  ('X', 'over', 'manual', null, 'invoice', 'open', 0, -1)) v (n, d, provider, ref, kind, status, paid, days) on v.n = c.name;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from clients where name = 'CR') as cr, (select id from clients where name = 'FD') as fd,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'A' and i.description = 'over') as a_over,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'A' and i.description = 'part') as a_part,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'B' and i.description = 'over') as b_over,
       0 as swept;
grant select on fx to authenticated, service_role;
create function pg_temp.overdue() returns bigint[] language sql as $$
  select coalesce(array_agg(e.subject_id order by e.subject_id), '{}') from private.automation_events e where e.kind = 'invoice.overdue'
$$;

-- ---------------------------------------------------------------- the sweep (spec 4.1: a missed Stripe event cannot lose a chase)

update fx set swept = private.invoice_overdue_sweep();
select is((select swept from fx), 3, 'the sweep emits three events');
select is(pg_temp.overdue(), (select array(select unnest(array[a_over, a_part, b_over]) order by 1) from fx),
  'the open and partly paid invoices due before each client''s own local today, never one due today, a payment link or a client in Deleted');
select is((select external_id from private.automation_events where kind = 'invoice.overdue' and subject_id = (select a_over from fx)),
  'overdue:' || (select a_over from fx) || ':' || pg_temp.local_today('A'), 'its external id is overdue:<id>:<the client''s local date>');
select is((select array[subject_type, (contact_id is not null)::text, source, payload::text] from private.automation_events where kind = 'invoice.overdue' and subject_id = (select b_over from fx)),
  array['invoice', 'true', 'sweep', '{"match": {}}'], 'the event''s subject is the invoice, with its contact');
update fx set swept = private.invoice_overdue_sweep();
select is((select swept from fx), 0, 'the sweep emits invoice.overdue once per invoice per local day');
select is(cardinality(pg_temp.overdue()), 3, 'nothing twice');
select ok(not exists (select 1 from private.automation_events e join invoices i on i.id = e.subject_id where e.kind = 'invoice.overdue' and i.status in ('paid', 'void')),
  'a paid or void invoice is never swept');
select is((select schedule from cron.job where command = 'select private.invoice_overdue_sweep()'), '5 * * * *', 'the sweep runs at five past every hour');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'private.invoice_overdue_sweep(integer)', 'execute')), null, 'no API role runs the sweep');

-- ---------------------------------------------------------------- PY001: no Stripe for funding or credit repair (EN3)

select throws_ok($$insert into connections (client_id, provider, status, account_ref) select cr, 'stripe', 'connected', 'acct_cr' from fx$$, 'PY001', null,
  'a stripe connections row for a credit-repair client raises PY001');
select throws_ok($$insert into connections (client_id, provider, status, account_ref) select fd, 'stripe', 'pending', null from fx$$, 'PY001', null,
  'and for a funding client, even pending');
insert into connections (client_id, provider, status) select fd, 'google', 'connected' from fx;
select throws_ok($$update connections set provider = 'stripe' where client_id = (select fd from fx)$$, 'PY001', null, 'an update cannot make one either');
select lives_ok($$insert into connections (client_id, provider, status, account_ref) select a, 'stripe', 'connected', 'acct_A' from fx$$,
  'any other client connects its own Stripe account');
select throws_ok($$insert into connections (client_id, provider, status, account_ref) select b, 'stripe', 'connected', 'acct_A' from fx$$, '23505', null,
  'one Stripe account belongs to one client, so its events find one client');
select lives_ok($$insert into connections (client_id, provider, status, account_ref) select b, 'stripe', 'pending', null from fx$$,
  'pending rows without an account do not collide');

-- ---------------------------------------------------------------- a provider's own invoice number (EN169)

select has_column('public', 'invoices', 'provider_number', 'a provider''s own invoice number has its own column');
insert into invoices (client_id, provider, provider_invoice_id, number, provider_number, status, total_cents, description)
select a, 'stripe', 'in_numbered', 'ACME-0042', 'ACME-0042', 'open', 100, 'numbered' from fx;
select is((select array[number ~ '^INV-[0-9]{4}$', provider_number = 'ACME-0042'] from invoices where provider_invoice_id = 'in_numbered'), array[true, true],
  'our INV- sequence is the only number; the provider''s goes to provider_number');

-- ---------------------------------------------------------------- disputes and invoices closed at the provider (service role)

set local role service_role;
select payment_record((select a from fx), jsonb_build_object('provider', 'stripe', 'type', 'succeeded', 'providerPaymentId', 'pi_part',
  'providerInvoiceId', 'in_part', 'amountCents', 2000, 'method', 'card'));
select ok(payment_disputed((select a from fx), 'stripe', 'pi_part'), 'a dispute on a known payment is recorded');
select ok(not payment_disputed((select a from fx), 'stripe', 'pi_unknown'), 'one on an unknown payment changes nothing');
reset role;
select is((select array[subject_type, subject_id::text] from private.automation_events where kind = 'payment.disputed'), array['invoice', (select a_part from fx)::text],
  'payment.disputed is emitted for the payment''s invoice');
select is((select body ->> 'text' from activities where body ->> 'text' like 'Payment disputed%'), 'Payment disputed (Stripe)', 'the timeline says it, with no amount');
set local role service_role;
select ok(invoice_closed_by_provider((select a from fx), 'stripe', 'in_over', 'void'), 'an invoice voided at Stripe is voided here');
select ok(not invoice_closed_by_provider((select a from fx), 'stripe', 'in_over', 'void'), 'twice changes nothing');
select ok(invoice_closed_by_provider((select a from fx), 'stripe', 'in_part', 'uncollectible'), 'one marked uncollectible is marked here');
select throws_ok($$select invoice_closed_by_provider((select a from fx), 'stripe', 'in_part', 'paid')$$, '22023', null, 'only void or uncollectible');
reset role;
select is((select array_agg(status order by provider_invoice_id) from invoices where provider_invoice_id in ('in_over', 'in_part')), array['void', 'uncollectible'], 'the statuses are written');
select is((select count(*) from private.automation_events where kind = 'invoice.voided'), 2::bigint, 'invoice.voided once per invoice, so the chaser ends');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.payment_disputed(bigint, text, text)', 'execute')
              or has_function_privilege(r, 'public.invoice_closed_by_provider(bigint, text, text, text)', 'execute')), array['service_role'],
  'only the server records them');

-- ---------------------------------------------------------------- billing status on a client linked to Stripe (Task 25 re-review, EN174)

insert into client_billing (client_id, stripe_customer_id) select a, 'cus_A1' from fx;
insert into client_billing (client_id) select b from fx;
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select throws_ok($$update client_billing set billing_status = 'paused' where client_id = (select a from fx)$$, '42501', null,
  'a member cannot change the billing status of a client linked to Stripe');
select lives_ok($$update client_billing set billing_status = 'paused' where client_id = (select b from fx)$$, 'one not linked keeps its status by hand');
reset role;
select is((select array_agg(billing_status order by client_id) from client_billing), array['active', 'paused'], 'only the unlinked status changed');

select * from finish();
rollback;
