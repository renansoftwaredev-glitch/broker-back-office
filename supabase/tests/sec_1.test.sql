begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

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

-- Task SEC-1 (Rulings EN965, EN966): the security audit's fixes that live in the database.
--  * Links: an invoice, estimate or appointment link is the server's HMAC of the record's ids and the record's own random key (link_key,
--    made on its first link; a record linked before SEC-1 keeps its old link, null key). An owner's "Make a new link" (invoice_link_renew)
--    gives the record a new key and turns the old link off. invoice_view and estimate_view refuse a link 30 days after the record was
--    paid, voided, accepted or declined (or after the link was last issued, if later). A booking's pay link is stored as its hash
--    (booking_pay_issue, booking_pay_find); one made before SEC-1 (an appointment made before the change) still opens (booking_pay_legacy).
--    A change link stops once the appointment's time has come (as before).
--  * A signing email to a signer who is not a contact goes through the send gate's checks that need no contact: the demo block, a
--    bounced address, the counsel holds and a closed day.
--  * A funding or credit-repair contact's date of birth is kept in the vault: contacts.date_of_birth refuses a new value there (FN013).
-- Fixtures (superuser; rolled back at the end): client A (home services), D (a typed demo prospect's), F (funding), R (credit repair).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select a.id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies a;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day' from agencies a,
         (values ('A', 'hvac'), ('B', 'hvac'), ('D', 'hvac'), ('F', 'funding'), ('R', 'credit-repair')) v (n, p);
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo HVAC', 'other' from clients where name = 'D';
insert into contacts (client_id, first_name, email) select id, 'Ann', 'ann-' || name || '@example.test' from clients;
insert into messaging_settings (client_id, email_provider) select id, 'gmail' from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'D') as d,
       (select id from clients where name = 'F') as f, (select id from clients where name = 'R') as r,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ann;
grant select on fx to authenticated, service_role;

-- an invoice or estimate of client A; its link hash is set by the server's definer, as the app does
create function pg_temp.inv(p_kind text, p_status text) returns bigint language sql as $$
  insert into invoices (client_id, contact_id, provider, status, kind, total_cents, subtotal_cents, description, sent_at)
  select a, ann, 'manual', p_status, p_kind, 1000, 1000, 'Tune-up', case when p_status <> 'draft' then now() - interval '60 days' end from fx
  returning id;
$$;
create function pg_temp.tok(p_n text) returns text language sql immutable as $$ select repeat(p_n, 43) $$;
create function pg_temp.hash(p_n text) returns bytea language sql immutable as $$ select sha256(convert_to(pg_temp.tok(p_n), 'UTF8')) $$;
create function pg_temp.issue(p_id bigint, p_n text) returns void language plpgsql as $$
begin
  if (select kind from invoices where id = p_id) = 'estimate' then
    perform estimate_issue_token((select a from fx), p_id, pg_temp.hash(p_n));
  else
    perform invoice_issue_token((select a from fx), p_id, pg_temp.hash(p_n));
  end if;
end $$;
-- the link was issued p_days ago (only the issue functions set link_issued_at; the test moves it back with their marker)
create function pg_temp.issued_ago(p_id bigint, p_days int) returns void language plpgsql as $$
begin
  perform set_config('trifecta.invoice_token', p_id::text, true);
  update invoices set link_issued_at = now() - make_interval(days => p_days) where id = p_id;
  perform set_config('trifecta.invoice_token', '', true);
end $$;

-- ---------------------------------------------------------------- the record's own key

create temp table i1 as select pg_temp.inv('invoice', 'open') as id;
create temp table k1 as select link_key((select a from fx), 'invoice', (select id from i1)) as k;
select ok((select k ~ '^[0-9a-f]{64}$' from k1), 'an invoice with no link yet gets its own 32-byte key');
select is(link_key((select a from fx), 'invoice', (select id from i1)), (select k from k1), 'the same key every time, so Send again and Copy link give the same link');
create temp table i0 as select pg_temp.inv('invoice', 'open') as id;
select pg_temp.issue((select id from i0), 'a');
select is(link_key((select a from fx), 'invoice', (select id from i0)), null, 'an invoice whose link was made before SEC-1 has no key: its old link is kept');
select throws_ok($$select link_key((select b from fx), 'invoice', (select id from i1))$$, '22023', null, 'another client''s invoice gets no key');
create function pg_temp.appt(p_days int) returns bigint language sql as $$
  insert into appointments (client_id, contact_id, title, starts_at, ends_at)
  select a, ann, 'Visit', now() + make_interval(days => p_days), now() + make_interval(days => p_days, hours => 1) from fx returning id;
