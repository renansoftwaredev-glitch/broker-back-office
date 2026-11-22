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

-- Task SEC-2 (C592, C595), the database half:
--  * m1: invoices.status_changed_at, set only when status changes (a before insert or update trigger; any other value given is ignored),
--    is when a void, uncollectible or expired record closed. A recorded view and a Copy link no longer move the closing time, so a link
--    whose record closed more than 30 days ago stays closed (updated_at moved with every write).
--  * C592: an Authorize.net /pay/ link is the server's HMAC of the client, our reference and the reference's own random key
--    (anet_pay_key, made when the link is first made; null for a reference an invoice already carried before SEC-2, whose link stays the
--    old one). anet_pay_open says whether a /pay/ link may open (its invoice is there and its link has not closed) and with which key.
-- The lock mode of the issue and renew functions (m2) needs two sessions: tests/integration/sec-2.test.ts.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', 'hvac', now() - interval '1 day' from agencies a, (values ('A'), ('B')) v (n);
insert into contacts (client_id, first_name, email) select id, 'Ann', 'ann-' || name || '@example.test' from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ann;
grant select on fx to authenticated, service_role;

create function pg_temp.inv(p_kind text, p_status text) returns bigint language sql as $$
  insert into invoices (client_id, contact_id, provider, status, kind, total_cents, subtotal_cents, description, sent_at)
  select a, ann, 'manual', p_status, p_kind, 1000, 1000, 'Tune-up', case when p_status <> 'draft' then now() - interval '60 days' end from fx
  returning id;
$$;
create function pg_temp.tok(p_n text) returns text language sql immutable as $$ select repeat(p_n, 43) $$;
create function pg_temp.hash(p_n text) returns bytea language sql immutable as $$ select sha256(convert_to(pg_temp.tok(p_n), 'UTF8')) $$;
-- issued with the record's key now (none here: a key made now would keep the link open for 30 days from now, SEC-1 I1)
create function pg_temp.issue(p_id bigint, p_n text) returns void language plpgsql as $$
declare
  v_key text := (select encode(k.link_key, 'hex') from private.invoice_link_keys k where k.invoice_id = p_id);
begin
  if (select kind from invoices where id = p_id) = 'estimate' then
    perform estimate_issue_link((select a from fx), p_id, pg_temp.hash(p_n), v_key);
  else
    perform invoice_issue_link((select a from fx), p_id, pg_temp.hash(p_n), v_key);
  end if;
end $$;
-- the record's status changed p_days ago: the trigger keeps status_changed_at otherwise, so it is off for this one write
create function pg_temp.status_ago(p_id bigint, p_days int) returns void language plpgsql as $$
begin
  alter table invoices disable trigger invoices_status_changed_at;
  update invoices set status_changed_at = now() - make_interval(days => p_days) where id = p_id;
  alter table invoices enable trigger invoices_status_changed_at;
end $$;
create function pg_temp.changed(p_id bigint) returns timestamptz language sql as $$ select status_changed_at from invoices where id = p_id $$;

-- ---------------------------------------------------------------- m1: a fixed closing time

select has_column('public', 'invoices', 'status_changed_at', 'invoices keep when their status last changed');
select col_not_null('public', 'invoices', 'status_changed_at', 'always set');
insert into invoices (client_id, provider, status, kind, total_cents, subtotal_cents, description, status_changed_at)
  select a, 'manual', 'void', 'invoice', 1000, 1000, 'Forged', now() - interval '1 year' from fx;
select is((select status_changed_at from invoices where description = 'Forged'), now(), 'a new record''s is now, whatever the insert says');

create temp table unc as select pg_temp.inv('invoice', 'open') as id;
select pg_temp.issue((select id from unc), 'a');
select pg_temp.status_ago((select id from unc), 5);
update invoices set status = 'uncollectible' where id = (select id from unc);
select is(pg_temp.changed((select id from unc)), now(), 'marking it uncollectible sets it to now');
select pg_temp.status_ago((select id from unc), 20);
create temp table unc_at as select pg_temp.changed((select id from unc)) as at;
select is(invoice_view(pg_temp.tok('a'), true) ->> 'status', 'uncollectible', 'marked 20 days ago, its link still opens');
select isnt((select last_viewed_at from invoices where id = (select id from unc)), null, 'and the view was recorded');
select is(pg_temp.changed((select id from unc)), (select at from unc_at), 'a recorded view does not move it');
select pg_temp.issue((select id from unc), 'b');
select is(pg_temp.changed((select id from unc)), (select at from unc_at), 'nor does a Copy link');
update invoices set status_changed_at = now(), description = 'Tune-up again' where id = (select id from unc);
select is(pg_temp.changed((select id from unc)), (select at from unc_at), 'nor a value written by hand: only a status change sets it');
select pg_temp.status_ago((select id from unc), 31);
update invoices set description = 'Tune-up, last change today' where id = (select id from unc);
select is(invoice_view(pg_temp.tok('b'), true), null, 'marked uncollectible 31 days ago, its link is closed though it was changed today');
select is(pg_temp.changed((select id from unc)), now() - interval '31 days', 'and the closed view moved nothing');

