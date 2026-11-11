begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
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

-- Task QF-2 (QA-1 F4): a lender agreement file is one lender's (20261111061600_funding_qf2_lender_files.sql). Fixtures (superuser; rolled
-- back at the end): M = owner of agency 1, with client A (funding, an internal plan: the lender hub) and its lenders Harbor and Bayview;
-- agency 2 has client C and its lender Other. On A, four lender agreement files made before the tie (its trigger off): f1 (Harbor's
-- agreement names it), f2 (named by an agreement of Harbor and one of Bayview), f3 (named by none), f4 (on a contact; Harbor's names it);
-- and fb, a bank statement on the contact.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone)
  select a.id, v.n, 'funding', 'America/Chicago' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into client_plans (client_id, internal) select id, true from clients;
insert into contacts (client_id, first_name) select id, 'k' from clients where name = 'A';
insert into lenders (client_id, name, class, status)
  select c.id, v.n, 'term', 'active' from clients c join (values ('A', 'Harbor'), ('A', 'Bayview'), ('C', 'Other')) v (c, n) on v.c = c.name;
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select c.id, case when v.f in ('four', 'bank') then (select k.id from contacts k where k.client_id = c.id) end, v.cls, v.f || '-1.pdf', 'application/pdf', 10, 'stored',
         'staff', current_date, c.id || '/' || gen_random_uuid()
  from clients c, (values ('one', 'lender_agreement'), ('two', 'lender_agreement'), ('three', 'lender_agreement'), ('four', 'lender_agreement'), ('bank', 'bank_statement')) v (f, cls)
  where c.name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from lenders where name = 'Harbor') as harbor,
       (select id from lenders where name = 'Bayview') as bayview,
       (select id from lenders where name = 'Other') as other,
       (select id from vault_documents where file_name = 'one-1.pdf') as f1,
       (select id from vault_documents where file_name = 'two-1.pdf') as f2,
       (select id from vault_documents where file_name = 'three-1.pdf') as f3,
       (select id from vault_documents where file_name = 'four-1.pdf') as f4,
       (select id from vault_documents where file_name = 'bank-1.pdf') as fb;
grant select on fx to authenticated;

alter table lender_agreements disable trigger lender_agreement_retain;
insert into lender_agreements (client_id, lender_id, vault_document_id)
  select fx.a, v.l, v.d from fx, lateral (values (fx.harbor, fx.f1), (fx.harbor, fx.f2), (fx.bayview, fx.f2), (fx.harbor, fx.f4)) v (l, d);
alter table lender_agreements enable trigger lender_agreement_retain;

-- ---------------------------------------------------------------- the files already stored

select is(private.lender_files_tie(), 1, 'the run ties one file: the one an agreement of one lender names');
select is((select lender_id from vault_documents where id = (select f1 from fx)), (select harbor from fx), 'f1 is Harbor''s, as its agreement says');
select ok((select lender_id is null from vault_documents where id = (select f2 from fx)), 'a file two lenders'' agreements name stays untied');
select ok((select lender_id is null from vault_documents where id = (select f3 from fx)), 'a file no agreement names stays untied');
select ok((select lender_id is null from vault_documents where id = (select f4 from fx)), 'a file on a contact is never tied');
select is((select count(*)::int from vault_documents), 5, 'nothing is deleted');

-- ---------------------------------------------------------------- the column's rules

select throws_ok($$update vault_documents set lender_id = (select other from fx) where id = (select f3 from fx)$$, '23503', null, 'another client''s lender is refused');
select throws_ok($$update vault_documents set lender_id = (select harbor from fx) where id = (select fb from fx)$$, '23514', null, 'only a lender agreement file has a lender');
select throws_ok($$update vault_documents set lender_id = (select harbor from fx) where id = (select f4 from fx)$$, '23514', null, 'a file on a contact has no lender');

-- ---------------------------------------------------------------- the upload, as M (MFA verified)

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "11111111-1111-1111-1111-111111111111", "aal": "aal2", "amr": [{"method": "password", "timestamp": 1}]}';
set local role authenticated;
create temp table up as
  select * from vault_document_begin((select a from fx), null, null, 'lender_agreement', 'application/pdf', 2048, '\x01dd', 'v1', (select bayview from fx));
reset role;
select is((select lender_id from vault_documents where id = (select id from up)), (select bayview from fx), 'an upload on Bayview''s page is Bayview''s from its first row');
select is((select file_name from up), 'lender-agreement-4.pdf', 'named as before: the class and its number among the client''s own files');
set local role authenticated;
create temp table plain as select * from vault_document_begin((select a from fx), null, null, 'lender_agreement', 'application/pdf', 2048, '\x01dd', 'v1');
reset role;
select ok((select lender_id is null from vault_documents where id = (select id from plain)), 'an upload that names no lender is untied, as every caller made before');
set local role authenticated;
select throws_ok($$select vault_document_begin((select a from fx), (select id from contacts limit 1), null, 'bank_statement', 'application/pdf', 10, '\x01', 'v1', (select harbor from fx))$$,
  '23514', null, 'a lender on another kind of file is refused');
select throws_ok($$select vault_document_begin((select a from fx), null, null, 'lender_agreement', 'application/pdf', 10, '\x01', 'v1', (select other from fx))$$,
  '23503', null, 'another client''s lender is refused');
reset role;
select ok(to_regprocedure('public.vault_document_begin(bigint, bigint, bigint, text, text, integer, bytea, text)') is null, 'the old signature is gone (no second function)');
select ok(has_function_privilege('authenticated', 'public.vault_document_begin(bigint, bigint, bigint, text, text, integer, bytea, text, bigint)', 'execute')
  and not has_function_privilege('anon', 'public.vault_document_begin(bigint, bigint, bigint, text, text, integer, bytea, text, bigint)', 'execute'),
  'members may begin an upload; anon may not');

-- ---------------------------------------------------------------- an agreement's signed file, as M

set local role authenticated;
insert into lender_agreements (client_id, lender_id, vault_document_id) select a, bayview, f3 from fx;
reset role;
select is((select lender_id from vault_documents where id = (select f3 from fx)), (select bayview from fx), 'choosing an untied file as Bayview''s signed file ties it to Bayview');
set local role authenticated;
select throws_ok($$insert into lender_agreements (client_id, lender_id, vault_document_id) select a, harbor, f3 from fx$$, 'CR040', null, 'Bayview''s file cannot be Harbor''s signed file');
select throws_ok($$update lender_agreements set vault_document_id = (select f3 from fx) where lender_id = (select harbor from fx) and vault_document_id = (select f1 from fx)$$,
  'CR040', null, 'nor can an agreement be changed to it');
select lives_ok($$insert into lender_agreements (client_id, lender_id, vault_document_id, signed_on, ends_on) select a, harbor, f1, '2026-01-01', '2027-01-01' from fx$$,
  'Harbor''s own file is Harbor''s signed file');
select throws_ok($$insert into lender_agreements (client_id, lender_id, vault_document_id) select a, harbor, fb from fx$$, '22023', null, 'a file that is not a lender agreement is refused, as before');
insert into lender_agreements (client_id, lender_id, vault_document_id) select a, bayview, f4 from fx;
reset role;
select ok((select retain_until >= '2032-01-01' from vault_documents where id = (select f1 from fx)), 'the agreement still keeps its file five years past its end');
select ok((select lender_id is null from vault_documents where id = (select f4 from fx)), 'naming a file on a contact ties nothing');
select is((select count(*)::int from lender_agreements where vault_document_id = (select f4 from fx)), 2, 'and refuses nothing it did not refuse before');

select * from finish();
rollback;