$$;
create temp table ap as select pg_temp.appt(2) as id;
select ok(link_key((select a from fx), 'appointment', (select id from ap)) ~ '^[0-9a-f]{64}$', 'an appointment gets its own key');
create temp table ap0 as select pg_temp.appt(3) as id;
select booking_change_issue((select a from fx), (select id from ap0), pg_temp.hash('b'));
select is(link_key((select a from fx), 'appointment', (select id from ap0)), null, 'an appointment whose change link was made before SEC-1 has no key');
select throws_ok($$select link_key((select b from fx), 'appointment', (select id from ap))$$, 'BK006', null, 'another client''s appointment gets no key');
select throws_ok($$select link_key((select a from fx), 'contact', (select ann from fx))$$, '22023', null, 'only invoices and appointments have keys');
set local role authenticated;
select throws_ok($$select link_key((select a from fx), 'invoice', (select id from i1))$$, '42501', null, 'a member cannot read a link key');
select throws_ok($$select invoice_link_renew((select a from fx), (select id from i1))$$, '42501', null, 'a member cannot renew a link (the app checks the owner first)');
reset role;

-- ---------------------------------------------------------------- Make a new link

select pg_temp.issue((select id from i1), 'c');
select invoice_link_renew((select a from fx), (select id from i1));
select isnt(link_key((select a from fx), 'invoice', (select id from i1)), (select k from k1), 'a new link is a new key');
select is(invoice_view(pg_temp.tok('c'), false), null, 'the old link no longer opens');
select is((select link_token_hash from invoices where id = (select id from i1)), null, 'and its hash is gone until the new link is issued');
select pg_temp.issue((select id from i1), 'd');
select is(invoice_view(pg_temp.tok('d'), false) ->> 'status', 'open', 'the new link opens');
select throws_ok($$select invoice_link_renew((select a from fx), pg_temp.inv('invoice', 'draft'))$$, '22023', null, 'a draft has no link to renew');
select throws_ok($$select invoice_link_renew((select a from fx), pg_temp.inv('invoice', 'void'))$$, '22023', null, 'nor a void invoice');
select throws_ok($$select invoice_link_renew((select b from fx), (select id from i1))$$, '22023', null, 'nor another client''s');
create temp table e1 as select pg_temp.inv('estimate', 'open') as id;
select pg_temp.issue((select id from e1), 'e');
select invoice_link_renew((select a from fx), (select id from e1));
select is(estimate_view(pg_temp.tok('e')), null, 'an estimate''s link is renewed the same way');

-- ---------------------------------------------------------------- 30 days after it closed

create temp table paid_old as select pg_temp.inv('invoice', 'paid') as id;
update invoices set amount_paid_cents = 1000, paid_at = now() - interval '31 days' where id = (select id from paid_old);
select pg_temp.issue((select id from paid_old), 'f');
select pg_temp.issued_ago((select id from paid_old), 40);
select is(invoice_view(pg_temp.tok('f'), false), null, 'an invoice paid 31 days ago no longer opens');
select pg_temp.issued_ago((select id from paid_old), 1);
select is(invoice_view(pg_temp.tok('f'), false) ->> 'status', 'paid', 'unless its link was issued again since (Copy link, a new link): 30 days from then');
create temp table paid_new as select pg_temp.inv('invoice', 'paid') as id;
update invoices set amount_paid_cents = 1000, paid_at = now() - interval '29 days' where id = (select id from paid_new);
select pg_temp.issue((select id from paid_new), 'g');
select pg_temp.issued_ago((select id from paid_new), 40);
select is(invoice_view(pg_temp.tok('g'), false) ->> 'status', 'paid', 'an invoice paid 29 days ago still opens');
create temp table void_old as select pg_temp.inv('invoice', 'open') as id;
select pg_temp.issue((select id from void_old), 'h');
select pg_temp.issued_ago((select id from void_old), 40);
update invoices set status = 'void' where id = (select id from void_old);
select is(invoice_view(pg_temp.tok('h'), false) ->> 'status', 'void', 'an invoice voided today says it was voided');
-- a void invoice's last change is when it was voided (nothing changes it after that); set_updated_at would stamp now(), so it is off here
alter table invoices disable trigger set_updated_at;
update invoices set updated_at = now() - interval '31 days' where id = (select id from void_old);
alter table invoices enable trigger set_updated_at;
select is(invoice_view(pg_temp.tok('h'), false), null, 'one voided 31 days ago no longer opens');
create temp table open_old as select pg_temp.inv('invoice', 'open') as id;
select pg_temp.issue((select id from open_old), 'i');
select pg_temp.issued_ago((select id from open_old), 400);
select is(invoice_view(pg_temp.tok('i'), false) ->> 'status', 'open', 'an open invoice''s link never expires');
create temp table acc_old as select pg_temp.inv('estimate', 'open') as id;
select pg_temp.issue((select id from acc_old), 'j');
select pg_temp.issued_ago((select id from acc_old), 40);
update invoices set status = 'accepted', decided_at = now() - interval '31 days' where id = (select id from acc_old);
select is(estimate_view(pg_temp.tok('j')), null, 'an estimate accepted 31 days ago no longer opens');
create temp table dec_old as select pg_temp.inv('estimate', 'open') as id;
select pg_temp.issue((select id from dec_old), 'k');
select pg_temp.issued_ago((select id from dec_old), 40);
update invoices set status = 'declined', decided_at = now() - interval '31 days' where id = (select id from dec_old);
select is(estimate_view(pg_temp.tok('k')), null, 'nor one declined 31 days ago');
create temp table acc_new as select pg_temp.inv('estimate', 'open') as id;
select pg_temp.issue((select id from acc_new), 'l');
select pg_temp.issued_ago((select id from acc_new), 40);
update invoices set status = 'accepted', decided_at = now() - interval '2 days' where id = (select id from acc_new);
select is(estimate_view(pg_temp.tok('l')) ->> 'status', 'accepted', 'one accepted 2 days ago still opens');