create temp table vd as select pg_temp.inv('invoice', 'open') as id;
select pg_temp.issue((select id from vd), 'c');
update invoices set status = 'void' where id = (select id from vd);
select pg_temp.status_ago((select id from vd), 31);
update invoices set description = 'Voided, changed today' where id = (select id from vd);
select is(invoice_view(pg_temp.tok('c'), false), null, 'a link voided 31 days ago is closed though the row changed today');
select pg_temp.status_ago((select id from vd), 29);
select is(invoice_view(pg_temp.tok('c'), false) ->> 'status', 'void', 'one voided 29 days ago still says it was voided');

create temp table ex as select pg_temp.inv('estimate', 'open') as id; -- no valid-until day
select pg_temp.issue((select id from ex), 'd');
update invoices set status = 'expired' where id = (select id from ex);
select pg_temp.status_ago((select id from ex), 31);
update invoices set description = 'Expired, changed today' where id = (select id from ex);
select is(estimate_view(pg_temp.tok('d')), null, 'an estimate with no day, expired 31 days ago, is closed though the row changed today');

create temp table pd as select pg_temp.inv('invoice', 'open') as id;
select pg_temp.issue((select id from pd), 'e');
update invoices set status = 'paid', amount_paid_cents = 1000 where id = (select id from pd);
select pg_temp.status_ago((select id from pd), 31);
update invoices set paid_at = null, description = 'Paid, no day kept' where id = (select id from pd);
select is(invoice_view(pg_temp.tok('e'), false), null, 'a paid invoice with no paid day closes 30 days after it was paid');

-- ---------------------------------------------------------------- C592: the Authorize.net pay link's key

create function pg_temp.anet(p_client bigint, p_ref text) returns bigint language sql as $$
  insert into invoices (client_id, provider, provider_invoice_id, status, kind, total_cents, subtotal_cents, description, hosted_url)
  values (p_client, 'authorize_net', p_ref, 'open', 'payment_link', 1000, 1000, 'Deposit', 'https://app.example.test/pay/x.y')
  returning id;
$$;
create temp table k1 as select anet_pay_key((select a from fx), 'T0000000000000000001') as k;
select ok((select k ~ '^[0-9a-f]{64}$' from k1), 'a new reference gets its own 32-byte key');
select is(anet_pay_key((select a from fx), 'T0000000000000000001'), (select k from k1), 'the same key every time, so a retry gives the same link');
select isnt(anet_pay_key((select b from fx), 'T0000000000000000001'), (select k from k1), 'another client''s reference has its own key');
select throws_ok($$select anet_pay_key((select a from fx), 'invoice:1')$$, '22023', null, 'only our reference has a key');
create temp table old_ref as select pg_temp.anet((select a from fx), 'T0000000000000000002') as id;
select is(anet_pay_key((select a from fx), 'T0000000000000000002'), null,
  'a reference an invoice carried before SEC-2 has no key: its link stays the one already sent');

select is(anet_pay_open((select a from fx), 'T0000000000000000001'), null, 'a reference with no invoice opens nothing');
create temp table new_ref as select pg_temp.anet((select a from fx), 'T0000000000000000001') as id;
select is(anet_pay_open((select a from fx), 'T0000000000000000001'), jsonb_build_object('key', (select k from k1)), 'its invoice''s link opens with its key');
select is(anet_pay_open((select a from fx), 'T0000000000000000002'), jsonb_build_object('key', null), 'a link sent before SEC-2 opens with none');
select is(anet_pay_open((select b from fx), 'T0000000000000000001'), null, 'never another client''s');
update invoices set status = 'paid', amount_paid_cents = 1000, paid_at = now() - interval '29 days' where id = (select id from old_ref);
select is(anet_pay_open((select a from fx), 'T0000000000000000002'), jsonb_build_object('key', null), 'paid 29 days ago, it still opens (it says it is paid)');
update invoices set paid_at = now() - interval '31 days' where id = (select id from old_ref);
select is(anet_pay_open((select a from fx), 'T0000000000000000002'), null, 'paid 31 days ago, it is closed');
update invoices set status = 'void' where id = (select id from new_ref);
select pg_temp.status_ago((select id from new_ref), 31);
select is(anet_pay_open((select a from fx), 'T0000000000000000001'), null, 'and so is a keyed one voided 31 days ago');

set local role authenticated;
select throws_ok($$select anet_pay_key((select a from fx), 'T0000000000000000003')$$, '42501', null, 'a member cannot make a pay key');
select throws_ok($$select anet_pay_open((select a from fx), 'T0000000000000000001')$$, '42501', null, 'nor read one');
reset role;
set local role anon;
select throws_ok($$select anet_pay_open(1, 'T0000000000000000001')$$, '42501', null, 'nor can anyone signed out');
reset role;
set local role service_role;
select throws_ok($$select * from private.anet_pay_keys$$, '42501', null, 'the service role cannot read the pay keys'' table');
select lives_ok($$select anet_pay_key((select a from fx), 'T0000000000000000004')$$, 'it makes them only through anet_pay_key');
reset role;
delete from clients where id = (select b from fx);
select is((select count(*) from private.anet_pay_keys where client_id = (select b from fx))::int, 0, 'a client''s keys go with it');

select * from finish();
rollback;