-- ---------------------------------------------------------------- the booking's pay link and change link

select throws_ok($$select booking_pay_issue((select a from fx), (select id from ap0), pg_temp.hash('m'))$$, 'BK006', null,
  'a pay link hash needs the appointment''s key (an appointment linked before SEC-1 keeps its old pay link)');
select booking_pay_issue((select a from fx), (select id from ap), pg_temp.hash('m'));
select is(booking_pay_find(pg_temp.hash('m')), jsonb_build_object('client_id', (select a from fx), 'appointment_id', (select id from ap)),
  'the pay link opens its booking by its hash');
select is(booking_pay_find(pg_temp.hash('n')), null, 'a token nobody holds opens nothing');
select throws_ok($$select booking_pay_issue((select b from fx), (select id from ap), pg_temp.hash('o'))$$, 'BK006', null, 'nor another client''s booking');
select is(booking_pay_legacy((select a from fx), (select id from ap)), false, 'an old-style pay link is refused for an appointment made after SEC-1');
update appointments set created_at = now() - interval '1 year' where id = (select id from ap0);
select is(booking_pay_legacy((select a from fx), (select id from ap0)), true, 'and kept for one made before');
select is(booking_pay_legacy((select b from fx), (select id from ap0)), false, 'never for another client''s');
update appointments set starts_at = now() - interval '1 hour', ends_at = now() where id = (select id from ap0);
select is(booking_change_view(pg_temp.hash('b')) ->> 'cancel', 'expired', 'a change link stops once the appointment''s time has come');

-- ---------------------------------------------------------------- signing emails to a signer who is not a contact

insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', c.id || '/' || gen_random_uuid() from clients c;
insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count, status, signed_at,
                              signed_document_id, signed_sha256)
  select c.id, k.id, 'Doc', 'upload', d.id, sha256('x'), 1, 'signed', now(), d.id, sha256('y')
  from clients c join contacts k on k.client_id = c.id join vault_documents d on d.client_id = c.id;
-- a co-signer with no contact (a person a signer handed the document to), signed: the "signed" email is theirs
insert into signing_signers (client_id, request_id, email, name, status, signed_at, signed_name, method, position)
  select client_id, id, 'co-' || client_id || '@example.test', 'Co Signer', 'signed', now(), 'Co Signer', 'typed', 1 from signing_requests;
create function pg_temp.signed_email(p_client bigint) returns jsonb language sql as $$
  select public.signing_message_begin(p_client, (select id from signing_signers where client_id = p_client), 'signing_done', 'Signed', 'Hi');
$$;
select is(pg_temp.signed_email((select a from fx)) ->> 'go', 'true', 'a co-signer''s email goes as before');
select is(pg_temp.signed_email((select d from fx)) ->> 'reason', 'DEMO_CLIENT', 'a typed demo client''s co-signer gets no email');
insert into private.email_suppressions (client_id, email_sha256, source) select b, private.email_hash('CO-' || b || '@example.test'), 'bounce' from fx;
select is(pg_temp.signed_email((select b from fx)) ->> 'reason', 'EMAIL_BOUNCED', 'nor an address that bounced for good');
insert into client_closed_days (client_id, starts_on, ends_on, label)
  select f, (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date, 'Closed' from fx;
select is(pg_temp.signed_email((select f from fx)) ->> 'decision', 'hold', 'and on a closed day it waits, as a contact''s does');
select is((select count(*) from private.signing_messages m join signing_signers s on s.id = m.signer_id where s.client_id in (select d from fx union select b from fx union select f from fx))::int, 0,
  'nothing was queued for the blocked or held ones');

-- ---------------------------------------------------------------- date of birth on funding and credit repair

select throws_ok($$insert into contacts (client_id, first_name, date_of_birth) select f, 'Fay', '1980-01-02' from fx$$, 'FN013', null,
  'a funding contact''s date of birth is refused: it belongs in the vault');
select throws_ok($$update contacts set date_of_birth = '1980-01-02' where client_id = (select r from fx)$$, 'FN013', null, 'so is a credit-repair one''s');
select lives_ok($$update contacts set date_of_birth = '1980-01-02' where client_id = (select a from fx)$$, 'other packs keep the field');
update clients set pack_key = 'funding' where id = (select a from fx); -- a value saved before is kept, never deleted
select lives_ok($$update contacts set first_name = 'Anne', date_of_birth = '1980-01-02' where client_id = (select a from fx)$$,
  'a value already there may stay as it is');
select throws_ok($$update contacts set date_of_birth = '1981-01-02' where client_id = (select a from fx)$$, 'FN013', null, 'but not change');
select lives_ok($$update contacts set date_of_birth = null where client_id = (select a from fx)$$, 'and it may be cleared');

select * from finish();
rollback;
